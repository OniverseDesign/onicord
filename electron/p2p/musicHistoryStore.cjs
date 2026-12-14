const path = require("path");
const { DbManager } = require("../storage/dbManager.cjs");
const { CasStore } = require("../storage/casStore.cjs");

const MAX_HISTORY_ITEMS = 100;

class MusicHistoryStore {
  constructor(userDataPath) {
    this.userDataPath = path.resolve(userDataPath);
  }

  _dbMgr() {
    return DbManager.getInstance(this.userDataPath);
  }

  _cas() {
    return CasStore.getInstance(this.userDataPath);
  }

  _safeCode(roomCode) {
    if (!roomCode) return "";
    const str = String(roomCode).trim().toUpperCase();
    const clean = str.replace(/[^A-F0-9]/g, "");
    return clean || str;
  }

  _sanitizeOriginalUrl(rawUrl) {
    const str = String(rawUrl || "").trim().slice(0, 2048);
    if (!str) return "";
    return /^https:\/\//i.test(str) ? str : "";
  }

  _sanitizeItem(raw, cas) {
    if (!raw || typeof raw !== "object") return null;
    const rawId = raw.trackId || raw.id;
    if (!rawId) return null;
    const trackId = String(rawId).trim().slice(0, 128);
    if (!trackId) return null;

    const rawThumb = String(raw.thumbnail || "").trim().slice(0, 65536);
    const thumbnail = cas ? cas.storeDataUri(rawThumb) : rawThumb;

    let playedBy = null;
    if (raw.playedBy && typeof raw.playedBy === "object") {
      const pbId = raw.playedBy.id ? String(raw.playedBy.id).slice(0, 128) : null;
      const pbNick = raw.playedBy.nickname || raw.playedBy.name || null;
      const rawAvatar = raw.playedBy.avatar ? String(raw.playedBy.avatar).slice(0, 65536) : null;
      const pbAvatar = rawAvatar && cas ? cas.storeDataUri(rawAvatar) : rawAvatar;
      if (pbId || pbNick || pbAvatar) {
        playedBy = {
          id: pbId,
          nickname: pbNick ? String(pbNick).slice(0, 100) : null,
          avatar: pbAvatar || null,
        };
      }
    }

    const playedAtNum = Number(raw.playedAt);
    const playedAt = Number.isFinite(playedAtNum) && playedAtNum > 0 ? Math.floor(playedAtNum) : Date.now();

    return {
      id: trackId,
      trackId,
      title: String(raw.title || "Audio").slice(0, 300),
      author: String(raw.author || "Unknown").slice(0, 200),
      duration: String(raw.duration || "0:00").slice(0, 32),
      durationSeconds: Math.max(0, Number(raw.durationSeconds) || 0),
      thumbnail: thumbnail || "",
      source: String(raw.source || "Audio").slice(0, 64),
      originalUrl: this._sanitizeOriginalUrl(raw.originalUrl || raw.url || ""),
      playedAt,
      playedBy,
    };
  }

  _richnessScore(item) {
    let score = 0;
    if (item.playedBy?.nickname) score += 2;
    if (item.playedBy?.avatar) score += 1;
    if (item.thumbnail) score += 1;
    if (item.originalUrl) score += 1;
    return score;
  }

  load(roomCode, limit = MAX_HISTORY_ITEMS) {
    const code = this._safeCode(roomCode);
    if (!code) return [];
    try {
      const widgetsDb = this._dbMgr().getServerDb(code, "widgets");
      const safeLimit = Math.max(1, Math.min(MAX_HISTORY_ITEMS, Number(limit) || MAX_HISTORY_ITEMS));
      const rows = widgetsDb
        .prepare("SELECT * FROM music_history ORDER BY played_at DESC LIMIT ?")
        .all(safeLimit);

      return rows.map((r) => {
        let playedBy = null;
        if (r.played_by_json) {
          try {
            playedBy = JSON.parse(r.played_by_json);
          } catch {}
        } else if (r.played_by_user_id || r.played_by_nickname) {
          playedBy = {
            id: r.played_by_user_id,
            nickname: r.played_by_nickname,
            avatar: r.played_by_avatar_ref,
          };
        }
        return {
          id: r.track_id,
          trackId: r.track_id,
          title: r.title,
          author: r.author,
          duration: r.duration,
          durationSeconds: r.duration_seconds,
          thumbnail: r.thumbnail_ref || "",
          source: r.source || "Audio",
          originalUrl: r.original_url || "",
          playedAt: r.played_at,
          playedBy,
        };
      });
    } catch (err) {
      console.warn("[MusicHistoryStore] load error:", err.message);
      return [];
    }
  }

  merge(roomCode, incomingItems = []) {
    const code = this._safeCode(roomCode);
    if (!code || !Array.isArray(incomingItems) || incomingItems.length === 0) {
      return { changed: false, history: this.load(code) };
    }

    try {
      const cas = this._cas();
      const existing = this.load(code, MAX_HISTORY_ITEMS);
      const byTrackId = new Map();

      for (const item of existing) {
        const clean = this._sanitizeItem(item, null);
        if (clean) byTrackId.set(clean.trackId, clean);
      }

      for (const raw of incomingItems) {
        const clean = this._sanitizeItem(raw, cas);
        if (!clean) continue;

        const prev = byTrackId.get(clean.trackId);
        if (!prev) {
          byTrackId.set(clean.trackId, clean);
        } else if (clean.playedAt > prev.playedAt) {
          byTrackId.set(clean.trackId, clean);
        } else if (
          clean.playedAt === prev.playedAt &&
          this._richnessScore(clean) > this._richnessScore(prev)
        ) {
          byTrackId.set(clean.trackId, clean);
        }
      }

      const merged = Array.from(byTrackId.values())
        .sort((a, b) => b.playedAt - a.playedAt)
        .slice(0, MAX_HISTORY_ITEMS);

      const sig = (list) => list.map((x) => `${x.trackId}:${x.playedAt}`).join("|");
      if (sig(merged) === sig(existing)) {
        return { changed: false, history: existing };
      }

      const widgetsDb = this._dbMgr().getServerDb(code, "widgets");
      const toInsert = [...merged].reverse();

      const tx = widgetsDb.transaction((items) => {
        widgetsDb.prepare("DELETE FROM music_history").run();
        const insertTrack = widgetsDb.prepare(`
          INSERT INTO music_history (
            track_id, title, author, duration, duration_seconds, thumbnail_ref,
            source, original_url, played_by_user_id, played_by_nickname, played_by_avatar_ref,
            played_by_json, played_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const t of items) {
          insertTrack.run(
            t.trackId,
            t.title,
            t.author,
            t.duration,
            t.durationSeconds,
            t.thumbnail,
            t.source,
            t.originalUrl,
            t.playedBy?.id || null,
            t.playedBy?.nickname || null,
            t.playedBy?.avatar || null,
            t.playedBy ? JSON.stringify(t.playedBy) : null,
            t.playedAt
          );
        }
      });

      tx(toInsert);
      return { changed: true, history: merged };
    } catch (err) {
      console.warn("[MusicHistoryStore] merge error:", err.message);
      return { changed: false, history: this.load(code) };
    }
  }
}

module.exports = { MusicHistoryStore };

const path = require("path");
const { DbManager } = require("../storage/dbManager.cjs");

const MAX_FILES = 500;

function safeParse(jsonStr, fallback) {
  if (!jsonStr || typeof jsonStr !== "string") return fallback;
  try {
    return JSON.parse(jsonStr);
  } catch {
    return fallback;
  }
}

function isDmChannel(channelId) {
  return typeof channelId === "string" && channelId.startsWith("dm_");
}

function isUserInDmChannel(channelId, userId) {
  if (!isDmChannel(channelId)) return true;
  if (!userId) return false;
  const uid = String(userId);
  const parts = channelId.split("_");
  if (parts.length === 3) {
    return parts[1] === uid || parts[2] === uid;
  }
  const raw = channelId.slice(3);
  return raw.startsWith(uid + "_") || raw.endsWith("_" + uid) || raw === uid;
}

function canUserAccessFile(fileRecord, userId) {
  if (!fileRecord) return false;
  if (!isDmChannel(fileRecord.channelId)) return true;
  return isUserInDmChannel(fileRecord.channelId, userId);
}

function extractFileAttachmentsFromText(rawText) {
  if (!rawText) return [];
  let textToScan = String(rawText);
  try {
    const parsed = JSON.parse(textToScan);
    if (parsed && typeof parsed.body === "string") {
      textToScan = parsed.body;
    }
  } catch {}

  const marker = "[FILE_ATTACHMENT]:";
  const attachments = [];
  let idx = 0;

  while (idx < textToScan.length) {
    const markerPos = textToScan.indexOf(marker, idx);
    if (markerPos === -1) break;
    const jsonStart = markerPos + marker.length;
    if (textToScan[jsonStart] !== "{") {
      idx = jsonStart;
      continue;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;
    let jsonEnd = -1;

    for (let i = jsonStart; i < textToScan.length; i++) {
      const ch = textToScan[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            jsonEnd = i + 1;
            break;
          }
        }
      }
    }

    if (jsonEnd !== -1) {
      try {
        const obj = JSON.parse(textToScan.slice(jsonStart, jsonEnd));
        if (obj && typeof obj.id === "string" && obj.id.trim()) {
          attachments.push(obj);
        }
      } catch {}
      idx = jsonEnd;
    } else {
      idx = jsonStart + 1;
    }
  }

  return attachments;
}

class FileIndexStore {
  constructor(userDataPath) {
    this.userDataPath = path.resolve(userDataPath);
    this._backfilledRooms = new Set();
  }

  _dbMgr() {
    return DbManager.getInstance(this.userDataPath);
  }

  _safeCode(roomCode) {
    return String(roomCode || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-F0-9]/g, "");
  }

  _rowToFile(row) {
    const extra = safeParse(row.extra_json, {});
    delete extra.realPath;
    delete extra.local_path;
    const channelId = extra.channelId || null;
    return {
      ...extra,
      id: row.file_id,
      ownerId: row.owner_id || extra.ownerId || null,
      name: row.name,
      size: Number(row.size_bytes) || extra.size || 0,
      sha256: row.cas_hash || extra.sha256 || null,
      realPath: row.local_path || null,
      channelId,
      isPrivate: Boolean(extra.isPrivate || isDmChannel(channelId)),
      uploadedAt: Number(row.uploaded_at) || extra.uploadedAt || 0,
      updatedAt: Number(row.updated_at) || extra.updatedAt || 0,
    };
  }

  async load(roomCode) {
    const safeCode = this._safeCode(roomCode);
    if (!safeCode) return [];
    try {
      const msgDb = this._dbMgr().getServerDb(safeCode, "messages");
      const rows = msgDb
        .prepare("SELECT * FROM shared_files ORDER BY uploaded_at DESC LIMIT ?")
        .all(MAX_FILES);
      return rows.map((r) => this._rowToFile(r));
    } catch {
      return [];
    }
  }

  async getById(roomCode, fileId) {
    const safeCode = this._safeCode(roomCode);
    if (!safeCode || !fileId) return null;
    try {
      const msgDb = this._dbMgr().getServerDb(safeCode, "messages");
      const row = msgDb
        .prepare("SELECT * FROM shared_files WHERE file_id = ?")
        .get(String(fileId).trim());
      return row ? this._rowToFile(row) : null;
    } catch {
      return null;
    }
  }

  async setLocalPath(roomCode, fileId, localPath) {
    const safeCode = this._safeCode(roomCode);
    if (!safeCode || !fileId || !localPath) return false;
    try {
      const msgDb = this._dbMgr().getServerDb(safeCode, "messages");
      const info = msgDb
        .prepare("UPDATE shared_files SET local_path = ?, updated_at = ? WHERE file_id = ?")
        .run(String(localPath), Date.now(), String(fileId).trim());
      return info.changes > 0;
    } catch {
      return false;
    }
  }

  async merge(roomCode, remoteFiles, options = {}) {
    const safeCode = this._safeCode(roomCode);
    if (!safeCode) return { added: 0, files: [] };
    if (!remoteFiles?.length) return { added: 0, files: await this.load(safeCode) };

    const msgDb = this._dbMgr().getServerDb(safeCode, "messages");
    let added = 0;
    const allowLocalPath = Boolean(options && options.isLocal === true);

    const getExisting = msgDb.prepare("SELECT * FROM shared_files WHERE file_id = ?");
    const upsertFile = msgDb.prepare(`
      INSERT INTO shared_files (
        file_id, owner_id, name, size_bytes, mime_type, cas_hash, local_path, extra_json, uploaded_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(file_id) DO UPDATE SET
        owner_id = excluded.owner_id,
        name = excluded.name,
        size_bytes = excluded.size_bytes,
        mime_type = excluded.mime_type,
        cas_hash = COALESCE(shared_files.cas_hash, excluded.cas_hash),
        local_path = COALESCE(excluded.local_path, shared_files.local_path),
        extra_json = excluded.extra_json,
        uploaded_at = excluded.uploaded_at,
        updated_at = excluded.updated_at
    `);

    const tx = msgDb.transaction((items) => {
      for (const f of items) {
        if (!f?.id) continue;
        const fId = String(f.id);
        const existingRow = getExisting.get(fId);
        const now = Date.now();
        const { realPath: _rp, local_path: _lp, ...safeIncoming } = f;
        const trustedLocalPath = allowLocalPath ? (f.realPath || f.local_path || null) : null;

        if (!existingRow) {
          const cleanSha =
            typeof safeIncoming.sha256 === "string" && /^[0-9a-f]{64}$/i.test(safeIncoming.sha256.trim())
              ? safeIncoming.sha256.trim().toLowerCase()
              : null;
          upsertFile.run(
            fId,
            safeIncoming.ownerId || null,
            String(safeIncoming.name || "archivo"),
            Number(safeIncoming.size) || 0,
            safeIncoming.mimeType || null,
            cleanSha,
            trustedLocalPath,
            JSON.stringify(safeIncoming),
            Number(safeIncoming.uploadedAt) || now,
            Number(safeIncoming.updatedAt || safeIncoming.uploadedAt) || now
          );
          added++;
        } else {
          const exFile = this._rowToFile(existingRow);
          const needsLocalPathUpdate = Boolean(trustedLocalPath && (!existingRow.local_path || existingRow.local_path !== trustedLocalPath));
          const isNewer = (safeIncoming.updatedAt || safeIncoming.uploadedAt || 0) > (exFile.updatedAt || exFile.uploadedAt || 0);

          if (isNewer || needsLocalPathUpdate) {
            const preservedLocalPath = trustedLocalPath || existingRow.local_path || null;
            const { realPath: _exRp, local_path: _exLp, ...safeExisting } = exFile;
            const merged = { ...safeExisting, ...safeIncoming };
            const cleanSha =
              typeof merged.sha256 === "string" && /^[0-9a-f]{64}$/i.test(merged.sha256.trim())
                ? merged.sha256.trim().toLowerCase()
                : (existingRow.cas_hash || null);
            upsertFile.run(
              fId,
              merged.ownerId || null,
              String(merged.name || "archivo"),
              Number(merged.size) || 0,
              merged.mimeType || null,
              cleanSha,
              preservedLocalPath,
              JSON.stringify(merged),
              Number(merged.uploadedAt) || now,
              Number(merged.updatedAt || merged.uploadedAt) || now
            );
            added++;
          }
        }
      }
    });
    tx(remoteFiles);

    const files = await this.load(safeCode);
    return { added, files };
  }

  getWatermark(files) {
    if (!files?.length) return 0;
    return Math.max(...files.map((f) => f.updatedAt || f.uploadedAt || 0));
  }

  async remove(roomCode, fileId) {
    const safeCode = this._safeCode(roomCode);
    if (!safeCode || !fileId) return false;
    try {
      const msgDb = this._dbMgr().getServerDb(safeCode, "messages");
      const info = msgDb
        .prepare("DELETE FROM shared_files WHERE file_id = ?")
        .run(String(fileId));
      return info.changes > 0;
    } catch {
      return false;
    }
  }

  async removeByMessageId(roomCode, messageId) {
    const safeCode = this._safeCode(roomCode);
    if (!safeCode || !messageId) return false;
    try {
      const msgDb = this._dbMgr().getServerDb(safeCode, "messages");
      const rows = msgDb.prepare("SELECT * FROM shared_files").all();
      let deleted = 0;
      const delStmt = msgDb.prepare("DELETE FROM shared_files WHERE file_id = ?");
      for (const r of rows) {
        const extra = safeParse(r.extra_json, {});
        if (extra.messageId === messageId) {
          delStmt.run(r.file_id);
          deleted++;
        }
      }
      return deleted > 0;
    } catch {
      return false;
    }
  }

  async tagFilesWithChannel(roomCode, fileIds, channelId) {
    const safeCode = this._safeCode(roomCode);
    const cleanChannelId = typeof channelId === "string" && channelId.trim() ? channelId.trim() : null;
    if (!safeCode || !cleanChannelId || !Array.isArray(fileIds) || fileIds.length === 0) return 0;

    try {
      const msgDb = this._dbMgr().getServerDb(safeCode, "messages");
      const getStmt = msgDb.prepare("SELECT file_id, extra_json, updated_at FROM shared_files WHERE file_id = ?");
      const updateStmt = msgDb.prepare("UPDATE shared_files SET extra_json = ?, updated_at = ? WHERE file_id = ?");
      const markPrivate = isDmChannel(cleanChannelId);
      const now = Date.now();
      let updatedCount = 0;

      const tx = msgDb.transaction((ids) => {
        for (const rawId of ids) {
          if (!rawId) continue;
          const fileId = String(rawId);
          const row = getStmt.get(fileId);
          if (!row) continue;
          const extra = safeParse(row.extra_json, {});
          if (extra.channelId === cleanChannelId && (!markPrivate || extra.isPrivate === true)) {
            continue;
          }
          extra.channelId = cleanChannelId;
          if (markPrivate) {
            extra.isPrivate = true;
          }
          const nextUpdatedAt = Math.max(now, (Number(row.updated_at) || 0) + 1);
          extra.updatedAt = nextUpdatedAt;
          updateStmt.run(JSON.stringify(extra), nextUpdatedAt, fileId);
          updatedCount++;
        }
      });

      tx(fileIds);
      return updatedCount;
    } catch {
      return 0;
    }
  }

  async pruneUnauthorizedFiles(roomCode, fileIds, myUserId) {
    const safeCode = this._safeCode(roomCode);
    if (!safeCode || !Array.isArray(fileIds) || fileIds.length === 0) return 0;

    try {
      const msgDb = this._dbMgr().getServerDb(safeCode, "messages");
      const getStmt = msgDb.prepare("SELECT file_id, owner_id, extra_json FROM shared_files WHERE file_id = ?");
      const delStmt = msgDb.prepare("DELETE FROM shared_files WHERE file_id = ?");
      let deletedCount = 0;

      const tx = msgDb.transaction((ids) => {
        for (const rawId of ids) {
          if (!rawId) continue;
          const fileId = String(rawId);
          const row = getStmt.get(fileId);
          if (!row) continue;

          if (myUserId && row.owner_id === myUserId) continue;

          const extra = safeParse(row.extra_json, {});
          if (isDmChannel(extra.channelId) && isUserInDmChannel(extra.channelId, myUserId)) {
            continue;
          }

          const info = delStmt.run(fileId);
          if (info.changes > 0) deletedCount++;
        }
      });

      tx(fileIds);
      return deletedCount;
    } catch {
      return 0;
    }
  }

  async backfillDmFileChannels(roomCode, myUserId, decryptFn = null, { force = false } = {}) {
    const safeCode = this._safeCode(roomCode);
    if (!safeCode) return 0;
    if (!force && this._backfilledRooms.has(safeCode)) return 0;

    let totalUpdated = 0;
    try {
      const dbMgr = this._dbMgr();
      const peerIds = dbMgr.listServerDmPeerIds(safeCode);
      for (const peerId of peerIds) {
        try {
          const dmDb = dbMgr.getServerDmDb(safeCode, peerId);
          const metaRow = dmDb.prepare("SELECT last_read_message_id FROM dm_meta LIMIT 1").get();
          let dmChannelId = null;
          if (metaRow?.last_read_message_id && isDmChannel(metaRow.last_read_message_id)) {
            dmChannelId = metaRow.last_read_message_id;
          } else if (myUserId) {
            const sorted = [String(myUserId), String(peerId)].sort();
            dmChannelId = `dm_${sorted[0]}_${sorted[1]}`;
          } else {
            dmChannelId = `dm_${peerId}`;
          }

          const rows = dmDb.prepare("SELECT content FROM dm_messages").all();
          const fileIds = [];
          for (const row of rows) {
            if (!row?.content) continue;
            let plain = row.content;
            if (typeof decryptFn === "function") {
              try {
                const dec = decryptFn(safeCode, dmChannelId, row.content);
                if (typeof dec === "string" && dec.length > 0) {
                  plain = dec;
                }
              } catch {}
            }
            const atts = extractFileAttachmentsFromText(plain);
            for (const att of atts) {
              if (att?.id) fileIds.push(att.id);
            }
          }

          if (fileIds.length > 0) {
            totalUpdated += await this.tagFilesWithChannel(safeCode, fileIds, dmChannelId);
          }
        } catch {}
      }
      this._backfilledRooms.add(safeCode);
    } catch {
      return totalUpdated;
    }
    return totalUpdated;
  }
}

module.exports = {
  FileIndexStore,
  isDmChannel,
  isUserInDmChannel,
  canUserAccessFile,
  extractFileAttachmentsFromText,
};

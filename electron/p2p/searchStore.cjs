const cryptoService = require("../services/cryptoService.cjs");

const SEARCH_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS search_docs (
    message_id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    author_id TEXT,
    author_name TEXT,
    author_norm TEXT,
    author_avatar TEXT,
    text TEXT,
    timestamp INTEGER NOT NULL DEFAULT 0,
    file_path TEXT,
    file_name TEXT,
    is_file INTEGER NOT NULL DEFAULT 0,
    is_image INTEGER NOT NULL DEFAULT 0,
    has_link INTEGER NOT NULL DEFAULT 0,
    is_system_message INTEGER NOT NULL DEFAULT 0,
    is_complement INTEGER NOT NULL DEFAULT 0,
    complement_name TEXT,
    thread_parent_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_search_docs_channel ON search_docs(channel_id);
  CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
    message_id UNINDEXED,
    channel_id UNINDEXED,
    body,
    author,
    file_name,
    tokenize = 'unicode61 remove_diacritics 2'
  );
`;

/**
 * Normalizes text by stripping diacritics, removing punctuation, and lowercasing.
 *
 * @param {string} str - Raw input string.
 * @returns {string}
 */
function normalizeText(str) {
  if (!str || typeof str !== "string") return "";
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}_\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Splits normalized text into discrete word tokens.
 *
 * @param {string} text - Input text.
 * @returns {string[]}
 */
function tokenize(text) {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  return normalized.split(/[^\p{L}\p{N}_]+/u).filter((t) => t.length > 0);
}

/**
 * Parses a search query with operators: from:, in:, has:file|image|link, and "exact phrase".
 *
 * @param {string} rawQuery - Raw query string.
 * @returns {{ raw?: string, terms: string[], phrases: string[], filters: object }}
 */
function parseSearchQuery(rawQuery) {
  if (!rawQuery || typeof rawQuery !== "string") {
    return { terms: [], phrases: [], filters: {} };
  }

  let text = rawQuery.trim();
  const filters = {
    from: null,
    in: null,
    hasFile: false,
    hasImage: false,
    hasLink: false,
  };
  const phrases = [];

  text = text.replace(/"([^"]+)"/g, (_match, phrase) => {
    const trimmed = phrase.trim();
    if (trimmed) phrases.push(trimmed);
    return " ";
  });

  text = text.replace(/(?:^|\s)from:(\S+)/gi, (_match, val) => {
    filters.from = normalizeText(val);
    return " ";
  });

  text = text.replace(/(?:^|\s)in:(\S+)/gi, (_match, val) => {
    filters.in = String(val).toLowerCase().replace(/^#/, "").trim();
    return " ";
  });

  text = text.replace(/(?:^|\s)has:(\S+)/gi, (match, val) => {
    const lower = val.toLowerCase();
    if (lower === "file" || lower === "attachment" || lower === "archivo" || lower === "adjunto" || lower.startsWith("fil")) {
      filters.hasFile = true;
      return " ";
    }
    if (lower === "image" || lower === "img" || lower === "foto" || lower === "imagen" || lower.startsWith("imag") || lower.startsWith("fot")) {
      filters.hasImage = true;
      return " ";
    }
    if (lower === "link" || lower === "url" || lower === "enlace" || lower.startsWith("lin") || lower.startsWith("url")) {
      filters.hasLink = true;
      return " ";
    }
    return match;
  });

  const terms = tokenize(text);
  return { raw: rawQuery, terms, phrases, filters };
}

function escapeFtsToken(token) {
  return String(token || "").replace(/"/g, '""').trim();
}

function buildFtsMatchExpression(terms, phrases) {
  const parts = [];
  for (const phrase of phrases) {
    const norm = normalizeText(phrase);
    if (norm) parts.push(`"${escapeFtsToken(norm)}"`);
  }
  if (terms.length > 0) {
    const termExpr = terms
      .map((t) => escapeFtsToken(t))
      .filter(Boolean)
      .map((t) => `"${t}"*`)
      .join(" OR ");
    if (termExpr) parts.push(`(${termExpr})`);
  }
  return parts.join(" AND ");
}

function mapRowToMessage(row) {
  return {
    id: row.message_id,
    roomCode: row.room_code,
    channelId: row.channel_id,
    authorId: row.author_id,
    authorNickname: row.author_name || "",
    authorName: row.author_name || "",
    authorAvatar: row.author_avatar || null,
    text: row.text || "",
    timestamp: row.timestamp || 0,
    filePath: row.file_path || null,
    fileName: row.file_name || null,
    isSystemMessage: Boolean(row.is_system_message),
    isComplement: Boolean(row.is_complement),
    complementName: row.complement_name || null,
    threadParentId: row.thread_parent_id || null,
  };
}

class SearchStore {
  constructor(chatStore, options = {}) {
    this.chatStore = chatStore;
    this._getDbOverride = typeof options.getDb === "function" ? options.getDb : null;
    this._initializedRooms = new Map(); // roomCode -> { indexed, indexingPromise }
    this._fallbackDbs = new Map();
    this._schemaReady = new WeakSet();
  }

  _safeCode(roomCode) {
    if (this.chatStore?._safeCode) return this.chatStore._safeCode(roomCode);
    return String(roomCode || "").trim().toUpperCase();
  }

  _getDb(safeCode) {
    let db = null;
    if (this._getDbOverride) {
      db = this._getDbOverride(safeCode);
    } else if (typeof this.chatStore?._dbMgr === "function") {
      try {
        db = this.chatStore._dbMgr().getServerDb(safeCode, "messages");
      } catch (_) {}
    }

    if (!db) {
      if (!this._fallbackDbs.has(safeCode)) {
        const { DatabaseSync } = require("node:sqlite");
        this._fallbackDbs.set(safeCode, new DatabaseSync(":memory:"));
      }
      db = this._fallbackDbs.get(safeCode);
    }

    if (!this._schemaReady.has(db)) {
      db.exec(SEARCH_SCHEMA_SQL);
      this._schemaReady.add(db);
    }
    return db;
  }

  _getRoomState(safeCode) {
    if (!this._initializedRooms.has(safeCode)) {
      this._initializedRooms.set(safeCode, { indexed: false, indexingPromise: null });
    }
    return this._initializedRooms.get(safeCode);
  }

  _isSystemMessage(text) {
    if (!text || typeof text !== "string") return false;
    const trimmed = text.trim();
    return (
      trimmed.startsWith("[REACTION_ACTION]:") ||
      trimmed.startsWith("[PIN_ACTION]:") ||
      trimmed.startsWith("[EDIT_MESSAGE]:") ||
      trimmed.startsWith("[PLUGIN_ACTION]:") ||
      trimmed.includes("[NUDGE_MESSAGE]")
    );
  }

  _extractMessageMeta(rawText, roomCode) {
    if (!rawText) return null;
    let text = rawText;
    if (typeof text === "string" && text.startsWith("[E2EE]:")) {
      text = cryptoService.decrypt(roomCode, text);
    }
    if (this._isSystemMessage(text)) return null;

    if (typeof text === "string" && text.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(text);
        if (parsed.body) text = parsed.body;
        else if (parsed.text) text = parsed.text;
      } catch {}
    }

    let isFile = false;
    let fileName = "";
    let cleanText = text || "";

    if (typeof text === "string" && text.includes("[FILE_ATTACHMENT]:")) {
      isFile = true;
      try {
        const parts = text.split("[FILE_ATTACHMENT]:");
        cleanText = parts[0] ? parts[0].trim() : "";
        const fileData = JSON.parse(parts[1]);
        if (fileData?.name) fileName = fileData.name;
      } catch {}
    }

    let linkUrl = null;
    if (typeof cleanText === "string" && cleanText.includes("[LINK]:")) {
      const parts = cleanText.split("[LINK]:");
      cleanText = parts[0] ? parts[0].trim() : "";
      linkUrl = parts[1] ? parts[1].trim() : linkUrl;
    }

    const hasLink = Boolean(
      linkUrl || (typeof cleanText === "string" && /https?:\/\/[^\s\)]+/i.test(cleanText))
    );
    const isImage = Boolean(fileName && /\.(png|jpe?g|gif|webp|svg|ico)$/i.test(fileName));

    return { cleanText, fileName, isFile, isImage, hasLink };
  }

  _upsertDoc(db, doc) {
    db.prepare("DELETE FROM search_fts WHERE message_id = ?").run(doc.id);
    db.prepare(`
      INSERT OR REPLACE INTO search_docs (
        message_id, room_code, channel_id, author_id, author_name, author_norm,
        author_avatar, text, timestamp, file_path, file_name,
        is_file, is_image, has_link, is_system_message, is_complement,
        complement_name, thread_parent_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      doc.id,
      doc.roomCode,
      doc.channelId,
      doc.authorId || null,
      doc.authorName || "",
      normalizeText(doc.authorName || ""),
      doc.authorAvatar || null,
      doc.text || "",
      Number(doc.timestamp) || 0,
      doc.filePath || null,
      doc.fileName || null,
      doc.isFile ? 1 : 0,
      doc.isImage ? 1 : 0,
      doc.hasLink ? 1 : 0,
      doc.isSystemMessage ? 1 : 0,
      doc.isComplement ? 1 : 0,
      doc.complementName || null,
      doc.threadParentId || null
    );
    db.prepare(
      "INSERT INTO search_fts (message_id, channel_id, body, author, file_name) VALUES (?, ?, ?, ?, ?)"
    ).run(
      doc.id,
      doc.channelId,
      doc.text || "",
      doc.authorName || "",
      doc.fileName || ""
    );
  }

  _buildDoc(safeCode, msg, fallbackChannelId) {
    const meta = this._extractMessageMeta(msg.text, safeCode);
    if (!meta && !msg.fileName) return null;

    const finalFileName = meta?.fileName || msg.fileName || null;
    const isFile = Boolean(meta?.isFile || msg.filePath || msg.fileName);
    const isImage = Boolean(
      meta?.isImage ||
      (msg.fileType && msg.fileType.startsWith("image/")) ||
      (finalFileName && /\.(png|jpe?g|gif|webp|svg|ico)$/i.test(finalFileName))
    );
    const hasLink = Boolean(meta?.hasLink || msg.linkUrl);

    return {
      id: msg.id,
      roomCode: safeCode,
      channelId: msg.channelId || fallbackChannelId || "general",
      authorId: msg.authorId,
      authorName: msg.authorNickname || msg.authorName || "",
      authorAvatar: msg.authorAvatar || null,
      text: meta?.cleanText || "",
      timestamp: msg.timestamp || 0,
      filePath: msg.filePath || null,
      fileName: finalFileName,
      isFile,
      isImage,
      hasLink,
      isSystemMessage: Boolean(msg.isSystemMessage),
      isComplement: Boolean(msg.isComplement),
      complementName: msg.complementName || null,
      threadParentId: msg.threadParentId || null,
    };
  }

  async ensureIndex(roomCode) {
    const safeCode = this._safeCode(roomCode);
    const state = this._getRoomState(safeCode);
    const db = this._getDb(safeCode);

    if (state.indexed) return db;
    if (state.indexingPromise) return state.indexingPromise;

    state.indexingPromise = (async () => {
      try {
        const existingCount = db.prepare("SELECT COUNT(*) AS cnt FROM search_docs WHERE room_code = ?").get(safeCode)?.cnt || 0;
        if (existingCount === 0 && this.chatStore?.listChannelIds && this.chatStore?.load) {
          const tombstones = (await this.chatStore.getTombstones?.(safeCode)) || new Set();
          const channelIds = await this.chatStore.listChannelIds(safeCode);
          for (const channelId of channelIds) {
            const rawMessages = await this.chatStore.load(safeCode, channelId);
            for (const msg of rawMessages) {
              if (!msg?.id || tombstones.has(msg.id)) continue;
              const doc = this._buildDoc(safeCode, msg, channelId);
              if (doc) this._upsertDoc(db, doc);
            }
          }
        }
        state.indexed = true;
      } catch (err) {
        console.error(`[SearchStore] Error building FTS5 index for ${safeCode}:`, err);
      } finally {
        state.indexingPromise = null;
      }
      return db;
    })();

    return state.indexingPromise;
  }

  indexMessage(roomCode, msg) {
    if (!roomCode || !msg?.id) return;
    const safeCode = this._safeCode(roomCode);
    const db = this._getDb(safeCode);
    const doc = this._buildDoc(safeCode, { ...msg, timestamp: msg.timestamp || Date.now() }, msg.channelId || "general");
    if (!doc) return;
    this._upsertDoc(db, doc);
  }

  removeMessage(roomCode, messageId) {
    if (!roomCode || !messageId) return;
    const safeCode = this._safeCode(roomCode);
    const db = this._getDb(safeCode);
    db.prepare("DELETE FROM search_fts WHERE message_id = ?").run(messageId);
    db.prepare("DELETE FROM search_docs WHERE message_id = ?").run(messageId);
  }

  /**
   * Performs a SQLite FTS5 BM25 ranked search with structured operator filters.
   *
   * @param {string} roomCode - Target room code.
   * @param {string} queryString - Query string with optional filter operators.
   * @param {object} [options] - Search options.
   * @param {string} [options.channelId] - Scope search to this channel ID.
   * @param {boolean} [options.channelOnly] - Whether to enforce single channel search.
   * @param {number} [options.limit=50] - Maximum messages to return.
   * @returns {Promise<Array<object>>}
   */
  async search(roomCode, queryString, options = {}) {
    if (!roomCode || !queryString || typeof queryString !== "string") {
      return [];
    }

    const safeCode = this._safeCode(roomCode);
    const db = await this.ensureIndex(safeCode);
    const { terms, phrases, filters } = parseSearchQuery(queryString);

    if (
      terms.length === 0 &&
      phrases.length === 0 &&
      !filters.from &&
      !filters.in &&
      !filters.hasFile &&
      !filters.hasImage &&
      !filters.hasLink
    ) {
      return [];
    }

    const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 50;
    const targetChannel = filters.in || (options.channelOnly ? options.channelId : null);
    const whereClauses = ["d.room_code = ?"];
    const params = [safeCode];

    if (targetChannel) {
      whereClauses.push("LOWER(d.channel_id) = ?");
      params.push(targetChannel.toLowerCase());
    }
    if (filters.from) {
      whereClauses.push("d.author_norm LIKE ?");
      params.push(`%${filters.from}%`);
    }
    if (filters.hasFile) whereClauses.push("d.is_file = 1");
    if (filters.hasImage) whereClauses.push("d.is_image = 1");
    if (filters.hasLink) whereClauses.push("d.has_link = 1");

    const ftsExpr = buildFtsMatchExpression(terms, phrases);
    let rows;
    if (ftsExpr) {
      const sql = `
        SELECT d.*, bm25(search_fts) AS rank
        FROM search_fts
        JOIN search_docs d ON d.message_id = search_fts.message_id
        WHERE search_fts MATCH ? AND ${whereClauses.join(" AND ")}
        ORDER BY rank ASC, d.timestamp DESC
        LIMIT ?
      `;
      rows = db.prepare(sql).all(ftsExpr, ...params, limit);
    } else {
      const sql = `
        SELECT d.*
        FROM search_docs d
        WHERE ${whereClauses.join(" AND ")}
        ORDER BY d.timestamp DESC
        LIMIT ?
      `;
      rows = db.prepare(sql).all(...params, limit);
    }

    return rows.map(mapRowToMessage);
  }
}

let globalSearchStoreInstance = null;

function getSearchStore(chatStore) {
  if (!globalSearchStoreInstance && chatStore) {
    globalSearchStoreInstance = new SearchStore(chatStore);
  }
  return globalSearchStoreInstance;
}

module.exports = {
  SearchStore,
  getSearchStore,
  parseSearchQuery,
  normalizeText,
  tokenize,
};

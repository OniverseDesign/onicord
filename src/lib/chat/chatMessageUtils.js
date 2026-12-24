export function normalizeSearchText(s) {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}_\s]+/gu, " ")
    .trim();
}

export function extractAttachmentsFromText(rawText) {
  if (typeof rawText !== "string" || !rawText.includes("[FILE_ATTACHMENT]:")) {
    return [];
  }
  let targetText = rawText;
  if (rawText.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(rawText);
      if (typeof parsed?.body === "string") {
        targetText = parsed.body;
      }
    } catch {}
  }
  const attachments = [];
  const parts = targetText.split("[FILE_ATTACHMENT]:");
  for (let i = 1; i < parts.length; i++) {
    try {
      const parsed = JSON.parse(parts[i]);
      if (parsed && parsed.id) attachments.push(parsed);
    } catch {}
  }
  return attachments;
}

export function normalizeChatMessage(msg) {
  if (!msg || typeof msg !== "object") return msg;
  if (msg._normalized) return msg;

  let text = msg.text || "";
  let threadParentId = msg.threadParentId || null;
  let replyTo = msg.replyTo || null;
  let title = msg.title || null;
  let tags = Array.isArray(msg.tags) ? msg.tags : null;
  let isEphemeral = Boolean(msg.isEphemeral);
  let suppressEmbeds = Boolean(msg.suppressEmbeds);
  let expiresAt = msg.expiresAt ? Number(msg.expiresAt) : null;
  let isNudge = false;
  const rawText = msg.rawText || (typeof msg.text === "string" ? msg.text : "");

  if (typeof text === "string" && text.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      if (parsed.threadParentId) threadParentId = parsed.threadParentId;
      if (parsed.replyTo) replyTo = parsed.replyTo;
      if (parsed.title) title = parsed.title;
      if (Array.isArray(parsed.tags)) tags = parsed.tags;
      if (parsed.isEphemeral) isEphemeral = true;
      if (parsed.suppressEmbeds) suppressEmbeds = true;
      if (parsed.expiresAt) expiresAt = Number(parsed.expiresAt);
      if (typeof parsed.body === "string") {
        if (parsed.body.trim().startsWith("{")) {
          try {
            const inner = JSON.parse(parsed.body);
            if (inner.threadParentId) threadParentId = inner.threadParentId;
            if (inner.replyTo) replyTo = inner.replyTo;
            if (inner.title) title = inner.title;
            if (Array.isArray(inner.tags)) tags = inner.tags;
            if (inner.isEphemeral) isEphemeral = true;
            if (inner.suppressEmbeds) suppressEmbeds = true;
            if (inner.expiresAt) expiresAt = Number(inner.expiresAt);
            text = inner.body || inner.text || parsed.body;
          } catch {
            text = parsed.body;
          }
        } else {
          text = parsed.body;
        }
      } else if (parsed.text) {
        text = parsed.text;
      }
    } catch {}
  }

  if (isEphemeral && !expiresAt && msg.timestamp) {
    expiresAt = msg.timestamp + 60000;
  }

  if (typeof text === "string" && text.includes("[NUDGE_MESSAGE]")) {
    isNudge = true;
  }

  return {
    ...msg,
    text,
    rawText,
    replyTo: replyTo || msg.replyTo || null,
    threadParentId: threadParentId || msg.threadParentId || null,
    title,
    tags,
    isEphemeral,
    suppressEmbeds,
    expiresAt,
    isNudge,
    _normalized: true,
  };
}

export function extractClientMessageMeta(msg) {
  const norm = normalizeChatMessage(msg);
  const text = norm.text || "";

  let isFile = Boolean(norm.filePath || norm.fileName);
  let fileName = norm.fileName || "";
  let cleanText = text;

  if (typeof text === "string" && text.includes("[FILE_ATTACHMENT]:")) {
    isFile = true;
    try {
      const parts = text.split("[FILE_ATTACHMENT]:");
      cleanText = parts[0] ? parts[0].trim() : "";
      const fileData = JSON.parse(parts[1]);
      if (fileData?.name) fileName = fileData.name;
    } catch {}
  }

  let linkUrl = norm.linkUrl || null;
  if (typeof cleanText === "string" && cleanText.includes("[LINK]:")) {
    const parts = cleanText.split("[LINK]:");
    cleanText = parts[0] ? parts[0].trim() : "";
    linkUrl = parts[1] ? parts[1].trim() : linkUrl;
  }

  const hasLink = Boolean(
    linkUrl || (typeof cleanText === "string" && /https?:\/\/[^\s)]+/i.test(cleanText))
  );
  const isImage = Boolean(
    (fileName && /\.(png|jpe?g|gif|webp|svg|ico)$/i.test(fileName)) ||
      (norm.fileType && norm.fileType.startsWith("image/"))
  );

  return { cleanText, fileName, isFile, isImage, hasLink };
}

export function parseClientSearchQuery(rawQuery) {
  if (!rawQuery || !rawQuery.trim()) return null;

  let query = rawQuery.trim();
  const filters = { from: null, in: null, hasFile: false, hasImage: false, hasLink: false };
  const phrases = [];

  query = query.replace(/"([^"]+)"/g, (_, p) => {
    const t = p.trim();
    if (t) phrases.push(normalizeSearchText(t));
    return " ";
  });

  query = query.replace(/(?:^|\s)from:(\S+)/gi, (_, val) => {
    filters.from = normalizeSearchText(val);
    return " ";
  });

  query = query.replace(/(?:^|\s)in:(\S+)/gi, (_, val) => {
    filters.in = String(val).toLowerCase().replace(/^#/, "").trim();
    return " ";
  });

  query = query.replace(/(?:^|\s)has:(\S+)/gi, (match, val) => {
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

  const terms = normalizeSearchText(query).split(/\s+/).filter(Boolean);
  return { filters, phrases, terms };
}

export function matchParsedSearchQuery(msg, parsedQuery) {
  if (!parsedQuery) return true;
  if (!msg) return false;

  const meta = extractClientMessageMeta(msg);
  const normText = normalizeSearchText(meta.cleanText);
  const normAuthor = normalizeSearchText(msg.authorNickname || msg.authorName || "");
  const normFile = normalizeSearchText(meta.fileName);

  const { filters, phrases, terms } = parsedQuery;

  if (filters.from && !normAuthor.includes(filters.from)) return false;
  if (filters.in && msg.channelId && msg.channelId.toLowerCase() !== filters.in) return false;
  if (filters.hasFile && !meta.isFile) return false;
  if (filters.hasImage && !meta.isImage) return false;
  if (filters.hasLink && !meta.hasLink) return false;

  const combined = `${normText} ${normFile} ${normAuthor}`;
  for (const phrase of phrases) {
    if (!combined.includes(phrase)) return false;
  }
  for (const term of terms) {
    if (!combined.includes(term)) return false;
  }

  return true;
}

export function processHistoryWithReactions(rawHistory) {
  if (!Array.isArray(rawHistory)) return { messages: [], pinnedIds: [] };

  const reactionsMap = {};
  const pluginActionsMap = {};
  const cleanMessages = [];
  const byId = new Map();
  const pinnedSet = new Set();

  for (const msg of rawHistory) {
    if (msg.text && msg.text.startsWith("[REACTION_ACTION]:")) {
      try {
        const { messageId, emoji, userId } = JSON.parse(msg.text.slice("[REACTION_ACTION]:".length));
        if (!reactionsMap[messageId]) reactionsMap[messageId] = {};
        if (!reactionsMap[messageId][emoji]) reactionsMap[messageId][emoji] = new Set();
        const userSet = reactionsMap[messageId][emoji];
        if (userSet.has(userId)) {
          userSet.delete(userId);
        } else {
          userSet.add(userId);
        }
        if (userSet.size === 0) delete reactionsMap[messageId][emoji];
      } catch (e) {
        console.error("Error procesando reacción en historial:", e);
      }
    } else if (msg.text && msg.text.startsWith("[PLUGIN_ACTION]:")) {
      try {
        const { pluginId, action, targetId, data } = JSON.parse(msg.text.slice("[PLUGIN_ACTION]:".length));
        if (targetId && action && data) {
          if (!pluginActionsMap[targetId]) pluginActionsMap[targetId] = [];
          pluginActionsMap[targetId].push({ pluginId, action, data });
        }
      } catch (e) {
        console.error("Error procesando PLUGIN_ACTION en historial:", e);
      }
    } else if (msg.text && msg.text.startsWith("[PIN_ACTION]:")) {
      try {
        const { messageId, isPinned } = JSON.parse(msg.text.slice("[PIN_ACTION]:".length));
        if (isPinned) pinnedSet.add(messageId);
        else pinnedSet.delete(messageId);
      } catch (e) {
        console.error("Error procesando PIN_ACTION en historial:", e);
      }
    } else if (msg.text && msg.text.startsWith("[EDIT_MESSAGE]:")) {
      try {
        const { messageId, newText } = JSON.parse(msg.text.slice("[EDIT_MESSAGE]:".length));
        const targetMsg = byId.get(messageId);
        if (targetMsg) {
          targetMsg.text = newText;
          targetMsg.edited = true;
        }
      } catch (e) {
        console.error("Error procesando EDIT_MESSAGE en historial:", e);
      }
    } else {
      const normalized = normalizeChatMessage(msg);
      cleanMessages.push(normalized);
      if (normalized.id) byId.set(normalized.id, normalized);
    }
  }

  const messages = cleanMessages.map((msg) => {
    let updatedMsg = msg;
    const msgReactions = reactionsMap[msg.id];
    if (msgReactions) {
      const entries = Object.entries(msgReactions);
      if (entries.length > 0) {
        const reactionsObj = {};
        for (const [emoji, userSet] of entries) {
          reactionsObj[emoji] = Array.from(userSet);
        }
        updatedMsg = { ...updatedMsg, reactions: reactionsObj };
      }
    }
    if (updatedMsg.text && updatedMsg.text.startsWith("[PLUGIN_EMBED]:")) {
      try {
        const embedPayload = JSON.parse(updatedMsg.text.slice("[PLUGIN_EMBED]:".length));
        const targetKey = embedPayload.data?.pollId || msg.id;
        const actions = pluginActionsMap[targetKey];
        if (actions && actions.length > 0) {
          if (embedPayload.type === "poll" && embedPayload.data) {
            const votesMap = {};
            for (const act of actions) {
              if (act.action === "VOTE" && act.data?.voter?.id) {
                votesMap[act.data.voter.id] = act.data;
              }
            }
            embedPayload.data.options = (embedPayload.data.options || []).map((opt) => {
              const votersMap = {};
              for (const v of opt.voters || []) {
                if (v?.id) votersMap[v.id] = v;
              }
              for (const { optionId, voter } of Object.values(votesMap)) {
                if (optionId === opt.id) votersMap[voter.id] = voter;
                else delete votersMap[voter.id];
              }
              return { ...opt, voters: Object.values(votersMap) };
            });
          }
          updatedMsg = {
            ...updatedMsg,
            text: `[PLUGIN_EMBED]:${JSON.stringify(embedPayload)}`,
          };
        }
      } catch (e) {
        console.error("Error reconsolidando PLUGIN_EMBED:", e);
      }
    }
    return updatedMsg;
  });

  return { messages, pinnedIds: Array.from(pinnedSet) };
}

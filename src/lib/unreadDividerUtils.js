const LAST_READ_STORAGE_KEY = "onicord_last_read";
const UNREADS_STORAGE_KEY = "onicord_unreads";

export function getUnreadChannelKey(roomCode, channelId) {
  if (!roomCode || !channelId) return null;
  return `${roomCode}_${channelId}`;
}

export function readLastReadMap() {
  try {
    if (typeof localStorage === "undefined") return {};
    const parsed = JSON.parse(localStorage.getItem(LAST_READ_STORAGE_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function getChannelLastRead(roomCode, channelId) {
  const key = getUnreadChannelKey(roomCode, channelId);
  if (!key) return null;
  const map = readLastReadMap();
  const entry = map[key];
  if (!entry || typeof entry !== "object") return null;
  const timestamp = Number(entry.timestamp) || 0;
  const messageId = entry.messageId || null;
  if (!timestamp && !messageId) return null;
  return { timestamp, messageId };
}

export function getStoredChannelUnreadCount(roomCode, channelId) {
  const key = getUnreadChannelKey(roomCode, channelId);
  if (!key) return 0;
  try {
    if (typeof localStorage === "undefined") return 0;
    const parsed = JSON.parse(localStorage.getItem(UNREADS_STORAGE_KEY) || "{}");
    return Number(parsed?.[key]) || 0;
  } catch {
    return 0;
  }
}

export function setChannelLastRead(roomCode, channelId, { timestamp, messageId } = {}) {
  const key = getUnreadChannelKey(roomCode, channelId);
  if (!key) return;
  const ts = Number(timestamp) || 0;
  if (!ts && !messageId) return;

  try {
    if (typeof localStorage === "undefined") return;
    const map = readLastReadMap();
    const prev = map[key];
    // Never regress the persisted watermark to an older timestamp
    if (prev && Number(prev.timestamp) > ts && ts > 0) {
      return;
    }
    map[key] = {
      timestamp: ts || Number(prev?.timestamp) || Date.now(),
      messageId: messageId || prev?.messageId || null,
    };
    localStorage.setItem(LAST_READ_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

export function clearAllLastRead() {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(LAST_READ_STORAGE_KEY);
  } catch {}
}

/**
 * Computes the index in `messages` (chronological main-stream array) of the first unread message.
 * Returns -1 when all messages are read or no unread anchor applies.
 */
export function computeFirstUnreadIndex(
  messages = [],
  {
    lastReadTimestamp = 0,
    lastReadMessageId = null,
    unreadCount = 0,
    currentUserId = null,
  } = {}
) {
  if (!Array.isArray(messages) || messages.length === 0) return -1;

  const isOwnMessage = (msg) => {
    if (!msg) return false;
    if (msg.authorId === "self") return true;
    if (currentUserId && msg.authorId === currentUserId) return true;
    return false;
  };

  if (lastReadMessageId) {
    const readIdx = messages.findIndex(
      (m) => m && (m.id === lastReadMessageId || m.clientTempId === lastReadMessageId)
    );
    if (readIdx !== -1) {
      for (let i = readIdx + 1; i < messages.length; i++) {
        if (messages[i] && !isOwnMessage(messages[i])) {
          return i;
        }
      }
      return -1;
    }
  }

  const ts = Number(lastReadTimestamp) || 0;
  if (ts > 0) {
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!m) continue;
      const msgTs = Number(m.timestamp) || 0;
      if (msgTs > ts && !isOwnMessage(m)) {
        return i;
      }
    }
    return -1;
  }

  const count = Number(unreadCount) || 0;
  if (count > 0) {
    return Math.max(0, messages.length - count);
  }

  return -1;
}

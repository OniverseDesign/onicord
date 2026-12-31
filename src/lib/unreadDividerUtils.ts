const LAST_READ_STORAGE_KEY = "onicord_last_read";
const UNREADS_STORAGE_KEY = "onicord_unreads";

export interface LastReadEntry {
  timestamp: number;
  messageId: string | null;
}

export interface UnreadAnchorOptions {
  lastReadTimestamp?: number;
  lastReadMessageId?: string | null;
  unreadCount?: number;
  currentUserId?: string | null;
}

export interface UnreadMessageLike {
  id?: string;
  clientTempId?: string;
  authorId?: string;
  timestamp?: number | string;
}

export function getUnreadChannelKey(roomCode?: string | null, channelId?: string | null): string | null {
  if (!roomCode || !channelId) return null;
  return `${roomCode}_${channelId}`;
}

export function readLastReadMap(): Record<string, LastReadEntry> {
  try {
    if (typeof localStorage === "undefined") return {};
    const parsed: unknown = JSON.parse(localStorage.getItem(LAST_READ_STORAGE_KEY) || "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, LastReadEntry>) : {};
  } catch {
    return {};
  }
}

export function getChannelLastRead(roomCode?: string | null, channelId?: string | null): LastReadEntry | null {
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

export function getStoredChannelUnreadCount(roomCode?: string | null, channelId?: string | null): number {
  const key = getUnreadChannelKey(roomCode, channelId);
  if (!key) return 0;
  try {
    if (typeof localStorage === "undefined") return 0;
    const parsed: unknown = JSON.parse(localStorage.getItem(UNREADS_STORAGE_KEY) || "{}");
    if (!parsed || typeof parsed !== "object") return 0;
    return Number((parsed as Record<string, unknown>)[key]) || 0;
  } catch {
    return 0;
  }
}

export function setChannelLastRead(
  roomCode?: string | null,
  channelId?: string | null,
  { timestamp, messageId }: { timestamp?: number; messageId?: string | null } = {}
): void {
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

export function clearAllLastRead(): void {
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
  messages: Array<UnreadMessageLike | null | undefined> = [],
  {
    lastReadTimestamp = 0,
    lastReadMessageId = null,
    unreadCount = 0,
    currentUserId = null,
  }: UnreadAnchorOptions = {}
): number {
  if (!Array.isArray(messages) || messages.length === 0) return -1;

  const isOwnMessage = (msg: UnreadMessageLike | null | undefined): boolean => {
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

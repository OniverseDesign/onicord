import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { notificationManager } from "../lib/notificationManager";
import { soundEngine } from "../lib/soundEngine";
import { getStoredGeneralSettings, normalizeGeneralSettings } from "../lib/generalSettings";
import { getNotificationAuthor } from "../lib/profileUtils";
import i18n from "../i18n/config";
import {
  extractAttachmentsFromText,
  normalizeChatMessage,
  parseClientSearchQuery,
  matchParsedSearchQuery,
  processHistoryWithReactions,
} from "../lib/chat/chatMessageUtils";

export {
  extractAttachmentsFromText,
  normalizeChatMessage,
  parseClientSearchQuery,
  matchParsedSearchQuery,
};

import type { ChatReplyRef } from "../types/domain";

interface ChatMessageLike {
  id: string;
  roomCode?: string;
  channelId?: string;
  authorId?: string;
  authorName?: string;
  authorNickname?: string;
  user?: { nickname?: string; avatar?: string | null };
  text?: string;
  rawText?: string;
  timestamp?: number;
  isOptimistic?: boolean;
  isEphemeral?: boolean;
  expiresAt?: number;
  replyTo?: ChatReplyRef | null;
  isComplement?: boolean;
  complementId?: string;
  complementName?: string;
  isNudge?: boolean;
  threadParentId?: string;
  title?: string;
  edited?: boolean;
  reactions?: Record<string, string[]>;
  clientTempId?: string;
  serverId?: string;
  [key: string]: unknown;
}

interface ChannelCacheEntry {
  messages: ChatMessageLike[];
  pinnedIds: string[];
}

interface FileProgressState {
  progress: number;
  done: boolean;
  error?: string;
  localPath?: string | null;
}

interface TypingUserEntry {
  nickname: string;
  timeoutId: ReturnType<typeof setTimeout>;
  [key: string]: unknown;
}

interface ChatServerLike {
  id?: string;
  roomCode?: string;
  name?: string;
  channels?: Array<{ id: string; name?: string }>;
  roles?: Array<{ id: string | number; name?: string }>;
  userRoles?: Record<string, string | number | Array<string | number>>;
  plugins?: Array<{ id: string; enabled?: boolean }>;
  [key: string]: unknown;
}

interface ChatProfileLike {
  id?: string;
  nickname?: string;
  general?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface UseChatMessagesParams {
  roomCode?: string | null;
  channelId?: string | null;
  profile?: ChatProfileLike | null;
  server?: ChatServerLike | null;
  searchQuery?: string;
  onMessagesUpdate?: (messages: ChatMessageLike[]) => void;
  messagesCountRef?: React.MutableRefObject<number>;
  setVisibleCount?: React.Dispatch<React.SetStateAction<number>>;
  bottomRef?: React.RefObject<HTMLElement | null>;
  chatContainerRef?: React.RefObject<HTMLElement | null>;
}

const MAX_CACHED_CHANNELS = 30;
const channelHistoryCache = new Map<string, ChannelCacheEntry>();

function getChannelCacheKey(roomCode: string | null | undefined, channelId: string | null | undefined): string | null {
  return roomCode && channelId ? `${roomCode}:${channelId}` : null;
}

function writeChannelCache(key: string | null, entry: ChannelCacheEntry): void {
  if (!key) return;
  if (channelHistoryCache.has(key)) {
    channelHistoryCache.delete(key);
  } else if (channelHistoryCache.size >= MAX_CACHED_CHANNELS) {
    const oldestKey = channelHistoryCache.keys().next().value;
    if (oldestKey) channelHistoryCache.delete(oldestKey);
  }
  channelHistoryCache.set(key, entry);
}

export function useChatMessages({
  roomCode,
  channelId,
  profile,
  server,
  searchQuery = "",
  onMessagesUpdate,
  messagesCountRef,
  setVisibleCount,
  bottomRef,
  chatContainerRef,
}: UseChatMessagesParams) {
  const initialCacheKey = getChannelCacheKey(roomCode, channelId);
  const initialCacheEntry = initialCacheKey ? channelHistoryCache.get(initialCacheKey) : null;
  const [messages, setMessages] = useState<ChatMessageLike[]>(() => initialCacheEntry?.messages || []);
  const [loading, setLoading] = useState(() => !initialCacheEntry);
  const [fileProgress, setFileProgress] = useState<Record<string, FileProgressState>>({});
  const [pinnedMsgIds, setPinnedMsgIds] = useState<string[]>(() => initialCacheEntry?.pinnedIds || []);
  const [typingUsers, setTypingUsers] = useState<Record<string, TypingUserEntry>>({});
  const [isNudging, setIsNudging] = useState(false);
  const [historicalSearchResults, setHistoricalSearchResults] = useState<ChatMessageLike[]>([]);
  const loadedCacheKeyRef = useRef<string | null>(initialCacheEntry ? initialCacheKey : null);
  const focusTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkedAttachmentIdsRef = useRef(new Set<string>());
  const autoDownloadingIdsRef = useRef(new Set<string>());
  const serverRef = useRef<ChatServerLike | null | undefined>(server);
  useEffect(() => {
    serverRef.current = server;
  }, [server]);
  const generalSettingsRef = useRef(
    profile?.general ? normalizeGeneralSettings(profile.general) : getStoredGeneralSettings()
  );

  useEffect(() => {
    if (profile?.general) {
      generalSettingsRef.current = normalizeGeneralSettings(profile.general);
    }
  }, [profile?.general]);

  useEffect(() => {
    const handleSettingsUpdate = (e: Event) => {
      const custom = e as CustomEvent<Record<string, unknown>>;
      if (custom.detail) {
        generalSettingsRef.current = normalizeGeneralSettings({
          ...generalSettingsRef.current,
          ...custom.detail,
        });
      }
    };
    window.addEventListener("onicord:general-settings-updated", handleSettingsUpdate);
    return () => {
      window.removeEventListener("onicord:general-settings-updated", handleSettingsUpdate);
    };
  }, []);

  useEffect(() => {
    checkedAttachmentIdsRef.current.clear();
    autoDownloadingIdsRef.current.clear();
  }, [channelId, roomCode]);

  const onMessagesUpdateRef = useRef(onMessagesUpdate);
  useEffect(() => {
    onMessagesUpdateRef.current = onMessagesUpdate;
  });

  useEffect(() => {
    onMessagesUpdateRef.current?.(messages);
  }, [messages]);

  useEffect(() => {
    setLoading(true);
    setMessages([]);
    setPinnedMsgIds([]);
    if (messagesCountRef) messagesCountRef.current = 0;
  }, [channelId, roomCode]);

  // Track file progress from Electron
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.onFileProgress) return;

    const unsubProgress = api.onFileProgress((rawData: unknown) => {
      const data = rawData as {
        fileId?: string;
        progress?: number;
        done?: boolean;
        error?: string;
        localPath?: string | null;
      } | null | undefined;
      if (!data || !data.fileId) return;
      const fileId = data.fileId;

      setFileProgress((prev) => {
        const current = prev[fileId];

        if (
          current &&
          current.progress === data.progress &&
          current.done === data.done &&
          current.error === data.error &&
          current.localPath === data.localPath
        ) {
          return prev;
        }

        return {
          ...prev,
          [fileId]: {
            progress:
              data.progress !== undefined
                ? data.progress
                : current?.progress || 0,
            done: Boolean(data.done),
            error: data.error,
            localPath: data.localPath || current?.localPath || null,
          },
        };
      });
    });

    return () => {
      unsubProgress?.();
    };
  }, []);

  // Plugin outbound messages
  useEffect(() => {
    if (window.electronAPI?.onPluginChatMessageOutbound) {
      const cleanup = window.electronAPI.onPluginChatMessageOutbound((rawPayload: unknown) => {
        const { pluginId, message } = (rawPayload || {}) as {
          pluginId?: string;
          message?: { complementName?: string; text?: string; content?: string; avatar?: string | null };
        };
        const msgData = message || {};
        const msgObj = normalizeChatMessage({
          id: `plugin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          isComplement: true,
          complementName: msgData.complementName || "Complemento",
          text: msgData.text || msgData.content || "",
          timestamp: Date.now(),
          authorId: `bot_${pluginId}`,
          user: {
            nickname: msgData.complementName || "Complemento",
            avatar: msgData.avatar || null,
          },
        }) as ChatMessageLike;
        setMessages((prev) => [...prev, msgObj]);
      });
      return cleanup;
    }
  }, []);

  // Plugin clear outbound
  useEffect(() => {
    if (window.electronAPI?.onPluginChatClearOutbound) {
      const cleanup = window.electronAPI.onPluginChatClearOutbound((rawPayload: unknown) => {
        const { pluginId } = (rawPayload || {}) as { pluginId?: string };
        setMessages((prev) => prev.filter((m) => !m.isComplement || (m.authorId !== `bot_${pluginId}` && m.complementId !== pluginId)));
      });
      return cleanup;
    }
  }, []);

  // Historical file downloads and background auto-download check
  useEffect(() => {
    if (!messages || messages.length === 0) return;

    const checkDownloadsAndAutoDownload = async () => {
      const updatedProgressUpdates: Record<string, FileProgressState> = {};
      const newAttachmentsToCheck: Array<{ id: string; name?: string; size?: number; isMyMessage: boolean }> = [];

      for (const msg of messages) {
        const atts = extractAttachmentsFromText(msg.text) as Array<{ id?: string; name?: string; size?: number }>;
        const isMyMessage = Boolean(
          (profile?.id && (msg.authorId === profile.id || msg.authorId === "self")) ||
          msg.authorId === "self" ||
          (profile?.nickname && (msg.authorName === profile.nickname || msg.user?.nickname === profile.nickname))
        );

        for (const att of atts) {
          if (att && att.id && !checkedAttachmentIdsRef.current.has(att.id)) {
            checkedAttachmentIdsRef.current.add(att.id);
            newAttachmentsToCheck.push({ ...att, id: att.id, isMyMessage });
          }
        }
      }

      if (newAttachmentsToCheck.length === 0) return;

      const currentGen = generalSettingsRef.current;
      const isAutoEnabled = currentGen?.autoDownloadFiles !== false;
      const maxMB = currentGen?.autoDownloadMaxSizeMB ?? 500;
      const maxBytes = maxMB === -1 ? Infinity : maxMB * 1024 * 1024;
      const downloadDir = currentGen?.downloadDirectory || undefined;

      const pendingAutoDownloads: Array<{ id: string; name?: string; size?: number; isMyMessage: boolean }> = [];
      for (const att of newAttachmentsToCheck) {
        try {
          let savedPath = null;
          // If file was sent by the local user, look up in their local uploads index
          if (att.isMyMessage && window.electronAPI?.fetchUploadedLocalPath && roomCode) {
            savedPath = await window.electronAPI.fetchUploadedLocalPath(roomCode, att.id);
          }
          // Otherwise, query download history registry and shared media index
          if (!savedPath && window.electronAPI?.fetchMediaLocalPath) {
            savedPath = await window.electronAPI.fetchMediaLocalPath(att.id, roomCode);
          }

          if (savedPath) {
            updatedProgressUpdates[att.id] = {
              progress: 100,
              done: true,
              localPath: savedPath,
            };
          } else if (
            !att.isMyMessage && // Never auto-download own files that already exist on disk
            isAutoEnabled &&
            window.electronAPI?.downloadFile &&
            roomCode &&
            !autoDownloadingIdsRef.current.has(att.id)
          ) {
            const fileSize = typeof att.size === "number" ? att.size : 0;
            if (fileSize <= maxBytes) {
              pendingAutoDownloads.push(att);
            }
          }
        } catch (e) {
          console.error("Error consultando ruta local de adjunto:", e);
        }
      }

      if (Object.keys(updatedProgressUpdates).length > 0) {
        setFileProgress((prev) => ({
          ...prev,
          ...updatedProgressUpdates,
        }));
      }

      if (pendingAutoDownloads.length > 0) {
        for (const att of pendingAutoDownloads) {
          if (autoDownloadingIdsRef.current.has(att.id)) continue;
          autoDownloadingIdsRef.current.add(att.id);
          try {
            const res = (await window.electronAPI?.downloadFile(roomCode, att.id, att.name, att.size, {
              autoDownload: true,
              customDir: downloadDir,
            })) as { done?: boolean; filePath?: string } | null | undefined;
            if (res?.done && res?.filePath) {
              setFileProgress((prev) => ({
                ...prev,
                [att.id]: {
                  progress: 100,
                  done: true,
                  localPath: res.filePath,
                },
              }));
            }
          } catch (e) {
            console.warn("[AutoDownload] Error auto-descargando archivo:", att.name, e);
            autoDownloadingIdsRef.current.delete(att.id);
          }
        }
      }
    };

    checkDownloadsAndAutoDownload();
  }, [messages, roomCode, profile?.id, profile?.nickname]);

  // Keep the in-memory channel cache synced with live updates for the active loaded channel
  useEffect(() => {
    const cacheKey = getChannelCacheKey(roomCode, channelId);
    if (!cacheKey || loadedCacheKeyRef.current !== cacheKey) return;
    writeChannelCache(cacheKey, { messages, pinnedIds: pinnedMsgIds });
  }, [roomCode, channelId, messages, pinnedMsgIds]);

  // Main chat synchronization and history loading
  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    if (!roomCode || !channelId) {
      loadedCacheKeyRef.current = null;
      setLoading(false);
      return;
    }

    const cacheKey = getChannelCacheKey(roomCode, channelId);
    const cached = cacheKey ? channelHistoryCache.get(cacheKey) : null;
    let isCancelled = false;

    const fetchFreshHistory = (showLoading = true) => {
      if (showLoading) {
        setLoading(true);
      }

      api
        .getChatHistory(roomCode, channelId)
        .then((history) => {
          if (isCancelled) return;
          const raw = (history || []) as unknown as ChatMessageLike[];
          const now = Date.now();
          const { messages: processedHistory, pinnedIds } = processHistoryWithReactions(raw) as {
            messages: ChatMessageLike[];
            pinnedIds: string[];
          };
          const historialMensajes = processedHistory.filter(
            (m) => !(m?.isEphemeral && m?.expiresAt && m.expiresAt <= now)
          );
          const sortedHistory = [...historialMensajes].sort(
            (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
          );
          loadedCacheKeyRef.current = cacheKey;
          writeChannelCache(cacheKey, { messages: sortedHistory, pinnedIds });
          setPinnedMsgIds(pinnedIds);
          setMessages(sortedHistory);
          if (showLoading) {
            setVisibleCount?.(Math.min(40, historialMensajes.length));
            setLoading(false);
          }
        })
        .catch((err) => {
          if (isCancelled) return;
          console.error("Error cargando historial", err);
          if (showLoading) {
            setLoading(false);
          }
        });
    };

    if (cached) {
      loadedCacheKeyRef.current = cacheKey;
      setMessages(cached.messages);
      setPinnedMsgIds(cached.pinnedIds);
      setVisibleCount?.(Math.min(40, cached.messages.length));
      setLoading(false);
      fetchFreshHistory(false);
    } else {
      loadedCacheKeyRef.current = null;
      fetchFreshHistory(true);
    }

    const unsubRoomJoined = api.onRoomJoined?.((data) => {
      if (data?.code === roomCode) fetchFreshHistory(false);
    });

    const unsubRoomCreated = api.onRoomCreated?.((data) => {
      if (data?.code === roomCode) fetchFreshHistory(false);
    });

    const unsubSyncComplete = api.onSyncComplete?.((data) => {
      if (
        data?.type === "sticker_pack_imported" ||
        data?.type === "sticker_imported" ||
        data?.type === "emoji_pack_imported" ||
        data?.type === "emoji_imported" ||
        data?.type === "emoji_updated" ||
        data?.type === "emoji_deleted"
      ) {
        return;
      }
      fetchFreshHistory(false);
    });

    const unsub = api.onChatMessage(async (rawMsg) => {
      const msg = rawMsg as unknown as ChatMessageLike;
      if (
        msg.roomCode !== roomCode ||
        (msg.channelId || "general") !== channelId
      )
        return;

      if (msg.text?.startsWith("[REACTION_ACTION]:")) {
        if (msg.authorId === profile?.id || msg.authorId === "self") return;

        try {
          const payloadStr = msg.text.replace("[REACTION_ACTION]:", "");
          const { messageId, emoji, userId } = JSON.parse(payloadStr);
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== messageId) return m;
              const currentReactions = m.reactions ? { ...m.reactions } : {};
              const userList = currentReactions[emoji] ? [...currentReactions[emoji]] : [];
              const idx = userList.indexOf(userId);
              if (idx >= 0) {
                userList.splice(idx, 1);
              } else {
                userList.push(userId);
              }
              if (userList.length === 0) delete currentReactions[emoji];
              else currentReactions[emoji] = userList;
              return { ...m, reactions: currentReactions };
            })
          );
        } catch (err) {
          console.error("Error procesando reacción remota:", err);
        }
        return;
      }

      if (msg.text?.startsWith("[EDIT_MESSAGE]:")) {
        try {
          const payloadStr = msg.text.replace("[EDIT_MESSAGE]:", "");
          const { messageId, newText } = JSON.parse(payloadStr);
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id === messageId) {
                return { ...m, text: newText, edited: true };
              }
              return m;
            })
          );
        } catch (err) {
          console.error("Error procesando EDIT_MESSAGE remota:", err);
        }
        return;
      }

      if (msg.text?.startsWith("[PIN_ACTION]:")) {
        try {
          const payloadStr = msg.text.replace("[PIN_ACTION]:", "");
          const { messageId, isPinned } = JSON.parse(payloadStr);
          setPinnedMsgIds((prev) => {
            if (isPinned) {
              return prev.includes(messageId) ? prev : [...prev, messageId];
            } else {
              return prev.filter((id) => id !== messageId);
            }
          });
        } catch (err) {
          console.error("Error procesando PIN_ACTION remota:", err);
        }
        return;
      }

      if (msg.text?.startsWith("[PLUGIN_ACTION]:")) {
        try {
          const payloadStr = msg.text.replace("[PLUGIN_ACTION]:", "");
          const { pluginId, action, targetId, data } = JSON.parse(payloadStr);

          if (targetId && action && data) {
            setMessages((prevMsgs) =>
              prevMsgs.map((m) => {
                if (!m.text || !m.text.startsWith("[PLUGIN_EMBED]:")) return m;

                try {
                  const jsonStr = m.text.substring("[PLUGIN_EMBED]:".length);
                  const embedPayload = JSON.parse(jsonStr);
                  const pollId = embedPayload.data?.pollId || m.id;

                  if (pollId !== targetId && m.id !== targetId) return m;

                  if (embedPayload.type === "poll" && embedPayload.data) {
                    const { optionId, voter } = data;
                    if (!voter || !voter.id) return m;

                    embedPayload.data.options = (embedPayload.data.options || []).map((opt: { id?: string; voters?: Array<{ id?: string }> }) => {
                      const filteredVoters = (opt.voters || []).filter(
                        (v) => v.id !== voter.id
                      );
                      if (opt.id === optionId) {
                        filteredVoters.push(voter);
                      }
                      return { ...opt, voters: filteredVoters };
                    });

                    return {
                      ...m,
                      text: `[PLUGIN_EMBED]:${JSON.stringify(embedPayload)}`,
                    };
                  }
                } catch (e) {
                  console.error("Error actualizando PLUGIN_EMBED con acción remota:", e);
                }
                return m;
              })
            );
          }
        } catch (err) {
          console.error("Error procesando PLUGIN_ACTION en tiempo real:", err);
        }
        return;
      }

      let rawNudgeText = msg.text || "";
      if (typeof rawNudgeText === "string" && rawNudgeText.trim().startsWith("{")) {
        try {
          const parsed = JSON.parse(rawNudgeText);
          if (parsed.body) rawNudgeText = parsed.body;
        } catch {}
      }

      if (typeof rawNudgeText === "string" && (rawNudgeText.includes("[NUDGE_MESSAGE]") || rawNudgeText.startsWith("[NUDGE_MESSAGE]"))) {
        const payloadNudge = rawNudgeText.replace(/.*\[NUDGE_MESSAGE\]:/, "");
        let debeVibrar = false;

        if (payloadNudge === "ALL") {
          debeVibrar = true;
        } else if (payloadNudge.startsWith("USER:")) {
          const targetNick = payloadNudge.replace("USER:", "").toLowerCase();
          if (profile?.nickname?.toLowerCase() === targetNick) {
            debeVibrar = true;
          }
        }

        if (debeVibrar) {
          setIsNudging(true);
          setTimeout(() => setIsNudging(false), 500);
        }

        return;
      }

      if (msg.authorId !== profile?.id && msg.authorId !== "self") {
        const textLower = (msg.text || "").toLowerCase();
        const myNickLower = (profile?.nickname || "").toLowerCase();
        const isDirectMention = myNickLower && textLower.includes(`@${myNickLower}`);

        const currentServer = serverRef.current || server;
        const myRoleRaw = profile?.id ? currentServer?.userRoles?.[profile.id] : undefined;
        const myRoleIds = Array.isArray(myRoleRaw)
          ? myRoleRaw
          : (myRoleRaw !== undefined ? [myRoleRaw] : []);

        const myRoleNames = (currentServer?.roles || [])
          .filter((r) => myRoleIds.includes(r.id))
          .map((r) => r.name?.toLowerCase());

        const isRoleMention = myRoleNames.some((rName) => rName && textLower.includes(`@${rName}`));

        const notifMode = localStorage.getItem(`channel_notif_mode_${channelId}`) || "all";

        const currentChannel = currentServer?.channels?.find((c) => c.id === channelId);
        let channelName = currentChannel?.name || null;
        if (!channelName) {
          if (channelId && channelId.startsWith("dm_")) {
            channelName = i18n.t("chat.directMessage", "Mensaje directo");
          } else if (channelId && channelId.startsWith("thread_")) {
            channelName = msg.title || i18n.t("chat.threadShort", "Hilo");
          }
        }
        const serverName = currentServer?.name;

        const senderInfo = getNotificationAuthor(msg, currentServer, profile);
        const senderNickname = senderInfo.nickname;
        const senderAvatar = senderInfo.avatar;

        let displayNotifText = msg.text;
        if (typeof msg.text === "string" && msg.text.startsWith("[PLUGIN_EMBED]:")) {
          try {
            const parsed = JSON.parse(msg.text.slice(15));
            if (parsed.type === "activity_invite" && parsed.data) {
              displayNotifText = parsed.data.subtitle || `Te invita a ${parsed.data.title}`;
            } else if (parsed.type === "poll" && parsed.data) {
              displayNotifText = `Encuesta: ${parsed.data.question}`;
            }
          } catch (_) {}
        }

        if (notifMode === "nothing") {
          // Muted, do not trigger anything
        } else if (notifMode === "mentions") {
          if (isDirectMention || isRoleMention) {
            notificationManager.trigger("MENTION", {
              nickname: senderNickname,
              avatar: senderAvatar,
              text: displayNotifText,
              roomCode: currentServer?.roomCode || msg.roomCode,
              channelId: channelId || msg.channelId || "general",
              serverId: currentServer?.id || msg.serverId,
              serverName,
              channelName: channelName ?? undefined,
            });
          }
        } else {
          if (isDirectMention || isRoleMention) {
            notificationManager.trigger("MENTION", {
              nickname: senderNickname,
              avatar: senderAvatar,
              text: displayNotifText,
              roomCode: currentServer?.roomCode || msg.roomCode,
              channelId: channelId || msg.channelId || "general",
              serverId: currentServer?.id || msg.serverId,
              serverName,
              channelName: channelName ?? undefined,
            });
          } else {
            notificationManager.trigger("RECEIVE_MESSAGE", {
              nickname: senderNickname,
              avatar: senderAvatar,
              text: displayNotifText,
              isCurrentChannel: document.hasFocus(),
              roomCode: currentServer?.roomCode || msg.roomCode,
              channelId: channelId || msg.channelId || "general",
              serverId: currentServer?.id || msg.serverId,
              serverName,
              channelName: channelName ?? undefined,
            });
          }
        }
      }

      setTypingUsers((prev) => {
        const next = { ...prev };
        if (msg.authorId && next[msg.authorId]) {
          clearTimeout(next[msg.authorId].timeoutId);
          delete next[msg.authorId];
        }
        return next;
      });

      const normalizedMsg = normalizeChatMessage(msg) as ChatMessageLike;

      setMessages((prev) => {
        if (prev.some((m) => m.id === normalizedMsg.id)) return prev;

        const optimisticIdx = prev.findIndex(
          (m) =>
            m.isOptimistic &&
            (m.authorId === normalizedMsg.authorId || m.authorId === "self" || m.authorId === profile?.id) &&
            (
              m.text === normalizedMsg.text ||
              m.text === msg.text ||
              (m.rawText && (m.rawText === normalizedMsg.rawText || m.rawText === msg.text)) ||
              (normalizedMsg.rawText && m.text === normalizedMsg.rawText) ||
              normalizeChatMessage(m).text === normalizedMsg.text
            )
        );

        let nuevoFeed;
        if (optimisticIdx !== -1) {
          nuevoFeed = [...prev];
          const oldOpt = prev[optimisticIdx];
          nuevoFeed[optimisticIdx] = {
            ...normalizedMsg,
            clientTempId: oldOpt.id,
          };
        } else {
          nuevoFeed = [...prev, normalizedMsg].sort(
            (a, b) => (a.timestamp || 0) - (b.timestamp || 0),
          );
          setVisibleCount?.((v) => v + 1);
        }

        return nuevoFeed;
      });
    });

    const unsubDeleted = api.onChatMessageDeleted?.((deletedId: unknown) => {
      setMessages((prev) => prev.filter((m) => m.id !== deletedId));
      soundEngine.playCue("delete");
    });

    const unsubTyping = api.onUserTyping?.((rawData: unknown) => {
      const data = (rawData || {}) as { userId?: string; channelId?: string; nickname?: string };
      const targetUserId = data.userId;
      if (
        data.channelId !== channelId ||
        !targetUserId ||
        targetUserId === profile?.id
      )
        return;

      soundEngine.playTyping();

      setTypingUsers((prev) => {
        const next = { ...prev };
        if (next[targetUserId]) clearTimeout(next[targetUserId].timeoutId);

        const timeoutId = setTimeout(() => {
          setTypingUsers((current) => {
            const updated = { ...current };
            delete updated[targetUserId];
            return updated;
          });
        }, 5000);

        next[targetUserId] = {
          nickname: data.nickname || "Alguien",
          timeoutId,
        };
        return next;
      });
    });

    return () => {
      isCancelled = true;
      unsubRoomJoined?.();
      unsubRoomCreated?.();
      unsubSyncComplete?.();
      unsub?.();
      unsubDeleted?.();
      unsubTyping?.();
      if (focusTimeoutRef.current) clearTimeout(focusTimeoutRef.current);
      setTypingUsers((current) => {
        Object.values(current).forEach((u) => clearTimeout(u.timeoutId));
        return {};
      });
    };
  }, [roomCode, channelId, profile?.id, profile?.nickname, server?.id, messagesCountRef, setVisibleCount, bottomRef, chatContainerRef]);

  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const hasActiveEphemeral = useMemo(
    () => messages.some((m) => m?.isEphemeral && m?.expiresAt),
    [messages]
  );

  useEffect(() => {
    if (!hasActiveEphemeral) return;
    const purgeExpired = () => {
      const now = Date.now();
      const expired = (messagesRef.current || []).filter(
        (m) => m?.isEphemeral && m?.expiresAt && m.expiresAt <= now
      );
      if (expired.length > 0) {
        const expiredIds = new Set(expired.map((m) => m.id));
        setMessages((prev) => prev.filter((m) => !expiredIds.has(m.id)));
        expired.forEach((m) => {
          if (!m.isOptimistic && m.id && roomCode && channelId) {
            Promise.resolve(window.electronAPI?.deleteChatMessage?.(roomCode, channelId, m.id)).catch(() => {});
          }
        });
      }
    };
    purgeExpired();
    const timer = setInterval(purgeExpired, 1000);
    return () => clearInterval(timer);
  }, [hasActiveEphemeral, roomCode, channelId]);

  // Historical full-text search across all messages and channels
  useEffect(() => {
    if (!searchQuery || !searchQuery.trim() || !roomCode) {
      setHistoricalSearchResults([]);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        if (window.electronAPI?.searchChatMessages) {
          const results = await window.electronAPI.searchChatMessages(
            roomCode,
            searchQuery,
            { channelId, limit: 100 }
          );
          if (Array.isArray(results)) {
            setHistoricalSearchResults(results);
          }
        }
      } catch (err) {
        console.error("[useChatMessages] Search error:", err);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [searchQuery, roomCode, channelId]);

  const candidateMessages = useMemo(() => {
    if (!searchQuery || !searchQuery.trim() || historicalSearchResults.length === 0) {
      return messages;
    }
    const existingIds = new Set(messages.map((m) => m.id));
    const newItems = historicalSearchResults.filter((m) => !existingIds.has(m.id));
    if (newItems.length === 0) return messages;
    const combined = [...messages, ...newItems];
    combined.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    return combined;
  }, [messages, historicalSearchResults, searchQuery]);

  const parsedSearchQuery = useMemo(
    () => parseClientSearchQuery(searchQuery),
    [searchQuery]
  );

  const filteredMessages = useMemo(() => {
    let result = candidateMessages;

    const enabledPluginIds = new Set(
      (server?.plugins || [])
        .filter((p) => p.enabled !== false)
        .map((p) => p.id)
    );

    result = result.filter((msg) => {
      if (!msg) return false;
      const normalized = normalizeChatMessage(msg);
      if (normalized.isNudge) return false;
      if (normalized.isEphemeral && normalized.expiresAt && normalized.expiresAt <= Date.now()) {
        return false;
      }
      if (normalized.isComplement) {
        const pluginId =
          normalized.complementId ||
          (typeof normalized.authorId === "string" && normalized.authorId.startsWith("bot_")
            ? normalized.authorId.slice(4)
            : null);
        if (typeof pluginId === "string" && !enabledPluginIds.has(pluginId)) {
          return false;
        }
      }
      return true;
    });

    if (!parsedSearchQuery) return result;
    return result.filter((msg) => matchParsedSearchQuery(msg, parsedSearchQuery));
  }, [candidateMessages, parsedSearchQuery, server?.plugins]);

  const mainStreamMessages = useMemo(() => {
    return filteredMessages.filter((m) => {
      if (!m) return false;
      const normalized = normalizeChatMessage(m);
      return !normalized.threadParentId;
    });
  }, [filteredMessages]);

  return {
    messages,
    setMessages,
    loading,
    fileProgress,
    setFileProgress,
    pinnedMsgIds,
    setPinnedMsgIds,
    typingUsers,
    isNudging,
    filteredMessages,
    mainStreamMessages,
  };
}

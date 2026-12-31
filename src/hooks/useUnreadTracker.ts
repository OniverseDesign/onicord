import { useState, useEffect, useCallback } from "react";
import { notificationManager } from "../lib/notificationManager";
import { updateAppBadge } from "../lib/badgeIconGenerator";
import { hasChannelAccess } from "../lib/permissionsHelper";
import { getNotificationAuthor } from "../lib/profileUtils";
import {
  clearAllLastRead,
  getChannelLastRead,
  setChannelLastRead,
} from "../lib/unreadDividerUtils";
import i18n from "../i18n/config";

interface UnreadMessageLike {
  roomCode?: string;
  channelId?: string;
  serverId?: string;
  authorId?: string;
  text?: string;
  title?: string;
  [key: string]: unknown;
}

interface UnreadServerLike {
  id: string;
  roomCode?: string;
  name?: string;
  channels?: Array<{ id: string; name?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

interface UnreadProfileLike {
  id?: string;
  nickname?: string;
  [key: string]: unknown;
}

/**
 * Resolves whether an incoming message should increment unread counts and returns
 * the matching server and unread key, or null if it should be ignored.
 */
function resolveUnreadTarget(
  msg: UnreadMessageLike | null | undefined,
  profileId: string | undefined,
  servers: UnreadServerLike[] | undefined,
  activeRoomCode: string | null | undefined,
  activeChannelId: string | null | undefined
) {
  if (
    !msg ||
    !msg.roomCode ||
    msg.authorId === profileId ||
    msg.authorId === "self" ||
    msg.text?.includes("[MUSIC_ACTION]") ||
    msg.text?.includes("[NUDGE_MESSAGE]")
  ) {
    return null;
  }

  const rawChannelId = msg.channelId || "general";
  if (msg.roomCode === activeRoomCode && rawChannelId === activeChannelId) {
    return null;
  }

  if (rawChannelId.startsWith("dm_")) {
    const parts = rawChannelId.slice(3).split("_");
    if (profileId && parts.length >= 2 && !parts.includes(profileId)) {
      return null;
    }
  }

  const targetServer = servers?.find(
    (s) =>
      (msg.roomCode && s.roomCode?.toUpperCase() === msg.roomCode.toUpperCase()) ||
      (msg.serverId && String(s.id).toUpperCase() === String(msg.serverId).toUpperCase())
  );

  if (targetServer && !rawChannelId.startsWith("dm_")) {
    const targetChannel = targetServer?.channels?.find((c) => c.id === rawChannelId);
    if (
      targetChannel &&
      !hasChannelAccess(
        targetServer as Parameters<typeof hasChannelAccess>[0],
        targetChannel as Parameters<typeof hasChannelAccess>[1],
        profileId ?? ""
      )
    ) {
      return null;
    }
  }

  return {
    key: `${msg.roomCode}_${rawChannelId}`,
    rawChannelId,
    targetServer,
  };
}

/**
 * Hook to track, persist, and manage unread message counters across P2P servers and direct channels.
 * Enforces strict isolation boundaries:
 * - Direct messages (DMs) are filtered to only count if the local profile is a recipient.
 * - Server channels are checked against role-based visibility permissions via hasChannelAccess.
 * - Respects muted servers and updates OS app dock/taskbar badges accordingly.
 */
export function useUnreadTracker(
  activeRoomCode: string | null | undefined,
  activeChannelId: string | null | undefined,
  profileOrId: UnreadProfileLike | string | null | undefined,
  servers: UnreadServerLike[] = []
) {
  const profileId: string | undefined =
    typeof profileOrId === "object" && profileOrId !== null
      ? profileOrId.id
      : typeof profileOrId === "string"
        ? profileOrId
        : undefined;
  const profileNickname = typeof profileOrId === "object" && profileOrId !== null ? profileOrId?.nickname : null;

  const [unreads, setUnreads] = useState<Record<string, number>>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("onicord_unreads") || "{}") as Record<string, number>;
      delete stored.test_channel;
      return stored;
    } catch {
      return {};
    }
  });

  useEffect(() => {
    const toPersist = { ...unreads };
    delete toPersist.test_channel;
    localStorage.setItem("onicord_unreads", JSON.stringify(toPersist));

    // Calculate total unread count while respecting muted servers
    let muted: string[] = [];
    try {
      muted = JSON.parse(localStorage.getItem("onicord_muted_servers") || "[]") as string[];
    } catch {
      muted = [];
    }

    const total = Object.entries(unreads).reduce((acc, [key, count]) => {
      const roomCode = key.split("_")[0];
      if (Array.isArray(muted) && muted.includes(roomCode)) return acc;
      return acc + (Number(count) || 0);
    }, 0);

    updateAppBadge(total);
  }, [unreads]);

  useEffect(() => {
    if (activeRoomCode && activeChannelId) {
      const key = `${activeRoomCode}_${activeChannelId}`;
      if (unreads[key]) {
        setUnreads((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    }
  }, [activeRoomCode, activeChannelId, unreads]);

  useEffect(() => {
    const handleTestUnread = (e: Event) => {
      const { roomCode, channelId, count, reset } = (
        e as CustomEvent<{ roomCode?: string; channelId?: string; count?: number; reset?: boolean }>
      ).detail || {};
      if (reset) {
        try {
          localStorage.removeItem("onicord_unreads");
          localStorage.setItem("onicord_unreads", "{}");
          clearAllLastRead();
        } catch (_) {}
        setUnreads({});
        updateAppBadge(0);
        return;
      }
      if (roomCode && channelId) {
        const key = `${roomCode}_${channelId}`;
        setUnreads((prev) => ({
          ...prev,
          [key]: count !== undefined ? count : (prev[key] || 0) + 1,
        }));
      } else if (count !== undefined) {
        setUnreads((prev) => ({
          ...prev,
          test_channel: count,
        }));
      }
    };
    window.addEventListener("onicord:test-unread", handleTestUnread);
    return () => window.removeEventListener("onicord:test-unread", handleTestUnread);
  }, []);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.consumeHeadlessUnreads || !profileId || !Array.isArray(servers) || servers.length === 0) {
      return;
    }

    let cancelled = false;
    api.consumeHeadlessUnreads().then((queued) => {
      if (cancelled || !Array.isArray(queued) || queued.length === 0) return;
      const increments: Record<string, number> = {};
      for (const msg of queued) {
        const resolved = resolveUnreadTarget(
          msg as UnreadMessageLike,
          profileId,
          servers,
          activeRoomCode,
          activeChannelId
        );
        if (resolved) {
          increments[resolved.key] = (increments[resolved.key] || 0) + 1;
        }
      }
      const keys = Object.keys(increments);
      if (keys.length === 0) return;
      setUnreads((prev) => {
        const next = { ...prev };
        for (const key of keys) {
          next[key] = (next[key] || 0) + increments[key];
        }
        return next;
      });
    }).catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [profileId, servers, activeRoomCode, activeChannelId]);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    const unsub = api.onChatMessage((rawMsg) => {
      const msg = rawMsg as unknown as UnreadMessageLike;
      const resolved = resolveUnreadTarget(
        msg,
        profileId,
        servers,
        activeRoomCode,
        activeChannelId
      );
      if (!resolved) return;

      const { key, rawChannelId, targetServer } = resolved;

      setUnreads((prev) => ({
        ...prev,
        [key]: (prev[key] || 0) + 1,
      }));

      let isMuted = false;
      try {
        const muted = JSON.parse(localStorage.getItem("onicord_muted_servers") || "[]");
        isMuted = Array.isArray(muted) && muted.includes(msg.roomCode);
      } catch (err) {}

      if (!isMuted) {
        const targetChannel = targetServer?.channels?.find(
          (c) => c.id === rawChannelId
        );

        let channelName = targetChannel?.name || null;
        if (!channelName) {
          if (rawChannelId && rawChannelId.startsWith("dm_")) {
            channelName = i18n.t("chat.directMessage", "Mensaje directo");
          } else if (rawChannelId && rawChannelId.startsWith("thread_")) {
            channelName = msg.title || i18n.t("chat.threadShort", "Hilo");
          }
        }
        const serverName = targetServer?.name;

        const profileObj = typeof profileOrId === "object" ? profileOrId : null;
        const senderInfo = getNotificationAuthor(msg, targetServer, profileObj);
        const senderNickname = senderInfo.nickname;
        const senderAvatar = senderInfo.avatar;

        const textLower = (msg.text || "").toLowerCase();
        const myName = (profileNickname || "").toLowerCase();
        const isDirectMention =
          (myName && textLower.includes(`@${myName}`)) ||
          (profileId && (textLower.includes(`<@${profileId}>`) || textLower.includes(`@${profileId}`))) ||
          textLower.includes("@everyone") ||
          textLower.includes("@here");

        if (isDirectMention) {
          notificationManager.trigger("MENTION", {
            nickname: senderNickname,
            avatar: senderAvatar,
            text: msg.text,
            roomCode: msg.roomCode,
            channelId: msg.channelId || "general",
            serverId: targetServer?.id || msg.serverId,
            serverName,
            channelName: channelName ?? undefined,
          });
        } else {
          notificationManager.trigger("RECEIVE_MESSAGE", {
            nickname: senderNickname,
            avatar: senderAvatar,
            text: msg.text,
            isCurrentChannel: false,
            roomCode: msg.roomCode,
            channelId: msg.channelId || "general",
            serverId: targetServer?.id || msg.serverId,
            serverName,
            channelName: channelName ?? undefined,
          });
        }
      }
    });

    return () => unsub?.();
  }, [activeRoomCode, activeChannelId, profileId, profileNickname, servers]);

  const getServerUnreadCount = useCallback(
    (roomCode: string | null | undefined): number => {
      if (!roomCode) return 0;

      try {
        const muted = JSON.parse(localStorage.getItem("onicord_muted_servers") || "[]");
        if (Array.isArray(muted) && muted.includes(roomCode)) {
          return 0;
        }
      } catch (err) {}

      const targetServer = servers?.find(
        (s) => s.roomCode?.toUpperCase() === roomCode.toUpperCase()
      );

      return Object.entries(unreads)
        .filter(([key, count]) => {
          if (!key.startsWith(`${roomCode}_`) || !count) return false;
          const channelId = key.slice(roomCode.length + 1);

          // If DM, check whether it matches the local user
          if (channelId.startsWith("dm_")) {
            const parts = channelId.slice(3).split("_");
            if (profileId && parts.length >= 2 && !parts.includes(profileId)) {
              return false;
            }
            return true;
          }

          // If server has channels, exclude channels without access permissions
          if (targetServer?.channels && targetServer.channels.length > 0) {
            const ch = targetServer.channels.find((c) => c.id === channelId);
            if (
              ch &&
              !hasChannelAccess(
                targetServer as Parameters<typeof hasChannelAccess>[0],
                ch as Parameters<typeof hasChannelAccess>[1],
                profileId ?? ""
              )
            ) {
              return false;
            }
          }
          return true;
        })
        .reduce((total, [_, count]) => total + count, 0);
    },
    [unreads, servers, profileId],
  );

  const getChannelUnreadCount = useCallback(
    (roomCode: string | null | undefined, channelId: string | null | undefined): number => {
      if (!roomCode || !channelId) return 0;
      return unreads[`${roomCode}_${channelId}`] || 0;
    },
    [unreads],
  );

  const markChannelAsRead = useCallback((roomCode: string | null | undefined, channelId: string | null | undefined) => {
    if (!roomCode || !channelId) return;
    if (roomCode !== activeRoomCode || channelId !== activeChannelId) {
      setChannelLastRead(roomCode, channelId, { timestamp: Date.now() });
    }
    const key = `${roomCode}_${channelId}`;
    setUnreads((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, [activeRoomCode, activeChannelId]);

  const markServerAsRead = useCallback((roomCode: string | null | undefined) => {
    if (!roomCode) return;
    setUnreads((prev) => {
      const next: Record<string, number> = {};
      let changed = false;
      const prefix = `${roomCode}_`;
      for (const [k, v] of Object.entries(prev)) {
        if (k.startsWith(prefix)) {
          changed = true;
        } else {
          next[k] = v;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  // Listen for global mark-as-read event emitted from any component
  useEffect(() => {
    const handleGlobalMarkRead = (e: Event) => {
      const { roomCode, channelId, all } = (
        e as CustomEvent<{ roomCode?: string; channelId?: string; all?: boolean }>
      ).detail || {};
      if (all) {
        setUnreads({});
        return;
      }
      if (roomCode && channelId) {
        markChannelAsRead(roomCode, channelId);
      } else if (roomCode) {
        markServerAsRead(roomCode);
      }
    };
    window.addEventListener("onicord:mark-as-read", handleGlobalMarkRead);
    return () => window.removeEventListener("onicord:mark-as-read", handleGlobalMarkRead);
  }, [markChannelAsRead, markServerAsRead]);

  return {
    getServerUnreadCount,
    getChannelUnreadCount,
    markChannelAsRead,
    markServerAsRead,
    getChannelLastRead,
    updateChannelLastRead: setChannelLastRead,
  };
}

import { canSpeakInChannel, checkPermission, hasChannelAccess } from "./permissionsHelper";
import { ONICORD_COMMANDS } from "./commands";
import { normalizeGeneralSettings } from "./generalSettings";
import { normalizeAudioSettings } from "./audioSettings";
import { applyDynamicTheme } from "./colors";
import { soundEngine } from "./soundEngine";
import { useStreamerModeStore } from "../stores/useStreamerModeStore";
import { getCustomEmojis, replaceShortcodesInText } from "./emojiData";
import { containsReservedProtocolPrefix, summarizeMessageForAi } from "./aiCopilotTools";
import { WB_COLORS } from "../components/whiteboard/whiteboardConstants";
import type { ChatReplyRef } from "../types/domain";

type AnyRecord = Record<string, unknown>;

interface CopilotChannel {
  id: string;
  name?: string;
  type?: string;
  tags?: string[];
  [key: string]: unknown;
}

interface CopilotRole {
  id: string;
  name?: string;
  [key: string]: unknown;
}

interface CopilotMember {
  id: string;
  nickname?: string | null;
  username?: string;
  status?: string;
  roleIds?: string[];
  [key: string]: unknown;
}

interface CopilotVoiceMember {
  peerId?: string | null;
  id?: string;
  [key: string]: unknown;
}

interface CopilotServer {
  roomCode?: string;
  name?: string;
  channels?: CopilotChannel[];
  roles?: CopilotRole[];
  plugins?: Array<string | { id?: string; name?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

interface CopilotProfile {
  id?: string;
  nickname?: string;
  general?: AnyRecord;
  audio?: AnyRecord;
  overlay?: AnyRecord;
  [key: string]: unknown;
}

interface CopilotMessage {
  id?: string;
  authorId?: string;
  authorNickname?: string;
  authorName?: string;
  authorAvatar?: string | null;
  avatar?: string | null;
  text?: string;
  content?: string;
  isSystemMessage?: boolean;
  threadParentId?: string | null;
  isComplement?: boolean;
  complementName?: string | null;
  [key: string]: unknown;
}

interface CopilotVoiceState {
  muted?: boolean;
  deafened?: boolean;
  toggleMute?: () => Promise<unknown> | unknown;
  toggleDeafen?: () => Promise<unknown> | unknown;
}

interface WhiteboardElementLike {
  id: string;
  type?: string;
  text?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  locked?: boolean;
  deleted?: boolean;
  fromId?: string | null;
  toId?: string | null;
  style?: AnyRecord;
  updatedAt?: number;
  updatedBy?: string;
  [key: string]: unknown;
}

interface WhiteboardStorageState {
  clearedAt?: number;
  elements?: WhiteboardElementLike[];
}

interface WhiteboardUpdatePatch {
  id: string;
  text?: string;
  x?: number | string;
  y?: number | string;
  w?: number | string;
  h?: number | string;
  color?: string;
}

export interface CreateAiCopilotRoomContextParams {
  server?: CopilotServer | null;
  textChannelId?: string | null;
  activeTextChannel?: CopilotChannel | null;
  resolvedDmUser?: { id?: string; nickname?: string | null; [key: string]: unknown } | null;
  profile?: CopilotProfile | null;
  sanitizedMembersList?: CopilotMember[];
  voiceMembersDisplay?: CopilotVoiceMember[];
  voice?: CopilotVoiceState | null;
  selectedVoiceChannelId?: string | null;
  onSelectVoiceChannel?: (channelId: string | null) => Promise<unknown> | unknown;
  onSelectTextChannel?: (channelId: string) => Promise<unknown> | unknown;
  onSendThreadReply?: (parentId: string, text: string, replyData?: ChatReplyRef | null) => Promise<unknown> | unknown;
  pinnedMsgIds?: string[];
  roomMessagesRef?: { current?: CopilotMessage[] | null };
  onSendChatMessage?: (payload: string) => Promise<unknown> | unknown;
  onToggleReaction?: (msgId: string, emoji: string) => Promise<unknown> | unknown;
  onProfileChange?: (saved: unknown) => void;
}

function dispatchLiveWhiteboardOp(
  roomCode: string | undefined,
  channelId: string,
  payload: AnyRecord
): Promise<unknown> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 150);

    window.dispatchEvent(
      new CustomEvent("onicord:whiteboard-copilot-op", {
        detail: {
          roomCode,
          channelId,
          ...payload,
          resolve: (res: unknown) => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(res);
            }
          },
        },
      })
    );
  });
}

function syncWhiteboardLocalStorage(
  roomCode: string | undefined,
  channelId: string,
  updater: (prev: WhiteboardStorageState) => WhiteboardStorageState
): void {
  const key = `onicord_wb_${roomCode}_${channelId}`;
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as WhiteboardStorageState) : { clearedAt: 0, elements: [] };
    const next = updater(parsed);
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function createAiCopilotRoomContext({
  server,
  textChannelId,
  activeTextChannel,
  resolvedDmUser,
  profile,
  sanitizedMembersList = [],
  voiceMembersDisplay = [],
  voice,
  selectedVoiceChannelId = null,
  onSelectVoiceChannel,
  onSelectTextChannel,
  onSendThreadReply,
  pinnedMsgIds = [],
  roomMessagesRef,
  onSendChatMessage,
  onToggleReaction,
  onProfileChange,
}: CreateAiCopilotRoomContextParams) {
  const roomCode = server?.roomCode ?? "";
  const channelId = textChannelId ?? "";
  const userId = profile?.id;

  const canPostInActiveChannel = (deniedMsg = "Permission denied: you do not have permission to interact in this channel.") => {
    if (resolvedDmUser) return { ok: true };
    if (
      !activeTextChannel ||
      !hasChannelAccess(server, activeTextChannel, userId ?? "") ||
      !checkPermission(server, userId ?? "", "send_messages") ||
      !canSpeakInChannel(server, activeTextChannel, userId ?? "")
    ) {
      return { ok: false, blocked: true, error: deniedMsg };
    }
    return { ok: true };
  };

  const dispatchComposerEvent = (eventName: string): Promise<AnyRecord> =>
    new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({ ok: false, error: "Active channel composer did not respond." });
        }
      }, 1500);

      window.dispatchEvent(
        new CustomEvent(eventName, {
          detail: {
            roomCode,
            channelId: textChannelId,
            resolve: (res: AnyRecord | null | undefined) => {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(res || { ok: true });
              }
            },
          },
        })
      );
    });

  const buildReplyToSnapshot = (targetId: string | null | undefined) => {
    if (!targetId) return null;
    const found = (roomMessagesRef?.current || []).find((m) => m && m.id === targetId);
    if (!found) return null;

    let cleanReplyText = found.text || found.content || "";
    if (typeof cleanReplyText === "string" && cleanReplyText.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(cleanReplyText);
        if (parsed && parsed.body !== undefined) {
          cleanReplyText = parsed.body;
        }
      } catch (_) {}
    }
    cleanReplyText = String(cleanReplyText || "");
    if (cleanReplyText.length > 200) {
      cleanReplyText = `${cleanReplyText.slice(0, 200)}...`;
    }
    const avatar = found.authorAvatar || found.avatar || null;
    const safeAvatar =
      avatar && typeof avatar === "string" && avatar.startsWith("data:") ? null : avatar;

    return {
      id: found.id,
      authorId: found.authorId || null,
      text: cleanReplyText,
      authorNickname: found.authorNickname || found.authorName || "User",
      authorAvatar: safeAvatar,
      isComplement: Boolean(found.isComplement),
      complementName: found.complementName || null,
    };
  };

  const resolveServerChannel = (targetChannelId: string | null | undefined) => {
    const cid = targetChannelId || textChannelId;
    if (!cid || String(cid).startsWith("dm_")) return null;
    const ch = (server?.channels || []).find((c) => c.id === cid);
    if (!ch) return null;
    if (!hasChannelAccess(server, ch, userId ?? "")) return null;
    return ch;
  };

  const resolveWhiteboardChannel = (targetChannelId: string | null | undefined) => {
    if (targetChannelId) {
      const ch = resolveServerChannel(targetChannelId);
      return ch?.type === "whiteboard" ? ch : null;
    }
    if (activeTextChannel?.type === "whiteboard" && !resolvedDmUser) {
      return activeTextChannel;
    }
    const firstWb = (server?.channels || []).find(
      (c) => c.type === "whiteboard" && hasChannelAccess(server, c, userId ?? "")
    );
    return firstWb || null;
  };

  const getSafeSettingsSnapshot = () => {
    const gen = normalizeGeneralSettings(profile?.general) as unknown as AnyRecord;
    const aud = normalizeAudioSettings(profile?.audio) as unknown as AnyRecord;
    const ovl = profile?.overlay || {};
    const themeMode = localStorage.getItem("onicord_theme_mode") || "dark";
    const streamerManual = useStreamerModeStore.getState().manualActive;

    return {
      themeMode,
      "general.zoomLevel": gen.zoomLevel,
      "general.blurNsfwContent": Boolean(gen.blurNsfwContent),
      "general.alwaysRelayVoice": Boolean(gen.alwaysRelayVoice),
      "general.streamerMode": Boolean(streamerManual || gen.streamerMode),
      "general.enableOpenGraph": Boolean(gen.enableOpenGraph),
      "general.enableNotifications": Boolean(gen.enableNotifications),
      "general.sfxLevel": Number(gen.sfxLevel ?? 2),
      "overlay.enabled": ovl.enabled ?? true,
      "overlay.opacity": Number(ovl.opacity ?? 0.6),
      "audio.isMuted": Boolean(voice?.muted),
      "audio.isDeafened": Boolean(voice?.deafened),
      "audio.inputVolume": Number(aud.inputVolume ?? 100),
      "audio.outputVolume": Number(aud.outputVolume ?? 100),
      "audio.noiseSuppression": Boolean(aud.noiseSuppression),
      "audio.echoCancellation": Boolean(aud.echoCancellation),
      "audio.autoGainControl": Boolean(aud.autoGainControl),
      "audio.autoDucking": Boolean(aud.autoDucking),
    };
  };

  return {
    roomCode,
    channelId: textChannelId,
    channelName: resolvedDmUser
      ? resolvedDmUser.nickname
      : activeTextChannel?.name || textChannelId,
    channelType: resolvedDmUser ? "dm" : activeTextChannel?.type || "text",
    serverName: server?.name || "Onicord",
    profile,

    getRecentMessages: (limit = 25) => {
      const list = roomMessagesRef?.current || [];
      return list.slice(-limit);
    },

    inspectMessage: async (messageId: string, targetChannelId: string | null = null) => {
      if (!messageId) return null;
      if (!targetChannelId || targetChannelId === textChannelId) {
        const found = (roomMessagesRef?.current || []).find((m) => m?.id === messageId);
        return found ? summarizeMessageForAi(found, 4000) : null;
      }
      const ch = resolveServerChannel(targetChannelId);
      if (!ch || !window.electronAPI?.getChatHistory) return null;
      const history = await window.electronAPI.getChatHistory(roomCode || "", ch.id);
      const found = (history || []).find((m) => m?.id === messageId);
      return found ? summarizeMessageForAi(found, 4000) : null;
    },

    getChannelSnapshot: async (targetChannelId: string) => {
      const ch = resolveServerChannel(targetChannelId);
      if (!ch) {
        return {
          ok: false,
          error: "Channel not found, inaccessible, or DMs cannot be queried cross-channel.",
        };
      }
      if (ch.type === "whiteboard") {
        let elements: WhiteboardElementLike[] | null = null;
        if (ch.id === textChannelId && !resolvedDmUser) {
          elements = (await dispatchLiveWhiteboardOp(roomCode, ch.id, { op: "read" })) as WhiteboardElementLike[] | null;
        }
        if (!elements && window.electronAPI?.loadWhiteboardChannel) {
          const loaded = (await window.electronAPI.loadWhiteboardChannel(roomCode, ch.id)) as {
            elements?: WhiteboardElementLike[];
          } | null;
          elements = (loaded?.elements || []).filter((e) => e && !e.deleted);
        }
        return {
          ok: true,
          channelId: ch.id,
          channelName: ch.name,
          channelType: "whiteboard",
          elements: elements || [],
        };
      }

      if (!window.electronAPI?.getChatHistory) {
        return { ok: false, error: "Chat history API unavailable." };
      }
      const messages = await window.electronAPI.getChatHistory(roomCode || "", ch.id);
      return {
        ok: true,
        channelId: ch.id,
        channelName: ch.name,
        channelType: ch.type || "text",
        messages: messages || [],
      };
    },

    getRoomMembers: () => {
      const voiceIds = new Set((voiceMembersDisplay || []).map((v) => v.peerId || v.id));
      const rolesMap = new Map((server?.roles || []).map((r) => [r.id, r.name]));
      return (sanitizedMembersList || []).map((m) => ({
        id: m.id,
        nickname: m.nickname || m.username || "User",
        status: m.status || "online",
        inVoice: voiceIds.has(m.id),
        roles: Array.isArray(m.roleIds)
          ? m.roleIds.map((rid) => rolesMap.get(rid)).filter(Boolean)
          : [],
      }));
    },

    getRoomOverview: () => {
      const canSendMessages = checkPermission(server, userId ?? "", "send_messages");
      const canConnectVoice = checkPermission(server, userId ?? "", "connect_voice");

      const channels = (server?.channels || [])
        .filter((c) => !String(c.id || "").startsWith("dm_") && hasChannelAccess(server, c, userId ?? ""))
        .map((c) => {
          if (c.type === "voice") {
            return {
              id: c.id,
              name: c.name,
              type: "voice",
              canConnect: canConnectVoice,
              canSpeak: canSpeakInChannel(server, c, userId ?? ""),
              isActiveVoice: selectedVoiceChannelId === c.id,
            };
          }
          return {
            id: c.id,
            name: c.name,
            type: c.type || "text",
            canSend: canSendMessages && canSpeakInChannel(server, c, userId ?? ""),
            isActive: textChannelId === c.id,
            ...(c.type === "forum" && Array.isArray(c.tags) ? { tags: c.tags } : {}),
          };
        });

      const plugins = Array.isArray(server?.plugins)
        ? server.plugins.map((p) =>
            typeof p === "string" ? { id: p } : { id: p.id, name: p.name || p.id }
          )
        : [];

      const roles = Array.isArray(server?.roles)
        ? server.roles.map((r) => ({ id: r.id, name: r.name }))
        : [];

      return {
        serverName: server?.name || "Onicord",
        activeVoiceChannelId: selectedVoiceChannelId || null,
        permissions: {
          sendMessages: canSendMessages,
          connectVoice: canConnectVoice,
        },
        roles,
        channels,
        enabledAddons: plugins,
      };
    },

    getMentionCandidates: () => {
      const channels = (server?.channels || [])
        .filter(
          (c) =>
            !String(c.id || "").startsWith("dm_") &&
            (c.type === "text" || c.type === "forum" || c.type === "whiteboard" || !c.type) &&
            hasChannelAccess(server, c, userId ?? "")
        )
        .map((c) => ({ id: c.id, name: c.name, type: c.type || "text" }));

      const rolesMap = new Map((server?.roles || []).map((r) => [r.id, r.name]));
      const members = (sanitizedMembersList || []).map((m) => ({
        id: m.id,
        nickname: m.nickname || m.username || "User",
        rolesText: Array.isArray(m.roleIds)
          ? m.roleIds.map((rid) => rolesMap.get(rid)).filter(Boolean).join(", ")
          : "",
      }));

      return { channels, members };
    },

    onSendChatMessage: async (text: string, opts: { replyToMessageId?: string } = {}) => {
      const perm = canPostInActiveChannel(
        "Permission denied: you do not have permission to send messages in this channel."
      );
      if (!perm.ok) return perm;
      if (!onSendChatMessage) {
        return { ok: false, error: "No active channel available to send message." };
      }
      const formattedText = replaceShortcodesInText(String(text || ""));
      const replyData = opts?.replyToMessageId
        ? buildReplyToSnapshot(opts.replyToMessageId)
        : null;
      const payload = replyData
        ? JSON.stringify({ body: formattedText, replyTo: replyData })
        : formattedText;
      return await onSendChatMessage(payload);
    },

    onToggleReaction: async (msgId: string, emoji: string) => {
      const perm = canPostInActiveChannel(
        "Permission denied: you do not have permission to react in this channel."
      );
      if (!perm.ok) return perm;
      if (!onToggleReaction) {
        return { ok: false, error: "Reaction handler unavailable in this channel." };
      }
      return await onToggleReaction(msgId, emoji);
    },

    onInvokeAddonCommand: async (command: string, cmdArgs?: string) => {
      const perm = canPostInActiveChannel(
        "You do not have permission to send commands in this channel."
      );
      if (!perm.ok) return perm;

      const cmdKey = String(command || "").trim().toLowerCase();
      const argArray = cmdArgs ? String(cmdArgs).trim().split(/\s+/).filter(Boolean) : [];
      const fullText = cmdArgs ? `${command} ${cmdArgs}` : command;

      const builtInCmd = ONICORD_COMMANDS[cmdKey];
      if (builtInCmd) {
        if (cmdKey === "/clear") {
          return { ok: false, error: "Clearing local chat view is not available from Onicord Agent." };
        }
        const musicCommands = new Set(["/play", "/add", "/stop", "/pause", "/resume", "/skip"]);
        if (musicCommands.has(cmdKey) && !selectedVoiceChannelId) {
          return {
            ok: false,
            error: "You must be connected to a voice channel to play or control music.",
          };
        }
        const systemMessages: string[] = [];
        await builtInCmd.execute(argArray, {
          setMessages: () => {},
          injectSystemMessage: (txt: string) => {
            if (txt) systemMessages.push(String(txt));
          },
          updateProfile: async (newNick: string) => {
            const cleanNick = String(newNick || "").trim();
            if (!cleanNick || !window.electronAPI?.saveProfile) return;
            const fullProfile = (await window.electronAPI?.getProfile?.()) || profile;
            const saved = await window.electronAPI.saveProfile({
              ...(fullProfile || {}),
              nickname: cleanNick,
              avatar: (fullProfile as { avatar?: string | null } | null)?.avatar ?? null,
            });
            onProfileChange?.(saved);
          },
          sendP2PMessage: async (payload: string) => {
            if (window.electronAPI?.sendChatMessage) {
              await window.electronAPI.sendChatMessage(roomCode || "", textChannelId || "", payload);
            }
          },
        });
        return {
          ok: true,
          executedCommand: fullText,
          kind: "builtin",
          ...(systemMessages.length > 0 ? { output: systemMessages.join("\n") } : {}),
        };
      }

      const enabledPlugins = Array.isArray(server?.plugins) ? server.plugins : [];
      if (enabledPlugins.length === 0) {
        return { ok: false, error: "No addons are enabled in this server." };
      }
      if (!window.electronAPI?.sendPluginCommand) {
        return { ok: false, error: "Plugin command IPC is unavailable." };
      }
      await window.electronAPI.sendPluginCommand(roomCode, textChannelId, fullText);
      return { ok: true, executedCommand: fullText, kind: "plugin" };
    },

    whiteboard: {
      readElements: async (targetChannelId?: string | null) => {
        const wbCh = resolveWhiteboardChannel(targetChannelId);
        if (!wbCh) return { ok: false, error: "No accessible whiteboard channel found." };

        let elements: WhiteboardElementLike[] | null = null;
        if (wbCh.id === textChannelId && !resolvedDmUser) {
          elements = (await dispatchLiveWhiteboardOp(roomCode, wbCh.id, { op: "read" })) as WhiteboardElementLike[] | null;
        }
        if (!elements && window.electronAPI?.loadWhiteboardChannel) {
          const loaded = (await window.electronAPI.loadWhiteboardChannel(roomCode, wbCh.id)) as {
            elements?: WhiteboardElementLike[];
          } | null;
          elements = (loaded?.elements || []).filter((e) => e && !e.deleted);
        }
        const safeSummary = (elements || []).slice(0, 120).map((e) => ({
          id: e.id,
          type: e.type,
          text: e.text || "",
          x: Math.round(e.x || 0),
          y: Math.round(e.y || 0),
          w: Math.round(e.w || 0),
          h: Math.round(e.h || 0),
          locked: Boolean(e.locked),
          fromId: e.fromId || null,
          toId: e.toId || null,
        }));
        return { ok: true, channelId: wbCh.id, count: safeSummary.length, elements: safeSummary };
      },

      upsertElements: async (
        targetChannelId: string | null | undefined,
        elements: WhiteboardElementLike[]
      ) => {
        const wbCh = resolveWhiteboardChannel(targetChannelId);
        if (!wbCh) return { ok: false, error: "No accessible whiteboard channel found." };
        if (
          !checkPermission(server, userId ?? "", "send_messages") ||
          !canSpeakInChannel(server, wbCh, userId ?? "")
        ) {
          return { ok: false, blocked: true, error: "You do not have permission to edit this whiteboard." };
        }

        if (wbCh.id === textChannelId && !resolvedDmUser) {
          const liveRes = (await dispatchLiveWhiteboardOp(roomCode, wbCh.id, {
            op: "upsert_batch",
            elements,
          })) as AnyRecord | null;
          if (liveRes?.ok) {
            return { ...liveRes, channelId: wbCh.id };
          }
        }

        if (!window.electronAPI?.sendWhiteboardEvent) {
          return { ok: false, error: "Whiteboard IPC is unavailable." };
        }
        const now = Date.now();
        const stamped = elements.map((el) => ({ ...el, updatedAt: now, updatedBy: userId }));
        await window.electronAPI.sendWhiteboardEvent(
          {
            type: stamped.length === 1 ? "op:upsert" : "op:batch-upsert",
            ...(stamped.length === 1 ? { element: stamped[0] } : { elements: stamped }),
            roomCode,
            channelId: wbCh.id,
            userId,
            nickname: profile?.nickname || "User",
          },
          roomCode
        );
        syncWhiteboardLocalStorage(roomCode, wbCh.id, (prev) => {
          const map = new Map((prev?.elements || []).map((e) => [e.id, e]));
          stamped.forEach((el) => map.set(el.id, el));
          return { clearedAt: prev?.clearedAt || 0, elements: Array.from(map.values()).slice(-800) };
        });
        return { ok: true, channelId: wbCh.id, count: stamped.length };
      },

      updateElements: async (
        targetChannelId: string | null | undefined,
        { updates = [], deleteIds = [] }: { updates?: WhiteboardUpdatePatch[]; deleteIds?: string[] }
      ) => {
        const wbCh = resolveWhiteboardChannel(targetChannelId);
        if (!wbCh) return { ok: false, error: "No accessible whiteboard channel found." };
        if (
          !checkPermission(server, userId ?? "", "send_messages") ||
          !canSpeakInChannel(server, wbCh, userId ?? "")
        ) {
          return { ok: false, blocked: true, error: "You do not have permission to edit this whiteboard." };
        }

        if (wbCh.id === textChannelId && !resolvedDmUser) {
          const liveRes = (await dispatchLiveWhiteboardOp(roomCode, wbCh.id, {
            op: "update_elements",
            updates,
            deleteIds,
          })) as AnyRecord | null;
          if (liveRes?.ok) {
            return { ...liveRes, channelId: wbCh.id };
          }
        }

        if (!window.electronAPI?.loadWhiteboardChannel || !window.electronAPI?.sendWhiteboardEvent) {
          return { ok: false, error: "Whiteboard IPC is unavailable." };
        }
        const loaded = (await window.electronAPI.loadWhiteboardChannel(roomCode, wbCh.id)) as {
          elements?: WhiteboardElementLike[];
        } | null;
        const byId = new Map((loaded?.elements || []).map((e) => [e.id, e]));
        const now = Date.now();
        const changed: WhiteboardElementLike[] = [];
        let skippedLocked = 0;

        for (const u of updates) {
          const cur = byId.get(u?.id);
          if (!cur || cur.deleted) continue;
          if (cur.locked) {
            skippedLocked++;
            continue;
          }
          const nextStyle = { ...(cur.style || {}) };
          if (u.color) {
            const c = WB_COLORS.find((col) => col.id === u.color);
            if (c) {
              nextStyle.fill = c.fill;
              nextStyle.stroke = c.stroke;
            }
          }
          changed.push({
            ...cur,
            ...(typeof u.text === "string" ? { text: u.text.slice(0, 500) } : {}),
            ...(Number.isFinite(Number(u.x)) ? { x: Number(u.x) } : {}),
            ...(Number.isFinite(Number(u.y)) ? { y: Number(u.y) } : {}),
            ...(Number.isFinite(Number(u.w)) ? { w: Math.max(40, Number(u.w)) } : {}),
            ...(Number.isFinite(Number(u.h)) ? { h: Math.max(32, Number(u.h)) } : {}),
            style: nextStyle,
            updatedAt: now,
            updatedBy: userId,
          });
        }

        const deleteSet = new Set<string>();
        for (const id of deleteIds) {
          const cur = byId.get(id);
          if (!cur || cur.deleted) continue;
          if (cur.locked) {
            skippedLocked++;
            continue;
          }
          deleteSet.add(id);
        }
        for (const el of byId.values()) {
          if (el && !el.deleted && (deleteSet.has(el.id) || (el.type === "connector" && ((el.fromId && deleteSet.has(el.fromId)) || (el.toId && deleteSet.has(el.toId)))))) {
            changed.push({ ...el, deleted: true, updatedAt: now, updatedBy: userId });
          }
        }

        if (changed.length > 0) {
          await window.electronAPI.sendWhiteboardEvent(
            {
              type: "op:batch-upsert",
              elements: changed,
              roomCode,
              channelId: wbCh.id,
              userId,
              nickname: profile?.nickname || "User",
            },
            roomCode
          );
          syncWhiteboardLocalStorage(roomCode, wbCh.id, (prev) => {
            const map = new Map((prev?.elements || []).map((e) => [e.id, e]));
            changed.forEach((el) => map.set(el.id, el));
            return { clearedAt: prev?.clearedAt || 0, elements: Array.from(map.values()).slice(-800) };
          });
        }

        return { ok: true, channelId: wbCh.id, updatedOrDeleted: changed.length, skippedLocked };
      },

      clearBoard: async (targetChannelId?: string | null) => {
        const wbCh = resolveWhiteboardChannel(targetChannelId);
        if (!wbCh) return { ok: false, error: "No accessible whiteboard channel found." };
        if (
          !checkPermission(server, userId ?? "", "send_messages") ||
          !canSpeakInChannel(server, wbCh, userId ?? "")
        ) {
          return { ok: false, blocked: true, error: "You do not have permission to clear this whiteboard." };
        }

        if (wbCh.id === textChannelId && !resolvedDmUser) {
          const liveRes = (await dispatchLiveWhiteboardOp(roomCode, wbCh.id, { op: "clear" })) as AnyRecord | null;
          if (liveRes?.ok) {
            return { ...liveRes, channelId: wbCh.id };
          }
        }

        if (!window.electronAPI?.sendWhiteboardEvent) {
          return { ok: false, error: "Whiteboard IPC is unavailable." };
        }
        const clearedAt = Date.now();
        await window.electronAPI.sendWhiteboardEvent(
          {
            type: "op:clear",
            clearedAt,
            roomCode,
            channelId: wbCh.id,
            userId,
            nickname: profile?.nickname || "User",
          },
          roomCode
        );
        syncWhiteboardLocalStorage(roomCode, wbCh.id, () => ({ clearedAt, elements: [] }));
        return { ok: true, channelId: wbCh.id };
      },
    },

    settings: {
      getSafeSettingsSnapshot,
      getSafeSettings: async () => getSafeSettingsSnapshot(),
      applySafeSetting: async (key: string, value: unknown) => {
        // 1. Live voice toggles
        if (key === "audio.isMuted") {
          if (Boolean(voice?.muted) !== Boolean(value)) {
            await voice?.toggleMute?.();
          }
          return { ok: true, key, value: Boolean(value) };
        }
        if (key === "audio.isDeafened") {
          if (Boolean(voice?.deafened) !== Boolean(value)) {
            await voice?.toggleDeafen?.();
          }
          return { ok: true, key, value: Boolean(value) };
        }

        // 2. Live theme mode
        if (key === "themeMode") {
          const modeStr = String(value);
          localStorage.setItem("onicord_theme_mode", modeStr);
          const activeAccent = localStorage.getItem("onicord_active_accent") || "lavender";
          const bgSaturation = Number(localStorage.getItem("onicord_bg_saturation") ?? 50);
          const bgLightness = Number(localStorage.getItem("onicord_bg_lightness") ?? 0);
          applyDynamicTheme({
            accentKeyOrHex: activeAccent,
            saturationPercentage: bgSaturation,
            lightnessOffset: bgLightness,
            mode: modeStr,
          });
          return { ok: true, key, value: modeStr };
        }

        // 3. Persistent profile-backed safe settings (always merge FULL profile!)
        if (!window.electronAPI?.getProfile || !window.electronAPI?.saveProfile) {
          return { ok: false, error: "Profile API unavailable." };
        }
        const fullProfile = ((await window.electronAPI.getProfile()) || profile) as unknown as CopilotProfile | null;
        if (!fullProfile?.nickname) {
          return { ok: false, error: "Cannot update settings: active profile nickname missing." };
        }

        const nextProfile: CopilotProfile = { ...fullProfile };
        const [group, field] = key.split(".");

        if (group === "general") {
          const nextGen = normalizeGeneralSettings({ ...(fullProfile.general || {}), [field]: value });
          nextProfile.general = nextGen as unknown as AnyRecord;
          if (field === "streamerMode") {
            useStreamerModeStore.getState().setManualActive(Boolean(value));
          }
          if (field === "sfxLevel") {
            soundEngine.setLevel(Number(value), true);
            nextProfile.general.enableSoundEffects = Number(value) > 0;
          }
          if (field === "zoomLevel") {
            document.documentElement.style.zoom = String(Number(value) / 100);
            localStorage.setItem("onicord_zoom_level", String(value));
          }
        } else if (group === "overlay") {
          const nextOverlay = { ...(fullProfile.overlay || {}), [field]: value };
          nextProfile.overlay = nextOverlay;
          if (window.electronAPI?.setOverlaySettings) {
            await window.electronAPI.setOverlaySettings(nextOverlay);
          }
        } else if (group === "audio") {
          nextProfile.audio = normalizeAudioSettings({ ...(fullProfile.audio || {}), [field]: value }) as unknown as AnyRecord;
        }

        const saved = (await window.electronAPI.saveProfile(
          nextProfile as { nickname: string; avatar: string | null }
        )) as unknown as CopilotProfile | null;
        onProfileChange?.(saved);

        if (saved?.general) {
          localStorage.setItem("onicord_general_settings", JSON.stringify(saved.general));
          window.dispatchEvent(
            new CustomEvent("onicord:general-settings-updated", { detail: saved.general })
          );
        }

        return { ok: true, key, value };
      },
    },

    joinVoiceChannel: async (channelId?: string, channelName?: string) => {
      const targetId = typeof channelId === "string" ? channelId.trim() : "";
      const targetName = typeof channelName === "string" ? channelName.trim().toLowerCase() : "";
      const voiceChannels = (server?.channels || []).filter((c) => c && c.type === "voice");

      let ch = targetId ? voiceChannels.find((c) => c.id === targetId) : null;
      if (!ch && targetName) {
        ch = voiceChannels.find((c) => String(c.name || "").trim().toLowerCase() === targetName) || null;
      }
      if (!ch) {
        return { ok: false, error: "Voice channel not found in this server." };
      }
      if (!hasChannelAccess(server, ch, userId ?? "")) {
        return {
          ok: false,
          blocked: true,
          error: "Permission denied: you do not have access to this private voice channel.",
        };
      }
      if (!checkPermission(server, userId ?? "", "connect_voice")) {
        return {
          ok: false,
          blocked: true,
          error: "Permission denied: you do not have permission to connect to voice channels.",
        };
      }
      if (selectedVoiceChannelId === ch.id) {
        return {
          ok: true,
          alreadyConnected: true,
          channelId: ch.id,
          channelName: ch.name,
          canSpeak: canSpeakInChannel(server, ch, userId ?? ""),
        };
      }
      if (!onSelectVoiceChannel) {
        return { ok: false, error: "Voice channel switching is unavailable." };
      }
      await onSelectVoiceChannel(ch.id);
      return {
        ok: true,
        channelId: ch.id,
        channelName: ch.name,
        canSpeak: canSpeakInChannel(server, ch, userId ?? ""),
      };
    },

    leaveVoiceChannel: async () => {
      if (!selectedVoiceChannelId) {
        return { ok: true, alreadyDisconnected: true };
      }
      if (!onSelectVoiceChannel) {
        return { ok: false, error: "Voice channel switching is unavailable." };
      }
      const prevId = selectedVoiceChannelId;
      await onSelectVoiceChannel(null);
      return { ok: true, disconnectedFrom: prevId };
    },

    switchChannel: async (channelId?: string, channelName?: string) => {
      const targetId = typeof channelId === "string" ? channelId.trim() : "";
      const targetName = typeof channelName === "string" ? channelName.trim().toLowerCase() : "";
      const textChannels = (server?.channels || []).filter(
        (c) => c && c.type !== "voice" && !String(c.id || "").startsWith("dm_")
      );

      let ch = targetId ? textChannels.find((c) => c.id === targetId) : null;
      if (!ch && targetName) {
        ch = textChannels.find((c) => String(c.name || "").trim().toLowerCase() === targetName) || null;
      }
      if (!ch) {
        return { ok: false, error: "Channel not found in this server." };
      }
      if (!hasChannelAccess(server, ch, userId ?? "")) {
        return {
          ok: false,
          blocked: true,
          error: "Permission denied: you do not have access to this private channel.",
        };
      }
      if (!onSelectTextChannel) {
        return { ok: false, error: "Channel navigation is unavailable." };
      }
      await onSelectTextChannel(ch.id);
      return {
        ok: true,
        channelId: ch.id,
        channelName: ch.name,
        channelType: ch.type || "text",
        canSend:
          checkPermission(server, userId ?? "", "send_messages") &&
          canSpeakInChannel(server, ch, userId ?? ""),
      };
    },

    draftChatMessage: async ({
      text,
      title,
      tags,
      replyToMessageId,
      mode = "replace",
    }: {
      text?: string;
      title?: string;
      tags?: string[];
      replyToMessageId?: string;
      mode?: string;
    }) => {
      if (!resolvedDmUser) {
        if (!activeTextChannel || !hasChannelAccess(server, activeTextChannel, userId ?? "")) {
          return {
            ok: false,
            blocked: true,
            error: "Permission denied: you do not have access to this channel.",
          };
        }
        if (activeTextChannel.type === "whiteboard" || activeTextChannel.type === "voice") {
          return {
            ok: false,
            error: "The active channel does not have a text/forum composer input.",
          };
        }
      }

      const rawText = String(text || "");
      if (!rawText.trim()) {
        return { ok: false, error: "Draft text cannot be empty." };
      }
      if (containsReservedProtocolPrefix(rawText)) {
        return {
          ok: false,
          blocked: true,
          error: "Security policy: internal Onicord protocol prefixes are forbidden in drafts.",
        };
      }

      const formattedText = replaceShortcodesInText(rawText);
      const cleanTitle = typeof title === "string" ? title.trim().slice(0, 120) : "";
      const cleanTags = Array.isArray(tags)
        ? Array.from(
            new Set(
              tags
                .map((tg) => String(tg || "").trim().replace(/^#+/, "").toLowerCase())
                .filter(Boolean)
            )
          )
        : [];

      window.dispatchEvent(
        new CustomEvent("onicord:agent-draft-input", {
          detail: {
            roomCode,
            channelId: textChannelId,
            text: formattedText,
            title: cleanTitle || undefined,
            tags: cleanTags,
            replyToMessageId: typeof replyToMessageId === "string" ? replyToMessageId.trim() : undefined,
            mode: mode === "append" ? "append" : "replace",
          },
        })
      );

      return {
        ok: true,
        drafted: true,
        channelId: textChannelId,
        isForum: activeTextChannel?.type === "forum",
      };
    },

    getDraftedMessage: async () => {
      if (!resolvedDmUser && (activeTextChannel?.type === "whiteboard" || activeTextChannel?.type === "voice")) {
        return {
          ok: false,
          error: "The active channel does not have a text/forum composer input.",
        };
      }
      return await dispatchComposerEvent("onicord:agent-get-draft");
    },

    clearDraftedMessage: async () => {
      if (!resolvedDmUser && (activeTextChannel?.type === "whiteboard" || activeTextChannel?.type === "voice")) {
        return {
          ok: false,
          error: "The active channel does not have a text/forum composer input.",
        };
      }
      return await dispatchComposerEvent("onicord:agent-clear-draft");
    },

    sendDraftedMessage: async () => {
      const perm = canPostInActiveChannel(
        "Permission denied: you do not have permission to send messages in this channel."
      );
      if (!perm.ok) return perm;

      if (!resolvedDmUser && (activeTextChannel?.type === "whiteboard" || activeTextChannel?.type === "voice")) {
        return {
          ok: false,
          error: "The active channel does not have a text/forum composer input.",
        };
      }

      return await dispatchComposerEvent("onicord:agent-send-draft");
    },

    readThreadReplies: async (parentMessageId: string, limit = 30) => {
      const parentId = typeof parentMessageId === "string" ? parentMessageId.trim() : "";
      if (!parentId) return { ok: false, error: "parentMessageId is required." };
      const maxItems = Math.max(1, Math.min(100, Number(limit) || 30));

      const rawList = roomMessagesRef?.current || [];
      const matching = [];
      for (const m of rawList) {
        if (!m || m.isSystemMessage) continue;
        let tpId = m.threadParentId || null;
        if (!tpId && typeof m.text === "string" && m.text.trim().startsWith("{")) {
          try {
            const parsed = JSON.parse(m.text);
            if (parsed?.threadParentId) tpId = parsed.threadParentId;
          } catch (_) {}
        }
        if (tpId === parentId) {
          const summary = summarizeMessageForAi(m, 600);
          if (summary && summary.text) matching.push(summary);
        }
      }

      const sliced = matching.slice(-maxItems);
      return {
        ok: true,
        parentMessageId: parentId,
        count: sliced.length,
        replies: sliced,
      };
    },

    replyToThread: async (
      parentMessageId: string,
      text: string,
      replyToMessageId: string | null = null
    ) => {
      const perm = canPostInActiveChannel(
        "Permission denied: you do not have permission to reply in threads in this channel."
      );
      if (!perm.ok) return perm;

      const parentId = typeof parentMessageId === "string" ? parentMessageId.trim() : "";
      const rawText = String(text || "").trim();
      if (!parentId || !rawText) {
        return { ok: false, error: "Both parentMessageId and text are required." };
      }
      if (containsReservedProtocolPrefix(rawText)) {
        return {
          ok: false,
          blocked: true,
          error: "Security policy: internal Onicord protocol prefixes are forbidden.",
        };
      }

      const formattedText = replaceShortcodesInText(rawText);
      const replyData = replyToMessageId ? buildReplyToSnapshot(replyToMessageId) : null;

      if (onSendThreadReply) {
        await onSendThreadReply(parentId, formattedText, replyData);
        return { ok: true, parentMessageId: parentId, sentText: formattedText };
      }
      if (!window.electronAPI?.sendChatMessage) {
        return { ok: false, error: "Thread reply handler is unavailable." };
      }
      const payload = JSON.stringify({
        body: formattedText,
        threadParentId: parentId,
        ...(replyData ? { replyTo: replyData } : {}),
      });
      await window.electronAPI.sendChatMessage(roomCode, channelId, payload);
      return { ok: true, parentMessageId: parentId, sentText: formattedText };
    },

    createForumPost: async ({
      title,
      body,
      tags,
    }: {
      title?: string;
      body?: string;
      tags?: string[];
    }) => {
      if (resolvedDmUser || activeTextChannel?.type !== "forum") {
        return { ok: false, error: "Current channel is not a forum channel." };
      }
      const perm = canPostInActiveChannel(
        "Permission denied: you do not have permission to create posts in this forum."
      );
      if (!perm.ok) return perm;

      const cleanTitle = String(title || "").trim().slice(0, 120);
      const rawBody = String(body || "").trim();
      if (!cleanTitle || !rawBody) {
        return { ok: false, error: "Both title and body are required to create a forum post." };
      }
      if (containsReservedProtocolPrefix(rawBody) || containsReservedProtocolPrefix(cleanTitle)) {
        return {
          ok: false,
          blocked: true,
          error: "Security policy: internal Onicord protocol prefixes are forbidden.",
        };
      }
      if (!window.electronAPI?.sendChatMessage) {
        return { ok: false, error: "Chat IPC is unavailable." };
      }

      const formattedBody = replaceShortcodesInText(rawBody);
      const tagSet = new Set();
      if (Array.isArray(tags)) {
        for (const tg of tags) {
          const clean = String(tg || "").trim().replace(/^#+/, "").toLowerCase();
          if (clean) tagSet.add(clean);
        }
      }
      const allText = `${cleanTitle} ${formattedBody}`;
      for (const m of allText.matchAll(/#([a-zA-Z0-9_\u00C0-\u017F]+)/g)) {
        tagSet.add(m[1].toLowerCase());
      }
      const cleanTags = Array.from(tagSet);

      const payload = JSON.stringify({
        title: cleanTitle,
        body: formattedBody,
        ...(cleanTags.length > 0 ? { tags: cleanTags } : {}),
      });
      const sent = await window.electronAPI.sendChatMessage(roomCode, channelId, payload);
      return {
        ok: true,
        messageId: sent?.id || null,
        title: cleanTitle,
        tags: cleanTags,
      };
    },

    listCustomEmojisAndStickers: async (query = "") => {
      const q = String(query || "").trim().toLowerCase();
      let emojis: Array<{
        id?: string;
        shortcode?: string;
        name?: string;
        ext?: string;
        animated?: boolean;
      }> = (getCustomEmojis() || []) as Array<{
        id?: string;
        shortcode?: string;
        name?: string;
        ext?: string;
        animated?: boolean;
      }>;
      if (emojis.length === 0 && window.electronAPI?.listLocalEmojis) {
        try {
          const fetched = await window.electronAPI.listLocalEmojis();
          if (Array.isArray(fetched)) {
            emojis = fetched as Array<{
              id?: string;
              shortcode?: string;
              name?: string;
              ext?: string;
              animated?: boolean;
            }>;
          }
        } catch {
          // ignore emoji list errors
        }
      }

      const mappedEmojis = emojis
        .filter((e) => e && (e.shortcode || e.name))
        .map((e) => {
          const sc = e.shortcode || e.name || "";
          return {
            id: e.id,
            name: sc,
            shortcode: `:${sc}:`,
            animated: Boolean(e.animated || String(e.ext || "").toLowerCase() === "gif"),
          };
        })
        .filter((e) => !q || e.name.toLowerCase().includes(q))
        .slice(0, 60);

      let stickersRaw: Array<{ id?: string; name?: string; packName?: string; pack?: string; ext?: string }> = [];
      if (window.electronAPI?.listLocalStickers) {
        try {
          const fetched = await window.electronAPI.listLocalStickers();
          if (Array.isArray(fetched)) {
            stickersRaw = fetched as Array<{ id?: string; name?: string; packName?: string; pack?: string; ext?: string }>;
          }
        } catch {
          // ignore sticker list errors
        }
      }

      const mappedStickers = stickersRaw
        .filter((s) => s && s.id)
        .map((s) => ({
          id: s.id ?? "",
          name: s.name || s.id || "",
          packName: s.packName || s.pack || "",
          ext: s.ext || "webp",
        }))
        .filter(
          (s) =>
            !q ||
            s.name.toLowerCase().includes(q) ||
            s.packName.toLowerCase().includes(q)
        )
        .slice(0, 60);

      return {
        ok: true,
        customEmojis: mappedEmojis,
        stickers: mappedStickers,
      };
    },

    sendSticker: async ({
      stickerId,
      stickerName,
      threadParentId,
    }: {
      stickerId?: string;
      stickerName?: string;
      threadParentId?: string;
    }) => {
      const perm = canPostInActiveChannel(
        "Permission denied: you do not have permission to send stickers in this channel."
      );
      if (!perm.ok) return perm;

      if (!window.electronAPI?.listLocalStickers || !window.electronAPI?.sendChatMessage) {
        return { ok: false, error: "Sticker IPC is unavailable." };
      }

      const stickers = ((await window.electronAPI.listLocalStickers()) || []) as Array<{
        id?: string;
        name?: string;
        ext?: string;
      }>;
      const targetId = typeof stickerId === "string" ? stickerId.trim() : "";
      const targetName = typeof stickerName === "string" ? stickerName.trim().toLowerCase() : "";

      let stk = targetId ? stickers.find((s) => s && s.id === targetId) : null;
      if (!stk && targetName) {
        stk =
          stickers.find(
            (s) => s && String(s.name || "").trim().toLowerCase() === targetName
          ) || null;
      }
      if (!stk) {
        return { ok: false, error: "Sticker not found. Call list_custom_emojis_and_stickers first." };
      }

      const payloadSticker = JSON.stringify({
        type: "sticker",
        stickerId: stk.id,
        stickerName: stk.name || stk.id,
        ext: stk.ext || "webp",
        ...(threadParentId ? { threadParentId } : {}),
      });
      const sent = await window.electronAPI.sendChatMessage(
        roomCode,
        channelId,
        payloadSticker
      );
      return {
        ok: true,
        messageId: sent?.id || null,
        stickerId: stk.id,
        stickerName: stk.name || stk.id,
      };
    },

    createPoll: async ({
      question,
      options,
    }: {
      question?: string;
      options?: string[];
    }) => {
      const perm = canPostInActiveChannel(
        "Permission denied: you do not have permission to create polls in this channel."
      );
      if (!perm.ok) return perm;

      const cleanQuestion = String(question || "").trim();
      const cleanOptions = Array.isArray(options)
        ? options.map((o) => String(o || "").trim()).filter(Boolean).slice(0, 10)
        : [];
      if (!cleanQuestion || cleanOptions.length < 2) {
        return { ok: false, error: "A poll requires a question and at least 2 options." };
      }

      const enabledPlugins = Array.isArray(server?.plugins) ? server.plugins : [];
      if (enabledPlugins.length === 0) {
        return { ok: false, error: "The Quick Polls plugin (/p) is not enabled in this server." };
      }
      if (window.electronAPI?.getPluginCommands) {
        try {
          const cmds = await window.electronAPI.getPluginCommands();
          const hasPollCmd = Array.isArray(cmds) && cmds.some((c) => c?.command === "/p");
          if (!hasPollCmd) {
            return { ok: false, error: "The Quick Polls plugin (/p) is not installed or active." };
          }
        } catch (_) {}
      }
      if (!window.electronAPI?.sendPluginCommand) {
        return { ok: false, error: "Plugin command IPC is unavailable." };
      }

      const safeQuestion = cleanQuestion.replace(/"/g, "'");
      const optsPart = cleanOptions.map((o) => `-"${o.replace(/"/g, "'")}"`).join(" ");
      const cmdText = `/p "${safeQuestion}" ${optsPart}`;
      await window.electronAPI.sendPluginCommand(roomCode, textChannelId, cmdText);
      return {
        ok: true,
        question: cleanQuestion,
        options: cleanOptions,
      };
    },

    editOwnMessage: async (messageId: string, newText: string) => {
      const perm = canPostInActiveChannel(
        "Permission denied: you do not have permission to edit messages in this channel."
      );
      if (!perm.ok) return perm;

      const targetId = typeof messageId === "string" ? messageId.trim() : "";
      const rawNewText = String(newText || "").trim();
      if (!targetId || !rawNewText) {
        return { ok: false, error: "Both messageId and newText are required." };
      }
      if (containsReservedProtocolPrefix(rawNewText)) {
        return {
          ok: false,
          blocked: true,
          error: "Security policy: internal Onicord protocol prefixes are forbidden.",
        };
      }

      const msg = (roomMessagesRef?.current || []).find((m) => m && m.id === targetId);
      if (!msg) {
        return { ok: false, error: "Message not found in active channel." };
      }
      if (!userId || msg.authorId !== userId) {
        return {
          ok: false,
          blocked: true,
          error: "Permission denied: you can only edit your own messages.",
        };
      }
      if (!window.electronAPI?.sendChatMessage) {
        return { ok: false, error: "Chat IPC is unavailable." };
      }

      const formatted = replaceShortcodesInText(rawNewText);
      const payload = `[EDIT_MESSAGE]:${JSON.stringify({ messageId: targetId, newText: formatted })}`;
      await window.electronAPI.sendChatMessage(roomCode, channelId, payload);
      return { ok: true, messageId: targetId, newText: formatted };
    },

    deleteMessage: async (messageId: string) => {
      if (!resolvedDmUser && (!activeTextChannel || !hasChannelAccess(server, activeTextChannel, userId ?? ""))) {
        return {
          ok: false,
          blocked: true,
          error: "Permission denied: you do not have access to this channel.",
        };
      }
      const targetId = typeof messageId === "string" ? messageId.trim() : "";
      if (!targetId) return { ok: false, error: "messageId is required." };

      const msg = (roomMessagesRef?.current || []).find((m) => m && m.id === targetId);
      if (!msg) {
        return { ok: false, error: "Message not found in active channel." };
      }
      const isOwn = Boolean(userId && msg.authorId === userId);
      const isAdmin = checkPermission(server, userId ?? "", "admin");
      if (!isOwn && !isAdmin) {
        return {
          ok: false,
          blocked: true,
          error: "Permission denied: only message authors or server admins can delete messages.",
        };
      }
      if (!window.electronAPI?.deleteChatMessage) {
        return { ok: false, error: "Delete message IPC is unavailable." };
      }

      await window.electronAPI.deleteChatMessage(roomCode, textChannelId, targetId);
      window.dispatchEvent(
        new CustomEvent("onicord:agent-deleted-message", {
          detail: { roomCode, channelId: textChannelId, messageId: targetId },
        })
      );
      return { ok: true, messageId: targetId };
    },

    togglePinMessage: async (messageId: string, pin: boolean | null = null) => {
      const perm = canPostInActiveChannel(
        "Permission denied: you do not have permission to pin messages in this channel."
      );
      if (!perm.ok) return perm;

      const targetId = typeof messageId === "string" ? messageId.trim() : "";
      if (!targetId) return { ok: false, error: "messageId is required." };

      if (!window.electronAPI?.sendChatMessage) {
        return { ok: false, error: "Chat IPC is unavailable." };
      }

      const currentlyPinned = Array.isArray(pinnedMsgIds) ? pinnedMsgIds.includes(targetId) : false;
      const nextPinned = typeof pin === "boolean" ? pin : !currentlyPinned;
      const payload = `[PIN_ACTION]:${JSON.stringify({ messageId: targetId, isPinned: nextPinned })}`;
      await window.electronAPI.sendChatMessage(roomCode, channelId, payload);
      return { ok: true, messageId: targetId, isPinned: nextPinned };
    },
  };
}

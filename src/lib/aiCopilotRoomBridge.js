import { canSpeakInChannel, hasChannelAccess } from "./permissionsHelper";
import { normalizeGeneralSettings } from "./generalSettings";
import { normalizeAudioSettings } from "./audioSettings";
import { applyDynamicTheme } from "./colors";
import { soundEngine } from "./soundEngine";
import { useStreamerModeStore } from "../stores/useStreamerModeStore";
import { summarizeMessageForAi } from "./aiCopilotTools";
import { WB_COLORS } from "../components/whiteboard/whiteboardConstants";

function dispatchLiveWhiteboardOp(roomCode, channelId, payload) {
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
          resolve: (res) => {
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

function syncWhiteboardLocalStorage(roomCode, channelId, updater) {
  const key = `onicord_wb_${roomCode}_${channelId}`;
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : { clearedAt: 0, elements: [] };
    const next = updater(parsed);
    localStorage.setItem(key, JSON.stringify(next));
  } catch (_) {}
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
  roomMessagesRef,
  onSendChatMessage,
  onToggleReaction,
  onProfileChange,
}) {
  const roomCode = server?.roomCode;
  const userId = profile?.id;

  const resolveServerChannel = (targetChannelId) => {
    const cid = targetChannelId || textChannelId;
    if (!cid || String(cid).startsWith("dm_")) return null;
    const ch = (server?.channels || []).find((c) => c.id === cid);
    if (!ch) return null;
    if (!hasChannelAccess(server, ch, userId)) return null;
    return ch;
  };

  const resolveWhiteboardChannel = (targetChannelId) => {
    if (targetChannelId) {
      const ch = resolveServerChannel(targetChannelId);
      return ch?.type === "whiteboard" ? ch : null;
    }
    if (activeTextChannel?.type === "whiteboard" && !resolvedDmUser) {
      return activeTextChannel;
    }
    const firstWb = (server?.channels || []).find(
      (c) => c.type === "whiteboard" && hasChannelAccess(server, c, userId)
    );
    return firstWb || null;
  };

  const getSafeSettingsSnapshot = () => {
    const gen = normalizeGeneralSettings(profile?.general);
    const aud = normalizeAudioSettings(profile?.audio);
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

    inspectMessage: async (messageId, targetChannelId = null) => {
      if (!messageId) return null;
      if (!targetChannelId || targetChannelId === textChannelId) {
        const found = (roomMessagesRef?.current || []).find((m) => m?.id === messageId);
        return found ? summarizeMessageForAi(found, 4000) : null;
      }
      const ch = resolveServerChannel(targetChannelId);
      if (!ch || !window.electronAPI?.getChatHistory) return null;
      const history = await window.electronAPI.getChatHistory(roomCode, ch.id);
      const found = (history || []).find((m) => m?.id === messageId);
      return found ? summarizeMessageForAi(found, 4000) : null;
    },

    getChannelSnapshot: async (targetChannelId) => {
      const ch = resolveServerChannel(targetChannelId);
      if (!ch) {
        return {
          ok: false,
          error: "Channel not found, inaccessible, or DMs cannot be queried cross-channel.",
        };
      }
      if (ch.type === "whiteboard") {
        let elements = null;
        if (ch.id === textChannelId && !resolvedDmUser) {
          elements = await dispatchLiveWhiteboardOp(roomCode, ch.id, { op: "read" });
        }
        if (!elements && window.electronAPI?.loadWhiteboardChannel) {
          const loaded = await window.electronAPI.loadWhiteboardChannel(roomCode, ch.id);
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
      const messages = await window.electronAPI.getChatHistory(roomCode, ch.id);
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
      const channels = (server?.channels || [])
        .filter((c) => !String(c.id || "").startsWith("dm_") && hasChannelAccess(server, c, userId))
        .map((c) => ({ id: c.id, name: c.name, type: c.type || "text" }));

      const plugins = Array.isArray(server?.plugins)
        ? server.plugins.map((p) =>
            typeof p === "string" ? { id: p } : { id: p.id, name: p.name || p.id }
          )
        : [];

      return {
        serverName: server?.name || "Onicord",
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
            hasChannelAccess(server, c, userId)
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

    onSendChatMessage,
    onToggleReaction,

    onInvokeAddonCommand: async (command, cmdArgs) => {
      if (!resolvedDmUser && activeTextChannel && !canSpeakInChannel(server, activeTextChannel, userId)) {
        return { ok: false, error: "You do not have permission to send commands in this channel." };
      }
      const enabledPlugins = Array.isArray(server?.plugins) ? server.plugins : [];
      if (enabledPlugins.length === 0) {
        return { ok: false, error: "No addons are enabled in this server." };
      }
      if (!window.electronAPI?.sendPluginCommand) {
        return { ok: false, error: "Plugin command IPC is unavailable." };
      }
      const fullText = cmdArgs ? `${command} ${cmdArgs}` : command;
      await window.electronAPI.sendPluginCommand(roomCode, textChannelId, fullText);
      return { ok: true, executedCommand: fullText };
    },

    whiteboard: {
      readElements: async (targetChannelId) => {
        const wbCh = resolveWhiteboardChannel(targetChannelId);
        if (!wbCh) return { ok: false, error: "No accessible whiteboard channel found." };

        let elements = null;
        if (wbCh.id === textChannelId && !resolvedDmUser) {
          elements = await dispatchLiveWhiteboardOp(roomCode, wbCh.id, { op: "read" });
        }
        if (!elements && window.electronAPI?.loadWhiteboardChannel) {
          const loaded = await window.electronAPI.loadWhiteboardChannel(roomCode, wbCh.id);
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

      upsertElements: async (targetChannelId, elements) => {
        const wbCh = resolveWhiteboardChannel(targetChannelId);
        if (!wbCh) return { ok: false, error: "No accessible whiteboard channel found." };
        if (!canSpeakInChannel(server, wbCh, userId)) {
          return { ok: false, error: "You do not have permission to edit this whiteboard." };
        }

        if (wbCh.id === textChannelId && !resolvedDmUser) {
          const liveRes = await dispatchLiveWhiteboardOp(roomCode, wbCh.id, {
            op: "upsert_batch",
            elements,
          });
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

      updateElements: async (targetChannelId, { updates = [], deleteIds = [] }) => {
        const wbCh = resolveWhiteboardChannel(targetChannelId);
        if (!wbCh) return { ok: false, error: "No accessible whiteboard channel found." };
        if (!canSpeakInChannel(server, wbCh, userId)) {
          return { ok: false, error: "You do not have permission to edit this whiteboard." };
        }

        if (wbCh.id === textChannelId && !resolvedDmUser) {
          const liveRes = await dispatchLiveWhiteboardOp(roomCode, wbCh.id, {
            op: "update_elements",
            updates,
            deleteIds,
          });
          if (liveRes?.ok) {
            return { ...liveRes, channelId: wbCh.id };
          }
        }

        if (!window.electronAPI?.loadWhiteboardChannel || !window.electronAPI?.sendWhiteboardEvent) {
          return { ok: false, error: "Whiteboard IPC is unavailable." };
        }
        const loaded = await window.electronAPI.loadWhiteboardChannel(roomCode, wbCh.id);
        const byId = new Map((loaded?.elements || []).map((e) => [e.id, e]));
        const now = Date.now();
        const changed = [];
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

        const deleteSet = new Set();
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
          if (el && !el.deleted && (deleteSet.has(el.id) || (el.type === "connector" && (deleteSet.has(el.fromId) || deleteSet.has(el.toId))))) {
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

      clearBoard: async (targetChannelId) => {
        const wbCh = resolveWhiteboardChannel(targetChannelId);
        if (!wbCh) return { ok: false, error: "No accessible whiteboard channel found." };
        if (!canSpeakInChannel(server, wbCh, userId)) {
          return { ok: false, error: "You do not have permission to clear this whiteboard." };
        }

        if (wbCh.id === textChannelId && !resolvedDmUser) {
          const liveRes = await dispatchLiveWhiteboardOp(roomCode, wbCh.id, { op: "clear" });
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
      applySafeSetting: async (key, value) => {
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
          localStorage.setItem("onicord_theme_mode", value);
          const activeAccent = localStorage.getItem("onicord_active_accent") || "lavender";
          const bgSaturation = Number(localStorage.getItem("onicord_bg_saturation") ?? 50);
          const bgLightness = Number(localStorage.getItem("onicord_bg_lightness") ?? 0);
          applyDynamicTheme({
            accentKeyOrHex: activeAccent,
            saturationPercentage: bgSaturation,
            lightnessOffset: bgLightness,
            mode: value,
          });
          return { ok: true, key, value };
        }

        // 3. Persistent profile-backed safe settings (always merge FULL profile!)
        if (!window.electronAPI?.getProfile || !window.electronAPI?.saveProfile) {
          return { ok: false, error: "Profile API unavailable." };
        }
        const fullProfile = (await window.electronAPI.getProfile()) || profile;
        if (!fullProfile?.nickname) {
          return { ok: false, error: "Cannot update settings: active profile nickname missing." };
        }

        const nextProfile = { ...fullProfile };
        const [group, field] = key.split(".");

        if (group === "general") {
          const nextGen = normalizeGeneralSettings({ ...(fullProfile.general || {}), [field]: value });
          nextProfile.general = nextGen;
          if (field === "streamerMode") {
            useStreamerModeStore.getState().setManualActive(Boolean(value));
          }
          if (field === "sfxLevel") {
            soundEngine.setLevel(Number(value), true);
            nextProfile.general.enableSoundEffects = Number(value) > 0;
          }
          if (field === "zoomLevel") {
            document.documentElement.style.zoom = Number(value) / 100;
            localStorage.setItem("onicord_zoom_level", String(value));
          }
        } else if (group === "overlay") {
          const nextOverlay = { ...(fullProfile.overlay || {}), [field]: value };
          nextProfile.overlay = nextOverlay;
          if (window.electronAPI?.setOverlaySettings) {
            await window.electronAPI.setOverlaySettings(nextOverlay);
          }
        } else if (group === "audio") {
          nextProfile.audio = normalizeAudioSettings({ ...(fullProfile.audio || {}), [field]: value });
        }

        const saved = await window.electronAPI.saveProfile(nextProfile);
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
  };
}

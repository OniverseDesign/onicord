const { ipcMain } = require("electron");
const lanMeshService = require("../../services/lanMeshService.cjs");
const remotePlayService = require("../../services/remotePlayService.cjs");

function sendToMainWindow(channel, payload) {
  try {
    const win = global.mainWindow;
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  } catch (_) {}
}

function broadcastP2P(type, payload, roomCode) {
  try {
    const rm = global.roomManager;
    if (rm?.p2pService && typeof rm.p2pService._broadcast === "function") {
      rm.p2pService._broadcast(type, payload, roomCode || rm.roomCode || null);
    }
  } catch (_) {}
}

function registerGamingSessionHandlers() {
  lanMeshService.setCallbacks({
    onBroadcast: broadcastP2P,
    onStatusChange: (status) => sendToMainWindow("lan:status-changed", status),
  });

  remotePlayService.setCallbacks({
    onBroadcast: broadcastP2P,
    onStatusChange: (status) => sendToMainWindow("remote-play:status-changed", status),
    getLanVirtualIp: () => lanMeshService.getStatus().virtualIp || null,
    ensureLanTunnel: async (params = {}) => {
      const current = lanMeshService.getStatus();
      if (params.role === "status") {
        return { virtualIp: current.virtualIp || null, mode: current.mode || null, offer: null, owned: false };
      }
      if ((current.active || current.tunnelActive) && current.virtualIp) {
        return { virtualIp: current.virtualIp, mode: current.mode || null, offer: null, owned: false };
      }
      if (params.role === "host") {
        const st = await lanMeshService.startHost({
          roomCode: params.roomCode || global.roomManager?.roomCode || null,
          voiceChannelId: params.voiceChannelId || null,
          gameName: params.gameName || "Remote Play",
          defaultPorts: Array.isArray(params.defaultPorts) ? params.defaultPorts : [],
          peerId: params.peerId || global.roomManager?.localPeerId || "self",
          nickname: global.roomManager?.profile?.nickname || "Host",
          preferNoTun: Boolean(params.preferNoTun),
          internal: true,
        });
        const offer = lanMeshService.getJoinCredentials?.(st.sessionId) || null;
        return { virtualIp: st.virtualIp || null, mode: st.mode || null, offer, owned: Boolean(st.active || st.tunnelActive) };
      }
      if (params.role === "guest" && params.offer) {
        const st = await lanMeshService.joinSession({
          offer: params.offer,
          peerId: params.peerId || global.roomManager?.localPeerId || "self",
          nickname: params.nickname || global.roomManager?.profile?.nickname || "Guest",
          preferNoTun: Boolean(params.preferNoTun),
          internal: true,
        });
        return { virtualIp: st.virtualIp || null, mode: st.mode || null, offer: null, owned: Boolean(st.active || st.tunnelActive) };
      }
      return { virtualIp: null, mode: null, offer: null, owned: false };
    },
    stopOwnedLanTunnel: () => {
      const st = lanMeshService.getStatus();
      if (st.tunnelActive && !st.active) {
        lanMeshService.stopSession("remote_play_closed", { broadcast: false });
      }
    },
  });

  // ─── LAN Virtual (EasyTier) ───────────────────────────────────────────────
  ipcMain.handle("lan:start-host", async (_event, payload = {}) => {
    const peerId = payload.peerId || global.roomManager?.localPeerId || "self";
    const nickname = payload.nickname || global.roomManager?.profile?.nickname || "Host";
    return lanMeshService.startHost({
      roomCode: payload.roomCode || global.roomManager?.roomCode || null,
      voiceChannelId: payload.voiceChannelId || null,
      gameName: payload.gameName || "LAN Game",
      defaultPorts: Array.isArray(payload.defaultPorts) ? payload.defaultPorts : [],
      peerId,
      nickname,
    });
  });

  ipcMain.handle("lan:join-session", async (_event, payload = {}) => {
    const peerId = payload.peerId || global.roomManager?.localPeerId || "self";
    const nickname = payload.nickname || global.roomManager?.profile?.nickname || "Player";
    return lanMeshService.joinSession({
      offer: payload.offer,
      peerId,
      nickname,
    });
  });

  ipcMain.handle("lan:leave-session", async (_event, reason = "manual") => {
    return lanMeshService.stopSession(reason);
  });

  ipcMain.handle("lan:get-status", async () => {
    return lanMeshService.getStatus();
  });

  ipcMain.handle("lan:get-requirements", async () => {
    return lanMeshService.getRequirements();
  });

  ipcMain.handle("lan:install-requirement", async (_event, id = "easytier") => {
    return lanMeshService.installRequirement(id);
  });

  ipcMain.handle("lan:request-join-credentials", async (_event, payload = {}) => {
    const rm = global.roomManager;
    const coordinatorPeerId = payload.coordinatorPeerId;
    const sessionId = payload.sessionId;
    if (!coordinatorPeerId || !sessionId || !rm?.p2pService?._sendToPeer) {
      return { ok: false };
    }
    rm.p2pService._sendToPeer(coordinatorPeerId, "lan:join-request", { sessionId });
    return { ok: true };
  });

  // ─── Remote Play (Stage + Sunshine + Moonlight) ───────────────────────────
  ipcMain.handle("remote-play:start-host", async (_event, payload = {}) => {
    const peerId = payload.peerId || global.roomManager?.localPeerId || "self";
    return remotePlayService.startHost({
      roomCode: payload.roomCode || global.roomManager?.roomCode || null,
      voiceChannelId: payload.voiceChannelId || null,
      gameName: payload.gameName || "Remote Play",
      gameExe: payload.gameExe || global.roomManager?.localActivity?.exe || null,
      peerId,
      maxLocalPlayers: payload.maxLocalPlayers || 4,
    });
  });

  ipcMain.handle("remote-play:join-session", async (_event, payload = {}) => {
    const peerId = payload.peerId || global.roomManager?.localPeerId || "self";
    const nickname = payload.nickname || global.roomManager?.profile?.nickname || "Guest";
    return remotePlayService.joinSession({
      offer: payload.offer,
      peerId,
      nickname,
    });
  });

  ipcMain.handle("remote-play:leave-session", async (_event, reason = "manual") => {
    return remotePlayService.stopSession(reason);
  });

  ipcMain.handle("remote-play:set-global-permissions", async (_event, payload = {}) => {
    return remotePlayService.setGlobalPermissions({
      gamepad: payload.gamepad,
      mouse: payload.mouse,
      keyboard: payload.keyboard,
    });
  });

  ipcMain.handle("remote-play:revoke-all-input", async () => {
    return remotePlayService.revokeAllInput();
  });

  ipcMain.handle("remote-play:launch-moonlight", async (_event, payload = {}) => {
    return remotePlayService.launchNativeMoonlight({
      hostIp: payload.hostIp,
      appName: payload.appName || "Desktop",
    });
  });

  ipcMain.handle("remote-play:get-status", async () => {
    return remotePlayService.getStatus();
  });

  ipcMain.handle("remote-play:get-driver-status", async () => {
    return remotePlayService._internals.getDriverStatus();
  });

  ipcMain.handle("remote-play:install-driver", async () => {
    return remotePlayService.installDriver();
  });

  ipcMain.handle("remote-play:get-requirements", async (_event, role = "host") => {
    return remotePlayService.getRequirements(role);
  });

  ipcMain.handle("remote-play:install-requirement", async (_event, payload = {}) => {
    return remotePlayService.installRequirement(payload.id, payload.role || "host");
  });

  ipcMain.handle("remote-play:set-quality", async (event, payload = {}) => {
    const width = Number(payload.width) || 1920;
    const height = Number(payload.height) || 1080;
    const fps = Number(payload.fps) || 60;
    const bitrateKbps = Number(payload.bitrateKbps) || 20000;

    const status = remotePlayService.getStatus?.() || {};
    let targetOrigin = "http://127.0.0.1:48080";
    if (status.bridgeUrl) {
      try {
        targetOrigin = new URL(status.bridgeUrl).origin;
      } catch (_) {}
    }

    const mainFrame = event.sender?.mainFrame;
    const frames = Array.isArray(mainFrame?.framesInSubtree)
      ? mainFrame.framesInSubtree
      : Array.isArray(mainFrame?.frames)
        ? mainFrame.frames
        : [];

    const streamFrame = frames.find(
      (f) =>
        f &&
        typeof f.url === "string" &&
        (f.url.startsWith(targetOrigin) || f.url.startsWith("http://127.0.0.1:"))
    );

    if (!streamFrame) {
      return { ok: true, applied: false };
    }

    const settingsPatch = JSON.stringify({
      bitrate: bitrateKbps,
      fps,
      videoSize: "custom",
      videoSizeCustom: { width, height },
    });

    await streamFrame.executeJavaScript(
      `(() => {
        try {
          const raw = localStorage.getItem("mlSettings");
          const existing = raw ? JSON.parse(raw) : {};
          const next = Object.assign({}, existing, ${settingsPatch});
          localStorage.setItem("mlSettings", JSON.stringify(next));
          window.location.reload();
          return true;
        } catch (err) {
          return false;
        }
      })()`,
      true
    );

    return { ok: true, applied: true };
  });
}

module.exports = { registerGamingSessionHandlers };

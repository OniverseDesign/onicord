#!/usr/bin/env node
/**
 * Standalone headless P2P node entrypoint for Onicord (`onicord-node`).
 * Mirrors the desktop "Modo Nodo" (Hyperswarm DHT + RoomManager + SQLite WAL + CAS)
 * so you can keep rooms, chat history, metadata, and cached files alive 24/7 on a
 * separate PC, VPS, NAS, or Raspberry Pi without Electron or Chromium.
 *
 * Environment variables:
 *   ONICORD_DATA_DIR       Persistent storage directory (default: ./node-data)
 *   ONICORD_NODE_NAME      Nickname for first-time profile creation (default: Onicord-Node)
 *   ONICORD_ROOMS          Optional comma-separated room codes to join on boot (CODE or CODE#SECRET)
 *   ONICORD_CAS_MAX_BYTES  Max CAS cache size in bytes (default: 2 GiB)
 *   ONICORD_LOCALE         Locale code for main-process messages (default: en)
 */
const fs = require("fs");
const path = require("path");
const Module = require("module");
const pkg = require("../package.json");

const dataDir = path.resolve(process.env.ONICORD_DATA_DIR || path.join(process.cwd(), "node-data"));
const nodeName = String(process.env.ONICORD_NODE_NAME || "Onicord-Node").trim();
const maxCasBytes = Number(process.env.ONICORD_CAS_MAX_BYTES || 2 * 1024 * 1024 * 1024);
const locale = String(process.env.ONICORD_LOCALE || "en").trim();

fs.mkdirSync(dataDir, { recursive: true });

// Minimal Electron shim so existing backend services resolve userData to ONICORD_DATA_DIR
// without requiring Chromium or modifying the desktop Electron modules.
const electronShim = {
  app: {
    isPackaged: true,
    getPath: (name) => {
      if (name === "userData" || name === "appData" || name === "home") return dataDir;
      if (name === "temp") return path.join(dataDir, "tmp");
      return dataDir;
    },
    getVersion: () => pkg.version || "0.0.0",
    getLocale: () => locale,
    getAppPath: () => path.resolve(__dirname, ".."),
  },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class NoopNotification {
    static isSupported() {
      return false;
    }
    show() {}
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
  },
  ipcMain: {
    handle: () => {},
    on: () => {},
  },
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "electron") {
    return electronShim;
  }
  return originalLoad.apply(this, arguments);
};

const { DbManager } = require("../electron/storage/dbManager.cjs");
const { CasStore } = require("../electron/storage/casStore.cjs");
const profileService = require("../electron/services/profileService.cjs");
const serverService = require("../electron/services/serverService.cjs");
const { RoomManager } = require("../electron/p2p/roomManager.cjs");
const { createNodeAdminServer } = require("../electron/services/nodeAdminServer.cjs");

const adminHost = String(process.env.ONICORD_ADMIN_HOST || "127.0.0.1").trim();
const adminPort = Number(process.env.ONICORD_ADMIN_PORT || 47820);
const enableAdminUi = String(process.env.ONICORD_ADMIN_UI || "").toLowerCase() === "true";

function parseEnvRooms(raw) {
  if (!raw || typeof raw !== "string") return [];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [rawCode, rawSecret] = entry.split("#");
      const roomCode = String(rawCode || "").trim().toUpperCase();
      const roomSecret = rawSecret ? rawSecret.trim() : null;
      return /^[A-F0-9]{8}$/.test(roomCode) ? { roomCode, roomSecret } : null;
    })
    .filter(Boolean);
}

async function main() {
  global.isHeadlessMode = true;
  global.isQuitting = false;

  console.log(`[Onicord Node] Starting standalone P2P node v${pkg.version}`);
  console.log(`[Onicord Node] Data directory: ${dataDir}`);

  const dbManager = DbManager.getInstance(dataDir);
  dbManager.getGlobalDb("app_config");
  const casStore = CasStore.getInstance(dataDir);

  let profile = await profileService.loadProfile();
  if (!profile) {
    profile = {
      id: require("crypto").randomUUID(),
      nickname: nodeName,
      username: nodeName,
      status: "online",
      isRelayNode: true,
      nodeRole: "archive",
    };
    await profileService.saveProfileToDisk(profile);
    profileService.activeProfile = profile;
    console.log(`[Onicord Node] Created new node profile: ${nodeName}`);
  } else {
    profile.isRelayNode = true;
    profile.nodeRole = "archive";
    console.log(`[Onicord Node] Loaded profile: ${profile.nickname || profile.username || profile.id}`);
  }

  const roomManager = new RoomManager({
    userDataPath: dataDir,
    onPeerJoined: (peer) => {
      console.log(`[Onicord Node] Peer joined: ${peer?.nickname || peer?.peerId || "unknown"}`);
    },
    onPeerLeft: (peer) => {
      console.log(`[Onicord Node] Peer left: ${peer?.nickname || peer?.peerId || "unknown"}`);
    },
    onSyncComplete: (info) => {
      console.log(`[Onicord Node] Sync complete for room ${info?.roomCode || "unknown"}`);
    },
    onError: (err) => {
      console.warn(`[Onicord Node] P2P notice:`, err?.message || err);
    },
  });

  global.roomManager = roomManager;
  roomManager.setHeadlessMode?.(true);

  // Join any rooms explicitly provided via ONICORD_ROOMS on first boot
  const envRooms = parseEnvRooms(process.env.ONICORD_ROOMS);
  for (const { roomCode, roomSecret } of envRooms) {
    try {
      await serverService.joinServer(roomCode, `Room ${roomCode}`, profile, roomSecret);
      console.log(`[Onicord Node] Ensured server entry for room ${roomCode}`);
    } catch (err) {
      console.warn(`[Onicord Node] Could not register room ${roomCode}:`, err?.message || err);
    }
  }

  // Connect all saved rooms concurrently over Hyperswarm (same path as desktop Modo Nodo)
  await serverService.bootBackgroundServers(profile, null, roomManager);
  const savedServers = await serverService.getServerStore().list();
  console.log(`[Onicord Node] Active P2P node ready. Connected rooms: ${savedServers.length}`);

  const adminServer = createNodeAdminServer({
    dataDir,
    version: pkg.version,
    host: adminHost,
    port: adminPort,
    token: process.env.ONICORD_ADMIN_TOKEN || null,
    enableUi: enableAdminUi,
    getStatus: async () => {
      const list = await serverService.getServerStore().list();
      const totalPeers = roomManager.p2pService?.getPeers?.()?.length || 0;
      return { roomCount: list.length, totalPeers };
    },
    listRooms: async () => {
      const list = await serverService.getServerStore().list();
      return list.map((s) => ({
        roomCode: s.roomCode,
        name: s.name || s.roomCode,
        peerCount: roomManager.getRoomPeers?.(s.roomCode)?.length || 0,
      }));
    },
    addRoom: async ({ roomCode, roomSecret, name }) => {
      await serverService.joinServer(roomCode, name, profile, roomSecret);
      await roomManager.connectToRoom(roomCode, false, profile, { isBackground: true });
    },
    removeRoom: async (roomCode) => {
      const list = await serverService.getServerStore().list();
      const target = list.find((s) => s.roomCode === roomCode);
      if (target) {
        await serverService.deleteServer(target.id);
      }
      await roomManager.leaveRoom?.(roomCode);
    },
    pruneCas: async () => {
      await casStore.pruneCache({ maxTotalBytes: maxCasBytes, maxAgeDays: 30 });
    },
  });

  try {
    const info = await adminServer.start();
    console.log(`[Onicord Node] Admin API listening on http://${info.host}:${info.port}${enableAdminUi ? " (Web UI enabled)" : ""}`);
    if (info.created) {
      console.log(`[Onicord Node] First-time Admin Token: ${info.token}`);
    }
  } catch (err) {
    console.warn(`[Onicord Node] Admin API could not start:`, err?.message || err);
  }

  const pruneTimer = setInterval(async () => {
    try {
      await casStore.pruneCache({ maxTotalBytes: maxCasBytes, maxAgeDays: 30 });
    } catch (err) {
      console.warn("[Onicord Node] CAS prune error:", err?.message || err);
    }
  }, 6 * 60 * 60 * 1000);
  if (typeof pruneTimer.unref === "function") pruneTimer.unref();

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    global.isQuitting = true;
    console.log(`[Onicord Node] Received ${signal}. Shutting down P2P swarms and SQLite cleanly...`);
    clearInterval(pruneTimer);
    try {
      await adminServer.stop();
    } catch (_) {}
    try {
      await Promise.race([
        roomManager.destroy?.() || Promise.resolve(),
        new Promise((resolve) => setTimeout(resolve, 4000)),
      ]);
    } catch (_) {}
    try {
      dbManager.closeAll();
    } catch (_) {}
    process.exit(0);
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[Onicord Node] Fatal startup error:", err);
  process.exit(1);
});

const diagService = require("./services/diagService.cjs");
process.on("uncaughtException", (err) => {
  console.error(err);
  try {
    diagService.log("error", "Main-Crash", `[uncaughtException] ${err?.stack || err?.message || err}`);
  } catch (_) {}
});
process.on("unhandledRejection", (reason) => {
  console.error(reason);
  try {
    const msg = reason instanceof Error ? (reason.stack || reason.message) : String(reason);
    diagService.log("error", "Main-Crash", `[unhandledRejection] ${msg}`);
  } catch (_) {}
});
const {
  app,
  BrowserWindow,
  session,
  protocol,
  net,
  shell,
  Tray,
  Menu,
  Notification,
  powerMonitor,
  nativeTheme,
} = require("electron");
const path = require("path");
const fs = require("fs");
const { Readable } = require("stream");
const { pathToFileURL } = require("url");

// Configure Chromium and V8 flags for DXGI capture, WebAssembly JSPI, Wasm EH, SharedArrayBuffer, Gamepads/HID, and cross-origin isolation
app.commandLine.appendSwitch("disable-features", "WgcScreenCapturer,WgcScreenCapturerWin,WgcScreenCapturerForWindow,WgcScreenCapturerForCursor");
app.commandLine.appendSwitch("enable-features", "DxgiScreenCapturer,SharedArrayBuffer,WebAssemblyExperimentalJSPI,WebAssemblyJSPromiseIntegration,CrossOriginOpenerPolicyReporting,CrossOriginEmbedderPolicyCredentialless,GamepadTriggerRumble,GamepadMultitouch");
app.commandLine.appendSwitch("disk-cache-size", String(100 * 1024 * 1024));
app.commandLine.appendSwitch("disable-hid-blocklist");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
const wasmJsFlags = "--experimental-wasm-jspi --experimental-wasm-legacy-eh --experimental-wasm-exnref";
app.commandLine.appendSwitch(
  "js-flags",
  process.env.VITE_DEV_SERVER_URL ? `--expose-gc ${wasmJsFlags}` : wasmJsFlags,
);

// Hardware Acceleration & GPU Optimizations:
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-zero-copy");
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("canvas-oop-rasterization");

// Default Electron & Chromium UI to dark mode; synced dynamically with app theme via IPC
nativeTheme.themeSource = "dark";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "onicord-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const PROTOCOL_PREFIX = "onicord"; 

if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL_PREFIX, process.execPath, [
      path.resolve(process.argv[1]),
    ]);
  }
} else {
  app.setAsDefaultProtocolClient(PROTOCOL_PREFIX);
}

try {
  const userData = app.getPath("userData");
  let disabledByConfig = false;

  const dbPath = path.join(userData, "db", "app_config.db");
  if (fs.existsSync(dbPath)) {
    try {
      const Database = require("better-sqlite3");
      const db = new Database(dbPath, { readonly: true, fileMustExist: true });
      const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'general'").get();
      db.close();
      if (row?.value_json) {
        const general = JSON.parse(row.value_json);
        if (general?.disableHardwareAcceleration) {
          disabledByConfig = true;
        }
      }
    } catch (_) {}
  }

  if (!disabledByConfig) {
    const profilePath = path.join(userData, "profile.json");
    if (fs.existsSync(profilePath)) {
      try {
        const raw = fs.readFileSync(profilePath, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed?.general?.disableHardwareAcceleration) {
          disabledByConfig = true;
        }
      } catch (_) {}
    }
  }

  if (disabledByConfig) {
    app.disableHardwareAcceleration();
    console.log(
      "[Onicord Core] Aceleración por hardware desactivada desde la configuración.",
    );
  }
} catch (err) {}

const {
  startGameScanner,
  stopGameScanner,
  setBackgroundMode,
  setCustomGames,
  setMainWindow: setGameScannerMainWindow,
} = require("./gameScanner.cjs");
const profileService = require("./services/profileService.cjs");
const { tMain } = require("./services/i18nMain.cjs");
const { parseByteRange } = require("./services/mediaRangeParser.cjs");
const binManagerService = require("./services/binManagerService.cjs");
const ytdlpService = require("./services/ytdlpService.cjs");
const updateService = require("./services/updateService.cjs");
const mcpBridgeService = require("./services/mcpBridgeService.cjs");
const webhookService = require("./services/webhookService.cjs");
const feedPollerService = require("./services/feedPollerService.cjs");
const overlayService = require("./services/overlayService.cjs");
const globalKeybindService = require("./services/globalKeybindService.cjs");
const rpcServerService = require("./services/rpcServerService.cjs");
const adBlockerService = require("./services/adBlockerService.cjs");
const torrentService = require("./services/torrentService.cjs");
const { registerIPCHandlers } = require("./ipc/ipcRouter.cjs");

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
let tray = null;
let isMediaProtocolRegistered = false;
global.isQuitting = false;
global.mainWindow = null;
global.roomManager = null;
global.pendingDeepLink = null;
global.pendingDirectLink = null;
global.pendingOnipkgPath = null;

function checkOnipkgType(cleanPath) {
  try {
    const AdmZip = require("adm-zip");
    const zip = new AdmZip(cleanPath);
    const m = zip.getEntry("manifest.json");
    if (m) {
      const parsed = JSON.parse(m.getData().toString("utf8"));
      if (parsed.type === "backup") {
        return "backup";
      }
    }
  } catch {}
  return "plugin";
}

function isMainWindowReadyForEvents() {
  return Boolean(
    global.mainWindow &&
      !global.mainWindow.isDestroyed() &&
      !global.mainWindow.webContents.isDestroyed() &&
      !global.mainWindow.webContents.isLoading()
  );
}

function handleOnipkgFile(filePath) {
  try {
    if (!filePath || typeof filePath !== "string") return;
    const cleanPath = filePath.replace(/^["']|["']$/g, "").trim();
    if (!cleanPath.endsWith(".onipkg") || !fs.existsSync(cleanPath)) return;
    const pkgType = checkOnipkgType(cleanPath);
    console.log(`[Package System] Archivo .onipkg detectado (${pkgType}): ${cleanPath}`);
    const channel = pkgType === "backup" ? "backup:package-dropped" : "plugins:package-dropped";
    if (isMainWindowReadyForEvents()) {
      global.mainWindow.webContents.send(channel, cleanPath);
    } else {
      global.pendingOnipkgPath = { path: cleanPath, type: pkgType };
    }
  } catch (err) {
    console.error("[Package System Error] Fallo al procesar archivo:", err.message);
  }
}

function handleDeepLink(urlStr) {
  try {
    // Format 1: onicord://join/ROOMCODE or onicord://join/ROOMCODE#(I:)?SECRET
    const match = urlStr.match(/onicord:\/\/join\/([A-F0-9]{8})(?:#((?:I:)?[A-Za-z0-9_-]{32,64}))?/i);
    if (match && match[1]) {
      const code = match[1].toUpperCase();
      const secret = match[2] ? match[2].trim() : null;
      const token = secret ? `${code}#${secret}` : code;
      console.log(`[Deep Link] Código de invitación detectado: ${code}${secret ? "#***" : ""}`);
      if (isMainWindowReadyForEvents()) {
        global.mainWindow.webContents.send("onicord:deep-link", token);
      } else {
        global.pendingDeepLink = token;
      }
      return;
    }

    // Format 2: onicord://direct:IP:PORT/ROOMCODE or onicord://direct:IP:PORT/ROOMCODE#(I:)?SECRET
    const directMatch = urlStr.match(/onicord:\/\/direct:([^:/]+):(\d+)\/([A-F0-9]{8})(?:#((?:I:)?[A-Za-z0-9_-]{32,64}))?/i);
    if (directMatch) {
      const ip = directMatch[1];
      const port = parseInt(directMatch[2], 10);
      const code = directMatch[3].toUpperCase();
      const roomSecret = directMatch[4] ? directMatch[4].trim() : null;
      const payload = { ip, port, code, roomSecret };
      console.log(`[Deep Link] Enlace de conexión directa detectado: ${ip}:${port} / ${code}${roomSecret ? "#***" : ""}`);
      if (isMainWindowReadyForEvents()) {
        global.mainWindow.webContents.send("onicord:direct-link", payload);
      } else {
        global.pendingDirectLink = payload;
      }
    }
  } catch (err) {
    console.error("[Deep Link Error] Fallo al procesar enlace:", err.message);
  }
}

app.on("open-url", (event, url) => {
  event.preventDefault();
  if (app.isReady()) {
    restoreOrCreateWindow();
  }
  handleDeepLink(url);
});

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  console.log(
    "[Onicord Guard] Ya hay otra instancia de la app corriendo. Cerrando proceso actual...",
  );
  app.quit();
  process.exit(0);
} else {
  app.on("second-instance", (event, commandLine) => {
    restoreOrCreateWindow();
    const deepLink = commandLine.find((arg) => arg.startsWith("onicord://"));
    if (deepLink) {
      handleDeepLink(deepLink);
    }
    const onipkgArg = commandLine.find((arg) => arg.endsWith(".onipkg"));
    if (onipkgArg) {
      handleOnipkgFile(onipkgArg);
    }
  });
}

function getAppIconPath() {
  const candidates = [
    path.join(__dirname, "../dist/icon.png"),
    path.join(__dirname, "../build/icon.png"),
    path.join(__dirname, "../public/icon.png"),
    path.join(process.resourcesPath, "icon.png"),
    path.join(process.resourcesPath, "build/icon.png"),
    path.join(process.resourcesPath, "public/icon.png"),
    path.join(process.resourcesPath, "app.asar/dist/icon.png"),
    path.join(process.resourcesPath, "app.asar/build/icon.png"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getCloseBehavior() {
  const settings = profileService.activeProfile?.general;
  if (
    settings?.closeBehavior === "quit" ||
    settings?.closeBehavior === "tray" ||
    settings?.closeBehavior === "headless"
  ) {
    return settings.closeBehavior;
  }
  return settings?.minimizeToTray === false ? "quit" : "tray";
}

const rendererActivityState = {
  isVisible: true,
  inVoice: false,
  isStreaming: false,
  watchPartyActive: false,
  musicPlaying: false,
};

function updateRendererThrottling() {
  if (!global.mainWindow || global.mainWindow.isDestroyed()) return;
  const hasActiveMedia = Boolean(
    rendererActivityState.inVoice ||
    rendererActivityState.isStreaming ||
    rendererActivityState.watchPartyActive ||
    rendererActivityState.musicPlaying ||
    overlayService.getHasVoiceData?.()
  );
  const shouldThrottle = !rendererActivityState.isVisible && !hasActiveMedia;
  try {
    global.mainWindow.webContents.setBackgroundThrottling(shouldThrottle);
  } catch (_) {}
}

global.setRendererMediaActivity = (partialState) => {
  if (!partialState || typeof partialState !== "object") return;
  const keys = ["inVoice", "isStreaming", "watchPartyActive", "musicPlaying"];
  let changed = false;
  for (const key of keys) {
    if (key in partialState) {
      const next = Boolean(partialState[key]);
      if (rendererActivityState[key] !== next) {
        rendererActivityState[key] = next;
        changed = true;
      }
    }
  }
  if (changed) {
    updateRendererThrottling();
  }
};

function enterHeadlessNodeMode() {
  global.isHeadlessMode = true;
  rendererActivityState.isVisible = false;
  rendererActivityState.inVoice = false;
  rendererActivityState.isStreaming = false;
  rendererActivityState.watchPartyActive = false;
  rendererActivityState.musicPlaying = false;
  try {
    setBackgroundMode(true);
  } catch (_) {}
  try {
    overlayService.onVoiceMembersUpdated?.([]);
    overlayService.destroyOverlay?.();
  } catch (_) {}
  try {
    if (global.roomManager) {
      if (global.roomManager.voiceService?.localVoice?.channelId) {
        global.roomManager.leaveVoice?.();
      }
      global.roomManager.setHeadlessMode?.(true);
    }
  } catch (_) {}
  try {
    rpcServerService.stopRpcServer?.();
  } catch (_) {}
  try {
    torrentService.destroyAll?.();
  } catch (_) {}
  if (tray) {
    tray.setToolTip(tMain("tray.nodeModeTooltip"));
    updateTrayMenu();
  }
}

function restoreOrCreateWindow() {
  const wasHeadless = Boolean(global.isHeadlessMode);
  global.isHeadlessMode = false;

  if (wasHeadless) {
    try {
      setBackgroundMode(false);
    } catch (_) {}
    try {
      global.roomManager?.setHeadlessMode?.(false);
    } catch (_) {}
    try {
      const showRP = profileService.activeProfile
        ? (profileService.activeProfile.showRichPresence ?? true)
        : true;
      if (showRP) {
        rpcServerService.startRpcServer?.();
      }
    } catch (_) {}
    if (tray) {
      tray.setToolTip("Onicord");
    }
  }

  if (global.mainWindow && !global.mainWindow.isDestroyed()) {
    if (global.mainWindow.isMinimized()) global.mainWindow.restore();
    global.mainWindow.show();
    global.mainWindow.focus();
    updateTrayMenu();
    return;
  }

  createWindow({ forceShow: true });
  if (updateService) {
    updateService.mainWindow = global.mainWindow;
  }
  if (globalKeybindService) {
    globalKeybindService.mainWindow = global.mainWindow;
  }
  setGameScannerMainWindow(global.mainWindow);
  updateTrayMenu();
}

const TRAY_STATUS_LABELS = {
  online: "Conectado",
  idle: "Ausente",
  dnd: "No molestar",
  invisible: "Invisible",
};

async function setUserStatusFromTray(newStatus) {
  try {
    if (!profileService.activeProfile) {
      await profileService.loadProfile();
    }
    if (!profileService.activeProfile) return;
    await profileService.saveProfile(
      { ...profileService.activeProfile, status: newStatus },
      global.roomManager,
    );
  } catch (err) {
    console.error("[Onicord Tray] Error cambiando estado:", err?.message || err);
  } finally {
    updateTrayMenu();
  }
}

function showTrayNotification(title, body) {
  try {
    if (Notification.isSupported()) {
      new Notification({ title, body }).show();
    }
  } catch (_) {}
}

function sendActionToRenderer(channel, payload) {
  const win = global.mainWindow;
  if (win && !win.isDestroyed()) {
    if (win.webContents.isLoading()) {
      win.webContents.once("did-finish-load", () => {
        if (!win.isDestroyed()) win.webContents.send(channel, payload);
      });
    } else {
      win.webContents.send(channel, payload);
    }
    return true;
  }
  return false;
}

function buildTrayContextMenu() {
  const win = global.mainWindow;
  const hasWindow = Boolean(win && !win.isDestroyed());
  const isVisible = hasWindow && win.isVisible();
  const isHeadless = Boolean(global.isHeadlessMode);
  const currentStatus = profileService.activeProfile?.status || "online";
  const statusLabel = tMain(`tray.status.${currentStatus}`);
  const localVoice = global.roomManager?.voiceService?.localVoice;
  const inVoice = Boolean(localVoice?.channelId);

  const template = [
    {
      label: isHeadless
        ? tMain("tray.headerNode", { status: statusLabel })
        : tMain("tray.headerNormal", { status: statusLabel }),
      enabled: false,
    },
    { type: "separator" },
    isVisible
      ? {
          label: tMain("tray.hideToTray"),
          click: () => {
            if (global.mainWindow && !global.mainWindow.isDestroyed()) {
              global.mainWindow.hide();
              updateTrayMenu();
            }
          },
        }
      : {
          label: tMain("tray.showApp"),
          click: () => restoreOrCreateWindow(),
        },
    {
      label: isHeadless ? tMain("tray.nodeActive") : tMain("tray.enterNodeMode"),
      enabled: !isHeadless,
      click: () => {
        if (global.isHeadlessMode) return;
        enterHeadlessNodeMode();
        if (global.mainWindow && !global.mainWindow.isDestroyed()) {
          global.mainWindow.destroy();
        }
        updateTrayMenu();
      },
    },
  ];

  if (inVoice) {
    template.push(
      { type: "separator" },
      {
        label: tMain("tray.muteMic"),
        type: "checkbox",
        checked: Boolean(localVoice.muted),
        click: () => {
          sendActionToRenderer("voice:toggle-media", { action: "toggle_mute" });
          setTimeout(updateTrayMenu, 150);
        },
      },
      {
        label: tMain("tray.deafenAudio"),
        type: "checkbox",
        checked: Boolean(localVoice.deafened),
        click: () => {
          sendActionToRenderer("voice:toggle-media", { action: "toggle_deafen" });
          setTimeout(updateTrayMenu, 150);
        },
      },
      {
        label: tMain("tray.leaveVoice"),
        click: () => {
          const sent = sendActionToRenderer("voice:leave-channel");
          if (!sent) {
            global.roomManager?.leaveVoice?.();
          }
          setTimeout(updateTrayMenu, 150);
        },
      },
    );
  }

  template.push(
    { type: "separator" },
    {
      label: tMain("tray.statusMenu"),
      submenu: [
        {
          label: tMain("tray.status.online"),
          type: "radio",
          checked: currentStatus === "online",
          click: () => setUserStatusFromTray("online"),
        },
        {
          label: tMain("tray.status.idle"),
          type: "radio",
          checked: currentStatus === "idle",
          click: () => setUserStatusFromTray("idle"),
        },
        {
          label: tMain("tray.status.dnd"),
          type: "radio",
          checked: currentStatus === "dnd",
          click: () => setUserStatusFromTray("dnd"),
        },
        {
          label: tMain("tray.status.invisible"),
          type: "radio",
          checked: currentStatus === "invisible",
          click: () => setUserStatusFromTray("invisible"),
        },
      ],
    },
    { type: "separator" },
    {
      label: tMain("tray.openSettings"),
      click: () => {
        restoreOrCreateWindow();
        sendActionToRenderer("onicord:mcp-trigger-action", { action: "open_settings" });
      },
    },
    {
      label: tMain("tray.checkUpdates"),
      click: async () => {
        try {
          if (!updateService?.checkForUpdates) return;
          const res = await updateService.checkForUpdates();
          if (res?.status === "ok" && res?.updateInfo?.version) {
            showTrayNotification(
              tMain("tray.updateAvailableTitle"),
              tMain("tray.updateAvailableBody", { version: res.updateInfo.version }),
            );
          } else if (res?.status === "not-available") {
            showTrayNotification(
              tMain("tray.upToDateTitle"),
              tMain("tray.upToDateBody", { version: res.version || app.getVersion() }),
            );
          } else if (res?.status === "dev-mode") {
            showTrayNotification(
              tMain("tray.devModeTitle"),
              res.message || tMain("tray.devModeBody"),
            );
          } else if (res?.status === "error") {
            showTrayNotification(
              tMain("tray.updateErrorTitle"),
              res.error || tMain("tray.updateErrorBody"),
            );
          }
        } catch (err) {
          showTrayNotification(
            tMain("tray.updateErrorTitle"),
            err?.message || tMain("tray.updateErrorBody"),
          );
        }
      },
    },
    {
      label: tMain("tray.openDataDir"),
      click: () => {
        shell.openPath(app.getPath("userData")).catch(() => {});
      },
    },
    {
      label: tMain("tray.relaunch"),
      click: () => {
        global.isQuitting = true;
        global.isHeadlessMode = false;
        app.relaunch();
        app.exit(0);
      },
    },
    { type: "separator" },
    {
      label: tMain("tray.quit"),
      click: () => {
        global.isQuitting = true;
        global.isHeadlessMode = false;
        app.quit();
      },
    },
  );

  return Menu.buildFromTemplate(template);
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  try {
    tray.setContextMenu(buildTrayContextMenu());
  } catch (err) {
    console.warn("[Onicord Tray] Error actualizando menú:", err?.message || err);
  }
}

global.updateTrayMenu = updateTrayMenu;

function createTray() {
  if (tray) return;
  const iconPath = getAppIconPath();
  if (!iconPath) {
    console.warn(
      "[Onicord Tray] No se encontró la ruta del icono para la bandeja del sistema.",
    );
    return;
  }

  tray = new Tray(iconPath);
  global.tray = tray;
  if (global.currentAppIcon && !global.currentAppIcon.isEmpty()) {
    try {
      tray.setImage(global.currentAppIcon.resize({ width: 32, height: 32, quality: "best" }));
    } catch (_) {}
  }

  tray.setToolTip(global.isHeadlessMode ? tMain("tray.nodeModeTooltip") : "Onicord");
  updateTrayMenu();

  const restoreWindow = () => restoreOrCreateWindow();

  tray.on("click", restoreWindow);
  tray.on("double-click", restoreWindow);
  tray.on("right-click", () => updateTrayMenu());
}

function registerMediaProtocol() {
  if (
    isMediaProtocolRegistered ||
    session.defaultSession.protocol.isProtocolHandled("onicord-media")
  ) {
    isMediaProtocolRegistered = true;
    return;
  }

  session.defaultSession.protocol.handle("onicord-media", async (request) => {
    // Isolation protection: block any requests originating from unauthorized remote origins
    const referrer = (request.referrer || "").toLowerCase();
    const origin = (request.headers.get("Origin") || request.headers.get("origin") || "").toLowerCase();
    const isAllowedLocalHttp = (u) =>
      u === "http://localhost" ||
      u.startsWith("http://localhost:") ||
      u.startsWith("http://localhost/") ||
      u === "http://127.0.0.1" ||
      u.startsWith("http://127.0.0.1:") ||
      u.startsWith("http://127.0.0.1/");
    const isRemote = (u) =>
      (u.startsWith("http://") || u.startsWith("https://")) && !isAllowedLocalHttp(u);

    if (isRemote(referrer) || isRemote(origin)) {
      diagService.log("warn", "Security", `[Security] Acceso denegado a onicord-media desde origen remoto: ${referrer || origin}`);
      return new Response("Forbidden", { status: 403 });
    }

    let urlPath = request.url.replace("onicord-media://", "");
    urlPath = urlPath.split("?")[0];

    const { isAllowedMediaPath, resolveVirtualMediaPath } = require("./services/mediaPathGuard.cjs");
    let guard = null;

    // Support Content-Addressed Storage: onicord-media://cas/<sha256>.<ext>
    if (urlPath.startsWith("cas/")) {
      const casRef = decodeURIComponent(urlPath.slice("cas/".length));
      const { CasStore } = require("./storage/casStore.cjs");
      let resolvedCasPath = CasStore.getInstance(app.getPath("userData")).resolveFilePath(casRef);
      if (!resolvedCasPath) {
        // Local multi-instance fallback (e.g. dev-user-2 <-> %APPDATA%/onicord)
        const altDirs = [
          path.join(process.cwd(), "dev-user-2"),
          process.env.APPDATA ? path.join(process.env.APPDATA, "onicord") : null,
        ].filter(Boolean);
        for (const altDir of altDirs) {
          if (fs.existsSync(path.join(altDir, "cas"))) {
            resolvedCasPath = CasStore.getInstance(altDir).resolveFilePath(casRef);
            if (resolvedCasPath) break;
          }
        }
      }
      if (resolvedCasPath) {
        urlPath = resolvedCasPath;
      }
    } else {
      const virtualGuard = resolveVirtualMediaPath(urlPath, {
        platform: process.platform,
        userDataDir: app.getPath("userData"),
      });
      if (virtualGuard.matched) {
        if (!virtualGuard.allowed) {
          console.warn(`🚨 [Security] Acceso bloqueado por mediaPathGuard (${virtualGuard.reason}): ${urlPath}`);
          return new Response("Forbidden", { status: 403 });
        }
        guard = virtualGuard;
      } else {
        if (urlPath.startsWith("win-disk/")) {
          urlPath = urlPath.replace("win-disk/", "");
        }
        urlPath = decodeURIComponent(urlPath);

        if (/^[a-zA-Z]\//.test(urlPath)) {
          urlPath = urlPath.charAt(0) + ":" + urlPath.slice(1);
        }
      }
    }

    if (!guard && urlPath.includes("..")) {
      console.warn(`🚨 Bloqueado intento de Path Traversal: ${urlPath}`);
      return new Response("Forbidden", { status: 403 });
    }

    try {
      if (!guard) {
        guard = isAllowedMediaPath(urlPath, {
          platform: process.platform,
          userDataDir: app.getPath("userData"),
          extraAllowedDirs: [
            path.join(process.cwd(), "dev-user-2", "cas"),
            process.env.APPDATA ? path.join(process.env.APPDATA, "onicord", "cas") : null,
          ].filter(Boolean),
        });
        if (!guard.allowed) {
          console.warn(`🚨 [Security] Acceso bloqueado por mediaPathGuard (${guard.reason}): ${urlPath}`);
          return new Response("Forbidden", { status: 403 });
        }
      }
      const absolutePath = guard.canonicalPath;
      const ext = path.extname(absolutePath).toLowerCase();
      const listaNegra = [
        ".js",
        ".cjs",
        ".mjs",
        ".vbs",
        ".bat",
        ".cmd",
        ".exe",
        ".sh",
        ".lnk",
        ".html",
      ];

      if (listaNegra.includes(ext)) {
        console.warn(
          `🚨 Bloqueado intento de cargar archivo ejecutable/script: ${ext}`,
        );
        return new Response("Forbidden", { status: 403 });
      }

      const extensionesSeguras = [
        ".jpg",
        ".jpeg",
        ".png",
        ".gif",
        ".webp",
        ".svg",
        ".mp4",
        ".webm",
        ".m4a",
        ".ogg",
        ".mp3",
        ".wav",
        ".opus",
        ".zip",
        ".rar",
        ".7z",
        ".tar",
        ".gz",
        ".pdf",
        ".txt",
        ".json",
      ];

      if (!extensionesSeguras.includes(ext)) {
        console.warn(
          `[Security] Blocked attempt to load disallowed extension: ${ext}`,
        );
        return new Response("Forbidden", { status: 403 });
      }

      if (!fs.existsSync(absolutePath)) {
        return new Response("Not Found", { status: 404 });
      }

      const mimeTypes = {
        ".pdf": "application/pdf",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
        ".ico": "image/x-icon",
        ".mp4": "video/mp4",
        ".webm": "video/webm",
        ".m4a": "audio/mp4",
        ".mp3": "audio/mpeg",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".opus": "audio/opus",
        ".txt": "text/plain",
      };

      if (ext === ".pdf") {
        diagService.log("info", "Console", `[OniDiag][PDF] Protocol request for PDF: ${absolutePath}`);
      }

      const stat = fs.statSync(absolutePath);
      const fileSize = stat.size;
      const headers = new Headers();
      headers.set("Access-Control-Allow-Origin", "*");
      headers.set("Cross-Origin-Resource-Policy", "cross-origin");
      headers.set("Accept-Ranges", "bytes");
      if (ext === ".svg") {
        headers.set("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'");
      }
      const mimeType = mimeTypes[ext];
      if (mimeType) {
        headers.set("Content-Type", mimeType);
      }

      const rangeResult = parseByteRange(request.headers.get("range"), fileSize);
      if (rangeResult) {
        if (!rangeResult.ok) {
          return new Response(null, {
            status: rangeResult.status,
            headers: { "Content-Range": rangeResult.contentRange },
          });
        }

        const { start, end, chunkLength, contentRange } = rangeResult;
        headers.set("Content-Range", contentRange);
        headers.set("Content-Length", String(chunkLength));

        if (request.method === "HEAD") {
          return new Response(null, { status: 206, headers });
        }

        const stream = fs.createReadStream(absolutePath, { start, end });
        request.signal?.addEventListener?.("abort", () => stream.destroy(), { once: true });
        return new Response(Readable.toWeb(stream), {
          status: 206,
          headers,
        });
      }

      headers.set("Content-Length", String(fileSize));
      if (request.method === "HEAD") {
        return new Response(null, { status: 200, headers });
      }

      const stream = fs.createReadStream(absolutePath);
      request.signal?.addEventListener?.("abort", () => stream.destroy(), { once: true });
      return new Response(Readable.toWeb(stream), {
        status: 200,
        headers,
      });
    } catch (error) {
      console.error("Error decodificando ruta en protocolo:", error);
      return new Response("Internal Error", { status: 500 });
    }
  });

  isMediaProtocolRegistered = true;
}

function createWindow(options = {}) {
  global.mainWindow = new BrowserWindow({
    width: 1200,
    height: 700,
    minWidth: 1200,
    minHeight: 700,
    frame: false,
    titleBarStyle: "hidden",
    show: false,
    fullscreenable: true,
    icon: global.currentAppIcon || getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true,
      plugins: true,
      pdfViewerEnabled: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
    backgroundColor: "#1e1e2e",
  });

  global.mainWindow.on("focus", () => {
    rendererActivityState.isVisible = true;
    updateRendererThrottling();
    overlayService.setAppFocused(true);
    globalKeybindService.setAppFocused(true);
  });

  global.mainWindow.on("blur", () => {
    overlayService.setAppFocused(false);
    globalKeybindService.setAppFocused(false);
  });

  global.mainWindow.on("minimize", () => {
    rendererActivityState.isVisible = false;
    updateRendererThrottling();
    globalKeybindService.setAppFocused(false);
    if (!overlayService.getHasVoiceData()) {
      setBackgroundMode(true);
    }
  });

  global.mainWindow.on("restore", () => {
    rendererActivityState.isVisible = true;
    updateRendererThrottling();
    globalKeybindService.setAppFocused(true);
    setBackgroundMode(false);
  });

  global.mainWindow.on("hide", () => {
    rendererActivityState.isVisible = false;
    updateRendererThrottling();
    globalKeybindService.setAppFocused(false);
    if (!overlayService.getHasVoiceData()) {
      setBackgroundMode(true);
    }
    updateTrayMenu();
  });

  global.mainWindow.on("show", () => {
    rendererActivityState.isVisible = true;
    updateRendererThrottling();
    globalKeybindService.setAppFocused(true);
    setBackgroundMode(false);
    updateTrayMenu();
  });

  global.mainWindow.on("enter-full-screen", () => {
    global.mainWindow?.webContents?.send("window:fullscreen-change", true);
  });

  global.mainWindow.on("leave-full-screen", () => {
    global.mainWindow?.webContents?.send("window:fullscreen-change", false);
  });

  global.mainWindow.webContents.on("enter-html-full-screen", () => {
    diagService.log("info", "Console", "[OniDiag][MAIN] webContents enter-html-full-screen fired!");
    try {
      global.mainWindow?.setFullScreen(true);
      global.mainWindow?.webContents?.send("window:fullscreen-change", true);
    } catch (e) {
      diagService.log("error", "Console", `[OniDiag][MAIN] Error setting fullscreen: ${e.message}`);
    }
  });

  global.mainWindow.webContents.on("leave-html-full-screen", () => {
    diagService.log("info", "Console", "[OniDiag][MAIN] webContents leave-html-full-screen fired!");
    try {
      global.mainWindow?.setFullScreen(false);
      global.mainWindow?.webContents?.send("window:fullscreen-change", false);
    } catch (e) {
      diagService.log("error", "Console", `[OniDiag][MAIN] Error leaving fullscreen: ${e.message}`);
    }
  });

  global.mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http:") || url.startsWith("https:")) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  global.mainWindow.webContents.on("will-navigate", (event, navigationUrl) => {
    const isDevUrl = isDev && process.env.VITE_DEV_SERVER_URL && navigationUrl.startsWith(process.env.VITE_DEV_SERVER_URL);
    const isLocalFile = navigationUrl.startsWith("file://");
    const isLocalhost = navigationUrl.startsWith("http://127.0.0.1:") || navigationUrl.startsWith("http://localhost:");

    if (!isDevUrl && !isLocalFile && !isLocalhost) {
      event.preventDefault();
      diagService.log("warn", "Security", `[Security] Bloqueada navegación externa de la ventana principal a: ${navigationUrl}`);
      if (navigationUrl.startsWith("http:") || navigationUrl.startsWith("https:")) {
        shell.openExternal(navigationUrl);
      }
    }
  });

  global.mainWindow.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    const lvl = level === 3 ? "error" : level === 2 ? "warn" : "info";
    if (sourceId && !sourceId.includes("localhost") && !sourceId.includes("127.0.0.1") && !sourceId.startsWith("devtools:")) {
      diagService.log(lvl, "Stage-Console", `[StageSubframe] ${message} (${sourceId}:${line})`);
    }
  });

  global.mainWindow.webContents.on(
    "did-frame-finish-load",
    async (_event, isMainFrame, frameProcessId, frameRoutingId) => {
      if (isMainFrame) return;
      try {
        const { webFrameMain } = require("electron");
        const frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
        if (!frame || !frame.url) return;

        const frameUrl = (frame.url || "").toLowerCase();
        // Exclude internal plugin island and widget frames
        if (frameUrl.startsWith("onicord-media://") || frameUrl.startsWith("about:srcdoc")) {
          return;
        }

        const activeStageHost = global.activeStageHost;
        if (activeStageHost && !frameUrl.includes(activeStageHost)) {
          return;
        }

        // Agnostic master volume control injection (Web Audio API & HTMLMediaElement)
        const volumeScript = `
          (() => {
            if (window._onicordAudioHooked) return;
            window._onicordAudioHooked = true;

            const audioContexts = new Set();
            let currentVolume = 1.0;
            let isMuted = false;

            window._onicordSetStageVolume = (vol, muted) => {
              if (typeof vol === 'number') currentVolume = vol;
              if (typeof muted === 'boolean') isMuted = muted;
              const effectiveGain = isMuted ? 0 : Math.max(0, Math.min(1, currentVolume));

              for (const ctx of audioContexts) {
                try {
                  if (ctx._onicordMasterGain) {
                    ctx._onicordMasterGain.gain.setValueAtTime(effectiveGain, ctx.currentTime);
                  }
                } catch (_) {}
              }

              try {
                document.querySelectorAll('audio, video').forEach((el) => {
                  el.volume = effectiveGain;
                  el.muted = isMuted;
                });
              } catch (_) {}
            };

            const OriginalAudioContext = window.AudioContext || window.webkitAudioContext;
            if (OriginalAudioContext) {
              const origConnect = AudioNode.prototype.connect;
              AudioNode.prototype.connect = function(target, outputIndex, inputIndex) {
                if (target && this.context && target === this.context.destination) {
                  if (!this.context._onicordMasterGain) {
                    try {
                      const gainNode = this.context.createGain();
                      const effectiveGain = isMuted ? 0 : Math.max(0, Math.min(1, currentVolume));
                      gainNode.gain.setValueAtTime(effectiveGain, this.context.currentTime);
                      origConnect.call(gainNode, this.context.destination);
                      this.context._onicordMasterGain = gainNode;
                      audioContexts.add(this.context);
                    } catch (_) {}
                  }
                  if (this.context._onicordMasterGain) {
                    return origConnect.call(this, this.context._onicordMasterGain, outputIndex, inputIndex);
                  }
                }
                return origConnect.apply(this, arguments);
              };
            }
          })();
        `;
        await frame.executeJavaScript(volumeScript).catch(() => {});

        // Re-apply current volume if already modified by the user
        if (global.currentStageVolume) {
          const volRatio = typeof global.currentStageVolume.volume === "number"
            ? Math.max(0, Math.min(1, global.currentStageVolume.volume / 100))
            : 1.0;
          const muted = Boolean(global.currentStageVolume.isMuted);
          await frame.executeJavaScript(`if (typeof window._onicordSetStageVolume === 'function') { window._onicordSetStageVolume(${volRatio}, ${muted}); }`).catch(() => {});
        }

        // Persistently inject the current user's nickname from profileService
        const activeProfile = profileService.activeProfile;
        const currentNick = activeProfile?.nickname || activeProfile?.username || "Oniverse";
        await frame.executeJavaScript(`window._onicordUserNick = ${JSON.stringify(currentNick)};`).catch(() => {});

        const scripts = global.currentStageScripts;
        if (!scripts || !Array.isArray(scripts) || scripts.length === 0) return;

        for (const script of scripts) {
          if (typeof script === "string" && script.trim()) {
            await frame.executeJavaScript(script).catch(() => {});
          }
        }
      } catch (_) {}
    }
  );

  global.mainWindow.webContents.on("did-finish-load", () => {
    if (global.pendingDeepLink) {
      global.mainWindow.webContents.send(
        "onicord:deep-link",
        global.pendingDeepLink,
      );
      console.log(
        `[Deep Link] Pending code sent to frontend: ${global.pendingDeepLink}`,
      );
      global.pendingDeepLink = null; 
    }
    if (global.pendingDirectLink) {
      global.mainWindow.webContents.send("onicord:direct-link", global.pendingDirectLink);
      console.log(`[Direct Link] Enlace directo pendiente enviado al frontend: ${JSON.stringify(global.pendingDirectLink)}`);
      global.pendingDirectLink = null;
    }
    if (global.pendingOnipkgPath) {
      const targetChannel = typeof global.pendingOnipkgPath === "object" && global.pendingOnipkgPath.type === "backup"
        ? "backup:package-dropped"
        : "plugins:package-dropped";
      const targetPath = typeof global.pendingOnipkgPath === "object"
        ? global.pendingOnipkgPath.path
        : global.pendingOnipkgPath;
      global.mainWindow.webContents.send(targetChannel, targetPath);
      console.log(`[Package Manager] Paquete .onipkg pendiente enviado (${targetChannel}): ${targetPath}`);
      global.pendingOnipkgPath = null;
    }
  });

  if (isDev) {
    global.mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
    global.mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    global.mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  global.mainWindow.once("ready-to-show", () => {
    // Ensure no stale badge or overlay icon remains cached on the Windows taskbar
    if (process.platform === "win32") {
      try {
        if (typeof app.setBadgeCount === "function") app.setBadgeCount(0);
        global.mainWindow.setOverlayIcon(null, "");
      } catch (_) {}
    }

    const isHidden = process.argv.includes("--hidden");
    const startMinimized =
      profileService.activeProfile?.general?.startMinimized;
    if (!options.forceShow && (isHidden || (startMinimized && isHidden))) {
      rendererActivityState.isVisible = false;
      updateRendererThrottling();
      console.log("[Onicord Core] Invocación en segundo plano (minimizado).");
    } else {
      rendererActivityState.isVisible = true;
      updateRendererThrottling();
      global.mainWindow.maximize();
      global.mainWindow.show();
    }
  });

  global.mainWindow.on("close", (event) => {
    if (global.isQuitting) return;
    const closeBehavior = getCloseBehavior();

    if (closeBehavior === "tray") {
      if (!tray) {
        createTray();
      }
      if (tray) {
        event.preventDefault();
        global.mainWindow.hide();
      }
      return;
    }

    if (closeBehavior === "headless") {
      if (!tray) {
        createTray();
      }
      enterHeadlessNodeMode();
      // Allow BrowserWindow to close and destroy the Chromium renderer process
      // while window-all-closed keeps the Node.js Main Process running.
    }
  });

  global.mainWindow.on("closed", () => {
    global.mainWindow = null;
    updateTrayMenu();
  });
}



app.whenReady().then(async () => {
  if (process.platform === "win32") {
    const aumid = app.isPackaged ? "com.onicord.voice" : process.execPath;
    app.setAppUserModelId(aumid);
    diagService.log("info", "Console", `[Onicord Core] AUMID configurado: ${aumid} (isPackaged: ${app.isPackaged})`);
  }
  await profileService.loadProfile();

  // — Media and Hardware Permission Handlers —
  // Electron 33+ requires explicit permission grants for getUserMedia, displayMedia, and hardware devices.
  const isTrustedLocalUrl = (urlStr) => {
    if (!urlStr || typeof urlStr !== "string") return false;
    const u = urlStr.toLowerCase();
    return (
      u.startsWith("file://") ||
      u === "http://localhost" ||
      u.startsWith("http://localhost:") ||
      u.startsWith("http://localhost/") ||
      u === "http://127.0.0.1" ||
      u.startsWith("http://127.0.0.1:") ||
      u.startsWith("http://127.0.0.1/")
    );
  };

  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback) => {
      const url = (webContents && !webContents.isDestroyed() && webContents.getURL()) || "";
      const isLocalOrigin = isTrustedLocalUrl(url);

      if (permission === "clipboard-sanitized-write") {
        return callback(true);
      }
      if (permission.startsWith("clipboard")) {
        return callback(isLocalOrigin);
      }
      const localOnlyMediaPerms = [
        "media",
        "audioCapture",
        "videoCapture",
        "display-capture",
      ];
      if (localOnlyMediaPerms.includes(permission)) {
        return callback(isLocalOrigin);
      }
      const standardAllowed = [
        "mediaKeySystem",
        "fullscreen",
        "pointerLock",
        "accessibility-events",
        "screen-wake-lock",
        "wake-lock",
      ];
      if (standardAllowed.includes(permission)) {
        return callback(true);
      }
      // Restrict hardware peripheral access strictly to local app origin
      const hardwarePerms = ["hid", "usb", "serial", "gamepad", "gamepads"];
      if (hardwarePerms.includes(permission)) {
        return callback(isLocalOrigin);
      }
      callback(false);
    }
  );

  session.defaultSession.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin) => {
      const url =
        requestingOrigin ||
        (webContents && !webContents.isDestroyed() && webContents.getURL()) ||
        "";
      const isLocalOrigin = isTrustedLocalUrl(url);

      if (permission === "clipboard-sanitized-write") {
        return true;
      }
      if (permission.startsWith("clipboard")) {
        return isLocalOrigin;
      }
      const localOnlyMediaPerms = [
        "media",
        "audioCapture",
        "videoCapture",
        "display-capture",
      ];
      if (localOnlyMediaPerms.includes(permission)) {
        return isLocalOrigin;
      }
      const standardAllowed = [
        "mediaKeySystem",
        "fullscreen",
        "pointerLock",
        "accessibility-events",
        "screen-wake-lock",
        "wake-lock",
      ];
      if (standardAllowed.includes(permission)) {
        return true;
      }
      const hardwarePerms = ["hid", "usb", "serial", "gamepad", "gamepads"];
      if (hardwarePerms.includes(permission)) {
        return isLocalOrigin;
      }
      return false;
    }
  );

  session.defaultSession.setDevicePermissionHandler((details) => {
    const origin = details.origin || "";
    const isLocalOrigin = isTrustedLocalUrl(origin);
    if (isLocalOrigin && (details.deviceType === "hid" || details.deviceType === "usb")) {
      return true;
    }
    return false;
  });

  createTray();

  registerIPCHandlers();

  powerMonitor.on("suspend", () => {
    try {
      global.roomManager?.p2pService?.suspend?.();
    } catch (_) {}
    try {
      const discoverService = require("./services/discoverService.cjs");
      discoverService.discoverSwarm?.suspend?.();
    } catch (_) {}
  });

  powerMonitor.on("resume", () => {
    try {
      global.roomManager?.p2pService?.resume?.();
    } catch (_) {}
    try {
      const discoverService = require("./services/discoverService.cjs");
      discoverService.discoverSwarm?.resume?.();
    } catch (_) {}
  });

  const startupUrl = process.argv.find((arg) => arg.startsWith("onicord://"));
  if (startupUrl) {
    handleDeepLink(startupUrl);
  }
  const startupOnipkg = process.argv.find((arg) => arg.endsWith(".onipkg"));
  if (startupOnipkg) {
    handleOnipkgFile(startupOnipkg);
  }

  adBlockerService.initAdBlocker(session.defaultSession);

  session.defaultSession.webRequest.onBeforeSendHeaders(
    {
      urls: [
        "*://*.cdninstagram.com/*",
        "*://*.fbcdn.net/*",
        "*://*.tiktokcdn.com/*",
        "*://*.muscdn.com/*",
        "*://*.youtube.com/*",
        "*://*.youtube-nocookie.com/*",
      ],
    },
    (details, callback) => {
      let host = "";
      try {
        host = new URL(details.url).hostname.toLowerCase();
      } catch (_) {}

      const isYouTube =
        host === "youtube.com" ||
        host.endsWith(".youtube.com") ||
        host === "youtube-nocookie.com" ||
        host.endsWith(".youtube-nocookie.com");

      if (isYouTube) {
        const ref =
          details.requestHeaders["Referer"] ||
          details.requestHeaders["referer"] ||
          "";
        if (!ref || ref.startsWith("file:") || ref.startsWith("chrome-extension:")) {
          details.requestHeaders["Referer"] = "https://github.com/OniverseDesign/onicord";
        }
      } else {
        delete details.requestHeaders["Referer"];
        delete details.requestHeaders["referer"];
        delete details.requestHeaders["Origin"];
        delete details.requestHeaders["origin"];
      }
      callback({ requestHeaders: details.requestHeaders });
    }
  );

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const url = details.url || "";
    const responseHeaders = { ...details.responseHeaders };

    // If this is a verification/challenge service (Cloudflare Turnstile, hCaptcha, reCAPTCHA),
    // do not mutate its isolation policies or CORS headers to prevent credential or duplicate header conflicts
    const isChallengeService =
      url.includes("challenges.cloudflare.com") ||
      url.includes("cloudflare.com/cdn-cgi/challenge-platform") ||
      url.includes("hcaptcha.com") ||
      url.includes("recaptcha.net");

    if (isChallengeService) {
      for (const h of Object.keys(responseHeaders)) {
        if (h.toLowerCase() === "x-frame-options") {
          delete responseHeaders[h];
        }
      }
      return callback({ responseHeaders });
    }

    // Strip restrictive header policies in a case-insensitive manner
    for (const h of Object.keys(responseHeaders)) {
      const lower = h.toLowerCase();
      if (
        lower === "permissions-policy" ||
        lower === "x-frame-options" ||
        lower === "cross-origin-opener-policy" ||
        lower === "cross-origin-embedder-policy" ||
        lower === "cross-origin-resource-policy"
      ) {
        delete responseHeaders[h];
      }
    }

    // Grant clipboard, fullscreen, gamepad, hid, usb, and audio/media permissions to frames and subframes
    responseHeaders["Permissions-Policy"] = [
      "clipboard-write=*, clipboard-read=*, fullscreen=*, gamepad=*, hid=*, usb=*, microphone=*, autoplay=*, screen-wake-lock=*",
    ];

    // Enable Cross-Origin Isolation for WebAssembly SharedArrayBuffer and multi-threading (pthreads)
    responseHeaders["Cross-Origin-Opener-Policy"] = ["same-origin"];
    responseHeaders["Cross-Origin-Embedder-Policy"] = ["credentialless"];
    responseHeaders["Cross-Origin-Resource-Policy"] = ["cross-origin"];

    // Only attach Access-Control-Allow-Origin if the remote server did not supply one
    // and the response does not require explicit credentials ('*' is prohibited with credentials)
    const hasCors = Object.keys(responseHeaders).some(
      (k) => k.toLowerCase() === "access-control-allow-origin"
    );
    const hasCredentials = Object.keys(responseHeaders).some(
      (k) => k.toLowerCase() === "access-control-allow-credentials"
    );
    if (!hasCors && !hasCredentials) {
      responseHeaders["Access-Control-Allow-Origin"] = ["*"];
    }

    const isAppResource =
      url.startsWith("file:") ||
      url.includes("127.0.0.1") ||
      url.includes("localhost");

    if (!isAppResource) {
      return callback({ responseHeaders });
    }

    const csp = isDev
      ? [
          "default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline' https://www.youtube.com https://www.youtube-nocookie.com https://*.youtube.com https://*.youtube-nocookie.com https://s.ytimg.com https://*.ytimg.com https://*.google.com https://*.doubleclick.net https://static.doubleclick.net https://*.googlevideo.com https://*.googleapis.com https://www.tiktok.com https://www.instagram.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https: onicord-media: http://127.0.0.1:* http://localhost:*; media-src 'self' data: blob: mediastream: https: onicord-media: http://127.0.0.1:* http://localhost:*; object-src 'self' file: blob:; frame-src 'self' file: blob: onicord-media: http://127.0.0.1:* http://localhost:* https://www.youtube.com https://www.youtube-nocookie.com https://*.youtube.com https://*.youtube-nocookie.com https://www.tiktok.com https://www.instagram.com https:; child-src 'self' file: blob: onicord-media: http://127.0.0.1:* http://localhost:* https://www.youtube.com https://www.youtube-nocookie.com https://*.youtube.com https://*.youtube-nocookie.com https://*.google.com https://*.doubleclick.net https://www.tiktok.com https://www.instagram.com https:; connect-src 'self' data: blob: onicord-media: http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws: wss: stun: turn: https:;",
        ]
      : [
          "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://www.youtube.com https://www.youtube-nocookie.com https://*.youtube.com https://*.youtube-nocookie.com https://s.ytimg.com https://*.ytimg.com https://*.google.com https://*.doubleclick.net https://static.doubleclick.net https://*.googlevideo.com https://*.googleapis.com https://www.tiktok.com https://www.instagram.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https: onicord-media: http://127.0.0.1:* http://localhost:*; media-src 'self' data: blob: mediastream: https: onicord-media: http://127.0.0.1:* http://localhost:*; object-src 'self' file: blob:; frame-src 'self' file: blob: onicord-media: http://127.0.0.1:* http://localhost:* https://www.youtube.com https://www.youtube-nocookie.com https://*.youtube.com https://*.youtube-nocookie.com https://www.tiktok.com https://www.instagram.com https:; child-src 'self' file: blob: onicord-media: http://127.0.0.1:* http://localhost:* https://www.youtube.com https://www.youtube-nocookie.com https://*.youtube.com https://*.youtube-nocookie.com https://*.google.com https://*.doubleclick.net https://www.tiktok.com https://www.instagram.com https:; connect-src 'self' data: blob: onicord-media: http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws: wss: stun: turn: https:;",
        ];
    responseHeaders["Content-Security-Policy"] = csp;
    callback({ responseHeaders });
  });

  registerMediaProtocol();
  createWindow();

  // Defer non-critical background network services so Chromium renderer thread gets priority
  setImmediate(() => {
    try {
      mcpBridgeService.start();
      webhookService.start();
      feedPollerService.start();
      ytdlpService.startLocalStreamServer();
    } catch (e) {
      console.error("[Main Process] Error starting deferred services:", e);
    }
  });

  updateService.init(global.mainWindow);
  binManagerService.initBackgroundDownloads();

  // Deferred background cache maintenance (60s after ready, non-blocking)
  setTimeout(async () => {
    if (global.isQuitting) return;
    try {
      const { CasStore } = require("./storage/casStore.cjs");
      const cacheService = require("./services/cacheService.cjs");
      await CasStore.getInstance(app.getPath("userData")).pruneCache({
        maxTotalBytes: 1024 * 1024 * 1024,
        maxAgeDays: 30,
      });
      await cacheService.pruneOrphanDownloads();
    } catch (e) {
      console.warn("[Cache Maintenance] Error en poda diferida:", e?.message || e);
    }
  }, 60_000).unref();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) restoreOrCreateWindow();
  });

  global.updateScannerState = (showRP, customGames) => {
    if (customGames) {
      setCustomGames(customGames);
    }
    if (showRP) {
      rpcServerService.startRpcServer();
      startGameScanner(global.mainWindow, (newState) => {
        if (global.roomManager) {
          global.roomManager.setLocalActivity(newState);
        }
        // Overlay: only activates for video games, not general software/work applications
        const isGame = newState && newState.name && (newState.type === "game" || newState.type === "client");
        overlayService.setGameActive(Boolean(isGame));
        try {
          const lanMesh = require("./services/lanMeshService.cjs");
          const remotePlay = require("./services/remotePlayService.cjs");
          const isGameActivity = Boolean(newState?.name) && (!newState.type || newState.type === "game");
          if (isGameActivity) {
            lanMesh.cancelGameExitGrace?.();
          } else if (lanMesh.getStatus?.().active) {
            lanMesh.scheduleGameExitGrace?.(15000);
          }

          const rpSt = remotePlay.getStatus?.();
          if (rpSt?.active && rpSt.isHost) {
            const sameGame =
              isGameActivity &&
              (!rpSt.gameName ||
                String(newState.name).toLowerCase() === String(rpSt.gameName).toLowerCase());
            if (!sameGame) {
              remotePlay.stopSession?.("game_closed");
            }
          }
        } catch (_) {}
      });
    } else {
      rpcServerService.stopRpcServer();
      stopGameScanner();
      const emptyState = {
        name: null,
        cover: null,
        type: "game",
        startTime: null,
      };
      if (global.roomManager) {
        global.roomManager.setLocalActivity(emptyState);
      }
      if (
        global.mainWindow &&
        !global.mainWindow.isDestroyed() &&
        !global.mainWindow.webContents.isDestroyed()
      ) {
        global.mainWindow.webContents.send("game-activity-changed", emptyState);
      }
      overlayService.setGameActive(false);
    }
  };

  // Load overlay settings from profile
  const activeProfile = profileService.activeProfile;
  overlayService.loadSettings(activeProfile?.overlay);

  globalKeybindService.init(global.mainWindow, activeProfile?.keybindings);

  global.updateGlobalShortcuts = (keybindings) => {
    globalKeybindService.updateKeybindings(keybindings);
  };

  const showRP = activeProfile
    ? (activeProfile.showRichPresence ?? true)
    : true;
  global.updateScannerState(showRP, activeProfile?.customGames);

  try {
    const suggestionService = require("./services/suggestionService.cjs");
    suggestionService.scheduleInitialIndex(4000);
  } catch (err) {
    console.warn("[Main] Failed scheduling quick suggestions index:", err.message);
  }
});

app.on("will-quit", () => {
  globalKeybindService.stop();
  rpcServerService.stopRpcServer();
});

let didRunQuitCleanup = false;
let isCleaningUpQuit = false;

app.on("before-quit", (event) => {
  global.isQuitting = true;
  if (!didRunQuitCleanup) {
    event.preventDefault();
    if (isCleaningUpQuit) return;
    isCleaningUpQuit = true;

    const cleanupTasks = [];
    try {
      if (global.roomManager && typeof global.roomManager.destroy === "function") {
        cleanupTasks.push(global.roomManager.destroy().catch(() => {}));
      }
    } catch (_) {}
    try {
      const discoverService = require("./services/discoverService.cjs");
      if (discoverService && typeof discoverService.stop === "function") {
        cleanupTasks.push(discoverService.stop().catch(() => {}));
      }
    } catch (_) {}

    Promise.race([
      Promise.allSettled(cleanupTasks),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]).finally(() => {
      didRunQuitCleanup = true;
      app.quit();
    });
    return;
  }

  globalKeybindService.stop();
  webhookService.stop();
  feedPollerService.stop();
  rpcServerService.stopRpcServer();
  overlayService.destroyOverlay();
  torrentService.destroyAll();
  try {
    const pluginSandboxService = require("./services/pluginSandboxService.cjs");
    pluginSandboxService.destroy?.();
  } catch (_) {}
  try {
    mcpBridgeService.stop?.();
  } catch (_) {}
  try {
    ytdlpService.stop?.();
  } catch (_) {}
  try {
    require("./services/lanMeshService.cjs").shutdown?.();
  } catch (_) {}
  try {
    require("./services/remotePlayService.cjs").shutdown?.();
  } catch (_) {}
  try {
    require("./services/telemetryService.cjs").shutdown();
  } catch (_) {}
  try {
    const { DbManager } = require("./storage/dbManager.cjs");
    DbManager.getInstance(app.getPath("userData")).closeAll();
  } catch (_) {}
});

app.on("window-all-closed", async () => {
  if (global.isHeadlessMode && !global.isQuitting) {
    console.log(
      "[Onicord System] Interfaz cerrada en Modo Nodo. Servidores y servicios P2P activos en segundo plano."
    );
    return;
  }

  console.log(
    "[Onicord System] Cerrando ventanas detectado. Purgando buffers de red...",
  );
  try {
    if (
      global.roomManager &&
      typeof global.roomManager.leaveRoom === "function"
    ) {
      await global.roomManager.leaveRoom();
    }
  } catch (err) {
    console.error("Error en la purga final de salida:", err);
  }

  if (process.platform !== "darwin") {
    app.quit();
  }
});

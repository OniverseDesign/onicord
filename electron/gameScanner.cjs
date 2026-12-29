const { exec, execFile } = require("child_process");
const gamesDB = require("./games.json");

const gamesMap = new Map();
let customGamesList = [];

// List of streaming executables for automatic detection
const STREAMING_APPS = new Map([
  ["obs64.exe", "OBS Studio"],
  ["obs32.exe", "OBS Studio"],
  ["obs.exe", "OBS Studio"],
  ["streamlabs obs.exe", "Streamlabs Desktop"],
  ["xsplit.core.exe", "XSplit Broadcaster"],
  ["prismlivestudio.exe", "PRISM Live Studio"],
  ["twitchstudio.exe", "Twitch Studio"],
]);

let lastStreamerDetected = false;
let lastStreamerApp = null;

function rebuildGamesMap() {
  gamesMap.clear();

  // 1. Load official base catalog
  for (const g of gamesDB) {
    if (!g.exe) continue;
    gamesMap.set(g.exe.toLowerCase(), {
      ...g,
      priority: g.priority ?? 50,
      type: g.type || "game",
      multiplayer: g.multiplayer || null,
      isCustom: false,
    });
  }

  // 2. Merge with user's custom whitelist and detected-game overrides
  for (const cg of customGamesList) {
    if (cg.enabled === false) continue;
    if (!cg.exe) {
      if (cg.title && cg.multiplayer) {
        const targetTitle = String(cg.title).trim().toLowerCase();
        for (const [k, existing] of gamesMap.entries()) {
          if (String(existing.title || "").trim().toLowerCase() === targetTitle) {
            gamesMap.set(k, {
              ...existing,
              multiplayer: { ...(existing.multiplayer || {}), ...cg.multiplayer },
            });
          }
        }
      }
      continue;
    }
    const key = cg.exe.toLowerCase();
    const existing = gamesMap.get(key);
    const mergedMultiplayer = cg.multiplayer
      ? { ...(existing?.multiplayer || {}), ...cg.multiplayer }
      : existing?.multiplayer || null;
    gamesMap.set(key, {
      exe: cg.exe,
      title: cg.title || cg.name || existing?.title || cg.exe,
      cover: cg.cover || existing?.cover || null,
      type: cg.type || existing?.type || "game",
      priority: cg.priority ?? existing?.priority ?? 85,
      multiplayer: mergedMultiplayer,
      isCustom: existing ? existing.isCustom : true,
    });
  }
}

// Initialize games map
rebuildGamesMap();

let currentState = { name: null, cover: null, type: "game", startTime: null, exe: null, multiplayer: null };
let lockedGame = null;
let rpcActivity = null; // Highest priority if a game communicates via IPC/RPC
let scannerStarted = false;
let scanInProgress = false;
let timer = null;
let currentSessionId = 0;
let onActivityChangeCallback = null;
let globalMainWindow = null;

const SCAN_INTERVAL = 9000;
const LOCK_PRIORITY = 100;
const EXE_REGEX = /^"([^"]+)"/;

function getActiveProcesses() {
  const isWindows = process.platform === "win32";
  const bin = isWindows ? "tasklist" : "ps";
  const args = isWindows ? ["/FO", "CSV", "/NH"] : ["-e", "-o", "comm="];

  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { maxBuffer: 1024 * 1024 * 5, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve(new Set());
        const set = new Set();
        if (isWindows) {
          for (const line of stdout.split(/\r?\n/)) {
            const match = line.match(EXE_REGEX);
            if (match && match[1]) set.add(match[1].toLowerCase());
          }
        } else {
          for (const line of stdout.split(/\r?\n|\n/)) {
            const cleanLine = line.trim();
            if (cleanLine) set.add(cleanLine.toLowerCase());
          }
        }
        resolve(set);
      },
    );
  });
}

function detectBestGame(runningSet) {
  let bestGame = null;
  for (const exe of runningSet) {
    const game = gamesMap.get(exe);
    if (game && (!bestGame || game.priority > bestGame.priority)) {
      bestGame = game;
    }
  }
  return bestGame;
}

function getTargetWindow(mainWindow) {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  if (globalMainWindow && !globalMainWindow.isDestroyed()) return globalMainWindow;
  if (global.mainWindow && !global.mainWindow.isDestroyed()) return global.mainWindow;
  return null;
}

function setMainWindow(mainWindow) {
  globalMainWindow = mainWindow || null;
}

function broadcast(mainWindow) {
  const targetWin = getTargetWindow(mainWindow);
  if (targetWin && !targetWin.isDestroyed()) {
    targetWin.webContents.send("game-activity-changed", currentState);
  }
}

function getSpotifySong() {
  return new Promise((resolve) => {
    const isWindows = process.platform === "win32";
    if (isWindows) {
      execFile(
        "tasklist",
        ["/FI", "IMAGENAME eq Spotify.exe", "/V", "/FO", "CSV", "/NH"],
        { timeout: 2000, windowsHide: true },
        (err, stdout) => {
          if (err || !stdout) return resolve(null);
          const ignoredTitles = new Set([
            "",
            "n/a",
            "n/d",
            "olemainthreadwndname",
            "default ime",
            "msctfime ui",
            "gdi+ window (spotify.exe)",
          ]);
          for (const line of stdout.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('"')) continue;
            const lastColMatch = trimmed.match(/,"([^"]*)"\s*$/);
            if (!lastColMatch) continue;
            const winTitle = lastColMatch[1].trim();
            if (winTitle && !ignoredTitles.has(winTitle.toLowerCase())) {
              return resolve(winTitle);
            }
          }
          resolve("Spotify");
        }
      );
    } else {
      exec(
        `dbus-send --print-reply --dest=org.mpris.MediaPlayer2.spotify /org/mpris/MediaPlayer2 org.freedesktop.DBus.Properties.Get string:org.mpris.MediaPlayer2.Player string:Metadata 2>/dev/null`,
        { timeout: 2000 },
        (err, stdout) => {
          if (err || !stdout) return resolve(null);
          const titleMatch = stdout.match(/string\s+"xesam:title"\s*\n\s*variant\s+string\s+"([^"]+)"/s);
          const artistMatch = stdout.match(/string\s+"xesam:artist"\s*\n\s*variant\s+array\s+\[\s*string\s+"([^"]+)"/s);

          const title = titleMatch ? titleMatch[1] : null;
          const artist = artistMatch ? artistMatch[1] : null;

          if (title && artist) {
            resolve(`${artist} - ${title}`);
          } else if (title) {
            resolve(title);
          } else {
            resolve(null);
          }
        }
      );
    }
  });
}

function updateState(bestGame, customTitle) {
  const targetName = customTitle || bestGame?.title || null;
  currentState = bestGame
    ? {
        name: targetName,
        exe: bestGame.exe || null,
        cover: bestGame.cover,
        type: bestGame.type || "game",
        multiplayer: bestGame.multiplayer || null,
        startTime:
          currentState.name === targetName
            ? currentState.startTime
            : Date.now(),
        source: bestGame.isCustom ? "custom" : "builtin",
      }
    : { name: null, exe: null, cover: null, type: "game", multiplayer: null, startTime: null };

  console.log(`[Rich Presence] Actividad (${currentState.type}): ${currentState.name || "Nada"}`);
}

function checkStreamerProcesses(runningProcesses, mainWindow) {
  let streamerFound = false;
  let streamerAppName = null;
  for (const [exeName, prettyName] of STREAMING_APPS) {
    if (runningProcesses.has(exeName)) {
      streamerFound = true;
      streamerAppName = prettyName;
      break;
    }
  }

  if (streamerFound !== lastStreamerDetected || streamerAppName !== lastStreamerApp) {
    lastStreamerDetected = streamerFound;
    lastStreamerApp = streamerAppName;
    console.log(`[Streamer Mode] Estado detectado: ${streamerFound ? `ACTIVO (${streamerAppName})` : "INACTIVO"}`);
    const targetWin = getTargetWindow(mainWindow);
    if (targetWin && !targetWin.isDestroyed()) {
      targetWin.webContents.send("streamer-mode-detected", {
        active: streamerFound,
        app: streamerAppName,
      });
    }
  }
}

function getStreamerStatus() {
  return {
    active: lastStreamerDetected,
    app: lastStreamerApp,
  };
}

async function runScan(mainWindow, sessionId) {
  if (scanInProgress || sessionId !== currentSessionId) return;

  scanInProgress = true;

  try {
    const runningProcesses = await getActiveProcesses();

    // Continuous detection of capture/streaming software
    checkStreamerProcesses(runningProcesses, mainWindow);

    if (sessionId !== currentSessionId) return;

    // Active RPC activity takes precedence over game process detection
    if (rpcActivity) {
      broadcast(mainWindow);
      return;
    }

    if (lockedGame && runningProcesses.has(lockedGame.exe.toLowerCase())) {
      if (lockedGame.type === "music") {
        const song = await getSpotifySong();
        const songTitle = song || lockedGame.title;
        if (songTitle !== currentState.name) {
          updateState(lockedGame, songTitle);
          if (onActivityChangeCallback) onActivityChangeCallback(currentState);
        }
      }
      broadcast(mainWindow);
      return;
    }

    lockedGame = null;
    const bestGame = detectBestGame(runningProcesses);

    let gameTitle = bestGame ? bestGame.title : null;
    if (bestGame && bestGame.type === "music") {
      try {
        const song = await getSpotifySong();
        if (song) {
          gameTitle = song;
        }
      } catch (err) {
        console.error("Error reading Spotify title:", err);
      }
    }

    const hasChanged = bestGame
      ? gameTitle !== currentState.name ||
        bestGame.cover !== currentState.cover
      : currentState.name !== null;

    if (hasChanged) {
      updateState(bestGame, gameTitle);
      lockedGame = bestGame?.priority >= LOCK_PRIORITY ? bestGame : null;
      if (onActivityChangeCallback) onActivityChangeCallback(currentState);
    }

    broadcast(mainWindow);
  } catch (e) {
    console.error("[Scanner Loop Error]", e);
  } finally {
    scanInProgress = false;
  }
}

let isBackgroundMode = false;

function setBackgroundMode(bg) {
  isBackgroundMode = Boolean(bg);
}

function setCustomGames(list) {
  customGamesList = Array.isArray(list) ? list : [];
  rebuildGamesMap();
  // If scanner is running and there's no active RPC, trigger an immediate scan
  if (scannerStarted && !rpcActivity) {
    runScan(getTargetWindow(), currentSessionId);
  }
}

function setRpcActivity(activity) {
  if (activity && activity.name) {
    rpcActivity = activity;
    currentState = {
      name: activity.name,
      details: activity.details || null,
      state: activity.state || null,
      cover: activity.cover || null,
      smallCover: activity.smallCover || null,
      type: activity.type || "game",
      isCatalog: Boolean(activity.isCatalog),
      multiplayer: activity.multiplayer || null,
      startTime: activity.startTime || Date.now(),
      party: activity.party || null,
      source: activity.source || "rpc",
    };
  } else {
    rpcActivity = null;
    currentState = { name: null, exe: null, cover: null, type: "game", multiplayer: null, startTime: null };
  }

  if (onActivityChangeCallback) onActivityChangeCallback(currentState);
  broadcast(globalMainWindow);
}

function clearRpcActivity() {
  rpcActivity = null;
  currentState = { name: null, exe: null, cover: null, type: "game", multiplayer: null, startTime: null };
  if (onActivityChangeCallback) onActivityChangeCallback(currentState);
  broadcast(globalMainWindow);

  // Cleanly resume process scanner loop
  if (scannerStarted) {
    runScan(getTargetWindow(), currentSessionId);
  }
}

function startGameScanner(mainWindow, onStateChange) {
  globalMainWindow = mainWindow;
  if (scannerStarted) return;

  onActivityChangeCallback = onStateChange;

  scannerStarted = true;
  currentSessionId++;
  const sessionId = currentSessionId;

  console.log("[Rich Presence] Motor de Escaneo Iniciado.");

  async function loop() {
    if (!scannerStarted) return;
    await runScan(getTargetWindow(globalMainWindow), sessionId);

    if (scannerStarted && sessionId === currentSessionId) {
      const interval = isBackgroundMode ? 30000 : SCAN_INTERVAL;
      timer = setTimeout(loop, interval);
    }
  }
  loop();
}

function stopGameScanner() {
  scannerStarted = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  scanInProgress = false;
  currentSessionId++;
  console.log("[Rich Presence] Motor detenido.");
}

function getCurrentState() {
  return currentState;
}

module.exports = {
  startGameScanner,
  stopGameScanner,
  getCurrentState,
  getStreamerStatus,
  setBackgroundMode,
  setCustomGames,
  setMainWindow,
  setRpcActivity,
  clearRpcActivity,
  getActiveProcesses,
};

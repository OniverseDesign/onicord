const { ipcMain, BrowserWindow, dialog, session, webFrameMain } = require("electron");
const pluginService = require("../../services/pluginService.cjs");
const pluginSandboxService = require("../../services/pluginSandboxService.cjs");
const profileService = require("../../services/profileService.cjs");
const { tMain } = require("../../services/i18nMain.cjs");
const { handleCaptureStageShareUrl } = require("../../services/stageCaptureService.cjs");

function broadcastToAll(channel, data) {
  const windows = BrowserWindow.getAllWindows();
  if (windows.length > 0) {
    windows.forEach((win) => {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, data);
      }
    });
  } else if (global.mainWindow && !global.mainWindow.isDestroyed()) {
    global.mainWindow.webContents.send(channel, data);
  }
}

function defaultP2PBroadcaster({ pluginId, widgetId, data, targetRoomCode }) {
  const p2p = global.roomManager?.p2pService || global.roomManager?.chatService?.p2p;
  if (p2p) {
    const payload = { pluginId, widgetId: widgetId || null, data };
    p2p._broadcast("onicord:widget-p2p", payload, targetRoomCode);
  }
}

function collectFrames(frame) {
  let list = [frame];
  if (frame && frame.frames && frame.frames.length > 0) {
    for (const child of frame.frames) {
      list = list.concat(collectFrames(child));
    }
  }
  return list;
}

async function ensureActivePluginsRunning() {
  try {
    const plugins = await pluginService.listPlugins();
    for (const p of plugins) {
      if (p.enabled !== false && !pluginSandboxService.activeSandboxes.has(p.id)) {
        pluginSandboxService.runPlugin(p, broadcastToAll, defaultP2PBroadcaster);
      }
    }
  } catch (_) {}
}

function registerPluginHandlers() {
  ipcMain.handle("plugins:list", async () => pluginService.listPlugins());

  ipcMain.handle("plugins:install-dialog", async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(window, {
      title: "Seleccionar paquete de Onicord (.onipkg)",
      filters: [{ name: "Paquete Onicord (*.onipkg)", extensions: ["onipkg"] }],
      properties: ["openFile"],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true };

    const res = await pluginService.installPluginArchive(result.filePaths[0]);
    if (res.success) {
      pluginSandboxService.runPlugin(res.manifest, broadcastToAll, defaultP2PBroadcaster);
    }
    return res;
  });

  ipcMain.handle("plugins:download-install", async (_event, pluginId) => {
    const res = await pluginService.downloadAndInstallPlugin(pluginId);
    if (res.success && res.manifest) {
      pluginSandboxService.runPlugin(res.manifest, broadcastToAll, defaultP2PBroadcaster);
    }
    return res;
  });

  ipcMain.handle("plugins:pack-dialog", async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(window, {
      title: "Seleccionar carpeta del complemento (con manifest.json)",
      properties: ["openDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true };
    return pluginService.packPluginFolder(result.filePaths[0]);
  });

  ipcMain.handle("plugins:uninstall", async (_event, pluginId) => {
    pluginSandboxService.unloadPlugin(pluginId, broadcastToAll);
    return pluginService.uninstallPlugin(pluginId);
  });

  ipcMain.handle("plugins:toggle", async (_event, pluginId, enabled) => {
    const res = await pluginService.togglePlugin(pluginId, enabled);
    if (enabled) {
      const plugins = await pluginService.listPlugins();
      const p = plugins.find((item) => item.id === pluginId);
      if (p) {
        pluginSandboxService.runPlugin(p, broadcastToAll, defaultP2PBroadcaster);
      }
    } else {
      pluginSandboxService.unloadPlugin(pluginId, broadcastToAll);
    }
    return res;
  });

  ipcMain.handle("plugins:reload", async (_event, pluginId) => {
    const plugins = await pluginService.listPlugins();
    const p = plugins.find((item) => item.id === pluginId);
    if (p) {
      pluginSandboxService.unloadPlugin(pluginId, broadcastToAll);
      pluginSandboxService.runPlugin(p, broadcastToAll, defaultP2PBroadcaster);
      return { success: true };
    }
    return { success: false, error: "Plugin not found" };
  });

  ipcMain.handle("plugins:checkUpdates", async () => pluginService.checkPluginUpdates());
  ipcMain.handle("plugins:updatePlugin", async (_event, pluginId) => pluginService.updatePlugin(pluginId));
  ipcMain.handle("plugins:updateAll", async () => pluginService.updateAllPlugins());

  ipcMain.handle("plugins:get-widgets", async () => pluginSandboxService.getAllPluginIslandWidgets());
  ipcMain.handle("plugins:get-commands", async () => pluginSandboxService.getAllPluginCommands());
  ipcMain.handle("plugins:get-dashboard-widgets", async () => pluginSandboxService.getRegisteredDashboardWidgets());

  ipcMain.handle("plugins:get-voice-control-buttons", async () => {
    await ensureActivePluginsRunning();
    return pluginSandboxService.getAllVoiceControlButtons();
  });

  ipcMain.handle("plugins:get-rail-actions", async () => {
    await ensureActivePluginsRunning();
    return pluginSandboxService.getAllRailActions();
  });

  ipcMain.handle("plugins:get-server-settings-tabs", async () => {
    await ensureActivePluginsRunning();
    return pluginSandboxService.getAllServerSettingsTabs();
  });

  ipcMain.handle("plugins:get-custom-views", async () => {
    await ensureActivePluginsRunning();
    return pluginSandboxService.getAllCustomViews();
  });

  ipcMain.handle("plugins:trigger-voice-control-button", async (_event, pluginId, buttonId, data) => {
    return pluginSandboxService.triggerVoiceControlButton(pluginId, buttonId, data, broadcastToAll);
  });

  ipcMain.handle("plugins:open-stage-view", async (event, rawStageDef) => {
    let stageDef = rawStageDef || {};

    if (stageDef?.subframeEvalOnly && Array.isArray(stageDef?.frameScripts)) {
      let targetHost = "";
      if (stageDef.url) {
        try {
          targetHost = new URL(stageDef.url).host.toLowerCase();
        } catch (_) {
          targetHost = String(stageDef.url).replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
        }
      }
      try {
        if (event?.sender?.mainFrame) {
          const subFrames = collectFrames(event.sender.mainFrame).filter((f) => {
            if (!f || f === event.sender.mainFrame || !f.url) return false;
            const fUrl = f.url.toLowerCase();
            return targetHost ? fUrl.includes(targetHost) : (fUrl.startsWith("http://") || fUrl.startsWith("https://"));
          });
          for (const frame of subFrames) {
            for (const s of stageDef.frameScripts) {
              if (typeof s === "string" && s.trim()) {
                frame.executeJavaScript(s).catch(() => {});
              }
            }
          }
        }
      } catch (_) {}
      return true;
    }

    if (stageDef?.pluginId) {
      stageDef = await pluginSandboxService.resolveStage(stageDef.pluginId, stageDef);
    }
    global.activeStageDef = stageDef;
    const fallbackNick = profileService.activeProfile?.nickname || profileService.activeProfile?.username || "Oniverse";
    let candidateNick = stageDef?.userNick || stageDef?.authorName;
    if (!candidateNick || candidateNick === "Jugador" || candidateNick === "PLAYER") {
      candidateNick = fallbackNick;
    }
    const safeNick = typeof candidateNick === "string" && candidateNick.trim() ? candidateNick.trim().slice(0, 20) : fallbackNick;
    const scripts = [];

    scripts.push(`
      try {
        window.onicord = window.onicord || {};
        if (!window.onicord.confirm) {
          window.onicord.confirm = function(opts) {
            return new Promise(function(resolve) {
              var reqId = "req_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
              function onMsg(ev) {
                if (ev.data && ev.data.type === "ONICORD_CONFIRM_RESPONSE" && ev.data.requestId === reqId) {
                  window.removeEventListener("message", onMsg);
                  resolve(Boolean(ev.data.confirmed));
                }
              }
              window.addEventListener("message", onMsg);
              window.parent.postMessage(Object.assign({
                type: "ONICORD_REQUEST_CONFIRM",
                requestId: reqId
              }, opts || {}), "*");
            });
          };
        }

        if (!window._onicordGamepadBridgeInstalled) {
          window._onicordGamepadBridgeInstalled = true;
          window._onicordSyncedGamepads = [];

          window.addEventListener("message", function(ev) {
            if (ev.data && ev.data.type === "ONICORD_GAMEPAD_STATE" && Array.isArray(ev.data.pads)) {
              window._onicordSyncedGamepads = ev.data.pads;
              if (!window._onicordGamepadEventDispatched && ev.data.pads.some(function(p) { return p && p.connected; })) {
                window._onicordGamepadEventDispatched = true;
                try {
                  var p0 = ev.data.pads.find(function(p) { return p && p.connected; });
                  window.dispatchEvent(new CustomEvent("gamepadconnected", { detail: { gamepad: p0 } }));
                } catch (_) {}
              }
            }
          });

          var origGetGamepads = navigator.getGamepads ? navigator.getGamepads.bind(navigator) : function() { return []; };
          navigator.getGamepads = function() {
            var native = origGetGamepads();
            if (native && Array.from(native).some(function(p) { return p && p.connected; })) {
              return native;
            }
            if (window._onicordSyncedGamepads && window._onicordSyncedGamepads.length > 0) {
              return window._onicordSyncedGamepads;
            }
            return native || [];
          };
        }
      } catch (_) {}
    `);

    scripts.push(`window._onicordUserNick = ${JSON.stringify(safeNick)};`);

    if (Array.isArray(stageDef?.frameScripts)) {
      for (const s of stageDef.frameScripts) {
        if (typeof s === "string" && s.trim()) scripts.push(s);
      }
    }

    global.activeStageDef = stageDef;
    global.activeStageUrl = stageDef?.url || null;
    let stageHost = "";
    if (stageDef?.url) {
      try {
        stageHost = new URL(stageDef.url).host.toLowerCase();
      } catch (_) {
        stageHost = String(stageDef.url).replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
      }
    }
    global.activeStageHost = stageHost || null;
    global.currentStageScripts = scripts;

    const isStageFrame = (frame) => {
      if (!frame || !frame.url) return false;
      const fUrl = frame.url.toLowerCase();
      if (fUrl.startsWith("onicord-media://") || fUrl.startsWith("about:srcdoc")) return false;
      if (stageHost && fUrl.includes(stageHost)) return true;
      if (stageDef?.url) {
        try {
          const parsed = new URL(stageDef.url);
          if (parsed.host && fUrl.includes(parsed.host.toLowerCase())) return true;
        } catch (_) {}
      }
      return fUrl.startsWith("http://") || fUrl.startsWith("https://");
    };

    try {
      if (event?.sender?.mainFrame) {
        const subFrames = collectFrames(event.sender.mainFrame).filter(
          (f) => f !== event.sender.mainFrame && isStageFrame(f)
        );
        for (const frame of subFrames) {
          for (const s of scripts) {
            if (typeof s === "string" && s.trim()) {
              frame.executeJavaScript(s).catch(() => {});
            }
          }
        }
      }
    } catch (_) {}

    let act = stageDef?.activity;
    const isStageTarget = Boolean(stageDef?.url && !stageDef?.entryPoint && !stageDef?.htmlContent && !stageDef?.isCatalog);
    const isMediaTarget = Boolean(
      stageDef?.mediaType === "video" ||
      stageDef?.type === "movie" ||
      act?.type === "movie" ||
      stageDef?.pluginId === "onicord-cinema" ||
      stageDef?.icon === "movie" ||
      stageDef?.title === "Cinema" ||
      act?.name === "Cinema" ||
      stageDef?.streamUrl
    );

    if (isStageTarget && (!act || act.isCatalog || act.type === "launcher")) {
      act = {
        name: stageDef.title || stageDef.name || (isMediaTarget ? tMain("plugin.movie") : tMain("plugin.activity")),
        details: stageDef.details || (isMediaTarget ? "Cinema" : stageDef.pluginId ? tMain("plugin.complement") : tMain("plugin.activity")),
        state: stageDef.state || (isMediaTarget ? tMain("plugin.watchingNow") : tMain("plugin.inProgress")),
        cover: stageDef.cover || stageDef.poster || null,
        smallCover: stageDef.smallCover || null,
        smallText: stageDef.smallText || stageDef.details || (isMediaTarget ? "Cinema" : tMain("plugin.activity")),
        party: stageDef.party || null,
        startTime: stageDef.startTime || Date.now(),
        type: isMediaTarget ? "movie" : (stageDef.type || "game"),
        isCatalog: false,
      };
    }

    if (act && act.name) {
      try {
        const { setRpcActivity } = require("../../gameScanner.cjs");
        const plugin = stageDef.pluginId && pluginService.getPlugin ? pluginService.getPlugin(stageDef.pluginId) : null;
        const iconPath = plugin?.manifest?.icon || "assets/icon.png";
        const resolvedIcon = stageDef.pluginId && pluginService.resolvePluginIcon
          ? (pluginService.resolvePluginIcon(iconPath, stageDef.pluginId) || pluginService.resolvePluginIcon("assets/icon.png", stageDef.pluginId) || pluginService.resolvePluginIcon("assets/icon.svg", stageDef.pluginId))
          : null;
        const safeName = typeof act.name === "string" ? act.name.trim().slice(0, 100) : "Complemento";
        const safeDetails = typeof act.details === "string" ? act.details.trim().slice(0, 150) : (stageDef.title || "Complemento");
        const safeState = typeof act.state === "string" ? act.state.trim().slice(0, 100) : null;
        let safeCover = null;
        if (typeof act.cover === "string") {
          const trimmed = act.cover.trim();
          if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("data:image/") || trimmed.startsWith("onicord-media://")) {
            safeCover = trimmed;
          } else if (stageDef.pluginId && pluginService.resolvePluginIcon) {
            safeCover = pluginService.resolvePluginIcon(trimmed, stageDef.pluginId);
          }
        }
        const effectiveType = (isMediaTarget || act.type === "movie" || stageDef.type === "movie")
          ? "movie"
          : (act.type && act.type !== "activity" && act.type !== "launcher" ? act.type : (act.isCatalog ? "launcher" : "game"));

        setRpcActivity({
          name: safeName,
          details: safeDetails,
          state: safeState,
          cover: safeCover || resolvedIcon || null,
          smallCover: safeCover ? (act.smallCover || resolvedIcon) : null,
          smallText: act.smallText || safeDetails,
          party: act.party || null,
          startTime: act.startTime || Date.now(),
          type: effectiveType,
          isCatalog: Boolean(act.isCatalog),
          source: `addon:${stageDef.pluginId || "plugin"}`,
        });
      } catch (err) {
        console.warn("[STAGE] Error seteando actividad RPC:", err.message);
      }
    }

    const wins = BrowserWindow.getAllWindows();
    for (const win of wins) {
      if (win && !win.isDestroyed() && event?.sender && win.webContents.id !== event.sender.id) {
        win.webContents.send("plugins:open-stage-view", stageDef);
      }
    }
    return true;
  });

  ipcMain.handle("plugins:set-stage-activity", async (_event, activityData) => {
    try {
      const { setRpcActivity, clearRpcActivity } = require("../../gameScanner.cjs");
      if (!activityData || typeof activityData !== "object" || !activityData.name) {
        clearRpcActivity();
        return { success: true };
      }
      const safeName = typeof activityData.name === "string" ? activityData.name.trim().slice(0, 100) : null;
      if (!safeName) {
        clearRpcActivity();
        return { success: true };
      }

      const plugin = activityData.pluginId && pluginService.getPlugin ? pluginService.getPlugin(activityData.pluginId) : null;
      const iconPath = plugin?.manifest?.icon || "assets/icon.png";
      const resolvedIcon = activityData.pluginId && pluginService.resolvePluginIcon
        ? (pluginService.resolvePluginIcon(iconPath, activityData.pluginId) || pluginService.resolvePluginIcon("assets/icon.png", activityData.pluginId) || pluginService.resolvePluginIcon("assets/icon.svg", activityData.pluginId))
        : null;

      let coverUrl = null;
      if (typeof activityData.cover === "string") {
        const trimmed = activityData.cover.trim();
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("data:image/") || trimmed.startsWith("onicord-media://")) {
          coverUrl = trimmed;
        } else if (activityData.pluginId && pluginService.resolvePluginIcon) {
          coverUrl = pluginService.resolvePluginIcon(trimmed, activityData.pluginId);
        }
      }

      const fallbackName = plugin?.manifest?.name || (typeof activityData.pluginName === "string" ? activityData.pluginName.slice(0, 50) : "Complemento");
      const safeDetails = typeof activityData.details === "string" ? activityData.details.trim().slice(0, 150) : fallbackName;
      const safeState = typeof activityData.state === "string" ? activityData.state.trim().slice(0, 100) : null;

      const isMedia = Boolean(
        activityData.type === "movie" ||
        activityData.mediaType === "video" ||
        activityData.pluginId === "onicord-cinema" ||
        activityData.name === "Cinema" ||
        activityData.icon === "movie" ||
        (typeof activityData.details === "string" && activityData.details.toLowerCase().includes("cinema"))
      );
      const effectiveType = isMedia
        ? "movie"
        : (activityData.type && activityData.type !== "activity" && activityData.type !== "launcher" ? activityData.type : (activityData.isCatalog ? "launcher" : "game"));

      setRpcActivity({
        name: safeName,
        details: safeDetails,
        state: safeState,
        cover: coverUrl || resolvedIcon || null,
        smallCover: coverUrl ? (activityData.smallCover || resolvedIcon) : null,
        smallText: activityData.smallText || safeDetails,
        party: activityData.party || null,
        startTime: activityData.startTime || Date.now(),
        type: effectiveType,
        isCatalog: Boolean(activityData.isCatalog),
        source: `addon:${activityData.pluginId || "plugin"}`,
      });
      return { success: true };
    } catch (err) {
      console.warn("[STAGE] Error seteando actividad RPC:", err.message);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle("plugins:close-stage-view", async (event, stageDef) => {
    global.activeStageDef = null;
    global.activeStageUrl = null;
    global.activeStageHost = null;
    global.currentStageScripts = [];

    try {
      const { getCurrentState, clearRpcActivity } = require("../../gameScanner.cjs");
      const current = getCurrentState();
      if (!current?.source || current.source.startsWith("addon:") || current.source === "rpc") {
        clearRpcActivity();
      }
    } catch (_) {}

    const wins = BrowserWindow.getAllWindows();
    for (const win of wins) {
      if (win && !win.isDestroyed() && event?.sender && win.webContents.id !== event.sender.id) {
        win.webContents.send("plugins:close-stage-view", stageDef);
      }
    }
    return true;
  });

  ipcMain.handle("plugins:clear-stage-storage", async (_event, customOrigins) => {
    try {
      let targetOrigins = [];
      if (Array.isArray(customOrigins) && customOrigins.length > 0) {
        targetOrigins = customOrigins;
      } else if (global.activeStageDef?.url) {
        try {
          targetOrigins = [new URL(global.activeStageDef.url).origin];
        } catch (_) {}
      }

      const isInternalOrigin = (orig) => {
        if (!orig || typeof orig !== "string") return true;
        const low = orig.toLowerCase();
        return (
          low.includes("localhost") ||
          low.includes("127.0.0.1") ||
          low.startsWith("file:") ||
          low.startsWith("onicord-media:") ||
          low.startsWith("about:")
        );
      };

      const safeOrigins = targetOrigins.filter((o) => !isInternalOrigin(o));
      for (const origin of safeOrigins) {
        try {
          await session.defaultSession.clearStorageData({
            origin,
            storages: [
              "appcache",
              "cookies",
              "filesystem",
              "indexdb",
              "localstorage",
              "shadercache",
              "websql",
              "serviceworkers",
              "cachestorage",
            ],
          });
        } catch (_) {}
      }

      await session.defaultSession.clearCache();
      return { success: true };
    } catch (err) {
      console.error("[STORAGE] Error clearing stage storage:", err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle("plugins:set-stage-volume", async (_event, { volume, isMuted }) => {
    global.currentStageVolume = { volume, isMuted };
    const wins = BrowserWindow.getAllWindows();
    const volRatio = typeof volume === "number" ? Math.max(0, Math.min(1, volume / 100)) : 1.0;
    const muted = Boolean(isMuted);
    const script = `if (typeof window._onicordSetStageVolume === 'function') { window._onicordSetStageVolume(${volRatio}, ${muted}); }`;

    for (const win of wins) {
      if (!win || win.isDestroyed()) continue;
      try {
        const mainFrame = win.webContents?.mainFrame;
        if (!mainFrame) continue;
        const subframes = webFrameMain.fromId(mainFrame.processId, mainFrame.routingId)?.frames || [];
        for (const frame of subframes) {
          try {
            frame.executeJavaScript(script).catch(() => {});
          } catch (_) {}
        }
      } catch (_) {}
    }
    return true;
  });

  ipcMain.handle("plugins:send-widget-p2p-data", async (_event, { pluginId, widgetId, data, targetRoomCode }) => {
    const p2p = global.roomManager?.p2pService || global.roomManager?.chatService?.p2p;
    if (p2p) {
      const payload = { pluginId, widgetId, data };
      p2p._broadcast("onicord:widget-p2p", payload, targetRoomCode);
    }
    return { success: true };
  });

  ipcMain.handle("plugins:exec-command", async (_event, text, author, roomCode, channelId) => {
    return pluginSandboxService.handleChatMessage(text, author, broadcastToAll, roomCode, channelId);
  });

  ipcMain.handle("stage:capture-share-url", handleCaptureStageShareUrl);

  // Run enabled plugins on boot
  pluginSandboxService.loadAndRunPlugins(broadcastToAll, defaultP2PBroadcaster);
}

module.exports = { registerPluginHandlers };

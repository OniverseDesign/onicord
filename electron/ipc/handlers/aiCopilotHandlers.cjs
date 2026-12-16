const { ipcMain, BrowserWindow } = require("electron");
const aiCopilotService = require("../../services/aiCopilotService.cjs");

function registerAiCopilotHandlers() {
  ipcMain.handle("ai:get-config", async () => {
    return aiCopilotService.getConfig();
  });

  ipcMain.handle("ai:save-config", async (_event, partialConfig) => {
    const saved = aiCopilotService.saveConfig(partialConfig || {});
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send("ai:config-updated", saved);
      }
    }
    return saved;
  });

  ipcMain.handle("ai:test-connection", async (_event, opts) => {
    return await aiCopilotService.testConnection(opts || {});
  });

  ipcMain.handle("ai:list-models", async (_event, opts) => {
    return await aiCopilotService.listModels(opts || {});
  });

  ipcMain.handle("ai:stream-chat", async (event, payload) => {
    return await aiCopilotService.streamChat(payload || {}, (evt) => {
      if (event?.sender && !event.sender.isDestroyed()) {
        event.sender.send("ai:stream-event", evt);
      }
    });
  });

  ipcMain.handle("ai:abort-chat", async (_event, requestId) => {
    return aiCopilotService.abortRequest(requestId);
  });

  ipcMain.handle("ai:prepare-attachment", async (_event, payload) => {
    return aiCopilotService.prepareAttachment(payload || {});
  });
}

module.exports = { registerAiCopilotHandlers };

const { ipcMain, BrowserWindow } = require("electron");
const mobilePairingService = require("../../services/mobilePairingService.cjs");

function broadcastPairingEvent(payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send("mobile:pairing-event", payload);
    }
  }
}

function registerMobilePairingHandlers() {
  ipcMain.handle("mobile:start-pairing", async () => {
    return await mobilePairingService.startPairingSession(broadcastPairingEvent);
  });

  ipcMain.handle("mobile:cancel-pairing", async () => {
    return await mobilePairingService.stopActiveSession("cancelled");
  });

  ipcMain.handle("mobile:get-pairing-status", () => {
    return mobilePairingService.getPairingStatus();
  });
}

module.exports = { registerMobilePairingHandlers };

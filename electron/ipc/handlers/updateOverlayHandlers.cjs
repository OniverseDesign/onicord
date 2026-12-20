const { ipcMain } = require("electron");
const updateService = require("../../services/updateService.cjs");
const overlayService = require("../../services/overlayService.cjs");
const profileService = require("../../services/profileService.cjs");

function registerUpdateOverlayHandlers() {
  // === Auto Updater ===
  ipcMain.handle("update:check", async () => updateService.checkForUpdates());
  ipcMain.handle("update:getState", () => updateService.getUpdateState());
  ipcMain.handle("update:getReleaseNotes", async (_event, targetVersion) => updateService.getReleaseNotes(targetVersion));
  ipcMain.handle("update:download", async () => updateService.startDownload());
  ipcMain.handle("update:install", () => updateService.quitAndInstall());
  ipcMain.handle("update:isPortable", () => updateService.getIsPortable());

  // === Voice Overlay ===
  ipcMain.on("overlay:update-members", (_event, members) => {
    overlayService.onVoiceMembersUpdated(members);
  });

  ipcMain.handle("overlay:get-settings", () => overlayService.getSettings());

  ipcMain.handle("overlay:set-settings", async (_event, settings) => {
    overlayService.applySettings(settings);
    try {
      const current = profileService.activeProfile || {};
      current.overlay = overlayService.getSettings();
      await profileService.saveProfile(current);
    } catch (err) {
      console.error("[Overlay] Error saving overlay settings:", err.message);
    }
    return overlayService.getSettings();
  });

  ipcMain.handle("overlay:trigger-test", (_event, durationMs) => {
    overlayService.triggerTestOverlay(durationMs);
    return true;
  });
}

module.exports = { registerUpdateOverlayHandlers };

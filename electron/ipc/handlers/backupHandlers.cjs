const { ipcMain, BrowserWindow, dialog, app } = require("electron");
const path = require("path");
const backupService = require("../../services/backupService.cjs");

function registerBackupHandlers() {
  ipcMain.handle("backup:estimateSize", (_, cats) => backupService.estimateBackupSize(cats));

  ipcMain.handle("backup:exportDialog", async (event, cats) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const date = new Date();
    const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const defaultFilename = `onicord-backup-${dateStr}.onipkg`;
    let defaultPath = defaultFilename;
    try {
      defaultPath = path.join(app.getPath("documents"), defaultFilename);
    } catch {}

    const result = await dialog.showSaveDialog(window, {
      title: "Exportar Copia de Seguridad Onicord (.onipkg)",
      defaultPath,
      filters: [{ name: "Copia de Seguridad Onicord (*.onipkg)", extensions: ["onipkg"] }],
    });

    if (result.canceled || !result.filePath) return { canceled: true };
    return await backupService.createBackupFile(cats, result.filePath);
  });

  ipcMain.handle("backup:openDialog", async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(window, {
      title: "Seleccionar Copia de Seguridad Onicord (.onipkg)",
      filters: [{ name: "Copia de Seguridad Onicord (*.onipkg)", extensions: ["onipkg"] }],
      properties: ["openFile"],
    });

    if (result.canceled || result.filePaths.length === 0) return { canceled: true };
    const info = await backupService.inspectBackup(result.filePaths[0]);
    return { canceled: false, ...info };
  });

  ipcMain.handle("backup:inspect", async (_, filePath) => backupService.inspectBackup(filePath));
  ipcMain.handle("backup:restore", async (_, filePath, cats) => backupService.restoreBackup(filePath, cats));
  ipcMain.handle("backup:listLocal", async () => backupService.listLocalBackups());
  ipcMain.handle("backup:createLocalVaultBackup", async (_, cats) => backupService.createBackupFile(cats));
  ipcMain.handle("backup:deleteLocal", async (_, filename) => backupService.deleteLocalBackup(filename));
  ipcMain.handle("backup:getSettings", () => backupService.getBackupSettings());
  ipcMain.handle("backup:saveSettings", (_, settings) => backupService.saveBackupSettings(settings));
}

module.exports = { registerBackupHandlers };

const { contextBridge, ipcRenderer, webUtils, clipboard } = require("electron");

function createIpcListener(channel) {
  return (callback) => {
    const handler = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  };
}

const ALLOWED_CHANNELS = [
  "peer:joined", "peer:left", "peer:updated", "peer:activity", "sync:complete",
  "server:updated", "server:member-first-joined", "room:created", "room:joined", "server:banned", "server:kicked",
  "p2p:error", "chat:message", "chat:deleted",
  "chat:typing", "voice:state", "voice:signal", "voice:speaking-updated",
  "voice:sfu-migrated", "diagnostics:peer-logs", "file:progress",
  "sketch:draw", "onicord:deep-link", "onicord:direct-link",
  "invite:details-updated", "plugins:widgets-updated", "plugins:show-toast",
  "plugins:commands-updated", "plugins:chat-message-outbound",
  "plugins:chat-clear-outbound", "onicord:widget-p2p-data",
  "plugins:dashboard-widgets-updated", "update:status",
  "plugins:rail-actions-updated", "plugins:server-settings-tabs-updated", "plugins:custom-views-updated",
  "plugins:discover-servers-updated", "discover:knock-status-changed",
  "plugins:package-dropped", "backup:package-dropped", "backup:local-updated",
  "game-activity-changed", "profile:updated", "onicord:mcp-trigger-action",
  "onicord:global-keybind",
  "voice:join-channel", "voice:leave-channel", "voice:toggle-media",
  "suggestions:updated", "security:peer-key-changed", "diagnostics:consent-request",
  "mobile:pairing-event",
  "lan:status-changed",
  "remote-play:status-changed",
  "bin:download-progress",
  "gaming:p2p-event",
];

contextBridge.exposeInMainWorld("electronAPI", {
  platform: process.platform,
  minimizeWindow: () => ipcRenderer.send("window:minimize"),
  isFullscreen: () => ipcRenderer.invoke("window:isFullscreen"),
  onFullscreenChange: createIpcListener("window:fullscreen-change"),
  maximizeWindow: () => ipcRenderer.send("window:maximize"),
  setFullscreen: (flag) => ipcRenderer.send("window:setFullscreen", flag),
  closeWindow: () => ipcRenderer.send("window:close"),
  focusWindow: () => ipcRenderer.send("window:focus"),
  getLinuxButtonPosition: () => ipcRenderer.invoke("window:getLinuxButtonPosition"),
  setWindowBackgroundMaterial: (material) =>
    ipcRenderer.invoke("window:setBackgroundMaterial", material),
  setNativeTheme: (mode) => ipcRenderer.send("window:setNativeTheme", mode),
  showItemInFolder: (fullPath) =>
    ipcRenderer.send("show-item-in-folder", fullPath),
  updateAppIcon: (dataUrl) => ipcRenderer.send("app:update-icon", dataUrl),
  updateBadgeCount: (payload) => ipcRenderer.send("app:update-badge", payload),

  getProfile: () => ipcRenderer.invoke("profile:get"),
  saveProfile: (profile) => ipcRenderer.invoke("profile:save", profile),
  deleteAccount: () => ipcRenderer.invoke("profile:delete"),
  onProfileUpdated: createIpcListener("profile:updated"),

  sendOSNotification: (title, body) =>
    ipcRenderer.send("show-os-notification", { title, body }),
  testOSNotification: (title, body) =>
    ipcRenderer.invoke("system:test-notification", { title, body }),

  getRealCPU: () => ipcRenderer.invoke("hardware:getRealCPU"),
  getRealRAM: () => ipcRenderer.invoke("hardware:getRealRAM"),
  getRealGPU: () => ipcRenderer.invoke("hardware:getRealGPU"),
  getNetworkSpeed: () => ipcRenderer.invoke("hardware:getNetworkSpeed"),
  getHardwareMetrics: () => ipcRenderer.invoke("hardware:getMetrics"),
  reportNetworkBytes: (bytes) => ipcRenderer.send("hardware:reportNetworkBytes", bytes),
  getDiagnostics: () => ipcRenderer.invoke("system:getDiagnostics"),

  getServerFiles: (roomCode) => ipcRenderer.invoke("storage:getServerFiles", roomCode),
  clearServerCache: (roomCode) => ipcRenderer.invoke("storage:clearServerCache", roomCode),
  getTotalCacheStats: () => ipcRenderer.invoke("storage:getTotalCacheStats"),
  getWebCacheSize: () => ipcRenderer.invoke("storage:getWebCacheSize"),
  clearWebCache: () => ipcRenderer.invoke("storage:clearWebCache"),

  searchCities: (currentName) =>
    ipcRenderer.invoke("weather:searchCities", currentName),
  loadForecast: (lat, lon) =>
    ipcRenderer.invoke("weather:loadForecast", { lat, lon }),
  fetchNewsFeed: (payload) => ipcRenderer.invoke("news:fetchFeed", payload),
  enrichNewsArticles: (payload) => ipcRenderer.invoke("news:enrichArticles", payload),

  onGameActivityChanged: createIpcListener("game-activity-changed"),
  getCurrentGame: () => ipcRenderer.invoke("game:get-current"),
  loadPlaytime: () => ipcRenderer.invoke("activity:load-playtime"),
  savePlaytime: (data) => ipcRenderer.invoke("activity:save-playtime", data),
  onStreamerModeDetected: createIpcListener("streamer-mode-detected"),
  getStreamerStatus: () => ipcRenderer.invoke("streamer:get-status"),
  openExecutableDialog: () => ipcRenderer.invoke("dialog:openExecutable"),

  // Voice Overlay
  updateOverlayMembers: (members) => ipcRenderer.send("overlay:update-members", members),
  setOverlaySettings: (settings) => ipcRenderer.invoke("overlay:set-settings", settings),
  triggerTestOverlay: (durationMs) => ipcRenderer.invoke("overlay:trigger-test", durationMs),

  listServers: () => ipcRenderer.invoke("servers:list"),
  createServer: (name, profile, icon) =>
    ipcRenderer.invoke("servers:create", name, profile, icon),
  previewDiscordTemplate: (input) =>
    ipcRenderer.invoke("servers:preview-discord-template", input),
  importDiscordTemplate: (importData, profile) =>
    ipcRenderer.invoke("servers:import-discord-template", importData, profile),
  joinServer: (code, name, profile, roomSecret, keyData = null) =>
    ipcRenderer.invoke("servers:join", code, name, profile, roomSecret, keyData),
  generateServerInvite: (roomCode, durationKey = "24h") =>
    ipcRenderer.invoke("servers:generate-invite", roomCode, durationKey),
  revokeServerInvite: (roomCode) =>
    ipcRenderer.invoke("servers:revoke-invite", roomCode),
  rotateServerKey: (roomCode) =>
    ipcRenderer.invoke("servers:rotate-key", roomCode),
  redeemServerInvite: (roomCode, inviteSecret, profile) =>
    ipcRenderer.invoke("servers:redeem-invite", roomCode, inviteSecret, profile),
  enterServer: (serverId, profile) =>
    ipcRenderer.invoke("servers:enter", serverId, profile),
  bootBackgroundServers: (profile, excludeServerId) =>
    ipcRenderer.invoke("servers:boot-background", profile, excludeServerId),
  deleteServer: (serverId) => ipcRenderer.invoke("servers:remove", serverId),
  setServerChannel: (serverId, channelId) =>
    ipcRenderer.invoke("servers:setChannel", serverId, channelId),
  updateServerSettings: (serverId, settings) =>
    ipcRenderer.invoke("servers:updateSettings", serverId, settings),
  getServerAuditLog: (serverIdOrRoomCode) =>
    ipcRenderer.invoke("servers:getAuditLog", serverIdOrRoomCode),
  checkDirectPort: (port) =>
    ipcRenderer.invoke("network:checkDirectPort", port),
  setLastServer: (serverId) =>
    ipcRenderer.invoke("servers:setLastActive", serverId),
  getLastServer: () => ipcRenderer.invoke("servers:getLastActive"),

  // Webhooks P2P
  listWebhooks: (roomCode) => ipcRenderer.invoke("webhook:list", roomCode),
  createWebhook: (roomCode, webhookData) => ipcRenderer.invoke("webhook:create", roomCode, webhookData),
  updateWebhook: (roomCode, webhookId, patch) => ipcRenderer.invoke("webhook:update", roomCode, webhookId, patch),
  deleteWebhook: (roomCode, webhookId) => ipcRenderer.invoke("webhook:delete", roomCode, webhookId),
  regenerateWebhookToken: (roomCode, webhookId) => ipcRenderer.invoke("webhook:regenerateToken", roomCode, webhookId),
  testWebhook: (roomCode, webhookId, payload) => ipcRenderer.invoke("webhook:test", roomCode, webhookId, payload),
  pollWebhookNow: (roomCode, webhookId) => ipcRenderer.invoke("webhook:pollNow", roomCode, webhookId),

  createRoom: (profile) => ipcRenderer.invoke("room:create", profile),
  joinRoom: (code, profile) => ipcRenderer.invoke("room:join", code, profile),
  leaveRoom: () => ipcRenderer.invoke("room:leave"),
  getRoomState: (roomCode = null) => ipcRenderer.invoke("room:state", roomCode),

  getChatHistory: (roomCode, channelId) =>
    ipcRenderer.invoke("chat:history", roomCode, channelId || "general"),
  sendChatMessage: (roomCode, channelId, text, options = null) =>
    ipcRenderer.invoke("chat:send", roomCode, channelId || "general", text, options),
  sendPluginCommand: (roomCode, channelId, text) =>
    ipcRenderer.invoke("chat:send-plugin-command", roomCode, channelId || "general", text),
  deleteChatMessage: (roomCode, channelId, messageId) =>
    ipcRenderer.invoke("chat:delete", roomCode, channelId || "general", messageId),
  searchChatMessages: (roomCode, query, options) =>
    ipcRenderer.invoke("chat:search", roomCode, query, options),
  getQuickSuggestionsSnapshot: (roomCode, channelId) =>
    ipcRenderer.invoke("suggestions:getSnapshot", roomCode, channelId || "general"),
  setQuickSuggestionPref: (payload) =>
    ipcRenderer.invoke("suggestions:setPref", payload),
  clearDismissedQuickSuggestions: () =>
    ipcRenderer.invoke("suggestions:clearDismissed"),
  reindexQuickSuggestions: () =>
    ipcRenderer.invoke("suggestions:reindex"),
  sendTyping: (channelId) => ipcRenderer.invoke("chat:setTyping", channelId),
  consumeHeadlessUnreads: () =>
    ipcRenderer.invoke("chat:consume-headless-unreads"),
  onChatMessage: createIpcListener("chat:message"),
  onChatMessageDeleted: createIpcListener("chat:deleted"),
  onUserTyping: createIpcListener("chat:typing"),

  on: (channel, callback) => {
    if (!ALLOWED_CHANNELS.includes(channel)) {
      console.warn(`[Preload Guard] Intento de suscripción no permitida al canal: ${channel}`);
      return () => {};
    }
    const subscription = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, subscription);
    return () => ipcRenderer.removeListener(channel, subscription);
  },

  onGlobalKeybind: createIpcListener("onicord:global-keybind"),
  updateGlobalKeybinds: (keybindings) =>
    ipcRenderer.invoke("keybinds:update", keybindings),

  saveStickerLocal: (data) => ipcRenderer.invoke("save-sticker-local", data),
  getStickerPath: (id) => ipcRenderer.invoke("get-sticker-path", id),
  requestSticker: (data) => ipcRenderer.invoke("request-sticker", data),
  exportStickerPack: (data) => ipcRenderer.invoke("export-sticker-pack", data),
  importStickerPackRaw: (jsonStr) =>
    ipcRenderer.invoke("import-sticker-pack-raw", jsonStr),
  listLocalStickers: () => ipcRenderer.invoke("list-local-stickers"),
  deleteStickerLocal: (data) =>
    ipcRenderer.invoke("delete-sticker-local", data),

  saveEmojiLocal: (data) => ipcRenderer.invoke("save-emoji-local", data),
  getEmojiPath: (id) => ipcRenderer.invoke("get-emoji-path", id),
  requestEmoji: (data) => ipcRenderer.invoke("request-emoji", data),
  listLocalEmojis: () => ipcRenderer.invoke("list-local-emojis"),
  updateEmojiShortcode: (data) =>
    ipcRenderer.invoke("update-emoji-shortcode", data),
  deleteEmojiLocal: (data) => ipcRenderer.invoke("delete-emoji-local", data),
  exportEmojiPack: (data) => ipcRenderer.invoke("export-emoji-pack", data),
  importEmojiPackRaw: (data) =>
    ipcRenderer.invoke("import-emoji-pack-raw", data),
  extractEmojiZip: (payload) =>
    ipcRenderer.invoke("extract-emoji-zip", payload),
  importMediaPackAuto: (data) =>
    ipcRenderer.invoke("import-media-pack-auto", data),

  extractMusicTrack: (url, options) => ipcRenderer.invoke("music:extract-track", url, options),
  resolveAndPrepareStream: (url) => ipcRenderer.invoke("music:resolve-prepare", url),
  localizeTrack: (track) => ipcRenderer.invoke("music:localize-track", track),
  prefetchTrack: (track) => ipcRenderer.invoke("music:prefetch-track", track),
  loadHistory: (serverId) => ipcRenderer.invoke("history:load", serverId),
  saveHistory: (serverId, data) =>
    ipcRenderer.invoke("history:save", serverId, data),

  abortMusicDownloads: () => ipcRenderer.invoke("music:abort-all-downloads"),
  broadcastMusicState: (channelId, state, roomCode) =>
    ipcRenderer.invoke("music:broadcast-state", channelId, state, roomCode),
  sendMusicCommand: (channelId, command, roomCode) =>
    ipcRenderer.invoke("music:send-command", channelId, command, roomCode),
  onMusicChannelState: createIpcListener("music:channel-state"),
  onMusicChannelCommand: createIpcListener("music:channel-cmd"),
  onMusicHistoryUpdated: createIpcListener("music:history-updated"),

  broadcastWatchPartyState: (channelId, state, roomCode) =>
    ipcRenderer.invoke("watch-party:broadcast-state", channelId, state, roomCode),
  sendWatchPartyCommand: (channelId, command, roomCode) =>
    ipcRenderer.invoke("watch-party:send-command", channelId, command, roomCode),
  onWatchPartyState: createIpcListener("watch-party:state"),
  onWatchPartyCommand: createIpcListener("watch-party:cmd"),

  onMusicQueue: createIpcListener("music:queue-bridge"),
  onMusicQueueBatch: createIpcListener("music:queue-batch"),
  onMusicPlaylistNotice: createIpcListener("music:playlist-notice"),

  onPeerJoined: createIpcListener("peer:joined"),
  onMemberFirstJoined: createIpcListener("server:member-first-joined"),
  onPeerLeft: createIpcListener("peer:left"),
  onSyncComplete: createIpcListener("sync:complete"),
  onServerUpdated: createIpcListener("server:updated"),
  onRoomJoined: createIpcListener("room:joined"),
  onRoomCreated: createIpcListener("room:created"),
  onP2PError: createIpcListener("p2p:error"),

  sendSpeakingState: (isSpeaking, vol) =>
    ipcRenderer.invoke("voice:speaking", isSpeaking, vol),
  joinVoice: (channelId, options) =>
    ipcRenderer.invoke("voice:join", channelId, options),
  leaveVoice: () => ipcRenderer.invoke("voice:leave"),
  setVoiceMuted: (muted) => ipcRenderer.invoke("voice:setMuted", muted),
  setVoiceDeafened: (deafened) =>
    ipcRenderer.invoke("voice:setDeafened", deafened),
  sendVoiceSignal: (toPeerId, channelId, signal) =>
    ipcRenderer.invoke("voice:signal", toPeerId, channelId, signal),
  getVoiceState: () => ipcRenderer.invoke("voice:state"),
  setStreaming: (isStreaming) =>
    ipcRenderer.invoke("voice:setStreaming", isStreaming),
  onVoiceState: createIpcListener("voice:state"),
  onVoiceSignal: createIpcListener("voice:signal"),
  onSpeakingUpdated: createIpcListener("voice:speaking-updated"),
  sendVoiceFollowEvent: (type, payload) =>
    ipcRenderer.invoke("voice:follow-event", { type, payload }),
  setVoiceFollowSession: (session) =>
    ipcRenderer.invoke("voice:set-follow-session", session),
  onVoiceFollowEvent: createIpcListener("voice:follow-event"),
  updateVoiceStreamIds: (audioStreamId, videoStreamId, bandwidth) =>
    ipcRenderer.invoke("voice:update-stream-ids", audioStreamId, videoStreamId, bandwidth),
  moveVoiceMember: (roomCode, targetUserId, targetPeerId, targetChannelId) =>
    ipcRenderer.invoke("voice:moveMember", roomCode, targetUserId, targetPeerId, targetChannelId),
  onVoiceForceMove: createIpcListener("voice:force-move"),
  onVoiceSfuMigrated: createIpcListener("voice:sfu-migrated"),

  // --- OniDiag Diagnostics P2P ---
  respondDiagConsent: (requestId, approved) =>
    ipcRenderer.invoke("diagnostics:respond-consent", { requestId, approved }),
  diagLog: (level, category, message) => ipcRenderer.invoke("diagnostics:log", level, category, message),
  exportAllUserLogs: () => ipcRenderer.invoke("diagnostics:exportAllUserLogs"),
  onDiagConsentRequest: createIpcListener("diagnostics:consent-request"),

  // --- files / attachments ---
  getRecentFiles: () => ipcRenderer.invoke("dashboard:getRecentFiles"),
  readBinaryFile: (filePath) => ipcRenderer.invoke("storage:readBinaryFile", filePath),
  getNativePath: (file) => webUtils.getPathForFile(file),
  processDroppedMeta: (roomCode, filePath, channelId) =>
    ipcRenderer.invoke("files:processDroppedMeta", roomCode, filePath, channelId),
  selectDownloadDirectory: () =>
    ipcRenderer.invoke("files:selectDownloadDirectory"),
  getDefaultDownloadDirectory: () =>
    ipcRenderer.invoke("files:getDefaultDownloadDirectory"),
  downloadFile: (roomCode, fileId, fileName, fileSize, options) =>
    ipcRenderer.invoke("files:download", roomCode, fileId, fileName, fileSize, options),
  cancelDownload: (fileId) => ipcRenderer.invoke("files:cancel", fileId),
  onFileProgress: createIpcListener("file:progress"),
  uploadClipboardImage: (roomCode, arrayBuffer, channelId) =>
    ipcRenderer.invoke("files:uploadClipboardImage", roomCode, arrayBuffer, channelId),
  fetchUploadedLocalPath: (roomCode, fileId) =>
    ipcRenderer.invoke("files:getUploadedLocalPath", roomCode, fileId),
  getScreenSources: () => ipcRenderer.invoke("stream:get-sources"),

  openExternalLink: (url) => ipcRenderer.send("window:open-external", url),
  openOsAudioSettings: (section = "sound") =>
    ipcRenderer.send("system:open-os-audio-settings", section),
  fetchOpenGraph: (url) => ipcRenderer.invoke("opengraph:fetch", url),
  fetchMediaLocalPath: (fileId, roomCode) =>
    ipcRenderer.invoke("files:getLocalPath", fileId, roomCode),
  getAudioCover: (filePath) =>
    ipcRenderer.invoke("storage:getAudioCover", filePath),

  sendSketchDraw: (payload) => ipcRenderer.invoke("sketch:sendDraw", payload),
  onSketchDraw: createIpcListener("sketch:draw"),

  sendWhiteboardEvent: (payload, roomCode) =>
    ipcRenderer.invoke("whiteboard:sendEvent", payload, roomCode),
  loadWhiteboardChannel: (roomCode, channelId) =>
    ipcRenderer.invoke("whiteboard:loadChannel", roomCode, channelId),
  onWhiteboardEvent: createIpcListener("whiteboard:event"),

  onDeepLink: createIpcListener("onicord:deep-link"),
  onDirectLink: createIpcListener("onicord:direct-link"),
  checkPendingDeepLink: () => ipcRenderer.invoke("deeplink:check-pending"),

  resolveInvite: (code, profile, inviteSecret = null) =>
    ipcRenderer.invoke("deeplink:resolve-invite", code, profile, inviteSecret),
  cancelInviteResolve: (code) => ipcRenderer.send("deeplink:cancel-resolve-invite", code),
  onInviteDetailsUpdated: createIpcListener("invite:details-updated"),

  // --- Complementos (Plugins) API ---
  listPlugins: () => ipcRenderer.invoke("plugins:list"),
  checkPluginUpdates: () => ipcRenderer.invoke("plugins:checkUpdates"),
  updatePlugin: (pluginId) => ipcRenderer.invoke("plugins:updatePlugin", pluginId),
  updateAllPlugins: () => ipcRenderer.invoke("plugins:updateAll"),
  installPluginDialog: () => ipcRenderer.invoke("plugins:install-dialog"),
  downloadAndInstallPlugin: (pluginId) => ipcRenderer.invoke("plugins:download-install", pluginId),
  downloadAndInstallStickerPack: (downloadUrl) => ipcRenderer.invoke("stickers:download-install", downloadUrl),
  downloadAndInstallEmojiPack: (downloadUrl) => ipcRenderer.invoke("emojis:download-install", downloadUrl),
  packPluginDialog: () => ipcRenderer.invoke("plugins:pack-dialog"),
  uninstallPlugin: (pluginId) => ipcRenderer.invoke("plugins:uninstall", pluginId),
  togglePlugin: (pluginId, enabled) => ipcRenderer.invoke("plugins:toggle", pluginId, enabled),
  reloadPlugin: (pluginId) => ipcRenderer.invoke("plugins:reload", pluginId),
  getPluginWidgets: () => ipcRenderer.invoke("plugins:get-widgets"),
  onPluginWidgetsUpdated: createIpcListener("plugins:widgets-updated"),
  onPluginShowToast: createIpcListener("plugins:show-toast"),
  getPluginCommands: () => ipcRenderer.invoke("plugins:get-commands"),
  execPluginCommand: (text, author, roomCode, channelId) => ipcRenderer.invoke("plugins:exec-command", text, author, roomCode, channelId),
  onPluginCommandsUpdated: createIpcListener("plugins:commands-updated"),
  onPluginChatMessageOutbound: createIpcListener("plugins:chat-message-outbound"),
  onPluginChatClearOutbound: createIpcListener("plugins:chat-clear-outbound"),
  getDashboardWidgets: () => ipcRenderer.invoke("plugins:get-dashboard-widgets"),
  getVoiceControlButtons: () => ipcRenderer.invoke("plugins:get-voice-control-buttons"),
  triggerVoiceControlButton: (pluginId, buttonId, data) => ipcRenderer.invoke("plugins:trigger-voice-control-button", pluginId, buttonId, data),
  onVoiceControlButtonsUpdated: createIpcListener("plugins:voice-control-buttons-updated"),
  getDiscoveredServers: () => ipcRenderer.invoke("discover:get-servers"),
  sendKnockRequest: (payload) => ipcRenderer.invoke("discover:send-knock", payload),
  approveKnockRequest: (roomCode, applicant) => ipcRenderer.invoke("discover:approve-knock", roomCode, applicant),
  rejectKnockRequest: (roomCode, applicant) => ipcRenderer.invoke("discover:reject-knock", roomCode, applicant),
  unannounceDiscoverServer: (roomCode) => ipcRenderer.invoke("discover:unannounce-server", roomCode),
  openStageView: (stageDef) => ipcRenderer.invoke("plugins:open-stage-view", stageDef),
  closeStageView: (stageDef) => ipcRenderer.invoke("plugins:close-stage-view", stageDef),
  setStageActivity: (activityData) => ipcRenderer.invoke("plugins:set-stage-activity", activityData),
  setStageVolume: (volume, isMuted) => ipcRenderer.invoke("plugins:set-stage-volume", { volume, isMuted }),
  clearStageStorage: (origins) => ipcRenderer.invoke("plugins:clear-stage-storage", origins),
  getTorrentStreamUrl: (params) => ipcRenderer.invoke("torrent:get-stream-url", params),
  stopTorrent: (infoHash) => ipcRenderer.invoke("torrent:stop", infoHash),
  onOpenStageView: createIpcListener("plugins:open-stage-view"),
  onCloseStageView: createIpcListener("plugins:close-stage-view"),
  sendWidgetP2PData: (payload) => ipcRenderer.invoke("plugins:send-widget-p2p-data", payload),
  onWidgetP2PData: createIpcListener("onicord:widget-p2p-data"),
  onDashboardWidgetsUpdated: createIpcListener("plugins:dashboard-widgets-updated"),

  // ─── Native Backup (.onipkg) System ─────────────────────────────────────────
  backupEstimateSize: (cats) => ipcRenderer.invoke("backup:estimateSize", cats),
  backupExportDialog: (cats) => ipcRenderer.invoke("backup:exportDialog", cats),
  backupOpenDialog: () => ipcRenderer.invoke("backup:openDialog"),
  backupInspect: (filePath) => ipcRenderer.invoke("backup:inspect", filePath),
  backupRestore: (filePath, cats) => ipcRenderer.invoke("backup:restore", filePath, cats),
  backupListLocal: () => ipcRenderer.invoke("backup:listLocal"),
  backupCreateLocal: (cats) => ipcRenderer.invoke("backup:createLocalVaultBackup", cats),
  backupDeleteLocal: (filename) => ipcRenderer.invoke("backup:deleteLocal", filename),
  backupGetSettings: () => ipcRenderer.invoke("backup:getSettings"),
  backupSaveSettings: (settings) => ipcRenderer.invoke("backup:saveSettings", settings),
  onBackupProgress: createIpcListener("backup:progress"),
  onBackupLocalUpdated: createIpcListener("backup:local-updated"),
  onBackupPackageDropped: createIpcListener("backup:package-dropped"),

  // ─── Updater API ──────────────────────────────────────────────────────────
  checkForUpdates: () => ipcRenderer.invoke("update:check"),
  getUpdateState: () => ipcRenderer.invoke("update:getState"),
  getReleaseNotes: (version) => ipcRenderer.invoke("update:getReleaseNotes", version),
  downloadUpdate: () => ipcRenderer.invoke("update:download"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  isPortableBuild: () => ipcRenderer.invoke("update:isPortable"),
  captureStageShareUrl: (stageConfig) => ipcRenderer.invoke("stage:capture-share-url", stageConfig),
  readClipboard: () => {
    try {
      return clipboard.readText();
    } catch (_) {
      return "";
    }
  },
  writeClipboard: (text) => {
    try {
      clipboard.writeText(String(text || ""));
      return true;
    } catch (_) {
      return false;
    }
  },
  onUpdateStatus: createIpcListener("update:status"),
  setMediaActivity: (state) => ipcRenderer.send("app:set-media-activity", state),

  // --- Security & Identity Verification ---
  getLocalSecurityIdentity: () => ipcRenderer.invoke("security:get-local-identity"),
  getPeerVerification: (params) => ipcRenderer.invoke("security:get-peer-verification", params),
  setPeerVerified: (params) => ipcRenderer.invoke("security:set-peer-verified", params),
  onPeerKeyChanged: createIpcListener("security:peer-key-changed"),

  // --- Private AI Copilot ---
  aiGetConfig: () => ipcRenderer.invoke("ai:get-config"),
  aiSaveConfig: (config) => ipcRenderer.invoke("ai:save-config", config),
  aiTestConnection: (opts) => ipcRenderer.invoke("ai:test-connection", opts),
  aiListModels: (opts) => ipcRenderer.invoke("ai:list-models", opts),
  aiStreamChat: (payload) => ipcRenderer.invoke("ai:stream-chat", payload),
  aiAbortChat: (requestId) => ipcRenderer.invoke("ai:abort-chat", requestId),
  aiPrepareAttachment: (payload) => ipcRenderer.invoke("ai:prepare-attachment", payload),
  onAiStreamEvent: createIpcListener("ai:stream-event"),
  onAiConfigUpdated: createIpcListener("ai:config-updated"),

  // --- Mobile App (Android P2P Pairing) ---
  startMobilePairing: () => ipcRenderer.invoke("mobile:start-pairing"),
  cancelMobilePairing: () => ipcRenderer.invoke("mobile:cancel-pairing"),
  getMobilePairingStatus: () => ipcRenderer.invoke("mobile:get-pairing-status"),
  onMobilePairingEvent: createIpcListener("mobile:pairing-event"),

  // --- Standalone Node Admin (onicord-node) ---
  nodeAdminGetConfig: () => ipcRenderer.invoke("nodeAdmin:get-config"),
  nodeAdminSaveConfig: (payload) => ipcRenderer.invoke("nodeAdmin:save-config", payload),
  nodeAdminGetStatus: () => ipcRenderer.invoke("nodeAdmin:get-status"),
  nodeAdminAddRoom: (payload) => ipcRenderer.invoke("nodeAdmin:add-room", payload),
  nodeAdminRemoveRoom: (roomCode) => ipcRenderer.invoke("nodeAdmin:remove-room", roomCode),
  nodeAdminPruneCas: () => ipcRenderer.invoke("nodeAdmin:prune-cas"),

  // --- Native LAN Virtual (EasyTier) & Remote Play (Stage + Sunshine/Moonlight) ---
  lanStartHost: (payload) => ipcRenderer.invoke("lan:start-host", payload),
  lanJoinSession: (payload) => ipcRenderer.invoke("lan:join-session", payload),
  lanLeaveSession: (reason) => ipcRenderer.invoke("lan:leave-session", reason),
  lanGetStatus: () => ipcRenderer.invoke("lan:get-status"),
  lanGetRequirements: () => ipcRenderer.invoke("lan:get-requirements"),
  lanInstallRequirement: (id) => ipcRenderer.invoke("lan:install-requirement", id),
  lanRequestJoinCredentials: (payload) => ipcRenderer.invoke("lan:request-join-credentials", payload),
  onLanStatusChanged: createIpcListener("lan:status-changed"),

  remotePlayStartHost: (payload) => ipcRenderer.invoke("remote-play:start-host", payload),
  remotePlayJoinSession: (payload) => ipcRenderer.invoke("remote-play:join-session", payload),
  remotePlayLeaveSession: (reason) => ipcRenderer.invoke("remote-play:leave-session", reason),
  remotePlaySetGlobalPermissions: (payload) => ipcRenderer.invoke("remote-play:set-global-permissions", payload),
  remotePlayRevokeAllInput: () => ipcRenderer.invoke("remote-play:revoke-all-input"),
  remotePlayLaunchMoonlight: (payload) => ipcRenderer.invoke("remote-play:launch-moonlight", payload),
  remotePlayGetStatus: () => ipcRenderer.invoke("remote-play:get-status"),
  remotePlayGetDriverStatus: () => ipcRenderer.invoke("remote-play:get-driver-status"),
  remotePlayInstallDriver: () => ipcRenderer.invoke("remote-play:install-driver"),
  remotePlayGetRequirements: (role) => ipcRenderer.invoke("remote-play:get-requirements", role),
  remotePlayInstallRequirement: (payload) => ipcRenderer.invoke("remote-play:install-requirement", payload),
  remotePlaySetQuality: (payload) => ipcRenderer.invoke("remote-play:set-quality", payload),
  onRemotePlayStatusChanged: createIpcListener("remote-play:status-changed"),
  onBinDownloadProgress: createIpcListener("bin:download-progress"),
  onGamingP2PEvent: createIpcListener("gaming:p2p-event"),
});

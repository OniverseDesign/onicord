const { contextBridge, ipcRenderer, webUtils, clipboard } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  platform: process.platform,
  minimizeWindow: () => ipcRenderer.send("window:minimize"),
  isWindowMinimized: () => ipcRenderer.invoke("window:isMinimized"),
  isFullscreen: () => ipcRenderer.invoke("window:isFullscreen"),
  onFullscreenChange: (callback) => {
    const handler = (_event, isFull) => callback(isFull);
    ipcRenderer.on("window:fullscreen-change", handler);
    return () => ipcRenderer.removeListener("window:fullscreen-change", handler);
  },
  maximizeWindow: () => ipcRenderer.send("window:maximize"),
  setFullscreen: (flag) => ipcRenderer.send("window:setFullscreen", flag),
  closeWindow: () => ipcRenderer.send("window:close"),
  focusWindow: () => ipcRenderer.send("window:focus"),
  getLinuxButtonPosition: () => ipcRenderer.invoke("window:getLinuxButtonPosition"),
  setWindowBackgroundMaterial: (material) =>
    ipcRenderer.invoke("window:setBackgroundMaterial", material),
  showItemInFolder: (fullPath) =>
    ipcRenderer.send("show-item-in-folder", fullPath),
  updateAppIcon: (dataUrl) => ipcRenderer.send("app:update-icon", dataUrl),
  updateBadgeCount: (payload) => ipcRenderer.send("app:update-badge", payload),

  getProfile: () => ipcRenderer.invoke("profile:get"),
  saveProfile: (profile) => ipcRenderer.invoke("profile:save", profile),
  saveServerProfile: (serverId, data) =>
    ipcRenderer.invoke("profile:save-server-profile", serverId, data),
  deleteServerProfile: (serverId) =>
    ipcRenderer.invoke("profile:delete-server-profile", serverId),
  deleteAccount: () => ipcRenderer.invoke("profile:delete"),
  onProfileUpdated: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("profile:updated", handler);
    return () => ipcRenderer.removeListener("profile:updated", handler);
  },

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
  deleteServerFile: (roomCode, fileName) => ipcRenderer.invoke("storage:deleteFile", roomCode, fileName),
  clearServerCache: (roomCode) => ipcRenderer.invoke("storage:clearServerCache", roomCode),
  getTotalCacheStats: () => ipcRenderer.invoke("storage:getTotalCacheStats"),
  getWebCacheSize: () => ipcRenderer.invoke("storage:getWebCacheSize"),
  clearWebCache: () => ipcRenderer.invoke("storage:clearWebCache"),

  searchWeatherCity: (name) => ipcRenderer.invoke("weather:search", name),
  searchCities: (currentName) =>
    ipcRenderer.invoke("weather:searchCities", currentName),
  loadForecast: (lat, lon) =>
    ipcRenderer.invoke("weather:loadForecast", { lat, lon }),
  fetchNewsFeed: (payload) => ipcRenderer.invoke("news:fetchFeed", payload),
  enrichNewsArticles: (payload) => ipcRenderer.invoke("news:enrichArticles", payload),

  onGameActivityChanged: (callback) => {
    const handler = (event, gameName) => callback(gameName);
    ipcRenderer.on("game-activity-changed", handler);
    return () => ipcRenderer.removeListener("game-activity-changed", handler);
  },
  getCurrentGame: () => ipcRenderer.invoke("game:get-current"),
  loadPlaytime: () => ipcRenderer.invoke("activity:load-playtime"),
  savePlaytime: (data) => ipcRenderer.invoke("activity:save-playtime", data),
  loadDashboardIslands: () => ipcRenderer.invoke("dashboard:load-islands"),
  saveDashboardIslands: (map) => ipcRenderer.invoke("dashboard:save-islands", map),
  onStreamerModeDetected: (callback) => {
    const handler = (event, data) => callback(data);
    ipcRenderer.on("streamer-mode-detected", handler);
    return () => ipcRenderer.removeListener("streamer-mode-detected", handler);
  },
  getStreamerStatus: () => ipcRenderer.invoke("streamer:get-status"),
  openExecutableDialog: () => ipcRenderer.invoke("dialog:openExecutable"),
  extractFileIcon: (filePath) => ipcRenderer.invoke("system:extractFileIcon", filePath),

  // Voice Overlay
  updateOverlayMembers: (members) => ipcRenderer.send("overlay:update-members", members),
  getOverlaySettings: () => ipcRenderer.invoke("overlay:get-settings"),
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
  getRoomPeers: (roomCode) => ipcRenderer.invoke("servers:get-room-peers", roomCode),
  deleteServer: (serverId) => ipcRenderer.invoke("servers:remove", serverId),
  removeServer: (serverId) => ipcRenderer.invoke("servers:remove", serverId),
  setServerChannel: (serverId, channelId) =>
    ipcRenderer.invoke("servers:setChannel", serverId, channelId),
  updateServerSettings: (serverId, settings) =>
    ipcRenderer.invoke("servers:updateSettings", serverId, settings),
  getServerAuditLog: (serverIdOrRoomCode) =>
    ipcRenderer.invoke("servers:getAuditLog", serverIdOrRoomCode),
  checkDirectPort: (port) =>
    ipcRenderer.invoke("servers:checkDirectPort", port),
  setLastServer: (serverId) =>
    ipcRenderer.invoke("servers:setLastActive", serverId),
  getLastServer: () => ipcRenderer.invoke("servers:getLastActive"),

  // Webhooks P2P
  getWebhookInfo: () => ipcRenderer.invoke("webhook:getInfo"),
  listWebhooks: (roomCode) => ipcRenderer.invoke("webhook:list", roomCode),
  createWebhook: (roomCode, webhookData) => ipcRenderer.invoke("webhook:create", roomCode, webhookData),
  updateWebhook: (roomCode, webhookId, patch) => ipcRenderer.invoke("webhook:update", roomCode, webhookId, patch),
  deleteWebhook: (roomCode, webhookId) => ipcRenderer.invoke("webhook:delete", roomCode, webhookId),
  regenerateWebhookToken: (roomCode, webhookId) => ipcRenderer.invoke("webhook:regenerateToken", roomCode, webhookId),
  testWebhook: (roomCode, webhookId, payload) => ipcRenderer.invoke("webhook:test", roomCode, webhookId, payload),
  pollWebhookNow: (roomCode, webhookId) => ipcRenderer.invoke("webhook:pollNow", roomCode, webhookId),
  getFeedStatus: (webhookId) => ipcRenderer.invoke("webhook:getFeedStatus", webhookId),

  createRoom: (profile) => ipcRenderer.invoke("room:create", profile),
  joinRoom: (code, profile) => ipcRenderer.invoke("room:join", code, profile),
  leaveRoom: () => ipcRenderer.invoke("room:leave"),
  getRoomState: (roomCode = null) => ipcRenderer.invoke("room:state", roomCode),

  getChatHistory: (roomCode, channelId) =>
    ipcRenderer.invoke("chat:history", roomCode, channelId || "general"),
  sendChatMessage: (roomCode, channelId, text) =>
    ipcRenderer.invoke("chat:send", roomCode, channelId || "general", text),
  sendPluginCommand: (roomCode, channelId, text) =>
    ipcRenderer.invoke("chat:send-plugin-command", roomCode, channelId || "general", text),
  deleteChatMessage: (roomCode, channelId, messageId) =>
    ipcRenderer.invoke(
      "chat:delete",
      roomCode,
      channelId || "general",
      messageId,
    ),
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
  onChatMessage: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("chat:message", handler);
    return () => ipcRenderer.removeListener("chat:message", handler);
  },
  onChatMessageDeleted: (callback) => {
    const handler = (_event, id) => callback(id);
    ipcRenderer.on("chat:deleted", handler);
    return () => ipcRenderer.removeListener("chat:deleted", handler);
  },
  onUserTyping: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("chat:typing", handler);
    return () => ipcRenderer.removeListener("chat:typing", handler);
  },
  on: (channel, callback) => {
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
      "plugins:dashboard-widgets-updated", "drive:progress", "update:status",
      "plugins:rail-actions-updated", "plugins:server-settings-tabs-updated", "plugins:custom-views-updated",
      "plugins:discover-servers-updated", "discover:knock-status-changed",
      "plugins:package-dropped", "backup:package-dropped", "backup:local-updated",
      "game-activity-changed", "profile:updated", "onicord:mcp-trigger-action",
      "onicord:global-keybind",
      "voice:join-channel", "voice:leave-channel", "voice:toggle-media",
      "suggestions:updated", "security:peer-key-changed", "diagnostics:consent-request"
    ];
    if (!ALLOWED_CHANNELS.includes(channel)) {
      console.warn(`[Preload Guard] Intento de suscripción no permitida al canal: ${channel}`);
      return () => {};
    }
    const subscription = (event, ...args) => callback(...args);
    ipcRenderer.on(channel, subscription);

    return () => {
      ipcRenderer.removeListener(channel, subscription);
    };
  },

  onGlobalKeybind: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("onicord:global-keybind", handler);
    return () => ipcRenderer.removeListener("onicord:global-keybind", handler);
  },
  updateGlobalKeybinds: (keybindings) =>
    ipcRenderer.invoke("keybinds:update", keybindings),

  saveStickerLocal: (data) => ipcRenderer.invoke("save-sticker-local", data),
  saveStickerLocally: (data) => ipcRenderer.invoke("save-sticker-local", data),
  getStickerPath: (id) => ipcRenderer.invoke("get-sticker-path", id),
  requestSticker: (data) => ipcRenderer.invoke("request-sticker", data),
  exportStickerPack: (data) => ipcRenderer.invoke("export-sticker-pack", data),
  importStickerPackRaw: (jsonStr) =>
    ipcRenderer.invoke("import-sticker-pack-raw", jsonStr),
  listLocalStickers: () => ipcRenderer.invoke("list-local-stickers"),
  deleteStickerLocal: (data) =>
    ipcRenderer.invoke("delete-sticker-local", data),
  deleteLocalSticker: (data) =>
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
  onMusicChannelState: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("music:channel-state", handler);
    return () => ipcRenderer.removeListener("music:channel-state", handler);
  },
  onMusicChannelCommand: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("music:channel-cmd", handler);
    return () => ipcRenderer.removeListener("music:channel-cmd", handler);
  },
  onMusicHistoryUpdated: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("music:history-updated", handler);
    return () => ipcRenderer.removeListener("music:history-updated", handler);
  },

  broadcastWatchPartyState: (channelId, state, roomCode) =>
    ipcRenderer.invoke("watch-party:broadcast-state", channelId, state, roomCode),
  sendWatchPartyCommand: (channelId, command, roomCode) =>
    ipcRenderer.invoke("watch-party:send-command", channelId, command, roomCode),
  onWatchPartyState: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("watch-party:state", handler);
    return () => ipcRenderer.removeListener("watch-party:state", handler);
  },
  onWatchPartyCommand: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("watch-party:cmd", handler);
    return () => ipcRenderer.removeListener("watch-party:cmd", handler);
  },

  onMusicQueue: (callback) => {
    const handler = (_event, track) => callback(track);
    ipcRenderer.on("music:queue-bridge", handler);
    return () => ipcRenderer.removeListener("music:queue-bridge", handler);
  },
  onMusicQueueBatch: (callback) => {
    const handler = (_event, tracks) => callback(tracks);
    ipcRenderer.on("music:queue-batch", handler);
    return () => ipcRenderer.removeListener("music:queue-batch", handler);
  },
  onMusicPlaylistNotice: (callback) => {
    const handler = (_event, info) => callback(info);
    ipcRenderer.on("music:playlist-notice", handler);
    return () => ipcRenderer.removeListener("music:playlist-notice", handler);
  },
  onMusicQueueImmediate: (callback) => {
    const handler = (_event, track) => callback(track);
    ipcRenderer.on("onicord:music-queue-immediate", handler);
    return () =>
      ipcRenderer.removeListener("onicord:music-queue-immediate", handler);
  },

  onAutoAddTrack: (callback) => {
    const handler = (_event, subTrackUrl) => callback(subTrackUrl);
    ipcRenderer.on("music:auto-add-track", handler);
    return () => ipcRenderer.removeListener("music:auto-add-track", handler);
  },

  onMusicQueueNative: (callback) => {
    const handler = (_event, trackData) => callback(trackData);
    ipcRenderer.on("onicord:music-queue-native", handler);
    return () =>
      ipcRenderer.removeListener("onicord:music-queue-native", handler);
  },

  onPeerJoined: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("peer:joined", handler);
    return () => ipcRenderer.removeListener("peer:joined", handler);
  },
  onMemberFirstJoined: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("server:member-first-joined", handler);
    return () => ipcRenderer.removeListener("server:member-first-joined", handler);
  },
  onPeerLeft: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("peer:left", handler);
    return () => ipcRenderer.removeListener("peer:left", handler);
  },
  onPeerActivityUpdated: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("peer:activity", handler);
    return () => ipcRenderer.removeListener("peer:activity", handler);
  },
  onSyncComplete: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("sync:complete", handler);
    return () => ipcRenderer.removeListener("sync:complete", handler);
  },
  onServerUpdated: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("server:updated", handler);
    return () => ipcRenderer.removeListener("server:updated", handler);
  },
  onRoomJoined: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("room:joined", handler);
    return () => ipcRenderer.removeListener("room:joined", handler);
  },
  onRoomCreated: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("room:created", handler);
    return () => ipcRenderer.removeListener("room:created", handler);
  },
  onP2PError: (callback) => {
    const handler = (_event, message) => callback(message);
    ipcRenderer.on("p2p:error", handler);
    return () => ipcRenderer.removeListener("p2p:error", handler);
  },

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
  onVoiceState: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("voice:state", handler);
    return () => ipcRenderer.removeListener("voice:state", handler);
  },
  onVoiceSignal: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("voice:signal", handler);
    return () => ipcRenderer.removeListener("voice:signal", handler);
  },
  onSpeakingUpdated: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("voice:speaking-updated", handler);
    return () => ipcRenderer.removeListener("voice:speaking-updated", handler);
  },
  claimVoiceHost: () => ipcRenderer.invoke("voice:claim-host"),
  updateVoiceStreamIds: (audioStreamId, videoStreamId, bandwidth) =>
    ipcRenderer.invoke("voice:update-stream-ids", audioStreamId, videoStreamId, bandwidth),
  moveVoiceMember: (roomCode, targetUserId, targetPeerId, targetChannelId) =>
    ipcRenderer.invoke("voice:moveMember", roomCode, targetUserId, targetPeerId, targetChannelId),
  onVoiceForceMove: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("voice:force-move", handler);
    return () => ipcRenderer.removeListener("voice:force-move", handler);
  },
  onVoiceSfuMigrated: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("voice:sfu-migrated", handler);
    return () => ipcRenderer.removeListener("voice:sfu-migrated", handler);
  },

  // --- OniDiag Diagnostics P2P ---
  getLocalLogs: () => ipcRenderer.invoke("diagnostics:getLocal"),
  clearLogs: () => ipcRenderer.invoke("diagnostics:clear"),
  requestPeerLogs: (peerId) => ipcRenderer.invoke("diagnostics:request", peerId),
  respondDiagConsent: (requestId, approved) =>
    ipcRenderer.invoke("diagnostics:respond-consent", { requestId, approved }),
  diagLog: (level, category, message) => ipcRenderer.invoke("diagnostics:log", level, category, message),
  exportAllUserLogs: () => ipcRenderer.invoke("diagnostics:exportAllUserLogs"),
  onPeerLogsReceived: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("diagnostics:peer-logs", handler);
    return () => ipcRenderer.removeListener("diagnostics:peer-logs", handler);
  },
  onDiagConsentRequest: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("diagnostics:consent-request", handler);
    return () => ipcRenderer.removeListener("diagnostics:consent-request", handler);
  },

  // --- files / attachments ---
  getRecentFiles: () => ipcRenderer.invoke("dashboard:getRecentFiles"),
  readBinaryFile: (filePath) => ipcRenderer.invoke("storage:readBinaryFile", filePath),
  generateVideoThumbnail: (filePath) => ipcRenderer.invoke("media:generateVideoThumbnail", filePath),
  getNativePath: (file) => webUtils.getPathForFile(file),
  saveDevDefaultLayout: (layoutMap) => ipcRenderer.invoke("dev:save-default-layout", layoutMap),
  processDroppedMeta: (roomCode, filePath, channelId) =>
    ipcRenderer.invoke("files:processDroppedMeta", roomCode, filePath, channelId),
  selectFileMeta: (roomCode, channelId) =>
    ipcRenderer.invoke("files:selectFileMeta", roomCode, channelId),
  selectDownloadDirectory: () =>
    ipcRenderer.invoke("files:selectDownloadDirectory"),
  getDefaultDownloadDirectory: () =>
    ipcRenderer.invoke("files:getDefaultDownloadDirectory"),
  downloadFile: (roomCode, fileId, fileName, fileSize, options) =>
    ipcRenderer.invoke("files:download", roomCode, fileId, fileName, fileSize, options),
  cancelDownload: (fileId) => ipcRenderer.invoke("files:cancel", fileId),
  onFileProgress: (callback) => {
    const subscription = (_event, data) => callback(data);
    ipcRenderer.on("file:progress", subscription);
    return () => ipcRenderer.removeListener("file:progress", subscription);
  },
  uploadClipboardImage: (roomCode, arrayBuffer, channelId) =>
    ipcRenderer.invoke("files:uploadClipboardImage", roomCode, arrayBuffer, channelId),

  fetchUploadedLocalPath: (roomCode, fileId) =>
    ipcRenderer.invoke("files:getUploadedLocalPath", roomCode, fileId),

  getScreenSources: () => ipcRenderer.invoke("stream:get-sources"),

  openExternalLink: (url) => ipcRenderer.send("window:open-external", url),
  openExternal: (url) => ipcRenderer.send("window:open-external", url),
  fetchOpenGraph: (url) => ipcRenderer.invoke("opengraph:fetch", url),
  fetchMediaLocalPath: (fileId, roomCode) =>
    ipcRenderer.invoke("files:getLocalPath", fileId, roomCode),
  getAudioCover: (filePath) =>
    ipcRenderer.invoke("storage:getAudioCover", filePath),

  sendSketchDraw: (payload) => ipcRenderer.invoke("sketch:sendDraw", payload),
  onSketchDraw: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("sketch:draw", handler);
    return () => ipcRenderer.removeListener("sketch:draw", handler);
  },

  sendWhiteboardEvent: (payload, roomCode) =>
    ipcRenderer.invoke("whiteboard:sendEvent", payload, roomCode),
  loadWhiteboardChannel: (roomCode, channelId) =>
    ipcRenderer.invoke("whiteboard:loadChannel", roomCode, channelId),
  onWhiteboardEvent: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("whiteboard:event", handler);
    return () => ipcRenderer.removeListener("whiteboard:event", handler);
  },

  onDeepLink: (callback) => {
    const handler = (_event, code) => callback(code);
    ipcRenderer.on("onicord:deep-link", handler);
    return () => ipcRenderer.removeListener("onicord:deep-link", handler);
  },
  onDirectLink: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("onicord:direct-link", handler);
    return () => ipcRenderer.removeListener("onicord:direct-link", handler);
  },
  checkPendingDeepLink: () => ipcRenderer.invoke("deeplink:check-pending"),

  resolveInvite: (code, profile, inviteSecret = null) =>
    ipcRenderer.invoke("deeplink:resolve-invite", code, profile, inviteSecret),
  cancelInviteResolve: (code) => ipcRenderer.send("deeplink:cancel-resolve-invite", code),
  cancelResolveInvite: (code) => ipcRenderer.send("deeplink:cancel-resolve-invite", code),
  onInviteDetailsUpdated: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("invite:details-updated", handler);
    return () => ipcRenderer.removeListener("invite:details-updated", handler);
  },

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
  onPluginWidgetsUpdated: (callback) => {
    const handler = (_event, widgets) => callback(widgets);
    ipcRenderer.on("plugins:widgets-updated", handler);
    return () => ipcRenderer.removeListener("plugins:widgets-updated", handler);
  },
  onPluginShowToast: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("plugins:show-toast", handler);
    return () => ipcRenderer.removeListener("plugins:show-toast", handler);
  },
  getPluginCommands: () => ipcRenderer.invoke("plugins:get-commands"),
  execPluginCommand: (text, author, roomCode, channelId) => ipcRenderer.invoke("plugins:exec-command", text, author, roomCode, channelId),
  onPluginCommandsUpdated: (callback) => {
    const handler = (_event, commands) => callback(commands);
    ipcRenderer.on("plugins:commands-updated", handler);
    return () => ipcRenderer.removeListener("plugins:commands-updated", handler);
  },
  onPluginChatMessageOutbound: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("plugins:chat-message-outbound", handler);
    return () => ipcRenderer.removeListener("plugins:chat-message-outbound", handler);
  },
  onPluginChatClearOutbound: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("plugins:chat-clear-outbound", handler);
    return () => ipcRenderer.removeListener("plugins:chat-clear-outbound", handler);
  },
  getDashboardWidgets: () => ipcRenderer.invoke("plugins:get-dashboard-widgets"),
  getVoiceControlButtons: () => ipcRenderer.invoke("plugins:get-voice-control-buttons"),
  triggerVoiceControlButton: (pluginId, buttonId, data) => ipcRenderer.invoke("plugins:trigger-voice-control-button", pluginId, buttonId, data),
  onVoiceControlButtonsUpdated: (callback) => {
    const handler = (_event, buttons) => callback(buttons);
    ipcRenderer.on("plugins:voice-control-buttons-updated", handler);
    return () => ipcRenderer.removeListener("plugins:voice-control-buttons-updated", handler);
  },
  getRailActions: () => ipcRenderer.invoke("plugins:get-rail-actions"),
  onRailActionsUpdated: (callback) => {
    const handler = (_event, actions) => callback(actions);
    ipcRenderer.on("plugins:rail-actions-updated", handler);
    return () => ipcRenderer.removeListener("plugins:rail-actions-updated", handler);
  },
  getServerSettingsTabs: () => ipcRenderer.invoke("plugins:get-server-settings-tabs"),
  onServerSettingsTabsUpdated: (callback) => {
    const handler = (_event, tabs) => callback(tabs);
    ipcRenderer.on("plugins:server-settings-tabs-updated", handler);
    return () => ipcRenderer.removeListener("plugins:server-settings-tabs-updated", handler);
  },
  getCustomViews: () => ipcRenderer.invoke("plugins:get-custom-views"),
  onCustomViewsUpdated: (callback) => {
    const handler = (_event, views) => callback(views);
    ipcRenderer.on("plugins:custom-views-updated", handler);
    return () => ipcRenderer.removeListener("plugins:custom-views-updated", handler);
  },
  getDiscoveredServers: () => ipcRenderer.invoke("discover:get-servers"),
  sendKnockRequest: (payload) => ipcRenderer.invoke("discover:send-knock", payload),
  approveKnockRequest: (roomCode, applicant) => ipcRenderer.invoke("discover:approve-knock", roomCode, applicant),
  rejectKnockRequest: (roomCode, applicant) => ipcRenderer.invoke("discover:reject-knock", roomCode, applicant),
  unannounceDiscoverServer: (roomCode) => ipcRenderer.invoke("discover:unannounce-server", roomCode),
  onDiscoveredServersUpdated: (callback) => {
    const handler = (_event, servers) => callback(servers);
    ipcRenderer.on("plugins:discover-servers-updated", handler);
    return () => ipcRenderer.removeListener("plugins:discover-servers-updated", handler);
  },
  onVoiceControlButtonTriggered: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("plugins:voice-control-button-triggered", handler);
    return () => ipcRenderer.removeListener("plugins:voice-control-button-triggered", handler);
  },
  openStageView: (stageDef) => ipcRenderer.invoke("plugins:open-stage-view", stageDef),
  closeStageView: (stageDef) => ipcRenderer.invoke("plugins:close-stage-view", stageDef),
  setStageActivity: (activityData) => ipcRenderer.invoke("plugins:set-stage-activity", activityData),
  setStageVolume: (volume, isMuted) => ipcRenderer.invoke("plugins:set-stage-volume", { volume, isMuted }),
  clearStageStorage: (origins) => ipcRenderer.invoke("plugins:clear-stage-storage", origins),
  getTorrentStreamUrl: (params) => ipcRenderer.invoke("torrent:get-stream-url", params),
  stopTorrent: (infoHash) => ipcRenderer.invoke("torrent:stop", infoHash),
  onOpenStageView: (callback) => {
    const handler = (_event, stageDef) => callback(stageDef);
    ipcRenderer.on("plugins:open-stage-view", handler);
    return () => ipcRenderer.removeListener("plugins:open-stage-view", handler);
  },
  onCloseStageView: (callback) => {
    const handler = (_event, stageDef) => callback(stageDef);
    ipcRenderer.on("plugins:close-stage-view", handler);
    return () => ipcRenderer.removeListener("plugins:close-stage-view", handler);
  },
  sendWidgetP2PData: (payload) => ipcRenderer.invoke("plugins:send-widget-p2p-data", payload),
  onWidgetP2PData: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("onicord:widget-p2p-data", handler);
    return () => ipcRenderer.removeListener("onicord:widget-p2p-data", handler);
  },
  onDashboardWidgetsUpdated: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("plugins:dashboard-widgets-updated", handler);
    return () => ipcRenderer.removeListener("plugins:dashboard-widgets-updated", handler);
  },

  // ─── Native Backup (.onipkg) System ─────────────────────────────────────────
  backupEstimateSize:  (cats) => ipcRenderer.invoke("backup:estimateSize", cats),
  backupExportDialog:  (cats) => ipcRenderer.invoke("backup:exportDialog", cats),
  backupOpenDialog:    () => ipcRenderer.invoke("backup:openDialog"),
  backupInspect:       (filePath) => ipcRenderer.invoke("backup:inspect", filePath),
  backupRestore:       (filePath, cats) => ipcRenderer.invoke("backup:restore", filePath, cats),
  backupListLocal:     () => ipcRenderer.invoke("backup:listLocal"),
  backupCreateLocal:   (cats) => ipcRenderer.invoke("backup:createLocalVaultBackup", cats),
  backupDeleteLocal:   (filename) => ipcRenderer.invoke("backup:deleteLocal", filename),
  backupGetSettings:   () => ipcRenderer.invoke("backup:getSettings"),
  backupSaveSettings:  (settings) => ipcRenderer.invoke("backup:saveSettings", settings),
  onBackupProgress: (cb) => {
    const h = (_event, data) => cb(data);
    ipcRenderer.on("backup:progress", h);
    return () => ipcRenderer.removeListener("backup:progress", h);
  },
  onBackupLocalUpdated: (cb) => {
    const h = (_event, data) => cb(data);
    ipcRenderer.on("backup:local-updated", h);
    return () => ipcRenderer.removeListener("backup:local-updated", h);
  },
  onBackupPackageDropped: (cb) => {
    const h = (_event, filePath) => cb(filePath);
    ipcRenderer.on("backup:package-dropped", h);
    return () => ipcRenderer.removeListener("backup:package-dropped", h);
  },
  onPluginPackageDropped: (cb) => {
    const h = (_event, filePath) => cb(filePath);
    ipcRenderer.on("plugins:package-dropped", h);
    return () => ipcRenderer.removeListener("plugins:package-dropped", h);
  },

  // ─── Google Drive Backup (Deprecated) ──────────────────────────────────────
  driveIsConnected:    () => ipcRenderer.invoke("drive:isConnected"),
  driveGetEmail:       () => ipcRenderer.invoke("drive:getEmail"),
  driveGetUser:        () => ipcRenderer.invoke("drive:getUser"),
  driveAuthorize:      () => ipcRenderer.invoke("drive:authorize"),
  driveDisconnect:     () => ipcRenderer.invoke("drive:disconnect"),
  driveListBackups:    () => ipcRenderer.invoke("drive:listBackups"),
  driveEstimateSize:   (cats) => ipcRenderer.invoke("drive:estimateSize", cats),
  driveCreateBackup:   (cats, name) => ipcRenderer.invoke("drive:createBackup", cats, name),
  driveDownloadBackup: (fileId, cats) => ipcRenderer.invoke("drive:downloadBackup", fileId, cats),
  driveDeleteBackup:   (fileId) => ipcRenderer.invoke("drive:deleteBackup", fileId),
  driveGetSettings:    () => ipcRenderer.invoke("drive:getSettings"),
  driveSaveSettings:   (settings) => ipcRenderer.invoke("drive:saveSettings", settings),
  onDriveProgress: (cb) => {
    const h = (_event, data) => cb(data);
    ipcRenderer.on("drive:progress", h);
    return () => ipcRenderer.removeListener("drive:progress", h);
  },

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
  onUpdateStatus: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("update:status", handler);
    return () => ipcRenderer.removeListener("update:status", handler);
  },
  setMediaActivity: (state) => ipcRenderer.send("app:set-media-activity", state),

  // --- Security & Identity Verification ---
  getLocalSecurityIdentity: () => ipcRenderer.invoke("security:get-local-identity"),
  getPeerVerification: (params) => ipcRenderer.invoke("security:get-peer-verification", params),
  setPeerVerified: (params) => ipcRenderer.invoke("security:set-peer-verified", params),
  onPeerKeyChanged: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("security:peer-key-changed", handler);
    return () => ipcRenderer.removeListener("security:peer-key-changed", handler);
  },

  // --- Private AI Copilot ---
  aiGetConfig: () => ipcRenderer.invoke("ai:get-config"),
  aiSaveConfig: (config) => ipcRenderer.invoke("ai:save-config", config),
  aiTestConnection: (opts) => ipcRenderer.invoke("ai:test-connection", opts),
  aiListModels: (opts) => ipcRenderer.invoke("ai:list-models", opts),
  aiStreamChat: (payload) => ipcRenderer.invoke("ai:stream-chat", payload),
  aiAbortChat: (requestId) => ipcRenderer.invoke("ai:abort-chat", requestId),
  aiPrepareAttachment: (payload) => ipcRenderer.invoke("ai:prepare-attachment", payload),
  onAiStreamEvent: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("ai:stream-event", handler);
    return () => ipcRenderer.removeListener("ai:stream-event", handler);
  },
  onAiConfigUpdated: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("ai:config-updated", handler);
    return () => ipcRenderer.removeListener("ai:config-updated", handler);
  },
});

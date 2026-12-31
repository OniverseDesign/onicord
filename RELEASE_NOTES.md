# Onicord v0.5.4

## Changes

- **100% Frontend TypeScript Migration & Strict Mode**: Completed the multi-stage migration of all `src/` modules, hooks, stores, contexts, views, modals, settings tabs, chat components, whiteboard, and Dashboard V2 widgets to TypeScript, enabling global `strict: true` and disabling `allowJs` in `tsconfig.json` with zero `tsc --noEmit` errors.
- **Unified Domain Types & Type-Safety Hardening**: Consolidated shared domain, member, channel, room, and chat types in `src/types/domain.ts`, generated synchronized Electron IPC typings in `src/types/electronAPI.generated.d.ts` (297 members), and eliminated all `as never` casts across core views, settings, whiteboard, addons, and chat subsystems.
- **TypeScript Tooling, CI Gates & Release Resilience**: Added `typescript`, `typescript-eslint`, `typecheck`, `ts:electron-dts`, and migration scripts in `package.json`, enforced `ts:electron-dts -- --check` and `npm run typecheck` in `.github/workflows/ci.yml`, and added fallback release asset uploading (`gh release upload`) plus single-OS `workflow_dispatch` support in `.github/workflows/release.yml`, keeping all 127 unit tests across 24 suites and 100% locale parity across `en`, `es`, and `pt` (2,613 keys).
- **Server Settings Modal TDZ Fix**: Removed a self-referencing `serverWithCopy` guard inside its `useMemo` in `src/components/modals/ServerSettingsModal.tsx` (`#28`) to prevent a Temporal Dead Zone (`ReferenceError`) when opening server settings.

# Onicord v0.5.3

## Changes

- **Virtual LAN Mesh & Remote Play Gaming Sessions**: Added `electron/services/lanMeshService.cjs`, `electron/services/remotePlayService.cjs`, `electron/ipc/handlers/gamingSessionHandlers.cjs`, `useGamingSessionStore.js`, `RemotePlaySetupModal.jsx`, and `RemotePlayStage.jsx` wired into `roomManager.cjs`, `RoomView.jsx`, `ChannelsSidebar.jsx`, `MembersSidebar.jsx`, `RoomRightSidebar.jsx`, `GamesActivityTab.jsx`, `gameScanner.cjs`, `games.json`, `playtimeTracker.js`, `RichPresenceCard.jsx`, `defaultKeybindings.js` (`remotePlayRevokeInput`), `KeybindingsTab.jsx`, `preload.cjs`, and `main.cjs` to host and join encrypted virtual LAN meshes and low-latency game streaming sessions. Extended `binManagerService.cjs` with on-demand binary resolution for `EasyTier`, `Sunshine`, `Moonlight`, `moonlight-web-stream`, and `ViGEmBus`, and updated open-source credits in `AboutTab.jsx`.
- **Quick Switcher, Settings Grouping & Search Catalog**: Added `src/lib/quickSwitcherSearch.js` and `src/lib/settingsSearchCatalog.js` upgrading `QuickSwitcherModal.jsx` (channels, DMs, recents, room actions, and settings deep links), `AppSettingsModal.jsx` (grouped categories including Gaming and Data & Network), and `ServerSettingsModal.jsx` (Server, Community, and Advanced groups).
- **Member Activity Grouping, UI Polish & Expanded Tests**: Refined `memberActivityGrouping.js`, `MembersSidebar.jsx`, `ModalShell.jsx`, `ToastContainer.jsx`, `HomeView.jsx`, `VoicePeerManager.js`, `modal.css`, and `buttons.css`; added `tests/lanMeshService.test.cjs` and `tests/remotePlayService.test.cjs` and expanded `tests/binManagerService.test.cjs` and `tests/unreadAndActivityGrouping.test.cjs`, bringing `npm test` to 127 passing tests across 24 suites with 100% parity across `en`, `es`, and `pt` locales (2,613 keys).
- **Virtual Media Routes & Music/Plugin Asset Security**: Added `resolveVirtualMediaPath` (`music/` and `plugins/` virtual roots) in `electron/services/mediaPathGuard.cjs` and `electron/main.cjs` (with expanded unit tests in `tests/mediaPathGuard.test.cjs`), updating `ytdlpService.cjs`, `pluginSandboxService.cjs`, and `src/lib/media.js` so music cache and plugin assets load safely without relaxing `win-disk/` path restrictions.
- **Adaptive Music Island Contrast, Join Toasts & CI Resilience**: Added `src/hooks/useCoverContrast.js` to adapt `MusicIsland.jsx` and `MusicProgressBar.jsx` contrast to album cover luminance, added auto-dismissible music session join toasts (`MusicContext.jsx`, `ToastContainer.jsx`, `notificationManager.js`), pinned macOS release builds to `macos-15`, and decoupled WinGet publishing from non-Windows build failures in `.github/workflows/release.yml`.

# Onicord v0.5.2

## Changes

- **Self-Hosted 24/7 Standalone Node (`onicord-node`)**: Added `scripts/headless-node.cjs`, `electron/services/nodeAdminServer.cjs`, `electron/ipc/handlers/nodeAdminHandlers.cjs`, `NodeManagerTab.jsx`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/node-docker.yml`, and `docs/guides/self-hosted-node.md` to host rooms and archive history 24/7 on a VPS, PC, or Raspberry Pi with encrypted admin tokens, CAS cache pruning, and server push controls.
- **Security Hardening & DM Double Ratchet**: Added `electron/services/dmRatchetService.cjs`, `electron/services/mediaPathGuard.cjs`, and externalized theme bootstrapping (`public/theme-init.js` replacing inline script in `index.html`), strengthened cryptographic primitives in `cryptoService.cjs`, and hardened IPC/service handlers (`chatHandlers.cjs`, `mediaFileHandlers.cjs`, `profileStorageHandlers.cjs`, `systemDiagHandlers.cjs`, `openGraphService.cjs`, `pluginService.cjs`, `ytdlpService.cjs`).
- **Quick Switcher, Composer Link Previews, Mobile Pairing & UI Polish**: Added `QuickSwitcherModal.jsx` (with keybinding support), `ComposerLinkPreview.jsx`, `useFocusTrap.js`, and `simulcastHelper.js`; upgraded mobile QR pairing with CAS-to-data-URI media resolution and full server metadata (`mobilePairingService.cjs`), `::mobile` member deduplication (`roomMemberHelpers.js`), and dev-only gating for `MobileAppTab` (`AppSettingsModal.jsx`); improved markdown formatting (`inputFormatter.jsx`), `webcamCompositor.js`, and `UserListItem.jsx` contrast; and code-split `RoomView` to cut the main entry chunk size (`index.js` down to ~350 kB).
- **CI Workflow, Tooling & Expanded Tests**: Added `.github/workflows/ci.yml`, `lint` / `lint:errors` scripts (`package.json`), TypeScript migration tooling (`scripts/generate-electron-api-dts.cjs`, `scripts/migrate-to-ts.cjs`, `tsconfig.template.json`), and 4 new test suites (`defaultKeybindings`, `dmRatchet`, `mediaPathGuard`, `nodeAdminServer`), bringing `npm test` to 107 passing tests across 21 suites with 100% parity across `en`, `es`, and `pt` locales (2,483 keys).

# Onicord v0.5.1

## Changes

- **Android Mobile App P2P Pairing**: Added `electron/services/mobilePairingService.cjs`, `electron/ipc/handlers/mobilePairingHandlers.cjs`, `MobileAppTab.jsx`, and the `qrcode` dependency (`package.json`, `package-lock.json`) enabling encrypted QR-code pairing (`AES-256-GCM` with HKDF and 6-digit SAS verification) over Hyperswarm/LAN to sync profile and servers with the mobile app (`mobile:start-pairing`, `mobile:cancel-pairing`, `mobile:get-pairing-status`), integrated into `AppSettingsModal.jsx` and `preload.cjs` with 100% parity across `en`, `es`, and `pt` locales (2,442 keys).
- **Voice Diagnostics, Quick Device Switching & Reconnect Controls**: Upgraded `UserPanel.jsx`, `NetworkPopover.jsx`, `useVoiceConnection.js`, `VoicePeerManager.js`, `WebRtcPeerWrapper.js`, and `ToastContainer.jsx` with right-click input/output audio device switchers, connecting/reconnecting status badges, degraded-network indicators, manual `forceVoiceReconnect`, live `applyDeviceSettings`, and direct OS sound/microphone privacy settings links (`system:open-os-audio-settings`).
- **Channel History Caching, Native Theme Sync & UI/MCP Refinements**: Added a 30-channel LRU history cache in `useChatMessages.js`, synced `nativeTheme.themeSource` and window background colors (`window:setNativeTheme`) in `systemDiagHandlers.cjs`, added `requestPeerLogs` in `roomManager.cjs`, updated `mcpBridgeService.cjs` and `mcp-server/index.js`, and refined styling across `ThemeManagerTab.jsx`, `CustomCssEditorModal.jsx`, `ActivityInviteCard.jsx`, `ChatMessageList.jsx`, `ServerChannelsTab.jsx`, `ServerMembersTab.jsx`, `ServerWebhooksTab.jsx`, `MusicIsland.jsx`, `PdfViewer.jsx`, `colors.js`, and `buttons.css`.

# Onicord v0.5.0

## Changes

- **Follow Me / Quiet Corner Private Voice Sessions**: Added `src/lib/voice/followSessionLogic.js` integrated into `VoiceContext.jsx`, `ChannelsSidebar.jsx`, `RoomOverlays.jsx`, `voicePacketHandlers.cjs`, and `voiceService.cjs` allowing users to invite peers into a private, hidden voice spot (`Quiet corner`) with automatic return to the previous voice channel on leave or when only one participant remains.
- **AutoMod Engine & Content Censoring**: Added `src/lib/automod/` (`automodEngine.js`, `normalizeText.js`, `wordLists.js`), `ServerAutomodTab.jsx`, and `CensoredContent.jsx` wired into `ServerSettingsModal.jsx` and `ServerAuditTab.jsx` with accent/leetspeak-aware word filtering, spam burst and duplicate detection, link/mention/caps rules, and admin/role/channel exemptions.
- **Modular Architecture Cleanup & Legacy Removal**: Split IPC handlers (`backupHandlers.cjs`, `pluginHandlers.cjs`, `updateOverlayHandlers.cjs`), added `electron/services/stageCaptureService.cjs`, extracted modular helpers (`CopilotFormattedContent.jsx`, `CopilotToolCallCard.jsx`, `aiCopilotToolExecutor.js`, `roomMemberHelpers.js`, `addonStageHelpers.js`, `whiteboardStageHelpers.js`, `src/lib/chat/chatMessageUtils.js`), moved `check-i18n.js` to `scripts/check-i18n.js`, updated architecture/feature/dev guides, and removed legacy Google Drive auth/sync (`driveAuthService.cjs`, `driveService.cjs`, `pluginDriveHandlers.cjs`) and obsolete scripts/helpers (`PinnedMessagesModal.jsx`, `StreamerModeContext.jsx`, `audioDevices.js`, `layoutPresets.js`, `unicodeUtils.js`, `useAppStore.js`, `mediaScannerService.cjs`, `scripts/check-databases.cjs`, `scripts/migrate-*.cjs`).
- **Expanded Unit Test Coverage**: Added 6 new test suites (`automod`, `chatMessageUtils`, `emojiSearch`, `followMe`, `openGraphService`, `searchStore`) expanding automated `npm test` coverage to 97 passing tests across 17 suites with 100% parity across `en`, `es`, and `pt` locales (2,385 keys).

# Onicord v0.4.9

## Changes

- **Pinned Messages Side Panel & Thread/Chat UX**: Added `PinnedMessagesSidePanel.jsx` and upgraded `RoomView.jsx`, `RoomHeader.jsx`, `ChatPanel.jsx`, `ChatMessageItem.jsx`, `ChatMessageList.jsx`, and `ThreadSidePanel.jsx` with integrated pinned message browsing and thread reply improvements.
- **Context Menu & Input Clipboard Improvements**: Added `src/lib/inputContextMenu.jsx` and refined `ContextMenu.jsx`, `FloatingFormattingBar.jsx`, `ChatInputArea.jsx`, `clipboard.js`, and `MediaPreviewModal.jsx` with improved context menu actions, text input clipboard handling, and media preview controls.
- **Updater State, Profile Helpers & UI/Bridge Refinements**: Added `src/lib/updateState.js` connected to `useAppUpdater.js` and `ServerRail.jsx`, expanded `src/lib/profileUtils.js`, refined `AiCopilotSidePanel.jsx`, `DevSandboxTab.jsx`, `ServerStorageTab.jsx`, and `electron/services/mcpBridgeService.cjs`, and synced 10 new translation keys across `en`, `es`, and `pt` locales (2,368 keys at 100% parity).

# Onicord v0.4.8

## Changes

- **Unread Message Watermark & New-Messages Divider**: Added persistent per-channel last-read tracking (`src/lib/unreadDividerUtils.js`, `useUnreadTracker.js`) and an inline `NEW` divider in `ChatPanel.jsx` and `ChatMessageList.jsx` that automatically marks incoming messages while scrolled up, clears on `Escape` or scrolling to bottom, and syncs `chat.newMessagesBadge` across `en`, `es`, and `pt` locales (2,358 keys at 100% parity).
- **Voice-Scoped Member Activity Grouping & Presence Fixes**: Updated `memberActivityGrouping.js`, `MembersSidebar.jsx`, and `RoomView.jsx` to group shared Rich Presence activities (including `client`, `watching`/`Cinema` details, and normalized punctuation variants) strictly within the same voice channel, hide grouped members from the plain voice list and empty `Available` header, and preserve existing peer activities during partial presence updates.
- **Automated Unit Tests**: Added `tests/unreadAndActivityGrouping.test.cjs` covering unread divider index calculation and voice-scoped activity grouping, bringing `npm test` to 75 passing tests across 17 suites.

# Onicord v0.4.7

## Changes

- **Onicord Agent Rebrand, Multi-Provider Profiles & Rich Formatting**: Rebranded the AI Copilot to **Onicord Agent** across `AiCopilotTab.jsx`, `AiCopilotSidePanel.jsx`, `AppSettingsModal.jsx`, `ChatPanel.jsx`, and locales (`en.json`, `es.json`, `pt.json`, 2,357 keys at 100% parity). Added 10 new provider presets (`bigmoe`, `gemini`, `openai`, `claude`, `meta`, `openrouter`, `groq`, `deepseek`, `xai`, `mistral`), per-provider persisted `providerProfiles` with encrypted API keys and model lists (`aiCopilotService.cjs`, `useAiCopilotStore.js`), an interactive flyout provider/model switcher, inline Markdown + copyable `CodeBlock` rendering, and animated thinking/shimmer states (`animations.css`).
- **Expanded Agentic Room, Voice, Draft & Moderation Tools**: Extended `aiCopilotTools.js`, `aiCopilotRoomBridge.js`, `ChatPanel.jsx`, and `RoomView.jsx` with 16 new room-scoped tools covering voice channels (`join_voice_channel`, `leave_voice_channel`), channel switching (`switch_channel`), composer drafts (`draft_chat_message`, `get_drafted_message`, `clear_drafted_message`, `send_drafted_message`), threads and forum posts (`read_thread_replies`, `reply_to_thread`, `create_forum_post`), custom emojis/stickers & polls (`list_custom_emojis_and_stickers`, `send_sticker`, `create_poll`), and message management (`edit_own_message`, `delete_message`, `toggle_pin_message`).
- **ChatPanel Agent Listener Initialization Fix**: Reordered the Onicord Agent draft and message-deletion `useEffect` in `ChatPanel.jsx` after `handleSend` and `clearPendingFiles` initialization to prevent a Temporal Dead Zone (`ReferenceError`) on mount.

# Onicord v0.4.6

## Changes

- **Private AI Copilot Side Panel & Agentic Tools**: Added a private, opt-in AI Copilot (`electron/services/aiCopilotService.cjs`, `electron/ipc/handlers/aiCopilotHandlers.cjs`, `useAiCopilotStore.js`, `AiCopilotSidePanel.jsx`, `AiCopilotTab.jsx`, `aiCopilotTools.js`, `aiCopilotRoomBridge.js`, `aiCopilotPdf.js`) supporting local providers (`Ollama`, `LM Studio`, `llama.cpp`) and custom OpenAI-compatible APIs with SSE streaming, Gemini `thought_signature` preservation, PDF/image/text attachment preparation, privacy guards blocking external peer attachments and reserved protocol prefixes, and risk-tiered tool approvals (`request`, `auto`, `turbo`) for reading room context, sending messages/reactions, creating/updating whiteboard diagrams, invoking addons, and adjusting safe app settings. Integrated into `RoomView.jsx`, `RoomHeader.jsx`, `ChatPanel.jsx`, `AppSettingsModal.jsx`, and `preload.cjs`, with 100% parity across English, Spanish, and Portuguese locales (2,324 keys).
- **Whiteboard Connector Labels & Smart Routing Geometry**: Upgraded `connectorRouting.js` (`buildSmartConnectorGeometry`), `WhiteboardStage.jsx`, `WhiteboardContextBar.jsx`, `exportWhiteboardPng.js`, and `useWhiteboardSync.js` with inline editable connector labels positioned along polyline and cubic Bézier midpoints (accounting for arrowhead offsets), context-bar label editing, P2P sync, and PNG export support.
- **AI Copilot Unit Tests, WinGet CI Filter & Animated Demo**: Added `tests/aiCopilotService.test.cjs` expanding `npm test` to 70 passing tests across 17 suites; restricted `winget-releaser` in `.github/workflows/release.yml` to `Onicord-Setup-.*\.exe$` for consistent WinGet manifests; and replaced the static README mockup with an animated demo GIF and 1080p demo recorder.

# Onicord v0.4.5

## Changes

- **Cross-Platform Hardware Telemetry & GPU Monitoring (`HardwareWidgetV2`)**: Added `electron/services/telemetryService.cjs` with OS-accurate CPU, Private Working Set / PSS RAM, GPU (`typeperf` on Windows, DRM `fdinfo` & `nvidia-smi` on Linux), and live P2P/HTTP network byte accounting (`hardware:getMetrics`, `hardware:getRealGPU`, `hardware:reportNetworkBytes`). Upgraded `HardwareWidgetV2.jsx`, `AboutTab.jsx`, `systemDiagHandlers.cjs`, `preload.cjs`, and locales (`en.json`, `es.json`, `pt.json`) with a dedicated `GPU` mode and process count diagnostics.
- **P2P Synced Music Play History (`MusicHistoryStore`)**: Added `electron/p2p/musicHistoryStore.cjs` with richness-scored merging, CAS thumbnail/avatar storage, and HTTPS URL sanitization, wired into `roomManager.cjs` (`broadcastMusicHistory`, `syncMusicHistoryWithPeer`), `profileStorageHandlers.cjs`, `preload.cjs` (`onMusicHistoryUpdated`), and `MusicContext.jsx` so server play history synchronizes seamlessly across peers.
- **P2P Core, Security, Power Lifecycle & Transfer Hardening**: Hardened `p2pService.cjs`, `roomManager.cjs`, `chatService.cjs`, `fileService.cjs`, `discoverService.cjs`, `serverService.cjs`, `roomMetaStore.cjs`, `serverStore.cjs`, `fileIndexStore.cjs`, and packet handlers (`chatPacketHandlers.cjs`, `metaPacketHandlers.cjs`, `voicePacketHandlers.cjs`) with room-scoped authorization guards, rotated `[E2EE2:e2]:` decryption across extractors, v2 `roomSecret` migration recovery (`p2pServerHandlers.cjs`), strict file chunk length verification and room-scoped error handling, `powerMonitor` suspend/resume + graceful `before-quit` swarm cleanup (`main.cjs`), and batched Discover syncs with per-server knock rate limiting.
- **Voice Room Isolation, WebRTC Recovery & Stage Fullscreen Sync**: Scoped voice membership and SFU host claims by `roomCode` (`voiceService.cjs`, `useVoiceConnection.js`, `VoiceContext.jsx`, `VoicePeerManager.js`, `VoiceSfuRouter.js`, `RoomView.jsx`), added automatic `restartIce` recovery on stuck `disconnected` ICE states and safe remote SDP rollback (`WebRtcPeerWrapper.js`), and unified OS/stage fullscreen synchronization across `RoomView.jsx`, `StreamDisplay.jsx`, `AddonStageDisplay.jsx`, and `WatchPartyStage.jsx`.
- **Expanded Automated Unit Test Coverage**: Added 8 new test suites (`chatService`, `discoverService`, `fileService`, `metaHandlers`, `p2pService`, `roomManager`, `telemetryService`, `voiceService`), expanding automated `npm test` coverage from 12 tests to 62 passing tests across 17 suites.

# Onicord v0.4.4

## Changes

- **Music Jukebox Overhaul (Search, Smart Prefetch, Seeking & Error Diagnostics)**: Upgraded `ytdlpService.cjs`, `MusicContext.jsx`, `MusicProgressBar.jsx`, `MusicIsland.jsx`, `MusicPlayerWidgetV2.jsx`, `useMusicPlaybackStore.js`, and `commands.js` with direct YouTube search in `/play` and `/add`, `on.soundcloud.com` link resolution, smart next-track prefetching (`music:prefetch-track`), batch playlist queuing (`music:queue-batch`, `music:playlist-notice`), interactive pointer-scrubbing seek bars (`onSeek`) with track loading states (`isLoadingTrack`), audio output device (`setSinkId`) routing, and structured error classification (`DRM_PROTECTED`, `UNAVAILABLE`, `GEO_BLOCKED`, `YOUTUBE_BOT_BLOCKED`, `TIMEOUT`) with localized toast alerts.
- **Main-Process Localization, Byte-Range Media Streaming & Binary Hardening**: Added `electron/services/i18nMain.cjs` to localize system tray menus, OpenGraph fallbacks, and backend service errors across English, Spanish, and Portuguese (`main.cjs`, `openGraphService.cjs`, `pluginService.cjs`, `backupService.cjs`, `discoverService.cjs`, `feedPollerService.cjs`), achieving 0 untranslated strings across 295 scanned files. Added `electron/services/mediaRangeParser.cjs` for HTTP `Range` (`206`/`416`) streaming over `onicord-media://`, hardened `binManagerService.cjs` with retry-safe atomic replacement (`atomicReplaceFile`) and tag tracking, and enabled `EnableEmbeddedAsarIntegrityValidation: true` in `scripts/after-pack.cjs`.
- **Automated Unit Test Suite & CI Validation Gate**: Added `npm test` (`node --test tests/*.test.cjs`) covering `binManagerService`, `fileIndexStore` DM isolation, and `mediaRangeParser`, and added a `validate` job in `.github/workflows/release.yml` enforcing `npm test` and `npm run check:i18n` prior to multiplatform builds.
- **Legacy Dashboard v1 Removal, Semantic Token Cleanup & Legal Docs**: Removed deprecated Dashboard v1 files (`HomeDashboard.jsx`, `dashboardConfig.jsx`, `WidgetsTab.jsx`, `Isla.jsx`, and all 9 legacy v1 widgets) and cleaned up fallback code in `HomeView.jsx`, `AppSettingsModal.jsx`, and `DevSandboxTab.jsx`. Migrated remaining hardcoded colors to adaptive Onicord tokens across 40+ components (reducing theme audit findings from 144 to 18) and added privacy policy, terms of use, and moderation guideline web pages for WinGet compliance.

# Onicord v0.4.3

## Changes

- **On-Demand `yt-dlp` & `ffmpeg` Binary Manager and Slimmer Installers**: Added `electron/services/binManagerService.cjs` to download, verify via SHA-256, atomically stage, and periodically update `yt-dlp` and `ffmpeg` in `userData/bin` on demand (`mediaTranscodeService.cjs`, `ytdlpService.cjs`, `torrentService.cjs`, `torrentProcess.cjs`, `main.cjs`). Removed bundled `@ffmpeg-installer/ffmpeg` and `electron/bin/yt-dlp.exe` from installers (`package.json`), significantly reducing multiplatform package sizes.
- **Electron Fuses Security Hardening, Maximum Compression & CI Optimization**: Added `scripts/after-pack.cjs` applying `@electron/fuses` (`RunAsNode: false`, `EnableNodeOptionsEnvironmentVariable: false`, `EnableNodeCliInspectArguments: false`, `OnlyLoadAppFromAsar: true`), pruning foreign platform/arch prebuilds and C++/debug artifacts, and verifying `better_sqlite3.node` in CI. Enabled `compression: "maximum"`, `deb.compression: "xz"`, and expanded build exclusions in `package.json`; added Electron/electron-builder caching in `.github/workflows/release.yml` and authenticated `prebuild-install` (`GITHUB_TOKEN`) with strict CI error checks (`scripts/install-better-sqlite3.cjs`).
- **Packaged Worker Module Resolution & Vite Build Optimization**: Added resilient ASAR/unpacked fallback loaders (`loadBetterSqlite3` in `suggestionIndexerWorker.cjs` and `loadTorrentStream` in `torrentProcess.cjs`) to ensure reliable module loading in packaged builds, targeted `chrome130`, and configured esbuild to strip `debugger` and `console.debug` in production (`vite.config.js`).
- **Rich Message Previews in Delete Confirmation Modal**: Upgraded `DeleteMessageModal.jsx` (and callers `ChatPanel.jsx` and `ThreadSidePanel.jsx`) to render full visual previews of messages prior to deletion, including formatted text, mentions, custom emojis, stickers, plugin embeds, OpenGraph link cards, and webhook embeds.

# Onicord v0.4.2

## Changes

- **Direct Message File Isolation & Access Control**: Tagged dropped, pasted, and selected file uploads with their originating `channelId` and `isPrivate` flag for DM channels (`mediaFileHandlers.cjs`, `preload.cjs`, `ChatPanel.jsx`, `ThreadSidePanel.jsx`). Enforced participant-only access checks (`isDmChannel`, `isUserInDmChannel`, `canUserAccessFile`) across `fileIndexStore.cjs`, `chatService.cjs`, `fileService.cjs`, and `cacheService.cjs` so DM attachments are excluded from third-party P2P file-index sync, blocked from unauthorized peer downloads, and hidden from shared server storage.
- **Legacy DM File Backfill & Unauthorized Pruning**: Added `backfillDmFileChannels` and `pruneUnauthorizedFiles` in `fileIndexStore.cjs`, wired into `roomManager.cjs`, `chatService.cjs`, and `cacheService.cjs`, to retroactively tag existing DM attachments on room entry/sync and remove unauthorized private entries from peers' local indices.
- **Dashboard Private File Indicators & UI Polish**: Added private DM lock indicators and badges (`widgets.files.privateDm`) in `FilesWidgetV2.jsx` and `FilesWidget.jsx` across English, Spanish, and Portuguese locales (`en.json`, `es.json`, `pt.json`); upgraded server owner crown badges to portal `Tooltip` components (`UserListItem.jsx`, `UserProfilePopout.jsx`, `ServerMembersTab.jsx`); and refined Home rail star icon contrast on hover/active states (`ServerRail.jsx`).

# Onicord v0.4.1

## Changes

- **DeepFilterNet3 Neural AI Noise Suppression & Post-AGC Leveler**: Replaced RNNoise (`@jitsi/rnnoise-wasm`, `rnnoise-sync.js`) with **DeepFilterNet3** (`public/worklets/deepfilternet/`, `mic-processor-worklet.js`, `micProcessorPipeline.js`, `useMicTest.js`, `audioSettings.js`) featuring lazy WASM/model loading, automatic worklet error bypass, and a post-denoise dynamics compressor/makeup leveler when AGC is enabled. Added `'wasm-unsafe-eval'` to the production CSP in `electron/main.cjs` so WebAssembly audio worklets run cleanly in packaged builds.
- **Unified WebRTC Voice Telemetry & SFU-Aware Network Popover**: Upgraded `VoiceBitrateAdapter.js`, `VoicePeerManager.js`, `WebRtcPeerWrapper.js`, `useVoiceConnection.js`, `UserPanel.jsx`, and `NetworkPopover.jsx` with unified live peer stats, route badges (`LAN`, `Direct`, `Relay`, `Via SFU`), WebRTC negotiation indicators, and viewport-clamped popover positioning.
- **Hardened LAN/IPv6 Detection & Virtual Interface Filtering**: Improved `electron/network/p2pService.cjs`, `electron/network/voiceService.cjs`, and `electron/p2p/roomManager.cjs` with virtual adapter filtering (`VIRTUAL_IFACE_PATTERN`), IPv6 link-local and `/64` subnet matching, `isSameHostPeer` / `getMatchingLanIPs` resolution, `onPeerTransportChanged` live refreshes, and strict `alwaysRelayVoice` suppression of LAN hints.
- **Window TitleBar, Mica Translucency & Translations**: Set `titleBarStyle: "hidden"` in `electron/main.cjs`, refined Windows 11 Mica surface opacities in `src/styles/tokens/colors.css`, and synced new network popover labels (`viaSfu`, `connectingVoice`, `dataPlane`) across English, Spanish, and Portuguese locales (`en.json`, `es.json`, `pt.json`).

# Onicord v0.4.0

## Changes

- **Neural AI Noise Suppression (RNNoise), AudioWorklet Pipeline & Live Monitoring**: Integrated `@jitsi/rnnoise-wasm` (`public/worklets/mic-processor-worklet.js`, `public/worklets/rnnoise-sync.js`, `src/lib/voice/micProcessorPipeline.js`) into `VoiceAudioEngine.js`, `VoicePeerManager.js`, `VoiceBitrateAdapter.js`, and `useVoiceConnection.js`. Upgraded `AudioTab.jsx` and `audioSettings.js` with a 3-way noise suppression selector (`AI Enhanced`, `Standard`, `Off`), real-time VAD threshold indicators, and a rebuilt `useMicTest.js` with live "Listen to myself" monitoring routed through active audio filters.
- **Bento Dashboard v2 News Widget, Surface Modes & Feed Upgrades**: Added `NewsWidgetV2.jsx`, `NewsInlineSettings.jsx`, `newsHelpers.js`, and `electron/services/newsService.cjs` (`news:fetchFeed` / `news:enrichArticles`) delivering a Discover-style feed with curated topics, regional editions, custom RSS sources, and saved articles, alongside improved Reddit JSON parsing with high-res preview images in `feedPollerService.cjs`. Added `Solid` and `Duotone` surface styles in `WidgetStylePopover.jsx`, refined Bento v2 widgets (`HomeDashboardV2`, `IslaV2`, `HoraWidgetV2`, `DotMatrixText`, `WeatherWidgetV2`), and removed unused `ProgressFillCard.jsx` and `LegacyWidgetBridge.jsx`.
- **Whiteboard Rich Text Formatting & PNG Export Parity**: Added sanitized inline rich text editing (`whiteboardRichText.jsx`) with tokenized font sizes (`WB_TEXT_SIZES`), font weights (`WB_TEXT_WEIGHTS`), and bulleted lists across `WhiteboardContextBar.jsx`, `WhiteboardElement.jsx`, `WhiteboardStage.jsx`, and `exportWhiteboardPng.js`.
- **Signed Discover Revocation & Orphan Server Recovery**: Extended `discoverService.cjs`, `serverService.cjs`, `roomManager.cjs`, `roomMetaStore.cjs`, `DiscoverView.jsx`, and `DiscoverServerCard.jsx` with Ed25519-signed Discover revocations (`discover:unannounce-server`), allowing owners to cleanly remove active or orphaned servers from the P2P Discover network.
- **OS-Adaptive Window Controls (macOS, Linux/GTK & Windows)**: Upgraded the frameless `TitleBar` (`App.jsx`, `electron.css`, `preload.cjs`, `systemDiagHandlers.cjs`) to automatically adapt between macOS traffic lights, Linux/GTK circular controls respecting desktop button placement (`window:getLinuxButtonPosition` via `gsettings`, GTK `settings.ini`, and KDE `kwinrc`), and Windows controls, with a live preview switcher in `DevSandboxTab.jsx`.
- **Inline Per-User Volume Controls, Support Prompt & Multi-Language Parity**: Replaced `VoiceUserVolumeMenu.jsx` with `InlineUserVolumeControl.jsx` embedded directly inside `ContextMenu.jsx`, `ChannelsSidebar.jsx`, `RoomOverlays.jsx`, and `RoomView.jsx`; added a non-intrusive, dismissible project support prompt (`useSupportPrompt.js`, `supportPrompt.js`, `ToastContainer.jsx`, `AboutTab.jsx`); and synced 92 new translation keys across English, Spanish, and Portuguese (`en.json`, `es.json`, `pt.json`, 2,179 keys each at 100% parity).

# Onicord v0.3.9

## Changes

- **Bento Dashboard v2 & Adaptive Widget Engine**: Introduced a redesigned 12x6 Bento Dashboard (`HomeDashboardV2.jsx`, `IslaV2.jsx`, `BentoCustomizeBar.jsx`, `WidgetGalleryDrawer.jsx`, `WidgetStylePopover.jsx`, `dashboard-v2.css`) with a custom collision solver (`collisionSolver.js`), FLIP animations (`useBentoFlip.js`), drag-to-swap, multi-edge resizing, Undo/Redo (`Ctrl+Z`/`Ctrl+Y`), per-widget surface styles, and layout presets (`Balanced`, `Monitoring & Studio`, `Minimalist`). Rebuilt all widgets (`HoraWidgetV2`, `WeatherWidgetV2`, `HardwareWidgetV2`, `MusicPlayerWidgetV2`, `ActivityWidgetV2`, `ConexionWidgetV2`, `FilesWidgetV2`, `SketchpadWidgetV2`, `PluginWidgetAdapterV2`) using new data-visualization primitives (`ConcentricRings`, `DotMatrixText`, `HeroMetric`, `ProgressFillCard`, `RadialTickGauge`, `SegmentedBlockBar`, `SplineSparkline`, `TrackBarChart`, `WidgetShell`) and enriched Open-Meteo forecasts (`weatherService.cjs`) with hourly and daily min/max data.
- **TikTok Inline Player, Social Photo Cards & OpenGraph Improvements**: Upgraded `openGraphService.cjs`, `contentParserWorker.cjs`, and `MessageEmbedCard.jsx` with TikTok oEmbed resolution and inline video playback, dedicated photo cards for Instagram and Facebook posts, base64 image inlining (`inlineImageAsDataUrl`) to bypass CDN hotlink restrictions, full numeric/hex HTML entity decoding, and broken-cache invalidation.
- **Headless Node Mode & Window Lifecycle Hardening**: Fixed window re-creation and background transitions across `main.cjs`, `gameScanner.cjs`, `overlayService.cjs`, and `rpcServerService.cjs`: deduplicated `onicord-media://` protocol registration (`registerMediaProtocol`), guarded deep-link and `.onipkg` events until `isMainWindowReadyForEvents()`, re-bound `gameScanner` and `globalKeybindService` to restored windows, synced `setBackgroundMode`, destroyed active overlays/test timers on headless entry, and cleanly closed RPC client sockets on shutdown.
- **Bundled Variable Fonts, Slimmer Installers & Vite Build Tuning**: Self-hosted `@fontsource-variable/roboto` and `@fontsource-variable/roboto-mono` (`src/styles/base/fonts.css`, `typography.css`, `index.html`) to drop external Google Fonts requests for UI text; trimmed installer sizes in `package.json` (`electronLanguages` scoped to EN/ES/PT, excluded `better-sqlite3` build sources, moved `lucide-react` to `devDependencies`); split `vendor-uisfx` and `es` locale chunks in `vite.config.js` while aliasing `@/demo/autoInit` to a noop in production builds; and removed the duplicate dynamic import of `ConfirmDialogModal` in `App.jsx`.
- **Interactive Web Demo & Multi-Language Parity**: Added the interactive browser demo (`docs/demo/`, `src/demo/demoBridge.js`, `vite.demo.config.js`), smart OS auto-download landing and join pages (`docs/index.html`, `public/join/index.html`), and 50 new Bento v2 and widget translation keys across English, Spanish, and Portuguese (`en.json`, `es.json`, `pt.json`, 2,087 keys each at 100% parity).

# Onicord v0.3.8

## Changes

- **Complete Multi-Language Localization & 100% Locale Parity**: Replaced remaining hardcoded strings across Whiteboard (`WhiteboardElement.jsx`, `WhiteboardStage.jsx`, `WhiteboardToolbar.jsx`), Settings (`GeneralTab.jsx`, `PluginsTab.jsx`, `StickerManagerTab.jsx`, `ServerMembersTab.jsx`), modals and overlays (`ChangelogModal.jsx`, `RoomOverlays.jsx`), chat/media UI (`MessageEmbedCard.jsx`, `FloatingMediaBar.jsx`, `ToastContainer.jsx`), and notification hooks (`useAppUpdater.js`, `useChatMessages.js`, `useUnreadTracker.js`). Added over 260 missing translation keys across English, Spanish, and Portuguese (`en.json`, `es.json`, `pt.json`) to reach full 3-way parity (2,037 keys each) and fixed moderation confirmation interpolation.
- **Light Mode Palette & Accent Contrast Standardization**: Unified dynamic accent theme generation in `src/lib/colors.js` onto the Catppuccin Mocha palette (`ACCENT_PALETTE` and `--onicord-accent-vivid`) across Dark and Light modes and refined `ACCENT_PALETTE_LIGHT` tones. Replaced hardcoded `text-white` with semantic `text-onicord-on-accent` and `text-onicord-on-scrim` tokens across `ChatMessageItem.jsx`, `MessageAvatar.jsx`, `MessagePluginEmbed.jsx`, `MessageThreadBadge.jsx`, `ToastContainer.jsx`, `UserProfilePopout.jsx`, `FlameBadge.jsx`, and server rail buttons (`dashboard.css`).
- **RoomManager Profile Sync Optimization**: Added `{ skipP2PSync }` guarding between `setProfile` and `onServerProfileUpdated` in `electron/p2p/roomManager.cjs` to avoid redundant `p2pService.setProfile` broadcasts during global profile updates while ensuring per-server profile changes still sync properly.
- **UI Polish & FloatingMediaBar Tooltip Fix**: Removed redundant shadows and inner borders across `SketchpadWidget.jsx`, `ThemeManagerTab.jsx`, `KeybindingsTab.jsx`, and `.onicord-bento-grid` (`dashboard.css`), adjusted layout spacing in `AddServerModal.jsx` and `OverlayTab.jsx`, and fixed an undefined `resolvedTitle` reference in `FloatingMediaBar.IconButton`.

# Onicord v0.3.7

## Changes

- **Room `[E2EE2]:` Encryption, Rotating Key Epochs & Signed Governance**: Upgraded room cryptography (`cryptoService.cjs`, `roomManager.cjs`, `roomMetaStore.cjs`, `serverStore.cjs`, `dbManager.cjs`) to separate 256-bit DHT routing secrets (`topicFromRoomSecret`) from per-epoch HKDF-SHA256 / AES-256-GCM encryption keys (`keyRing` / `[E2EE2:e<N>]:`). Added Ed25519-signed metadata, roles, and evictions (`ownerPublicKey`, `adminPublicKeys`), manual key rotation in `ServerInviteTab`, automatic key rotation on ban, seamless `room-key-sync` catch-up for authorized returning peers, and automatic compatibility mode notices for legacy peers.
- **Pairwise X25519 ECDH Direct Messages (`[E2EE-DM]:`)**: Implemented strict pairwise direct message encryption (`deriveDmKey`, `encryptDM`, `decryptDM`) using X25519 ECDH derived from each peer's persistent Ed25519 identity with HKDF-SHA256 and AES-256-GCM, preventing unrelated room peers from decrypting 1-on-1 conversations, with inline status banners in `ChatPanel` when key establishment or peer updates are required.
- **Single Time-Limited & Revocable Server Invites (`CODE#I:<secret>`)**: Overhauled server invites (`serverService.cjs`, `ServerInviteTab.jsx`, `InviteModal.jsx`, `AddServerModal.jsx`, `inviteUtils.js`, `main.cjs`) with a single Ed25519-signed `activeInvite` supporting configurable expirations (`30m`, `1h`, `6h`, `24h`, `7d`, or permanent) and instant revocation. Online peers advertise temporary DHT invite topics (`topicFromInviteSecret`), validate clock/ban rules, and deliver `roomRoutingSecret` + `keyRing` over authenticated Noise XX streams only upon approval.
- **Peer Identity Verification (60-Digit Safety Numbers & TOFU Pinning)**: Added `peerTrustService.cjs` (backed by the `trusted_peers` SQLite table), `PeerSecurityModal.jsx`, and security triggers in `UserProfilePopout`, `RoomHeader`, `RoomOverlays`, and `ProfileTab`. Computes persistent Ed25519 identity fingerprints and 60-digit Safety Numbers (`computeIdentityFingerprint`, `computeSafetyNumber`), pins keys via Trust On First Use (TOFU), and raises immediate `security:peer-key-changed` alerts if a peer's cryptographic key changes.
- **Noise XX Direct TCP, Private Room Intersection & Isolated Discover Swarm**: Upgraded direct TCP connections (`p2pService.cjs`) to Noise XX-authenticated streams, replaced plaintext room-list announcements with nonced HMAC-SHA256 private room intersection (`computeRoomProof`), and isolated public Discover (`discoverService.cjs`) into a dedicated ephemeral Hyperswarm instance to eliminate private room leakage.
- **Always Relay (TURN-Only) IP Privacy Mode for Voice & Video**: Added the `alwaysRelayVoice` setting across `profileService.cjs`, `GeneralTab`, `ServerNetworkTab`, `NetworkPopover`, `VoicePeerManager`, and `WebRtcPeerWrapper` to enforce `iceTransportPolicy: "relay"` (with automatic fallback to default TURN relays when custom ICE lists lack TURN) and suppress local LAN IP hints when enabled.
- **Electron Security Hardening, Verified P2P Transfers & Abuse Safeguards**: Enabled Chromium `webSecurity: true`, `allowRunningInsecureContent: false`, privileged `onicord-media://` scheme handling, and tightened CSP in `main.cjs`; added per-category P2P token-bucket rate limiting (`p2pService.cjs`); enforced interactive consent modals for remote `diag-request` log pulls (`App.jsx`, `systemDiagHandlers.cjs`); hardened `voice-move-member` against `operatorId` spoofing (`voicePacketHandlers.cjs`); and enforced room-isolated P2P file downloads with streaming SHA-256 verification (`fileService.cjs`, `mediaFileHandlers.cjs`, `fileIndexStore.cjs`).
- **Music Jukebox, AFK Sync, Dev Watch & Multi-Language Updates**: Deduplicated listener stream pre-resolution in `MusicContext.jsx` so 4-second state heartbeats stop respawning `yt-dlp`, synchronized auto-AFK idle state across `useAfkTracker.js` and `profileService.cjs`, added `server.watch.ignored` patterns in `vite.config.js`, documented the threat model in `README.md` and `docs/guides/architecture.md`, and synced all new security, invite, and relay translations across English, Spanish, and Portuguese locales (`en.json`, `es.json`, `pt.json`).

# Onicord v0.3.6

## Changes

- **Intelligent Predictive Suggestions Engine & Composer Autocomplete**: Built an on-device SQLite suggestion indexing engine (`suggestionService.cjs`, `suggestionNormalize.cjs`, `suggestionIndexerWorker.cjs`) utilizing EWMA decay frequency scoring, phrase/word token extraction, and background thread indexing. Added IPC handlers (`chatHandlers.cjs`, `preload.cjs`) and frontend integration (`useQuickSuggestions.js`, `QuickSuggestions.jsx`, `ChatPanel.jsx`) supporting inline custom emoji/markdown rendering inside chips, Tab key completion with visual badges and auto-scroll, right-click context menu pinning/dismissal, persistent pinned phrases, and history reindexing controls in `GeneralTab`. Cleaned browser `<br>` artifacts in `useChatComposer.js` to ensure reliable placeholder restoration.
- **Rich Custom Emoji Chat Composer Rendering & Caret Preservation**: Upgraded the chat composer (`useChatComposer.js`, `inputFormatter.jsx`, `ChatInputArea.jsx`, `ThreadSidePanel.jsx`) with `extractTextFromInput`, `areCustomEmojisSyncedInDom`, and DOM image tokenization. Custom emojis in the input are now rendered as inline image previews (`data-emoji-token`) instead of raw text tags while accurately preserving text offsets, caret navigation, clipboard copying (`handleCopy`), autocomplete popovers (`EmojiAutocompletePopover`, `MentionsPopover`), and reactive re-renders on custom emoji catalog updates (`subscribeCustomEmojis`).
- **Custom CSS Engine, Code Editor Modal & Windows 11 Mica Support**: Implemented an extensible custom CSS system (`customCss.js`, `CustomCssEditorModal.jsx`, `ThemeManagerTab.jsx`, `App.jsx`) with live stylesheet injection, real-time brace balance syntax checking, safe-mode recovery (`?safecss=1`), and a 512 KB payload guard. Added an expanded editor modal with two-space Tab key indentation, quick CSS token reference copy drawer (`CUSTOM_CSS_QUICK_REFERENCE`), `.css` file import/export, and native Windows 11 Mica translucent window material switching via `window:setBackgroundMaterial` in `systemDiagHandlers.cjs`.
- **System-Wide Design Token Standardization & Typography Migration**: Audited and refactored over 140 components across `src/` to replace arbitrary color literals and ad-hoc pixel font sizes with semantic adaptive Onicord tokens (`onicord-warning`, `onicord-danger`, `onicord-success`, `onicord-surface`, `onicord-border-strong`, `text-2xs`, `text-xs`, etc.). Unified layout, motion, radius, and z-index primitives (`z-popover`, `z-modal`, `z-tooltip`, `z-overlay-top`, `z-titlebar`) in `tailwind.config.js` and `src/styles/tokens/`, supported by automated verification and migration scripts (`audit-theme-classes.cjs`, `migrate-semantic-colors.cjs`, `migrate-typography-tokens.cjs`, `migrate-ui-tokens.cjs`).
- **Reusable Segmented Control Primitive**: Introduced `SegmentedControl.jsx` as a flexible tab and radio group UI primitive styled with adaptive `.onicord-segmented*` tokens, responsive grid layouts, sound effect support, and accessible ARIA attributes.
- **Adaptive Rich Presence Contrast & Popout Surface Modes**: Added `surfaceMode` (`default`, `light`, `dark`) to `RichPresenceCard.jsx` with automatic token adaptations, ensuring high contrast and readable text against custom profile banners, light cards, and dark scrims inside `UserProfilePopout.jsx`.
- **Internationalization & Locale Synchronization**: Synchronized localization keys for quick suggestion controls, pinned phrase management, custom CSS modal editor, and translucent window options across English, Spanish, and Portuguese locales (`en.json`, `es.json`, `pt.json`).

# Onicord v0.3.5

## Changes

- **Profile Banner Customization & P2P Mesh Propagation**: Added profile banner support across global user profiles and per-server profile overrides (`profileService.cjs`, `dbManager.cjs`, `profileUtils.js`). Propagated banners across P2P handshakes (`p2pService.cjs`), presence packets (`metaPacketHandlers.cjs`, `voicePacketHandlers.cjs`), and room member tracking (`roomManager.cjs`). Enhanced `ProfileTab`, `AppSettingsModal`, `UserProfilePopout`, `MembersSidebar`, and `UserListItem` with banner upload (up to 8 MB), removal, previews, and hover animations with gradient masking.
- **Portal-Based ColorPicker Popout & UI Modernization**: Implemented `ColorPickerPopout.jsx` featuring a portal-rendered HSV 2D saturation/value canvas, hue slider, formatted HEX input, native EyeDropper API integration, customizable preset palettes, and collision-aware viewport placement. Replaced native browser color inputs in `ColorPicker.jsx` and `ServerRolesTab.jsx` (`ROLE_COLOR_PRESETS`) with themed color triggers and interactive popouts.
- **Emoji Backups, CAS Isolation & Atomic SQLite Backups**: Extended `.onipkg` backup archives and cloud sync (`backupService.cjs`, `BackupTab.jsx`, `ProfileSetup.jsx`) with a dedicated `emojis` category and automatic pack restoration (`applyRestoredPacks`). Isolated sticker and emoji CAS blobs (`collectCategoryCasFiles`) so profile backups stay lightweight, refactored global and server SQLite database archiving in `dbManager.cjs` to use SQLite online atomic backups across open and closed connections (including `dms/*.db`), and set the default export path to the user's Documents folder (`pluginDriveHandlers.cjs`).
- **Off-Thread Worker Node Resolution & Asar Unpack Hardening**: Built `buildWorkerEnv()` in `workerRunner.cjs` to construct `NODE_PATH` resolving `node_modules` inside `app.asar` and `app.asar.unpacked`, applied it to `runOneShotWorker`, `IdleWorkerPool`, and `TorrentService` (`torrentService.cjs`). Added a resilient `loadAdmZip()` fallback loader in `zipWorker.cjs` with granular file list packaging (`entry.files`) and path exclusions (`entry.excludeRelPaths`), and added `adm-zip` to `asarUnpack` in `package.json`.
- **Smart Animated Image Optimization & AVIF Support**: Added `animateOnHoverOnly` and `externalHovered` props to `SmartAnimatedImage.jsx` to suppress continuous canvas redraws and frame animations until explicitly hovered in user lists and member sidebars, and added `image/avif` MIME and `.avif` extension mapping in `CasStore` (`casStore.cjs`).
- **Internationalization & Locale Synchronization**: Added translations for profile banner management, color picker controls, and emoji backup categories across English, Spanish, and Portuguese locales (`en.json`, `es.json`, `pt.json`).

# Onicord v0.3.4

## Changes

- **Custom Emojis, Packs & P2P On-Demand Sync**: Implemented a full custom emoji engine (`emojiService.cjs`, SQLite `emojis`/`emoji_packs` tables, CAS deduplication) supporting static and animated images, `.onipkg`/`.zip` pack import and export, remote catalog installation (`onicord-emojis`), inline rendering (`InlineCustomEmoji`), custom emoji reactions (`MessageReactionsBar`, `ForumPostCard`), jumbo emoji sizing (`isJumboEmojiOnlyMessage`), automatic P2P peer syncing (`emoji-request`/`emoji-response`), and backup inclusion in `backupService` and `driveService`.
- **Discord Server Template Importer**: Added `discordImportService.cjs`, `serverService.createServerFromDiscordTemplate`, and an "Import from Discord" tab in `AddServerModal` to analyze `discord.new` / `discord.com/template` links and clone categories, text/voice/forum channels, NSFW/AFK flags, and mapped role permissions into new P2P servers.
- **Emoji Manager, Shortcode Autocomplete & Picker Overhaul**: Added `EmojiManagerTab` inside the unified "Stickers & Emojis" settings section (`AppSettingsModal`), implemented `:shortcode:` autocomplete (`EmojiAutocompletePopover`, `useChatComposer`, `inputFormatter.jsx`), refactored `EmojiPickerPopover` with unified catalog/custom search (`emojiCatalog.json`, `emojiData.js`), added shortcode tooltips for Unicode emojis, and added automatic `.onipkg` emoji/sticker pack detection in `MessageMediaAttachment`.
- **Dynamic System Tray Context Menu**: Upgraded the OS tray menu (`electron/main.cjs`) with live presence status switching (`online`, `idle`, `dnd`, `invisible`), active voice controls (mute, deafen, disconnect), one-click Headless Node Mode entry, Settings/Data Folder shortcuts, app relaunch, and manual update checks with native notifications, synchronized back to `App.jsx` via `profile:updated`.
- **Audio Device Auto-Healing Fix & Multi-Language Localization**: Consolidated input, output, and camera device ID auto-healing in `AudioTab` with `onAutoHealAudio` baseline tracking in `AppSettingsModal` to eliminate false unsaved-changes warnings, and synced all new Discord import and custom emoji translations across English, Spanish, and Portuguese locales.

# Onicord v0.3.3

## Changes

- **Isolated Electron Utility Processes for Plugins & Torrents**: Offloaded `PluginSandboxService` (`pluginHostProcess.cjs`) and `TorrentService` (`torrentProcess.cjs`) into dedicated Electron `utilityProcess` workers with on-demand spawning and automatic idle shutdown, isolating heavy workloads from the main process and unpacking `electron/workers/**` in `asarUnpack`.
- **Off-Thread Worker Pools for Archives & Content Parsing**: Moved `.onipkg` backup/Drive ZIP packaging (`zipWorker.cjs`) and OpenGraph/RSS HTML/XML parsing (`contentParserWorker.cjs`) to Node.js `worker_threads` via `workerRunner.cjs`, eliminating main-thread UI stalls.
- **Adaptive Background Throttling & Chromium Web Cache Controls**: Replaced static background-throttling disable flags with dynamic `updateRendererThrottling` driven by live voice/media activity (`app:set-media-activity`), capped Chromium's disk cache at 100 MB, and added web cache inspection and clearing controls in `GeneralTab` across English, Spanish, and Portuguese locales.
- **CAS Cache Pruning, Orphan Cleanup & Async Key Prewarming**: Added LRU access tracking and automatic disk pruning (`pruneCache`) in `CasStore`, orphan download pruning (`pruneOrphanDownloads`) and non-blocking cover extraction in `CacheService`, and asynchronous PBKDF2 room key prewarming (`cryptoService.prewarmKey`).
- **Frontend Code-Splitting & Lazy Media Loading**: Lazy-loaded heavy stages, views, modals (`WhiteboardStage`, `exportWhiteboardPng`, `AddonStageDisplay`, `ThreadSidePanel`, `ProfileSetup`, `ScreenShareModal`, `ChangelogModal`, and chat modals) plus on-demand `hls.js` imports, cutting the main Vite bundle by ~21% (1,112 kB to 874 kB), and added `loading="lazy"` / `decoding="async"` across chat media, avatars, and stickers.
- **Voice Channel Music Indicator & One-Click Auto-Join**: Added live `music_note` badges on voice channels in `ChannelsSidebar` tracking active sessions across all channels (`activeMusicByChannel`), showing the playing track when listening and allowing one-click voice and music auto-join (`requestAutoJoinChannel`) from outside the channel.
- **Cross-Server Music Persistence & DJ Sync Improvements**: Preserved active music playback when navigating to other servers or the Home dashboard (`HomeView`), prioritized `currentVoiceServer` for music permissions and history, enforced clean resets on voice channel switches, and added instant DJ state broadcasts when new members join voice.
- **Music Island Leave-Listening Control, Deafen Mute & Atomic Progress Store**: Added a dedicated "Leave Listening" (`music_off`) button in `MusicIsland` to mute playback locally without stopping the room session, synced music muting with voice deafen state, and isolated `timeupdate` progress into `useMusicPlaybackStore` and `MusicProgressBar` to eliminate `MusicIsland`/`MusicPlayerWidget` re-renders.
- **Icon Consolidation, Game Scanner Tuning & Diag Log Sanitization**: Removed the redundant `StreamIcons.jsx` wrapper in favor of direct `MaterialIcon` usage, switched `gameScanner.cjs` to `execFile` with `windowsHide` on a 9s interval, and added depth/length/circular sanitization to renderer `OniDiag` forwarding in `App.jsx`.

# Onicord v0.3.2

## Changes

- **Collaborative P2P Whiteboard Channels**: Introduced a new `whiteboard` server channel type with an infinite pan/zoom canvas (`WhiteboardStage`), supporting sticky notes, geometric shapes, smart-routed connectors (`arrow`, `line`, `elbow`), freehand pen/highlighter/eraser, text boxes, sections, and stamp reactions.
- **Real-Time Whiteboard Sync & SQLite Persistence**: Built `whiteboardStore.cjs` and `useWhiteboardSync` with Last-Write-Wins (LWW) conflict resolution, live remote peer cursors, background sync, and dedicated SQLite tables (`whiteboard_elements`, `whiteboard_meta`) respecting channel speak permissions.
- **Whiteboard PNG Export & Keyboard Shortcuts**: Added high-resolution PNG canvas export (`exportWhiteboardPng.js`) and customizable tool shortcuts (`V`, `H`, `P`, `E`, `S`, `R`, `T`, `F`) integrated into `KeybindingsTab` and `defaultKeybindings.js`, localized across English, Spanish, and Portuguese.
- **Floating Media Bar Interaction & Tooltip Polish**: Added `onPointerDown` event propagation guards in `FloatingMediaBar` to prevent unintended stage dragging and upgraded menu controls to portal-based `Tooltip` components.
- **Whiteboard Freehand Stroke Selection & Panning Fix**: Fixed a CSS unit typo (`px`) in `WhiteboardStage` vertical pan transforms and upgraded freehand strokes (`WhiteboardElement`, `WhiteboardContextBar`, `exportWhiteboardPng.js`) with normalized coordinates so drawings can be selected, moved, resized, rotated, aligned, recolored, and exported.
- **Whiteboard Adaptive Theme & Flame Streak Integration**: Standardized `WhiteboardToolbar`, `WhiteboardContextBar`, `WhiteboardElement` tables, and the canvas dot grid onto semantic Onicord theme tokens for full Light/Dark mode support, and wired throttled whiteboard edits to trigger server flame streaks.
- **AGPLv3 License Migration**: Transitioned the project license from `GPL-3.0-only` to `AGPL-3.0-only` across `LICENSE`, package manifests, `AboutTab`, locales, and web pages to protect against closed SaaS forks.
- **Modular Documentation Overhaul**: Restructured `README.md` into a concise overview and split detailed technical references into `docs/guides/` (`architecture.md`, `features.md`, `mcp-server.md`, `development.md`).

# Onicord v0.3.1

## Changes

- **Headless Node Mode & Configurable Window Close Behaviors**: Added a 3-way window close behavior setting in `GeneralTab` (`quit`, `tray`, `headless`). In Headless Node Mode, closing the window completely terminates the Chromium renderer process to free RAM and GPU resources while keeping Node.js, Hyperswarm P2P swarms, SQLite sync, Discover service, and webhook listeners active 24/7 in the background.
- **Headless Message Queue & Background Unread Sync**: Implemented `headlessUnreadQueue` and the `chat:consume-headless-unreads` IPC channel, allowing `useUnreadTracker` to ingest all encrypted messages received while headless and immediately update server and channel badge counts upon reopening.
- **P2P Invisible & Offline Status Mesh Synchronization**: Added full mesh support for `invisible` and `offline` statuses across `RoomManager`, `RoomView`, and `MembersSidebar`, automatically masking node presence during headless operation and properly excluding invisible members from shared activity lists.
- **Sandboxed Plugin Dynamic Theming Engine**: Integrated real-time CSS variable synchronization (`MutationObserver`) in `SandboxedPluginFrame` alongside the `window.onicord.theme` sandbox API (`getMode`, `getTokens`, `onChange`), enabling iframed plugins to adapt dynamically to light/dark themes.
- **Plugin Island Contrast & Fallback Styling**: Added dark-mode container fallbacks (`[.light-mode_&]:bg-[#1e1e2e]`) and high-contrast navigation controls in `PluginIsland` for third-party widgets that do not declare light mode support.
- **Do Not Disturb (DND) Audio & Toast Suppression**: Updated `notificationManager` to track explicit user presence and suppress desktop toast popups, mention sound cues, and incoming message audio alerts when set to Do Not Disturb.
- **Voice-Aware Inactivity & AFK Tracker Protection**: Extended `useAfkTracker` with voice channel awareness (`isInVoice`), preventing users actively participating in voice calls from prematurely transitioning into idle AFK status.
- **Server Plugin Identifier & Version Resolution**: Enhanced `ServerPluginsTab` to support directory-based plugin lookups (`dirName`) and prioritize installed plugin manifest versions.

# Onicord v0.3.0

## Changes

- **Server Rail Drag-and-Drop & Folder Management**: Implemented a pointer-events DND engine (`useServerRailDnd.js`) enabling smooth server reordering, drag-to-merge folder creation, extracting servers to the top rail, folder reordering, and boundary edge autoscrolling with animated drop indicators.
- **Global Adaptive Design Token & Theme Standardization**: Systematically refactored over 100 UI components from hardcoded color literals to semantic, adaptive Onicord tokens (`border-onicord-border`, `bg-onicord-tint/*`, `text-onicord-text`, `text-onicord-on-accent`), guaranteeing visual consistency across themes.
- **Portal-Based Tooltip System**: Introduced `Tooltip.jsx` rendered via React portals with viewport collision detection, directional arrows, configurable hover delays, and smooth exit transitions, replacing browser tooltips across rail, chat, and headers.
- **WebRTC Voice Mesh & Peer Reconnection Safeguards**: Hardened P2P voice signaling, ICE candidate batching, and remote track attachment in `VoicePeerManager` and `WebRtcPeerWrapper`, preventing audio dropouts and renegotiation loops during rapid channel switches.
- **Torrent Stream & Transcode Process Optimization**: Fine-tuned child process lifecycle management in `TorrentService`, adding graceful FFmpeg process cleanup on stream termination, fast seeking, and stereo downmix stabilization for multi-channel video playback.
- **Chat Feed Layout & Markdown Rendering Polish**: Standardized typography tokens, hover action bars, reaction pills, and embed cards across `ChatMessageList` and `ChatInputArea`, eliminating layout shifts during media and message hydration.
- **Interactive Dashboard & Sketchpad Widget Overhaul**: Refined dashboard grid layout, improved canvas responsiveness and palette selection in `SketchpadWidget`, and standardized hardware telemetry cards.
- **Navigation & Sidebar Responsiveness**: Optimized `ChannelsSidebar` and `MembersSidebar` with adaptive scrollbars, role-grouped participant ordering, and persistent voice connection controls in `UserPanel`.
- **Automated Theme Class Audit Tooling**: Introduced `scripts/audit-theme-classes.cjs` to scan the codebase for hardcoded color literals and untokenized classes, guaranteeing design system enforcement in continuous development.
- **Application Lifecycle & IPC Performance Tuning**: Deferred non-essential background service initializations, refined global shortcut registration in `globalKeybindService`, and synchronized server metadata caches across SQLite and Hyperswarm swarms.
- **Shared Activity Grouping in Members Sidebar**: Added pure grouping engine (`memberActivityGrouping.js`) clustering members sharing Rich Presence activities (games, cinema, music, apps) into dedicated sidebar sections with category icons, live counts, and prioritized status indicators.
- **Chat Sticker Sizing & Aspect Ratio Stability**: Constrained `MessageStickerContent` within a fixed square container with `object-contain`, preventing sticker distortion and layout stretching across chat bubbles.
- **Smart Animated Image Canvas Layering**: Fixed canvas and image coordinate alignment in `SmartAnimatedImage`, resolving visual shifts between paused canvas frames and active animated image elements.

# Onicord v0.2.9

## Changes

- **Webcam Streaming & Live Screen + Camera PiP Compositor**: Added standalone camera broadcasting and real-time screen-plus-webcam compositing (`WebcamStreamCompositor`) powered by a background-safe Web Worker timer, complete with live in-stream toggles, 4-corner placement, horizontal mirroring, and optional system audio capture.
- **Multi-Stream Channel Grid View**: Introduced `MultiStreamDisplay` to watch multiple concurrent voice-channel streams in an adaptive grid with per-tile audio focus switching, listening/muted indicators, and seamless inline, floating PiP, and fullscreen layouts.
- **Ephemeral Self-Destructing Messages**: Implemented timed ephemeral messaging across P2P sync and SQLite storage with clock-skew guards, live countdown badges (`EphemeralCountdownBadge`), urgent expiration animations, and automatic local deletion.
- **NSFW (+18) Channel Policies & Auto-Blur Safeguards**: Added per-channel NSFW toggles, attachment-level NSFW flagging in `ChatInputArea`, global auto-blur preferences (`autoBlurNsfw`), and click-to-reveal/rehide overlays across image galleries and video attachments.
- **Multichannel Torrent Probing & Cinema Seek Offset Accuracy**: Upgraded `TorrentService` with sequential pipe probing and MP4 `moov` HTTP fallbacks, automatic 5.1/7.1-to-stereo dialogue-preserving AAC downmixing (256 kbps), fast seeking, and accurate `streamTimeOffsetRef` timeline tracking in `AddonStageDisplay`.
- **HiDPI PDF Viewer & Auto Fit-to-Width Scaling**: Enhanced `PdfViewer` with Retina/HiDPI DPR canvas rendering, responsive fit-to-width auto-scaling, Ctrl+Wheel zooming, 100% reset controls, and precomputed page geometry to prevent layout shifts.
- **Camera Device Selection & Live Preview in Voice Settings**: Extended device enumeration (`useAudioDevices`) and `AudioTab` with camera selection, permissions handling, and live video preview persisted in audio/video profile settings.
- **Unified AvatarPicker Component & Add Server Modal Redesign**: Consolidated avatar and server icon upload workflows into a reusable `AvatarPicker` primitive across `ProfileSetup`, `UserProfilePopout`, `ServerOverviewTab`, and a redesigned `AddServerModal` supporting direct icon uploads and full invite link parsing.
- **Cumulative Server Flame Streak Aggregation**: Updated `evaluateServerFlame` to calculate the server's collective flame streak as the sum of all active member streaks rather than the single highest individual streak.
- **Settings Polish & Full Multi-Language Localization**: Streamlined `GeneralTab` layout and synced all new strings for webcam streaming, multi-stream grids, ephemeral timers, NSFW controls, and PDF toolbar actions across English, Spanish, and Portuguese locales.

# Onicord v0.2.8

## Changes

- **Persistent P2P Node Identity & Seed Stability**: Stored a persistent 32-byte cryptographic node seed in SQLite (`app_config.db`) for Hyperswarm initialization, ensuring stable peer identities across restarts and eliminating DHT routing churn.
- **Atomic SQLite Online Backups & WAL Checkpointing**: Integrated SQLite's native `db.backup()` API for `.onipkg` exports to prevent database corruption during live writes, complemented by periodic passive WAL flushes every 10 minutes.
- **Asynchronous Video Thumbnail Generation & Chat Previews**: Added non-blocking FFmpeg WebP thumbnail extraction for uploaded videos, paired with rich chat media cards featuring format badges, play controls, and inline download progress.
- **Virtualized PDF Viewer with Text Selection Layer**: Integrated `@tanstack/react-virtual` in `PdfViewer` to render only in-viewport document pages with render task cancellation, alongside a PDF.js `TextLayer` for native text selection and copying.
- **Keyboard Navigation for Mentions & Commands Popovers**: Implemented full keyboard arrow, Enter, and Tab navigation across `@mentions` and `/commands` popovers with automatic scroll-into-view tracking.
- **Precision Floating Formatting Toolbar**: Rewrote selection measurement in `useChatComposer` using `range.getClientRects()`, anchoring the floating markdown bar directly above highlighted text with viewport boundary clamping and scroll tracking.
- **Zustand Streamer Mode Store & Voice Server State Sync**: Migrated streamer mode state to an atomic persistent Zustand store (`useStreamerModeStore`) and dynamically synced active voice server metadata on server update events.
- **CSS Bundle Diet & Dependency Stripping**: Removed unused dependencies (`daisyui`, `react-resizable-panels`, `tailwindcss-animate`), cutting the main production stylesheet size from 264 kB to 168 kB (36% reduction).
- **Server Rail Visual Polish & Brand Asset Refresh**: Standardized server icon hover and active states in `ServerRail`, eliminating outline artifacts and introducing high-resolution application branding assets.
- **Component ClassName Normalization**: Standardized conditional Tailwind class merging with `cn()` across UI primitives, including `UserListItem`, `Isla`, `FlameBadge`, and `ColorPicker`.

# Onicord v0.2.7

## Changes

- **Server AFK Voice Channels & Inactivity Engine**: Introduced automated AFK voice tracking (`useVoiceAfkTracker`) that monitors mic volume and typing activity, seamlessly relocating idle users to a designated AFK channel after a configurable timeout (1m to 1h) with strict mute enforcement.
- **Drag-and-Drop Voice Member Moderation**: Added native drag-and-drop moderation in `ChannelsSidebar`, allowing administrators and members with the new `move_members` permission to move voice participants between channels with real-time visual drop targeting.
- **P2P Voice Move Authorization Protocol**: Implemented secure P2P packet exchange (`voice-move-member`) with dual verification of administrator privileges against server metadata before executing remote voice channel relocations.
- **Multi-Audio Track Probing & P2P Cinema Synchronization**: Enhanced `TorrentService` to probe and map all audio streams in video torrents, enabling on-the-fly audio stream selection and real-time synchronized audio and subtitle track switching across watch party peers.
- **Virtual Feed Scroll Stabilization & Bottom Pinning**: Overhauled `useChatScroll` with direct `@tanstack/react-virtual` synchronization, programmatic scroll guards, and multi-pass layout settling to eliminate scroll jumps during late-mounting embeds and images.
- **Server Channel & Category Management Redesign**: Revamped `ServerChannelsTab` with dedicated quick-add buttons for text, voice, forum, and AFK channels, real-time channel search filtering, collapsible categories with member count badges, and reordered uncategorized channel placement.
- **Unicode Grapheme Boundary Protection**: Integrated `safeSliceUnicode` with `Intl.Segmenter` across room and server stores, eliminating corrupted multi-byte characters, emoji clusters, and mathematical scripts during name normalization and truncation.
- **Extended System Typography Fallbacks**: Expanded root font cascades in stylesheet tokens to include `Segoe UI Historic`, `Cambria Math`, and `Apple Symbols` for uniform cross-platform symbol and mathematical script rendering.
- **Contextual Input Placeholders & Chat Usability**: Added dynamic channel-scoped input placeholders (`#{{channel}}`) and updated the jump-to-present floating button with high-contrast theming and responsive text labels.
- **Internationalization & Voice State Localization**: Fully translated AFK warnings, remote move notifications, channel management controls, and role permissions across English, Spanish, and Portuguese locales.

# Onicord v0.2.6

## Changes

- **AudioWorklet Loopback AEC for Screen Share Audio**: Integrated an adaptive digital loopback echo cancellation worklet (`loopback-aec-worklet.js`) that analyzes speaker reference audio and cancels self-echo from Windows desktop audio capture during screen shares.
- **Off-Thread CAS Cryptographic Worker**: Offloaded SHA-256 hash generation and disk persistence for buffers larger than 64 KB to a dedicated Node.js worker thread (`casHasherWorker.cjs`), keeping the Electron main process and UI completely responsive.
- **Harmonized 8-Level Typography Scale & UI Primitives**: Established an 8-level typographic scale (`2xs` to `3xl`) in Tailwind and token styles, backed by accessible and polymorphic `Heading` and `Text` primitives across chat, modals, and settings.
- **Unified Activity Invite Cards & Notification Sanitization**: Consolidated arcade, cinema, and watch party embeds into `ActivityInviteCard` with required voice channel permission guards, while stripping raw payload markers in desktop and in-app notifications.
- **Adaptive Opus Audio Engine & Verified LAN Routing**: Introduced dynamic Opus audio bitrate scaling (128 kbps studio quality for 1-4 callers, 96 kbps hi-fi, and 64 kbps standard) coupled with socket-verified LAN detection preventing spoofed routes.
- **Stream Stage Architecture & Seamless PiP Transitions**: Unified inline, floating Picture-in-Picture, and fullscreen player lifecycles in `StreamDisplay` and `RoomStreamStage`, eliminating audio dropouts and video unmounting during view transitions.
- **Automated Watch Party Metadata & Chat Sharing**: Automatic resolution of video titles and thumbnails via OpenGraph and oEmbed upon playback, alongside one-click interactive invite broadcasting directly from the media bar.
- **Startup Pipeline Acceleration & Pre-Warmed Splash**: Parallelized profile and server hydration, deferred non-critical background services, mounted the main view behind the splash screen for instant display, and parallelized background room swarms.
- **Onboarding & Onipkg Backup Restoration Polish**: Overhauled `ProfileSetup` with responsive two-column layouts, automatic avatar extraction from `.onipkg` archives, granular category checkboxes, and updated i18n translations across English, Spanish, and Portuguese.
- **GPU Acceleration Flags & Cross-Room File Seeding**: Enabled Chromium zero-copy and GPU canvas rasterization switches, while extending local file resolution across all joined rooms and SQLite download registries.

# Onicord v0.2.5

## Changes

- **Virtual Chat Rendering & Feed Virtualization**: Integrated `@tanstack/react-virtual` for 60 FPS message feed scrolling, smooth jump-to-message transitions, and O(M) single-pass thread participant precomputations.
- **Zustand State Architecture & Voice Isolation**: Decoupled voice telemetry and speaking indicators into atomic Zustand selectors (`useVoiceStore`), eliminating whole-tree re-renders, while centralizing application state (`useAppStore`).
- **Modular Room & P2P Packet Architecture**: Decomposed monolithic `RoomView` and `RoomManager` packet routers into dedicated domain submodules (`RoomHeader`, `RoomOverlays`, `RoomRightSidebar`, and modular P2P packet handlers).
- **Swarm P2P File Distribution & Streaming**: Multi-source block downloading with dynamic seeder scheduling, automated local database seeding, file handle pooling, and executable permission safeguards.
- **Unified Sandboxed Plugin Host**: Consolidated iframe runtime into `SandboxedPluginFrame` with strict permission checking, isolated storage, and collaborative P2P sync.
- **Asset Diet, WOFF2 Fonts & Bundling Optimization**: Replaced the 10.5 MB TTF icon font with compressed WOFF2, removed external Google Fonts dependencies, added dynamic on-demand i18n locale loading, and optimized Vite vendor chunking.
- **WebRTC Voice Engine & Audio Resource Cleanup**: Plugged audio node leaks, ensured complete camera/screen track deallocation on disconnect, and guarded against duplicate remote stream attachments.
- **Automated yt-dlp Multi-Platform Binary Tooling**: Introduced automated per-platform binary provisioning (`ensure-ytdlp.cjs`), offloading binaries from the main asar package to reduce installer overhead.
- **Security & Media Protocol Hardening**: Enforced strict origin guards on hardware/media capture and blocked unauthorized access to local database and credential files via internal media protocols.
- **Dead Code & Legacy Deprecation Cleanup**: Purged obsolete components (`WelcomeScreen`, `JoinModal`, `e2ee.js`, `CloudBackupTab`), stripping over 2,500 lines of technical debt.

# Onicord v0.2.4

## Changes

- **Desktop & In-App Notification Author Sanitization**: Enhanced notification author resolution across webhooks, addons, bots, and members, eliminating raw hashes and ambiguous placeholders while formatting clean contextual titles for channels, DMs, and threads.
- **Robust In-App Changelog & Markdown Formatting**: Added HTML-to-markdown normalization for update feeds, native link support in `ChangelogModal`, and prioritized GitHub Release notes fetching with seamless cache fallbacks.
- **UI Zoom Scaling & Settings Reversion Safeguards**: Standardized display scaling on the document root element to eliminate layout shifts, and added automatic reversion of zoom and language tweaks when exiting settings without saving.
- **Voice Shortcut & Mute State Reactivity**: Fixed stale hook references in global voice shortcut listeners to guarantee instant mute toggling, backed by channel speak-permission guards.
- **Plugin Toast Internationalization**: Extended the sandbox toast API to support localized titles, message keys, and dynamic translation parameters for third-party addons.

# Onicord v0.2.3

## Changes

- **SQLite & Content-Addressed Storage (CAS) Database Architecture**: Migrated core storage from flat JSON files to high-performance `better-sqlite3` relational databases in WAL mode, coupled with a Content-Addressed Storage engine for SHA-256 media deduplication and automated legacy data migration.
- **Interactive Server Moderation & Eviction Engine**: Added native confirmation dialogs for kicking and banning members, real-time ban/kick propagation across peer swarms, instant unbanning, and graceful eviction modals replacing browser alert popups.
- **Rich Server Invites & Direct TCP Connection Links**: Full chat integration for server invites with live P2P metadata resolution (server icon, name, member count), one-click joining, and support for direct TCP deep links (`onicord://direct:<IP>:<PORT>/<CODE>`).
- **Permission-Aware Unread Tracker & Server Read State**: Isolated unread badge tracking enforcing role-based channel visibility (`hasChannelAccess`) and direct message recipient verification, alongside one-click "Mark as Read" actions for channels and servers.
- **Message Grouping & Server-Scoped Identity Polish**: Hardened message grouping logic preventing improper clustering between local users, remote peers, and webhooks, with full propagation of server-specific profiles across reply previews and reaction bars.
- **P2P Media Streaming & Engine Optimization**: Streamlined background torrent engine prioritization, enhanced on-the-fly FFmpeg audio/video remuxing and transcoding fallbacks, and updated bundled `yt-dlp` binary.

# Onicord v0.2.2

## Changes

- **Enhanced Auto-Updater & Native Changelog System**: Integrated silent background downloads for packaged installer updates, automatic installation upon app quit, and a dedicated `ChangelogModal` with live markdown formatting accessible from the About tab for both current and incoming versions. Added automated update verification, hot-reloading in the sandbox, and update notifications for installed community addons.
- **Public P2P Server Discovery & Community Exploration (Discover)**: Introduced a decentralized peer-to-peer discovery engine with zero central servers, allowing public communities to advertise across the DHT swarm with custom tags, categories, descriptions, and banners, complete with a "Knock to Join" approval and rate-limiting system.
- **Dedicated Forum Channels & Thread Discussion System**: Native forum channel architecture (`type: "forum"`) with structured `ForumPostCard` layouts, interactive `ForumTagsBar` topic filtering, expandable post composer with title and `#tag` extraction, top-anchored descending scroll, and deep thread panel integration.
- **Native Backup & Vault System (.onipkg / .onibackup)**: Comprehensive local archive vault engine enabling encrypted, category-granular export and restoration (profile, servers, chats, plugins, and stickers), automated scheduled vault backups with retention policies, and first-run restoration directly on the Profile Setup onboarding screen.
- **Per-Server Profiles & Custom Identity**: Full support for server-specific identities, allowing members to customize their nickname, avatar, banner color, status, and custom link per server without altering their global profile, synchronized in real time across peer swarms.
- **Discord-Style Mosaic Media Gallery & Multi-File Uploads**: Dynamic responsive image grids for multi-attachment messages (1-image, 2-column, 3-tile mosaic, and 4+ 2x2 grids with remaining counters), combined with multi-file composition staging and interactive lightbox carousel navigation.
- **Contextual Skeleton Loading & Anti-Flicker Transitions**: Staggered breathing wireframe animations (`onicord-skeleton-breath`) tailored for both text and forum channels, featuring smooth cross-fade exits that eliminate layout shifts during message hydration while respecting reduced-motion accessibility preferences.
- **Automated Server Welcomes & Default Role Assignment**: Configurable server welcome system dispatching localized greetings to designated channels upon peer arrival with dynamic translation of default templates, alongside automated assignment of base member roles.
- **Granular Channel Communication & Read-Only Restrictions**: Configurable channel-level speak/write permissions for text and forum channels, allowing administrators to establish read-only announcement channels and restrict messaging by role, backed by real-time audit log tracking.
- **Background Auto-Download of Shared Media & Custom Download Directory**: Optional background downloading of shared media attachments with configurable file size limits (10 MB to 10 GB or unlimited), custom download directory selection, and local deduplication against existing files.
- **Server Rail & Database Stability Polish**: Active voice indicators with green glow on collapsed server folders, standardized z-index design tokens, serialized database write queues, and automatic recovery of corrupted or missing servers from `room-meta` archives.

# Onicord v0.2.1

## Changes

- **Native P2P Media Streaming Engine**: Integrated local HTTP chunking server for peer-to-peer torrent and magnet streams with native range-request buffering, automatic audio/video codec probing, and real-time transcoding fallbacks for browser-incompatible media formats.
- **Agnostic Addon Stage Framework**: Standardized plugin host lifecycle protocols, resume-time synchronization, and isolated per-addon stage progression storage, enabling seamless theater and Picture-in-Picture modes for third-party media and game addons.
- **Chat Input & Text Caret Stability**: Resolved text caret position jumps and selection offset loss during markdown formatting, emoji insertion, and text composition within the chat input area.
- **Reply Formatting & Quote Sanitization**: Cleaned up message reply previews by eliminating raw system placeholders, binary attachment flags, and formatting artifacts across quoted message bubbles and thread cards.
- **Keybinding Collision Safeguards**: Added strict input-focus guards to the global and local keybinding engines, preventing accidental triggers of Push-to-Talk, deafen, mute, or search shortcuts while typing in message fields or textareas.
- **Continuous Animation Freezing**: Full integration of the reduced-motion and continuous-animation accessibility toggles, freezing infinite CSS keyframe loops and pausing animated avatars, stickers, and brand icons to eliminate background CPU and GPU overhead.
- **Interactive Chat Embed Theming**: Aligned interactive addon card action buttons with the atomic dark-accent contrast standards, ensuring readability and visual consistency across all active themes.
- **PiP Stage Layout Decoupling**: Fixed chat room visibility being suppressed when an active video or game addon stage transitions into floating Picture-in-Picture mode.

# Onicord v0.2.0

## Changes

- **Synchronized P2P Watch Party**: Watch synchronized YouTube and web videos directly in voice lounges with dual Theatre and GPU-accelerated PiP floating mini-player modes, drift compensation, subtitle selection, and contextual right-click chat integration.
- **Streamer Mode & Broadcast Privacy**: Automatic detection of active streaming software (OBS, Twitch Studio, Streamlabs) or manual toggle, with instant masking of room codes, invite links, and server keys, suppression of message popups, and a purple avatar streaming status.
- **Autonomous Server Webhooks & Feed Ingress**: Push alerts directly into channels with Discord-compatible JSON payloads via a built-in local HTTP ingress server, or configure autonomous RSS/Atom/JSON feed polling over the P2P swarm without cloud dependencies.
- **Universal Settings Search & Flash Navigation**: Instant real-time search across all application and server settings tabs with automated tab switching, smooth scrolling, and visual pulse highlight (flash navigation) on target preference cards.
- **Standardized Floating Media Bar**: Unified, distraction-free floating media controls shared across Watch Party, Screen Sharing, and Arcade stages with volume sliders, audio ducking, and theatre toggle adhering to the Catppuccin Mocha palette.
- **Intelligent Media Audio Ducking**: Integrated audio ducking for Watch Party video streams, automatically attenuating playback volume whenever a peer speaks in the voice lounge for crystal-clear conversations.
- **Screen Share Full-Area Stage**: Expanded video streaming display to occupy 100% full-area stage layout, matching the dimensions of the Arcade and Watch Party interfaces.
- **Modular P2P Soundboard Addon**: Official `.onipkg` Soundboard addon for the Plugin Island, enabling participants to drop custom audio clips (`.mp3`, `.wav`, `.ogg`), sync them in real time across peers, and play soundboard effects in voice calls.
- **Multi-Language Localization Parity**: Complete translations across Spanish (`es`), English (`en`), and Portuguese (`pt`) for all new settings, search, streamer mode, and watch party features.

# Onicord v0.1.9

## Changes

- **Interactive Toast Notifications**: Toasts are now fully interactive with contextual click actions—clicking message notifications navigates straight to the active server/channel, while update alerts open Settings directly to the About tab.
- **Dynamic Accent Glow & Sender Avatars**: Info toasts dynamically inherit the user's selected theme accent color for borders and ambient glows, and message notifications display the sender's avatar or initial letter badge.
- **Ultra-Fluid PiP Floating Windows**: Dragging floating PiP windows (screen shares and addon stage games) is now hardware-accelerated with GPU transforms (`translate3d`) and `requestAnimationFrame`, eliminating stutter and mouse lag.
- **Profile Popout Toggle & Exit Animations**: Clicking a member's card now toggles the profile smoothly without re-opening glitches, featuring a fluid scale-out exit animation before unmounting.
- **Centralized & Standardized Motion System**: Unified animation tokens, natural bezier curves, and exit transitions across all modal dialogs, popovers, context menus, and select dropdowns.
- **User Panel & Audio Control Ergonomics**: Persistent mute and deafen toggles in the bottom user panel, allowing microphone and headphone adjustments before connecting to voice lounges.
- **Chat & Navigation UI Polish**: Added an animated floating "Jump to present" button when scrolling message history, smooth slide transitions for reply bars and pending attachments, and rotating category chevrons.
- **Chat & Thread Reply System**: Resolved duplicate reply rendering and enabled full quoted reply previews in the thread panel instead of inserting plain text mentions.

# Onicord v0.1.8

## Changes

- **Taskbar Unread Notification Badges**:
  - Native Windows taskbar overlay badges via `win.setOverlayIcon` and macOS Dock badge support.
  - Dynamic 32x32px Canvas generator with official `onicord-danger` background (`#f38ba8`) and bold white typography (`22px` for 1–9, `19px` for +9).
  - Real-time unread calculation via `useUnreadTracker` respecting muted servers; automatic startup cleanup eliminating ghost badges.
  - Disabled Chromium default Windows Badging API to prevent generic black circles from overriding custom icons.
  - Developer Sandbox test card in Settings for instant badge testing and cache clearing.
- **Packaging & Bundle Size Optimization**:
  - Moved `uisfx` and frontend UI runtime libraries to `devDependencies`, preventing `electron-builder` from packing `node_modules/uisfx/sounds/` into `app.asar`.
  - Direct elimination of 936 redundant static audio files (`.mp3` & `.ogg`), stripping ~8.8 MB of dead weight from installers and portable builds.
  - Purged obsolete dependencies (`react-icons`, `find-process`) in favor of native SVG icons and optimized OS process scanners.
- **Real-Time Theme Preview Redesign**:
  - Modern two-column layout in Appearance Settings: `# general` realistic chat mockup on the left, and interactive Controls & Status on the right.
  - Locked container heights (`min-h-[250px]`) preventing UI layout shifts and jumps when switching accent colors with variable length names.
- **Voice Architecture & WebRTC State Isolation**:
  - Decoupled `VoiceChannelContext` from `VoiceContext`, isolating speaking and volume state updates to eliminate unnecessary application-wide re-renders.
  - Mutable reference hooks for global voice shortcuts (`toggle_mute`, `toggle_deafen`, `disconnect_voice`), removing volatile window listener re-subscriptions.
  - Modularized `VoicePeerManager` architecture into dedicated submodules.
- **Rich Text & Markdown Formatting Engine**:
  - Centralized `applyMarkdownFormat` engine supporting smart wrapping and toggle-unwrapping of inline and block markdown styles (bold, italic, strikethrough, inline code, quotes, headings, and multi-line code blocks).
  - Native support for combined bold + italic markdown syntax (`***...***` and `___...___`) across messages and real-time input preview.
  - Keyboard formatting shortcuts in chat input: `Ctrl+B` / `Cmd+B` (bold), `Ctrl+I` / `Cmd+I` (italic), `Ctrl+Shift+S` (strikethrough), and `Ctrl+E` (inline code).
  - Synchronized selection restoration and syntax highlighting in the chat input bar.
- **Chat, Threads & Client Search Improvements**:
  - Unified `ThreadSidePanel` with standard `ChatInputArea` for consistent emoji, sticker, attachment, and markdown handling.
  - Centralized message normalization (`normalizeChatMessage`) across threads, nudges, optimistic feeds, and complement bots.
  - Indexed caching for local media attachment paths (`checkedAttachmentIdsRef`), preventing redundant IPC file path resolutions.
  - Enhanced client-side search query parser supporting operators (`from:`, `in:`, `has:file`, `has:image`, `has:link`) and exact phrases.
- **Music Player & Island Direct Dispatch**:
  - Migrated `MusicPlayerWidget` and `MusicIsland` from global DOM event dispatchers to direct context methods, improving responsiveness and reducing event overhead.
- **UI & Modal Polish**:
  - Fixed toast notification stacking context with explicit `zIndex: 999999999`, ensuring toast alerts always render above modal backdrops.
  - Optimized role grouping in `MembersSidebar` with O(1) Map lookups for large member lists.
  - Full i18n dictionary updates across English, Spanish, and Portuguese.
  - Updated bundled `yt-dlp` executable to the latest stable release.

# Onicord v0.1.7

## Changes

- **Intelligent Auto-Ducking & Master Audio Limiter**:
  - Real-time active speaker tracking across voice channels (`activeSpeakers`).
  - Dynamic, smooth audio ducking of remote screen shares (`StreamDisplay`) and interactive addon games (`AddonStageDisplay`) whenever someone in the room speaks, guaranteeing crystal-clear voice clarity.
  - Configurable ducking attenuation percentage in Audio Settings (`autoDuckingAmount`, default 50%).
  - Dedicated master output bus equipped with a transparent anti-clipping limiter (`DynamicsCompressorNode` at -1.5dB threshold, 12.0 ratio) to eliminate digital audio distortion during loud or overlapping speech.
  - Hardware-direct audio playback via Web Audio API, bypassing DOM `<audio>` element autoplay throttling.
- **Screen Share & Video Transmission Enhancements**:
  - **System Audio Toggle**: Independently enable or disable desktop and application audio transmission with built-in headphone recommendations to prevent feedback loops.
  - **Game Mode Toggle**: Dedicated toggle optimizing screen capture for 60 FPS smooth motion and stereo audio fidelity for video games, alongside standard 30 FPS mode for CPU efficiency during coding and desktop presentations.
  - **Resolution Selector**: Streamlined dropdown selector supporting Original (native), 1080p, 720p, and 480p streams.
  - Proper resource deallocation and stream detachment preventing ghost tracks and memory leaks on disconnect.
- **Gradual Audio SFX Selector**:
  - Overhauled sound settings in the Audio configuration tab, replacing confusing individual toggles with an intuitive 4-tier button selector (`none`, `essential`, `chat`, `all`).
  - Tier `none`: Complete UI silence.
  - Tier `essential`: Voice state audio cues (mute/unmute, deafen/undeafen, connect/disconnect, stream start/stop, and incoming notifications).
  - Tier `chat`: Essential audio plus incoming/outgoing chat messages and typing sound effects.
  - Tier `all`: Full soundscape with all UI interactions enabled.
  - Complete localization across Spanish (`es`), English (`en`), and Portuguese (`pt`).
- **Rich Open Graph & Media Embed Cards**:
  - **Spotify Embed Cards**: Dedicated media card featuring Spotify branding, album/track artwork, equalizer badge, title, artist description, and direct play action.
  - **Pinterest Embed Cards**: Vertical layout cards preserving natural pin aspect ratios (up to 420px height) with full descriptions and high-resolution image containment.
  - **GIF & Animation Streaming**: Native inline auto-play, looping, and muted playback for Tenor, GIPHY, and MP4 video GIFs without controls or awkward letterboxing.
  - **YouTube & Video Optimization**: High-resolution thumbnail fallback (`hqdefault.jpg`) and aspect ratio preservation for horizontal 16:9 and vertical 9:16 reels/shorts.
  - **Robust Link & Markdown Parser**: URLs and links are now parsed before italic and bold styles, preventing underscores `_` and asterisks `*` inside links from corrupting URLs or breaking markdown text.
- **Arcade Stage & Dynamic Room Invitation Capture**:
  - Universal stage invite link capture supporting both query parameter games (`?c=...`, `?sala=...`) and path-based URLs (e.g. `https://garticphone.com/es/001C5257`).
  - Automated room creation: clicking "Invitar al chat" while on the home screen of games like Gartic Phone automatically starts the room, waits for lobby initialization, triggers the invite action, and shares the room link directly to chat.
  - Eliminated `NotAllowedError: Wake Lock permission request denied` by granting explicit `screen-wake-lock` and `wake-lock` permissions in Electron main process and sandboxed stage iframes.
  - Fixed subframe frame collection (`collectFrames`) in Electron IPC to ensure zero silent failures when extracting game rooms.
  - Enhanced chat room cards (`MessageEmbedCard`) displaying clean room IDs (`#001C5257`), direct join buttons, and copy-to-clipboard actions.
- **P2P Encrypted Full-Text Search Engine**:
  - Integrated `searchStore.cjs` providing fast, tokenized full-text search across encrypted chat messages.
  - Advanced search operators: `from:<user>`, `in:<channel>`, `has:file`, `has:image`, `has:link`, and exact phrase matching `"..."`.
  - Incremental, synchronized indexing alongside persistent chat stores.
- **Voice & WebRTC P2P Stability**:
  - Refined `VoiceAudioEngine` and `VoicePeerManager` stream lifecycle and collision resolution during Perfect Negotiation.

# Onicord v0.1.6

## Changes

- **Activity & Application Tracking (RPC)**: Renamed "Actividad de Juegos" to "Actividad" across settings, dashboard, and members sidebar to naturally support desktop software (Photoshop, Blender, IDEs, etc.) alongside games. Non-game applications now display contextually as "En [Software]" or "Usando [Software]" instead of "Jugando a [Software]".
- **Activity Dashboard Widget**: Renamed widget script and components to `ActivityWidget` with an explicit "RPC" badge, displaying active software and real-time playtime tracker integration.
- **Robust Update Notification Engine**: Overhauled startup and background update checker with GitHub Releases API fallbacks, strict cache busting, automatic 4-hour periodic checks, persistent actionable toast notifications, and manual "Buscar actualizaciones" button in the About tab.
- **Interactive Addon Stage & Sandbox Runtime**:
  - Full Gamepad API and WebHID controller bridging into sandboxed subframe games.
  - Seamless return to catalog from web games cleanly remounting the frame without losing stage session.
  - Agnostic nickname synchronization and real-time room link detection for web games (Gartic Phone, Skribbl, PES6).
  - Built-in adblocker service hardened against AdinPlay, Google Publisher Tag (GPT), and gaming ad networks.
- **P2P & Room Sync Reliability**: Fixed edge cases in room state replication, channel member resolution, and connection cleanup.
- **Core Binary Updates**: Updated bundled `yt-dlp` binary to ensure reliable media audio extraction and playback.

# Onicord v0.1.5

## Changes

- **Activity & Game Detection**: Full game and desktop application activity tracking, custom executable registration, allowlist management, and continuous playtime tracking.
- **Discord RPC Socket Server**: Built-in Discord-compatible IPC socket server enabling emulators and games to broadcast rich presence metadata and high-resolution cover art.
- **Interactive Addon Stage & Sandbox Runtime**: Added voice channel Stage display for interactive addons and embedded web apps, featuring sandboxed execution, built-in ad/tracker protection, automated session teardown on voice disconnect, fullscreen capability, and isolated storage/cache clearing utilities.
- **Windows Package Manager (WinGet)**: Added automated WinGet manifest deployment workflow and quick CLI installation commands (`winget install Oniverse.Onicord`).
- **Technical SEO & Landing Page Polish**: Complete technical SEO overhaul with dynamic robots.txt, sitemap.xml, Schema.org JSON-LD schemas, and optimized download bridges.
- **Modal Overflow & Layout Refinements**: Fixed infinite vertical stretching on long message previews, constrained server avatar proportions in deletion prompts, and unified modal z-index stacking.
- **P2P Data Integrity & Tombstones**: Implemented cryptographic tombstone tracking (`_tombstones.json`) to prevent deleted messages from resurrecting during peer sync, and automated cleanup of local server chat stores.

# Onicord v0.1.4

## Changes

- **Automatic Startup Update Checker**: Checks for new versions on startup and notifies the user via an in-app toast notification.
- **Native OS Background Notification**: Alerts users with native system notifications when an update is available while the app is minimized or running in the background.
- **Custom Select Component**: Replaced all native `<select>` dropdowns across the application with a unified, keyboard-accessible, and dark-theme styled Select component.
- **Standardized UI Control Heights**: Unified control heights (`sm: 32px`, `md: 36px`, `lg: 44px`) and corner radiuses across buttons, inputs, and selects.
- **Streamlined Deeplinks & Landing Bridge**: Simplified invitation URLs (`?code=ROOMCODE`) and redesigned the web launcher fallback screen and download section.
- **Screen Share Modal Polish**: Refined the screen share interface with segmented pill tabs, 1080p default resolution, seamless borders, and cleaner typography.
- **Micro-interactions & Stability**: Fixed backdrop overlay glitches, converted hardware error banners to toasts, and improved server rail alignment.

# Onicord v0.1.3

## Changes

- **Cross-Platform Release Builds**: Added automated CI workflows and packaging configuration for Linux (AppImage, deb) and macOS (dmg, zip) alongside Windows (NSIS installer, portable executable).
- **Cryptographic Release Verification**: Automated generation and attachment of SHA-256 checksums (`SHA256SUMS.txt`) to all published release assets.
- **Portuguese Language Localization**: Added full Portuguese (`pt`) translation dictionary with 1,042 localized keys and complete feature coverage.
- **Dynamic Multi-Language Architecture**: Refactored language management into an extensible registry supporting runtime language additions and community translations.
- **Settings & SFX Localization**: Audited and extracted all hardcoded strings across all settings tabs and audio configuration menus, establishing Spanish as the canonical reference.
- **Community Health & Contribution Templates**: Introduced GitHub issue templates, security policy (`SECURITY.md`), and community contribution guidelines (`CONTRIBUTING.md`).

# Onicord v0.1.2

## Changes

- **Unified Package Format**: Addons and sticker packs now both use the `.onipkg` format, deprecating legacy `.onimod` and `.opk` extensions.
- **Sticker Management System**: Overhauled sticker pack import/export, metadata extraction, and deduplication for shared assets.
- **Native OS Notifications**: Configured `AppUserModelId` and added an Electron IPC bridge to ensure desktop notifications display reliably on Windows.
- **Modal Scrollbar & Layout Stability**: Resolved layout shifts in settings modals by implementing `scrollbar-gutter: stable` and introducing an 8px minimal scrollbar.
- **Direct Messaging Reliability**: Fixed private message initialization, channel routing, and member resolution when opening direct chats.
- **Member List & Profile Polish**: Removed redundant actions from user profile popouts and added fluid transition animations for member hover actions and flame streak badges.
- **Community Contribution Guides**: Added detailed step-by-step contribution guides for addons and sticker packs, and updated links to official community repositories.

# Onicord Features & Capabilities

## Privacy, Discovery & Networking

- **Public P2P Server Discovery (Discover)**: Decentralized community exploration over an isolated DHT swarm with zero central servers. Supports categories, tags, custom banners, rate-limited "Knock to Join" approvals, and Ed25519-signed owner revocations (`discover:unannounce-server`) including orphaned server recovery.
- **Unlimited P2P File Sharing & DM File Isolation**: Multi-source swarm block downloading and direct encrypted streaming with zero artificial file size limits. Supports optional background auto-downloading with configurable size caps and custom directories, plus strict participant-only DM attachment isolation (excluded from third-party file-index sync, downloads, and shared server storage, with private lock badges and legacy backfill/pruning).
- **Streamer Mode & Broadcast Privacy**: Automatic detection of OBS Studio, Twitch Studio, and Streamlabs alongside manual toggle. Obfuscates room codes, invite links, and keys with click-to-reveal protection, suppresses message toast popups, and sets a purple streaming status indicator.
- **Do Not Disturb (DND) Suppression**: Suppresses desktop notifications, incoming message toasts, and mention/message sound cues when status is set to `dnd`.
- **Headless Node Mode ("Modo Nodo")**: 3-way window close behavior (`quit`, `tray`, `headless`). Closing to Headless Node Mode destroys the Chromium window to free RAM/GPU while keeping Hyperswarm P2P swarms, SQLite sync, Discover, webhooks, and `headlessUnreadQueue` active 24/7.
- **Always Relay (TURN-Only) & Peer Verification**: Optional `alwaysRelayVoice` setting enforces `iceTransportPolicy: "relay"` and suppresses local LAN IP hints for IP privacy in voice/video calls. Includes persistent Ed25519 fingerprints, **60-digit Safety Numbers**, and **TOFU** key-change alerts.
- **Privacy-First Activity Scanner & Voice-Scoped Grouping**: Detects running games and software locally against an offline dictionary (`games.json`) with zero telemetry leaving your device. Automatically clusters members sharing the same game, cinema, music, or app within the same voice channel in the members sidebar.
- **Local RPC Server & Playtime Tracker**: Discord-compatible local IPC pipe (`onicord-ipc-0` / `discord-ipc-0`) for external games and emulators (RPCS3, PCSX2, Dolphin, Yuzu, etc.), paired with local per-game playtime tracking.
- **Built-in Ad & Tracker Blocker**: Blocks ad networks and tracking domains across the internal browser, webviews, game iframes, and embedded media.
- **Pairwise Encrypted Direct Messages & Streaks**: X25519 ECDH pairwise-encrypted private DMs (`[E2EE-DM]:`) with daily interaction streaks and server-wide cumulative flame streaks.

## Audio, Video & Media Streaming

- **Crystal-Clear WebRTC Voice & DeepFilterNet3 AI Noise Suppression**: Ultra-low latency Opus voice mesh with dynamic bitrate scaling (128 kbps / 96 kbps / 64 kbps), **DeepFilterNet3 neural noise suppression** (WASM AudioWorklet) with 3-way selector (`AI Enhanced`, `Standard`, `Off`), post-AGC dynamics leveling, live mic monitoring ("Listen to myself"), master anti-clipping limiter, and voice-aware AFK protection.
- **Unified Voice Telemetry & Automatic ICE Recovery**: Live Network Popover displaying route badges (`LAN`, `Direct`, `Relay`, `Via SFU`), WebRTC negotiation indicators, room-scoped SFU host claims, and automatic `restartIce` recovery on disconnected calls.
- **Inline Per-User Voice Volume Control**: Individual peer volume adjustment (0%–200%) embedded directly inside context menus, voice channel lists, and overlays.
- **In-Game & Desktop Overlay**: Transparent always-on-top voice overlay with 8 screen anchor zones, configurable opacity, avatar-only and speaking-only modes, and automatic game detection triggers.
- **Server AFK Voice Channels & DND Moderation**: Automated inactivity tracking moves idle voice users to designated AFK channels. Administrators can drag-and-drop members across voice channels with signed authorization checks.
- **60 FPS Screen Sharing & Loopback AEC**: Multi-resolution (up to Original / 60 FPS) window and desktop streaming with an AudioWorklet loopback echo canceller (`loopback-aec-worklet.js`) that removes self-echo from desktop audio capture.
- **Webcam Streaming & Live PiP Compositor**: Standalone camera broadcasting and real-time screen-plus-webcam compositing (`WebcamStreamCompositor`) with 4-corner placement, mirroring, and background-safe timers.
- **Multi-Stream Channel Grid**: Watch multiple concurrent voice-channel streams in an adaptive grid with per-tile audio focus, inline, floating GPU-accelerated PiP, and fullscreen modes.
- **Synchronized Watch Party & P2P Cinema**: Watch YouTube, web videos, or P2P torrent/magnet streams in sync with peers. Includes local HTTP `Range` (`206`/`416`) streaming over `onicord-media://`, on-the-fly FFmpeg remuxing/stereo downmixing, multi-audio track & subtitle switching, and intelligent audio ducking when peers speak.
- **Synchronized Jukebox, P2P Play History & Music Island**: Synchronized streaming from YouTube and SoundCloud (`on.soundcloud.com` resolution) powered by on-demand, SHA-256 verified `yt-dlp` and `ffmpeg` binaries. Features direct YouTube search in `/play` and `/add`, batch playlist queuing, smart next-track prefetching, interactive pointer-scrubbing seek bars, audio output device (`setSinkId`) routing, cross-server playback persistence, live voice-channel music badges, structured error diagnostics, and P2P-synced server play history (`MusicHistoryStore`).

## Chat, Forums & Expressive Freedom

- **Zero Paywalls Customization**: Native animated GIF/WebP/AVIF avatars and **profile banners** (global and per-server overrides up to 8 MB, with hover-only animation optimization), per-server custom profiles (nickname, avatar, banner, custom link), custom emoji packs with remote catalog syncing and inline composer rendering, and community `.onipkg` sticker packs.
- **Collaborative Real-Time Whiteboard**: P2P-synchronized canvas with live cursors, pen/highlighter, eraser, sticky notes, shapes, **smart-routed connectors with inline editable labels**, **rich text formatting** (sizes, weights, bulleted lists), sections, stamps, snap guides, customizable shortcuts, and PNG export.
- **Forum Channels & Threads**: Dedicated forum channels (`type: "forum"`) with structured post cards, `#tag` filtering, and isolated thread side panels.
- **Message Forwarding, Pinned Messages Side Panel, Unread Watermark & Delete Previews**: Cross-channel message forwarding, dedicated **Pinned Messages Side Panel** with jump-to-message highlighting, persistent per-channel unread `NEW` message divider (`Escape` or scroll to clear), rich visual previews inside the delete confirmation modal, emoji reactions, and interactive activity invite cards.
- **Predictive Quick Suggestions & Rich Custom Emoji Composer**: On-device SQLite suggestion engine (EWMA decay scoring) with Tab completion and pinned phrases, alongside inline custom emoji DOM rendering in the composer that preserves caret navigation, clipboard copy, and custom input context menus.
- **Ephemeral Self-Destructing Messages**: Timed messages synchronized across P2P peers with clock-skew guards, live countdown badges, and automatic deletion.
- **NSFW (+18) Channel & Attachment Policies**: Per-channel NSFW flags, attachment-level tagging, global auto-blur, and click-to-reveal overlays.
- **Virtualized Feed, Mosaic Galleries & Rich Embeds**: 60 FPS virtualized chat scrolling, responsive mosaic media grids, HiDPI virtualized PDF viewer with native text selection, **inline TikTok video player**, Instagram/Facebook photo cards with base64 hotlink-bypass inlining, and Spotify/Pinterest/OpenGraph embed cards.
- **Floating WYSIWYG Bar & Slash Commands**: Selection-anchored formatting toolbar, keyboard shortcuts (`Ctrl+B`, `Ctrl+I`, `Ctrl+Shift+S`, `Ctrl+E`), `@mentions` / `:shortcodes:` / `/commands` keyboard navigation, and rich P2P invite cards.
- **Autonomous Webhooks & Feed Ingress**: Local Discord-compatible HTTP webhook server and autonomous RSS/Atom/JSON feed polling (including Reddit JSON high-res previews) over the P2P swarm.

## Onicord Agent (Private AI Side Panel)

- **Multi-Provider Support & Encrypted Profiles**: Private, opt-in AI assistant side panel supporting local providers (`Ollama`, `LM Studio`, `llama.cpp`) and 10 cloud presets (`BigMoe`, `Gemini`, `OpenAI`, `Claude`, `Meta`, `OpenRouter`, `Groq`, `DeepSeek`, `xAI`, `Mistral`) with SSE streaming, Gemini `thought_signature` preservation, per-provider encrypted API keys, and an interactive flyout model switcher.
- **Attachments, Rich Formatting & Privacy Guards**: Supports PDF, image, and text attachment preparation, inline Markdown with copyable code blocks, and strict privacy guards blocking external peer attachments and reserved protocol prefixes.
- **Risk-Tiered Agentic Tools**: Configurable approval modes (`request`, `auto`, `turbo`) for room context reading, channel switching, voice channel join/leave, composer drafting, thread/forum posting, polls, custom emojis/stickers, message editing/deleting/pinning, whiteboard diagram creation, addon invocation, and safe app settings.

## Roles, Moderation & Migration

- **Role Hierarchy, Granular Permissions & Audit Log**: Drag-and-drop role ordering, custom colors, auto-assigned default roles, per-channel role permissions, and a real-time Server Audit Log.
- **Discord Server Template Import**: One-click server structure migration from `discord.new` / `discord.com/template` links, mapping categories, channels, roles, and permission bitflags.
- **Server Storage & Media Explorer**: Categorized browser for shared server files and media with inline previews and cache cleanup controls.

## Settings, Themes, Backups & Plugins

- **Adaptive Light/Dark Themes, Custom CSS & OS-Adaptive Titlebar**: Full semantic token system with bundled variable fonts (`Roboto` / `Roboto Mono`), portal-based HSV/HEX `ColorPickerPopout` with EyeDropper support, a **Custom CSS** code editor modal (syntax checks, safe-mode `?safecss=1`, import/export), Windows 11 **Mica** translucency, OS-adaptive window controls (macOS traffic lights, Linux/GTK desktop-aligned controls, Windows), and pointer-events drag-and-drop server folders.
- **Global Keybindings & Mouse Shortcuts**: System-wide hotkeys via `uiohook-napi` (supporting keyboard and mouse buttons) for mute, deafen, voice disconnect, server switching, search, and whiteboard tools.
- **Multi-Language Support (i18n)**: Dynamic localization for English, Spanish, and Portuguese across both renderer and main process (`i18nMain.cjs`), verified at 100% key parity (2,368 keys).
- **Universal Settings Search & Flash Navigation**: Real-time keyword search across all app and server settings with auto-scroll and visual flash highlights.
- **Native Backup & Vault System (`.onipkg` / `.onibackup`)**: Category-granular encrypted export and atomic SQLite restoration (profile, servers, chats, plugins, stickers, emojis) with scheduled automatic backups and retention policies.
- **Auto-Updater, Deep Links & Developer Tools**: GitHub Releases auto-updater with in-app changelog and updater state tracking, `onicord://` URI protocol & `.onipkg` file associations, dynamic system tray controls, local HTTP MCP Bridge (`127.0.0.1:42884`), and a Dev Sandbox for diagnostics and log export.
- **Bento Dashboard v2 & Sandboxed Plugins**: Redesigned 12×6 **Bento Dashboard v2** with collision solver, FLIP animations, Undo/Redo, surface styles (`Solid`, `Duotone`), layout presets, and built-in widgets (**News** with RSS/saved articles, **Hardware Monitor** with CPU/RAM/real GPU & network telemetry, **Music Jukebox**, **Gaming & Activity**, **P2P Diagnostics**, **Shared Files** with private DM badges, **Weather Forecast**, **World Clock**, and **Sketchpad**). Executes drag-and-drop `.onipkg` addons inside isolated V8/iframe sandboxes (`SandboxedPluginFrame`) with live CSS theme syncing (`window.onicord.theme`).

---

[Back to README](../../README.md)

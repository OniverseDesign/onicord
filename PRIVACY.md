# Onicord Privacy Policy

**Effective Date:** December 13, 2026  
**Product:** Onicord Desktop Application (`Oniverse.Onicord`)  
**Publisher:** Oniverse ([https://github.com/OniverseDesign](https://github.com/OniverseDesign))  
**Contact:** `oniverse.dsg@gmail.com`

Onicord is a decentralized, serverless peer-to-peer (P2P) communication platform. Unlike centralized messaging platforms, Oniverse does not operate central user-account servers, message databases, or cloud media relays. Because Onicord connects your device directly to other participants, this Privacy Policy explains what data is stored on your device, what network information is shared with peers, and how you can control retention, deletion, and consent.

---

## 1. No Central Data Collection by Oniverse

Oniverse does **not** require account registration, email addresses, or phone numbers, and does **not** collect, store, or sell personal communications, telemetry, analytics, crash logs, or user profiles on Oniverse-controlled servers.

---

## 2. Local Data Persistence on Your Device

To operate without central servers, Onicord stores application state locally on your device inside your user data directory:

- **Cryptographic Identity (`app_config.db`):** A persistent 32-byte Ed25519 key pair (used to authenticate P2P Noise XX connections, sign governance actions, derive X25519 DM keys, and generate your Key Fingerprint and 60-digit Safety Number) plus Trust On First Use (TOFU) pinned keys for peers you interact with.
- **Messages, Rooms, and Profiles (SQLite WAL):** Room metadata, channels, forum threads, roles, bans/kicks, server profiles, Direct Messages, and chat history are persisted locally in SQLite databases.
- **Media and Attachments (Content-Addressed Storage):** Shared images, files, stickers, avatars, and server banners are stored locally in SHA-256 content-addressed storage (`CAS`).
- **Preferences and Queues:** Audio/video settings, theme preferences, plugin settings, STUN/TURN configuration, and unread queues (including `headlessUnreadQueue` in Headless Node Mode).
- **Encrypted Exports:** User-initiated vault backups (`.onibackup`) and addon/pack archives (`.onipkg`) created via SQLite atomic backups.

All locally stored databases and files remain under your physical control on your device.

---

## 3. Peer Discovery, Network Transmission, and IP Address Disclosure

Because Onicord is serverless, communicating with other users involves direct peer-to-peer networking:

- **IP Address Visibility to Peers:** By default, direct P2P data streams (Hyperswarm DHT hole-punching, authenticated Noise TCP links) and WebRTC voice/video/screen-share connections expose your public IP address (and, when on a verified local network socket with Always Relay disabled, local LAN IP hints) to the peers connected in the same room or call.
- **Always Relay (TURN-Only) IP Privacy Option:** To hide your IP address during WebRTC voice and video calls, you can configure custom STUN/TURN servers in **Settings** and enable **Always Relay (`alwaysRelayVoice`)**. This enforces `iceTransportPolicy: 'relay'` and suppresses local LAN IP advertisements so WebRTC media routes strictly through your chosen TURN relay (at the cost of slightly higher latency and reliance on that relay operator).
- **End-to-End & Transport Encryption:**
  - **Transport:** Hyperswarm SecretStreams and Direct TCP connections perform Noise XX handshakes bound to each peer's Ed25519 identity key.
  - **Rooms (`[E2EE2]:`):** Messages and room payloads are encrypted using rotating per-epoch HKDF-SHA256 + AES-256-GCM keys (`keyRing`), separate from the 256-bit DHT routing topic.
  - **Direct Messages (`[E2EE-DM]:`):** 1-on-1 DMs are encrypted pairwise using X25519 ECDH + HKDF-SHA256 + AES-256-GCM so unrelated peers cannot decrypt them.
  - **Private Room Intersection:** Onicord never broadcasts plaintext lists of your private rooms; shared rooms are verified using nonced HMAC-SHA256 challenges.
- **Public Discover Swarm:** If you choose to browse or publish a community in Public Discover, that activity occurs on an isolated ephemeral DHT swarm (`__ONICORD_GLOBAL_DISCOVER_V1__`) separated from private rooms. Only the public room listing metadata you explicitly publish (room name, description, tags/category, member count, icon/banner) is shared on that swarm.

---

## 4. Optional Relays and Third-Party Services / Processors

While Oniverse operates no central backend, certain optional or infrastructure features interact with external endpoints:

- **DHT Bootstrap Nodes:** Initial peer discovery uses the public Holepunch / Hyperswarm DHT network, which observes peer IP addresses and hashed 256-bit discovery topics (never plaintext room names or secrets) necessary for NAT traversal.
- **User-Configured STUN/TURN Relays:** If you configure custom STUN or TURN servers, those servers will observe your IP address and, for TURN, relay encrypted WebRTC packets according to that provider's privacy policy.
- **Optional External Media & Integrations:** Features you explicitly invoke—such as Watch Party video links, embedded `yt-dlp` Jukebox playback, P2P torrent/magnet cinema, custom webhooks, RSS feed ingress, or community `.onipkg` addons/stickers/emojis—connect directly from your device to those third-party URLs, trackers, or peers.
- **Application Updates:** Checking for or downloading application updates connects to GitHub Releases (`github.com/OniverseDesign/onicord`).

---

## 5. Data Retention and Deletion

- **Self-Destructing (Ephemeral) Messages:** Channels or messages configured with ephemeral timers are automatically purged according to the configured TTL.
- **Local Deletion:** You can delete messages, leave rooms, clear attachments, revoke invites, or delete your entire Onicord profile/database folder (`%APPDATA%\onicord` on Windows, `~/.config/onicord` on Linux, `~/Library/Application Support/onicord` on macOS) at any time.
- **Decentralized Limitation:** Because Onicord is peer-to-peer with no central server, messages, files, or metadata already synchronized to another peer's device reside on that peer's local storage. Deleting data locally or sending a delete/ban governance event removes it from your device and instructs compliant peers to remove it, but Oniverse cannot forcibly erase data stored offline or independently retained by third-party peers.

---

## 6. Consent, Permissions, and Diagnostics

- **Voluntary Use & System Permissions:** Onicord only accesses your microphone, camera, screen capture, or local network firewall when you grant permission through your operating system and initiate a call, stream, or P2P session.
- **Remote Diagnostic Consent:** If a connected peer requests diagnostic telemetry (`diag-request`), Onicord displays an interactive consent modal requiring your explicit approval before any diagnostic data is shared.
- **Safety Verification:** You can inspect any peer's Ed25519 Key Fingerprint and 60-digit Safety Number at any time and will receive a TOFU warning if a peer's cryptographic identity changes.

---

## 7. Contact

For privacy questions, data-handling inquiries, or security reports, please contact:

- **Email:** `oniverse.dsg@gmail.com`
- **Issue Tracker:** [https://github.com/OniverseDesign/onicord/issues](https://github.com/OniverseDesign/onicord/issues)
- **Terms & Moderation Policy:** [TERMS.md](TERMS.md)

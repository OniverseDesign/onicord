# Onicord Terms of Use, Content Guidelines & Moderation Policy

**Effective Date:** December 13, 2026  
**Product:** Onicord Desktop Application (`Oniverse.Onicord`)  
**Publisher:** Oniverse ([https://github.com/OniverseDesign](https://github.com/OniverseDesign))  
**Contact:** `oniverse.dsg@gmail.com`

By installing or using Onicord, you agree to these Terms of Use and Content Guidelines. Because Onicord enables users to exchange peer-visible chat messages, files, stickers, custom emojis, voice/video streams, and community addons, this document also explains the reporting, moderation, removal, and disablement mechanisms available in the software and its ecosystem.

---

## 1. Software License and Terms of Use

- **Open-Source License:** Onicord is free, open-source software licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** (see [LICENSE](LICENSE)).
- **As-Is Software:** Onicord is provided "AS IS", without warranties of any kind, express or implied. You are solely responsible for your compliance with applicable local, national, and international laws when using the software.
- **Third-Party Integrations:** Optional features such as custom STUN/TURN relays, Watch Party URLs, torrents/magnets, webhooks, RSS feeds, and third-party `.onipkg` plugins/packs are used at your own discretion and subject to their respective terms.

---

## 2. Public Content Guidelines

Users exchanging peer-visible chat, files, media streams, stickers, custom emojis, or public room listings must **not** distribute or engage in:

1. **Illegal Content or Exploitation:** Child Sexual Abuse Material (CSAM), non-consensual sexual content, human trafficking, terrorism promotion, or any content illegal under applicable law.
2. **Harassment, Threats, and Abuse:** Credible threats of violence, doxxing (sharing private personal or IP information maliciously), stalking, or targeted harassment.
3. **Malware and Security Abuse:** Distributing malware, spyware, ransomware, phishing links, credential harvesters, or exploiting vulnerabilities against other peers.
4. **Intellectual Property Infringement:** Unauthorized distribution of copyrighted works or trademarks without permission from the rights holder.
5. **Spam and Network Disruption:** Automated flooding, Denial-of-Service (DoS) attacks against peers or the DHT, or deceptive impersonation of other users or communities.

---

## 3. Decentralized Community Responsibility

Onicord is serverless: Oniverse does **not** host user rooms, run central chat servers, or have administrative keys to private P2P rooms. **Room Owners, Creators, and designated Administrators** are responsible for moderating their own communities, enforcing these Content Guidelines, and managing access to their rooms.

---

## 4. Moderation, Removal, and Disablement Mechanisms

Onicord includes built-in cryptographic and client-side mechanisms to moderate, remove, and disable abusive users or content:

### A. Room & Channel Governance (Owner / Creator / Admin)
- **Hierarchical Roles & Permissions:** Server Owners and Creators hold full governance authority and can assign granular role permissions (`admin`, `manage_channels`, `send_messages`, `view_advanced_settings`, and per-channel `allowedRoles` for private channels).
- **Cryptographic Signatures:** Room metadata, channel updates, role assignments, and peer evictions (`evict`) are signed with the Owner/Admin's Ed25519 key and verified by compliant peers.
- **Content Removal & Ephemeral Controls:** Authorized moderators and message authors can delete messages and channels, configure ephemeral self-destructing message timers, and mark channels as **NSFW (+18)** to enforce age-appropriate safeguards and visual gating.

### B. Member Enforcement & Access Revocation
- **Kick and Ban with Automatic Key Rotation:** Moderators can kick or permanently ban abusive peers from a room. Banning a user triggers **automatic cryptographic epoch key rotation (`keyRing` / `[E2EE2:e<N>]:`)**, cryptographically revoking the banned user's ability to decrypt future messages, media, or sync payloads while preserving seamless continuity for authorized members.
- **Admission & Invite Controls:** Rooms support **"Knock to Join"** approval queues for public/discoverable communities and single active **Ed25519-signed time-limited invites (`CODE#I:<inviteSecret>`)** (`30m`, `1h`, `6h`, `24h`, `7d`, or permanent) that can be revoked immediately by administrators.
- **Voice Moderation & Rate Limiting:** Moderators can mute, deafen, or move participants across voice/AFK channels, and each client enforces token-bucket P2P packet rate limits across `sync`, `chat`, `file`, `draw`, and `general` channels to block flood abuse.

### C. Individual User Controls (Block, Mute, Leave & Disable)
- **Peer Blocking & Muting:** Any user can locally block or mute abusive peers, hiding their messages and disabling their incoming audio/video streams on that user's device.
- **Disablement & Exit:** Users can leave any room at any time, disable Public Discover participation, disable optional plugins/addons, or remove local room data and caches completely.

---

## 5. Reporting Violations and Ecosystem Takedowns

### A. Reporting In-Room Abuse
- For abuse inside a P2P community, report the offending user or message directly to the **Server Owner or Room Administrators**, who hold the cryptographic keys to delete content, revoke invites, and ban the user with key rotation.
- For immediate personal protection, block the peer locally and leave the room if moderators fail to act.

### B. Reporting Abuse or Malicious Content in Official Oniverse Repositories
Oniverse maintains official public repositories for the client and ecosystem packs (`OniverseDesign/onicord`, `OniverseDesign/onicord-addons`, `OniverseDesign/onicord-stickers`, and `OniverseDesign/onicord-emojis`). If you encounter malicious `.onipkg` addons, abusive sticker/emoji packs, copyright violations, or security vulnerabilities in official Oniverse-hosted repositories:

- **Abuse / Content Removal Reports:** Email `oniverse.dsg@gmail.com` with `[ABUSE REPORT]` in the subject line, or open a report at [https://github.com/OniverseDesign/onicord/issues](https://github.com/OniverseDesign/onicord/issues). Verified violations in official repositories will be **removed and disabled** promptly.
- **Security Vulnerabilities:** Do **not** disclose vulnerabilities publicly. Use GitHub Private Vulnerability Reporting on the **Security** tab of `OniverseDesign/onicord` or email `oniverse.dsg@gmail.com` with `[SECURITY] Vulnerability Report - Onicord` (see [.github/SECURITY.md](.github/SECURITY.md)).

---

## 6. Contact

- **Publisher:** Oniverse
- **Email:** `oniverse.dsg@gmail.com`
- **Repository:** [https://github.com/OniverseDesign/onicord](https://github.com/OniverseDesign/onicord)
- **Privacy Policy:** [PRIVACY.md](PRIVACY.md)

const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { StringDecoder } = require("string_decoder");
const serverService = require("./serverService.cjs");
const { tMain } = require("./i18nMain.cjs");

// =========================================================================
// SECURITY LIMITS & CONSTANTS
// =========================================================================
const MAX_CACHED_SERVERS = 300;
const MAX_PENDING_REQUESTS_PER_SERVER = 25;
const KNOCK_RATE_LIMIT_MS = 2 * 60 * 1000; // 2 minutes between knocks from same applicant
const KNOCK_PENDING_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours TTL for outgoing knock approvals
const ANNOUNCE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const REVOCATION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days (outlives 7-day ANNOUNCE_EXPIRY_MS)
const MAX_REVOCATIONS = 500;
const MAX_REVOCATIONS_PER_SYNC = 15;
const CLOCK_SKEW_ALLOWANCE_MS = 5 * 60 * 1000;
const HEAL_REPLY_COOLDOWN_MS = 30 * 1000;
const TOAST_THROTTLE_MS = 4000; // 4 seconds between knock toasts to prevent UI freeze
const MAX_DISCOVER_BUFFER_BYTES = 16 * 1024 * 1024; // 16 MB buffer limit to accommodate uncompressed 8 MB banners in JSON
const DISCOVER_RATE_CAPACITY = 40;
const DISCOVER_RATE_REFILL_PER_SEC = 20;

const ALLOWED_DISCOVER_TYPES = new Set([
  "onicord:discover-request",
  "onicord:discover-req",
  "onicord:discover-res",
  "onicord:discover-announce",
  "onicord:discover-unannounce",
  "onicord:knock-request",
  "onicord:knock-req",
  "onicord:knock-approved",
  "onicord:knock-rejected",
]);

const LIMITS = {
  name: 60,
  description: 300,
  category: 30,
  tag: 25,
  maxTags: 8,
  roomCode: 32,
  applicantName: 32,
  knockMessage: 150,
  avatarOrBanner: 8 * 1024 * 1024, // 8 MB max to allow high-res base64 banners/avatars
};

function sanitizeString(str, maxLength, fallback = "") {
  if (typeof str !== "string") return fallback;
  // Strip control characters (except common whitespace) and trim
  // eslint-disable-next-line no-control-regex
  const clean = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim();
  return clean.slice(0, maxLength);
}

function sanitizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  return tags
    .filter((t) => typeof t === "string" && t.trim().length > 0)
    .slice(0, LIMITS.maxTags)
    .map((t) => sanitizeString(t.replace(/^#/, ""), LIMITS.tag))
    .filter(Boolean);
}

function sanitizeImage(img) {
  if (typeof img !== "string") return null;
  const trimmed = img.trim();
  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("onicord-media://") ||
    trimmed.startsWith("data:image/")
  ) {
    if (trimmed.length <= LIMITS.avatarOrBanner) {
      if (trimmed.startsWith("data:image/")) {
        try {
          const udp = global.discoverService?._getUserDataPath?.() || app?.getPath?.("userData");
          if (udp) {
            const { CasStore } = require("../storage/casStore.cjs");
            return CasStore.getInstance(udp).storeDataUri(trimmed);
          }
        } catch {}
      }
      return trimmed;
    }
  }
  return null;
}

class DiscoverService {
  constructor() {
    global.discoverService = this;
    this.cacheFile = null;
    this.userDataPathOverride = null;
    this.discoveredServers = new Map(); // roomCode -> serverMeta
    this.revokedServers = new Map(); // revocationKey -> { roomCode, ownerPublicKey, signature, unannouncedAt }
    this._healReplyTimestamps = new Map(); // `${peerId}:${roomCode}` -> timestamp
    this.knockRateLimits = new Map(); // applicantId -> timestamp
    this.pendingOutgoingKnocks = new Map(); // roomCode -> { requestedAt, announcerPeerId }
    this.discoverSwarm = null;
    this.discoverPeers = new Map(); // peerId -> { id, socket, decoder, rateTokens, rateLastRefill, rateDropCount, rateWindowStart }
    this._discoverBuffers = new Map();
    this.lastToastNotification = 0;
    this.saveTimeout = null;
    this.announceInterval = null;
    this.cleanupInterval = null;
    this.isInitialized = false;
  }

  _normalizePublicKey(pub) {
    if (typeof pub !== "string") return null;
    const trimmed = pub.trim().toLowerCase();
    return /^[0-9a-f]{64}$/.test(trimmed) ? trimmed : null;
  }

  _revocationKey(roomCode, ownerPublicKey = null) {
    const normPub = this._normalizePublicKey(ownerPublicKey);
    return `${String(roomCode || "").toUpperCase().trim()}:${normPub || "__local__"}`;
  }

  _pruneRevocations() {
    const now = Date.now();
    for (const [key, rev] of this.revokedServers.entries()) {
      if (!rev || !rev.unannouncedAt || now - rev.unannouncedAt >= REVOCATION_TTL_MS) {
        this.revokedServers.delete(key);
      }
    }
  }

  _findMatchingRevocation(roomCode, ownerPublicKey = null) {
    this._pruneRevocations();
    const code = String(roomCode || "").toUpperCase().trim();
    if (!code) return null;
    const normPub = this._normalizePublicKey(ownerPublicKey);
    if (normPub) {
      const exact = this.revokedServers.get(`${code}:${normPub}`);
      if (exact) return exact;
    }
    return this.revokedServers.get(`${code}:__local__`) || null;
  }

  _recordRevocation({ roomCode, ownerPublicKey = null, signature = null, unannouncedAt = Date.now() }) {
    this._pruneRevocations();
    const code = String(roomCode || "").toUpperCase().trim();
    if (!code) return null;
    const normPub = this._normalizePublicKey(ownerPublicKey);
    const key = this._revocationKey(code, normPub);
    const existing = this.revokedServers.get(key);
    const ts = Number(unannouncedAt) || Date.now();
    const merged = {
      roomCode: code,
      ownerPublicKey: normPub,
      signature: signature || existing?.signature || null,
      unannouncedAt: existing ? Math.max(existing.unannouncedAt || 0, ts) : ts,
    };
    this.revokedServers.set(key, merged);

    if (this.revokedServers.size > MAX_REVOCATIONS) {
      const oldest = Array.from(this.revokedServers.entries()).sort(
        (a, b) => (a[1]?.unannouncedAt || 0) - (b[1]?.unannouncedAt || 0)
      );
      const excess = this.revokedServers.size - MAX_REVOCATIONS;
      for (let i = 0; i < excess; i++) {
        this.revokedServers.delete(oldest[i][0]);
      }
    }
    return merged;
  }

  _getLocalOwnerIdentity() {
    try {
      let kp = null;
      if (this.userDataPathOverride) {
        if (global.roomManager?.p2pService?.swarm?.keyPair) {
          kp = global.roomManager.p2pService.swarm.keyPair;
        } else {
          const SecretStream = require("@hyperswarm/secret-stream");
          const { DbManager } = require("../storage/dbManager.cjs");
          const db = DbManager.getInstance(this.userDataPathOverride).getGlobalDb("app_config");
          const row = db.prepare("SELECT value_json FROM app_settings WHERE key = ?").get("p2p_node_seed");
          let seedBuf = null;
          if (row?.value_json) {
            const parsed = JSON.parse(row.value_json);
            if (parsed?.seedHex) seedBuf = Buffer.from(parsed.seedHex, "hex");
          }
          if (!seedBuf) {
            seedBuf = crypto.randomBytes(32);
            db.prepare("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(
              "p2p_node_seed",
              JSON.stringify({ seedHex: seedBuf.toString("hex") }),
              Date.now()
            );
          }
          kp = SecretStream.keyPair(seedBuf);
        }
      } else {
        kp = serverService._getLocalKeyPair();
      }
      const publicKeyHex = kp?.publicKey
        ? this._normalizePublicKey(Buffer.from(kp.publicKey).toString("hex"))
        : null;
      return { keyPair: kp || null, publicKeyHex };
    } catch {
      return { keyPair: null, publicKeyHex: null };
    }
  }

  _sendRevocationToPeer(peerId, rev, { respectCooldown = false } = {}) {
    if (!peerId || !rev?.roomCode) return;
    const cooldownKey = `${peerId}:${rev.roomCode}`;
    const now = Date.now();
    if (respectCooldown) {
      const lastSent = this._healReplyTimestamps.get(cooldownKey) || 0;
      if (now - lastSent < HEAL_REPLY_COOLDOWN_MS) return;
    }
    this._healReplyTimestamps.set(cooldownKey, now);
    this._sendDiscoverToPeer(peerId, "onicord:discover-unannounce", {
      roomCode: rev.roomCode,
      ...(rev.ownerPublicKey ? { ownerPublicKey: rev.ownerPublicKey } : {}),
      ...(rev.signature ? { signature: rev.signature } : {}),
      unannouncedAt: rev.unannouncedAt,
    });
  }

  _getUserDataPath() {
    if (this.userDataPathOverride) return this.userDataPathOverride;
    try {
      return app?.getPath?.("userData") || null;
    } catch {
      return null;
    }
  }

  _getDiscoverDb() {
    const userDataPath = this._getUserDataPath();
    if (!userDataPath) return null;
    const { DbManager } = require("../storage/dbManager.cjs");
    return DbManager.getInstance(userDataPath).getGlobalDb("discover");
  }

  _loadCache() {
    try {
      const db = this._getDiscoverDb();
      if (!db) return;
      const now = Date.now();
      try {
        const revRows = db.prepare("SELECT * FROM discover_revocations").all();
        for (const r of revRows) {
          if (r.room_code && r.unannounced_at && now - r.unannounced_at < REVOCATION_TTL_MS) {
            const code = String(r.room_code).toUpperCase().trim();
            const normPub = this._normalizePublicKey(r.owner_public_key);
            const key = r.revocation_key || this._revocationKey(code, normPub);
            this.revokedServers.set(key, {
              roomCode: code,
              ownerPublicKey: normPub,
              signature: r.signature || null,
              unannouncedAt: Number(r.unannounced_at),
            });
          }
        }
      } catch (_) {}

      const rows = db.prepare("SELECT * FROM discovered_servers").all();
      for (const r of rows) {
        if (!r.room_code) continue;
        const extra = r.extra_json ? JSON.parse(r.extra_json) : {};
        const announcedAt = Number(extra.announcedAt || r.last_seen_at) || 0;
        if (!announcedAt || now - announcedAt >= ANNOUNCE_EXPIRY_MS) continue;
        const code = String(r.room_code).toUpperCase().trim();
        const rev = this._findMatchingRevocation(code, extra.ownerPublicKey);
        if (rev && rev.unannouncedAt >= announcedAt) continue;
        this.discoveredServers.set(code, {
          ...extra,
          roomCode: code,
          name: r.name,
          description: r.description || "",
          category: r.category || "General",
          tags: r.tags_json ? JSON.parse(r.tags_json) : [],
          memberCount: r.member_count || 1,
          icon: r.icon_ref || null,
          banner: r.banner_ref || null,
          announcedAt,
          lastSeen: announcedAt,
        });
      }
    } catch (err) {
      console.warn("[DiscoverService] Error leyendo caché local en discover.db:", err.message);
    }
  }

  _saveCacheSync() {
    try {
      const db = this._getDiscoverDb();
      if (!db) return;
      this._pruneRevocations();
      const list = Array.from(this.discoveredServers.values());
      const revList = Array.from(this.revokedServers.entries());
      const tx = db.transaction((items, revocations) => {
        db.prepare("DELETE FROM discovered_servers").run();
        const insert = db.prepare(`
          INSERT OR REPLACE INTO discovered_servers (
            room_code, name, description, category, language,
            member_count, online_count, icon_ref, banner_ref,
            tags_json, extra_json, last_seen_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
        `);
        for (const srv of items) {
          if (!srv?.roomCode) continue;
          const ts = Number(srv.announcedAt || srv.lastSeen) || Date.now();
          insert.run(
            String(srv.roomCode).toUpperCase().trim(),
            String(srv.name || srv.roomCode),
            srv.description || "",
            srv.category || "General",
            srv.language || "es",
            Number(srv.memberCount) || 1,
            srv.icon || null,
            srv.banner || null,
            JSON.stringify(srv.tags || []),
            JSON.stringify({ ...srv, announcedAt: ts, lastSeen: ts }),
            ts
          );
        }

        try {
          db.prepare("DELETE FROM discover_revocations").run();
          const insertRev = db.prepare(`
            INSERT OR REPLACE INTO discover_revocations (
              revocation_key, room_code, owner_public_key, signature, unannounced_at
            ) VALUES (?, ?, ?, ?, ?)
          `);
          for (const [revKey, rev] of revocations) {
            if (!rev?.roomCode || !rev?.unannouncedAt) continue;
            insertRev.run(
              revKey,
              String(rev.roomCode).toUpperCase().trim(),
              rev.ownerPublicKey || null,
              rev.signature || null,
              Number(rev.unannouncedAt)
            );
          }
        } catch (_) {}
      });
      tx(list, revList);
    } catch (err) {
      console.warn("[DiscoverService] Error guardando caché local en discover.db:", err.message);
    }
  }

  _saveCacheDebounced() {
    if (this.saveTimeout) return;
    this.saveTimeout = setTimeout(() => {
      this.saveTimeout = null;
      this._saveCacheSync();
    }, 3000);
  }

  _broadcast(channel, data) {
    try {
      const wins = BrowserWindow?.getAllWindows?.() || [];
      for (const win of wins) {
        if (win && !win.isDestroyed()) {
          win.webContents.send(channel, data);
        }
      }
    } catch {}
  }

  async ensureDiscoverSwarm() {
    if (this.discoverSwarm) return this.discoverSwarm;
    try {
      const Hyperswarm = require("hyperswarm");
      const swarm = new Hyperswarm({ maxPeers: 32 }); // Ephemeral identity isolated from room swarm
      swarm.on("connection", (socket, peerInfo) => this._handleDiscoverConnection(socket, peerInfo));
      const globalDiscoverTopic = crypto
        .createHash("sha256")
        .update("__ONICORD_GLOBAL_DISCOVER_V1__")
        .digest();
      swarm.join(globalDiscoverTopic, { server: true, client: true });
      this.discoverSwarm = swarm;
      return swarm;
    } catch (err) {
      console.warn("[DiscoverService] No se pudo iniciar discoverSwarm aislado:", err.message);
      return null;
    }
  }

  _handleDiscoverConnection(socket, peerInfo) {
    const b4a = require("b4a");
    const peerId = peerInfo?.publicKey
      ? b4a.toString(peerInfo.publicKey, "hex")
      : `ephem_${crypto.randomBytes(8).toString("hex")}`;

    if (this.discoverPeers.has(peerId)) {
      try {
        socket.destroy();
      } catch {}
      return;
    }

    const peer = {
      id: peerId,
      socket,
      decoder: new StringDecoder("utf8"),
      rateTokens: DISCOVER_RATE_CAPACITY,
      rateLastRefill: Date.now(),
      rateDropCount: 0,
      rateWindowStart: Date.now(),
      lastActivity: Date.now(),
    };

    this.discoverPeers.set(peerId, peer);
    this._discoverBuffers.set(peerId, "");

    socket.on("data", (chunk) => this._onDiscoverData(peerId, chunk));
    socket.on("error", () => {});
    socket.on("close", () => this._removeDiscoverPeer(peerId));

    this.syncAndAnnounceLocalServers(peerId).catch(() => {});
  }

  _removeDiscoverPeer(peerId) {
    const peer = this.discoverPeers.get(peerId);
    if (!peer) return;
    try {
      peer.decoder?.end();
    } catch {}
    try {
      peer.socket?.destroy();
    } catch {}
    this.discoverPeers.delete(peerId);
    this._discoverBuffers.delete(peerId);
  }

  _consumeDiscoverRateToken(peer) {
    const now = Date.now();
    const elapsedSec = Math.max(0, (now - peer.rateLastRefill) / 1000);
    peer.rateTokens = Math.min(
      DISCOVER_RATE_CAPACITY,
      peer.rateTokens + elapsedSec * DISCOVER_RATE_REFILL_PER_SEC
    );
    peer.rateLastRefill = now;

    if (peer.rateTokens >= 1) {
      peer.rateTokens -= 1;
      return true;
    }

    if (now - peer.rateWindowStart > 10000) {
      peer.rateWindowStart = now;
      peer.rateDropCount = 0;
    }
    peer.rateDropCount += 1;
    return false;
  }

  async _onDiscoverData(peerId, chunk) {
    const peer = this.discoverPeers.get(peerId);
    if (!peer) return;
    peer.lastActivity = Date.now();
    if (!peer.decoder) peer.decoder = new StringDecoder("utf8");

    const prev = this._discoverBuffers.get(peerId) || "";
    const decoded = Buffer.isBuffer(chunk) ? peer.decoder.write(chunk) : String(chunk);
    const combined = prev + decoded;

    if (combined.length > MAX_DISCOVER_BUFFER_BYTES) {
      console.warn(`[DiscoverService] Buffer overflow desde peer ${peerId}. Cerrando socket.`);
      this._removeDiscoverPeer(peerId);
      return;
    }

    const { decodeMessages } = require("../network/p2pService.cjs");
    const { messages, remaining } = decodeMessages(combined);
    this._discoverBuffers.set(peerId, remaining);

    for (const msg of messages) {
      if (!msg || typeof msg.type !== "string" || !ALLOWED_DISCOVER_TYPES.has(msg.type)) {
        // Strict parser: ignore any non-discover packet type completely
        continue;
      }
      if (!this._consumeDiscoverRateToken(peer)) {
        if (peer.rateDropCount > 50) {
          console.warn(`[DiscoverService] Flood sostenido de ${peerId}. Desconectando.`);
          this._removeDiscoverPeer(peerId);
          return;
        }
        continue;
      }
      await this._handleDiscoverMessage(peerId, msg.type, msg.payload);
    }
  }

  async _handleDiscoverMessage(peerId, type, payload) {
    if (type === "onicord:discover-request" || type === "onicord:discover-req") {
      await this.syncAndAnnounceLocalServers(peerId).catch(() => {});
      return;
    }
    if (type === "onicord:discover-res" && payload && Array.isArray(payload.servers)) {
      for (const srv of payload.servers.slice(0, 50)) {
        await this.handleIncomingAnnouncement(srv, false, peerId);
      }
      return;
    }
    if (type === "onicord:discover-announce" && payload) {
      await this.handleIncomingAnnouncement(payload, false, peerId);
      return;
    }
    if (type === "onicord:discover-unannounce" && payload) {
      await this.handleIncomingUnannounce(payload, peerId);
      return;
    }
    if ((type === "onicord:knock-request" || type === "onicord:knock-req") && payload) {
      await this.handleIncomingKnock(payload);
      return;
    }
    if (type === "onicord:knock-approved" && payload) {
      await this.handleKnockApproved(payload);
      return;
    }
    if (type === "onicord:knock-rejected" && payload) {
      await this.handleKnockRejected(payload);
      return;
    }
  }

  _sendDiscoverToPeer(peerId, type, payload) {
    const peer = this.discoverPeers.get(peerId);
    if (!peer?.socket || peer.socket.destroyed) return;
    try {
      const { encodeMessage, safeWriteSocket } = require("../network/p2pService.cjs");
      safeWriteSocket(peer.socket, encodeMessage(type, payload));
    } catch {}
  }

  _broadcastDiscover(type, payload) {
    if (this.discoverPeers.size === 0) return;
    try {
      const { encodeMessage, safeWriteSocket } = require("../network/p2pService.cjs");
      const encoded = encodeMessage(type, payload);
      for (const peer of this.discoverPeers.values()) {
        if (peer?.socket && !peer.socket.destroyed) {
          safeWriteSocket(peer.socket, encoded);
        }
      }
    } catch {}
  }

  _prunePendingOutgoingKnocks() {
    const now = Date.now();
    for (const [code, entry] of this.pendingOutgoingKnocks.entries()) {
      if (!entry || now - (entry.requestedAt || 0) > KNOCK_PENDING_TTL_MS) {
        this.pendingOutgoingKnocks.delete(code);
      }
    }
  }

  init() {
    if (this.isInitialized) return;
    this.isInitialized = true;
    this._loadCache();
    this.ensureDiscoverSwarm().catch(() => {});

    // Heartbeat: sync local public servers and broadcast discoveries every 60 seconds
    this.announceInterval = setInterval(() => {
      this.syncAndAnnounceLocalServers();
    }, 60000);

    // Periodic cleanup of dead or idle discover sockets (> 5 min inactivity)
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [peerId, peer] of this.discoverPeers.entries()) {
        if (!peer?.socket || peer.socket.destroyed || now - (peer.lastActivity || 0) > 5 * 60 * 1000) {
          this._removeDiscoverPeer(peerId);
        }
      }
    }, 60000);

    // Initial check right after startup
    setTimeout(() => {
      this.syncAndAnnounceLocalServers();
    }, 500);

    console.log("[DiscoverService] Servicio nativo de descubrimiento P2P inicializado con enjambre aislado.");
  }

  async stop() {
    if (this.announceInterval) {
      clearInterval(this.announceInterval);
      this.announceInterval = null;
    }
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
      this._saveCacheSync();
    }
    this._healReplyTimestamps.clear();
    for (const peerId of Array.from(this.discoverPeers.keys())) {
      this._removeDiscoverPeer(peerId);
    }
    this.discoverPeers.clear();
    this._discoverBuffers.clear();
    if (this.discoverSwarm) {
      const s = this.discoverSwarm;
      this.discoverSwarm = null;
      try {
        await s.destroy();
      } catch {}
    }
    this.isInitialized = false;
  }

  async unannounceServer(roomCode, options = {}) {
    const code = sanitizeString(roomCode || "", LIMITS.roomCode).toUpperCase();
    if (!code || !/^[A-Z0-9_-]+$/.test(code)) {
      return { success: false, error: tMain("discover.invalidCode") };
    }

    const existing = this.discoveredServers.get(code) || null;
    let localServer = null;
    try {
      const store = serverService.getServerStore();
      localServer = await store.getServerByRoomCode(code);
    } catch (_) {}

    const targetOwnerPubKey =
      this._normalizePublicKey(options.ownerPublicKey) ||
      this._normalizePublicKey(existing?.ownerPublicKey) ||
      this._normalizePublicKey(localServer?.ownerPublicKey);

    const { keyPair, publicKeyHex } = this._getLocalOwnerIdentity();
    const isLocalKeyOwner = Boolean(
      keyPair?.secretKey &&
      publicKeyHex &&
      (!targetOwnerPubKey || targetOwnerPubKey === publicKeyHex)
    );

    if (options.requireOwnership) {
      let hasLocalPerm = false;
      if (targetOwnerPubKey && publicKeyHex && targetOwnerPubKey === publicKeyHex) {
        hasLocalPerm = true;
      } else if (localServer) {
        try {
          const profileService = require("./profileService.cjs");
          const localUserId =
            profileService.activeProfile?.id ||
            global.roomManager?.profile?.id ||
            global.roomManager?.p2pService?.profile?.id ||
            null;
          const { RoomMetaStore, checkAdminPermission } = require("../p2p/roomMetaStore.cjs");
          const roomMetaStore =
            global.roomManager?.roomMetaStore ||
            (this._getUserDataPath() ? new RoomMetaStore(this._getUserDataPath()) : null);
          const meta = roomMetaStore ? await roomMetaStore.load(code).catch(() => null) : null;

          const isOwner = Boolean(
            localServer.isOwner ||
            (localUserId &&
              (localServer.ownerId === localUserId ||
                localServer.creatorId === localUserId ||
                localServer.creatorID === localUserId ||
                meta?.ownerId === localUserId ||
                meta?.creatorId === localUserId ||
                meta?.creatorID === localUserId))
          );

          let hasAdminOrManagePerm = false;
          if (localUserId && meta) {
            if (checkAdminPermission(meta, localUserId)) {
              hasAdminOrManagePerm = true;
            } else if (meta.roles && meta.userRoles?.[localUserId]) {
              const uRoles = meta.userRoles[localUserId];
              const roleIds = Array.isArray(uRoles) ? uRoles : [uRoles];
              for (const rId of roleIds) {
                const role = meta.roles.find((r) => r.id === rId);
                if (
                  role?.permissions &&
                  (role.permissions.admin === true || role.permissions.manage_server === true)
                ) {
                  hasAdminOrManagePerm = true;
                  break;
                }
              }
            }
          }
          hasLocalPerm = isOwner || hasAdminOrManagePerm;
        } catch (_) {}
      }

      if (!hasLocalPerm) {
        return {
          success: false,
          error: "Solo el propietario puede desactivar Discover en este servidor.",
        };
      }
    }

    const unannouncedAt = Date.now();
    const payload = { roomCode: code, unannouncedAt };
    let signature = null;
    let signedOwnerPubKey = targetOwnerPubKey;

    if (isLocalKeyOwner) {
      const cryptoService = require("./cryptoService.cjs");
      signature = cryptoService.signPayload({ action: "unannounce", roomCode: code }, keyPair.secretKey);
      signedOwnerPubKey = publicKeyHex;
      payload.signature = signature;
      payload.ownerPublicKey = publicKeyHex;
    } else if (!options.allowUnsignedFallback) {
      return { success: false, error: "No se pudo firmar la desactivación de Discover." };
    }

    this.discoveredServers.delete(code);
    this._recordRevocation({
      roomCode: code,
      ownerPublicKey: signedOwnerPubKey,
      signature,
      unannouncedAt,
    });

    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }
    this._saveCacheSync();

    await this.ensureDiscoverSwarm().catch(() => {});
    this._broadcastDiscover("onicord:discover-unannounce", payload);
    this._broadcast("plugins:discover-servers-updated", this.getDiscoveredServers());

    return { success: true, roomCode: code, signed: Boolean(signature) };
  }

  async syncAndAnnounceLocalServers(targetPeerId = null) {
    try {
      await this.ensureDiscoverSwarm();
      const allServers = await serverService.listServers();
      const { keyPair, publicKeyHex } = this._getLocalOwnerIdentity();
      const cryptoService = require("./cryptoService.cjs");
      const localSentCodes = new Set();

      for (const s of allServers) {
        const conf = s.discoverConfig;
        const code = s.roomCode ? String(s.roomCode).toUpperCase().trim() : null;
        if (!code) continue;

        if (conf?.enabled) {
          const accessMode = conf.accessMode === "approval" ? "approval" : "public";
          const announcedAt = Date.now();
          const resolvedOwnerPubKey =
            this._normalizePublicKey(s.ownerPublicKey) || (s.isOwner ? publicKeyHex : null);
          const srvMeta = {
            roomCode: code,
            name: s.name,
            icon: s.icon || null,
            banner: s.banner || null,
            description: conf.description || s.description || "",
            category: conf.category || "General",
            tags: Array.isArray(conf.tags) ? conf.tags : [],
            accessMode,
            memberCount: s.savedMembers ? Object.keys(s.savedMembers).length : 1,
            ownerPublicKey: resolvedOwnerPubKey,
            ...(accessMode === "public" && s.roomSecret ? { roomSecret: s.roomSecret } : {}),
            announcedAt,
            lastSeen: announcedAt,
          };

          if (keyPair?.secretKey && publicKeyHex && resolvedOwnerPubKey === publicKeyHex) {
            try {
              srvMeta.announceSignature = cryptoService.signPayload(
                { action: "announce", roomCode: code, announcedAt },
                keyPair.secretKey
              );
            } catch (_) {}
          }

          await this.handleIncomingAnnouncement(srvMeta, true);
          localSentCodes.add(code);

          if (targetPeerId) {
            this._sendDiscoverToPeer(targetPeerId, "onicord:discover-announce", srvMeta);
          } else {
            this._broadcastDiscover("onicord:discover-announce", srvMeta);
          }
        } else {
          // If discover is disabled, ensure the server is immediately removed from discovered servers & cache
          if (this.discoveredServers.has(code)) {
            await this.unannounceServer(code, {
              ownerPublicKey: s.ownerPublicKey || null,
              allowUnsignedFallback: true,
            });
          }
        }
      }

      const activeDiscovered = this.getDiscoveredServers();

      // If replying to a specific discover peer, send recent signed revocations first,
      // then batch cached discoveries in groups of 15 using existing onicord:discover-res
      if (targetPeerId) {
        this._pruneRevocations();
        const recentSignedRevocations = Array.from(this.revokedServers.values())
          .filter((rev) => rev && rev.signature)
          .sort((a, b) => (b.unannouncedAt || 0) - (a.unannouncedAt || 0))
          .slice(0, MAX_REVOCATIONS_PER_SYNC);
        for (const rev of recentSignedRevocations) {
          this._sendRevocationToPeer(targetPeerId, rev);
        }

        const cachedToSend = activeDiscovered.filter((srv) => !localSentCodes.has(srv.roomCode));
        const BATCH_SIZE = 15;
        for (let i = 0; i < cachedToSend.length; i += BATCH_SIZE) {
          const chunk = cachedToSend.slice(i, i + BATCH_SIZE);
          this._sendDiscoverToPeer(targetPeerId, "onicord:discover-res", { servers: chunk });
          if (i + BATCH_SIZE < cachedToSend.length) {
            await new Promise((r) => setTimeout(r, 40));
          }
        }
      }
    } catch (err) {
      console.error("[DiscoverService] Error sincronizando servidores locales:", err.message);
    }
  }

  requestPeerDiscoveries() {
    try {
      this.ensureDiscoverSwarm()
        .then(() => {
          this._broadcastDiscover("onicord:discover-request", { timestamp: Date.now() });
        })
        .catch(() => {});
    } catch (_) {}
  }

  async handleIncomingAnnouncement(serverMeta, isLocalOrigin = false, fromPeerId = null) {
    if (!serverMeta?.roomCode) return;

    const rawCode = sanitizeString(serverMeta.roomCode, LIMITS.roomCode).toUpperCase();
    // Validate roomCode: strictly alphanumeric and dashes
    if (!rawCode || !/^[A-Z0-9_-]+$/.test(rawCode)) return;

    const now = Date.now();
    const rawTs = Number(serverMeta.announcedAt || serverMeta.lastSeen || 0);
    const announcedAt = isLocalOrigin
      ? (rawTs > 0 ? rawTs : now)
      : (rawTs > 0 ? Math.min(rawTs, now + CLOCK_SKEW_ALLOWANCE_MS) : now);
    if (now - announcedAt >= ANNOUNCE_EXPIRY_MS) return;

    // Anti-Spoofing: If not from local origin, check if we OWN this server locally
    if (!isLocalOrigin) {
      try {
        const store = serverService.getServerStore();
        const localServer = await store.getServerByRoomCode(rawCode);
        if (localServer && localServer.isOwner) {
          if (!localServer.discoverConfig?.enabled && fromPeerId) {
            let rev = this._findMatchingRevocation(rawCode, localServer.ownerPublicKey);
            if (!rev?.signature) {
              await this.unannounceServer(rawCode, {
                ownerPublicKey: localServer.ownerPublicKey || null,
                allowUnsignedFallback: false,
              }).catch(() => {});
              rev = this._findMatchingRevocation(rawCode, localServer.ownerPublicKey);
            }
            if (rev?.signature) {
              this._sendRevocationToPeer(fromPeerId, rev, { respectCooldown: true });
            }
          }
          return;
        }
      } catch (_) {}
    }

    const existing = this.discoveredServers.get(rawCode);
    const incomingOwnerPubKey =
      this._normalizePublicKey(serverMeta.ownerPublicKey) || existing?.ownerPublicKey || null;

    let hasValidOwnerAnnounceSig = false;
    if (incomingOwnerPubKey && typeof serverMeta.announceSignature === "string") {
      try {
        const cryptoService = require("./cryptoService.cjs");
        hasValidOwnerAnnounceSig = cryptoService.verifyPayload(
          { action: "announce", roomCode: rawCode, announcedAt },
          serverMeta.announceSignature,
          incomingOwnerPubKey
        );
      } catch {}
    }

    const rev = this._findMatchingRevocation(rawCode, incomingOwnerPubKey);
    if (rev) {
      if (isLocalOrigin) {
        this.revokedServers.delete(this._revocationKey(rawCode, rev.ownerPublicKey));
      } else if (
        announcedAt > rev.unannouncedAt + 1000 &&
        (!rev.ownerPublicKey || hasValidOwnerAnnounceSig)
      ) {
        this.revokedServers.delete(this._revocationKey(rawCode, rev.ownerPublicKey));
      } else {
        if (fromPeerId && rev.signature) {
          this._sendRevocationToPeer(fromPeerId, rev, { respectCooldown: true });
        }
        return;
      }
    }

    if (!isLocalOrigin && existing) {
      const existingTs = Number(existing.announcedAt || existing.lastSeen || 0);
      if (announcedAt < existingTs) return;
    }

    const accessMode = serverMeta.accessMode === "approval" ? "approval" : "public";
    let safeRoomSecret = null;
    if (accessMode === "public" && typeof serverMeta.roomSecret === "string") {
      try {
        const cryptoService = require("./cryptoService.cjs");
        if (cryptoService.isValidRoomSecret(serverMeta.roomSecret)) {
          safeRoomSecret = serverMeta.roomSecret.trim();
        }
      } catch {}
    }

    // Sanitize all incoming fields strictly
    const sanitized = {
      roomCode: rawCode,
      name: sanitizeString(serverMeta.name, LIMITS.name, `Servidor ${rawCode}`),
      description: sanitizeString(serverMeta.description, LIMITS.description, ""),
      category: sanitizeString(serverMeta.category, LIMITS.category, "General"),
      tags: sanitizeTags(serverMeta.tags),
      accessMode,
      memberCount: Math.min(Math.max(1, parseInt(serverMeta.memberCount, 10) || 1), 1000000),
      icon: sanitizeImage(serverMeta.icon),
      banner: sanitizeImage(serverMeta.banner),
      announcerPeerId: isLocalOrigin ? "__local__" : (fromPeerId || existing?.announcerPeerId || null),
      ownerPublicKey: incomingOwnerPubKey,
      ...(hasValidOwnerAnnounceSig
        ? { announceSignature: serverMeta.announceSignature.trim().toLowerCase() }
        : isLocalOrigin && typeof serverMeta.announceSignature === "string"
        ? { announceSignature: serverMeta.announceSignature }
        : {}),
      ...(safeRoomSecret ? { roomSecret: safeRoomSecret } : {}),
      announcedAt,
      lastSeen: announcedAt,
    };

    // Cache Quota / LRU Eviction: prevent unbounded growth
    if (this.discoveredServers.size >= MAX_CACHED_SERVERS && !this.discoveredServers.has(rawCode)) {
      const entries = Array.from(this.discoveredServers.entries()).sort(
        (a, b) => (a[1].lastSeen || 0) - (b[1].lastSeen || 0)
      );
      const toRemove = entries.slice(0, 10);
      for (const [key] of toRemove) {
        this.discoveredServers.delete(key);
      }
    }

    this.discoveredServers.set(rawCode, sanitized);
    this._saveCacheDebounced();
    this._broadcast("plugins:discover-servers-updated", this.getDiscoveredServers());
  }

  async handleIncomingUnannounce(payload, fromPeerId = null) {
    if (!payload?.roomCode) return false;
    const rawCode = sanitizeString(payload.roomCode, LIMITS.roomCode).toUpperCase();
    if (!rawCode) return false;
    const payloadOwnerPub = this._normalizePublicKey(payload.ownerPublicKey);
    const existing = this.discoveredServers.get(rawCode) || null;
    const targetOwnerPub = existing?.ownerPublicKey || payloadOwnerPub;

    const matchesAnnouncer = Boolean(
      existing && fromPeerId && existing.announcerPeerId && fromPeerId === existing.announcerPeerId
    );
    let matchesOwnerSig = false;
    if (targetOwnerPub && typeof payload.signature === "string") {
      try {
        const cryptoService = require("./cryptoService.cjs");
        matchesOwnerSig = cryptoService.verifyPayload(
          { action: "unannounce", roomCode: rawCode },
          payload.signature,
          targetOwnerPub
        );
      } catch {}
    }

    if (!matchesAnnouncer && !matchesOwnerSig) {
      console.warn(
        `[DiscoverService] Rechazado discover-unannounce no autorizado para ${rawCode} desde ${fromPeerId || "unknown"}`
      );
      return false;
    }

    const unannouncedAt = Math.min(
      Number(payload.unannouncedAt) || Date.now(),
      Date.now() + CLOCK_SKEW_ALLOWANCE_MS
    );
    const prevRev = this._findMatchingRevocation(rawCode, targetOwnerPub);
    const cleanSig = matchesOwnerSig ? payload.signature.trim().toLowerCase() : null;

    this._recordRevocation({
      roomCode: rawCode,
      ownerPublicKey: matchesOwnerSig ? targetOwnerPub : (existing?.ownerPublicKey || null),
      signature: cleanSig,
      unannouncedAt,
    });

    if (existing) {
      this.discoveredServers.delete(rawCode);
      this._broadcast("plugins:discover-servers-updated", this.getDiscoveredServers());
    }
    this._saveCacheDebounced();

    if (
      matchesOwnerSig &&
      (!prevRev || !prevRev.signature || unannouncedAt > (prevRev.unannouncedAt || 0))
    ) {
      try {
        const { encodeMessage, safeWriteSocket } = require("../network/p2pService.cjs");
        const encoded = encodeMessage("onicord:discover-unannounce", {
          roomCode: rawCode,
          ownerPublicKey: targetOwnerPub,
          signature: cleanSig,
          unannouncedAt,
        });
        for (const [pId, peer] of this.discoverPeers.entries()) {
          if (pId !== fromPeerId && peer?.socket && !peer.socket.destroyed) {
            safeWriteSocket(peer.socket, encoded);
          }
        }
      } catch {}
    }

    return true;
  }

  getDiscoveredServers() {
    const now = Date.now();
    const list = [];
    let removedAny = false;
    for (const [code, srv] of this.discoveredServers.entries()) {
      const ts = Number(srv.announcedAt || srv.lastSeen || 0);
      if (ts && now - ts < ANNOUNCE_EXPIRY_MS) {
        list.push(srv);
      } else {
        this.discoveredServers.delete(code);
        removedAny = true;
      }
    }
    if (removedAny) {
      this._saveCacheDebounced();
    }
    return list;
  }

  async sendKnockRequest(payload) {
    if (!payload?.roomCode) return { success: false, error: tMain("discover.missingRoomCode") };

    const targetCode = sanitizeString(payload.roomCode, LIMITS.roomCode).toUpperCase();
    if (!targetCode) return { success: false, error: tMain("discover.invalidCode") };

    const sanitizedPayload = {
      type: "KNOCK_REQUEST",
      roomCode: targetCode,
      applicant: {
        id: sanitizeString(payload.applicant?.id, 64),
        nickname: sanitizeString(payload.applicant?.nickname || payload.applicant?.username, LIMITS.applicantName, tMain("discover.defaultApplicant")),
        avatar: sanitizeImage(payload.applicant?.avatar),
      },
      message: sanitizeString(payload.message, LIMITS.knockMessage, null),
      timestamp: Date.now(),
    };

    if (!sanitizedPayload.applicant.id) {
      return { success: false, error: tMain("discover.invalidUserIdentity") };
    }

    this._prunePendingOutgoingKnocks();
    const knownSrv = this.discoveredServers.get(targetCode);
    this.pendingOutgoingKnocks.set(targetCode, {
      requestedAt: Date.now(),
      announcerPeerId: knownSrv?.announcerPeerId || null,
    });

    const store = serverService.getServerStore();
    const localTarget = await store.getServerByRoomCode(targetCode);

    if (localTarget) {
      return await this.handleIncomingKnock(sanitizedPayload);
    }

    await this.ensureDiscoverSwarm();
    this._broadcastDiscover("onicord:knock-request", sanitizedPayload);

    return { success: true };
  }

  async handleKnockApproved(payload, roomManagerArg = null) {
    if (!payload?.roomCode) return false;
    const targetCode = sanitizeString(payload.roomCode, LIMITS.roomCode).toUpperCase();
    const roomManager = roomManagerArg || global.roomManager;
    let myProfile = roomManager?.profile || roomManager?.p2pService?.profile || null;
    if (!myProfile?.id) {
      try {
        const profileService = require("./profileService.cjs");
        myProfile = profileService.activeProfile || myProfile;
      } catch {}
    }
    const myId = myProfile?.id;
    if (!myId || payload.applicantId !== myId || !targetCode) return false;

    this._prunePendingOutgoingKnocks();
    const pending = this.pendingOutgoingKnocks.get(targetCode);
    if (!pending) {
      console.warn(`[DiscoverService] Ignorado knock-approved no solicitado para ${targetCode}`);
      return false;
    }
    this.pendingOutgoingKnocks.delete(targetCode);

    const serverName = payload.serverName || payload.serverData?.name || targetCode;
    const secretFromPayload =
      typeof payload.roomSecret === "string" && payload.roomSecret.trim() ? payload.roomSecret.trim() : null;
    try {
      await serverService.joinServer(targetCode, serverName, myProfile, secretFromPayload);
      roomManager?.connectToRoom(targetCode, false, myProfile, { isBackground: true }).catch(() => {});
    } catch (joinErr) {
      console.error("[DiscoverService] Error auto-joining approved server:", joinErr.message);
    }
    global.mainWindow?.webContents.send("plugins:show-toast", {
      title: tMain("discover.knockApprovedTitle"),
      message: tMain("discover.knockApprovedMsg", { server: serverName }),
      type: "success",
    });
    global.mainWindow?.webContents.send("discover:knock-status-changed", {
      roomCode: targetCode,
      status: "approved",
      serverName,
    });
    return true;
  }

  async handleKnockRejected(payload, roomManagerArg = null) {
    if (!payload?.roomCode) return false;
    const targetCode = sanitizeString(payload.roomCode, LIMITS.roomCode).toUpperCase();
    const roomManager = roomManagerArg || global.roomManager;
    let myProfile = roomManager?.profile || roomManager?.p2pService?.profile || null;
    if (!myProfile?.id) {
      try {
        const profileService = require("./profileService.cjs");
        myProfile = profileService.activeProfile || myProfile;
      } catch {}
    }
    const myId = myProfile?.id;
    if (!myId || payload.applicantId !== myId || !targetCode) return false;

    this._prunePendingOutgoingKnocks();
    const pending = this.pendingOutgoingKnocks.get(targetCode);
    if (!pending) {
      console.warn(`[DiscoverService] Ignorado knock-rejected no solicitado para ${targetCode}`);
      return false;
    }
    this.pendingOutgoingKnocks.delete(targetCode);

    global.mainWindow?.webContents.send("plugins:show-toast", {
      title: "Solicitud Rechazada",
      message: `Tu solicitud para unirte al servidor ${targetCode} fue rechazada.`,
      type: "warning",
    });
    global.mainWindow?.webContents.send("discover:knock-status-changed", {
      roomCode: targetCode,
      status: "rejected",
    });
    return true;
  }

  async handleIncomingKnock(payload) {
    const targetCode = sanitizeString(payload.roomCode || "", LIMITS.roomCode).toUpperCase();
    if (!targetCode) return { success: false, error: tMain("discover.invalidCode") };

    const applicantId = sanitizeString(payload.applicant?.id, 64);
    if (!applicantId) return { success: false, error: tMain("discover.invalidId") };

    try {
      const store = serverService.getServerStore();
      const server = await store.getServerByRoomCode(targetCode);
      if (!server) return { success: false, error: tMain("discover.serverNotFound") };

      // Verify that the local user is the server owner or has admin / manage_server permissions
      const profileService = require("./profileService.cjs");
      const localUserId =
        profileService.activeProfile?.id ||
        global.roomManager?.profile?.id ||
        global.roomManager?.p2pService?.profile?.id ||
        null;
      const { RoomMetaStore, checkAdminPermission } = require("../p2p/roomMetaStore.cjs");
      const roomMetaStore =
        global.roomManager?.roomMetaStore || new RoomMetaStore(this._getUserDataPath());
      const meta = await roomMetaStore.load(targetCode);

      const isOwner = Boolean(
        server.isOwner ||
        (localUserId &&
          (server.ownerId === localUserId ||
            server.creatorId === localUserId ||
            server.creatorID === localUserId ||
            meta?.ownerId === localUserId ||
            meta?.creatorId === localUserId ||
            meta?.creatorID === localUserId))
      );

      let hasAdminOrManagePerm = false;
      if (localUserId && meta) {
        if (checkAdminPermission(meta, localUserId)) {
          hasAdminOrManagePerm = true;
        } else if (meta.roles && meta.userRoles?.[localUserId]) {
          const uRoles = meta.userRoles[localUserId];
          const roleIds = Array.isArray(uRoles) ? uRoles : [uRoles];
          for (const rId of roleIds) {
            const role = meta.roles.find((r) => r.id === rId);
            if (
              role?.permissions &&
              (role.permissions.admin === true || role.permissions.manage_server === true)
            ) {
              hasAdminOrManagePerm = true;
              break;
            }
          }
        }
      }

      if (!isOwner && !hasAdminOrManagePerm) {
        return { success: false, ignored: true, error: tMain("discover.noAdminPerms") };
      }

      // Rate-limiting check: Prevent flooding per server + applicant
      const now = Date.now();
      const rateKey = `${targetCode}:${applicantId}`;
      const lastKnock = this.knockRateLimits.get(rateKey) || 0;
      if (now - lastKnock < KNOCK_RATE_LIMIT_MS) {
        console.warn(`[DiscoverService] Rate-limit activo: knock bloqueado para ${rateKey}`);
        return { success: false, error: tMain("discover.rateLimited") };
      }
      this.knockRateLimits.set(rateKey, now);

      const conf = server.discoverConfig || {
        enabled: true,
        accessMode: "approval",
        pendingRequests: [],
      };

      const existingRequests = Array.isArray(conf.pendingRequests) ? conf.pendingRequests : [];

      // Queue Cap Check: Prevent disk exhaustion DoS
      if (existingRequests.length >= MAX_PENDING_REQUESTS_PER_SERVER) {
        console.warn(`[DiscoverService] Servidor ${targetCode} tiene la cola de solicitudes llena (${MAX_PENDING_REQUESTS_PER_SERVER}).`);
        return { success: false, error: tMain("discover.queueFull") };
      }

      const alreadyPending = existingRequests.some((r) => r.applicant?.id === applicantId);
      if (alreadyPending) {
        return { success: true, message: tMain("discover.alreadyPending") };
      }

      const sanitizedApplicant = {
        id: applicantId,
        nickname: sanitizeString(payload.applicant?.nickname || payload.applicant?.username, LIMITS.applicantName, tMain("discover.defaultApplicant")),
        avatar: sanitizeImage(payload.applicant?.avatar),
      };

      const knockEntry = {
        applicant: sanitizedApplicant,
        message: sanitizeString(payload.message, LIMITS.knockMessage, null),
        timestamp: now,
      };

      const updatedRequests = [
        ...existingRequests,
        knockEntry,
      ];

      const updatedServer = await serverService.updateServer(
        server.id,
        {
          discoverConfig: {
            ...conf,
            pendingRequests: updatedRequests,
          },
        },
        global.roomManager
      );

      // Debounce toast notifications so admin's UI is not frozen by rapid notifications
      if (now - this.lastToastNotification > TOAST_THROTTLE_MS) {
        this.lastToastNotification = now;
        this._broadcast("plugins:show-toast", {
          titleKey: "discover.toastKnockTitle",
          messageKey: "discover.toastKnockMsg",
          messageParams: { applicant: sanitizedApplicant.nickname, server: server.name },
          type: "info",
        });
      }

      this._broadcast("discover:knock-received", {
        roomCode: targetCode,
        ...knockEntry,
      });
      this._broadcast("server:updated", updatedServer);
      return { success: true };
    } catch (err) {
      console.error("[DiscoverService] Error procesando knock entrante:", err.message);
      return { success: false, error: err.message };
    }
  }

  async approveKnock(roomCode, applicant) {
    const targetCode = sanitizeString(roomCode, LIMITS.roomCode).toUpperCase();
    const applicantId = sanitizeString(applicant?.id, 64);
    if (!targetCode || !applicantId) return { success: false, error: tMain("discover.invalidData") };

    try {
      const store = serverService.getServerStore();
      const server = await store.getServerByRoomCode(targetCode);
      if (!server) return { success: false, error: tMain("discover.serverNotFound") };

      const conf = server.discoverConfig || {};
      const currentPending = Array.isArray(conf.pendingRequests) ? conf.pendingRequests : [];
      const filteredPending = currentPending.filter((r) => r.applicant?.id !== applicantId);

      // Add applicant to server's savedMembers safely
      const savedMembers = { ...(server.savedMembers || {}) };
      savedMembers[applicantId] = {
        id: applicantId,
        nickname: sanitizeString(applicant.nickname || applicant.username, LIMITS.applicantName, tMain("discover.memberFallback")),
        avatar: sanitizeImage(applicant.avatar),
        joinedAt: Date.now(),
      };

      const updated = await serverService.updateServer(
        server.id,
        {
          savedMembers,
          discoverConfig: {
            ...conf,
            pendingRequests: filteredPending,
          },
        },
        global.roomManager
      );

      this._broadcast("server:updated", updated);

      await this.ensureDiscoverSwarm();
      this._broadcastDiscover("onicord:knock-approved", {
        roomCode: targetCode,
        applicantId: applicantId,
        serverName: sanitizeString(server.name, LIMITS.name),
        ...(server.roomSecret ? { roomSecret: server.roomSecret } : {}),
        timestamp: Date.now(),
      });

      return { success: true };
    } catch (err) {
      console.error("[DiscoverService] Error aprobando knock:", err.message);
      return { success: false, error: err.message };
    }
  }

  async rejectKnock(roomCode, applicant) {
    const targetCode = sanitizeString(roomCode, LIMITS.roomCode).toUpperCase();
    const applicantId = sanitizeString(applicant?.id, 64);
    if (!targetCode || !applicantId) return { success: false, error: tMain("discover.invalidData") };

    try {
      const store = serverService.getServerStore();
      const server = await store.getServerByRoomCode(targetCode);
      if (!server) return { success: false, error: tMain("discover.serverNotFound") };

      const conf = server.discoverConfig || {};
      const currentPending = Array.isArray(conf.pendingRequests) ? conf.pendingRequests : [];
      const filteredPending = currentPending.filter((r) => r.applicant?.id !== applicantId);

      const updated = await serverService.updateServer(
        server.id,
        {
          discoverConfig: {
            ...conf,
            pendingRequests: filteredPending,
          },
        },
        global.roomManager
      );

      this._broadcast("server:updated", updated);

      await this.ensureDiscoverSwarm();
      this._broadcastDiscover("onicord:knock-rejected", {
        roomCode: targetCode,
        applicantId: applicantId,
      });

      return { success: true };
    } catch (err) {
      console.error("[DiscoverService] Error rechazando knock:", err.message);
      return { success: false, error: err.message };
    }
  }
}

module.exports = new DiscoverService();

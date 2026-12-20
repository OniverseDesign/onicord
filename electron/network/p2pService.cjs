const Hyperswarm = require("hyperswarm");
const SecretStream = require("@hyperswarm/secret-stream");
const b4a = require("b4a");
const crypto = require("crypto");
const os = require("os");
const { StringDecoder } = require("string_decoder");
const telemetryService = require("../services/telemetryService.cjs");

const VIRTUAL_IFACE_PATTERN =
  /(vethernet|wsl|docker|virtualbox|vbox|vmware|vmnet|hyper-v|tailscale|zerotier|hamachi|radmin|loopback|utun|tun\d|tap\d|wg\d|bridge|br-|virbr|cni|flannel|kube)/i;

function isValidIPv4(ip) {
  if (typeof ip !== "string" || !ip) return false;
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255);
}

function getLocalIPs({ includeVirtual = false } = {}) {
  const interfaces = os.networkInterfaces();
  const physical = [];
  const virtual = [];
  for (const name of Object.keys(interfaces)) {
    const isVirtual = VIRTUAL_IFACE_PATTERN.test(name);
    for (const iface of interfaces[name]) {
      if (iface.family === "IPv4" && !iface.internal && isValidIPv4(iface.address)) {
        if (isVirtual) {
          virtual.push(iface.address);
        } else {
          physical.push(iface.address);
        }
      }
    }
  }
  if (includeVirtual) {
    return [...new Set([...physical, ...virtual])];
  }
  return physical.length > 0 ? [...new Set(physical)] : [...new Set(virtual)];
}

function ipToLong(ip) {
  return String(ip).split(".").reduce((acc, octet) => (acc << 8) + parseInt(octet, 10), 0) >>> 0;
}

function normalizeIP(ip) {
  if (!ip) return "";
  let s = String(ip).trim();
  const zoneIdx = s.indexOf("%");
  if (zoneIdx !== -1) s = s.slice(0, zoneIdx);
  if (s.toLowerCase().startsWith("::ffff:")) s = s.substring(7);
  if (s === "::1") return "127.0.0.1";
  return s;
}

function isPrivateIP(ip) {
  const clean = normalizeIP(ip);
  if (!clean) return false;
  if (clean === "127.0.0.1" || clean === "localhost") return true;
  if (isValidIPv4(clean)) {
    if (clean.startsWith("10.")) return true;
    if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(clean)) return true;
    if (clean.startsWith("192.168.")) return true;
    if (clean.startsWith("169.254.")) return true;
    return false;
  }
  // IPv6 link-local (fe80::/10) and unique local address (fc00::/7)
  if (/^fe[89ab][0-9a-f]:/i.test(clean)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(clean)) return true;
  return false;
}

function getIpv6Prefix64(ip) {
  if (typeof ip !== "string" || !ip.includes(":")) return null;
  const clean = normalizeIP(ip).toLowerCase();
  const [head, tail] = clean.split("::");
  const headParts = head ? head.split(":").filter(Boolean) : [];
  const tailParts = tail !== undefined ? tail.split(":").filter(Boolean) : [];
  const missing = 8 - (headParts.length + tailParts.length);
  if (missing < 0) return null;
  const full =
    tail !== undefined
      ? [...headParts, ...Array(missing).fill("0"), ...tailParts]
      : headParts;
  if (full.length !== 8) return null;
  return full.slice(0, 4).map((p) => p.padStart(4, "0")).join(":");
}

function isSameSubnet(ipA, ipB) {
  if (!ipA || !ipB) return false;

  const cleanA = normalizeIP(ipA);
  const cleanB = normalizeIP(ipB);
  if (!cleanA || !cleanB) return false;
  if (cleanA === cleanB) return true;
  if (cleanA === "127.0.0.1" && cleanB === "127.0.0.1") return true;

  // IPv6 link-local peers share the same L2 link
  const isV6LinkLocalA = /^fe[89ab][0-9a-f]:/i.test(cleanA);
  const isV6LinkLocalB = /^fe[89ab][0-9a-f]:/i.test(cleanB);
  if (isV6LinkLocalA && isV6LinkLocalB) return true;

  // IPv6 ULA or global LAN (/64 prefix match)
  if (cleanA.includes(":") && cleanB.includes(":")) {
    const prefixA = getIpv6Prefix64(cleanA);
    const prefixB = getIpv6Prefix64(cleanB);
    return Boolean(prefixA && prefixB && prefixA === prefixB);
  }

  if (!isValidIPv4(cleanA) || !isValidIPv4(cleanB)) {
    return false;
  }

  const interfaces = os.networkInterfaces();
  let netmask = "255.255.255.0"; // fallback

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === "IPv4" && (iface.address === cleanA || iface.address === cleanB)) {
        if (isValidIPv4(iface.netmask)) {
          netmask = iface.netmask;
        }
        break;
      }
    }
  }

  const longA = ipToLong(cleanA);
  const longB = ipToLong(cleanB);
  const longMask = ipToLong(netmask);

  return (longA & longMask) === (longB & longMask);
}

function extractSocketRemoteAddress(socket, peerInfo = null) {
  return normalizeIP(
    socket?.rawStream?.remoteHost ||
    socket?.rawStream?.remoteAddress ||
    socket?.remoteAddress ||
    socket?._handle?._peername?.address ||
    peerInfo?.remoteIP ||
    null
  );
}

function topicFromRoomCode(code) {
  const normalized = String(code).trim().toUpperCase();
  return crypto.createHash("sha256").update(normalized).digest();
}

function encodeMessage(type, payload) {
  let wirePayload = payload;
  try {
    const { app } = require("electron");
    if (app && typeof app.getPath === "function") {
      const { CasStore } = require("../storage/casStore.cjs");
      wirePayload = CasStore.getInstance(app.getPath("userData")).hydrateForNetwork(payload);
    }
  } catch {}
  return JSON.stringify({ type, payload: wirePayload }) + "\n";
}

function safeWriteSocket(socket, dataStr) {
  if (!socket || socket.destroyed) return;
  try {
    const CHUNK_SIZE = 2 * 1024 * 1024; // 2MB safe chunks to avoid V8/net.Socket 16MB atomic write limit
    const buf = Buffer.isBuffer(dataStr) ? dataStr : Buffer.from(String(dataStr), "utf8");
    if (buf.length <= CHUNK_SIZE) {
      socket.write(buf);
    } else {
      console.log(`[P2P Socket] Partitioning large payload (${buf.length} bytes) into ${Math.ceil(buf.length / CHUNK_SIZE)} safe chunks...`);
      for (let offset = 0; offset < buf.length; offset += CHUNK_SIZE) {
        if (socket.destroyed) break;
        const chunk = buf.subarray(offset, offset + CHUNK_SIZE);
        socket.write(chunk);
      }
    }
    telemetryService.recordNetworkBytes(buf.length);
  } catch (err) {
    console.error("[P2P Socket] safeWriteSocket error:", err.message);
  }
}

function decodeMessages(bufferStr) {
  const messages = [];
  const lines = bufferStr.split("\n");
  const remaining = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      messages.push(JSON.parse(line));
    } catch {
    }
  }
  return { messages, remaining };
}

const P2P_PROTOCOL_VERSION = 2;
const P2P_CAPABILITIES = [
  "hmac-rooms",
  "ed25519-meta",
  "e2ee2-room",
  "dm-ecdh",
  "cas-sha256",
  "key-epochs-v1",
  "expiring-invite-v1",
  "direct-tcp-upgrade-v1",
];

const RATE_LIMIT_CONFIGS = {
  sync: { capacity: 150, refillPerSec: 40 },
  chat: { capacity: 40, refillPerSec: 20 },
  file: { capacity: 400, refillPerSec: 250 },
  draw: { capacity: 120, refillPerSec: 60 },
  general: { capacity: 80, refillPerSec: 40 },
};

const RATE_TYPE_CATEGORY = {
  "sync-req": "sync",
  "sync-res": "sync",
  "invite-preview-req": "sync",
  "room-key-sync": "sync",
  "invite-redeem-req": "sync",
  "invite-redeem-res": "sync",
  "chat": "chat",
  "chat-delete": "chat",
  "typing-state": "chat",
  "chat-typing": "chat",
  "file-request-block": "file",
  "file-request": "file",
  "file-response-chunk": "file",
  "file-block-res": "file",
  "whiteboard-event": "draw",
  "sketch-draw": "draw",
  "voice-follow-request": "general",
  "voice-follow-accept": "general",
  "voice-follow-reject": "general",
  "voice-follow-leave": "general",
};

class P2PService {
  constructor({ userDataPath, ephemeral = false, onPeerJoined, onPeerLeft, onMessage, onPeerTransportChanged } = {}) {
    this.userDataPath = userDataPath || null;
    this.ephemeral = Boolean(ephemeral);
    this.swarm = null;
    this.peers = new Map();
    this._buffers = new Map();
    this.localPeerId = null;
    this.profile = null;
    this.roomCode = null;
    this.joinedRooms = new Set();
    this.roomDiscoveries = new Map();
    this.inviteDiscoveries = new Map();
    this.peerRooms = new Map(); // Map<peerId, Set<roomCode>>

    this.onPeerJoined = onPeerJoined;
    this.onPeerLeft = onPeerLeft;
    this.onMessage = onMessage;
    this.onPeerTransportChanged = onPeerTransportChanged;

    this.directConfig = null;
    this.directServer = null;
    this.directServerPort = null;
    this.directClientConnecting = false;
    this._directRetryCount = 0;
    this._directRetryTimer = null;
  }

  _getOrCreateNodeSeed() {
    try {
      if (this.ephemeral || !this.userDataPath) return null;
      const { DbManager } = require("../storage/dbManager.cjs");
      const db = DbManager.getInstance(this.userDataPath).getGlobalDb("app_config");
      const row = db.prepare("SELECT value_json FROM app_settings WHERE key = ?").get("p2p_node_seed");
      if (row && row.value_json) {
        const parsed = JSON.parse(row.value_json);
        if (parsed?.seedHex) {
          return Buffer.from(parsed.seedHex, "hex");
        }
      }
      const newSeed = crypto.randomBytes(32);
      const now = Date.now();
      db.prepare("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(
        "p2p_node_seed",
        JSON.stringify({ seedHex: newSeed.toString("hex") }),
        now
      );
      return newSeed;
    } catch (err) {
      console.warn("[P2P] Podría no persistirse la semilla P2P, usando clave efímera:", err.message);
      return null;
    }
  }

  _resolveLocalPeerId() {
    if (this.localPeerId) return this.localPeerId;
    if (this.swarm?.keyPair?.publicKey) {
      this.localPeerId = b4a.toString(this.swarm.keyPair.publicKey, "hex");
    } else {
      const kp = this.getKeyPair();
      if (kp?.publicKey) {
        this.localPeerId = b4a.toString(kp.publicKey, "hex");
      }
    }
    return this.localPeerId;
  }

  getKeyPair() {
    if (this.swarm?.keyPair?.secretKey && this.swarm?.keyPair?.publicKey) {
      return this.swarm.keyPair;
    }
    if (this._cachedKeyPair) return this._cachedKeyPair;
    const seed = this._getOrCreateNodeSeed();
    if (seed) {
      this._cachedKeyPair = SecretStream.keyPair(seed);
      return this._cachedKeyPair;
    }
    return null;
  }

  async ensureSwarm() {
    if (!this.swarm) {
      const swarmOpts = { maxPeers: this.ephemeral ? 16 : 64 };
      const seed = this.ephemeral ? null : this._getOrCreateNodeSeed();
      if (seed) {
        swarmOpts.seed = seed;
      }
      this.swarm = new Hyperswarm(swarmOpts);
      this.swarm.on("connection", (socket, peerInfo) => this._handleConnection(socket, peerInfo));
      this._resolveLocalPeerId();
    }
  }

  async joinRoom(roomCode, options = {}) {
    await this.ensureSwarm();
    const normalized = String(roomCode || "").trim().toUpperCase();
    if (!normalized) return null;

    const cryptoService = require("../services/cryptoService.cjs");
    const roomSecret =
      typeof options?.roomSecret === "string" && cryptoService.isValidRoomSecret(options.roomSecret)
        ? options.roomSecret.trim()
        : null;
    const keepLegacyTopic = options?.keepLegacyTopic !== false;
    const announceAsServer = options?.server !== undefined ? Boolean(options.server) : !this.ephemeral;
    const setActive = options?.setActive !== false;

    if (setActive) {
      this.roomCode = normalized;
    }
    this.joinedRooms.add(normalized);

    let entry = this.roomDiscoveries.get(normalized);
    if (entry && !entry.v2Topic && !entry.legacyTopic) {
      // Upgrade older discovery entry shape if needed
      entry = { legacyDiscovery: entry, v2Discovery: null, legacyTopic: topicFromRoomCode(normalized), v2Topic: null, v2Secret: null };
    } else if (!entry) {
      entry = { legacyDiscovery: null, v2Discovery: null, legacyTopic: null, v2Topic: null, v2Secret: null };
    }

    if (roomSecret && entry.v2Discovery && entry.v2Secret !== roomSecret) {
      if (this.swarm && entry.v2Topic && typeof this.swarm.leave === "function") {
        try {
          await this.swarm.leave(entry.v2Topic);
        } catch {}
      }
      entry.v2Discovery = null;
      entry.v2Topic = null;
      entry.v2Secret = null;
    }

    if (roomSecret && !entry.v2Discovery) {
      const v2Topic = cryptoService.topicFromRoomSecret(normalized, roomSecret);
      entry.v2Topic = v2Topic;
      entry.v2Secret = roomSecret;
      entry.v2Discovery = this.swarm.join(v2Topic, { server: announceAsServer, client: true });
    }

    if (keepLegacyTopic && !entry.legacyDiscovery) {
      const legacyTopic = topicFromRoomCode(normalized);
      entry.legacyTopic = legacyTopic;
      entry.legacyDiscovery = this.swarm.join(legacyTopic, { server: announceAsServer, client: true });
    }

    this.roomDiscoveries.set(normalized, entry);
    const primaryDiscovery = entry.v2Discovery || entry.legacyDiscovery;

    const waitFlush = Boolean(options?.waitFlush);
    const flushes = [entry.v2Discovery, entry.legacyDiscovery].filter(Boolean).map((d) => d.flushed());
    if (waitFlush) {
      await Promise.all(flushes);
    } else {
      Promise.all(flushes).catch((err) => {
        console.warn(`[P2P] Background discovery flush warning for ${normalized}:`, err.message);
      });
    }

    // Recompute HMAC room proofs for connected v2 peers
    this._broadcastJoinedRooms();
    return primaryDiscovery;
  }

  async syncInviteTopic(roomCode, inviteSecret) {
    const normalized = String(roomCode || "").trim().toUpperCase();
    if (!normalized) return null;
    const cryptoService = require("../services/cryptoService.cjs");
    const cleanSecret =
      typeof inviteSecret === "string" && cryptoService.isValidRoomSecret(inviteSecret)
        ? inviteSecret.trim()
        : null;
    if (!cleanSecret) {
      await this.leaveInviteTopic(normalized);
      return null;
    }

    const existing = this.inviteDiscoveries.get(normalized);
    if (existing && existing.inviteSecret === cleanSecret) {
      return existing.discovery;
    }
    if (existing) {
      await this.leaveInviteTopic(normalized);
    }

    await this.ensureSwarm();
    const topic = cryptoService.topicFromInviteSecret(normalized, cleanSecret);
    const discovery = this.swarm.join(topic, { server: true, client: true });
    this.inviteDiscoveries.set(normalized, {
      topic,
      discovery,
      inviteSecret: cleanSecret,
    });
    discovery.flushed().catch(() => {});
    return discovery;
  }

  async leaveInviteTopic(roomCode) {
    const normalized = String(roomCode || "").trim().toUpperCase();
    if (!normalized) return;
    const entry = this.inviteDiscoveries.get(normalized);
    if (!entry) return;
    this.inviteDiscoveries.delete(normalized);
    if (this.swarm && entry.topic) {
      try {
        await this.swarm.leave(entry.topic);
      } catch {}
    }
  }

  async leaveRoom(roomCode) {
    const normalized = String(roomCode || "").trim().toUpperCase();
    if (!normalized) return;

    await this.leaveInviteTopic(normalized);

    this.joinedRooms.delete(normalized);
    if (this.roomCode === normalized) {
      this.roomCode = this.joinedRooms.size > 0 ? [...this.joinedRooms][0] : null;
    }

    const orphanedPeers = [];
    for (const [peerId, rooms] of this.peerRooms.entries()) {
      if (rooms && rooms.delete(normalized) && rooms.size === 0) {
        orphanedPeers.push(peerId);
      }
    }
    this._broadcastJoinedRooms();
    for (const peerId of orphanedPeers) {
      this._removePeer(peerId);
    }

    const entry = this.roomDiscoveries.get(normalized);
    if (entry) {
      this.roomDiscoveries.delete(normalized);
      if (this.swarm) {
        if (entry.v2Topic) {
          try { await this.swarm.leave(entry.v2Topic); } catch {}
        }
        if (entry.legacyTopic) {
          try { await this.swarm.leave(entry.legacyTopic); } catch {}
        }
      }
    } else if (this.swarm) {
      const topic = topicFromRoomCode(normalized);
      try {
        await this.swarm.leave(topic);
      } catch {}
    }
  }

  disconnectAllPeers() {
    for (const peerId of this.peers.keys()) {
      this._removePeer(peerId);
    }
    this.peers.clear();
    this._buffers.clear();
    this.peerRooms.clear();
    this.joinedRooms.clear();
    this.roomDiscoveries.clear();
    this.inviteDiscoveries.clear();
    this.roomCode = null;
  }

  _broadcastJoinedRooms() {
    const cryptoService = require("../services/cryptoService.cjs");
    for (const peer of this.peers.values()) {
      if (!peer?.socket || peer.socket.destroyed) continue;
      if ((peer.protocolVersion || 1) >= 2 && peer.sharedNonceBuf) {
        const proofs = [];
        for (const room of this.joinedRooms) {
          const proof = cryptoService.computeRoomProof(peer.sharedNonceBuf, room);
          if (proof) proofs.push(proof);
        }
        safeWriteSocket(peer.socket, encodeMessage("room-proofs", { proofs }));
      }
    }
  }

  _buildWireProfileForPeer(peerId, { includeJoinedRooms = false, legacySharedRooms = [] } = {}) {
    if (!this.profile) return null;
    const { joinedRooms: _omitted, localIPs: _omittedIPs, ...safeBase } = this.profile;
    const allowLanIPs = this.isVerifiedLan(peerId) && !this._isAlwaysRelayEnabled();
    const wireProfile = {
      ...safeBase,
      localIPs: allowLanIPs ? getLocalIPs({ includeVirtual: false }) : [],
    };
    if (includeJoinedRooms) {
      wireProfile.joinedRooms = legacySharedRooms;
    }
    return wireProfile;
  }

  _sendProfileToPeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer?.socket || peer.socket.destroyed || !this.profile) return;
    const shared = this.peerRooms.get(peerId);
    if (!shared || shared.size === 0) return;
    const isLegacy = (peer.protocolVersion || 1) < 2;
    const wireProfile = this._buildWireProfileForPeer(peerId, {
      includeJoinedRooms: isLegacy,
      legacySharedRooms: isLegacy ? Array.from(shared) : [],
    });
    if (wireProfile) {
      safeWriteSocket(peer.socket, encodeMessage("profile", wireProfile));
      peer.profileSent = true;
    }
  }

  _consumeRateToken(peer, msgType) {
    const cat = RATE_TYPE_CATEGORY[msgType] || "general";
    const cfg = RATE_LIMIT_CONFIGS[cat] || RATE_LIMIT_CONFIGS.general;
    if (!peer.rateBuckets) peer.rateBuckets = new Map();
    const now = Date.now();
    let bucket = peer.rateBuckets.get(cat);
    if (!bucket) {
      bucket = { tokens: cfg.capacity, lastRefill: now };
      peer.rateBuckets.set(cat, bucket);
    }
    const elapsedSec = Math.max(0, (now - bucket.lastRefill) / 1000);
    bucket.tokens = Math.min(cfg.capacity, bucket.tokens + elapsedSec * cfg.refillPerSec);
    bucket.lastRefill = now;

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return true;
    }

    if (!peer.rateWindowStart || now - peer.rateWindowStart > 10000) {
      peer.rateWindowStart = now;
      peer.rateDropCount = 0;
    }
    peer.rateDropCount = (peer.rateDropCount || 0) + 1;
    return false;
  }

  _attachRawStreamRouteWatcher(peerId, socket) {
    const rawStream = socket?.rawStream;
    if (!rawStream || typeof rawStream.on !== "function") return;
    const onRouteUpdate = () => {
      const currentPeer = this.peers.get(peerId);
      if (!currentPeer || currentPeer.socket !== socket) return;
      const nextAddr = extractSocketRemoteAddress(socket);
      if (!nextAddr || nextAddr === currentPeer.remoteAddress) return;
      const wasLan = this.isVerifiedLan(peerId);
      currentPeer.remoteAddress = nextAddr;
      const isNowLan = this.isVerifiedLan(peerId);
      if (!wasLan && isNowLan && currentPeer.profileSent) {
        this._sendProfileToPeer(peerId);
      }
      this.onPeerTransportChanged?.(peerId);
    };
    rawStream.on("connect", onRouteUpdate);
    rawStream.on("remote-changed", onRouteUpdate);
  }

  _upgradePeerSocketToDirectTcp(peerId, peer, newSocket, remoteAddr) {
    const oldSocket = peer.socket;
    peer.socket = newSocket;
    peer.decoder = new StringDecoder("utf8");
    peer.isDirectTCP = true;
    peer.transportAuth = "noise-direct-tcp";
    peer.remoteAddress = remoteAddr || peer.remoteAddress;
    peer.lastPingAck = Date.now();
    this._buffers.set(peerId, "");

    newSocket.on("data", (data) => this._onSocketData(peerId, data, newSocket));
    newSocket.on("error", (err) => {
      if (String(err?.message || "").includes("Duplicate connection")) return;
      console.error(`[P2P Socket Error] ${peerId}:`, err.message);
    });
    newSocket.on("close", () => this._removePeer(peerId, newSocket));

    safeWriteSocket(newSocket, encodeMessage("room-hello", {
      nonce: peer.localNonceHex,
      protocolVersion: P2P_PROTOCOL_VERSION,
      capabilities: P2P_CAPABILITIES,
    }));

    if (oldSocket && oldSocket !== newSocket) {
      try {
        oldSocket.end?.();
      } catch {}
      setTimeout(() => {
        try {
          if (!oldSocket.destroyed) oldSocket.destroy();
        } catch {}
      }, 250);
    }

    console.log(`[P2P Direct TCP] Peer ${peerId} promovido de Hyperswarm a Direct TCP sin corte.`);
    this.onPeerTransportChanged?.(peerId);
  }

  _handleConnection(socket, peerInfo) {
    const peerId = b4a.toString(peerInfo.publicKey, "hex");
    const remoteAddr = extractSocketRemoteAddress(socket, peerInfo);

    if (this.peers.has(peerId)) {
      const existing = this.peers.get(peerId);
      const canUpgrade = Boolean(
        peerInfo?.isDirectTCP &&
        peerInfo?.isNoiseAuthenticated &&
        existing &&
        !existing.isDirectTCP &&
        !this.isVerifiedLan(peerId) &&
        Array.isArray(existing.capabilities) &&
        existing.capabilities.includes("direct-tcp-upgrade-v1")
      );
      if (canUpgrade) {
        this._upgradePeerSocketToDirectTcp(peerId, existing, socket, remoteAddr);
        return;
      }
      try {
        socket.destroy();
      } catch {}
      return;
    }

    const transportAuth = peerInfo?.isDirectTCP
      ? (peerInfo?.isNoiseAuthenticated ? "noise-direct-tcp" : "unauthenticated")
      : "noise-hyperswarm";

    const localNonceHex = crypto.randomBytes(16).toString("hex");
    const peer = {
      id: peerId,
      userId: null,
      nickname: "Conectando…",
      avatar: null,
      banner: null,
      socket,
      decoder: new StringDecoder("utf8"),
      isDirectTCP: Boolean(peerInfo?.isDirectTCP),
      transportAuth,
      remoteAddress: remoteAddr,
      lastPingAck: Date.now(),
      protocolVersion: 1,
      capabilities: [],
      localNonceHex,
      remoteNonceHex: null,
      sharedNonceBuf: null,
      profileSent: false,
      rateBuckets: new Map(),
      rateDropCount: 0,
      rateWindowStart: Date.now(),
    };
    this.peers.set(peerId, peer);
    this._buffers.set(peerId, "");
    if (!this.peerRooms.has(peerId)) {
      this.peerRooms.set(peerId, new Set());
    }

    // Begin private HMAC room intersection handshake before sharing profile or rooms
    safeWriteSocket(socket, encodeMessage("room-hello", {
      nonce: localNonceHex,
      protocolVersion: P2P_PROTOCOL_VERSION,
      capabilities: P2P_CAPABILITIES,
    }));

    socket.on("data", (data) => {
      if (data && data.length) {
        telemetryService.recordNetworkBytes(data.length);
      }
      this._onSocketData(peerId, data, socket);
    });
    socket.on("error", (err) => {
      if (String(err?.message || "").includes("Duplicate connection")) return;
      console.error(`[P2P Socket Error] ${peerId}:`, err.message);
    });
    socket.on("close", () => this._removePeer(peerId, socket));

    if (!peer.isDirectTCP) {
      this._attachRawStreamRouteWatcher(peerId, socket);
    }

    this.onPeerJoined?.(peerId, socket);
  }

  _removePeer(peerId, expectedSocket = null) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    if (expectedSocket && peer.socket !== expectedSocket) return;

    this.peers.delete(peerId);
    this._buffers.delete(peerId);
    this.peerRooms.delete(peerId);

    try {
      peer.decoder?.end();
    } catch {}
    try {
      peer.socket?.destroy();
    } catch {}

    this.onPeerLeft?.(peerId);
  }

  async _onSocketData(peerId, chunk, expectedSocket = null) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    if (expectedSocket && peer.socket !== expectedSocket) return;
    peer.lastPingAck = Date.now();
    if (!peer.decoder) peer.decoder = new StringDecoder("utf8");

    const prev = this._buffers.get(peerId) || "";
    const decoded = Buffer.isBuffer(chunk) ? peer.decoder.write(chunk) : String(chunk);
    const combined = prev + decoded;

    // Guard: prevent OOM from a malicious/buggy peer that never terminates messages
    const MAX_BUFFER_SIZE = 50 * 1024 * 1024; // 50MB
    if (combined.length > MAX_BUFFER_SIZE) {
      console.error(`[P2P] Buffer overflow from peer ${peerId} (${combined.length} bytes). Disconnecting.`);
      this._removePeer(peerId);
      return;
    }

    const { messages, remaining } = decodeMessages(combined);
    this._buffers.set(peerId, remaining);

    for (const msg of messages) {
      if (!msg || typeof msg.type !== "string") continue;
      const { type } = msg;

      if (!this._consumeRateToken(peer, type)) {
        if (peer.rateDropCount > 200) {
          console.warn(`[P2P RateLimit] Flood sostenido desde ${peerId} (${type}). Desconectando.`);
          this._removePeer(peerId);
          return;
        }
        continue;
      }

      let { payload } = msg;
      try {
        const { app } = require("electron");
        if (payload && app && typeof app.getPath === "function") {
          const { CasStore } = require("../storage/casStore.cjs");
          payload = CasStore.getInstance(app.getPath("userData")).ingestObject(payload);
        }
      } catch {}

      if (type === "room-hello" && payload && typeof payload.nonce === "string") {
        const remoteHex = payload.nonce.trim().toLowerCase();
        if (!/^[0-9a-f]{32}$/.test(remoteHex)) continue;
        peer.protocolVersion = Math.max(2, Number(payload.protocolVersion) || 2);
        peer.capabilities = Array.isArray(payload.capabilities) ? payload.capabilities : [];
        peer.remoteNonceHex = remoteHex;

        const [first, second] =
          peer.localNonceHex <= remoteHex
            ? [peer.localNonceHex, remoteHex]
            : [remoteHex, peer.localNonceHex];
        peer.sharedNonceBuf = Buffer.from(first + second, "hex");

        const cryptoService = require("../services/cryptoService.cjs");
        const proofs = [];
        for (const room of this.joinedRooms) {
          const proof = cryptoService.computeRoomProof(peer.sharedNonceBuf, room);
          if (proof) proofs.push(proof);
        }
        safeWriteSocket(peer.socket, encodeMessage("room-proofs", { proofs }));

        if (
          peer.capabilities.includes("direct-tcp-upgrade-v1") &&
          this.directConfig?.enabled &&
          !this.directConfig?.isHost &&
          this.directConfig?.ip &&
          !this._isAlwaysRelayEnabled() &&
          !peer.isDirectTCP &&
          !this.isVerifiedLan(peerId)
        ) {
          this._tryDirectClientConnection();
        }
        continue;
      }

      if (type === "room-proofs" && payload && Array.isArray(payload.proofs)) {
        if (!peer.sharedNonceBuf) continue;
        const cryptoService = require("../services/cryptoService.cjs");
        const proofToRoom = new Map();
        for (const room of this.joinedRooms) {
          const proof = cryptoService.computeRoomProof(peer.sharedNonceBuf, room);
          if (proof) proofToRoom.set(proof, room);
        }
        const prevRooms = this.peerRooms.get(peerId) || new Set();
        const nextRooms = new Set();
        const addedRooms = [];
        const removedRooms = [];
        for (const remoteProof of payload.proofs.slice(0, 500)) {
          if (typeof remoteProof !== "string") continue;
          const matchedRoom = proofToRoom.get(remoteProof.trim().toLowerCase());
          if (matchedRoom && !nextRooms.has(matchedRoom)) {
            nextRooms.add(matchedRoom);
            if (!prevRooms.has(matchedRoom)) addedRooms.push(matchedRoom);
          }
        }
        for (const oldRoom of prevRooms) {
          if (!nextRooms.has(oldRoom)) removedRooms.push(oldRoom);
        }
        this.peerRooms.set(peerId, nextRooms);

        if (nextRooms.size > 0 && !peer.profileSent) {
          this._sendProfileToPeer(peerId);
        }

        await this.onMessage?.(peerId, "room-proofs-matched", {
          sharedRooms: Array.from(nextRooms),
          addedRooms,
          removedRooms,
        });
        continue;
      }

      if (type === "profile" && payload) {
        peer.userId = payload.id || peer.userId;
        peer.nickname = payload.nickname || "Anonymous";
        peer.avatar = payload.avatar || null;
        peer.banner = payload.banner || null;
        peer.filePort = payload.filePort || null;
        peer.localIPs = payload.localIPs || [];
        peer.customLink = payload.customLink || "";
        peer.profileColor = payload.profileColor || "";
        peer.customStatus = payload.customStatus || "";
        peer.showRichPresence = payload.showRichPresence ?? true;
        peer.flame = payload.flame || null;
        peer.serverProfiles = payload.serverProfiles || null;
        peer.status = payload.status || "online";
        peer.isPreview = Boolean(payload.isPreview);

        // Legacy v1 (v0.3.6) fallback: intersect locally and never adopt non-joined rooms
        if ((peer.protocolVersion || 1) < 2 && Array.isArray(payload.joinedRooms)) {
          const shared = payload.joinedRooms
            .map((r) => String(r || "").trim().toUpperCase())
            .filter((r) => r && this.joinedRooms.has(r));
          this.peerRooms.set(peerId, new Set(shared));
          if (shared.length > 0 && !peer.profileSent) {
            this._sendProfileToPeer(peerId);
          }
        }
      }

      if (type === "room-announce" && payload && Array.isArray(payload.rooms)) {
        if ((peer.protocolVersion || 1) >= 2) {
          // v2 peers must use HMAC room-proofs instead of plaintext room announcements
          continue;
        }
        const shared = payload.rooms
          .map((r) => String(r || "").trim().toUpperCase())
          .filter((r) => r && this.joinedRooms.has(r));
        this.peerRooms.set(peerId, new Set(shared));
        payload = { ...payload, rooms: shared };
      }

      this.onMessage?.(peerId, type, payload);
    }
  }

  _sendToPeer(peerId, type, payload) {
    const peer = this.peers.get(peerId);
    if (peer?.socket && !peer.socket.destroyed) {
      try {
        safeWriteSocket(peer.socket, encodeMessage(type, payload));
      } catch (err) {
        console.error(`[P2P Send Error] Failed to write to peer ${peerId}:`, err.message);
      }
    }
  }

  _broadcast(type, payload, targetRoomCode) {
    const line = encodeMessage(type, payload);
    const normalizedTarget = targetRoomCode ? String(targetRoomCode).trim().toUpperCase() : null;
    for (const [peerId, peer] of this.peers.entries()) {
      if (peer.socket && !peer.socket.destroyed) {
        if (normalizedTarget) {
          const rooms = this.peerRooms.get(peerId);
          if (!rooms || !rooms.has(normalizedTarget)) {
            continue;
          }
        }
        try {
          safeWriteSocket(peer.socket, line);
        } catch (err) {
          console.error(`[P2P Broadcast Error] Failed to write to peer ${peer.id}:`, err.message);
        }
      }
    }
  }

  _isAlwaysRelayEnabled() {
    return Boolean(this.profile?.general?.alwaysRelayVoice);
  }

  setProfile(profile, fileServerPort) {
    const { joinedRooms: _omitted, localIPs: _omittedIPs, ...safeProfile } = profile || {};
    const hideLocalIPs = Boolean(safeProfile?.general?.alwaysRelayVoice);
    this.profile = {
      ...safeProfile,
      filePort: fileServerPort,
      localIPs: hideLocalIPs ? [] : getLocalIPs(),
    };
    for (const peerId of this.peers.keys()) {
      this._sendProfileToPeer(peerId);
    }
  }

  getPeerRemoteAddress(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return "";
    const liveAddr = extractSocketRemoteAddress(peer.socket);
    if (liveAddr) {
      peer.remoteAddress = liveAddr;
    }
    return normalizeIP(peer.remoteAddress);
  }

  isVerifiedLan(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return false;
    const remoteAddr = this.getPeerRemoteAddress(peerId);
    if (!remoteAddr) return false;
    if (remoteAddr === "127.0.0.1" || remoteAddr === "localhost") return true;

    if (remoteAddr.includes(":")) {
      if (/^fe[89ab][0-9a-f]:/i.test(remoteAddr)) {
        return true;
      }
      const interfaces = os.networkInterfaces();
      for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
          if (iface.family === "IPv6" && !iface.internal && isSameSubnet(iface.address, remoteAddr)) {
            return true;
          }
        }
      }
      return false;
    }

    // Check if the socket connection was physically established to/from a private IPv4 on the same subnet
    if (isPrivateIP(remoteAddr)) {
      const myIPs = getLocalIPs({ includeVirtual: true });
      for (const myIP of myIPs) {
        if (isSameSubnet(myIP, remoteAddr)) {
          return true;
        }
      }
    }
    return false;
  }

  isSameHostPeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return false;
    const remoteAddr = this.getPeerRemoteAddress(peerId);
    if (!remoteAddr) return false;
    if (remoteAddr === "127.0.0.1" || remoteAddr === "localhost") return true;
    const myIPs = getLocalIPs({ includeVirtual: true });
    if (myIPs.includes(remoteAddr)) return true;
    if (remoteAddr.includes(":")) {
      const interfaces = os.networkInterfaces();
      for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
          if (iface.family === "IPv6" && !iface.internal && normalizeIP(iface.address).toLowerCase() === remoteAddr.toLowerCase()) {
            return true;
          }
        }
      }
    }
    return false;
  }

  getMatchingLanIPs(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer || !this.isVerifiedLan(peerId) || this._isAlwaysRelayEnabled()) {
      return [];
    }

    const ordered = [];
    const seen = new Set();
    const pushUnique = (ip) => {
      const clean = normalizeIP(ip);
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      ordered.push(clean);
    };

    const remoteAddr = this.getPeerRemoteAddress(peerId);
    if (remoteAddr && isPrivateIP(remoteAddr)) {
      if (remoteAddr !== "127.0.0.1" || this.isSameHostPeer(peerId)) {
        pushUnique(remoteAddr);
      }
    }

    const remoteList = Array.isArray(peer.localIPs) ? peer.localIPs : [];
    const physicalMyIPs = getLocalIPs({ includeVirtual: false });
    const allMyIPs = getLocalIPs({ includeVirtual: true });

    for (const candidate of remoteList) {
      const clean = normalizeIP(candidate);
      if (!isPrivateIP(clean)) continue;
      if (physicalMyIPs.some((myIP) => isSameSubnet(myIP, clean))) {
        pushUnique(clean);
      }
    }
    for (const candidate of remoteList) {
      const clean = normalizeIP(candidate);
      if (!isPrivateIP(clean)) continue;
      if (allMyIPs.some((myIP) => isSameSubnet(myIP, clean))) {
        pushUnique(clean);
      }
    }

    return ordered;
  }

  getConnectionType(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return "Hyperswarm (DHT)";

    this.getPeerRemoteAddress(peerId);
    const isLan = this.isVerifiedLan(peerId);

    if (peer.isDirectTCP) {
      return isLan ? "LAN (Direct TCP)" : "Direct (TCP)";
    }
    if (isLan) {
      return "LAN (Direct)";
    }
    if (peer.socket?.relay) {
      return "Hyperswarm (Relay)";
    }
    return "Hyperswarm (DHT)";
  }

  setDirectConfig(config) {
    const nextConfig = {
      enabled: Boolean(config?.enabled),
      ip: String(config?.ip || "").trim(),
      port: parseInt(config?.port, 10) || 7777,
      isHost: Boolean(config?.isHost),
    };
    const prev = this.directConfig;
    if (
      prev &&
      Boolean(prev.enabled) === nextConfig.enabled &&
      String(prev.ip || "").trim() === nextConfig.ip &&
      (parseInt(prev.port, 10) || 7777) === nextConfig.port &&
      Boolean(prev.isHost) === nextConfig.isHost
    ) {
      return;
    }

    if (this._directRetryTimer) {
      clearTimeout(this._directRetryTimer);
      this._directRetryTimer = null;
    }
    // Reset connection lock and retry counter so future calls can try again if config changes
    this.directClientConnecting = false;
    this._directRetryCount = 0;
    this.directConfig = nextConfig;
    this._updateDirectServer();
    this._tryDirectClientConnection();
  }

  _updateDirectServer() {
    const net = require("net");
    const enabled = this.directConfig?.enabled;
    const isHost = this.directConfig?.isHost;
    const port = this.directConfig?.port || 7777;

    if (enabled && isHost) {
      if (this.directServer) {
        if (this.directServerPort === port) {
          return;
        } else {
          try {
            this.directServer.close();
          } catch {}
          this.directServer = null;
        }
      }

      this.directServerPort = port;
      this.directServer = net.createServer((socket) => {
        this._handleIncomingDirectTCP(socket);
      });

      this.directServer.on("error", (err) => {
        console.error("[P2P Direct TCP Server Error]:", err.message);
      });

      this.directServer.listen(port, "0.0.0.0", () => {
        console.log(`[P2P Direct TCP Server] Escuchando conexiones directas en puerto ${port}`);
      });
    } else {
      if (this.directServer) {
        try {
          this.directServer.close();
        } catch {}
        this.directServer = null;
        console.log("[P2P Direct TCP Server] Servidor de conexiones directas detenido.");
      }
    }
  }

  _tryDirectClientConnection() {
    const enabled = this.directConfig?.enabled;
    const isHost = this.directConfig?.isHost;
    const ip = this.directConfig?.ip;
    const port = this.directConfig?.port || 7777;

    if (this._isAlwaysRelayEnabled()) {
      console.log("[P2P Direct TCP] Omitido porque Always Relay está activo.");
      return;
    }

    if (enabled && !isHost && ip) {
      if (this.directClientConnecting) return;

      const normalizedIp = normalizeIP(ip);
      for (const peer of this.peers.values()) {
        if (peer.isDirectTCP) {
          return;
        }
        const liveRemote = this.getPeerRemoteAddress(peer.id);
        const matchesIp =
          peer.socket?.remoteAddress === ip ||
          peer.socket?.rawStream?.remoteAddress === ip ||
          peer.socket?.rawStream?.remoteHost === ip ||
          liveRemote === normalizedIp ||
          peer.socket?.address?.()?.address === ip;
        if (matchesIp && (this.isVerifiedLan(peer.id) || !peer.capabilities?.includes("direct-tcp-upgrade-v1"))) {
          return;
        }
      }

      this.directClientConnecting = true;
      this._connectDirectTCPClient(ip, port);
    }
  }

  _handleIncomingDirectTCP(rawSocket) {
    if (!this.swarm?.keyPair) {
      console.warn("[P2P Direct TCP] Swarm keyPair no disponible; rechazando conexión entrante.");
      try {
        rawSocket.destroy();
      } catch {}
      return;
    }

    const stream = new SecretStream(false, rawSocket, { keyPair: this.swarm.keyPair });
    let finished = false;

    const failHandshake = (reason) => {
      if (finished) return;
      finished = true;
      clearTimeout(handshakeTimer);
      console.warn(`[P2P Direct TCP] Handshake Noise fallido (${reason}). Destruyendo.`);
      try {
        stream.destroy();
      } catch {}
      try {
        rawSocket.destroy();
      } catch {}
    };

    const handshakeTimer = setTimeout(() => {
      failHandshake("timeout 15s");
    }, 15000);

    const onRawError = (err) => failHandshake(err.message);
    const onStreamError = (err) => failHandshake(err.message);
    const onStreamClose = () => {
      if (!finished) {
        finished = true;
        clearTimeout(handshakeTimer);
      }
    };

    rawSocket.on("error", onRawError);
    stream.on("error", onStreamError);
    stream.on("close", onStreamClose);

    stream.once("open", () => {
      if (finished) return;
      if (!stream.remotePublicKey) {
        failHandshake("missing remotePublicKey");
        return;
      }
      finished = true;
      clearTimeout(handshakeTimer);

      rawSocket.off("error", onRawError);
      rawSocket.on("error", () => {});
      stream.off("error", onStreamError);
      stream.off("close", onStreamClose);

      const peerInfo = {
        publicKey: stream.remotePublicKey,
        isDirectTCP: true,
        isNoiseAuthenticated: true,
        remoteIP: rawSocket.remoteAddress || null,
      };
      this._handleConnection(stream, peerInfo);
    });
  }

  _connectDirectTCPClient(ip, port) {
    if (!this.swarm?.keyPair) {
      this.directClientConnecting = false;
      return;
    }

    const net = require("net");
    console.log(`[P2P Direct TCP] Intentando conexión Noise XX directa a ${ip}:${port}...`);
    const rawSocket = net.createConnection({ host: ip, port });
    const stream = new SecretStream(true, rawSocket, { keyPair: this.swarm.keyPair });
    let finished = false;

    const cleanupPreOpen = () => {
      clearTimeout(handshakeTimer);
      rawSocket.off("error", onError);
      stream.off("error", onError);
      stream.off("close", onCloseBeforeOpen);
    };

    const handshakeTimer = setTimeout(() => {
      console.warn(`[P2P Direct TCP] Handshake Noise timeout (15s) conectando a ${ip}:${port}.`);
      onError(new Error("Direct TCP Noise handshake timeout (15s)"));
    }, 15000);

    const onCloseBeforeOpen = () => {
      if (!finished) {
        onError(new Error("Direct TCP socket closed before Noise handshake completed"));
      }
    };

    const onError = (err) => {
      if (finished) return;
      finished = true;
      cleanupPreOpen();
      console.warn("[P2P Direct TCP Client Connection Failed]:", err.message);
      this.directClientConnecting = false;
      try {
        stream.destroy();
      } catch {}
      try {
        rawSocket.destroy();
      } catch {}

      // Retry with exponential backoff (max 5 attempts, up to 15s delay)
      const retryCount = (this._directRetryCount || 0) + 1;
      if (
        this.directConfig?.enabled &&
        !this.directConfig?.isHost &&
        this.directConfig?.ip &&
        !this._isAlwaysRelayEnabled() &&
        retryCount <= 5
      ) {
        this._directRetryCount = retryCount;
        const delay = Math.min(15000, retryCount * 3000);
        console.log(`[P2P Direct TCP] Reintentando en ${delay}ms (intento ${retryCount}/5)...`);
        if (this._directRetryTimer) {
          clearTimeout(this._directRetryTimer);
        }
        this._directRetryTimer = setTimeout(() => {
          this._directRetryTimer = null;
          this._tryDirectClientConnection();
        }, delay);
        if (typeof this._directRetryTimer.unref === "function") {
          this._directRetryTimer.unref();
        }
      } else {
        this._directRetryCount = 0;
        console.warn("[P2P Direct TCP] Máximo de reintentos alcanzado. Conexión directa no disponible.");
      }
    };

    rawSocket.on("error", onError);
    stream.on("error", onError);
    stream.on("close", onCloseBeforeOpen);

    stream.once("open", () => {
      if (finished) return;
      if (!stream.remotePublicKey) {
        onError(new Error("Missing remotePublicKey"));
        return;
      }
      finished = true;
      cleanupPreOpen();
      rawSocket.on("error", () => {});
      this.directClientConnecting = false;
      this._directRetryCount = 0;

      const remoteHex = b4a.toString(stream.remotePublicKey, "hex");
      const peerInfo = {
        publicKey: stream.remotePublicKey,
        isDirectTCP: true,
        isNoiseAuthenticated: true,
        remoteIP: rawSocket.remoteAddress || ip,
      };

      console.log(`[P2P Direct TCP] ¡Conexión directa Noise XX exitosa con host ${remoteHex}!`);
      this._handleConnection(stream, peerInfo);
    });
  }

  async suspend() {
    if (this._directRetryTimer) {
      clearTimeout(this._directRetryTimer);
      this._directRetryTimer = null;
    }
    if (this.swarm && typeof this.swarm.suspend === "function") {
      try {
        await this.swarm.suspend();
      } catch (err) {
        console.warn("[P2P] Error suspending swarm:", err.message);
      }
    }
  }

  async resume() {
    const now = Date.now();
    for (const peer of this.peers.values()) {
      peer.lastPingAck = now;
    }
    if (this.profile) {
      const hideLocalIPs = this._isAlwaysRelayEnabled();
      this.profile.localIPs = hideLocalIPs ? [] : getLocalIPs();
    }
    if (this.swarm && typeof this.swarm.resume === "function") {
      try {
        await this.swarm.resume();
      } catch (err) {
        console.warn("[P2P] Error resuming swarm:", err.message);
      }
    }
    this._tryDirectClientConnection();
  }

  async destroy() {
    if (this._directRetryTimer) {
      clearTimeout(this._directRetryTimer);
      this._directRetryTimer = null;
    }
    this.disconnectAllPeers();
    if (this.directServer) {
      try {
        this.directServer.close();
      } catch {}
      this.directServer = null;
    }
    if (this.swarm) {
      await this.swarm.destroy();
      this.swarm = null;
    }
  }
}

module.exports = {
  P2PService,
  encodeMessage,
  decodeMessages,
  topicFromRoomCode,
  getLocalIPs,
  isSameSubnet,
  isPrivateIP,
  isValidIPv4,
  normalizeIP,
  extractSocketRemoteAddress,
  safeWriteSocket,
};

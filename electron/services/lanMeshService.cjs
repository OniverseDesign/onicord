const crypto = require("crypto");
const { spawn } = require("child_process");
const binManagerDefault = require("./binManagerService.cjs");

const DEFAULT_GAME_EXIT_GRACE_MS = 15_000;
const DEFAULT_EASYTIER_PEERS = [
  "tcp://public.easytier.top:11010",
  "udp://public.easytier.top:11010",
];

function getConfiguredPeers(peers) {
  if (Array.isArray(peers)) {
    return peers.map((p) => String(p || "").trim()).filter(Boolean);
  }
  if (typeof process.env.ONICORD_EASYTIER_PEERS === "string" && process.env.ONICORD_EASYTIER_PEERS.trim()) {
    return process.env.ONICORD_EASYTIER_PEERS.split(",").map((p) => p.trim()).filter(Boolean);
  }
  return DEFAULT_EASYTIER_PEERS;
}

function createSessionCredentials() {
  return {
    networkName: `onicord-lan-${crypto.randomBytes(8).toString("hex")}`,
    networkSecret: crypto.randomBytes(32).toString("hex"),
  };
}

function allocateVirtualIp(peerId, existingIps = new Set()) {
  const used = existingIps instanceof Set ? existingIps : new Set(existingIps);
  const digest = crypto.createHash("sha256").update(String(peerId || "self")).digest();

  for (let offset = 0; offset < 254; offset++) {
    const octet3 = 1 + ((digest[0] + Math.floor(offset / 252)) % 254);
    const octet4 = 2 + ((digest[1] + offset) % 252);
    const candidate = `10.144.${octet3}.${octet4}`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  throw new Error("No available virtual IP addresses in 10.144.0.0/16");
}

function sanitizePorts(ports) {
  if (!Array.isArray(ports)) return [];
  return [...new Set(ports.map((p) => Number(p)).filter((p) => Number.isInteger(p) && p > 0 && p <= 65535))];
}

function buildEasytierArgs({
  networkName,
  networkSecret,
  virtualIp,
  mode = "tun",
  defaultPorts = [],
  hostVirtualIp = null,
  peers = null,
}) {
  const args = [
    "--network-name", networkName,
    "--network-secret", networkSecret,
    "--ipv4", `${virtualIp}/16`,
    "--private-mode", "true",
  ];

  const peerList = getConfiguredPeers(peers);
  for (const peerUrl of peerList) {
    args.push("--peers", peerUrl);
  }

  if (mode === "no-tun") {
    args.push("--no-tun");
    const ports = sanitizePorts(defaultPorts);
    if (hostVirtualIp && hostVirtualIp !== virtualIp) {
      for (const port of ports) {
        args.push("--port-forward", `tcp://127.0.0.1:${port}/${hostVirtualIp}:${port}`);
        args.push("--port-forward", `udp://127.0.0.1:${port}/${hostVirtualIp}:${port}`);
      }
    }
  }

  return args;
}

function isPermissionError(err) {
  if (!err) return false;
  const code = String(err.code || "").toUpperCase();
  const msg = String(err.message || err).toLowerCase();
  return (
    code === "EACCES" ||
    code === "EPERM" ||
    msg.includes("permission denied") ||
    msg.includes("access is denied") ||
    msg.includes("administrator") ||
    msg.includes("wintun") ||
    msg.includes("tun device") ||
    msg.includes("utun") ||
    msg.includes("operation not permitted") ||
    msg.includes("uac")
  );
}

class LanMeshService {
  constructor({
    spawnFn = spawn,
    binManager = binManagerDefault,
    onBroadcast = null,
    onStatusChange = null,
  } = {}) {
    this._spawnFn = spawnFn;
    this._binManager = binManager;
    this._onBroadcast = onBroadcast;
    this._onStatusChange = onStatusChange;
    this._proc = null;
    this._graceTimer = null;
    this._session = null;
    this._localPeerId = null;
  }

  setCallbacks({ onBroadcast, onStatusChange } = {}) {
    if (typeof onBroadcast === "function") this._onBroadcast = onBroadcast;
    if (typeof onStatusChange === "function") this._onStatusChange = onStatusChange;
  }

  getStatus() {
    if (!this._session) {
      return {
        active: false,
        tunnelActive: false,
        roomCode: null,
        voiceChannelId: null,
        gameName: null,
        mode: null,
        virtualIp: null,
        coordinatorPeerId: null,
        isCoordinator: false,
        playerCount: 0,
        participants: [],
        defaultPorts: [],
        fallbackReason: null,
      };
    }

    if (this._session.internal) {
      return {
        active: false,
        tunnelActive: true,
        sessionId: this._session.sessionId,
        roomCode: this._session.roomCode,
        voiceChannelId: this._session.voiceChannelId,
        gameName: null,
        mode: this._session.mode,
        virtualIp: this._session.localVirtualIp,
        coordinatorPeerId: this._session.coordinatorPeerId,
        isCoordinator: this._session.coordinatorPeerId === this._localPeerId,
        playerCount: 0,
        participants: [],
        defaultPorts: [...this._session.defaultPorts],
        fallbackReason: this._session.fallbackReason || null,
      };
    }

    const participants = Array.from(this._session.participants.values()).map((p) => ({
      peerId: p.peerId,
      nickname: p.nickname,
      virtualIp: p.virtualIp,
      pingMs: p.pingMs ?? null,
      joinedAt: p.joinedAt,
    }));

    return {
      active: true,
      tunnelActive: true,
      sessionId: this._session.sessionId,
      roomCode: this._session.roomCode,
      voiceChannelId: this._session.voiceChannelId,
      gameName: this._session.gameName,
      mode: this._session.mode,
      virtualIp: this._session.localVirtualIp,
      coordinatorPeerId: this._session.coordinatorPeerId,
      isCoordinator: this._session.coordinatorPeerId === this._localPeerId,
      playerCount: participants.length,
      participants,
      defaultPorts: [...this._session.defaultPorts],
      fallbackReason: this._session.fallbackReason || null,
    };
  }

  _emitStatus() {
    const status = this.getStatus();
    if (!this._session?.internal && typeof this._onStatusChange === "function") {
      try {
        this._onStatusChange(status);
      } catch (_) {}
    }
    return status;
  }

  _emitBroadcast(type, payload, roomCodeOverride = null) {
    if (typeof this._onBroadcast === "function") {
      try {
        this._onBroadcast(type, payload, roomCodeOverride || this._session?.roomCode || null);
      } catch (_) {}
    }
  }

  async _spawnWithFallback(binPath, argsInput, { preferNoTun = false } = {}) {
    if (preferNoTun) {
      const noTunArgs = buildEasytierArgs({ ...argsInput, mode: "no-tun" });
      this._proc = this._spawnFn(binPath, noTunArgs, { stdio: "pipe", windowsHide: true });
      return { mode: "no-tun", fallbackReason: "preferred" };
    }

    const tunArgs = buildEasytierArgs({ ...argsInput, mode: "tun" });
    try {
      const proc = this._spawnFn(binPath, tunArgs, { stdio: "pipe", windowsHide: true });
      this._proc = proc;

      // Asynchronous permission error confirmation for real EasyTier process (B5)
      if (this._spawnFn === spawn && proc) {
        return await new Promise((resolve) => {
          let stderrBuf = "";
          let settled = false;
          let fallbackTriggered = false;
          const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(result);
          };

          const triggerNoTunFallback = () => {
            if (fallbackTriggered || this._proc !== proc) return;
            fallbackTriggered = true;
            try {
              proc.kill("SIGTERM");
            } catch (_) {}
            try {
              const noTunArgs = buildEasytierArgs({ ...argsInput, mode: "no-tun" });
              this._proc = this._spawnFn(binPath, noTunArgs, { stdio: "pipe", windowsHide: true });
              if (this._session) {
                this._session.mode = "no-tun";
                this._session.fallbackReason = "permission_denied";
                this._emitStatus();
              }
              finish({ mode: "no-tun", fallbackReason: "permission_denied" });
            } catch (fallbackErr) {
              console.error("[LanMesh] no-tun fallback error:", fallbackErr?.message || fallbackErr);
              finish({ mode: "tun", fallbackReason: null });
            }
          };

          const timer = setTimeout(() => {
            finish({ mode: "tun", fallbackReason: null });
          }, 1200);
          if (typeof timer.unref === "function") timer.unref();

          proc.stderr?.on?.("data", (chunk) => {
            stderrBuf += String(chunk || "");
            if (isPermissionError(stderrBuf)) {
              triggerNoTunFallback();
            }
          });

          proc.on?.("exit", (code) => {
            if (code && code !== 0 && isPermissionError(stderrBuf)) {
              triggerNoTunFallback();
            }
          });
        });
      }

      return { mode: "tun", fallbackReason: null };
    } catch (err) {
      if (!isPermissionError(err)) {
        throw err;
      }
      const noTunArgs = buildEasytierArgs({ ...argsInput, mode: "no-tun" });
      const proc = this._spawnFn(binPath, noTunArgs, { stdio: "pipe", windowsHide: true });
      this._proc = proc;
      return { mode: "no-tun", fallbackReason: "permission_denied" };
    }
  }

  _killProcess() {
    if (this._proc) {
      try {
        this._proc.kill("SIGTERM");
      } catch (_) {}
      this._proc = null;
    }
  }

  cancelGameExitGrace() {
    if (this._graceTimer) {
      clearTimeout(this._graceTimer);
      this._graceTimer = null;
    }
  }

  scheduleGameExitGrace(graceMs = DEFAULT_GAME_EXIT_GRACE_MS) {
    this.cancelGameExitGrace();
    if (!this._session) return;
    this._graceTimer = setTimeout(() => {
      this._graceTimer = null;
      this.stopSession("game_closed");
    }, graceMs);
    if (typeof this._graceTimer.unref === "function") {
      this._graceTimer.unref();
    }
  }

  async startHost({ roomCode, voiceChannelId, gameName, defaultPorts = [], peerId, nickname = "Host", preferNoTun = false, internal = false }) {
    if (this._session) {
      this.stopSession("replaced");
    }

    const binPath = await this._binManager.ensureEasytier();
    const credentials = createSessionCredentials();
    const safePorts = sanitizePorts(defaultPorts);
    const localVirtualIp = allocateVirtualIp(peerId);
    const sessionId = crypto.randomUUID();

    const { mode, fallbackReason } = await this._spawnWithFallback(
      binPath,
      {
        networkName: credentials.networkName,
        networkSecret: credentials.networkSecret,
        virtualIp: localVirtualIp,
        defaultPorts: safePorts,
      },
      { preferNoTun }
    );

    this._localPeerId = peerId;
    const participants = new Map();
    participants.set(peerId, {
      peerId,
      nickname,
      virtualIp: localVirtualIp,
      pingMs: 0,
      joinedAt: Date.now(),
    });

    this._session = {
      sessionId,
      roomCode,
      voiceChannelId,
      gameName: gameName || "LAN Game",
      credentials,
      defaultPorts: safePorts,
      mode,
      fallbackReason,
      localVirtualIp,
      coordinatorPeerId: peerId,
      internal: Boolean(internal),
      participants,
    };

    if (internal) {
      return this.getStatus();
    }

    // Public room-wide offer intentionally omits networkName/networkSecret (S3).
    // Members in the same voice channel request credentials privately via lan:join-request.
    const offer = {
      sessionId,
      roomCode,
      voiceChannelId,
      gameName: this._session.gameName,
      defaultPorts: safePorts,
      coordinatorPeerId: peerId,
      hostVirtualIp: localVirtualIp,
      participants: Array.from(participants.values()),
    };

    this._emitBroadcast("lan:session-offer", offer);
    return this._emitStatus();
  }

  getJoinCredentials(sessionId) {
    if (!this._session || !this._session.credentials) return null;
    if (sessionId && this._session.sessionId !== sessionId) return null;
    return {
      sessionId: this._session.sessionId,
      roomCode: this._session.roomCode,
      voiceChannelId: this._session.voiceChannelId,
      gameName: this._session.gameName,
      networkName: this._session.credentials.networkName,
      networkSecret: this._session.credentials.networkSecret,
      defaultPorts: [...this._session.defaultPorts],
      coordinatorPeerId: this._session.coordinatorPeerId,
      hostVirtualIp: this._session.localVirtualIp,
      participants: Array.from(this._session.participants.values()),
    };
  }

  getRequirements() {
    const binPath = typeof this._binManager?.getEasytierPath === "function"
      ? this._binManager.getEasytierPath()
      : null;
    const items = [{ id: "easytier", ready: Boolean(binPath), note: null }];
    const completedCount = items.filter((i) => i.ready).length;
    return {
      mode: "lan",
      items,
      completedCount,
      totalCount: items.length,
      allReady: completedCount === items.length,
    };
  }

  async installRequirement(id) {
    if (id === "easytier" && typeof this._binManager?.ensureEasytier === "function") {
      await this._binManager.ensureEasytier();
    }
    return this.getRequirements();
  }

  async joinSession({ offer, peerId, nickname = "Player", preferNoTun = false, internal = false }) {
    if (!offer || !offer.networkName || !offer.networkSecret) {
      throw new Error("Invalid LAN session offer");
    }
    if (this._session) {
      this.stopSession("replaced");
    }

    const binPath = await this._binManager.ensureEasytier();
    const safePorts = sanitizePorts(offer.defaultPorts);
    const existingList = Array.isArray(offer.participants) ? offer.participants : [];
    const existingIps = new Set(existingList.map((p) => p.virtualIp).filter(Boolean));
    const localVirtualIp = allocateVirtualIp(peerId, existingIps);

    const { mode, fallbackReason } = await this._spawnWithFallback(
      binPath,
      {
        networkName: offer.networkName,
        networkSecret: offer.networkSecret,
        virtualIp: localVirtualIp,
        defaultPorts: safePorts,
        hostVirtualIp: offer.hostVirtualIp || null,
      },
      { preferNoTun }
    );

    this._localPeerId = peerId;
    const participants = new Map();
    for (const p of existingList) {
      if (p?.peerId) {
        participants.set(p.peerId, {
          peerId: p.peerId,
          nickname: p.nickname || p.peerId,
          virtualIp: p.virtualIp || null,
          pingMs: p.pingMs ?? null,
          joinedAt: p.joinedAt || Date.now(),
        });
      }
    }
    participants.set(peerId, {
      peerId,
      nickname,
      virtualIp: localVirtualIp,
      pingMs: 0,
      joinedAt: Date.now(),
    });

    this._session = {
      sessionId: offer.sessionId || crypto.randomUUID(),
      roomCode: offer.roomCode,
      voiceChannelId: offer.voiceChannelId,
      gameName: offer.gameName || "LAN Game",
      credentials: {
        networkName: offer.networkName,
        networkSecret: offer.networkSecret,
      },
      defaultPorts: safePorts,
      mode,
      fallbackReason,
      localVirtualIp,
      coordinatorPeerId: offer.coordinatorPeerId || existingList[0]?.peerId || peerId,
      internal: Boolean(internal),
      participants,
    };

    if (internal) {
      return this.getStatus();
    }

    this._emitBroadcast("lan:session-update", {
      sessionId: this._session.sessionId,
      voiceChannelId: this._session.voiceChannelId,
      participants: Array.from(participants.values()),
    });

    return this._emitStatus();
  }

  handleParticipantJoined({ peerId, nickname = "Player", virtualIp = null, joinedAt = Date.now() }) {
    if (!this._session || !peerId) return this.getStatus();
    if (!this._session.participants.has(peerId)) {
      const existingIps = new Set(
        Array.from(this._session.participants.values()).map((p) => p.virtualIp).filter(Boolean)
      );
      this._session.participants.set(peerId, {
        peerId,
        nickname,
        virtualIp: virtualIp || allocateVirtualIp(peerId, existingIps),
        pingMs: null,
        joinedAt,
      });
    }
    return this._emitStatus();
  }

  handleParticipantLeft(peerId) {
    if (!this._session || !peerId) return this.getStatus();

    const wasCoordinator = this._session.coordinatorPeerId === peerId;
    this._session.participants.delete(peerId);

    if (this._session.participants.size < 2) {
      return this.stopSession("not_enough_players");
    }

    if (wasCoordinator) {
      const sorted = Array.from(this._session.participants.values()).sort((a, b) => {
        if ((a.joinedAt || 0) !== (b.joinedAt || 0)) {
          return (a.joinedAt || 0) - (b.joinedAt || 0);
        }
        return String(a.peerId).localeCompare(String(b.peerId));
      });
      const nextCoordinator = sorted[0];
      this._session.coordinatorPeerId = nextCoordinator.peerId;
      this._emitBroadcast("lan:coordinator-handover", {
        sessionId: this._session.sessionId,
        voiceChannelId: this._session.voiceChannelId,
        previousCoordinatorPeerId: peerId,
        coordinatorPeerId: nextCoordinator.peerId,
      });
    }

    return this._emitStatus();
  }

  stopSession(reason = "manual", { broadcast = true } = {}) {
    this.cancelGameExitGrace();
    const prev = this._session;
    this._killProcess();
    this._session = null;
    if (prev && !prev.internal && broadcast) {
      this._emitBroadcast(
        "lan:session-close",
        {
          sessionId: prev.sessionId,
          voiceChannelId: prev.voiceChannelId,
          reason,
        },
        prev.roomCode
      );
    }
    if (prev?.internal) {
      return this.getStatus();
    }
    return this._emitStatus();
  }

  shutdown() {
    this.stopSession("app_quit");
  }
}

const instance = new LanMeshService();
instance._internals = {
  LanMeshService,
  createSessionCredentials,
  allocateVirtualIp,
  buildEasytierArgs,
  isPermissionError,
  sanitizePorts,
  DEFAULT_GAME_EXIT_GRACE_MS,
  DEFAULT_EASYTIER_PEERS,
};

module.exports = instance;

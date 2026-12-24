const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { app } = require("electron");
const Hyperswarm = require("hyperswarm");
const QRCode = require("qrcode");
const profileService = require("./profileService.cjs");
const serverService = require("./serverService.cjs");

const EXT_TO_MIME = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

function resolveMediaToDataUri(rawUrl, maxBytes = 1_500_000) {
  if (!rawUrl || typeof rawUrl !== "string") return undefined;
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^data:image\//i.test(trimmed)) {
    return trimmed.length <= maxBytes * 1.4 ? trimmed : undefined;
  }
  if (trimmed.startsWith("onicord-media://cas/")) {
    try {
      const rel = trimmed.slice("onicord-media://cas/".length).split("?")[0];
      const safeName = path.basename(rel);
      const casDir = path.join(app.getPath("userData"), "cas");
      const shardedFile = path.join(casDir, safeName.slice(0, 2).toLowerCase(), safeName);
      const flatFile = path.join(casDir, safeName);
      const casFile = fs.existsSync(shardedFile) ? shardedFile : flatFile;
      if (fs.existsSync(casFile)) {
        const stat = fs.statSync(casFile);
        if (stat.size > 0 && stat.size <= maxBytes) {
          const ext = path.extname(safeName).toLowerCase();
          const mime = EXT_TO_MIME[ext] || "image/webp";
          const b64 = fs.readFileSync(casFile).toString("base64");
          return `data:${mime};base64,${b64}`;
        }
      }
    } catch {
      // ignore media read error
    }
  }
  return undefined;
}

function getLocalLanIps() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(ifaces)) {
    const isVirtual = /virtualbox|vmware|vbox|hyper-v|wsl|docker|vethernet|loopback|tailscale|zerotier/i.test(
      name
    );
    for (const info of ifaces[name] || []) {
      if (info.family !== "IPv4" || info.internal || info.address.startsWith("169.254.")) continue;
      // Deprioritize VirtualBox default host-only subnet (192.168.56.x) & virtual adapters
      const isVboxSubnet = info.address.startsWith("192.168.56.");
      const score = isVirtual || isVboxSubnet ? 10 : info.address.startsWith("192.168.") ? 0 : 1;
      candidates.push({ address: info.address, score });
    }
  }
  candidates.sort((a, b) => a.score - b.score);
  return candidates.map((c) => c.address);
}

const PAIR_SALT = Buffer.from("Onicord::QRPair::v1");
const PAIR_INFO = Buffer.from("aes-256-gcm");
const DEFAULT_TTL_MS = 120_000;

let activeSession = null;

function derivePairingKey(tokenHex) {
  return Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(tokenHex, "hex"), PAIR_SALT, PAIR_INFO, 32)
  );
}

function deriveSasCode({ topic, pk, token }) {
  const hashHex = crypto
    .createHash("sha256")
    .update(`Onicord::SAS::v1:${topic}:${pk}:${token}`)
    .digest("hex");
  const num = parseInt(hashHex.slice(0, 8), 16) % 1_000_000;
  return String(num).padStart(6, "0");
}

function encryptPairingEnvelope(tokenHex, obj) {
  const key = derivePairingKey(tokenHex);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  let enc = cipher.update(JSON.stringify(obj), "utf8", "hex");
  enc += cipher.final("hex");
  const tag = cipher.getAuthTag().toString("hex");
  return `[PAIR1]:${iv.toString("hex")}:${enc}:${tag}`;
}

async function buildPairingBundle() {
  const rawProfile = (await profileService.getProfile?.()) || {};
  const rawServers = (await serverService.listServers?.()) || [];
  const servers = (Array.isArray(rawServers) ? rawServers : [])
    .filter((s) => s && (s.code || s.roomCode) && (s.roomSecret || s.secret))
    .map((s) => {
      const code = String(s.code || s.roomCode).trim().toUpperCase();
      const rawChannels = Array.isArray(s.channels) ? s.channels : [];
      const channels = rawChannels
        .filter((c) => c && c.id && c.name && (c.type === "text" || c.type === "voice" || c.type === "forum" || c.type === "whiteboard"))
        .map((c) => ({
          id: String(c.id),
          name: String(c.name),
          type: c.type === "voice" || c.type === "forum" || c.type === "whiteboard" ? c.type : "text",
        }));
      const safeIcon = resolveMediaToDataUri(s.icon || s.icon_ref);
      const safeBanner = resolveMediaToDataUri(s.banner || s.banner_ref);
      const profileFlame = rawProfile.flame?.[code];
      const currentStreak =
        typeof profileFlame?.currentStreak === "number"
          ? profileFlame.currentStreak
          : typeof s.flame?.currentStreak === "number"
            ? s.flame.currentStreak
            : typeof s.currentStreak === "number"
              ? s.currentStreak
              : undefined;
      console.log(`[MobilePair] Bundling server ${code}: ${channels.length} channels`);
      return {
        code,
        name: s.name || code,
        secret: s.roomSecret || s.secret,
        desc: s.description || s.desc || "Onicord Desktop",
        isOwner: Boolean(s.isOwner),
        ...(s.ownerId ? { ownerId: s.ownerId } : {}),
        ...(Array.isArray(s.roles) && s.roles.length > 0 ? { roles: s.roles } : {}),
        ...(Array.isArray(s.bannedUsers) && s.bannedUsers.length > 0 ? { bannedUsers: s.bannedUsers } : {}),
        ...(channels.length > 0 ? { channels } : {}),
        ...(safeIcon ? { icon: safeIcon } : {}),
        ...(safeBanner ? { banner: safeBanner } : {}),
        ...(typeof currentStreak === "number" ? { flame: { currentStreak } } : {}),
      };
    });

  let fallbackBannerRaw = rawProfile.banner;
  if (!fallbackBannerRaw && rawProfile.serverProfiles && typeof rawProfile.serverProfiles === "object") {
    for (const sp of Object.values(rawProfile.serverProfiles)) {
      if (sp && typeof sp.banner === "string" && sp.banner.trim()) {
        fallbackBannerRaw = sp.banner;
        break;
      }
    }
  }
  const safeAvatar = resolveMediaToDataUri(rawProfile.avatar);
  const safeBanner = resolveMediaToDataUri(fallbackBannerRaw);
  const safeServerProfiles = {};
  if (rawProfile.serverProfiles && typeof rawProfile.serverProfiles === "object") {
    for (const [code, sp] of Object.entries(rawProfile.serverProfiles)) {
      if (!sp || typeof sp !== "object") continue;
      const cleanCode = String(code).trim().toUpperCase();
      const spAvatar = resolveMediaToDataUri(sp.avatar);
      const spBanner = resolveMediaToDataUri(sp.banner);
      safeServerProfiles[cleanCode] = {
        nickname: sp.nickname || null,
        customStatus: sp.customStatus || "",
        bio: sp.bio || "",
        profileColor: sp.profileColor || "",
        ...(spAvatar ? { avatar: spAvatar } : {}),
        ...(spBanner ? { banner: spBanner } : {}),
      };
    }
  }

  return {
    profile: {
      id: rawProfile.id || "desktop-user",
      nickname: rawProfile.nickname || "Onicord User",
      status: rawProfile.status || "online",
      customStatus: rawProfile.customStatus || "",
      bio: rawProfile.bio || "",
      ...(safeAvatar ? { avatar: safeAvatar } : {}),
      ...(safeBanner ? { banner: safeBanner } : {}),
      ...(Object.keys(safeServerProfiles).length > 0 ? { serverProfiles: safeServerProfiles } : {}),
    },
    servers,
  };
}

async function stopActiveSession(reason = "cancelled") {
  const prev = activeSession;
  activeSession = null;
  if (!prev) return { stopped: false };
  if (prev.timer) clearTimeout(prev.timer);
  if (prev.lanServer) {
    try {
      prev.lanServer.close();
    } catch {
      // ignore
    }
  }
  // Destroy Hyperswarm in background so Regenerate/Generate is always instant (<5ms)
  if (prev.swarm) {
    prev.swarm.destroy().catch(() => {});
  }
  if (typeof prev.emit === "function" && reason) {
    prev.emit({ state: reason });
  }
  return { stopped: true, reason };
}

async function startLanServer(sessionRef, sendUpdate) {
  const lanIps = getLocalLanIps();
  if (lanIps.length === 0) return { server: null, lanHint: null, lanHints: [] };

  const server = http.createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end(JSON.stringify({ ok: false }));
      return;
    }

    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString("utf8");
      if (body.length > 16_384) req.destroy();
    });
    req.on("end", async () => {
      const s = sessionRef.current;
      if (!s || activeSession !== s) {
        res.writeHead(410);
        res.end(JSON.stringify({ ok: false, error: "SESSION_EXPIRED" }));
        return;
      }
      let msg;
      try {
        msg = JSON.parse(body || "{}");
      } catch {
        res.writeHead(400);
        res.end(JSON.stringify({ ok: false, error: "INVALID_JSON" }));
        return;
      }

      if (msg.token !== s.tokenHex) {
        res.writeHead(403);
        res.end(JSON.stringify({ ok: false, error: "INVALID_TOKEN" }));
        return;
      }

      if (req.url === "/pair/hello") {
        if (s.used) {
          res.writeHead(409);
          res.end(JSON.stringify({ ok: false, error: "TOKEN_USED" }));
          return;
        }
        s.used = true;
        sendUpdate({ state: "sas" });
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true, sas: s.sas }));
        return;
      }

      if (req.url === "/pair/confirm") {
        if (!msg.accepted) {
          sendUpdate({ state: "rejected", message: "PAIRING_REJECTED" });
          res.writeHead(200);
          res.end(JSON.stringify({ ok: true, rejected: true }));
          stopActiveSession(null);
          return;
        }
        try {
          const bundle = await buildPairingBundle();
          const envelope = encryptPairingEnvelope(s.tokenHex, bundle);
          sendUpdate({ state: "completed", serversCount: bundle.servers.length, message: "PAIRING_OK" });
          res.writeHead(200);
          res.end(JSON.stringify({ ok: true, envelope }));
          setTimeout(() => {
            if (activeSession === s) stopActiveSession(null);
          }, 400);
        } catch (err) {
          sendUpdate({ state: "error", message: err?.message || String(err) });
          res.writeHead(500);
          res.end(JSON.stringify({ ok: false, error: err?.message || String(err) }));
        }
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ ok: false }));
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "0.0.0.0", resolve);
  });
  const addr = server.address();
  const lanHints = lanIps.map((ip) => `${ip}:${addr.port}`);
  return { server, lanHint: lanHints[0] || null, lanHints };
}

async function startPairingSession(emitEvent) {
  await stopActiveSession(null);

  const swarm = new Hyperswarm();
  const topicBuf = crypto.randomBytes(32);
  const tokenHex = crypto.randomBytes(16).toString("hex");
  const pkHex = crypto.randomBytes(32).toString("hex");
  const exp = Date.now() + DEFAULT_TTL_MS;
  const sessionRef = { current: null };
  let sendUpdate = () => {};
  const { server: lanServer, lanHint, lanHints } = await startLanServer(sessionRef, (...args) =>
    sendUpdate(...args)
  );

  const payload = {
    v: 1,
    topic: topicBuf.toString("hex"),
    pk: pkHex,
    token: tokenHex,
    exp,
    ...(lanHint ? { lanHint } : {}),
    ...(lanHints.length > 0 ? { lanHints } : {}),
  };
  const payloadJson = JSON.stringify(payload);
  const sas = deriveSasCode(payload);
  const qrDataUrl = await QRCode.toDataURL(payloadJson, {
    width: 240,
    margin: 2,
    color: {
      dark: "#0f1117",
      light: "#ffffff",
    },
  });

  const session = {
    swarm,
    lanServer,
    lanHint,
    lanHints,
    topic: payload.topic,
    tokenHex,
    sas,
    exp,
    payloadJson,
    qrDataUrl,
    used: false,
    state: lanHint ? "ready" : "waiting",
    emit: emitEvent,
    timer: null,
  };
  sessionRef.current = session;
  activeSession = session;

  sendUpdate = (patch) => {
    session.state = patch.state || session.state;
    if (typeof emitEvent === "function") {
      emitEvent({ ...patch, sas: session.sas, exp: session.exp });
    }
  };

  session.timer = setTimeout(() => {
    if (activeSession === session && !session.used) {
      stopActiveSession("expired");
    }
  }, DEFAULT_TTL_MS);

  swarm.on("connection", (socket) => {
    console.log(`[MobilePair] Incoming P2P connection (topic=${payload.topic.slice(0, 10)}...)`);
    if (session.used || activeSession !== session) {
      socket.destroy();
      return;
    }

    let buf = "";
    socket.on("data", async (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (msg.type === "pair:hello") {
          if (msg.token !== tokenHex || session.used) {
            socket.write(
              JSON.stringify({ type: "pair:error", message: "INVALID_OR_USED_TOKEN" }) + "\n"
            );
            socket.end();
            return;
          }
          session.used = true;
          sendUpdate({ state: "sas" });
          socket.write(JSON.stringify({ type: "pair:sas-ready" }) + "\n");
        } else if (msg.type === "pair:confirm") {
          if (!msg.accepted) {
            sendUpdate({ state: "rejected", message: "Emparejamiento rechazado en el teléfono." });
            socket.end();
            stopActiveSession(null);
            return;
          }
          const bundle = await buildPairingBundle();
          console.log(`[MobilePair] Sending encrypted bundle (${bundle.servers.length} servers)`);
          const envelope = encryptPairingEnvelope(tokenHex, bundle);
          sendUpdate({ state: "transferring", serversCount: bundle.servers.length });
          socket.write(JSON.stringify({ type: "pair:bundle", envelope }) + "\n");
        } else if (msg.type === "pair:ack") {
          sendUpdate({ state: "completed", message: "Dispositivo móvil vinculado correctamente." });
          setTimeout(() => {
            if (activeSession === session) stopActiveSession(null);
          }, 300);
        }
      }
    });

    socket.on("error", (err) => {
      if (activeSession === session && session.state !== "completed") {
        sendUpdate({ state: "error", message: err?.message || String(err) });
      }
    });
  });

  // Notify immediately when LAN is active (no need to wait for DHT flush)
  if (lanHint) {
    console.log(`[MobilePair] LAN ready at ${lanHints.join(", ")}`);
    sendUpdate({ state: "ready" });
  }

  const discovery = swarm.join(topicBuf, { server: true, client: true });
  discovery
    .flushed()
    .then(() => {
      console.log(`[MobilePair] Topic flushed on DHT (${payload.topic.slice(0, 10)}...)`);
      if (activeSession === session && session.state === "waiting") {
        sendUpdate({ state: "ready" });
      }
    })
    .catch((err) => {
      console.error("[MobilePair] DHT flush error:", err?.message || err);
      if (activeSession === session) {
        sendUpdate({ state: "error", message: err?.message || String(err) });
      }
    });

  return {
    state: session.state,
    sas,
    exp,
    payloadJson,
    qrDataUrl,
    topicPreview: payload.topic.slice(0, 12),
  };
}

function getPairingStatus() {
  if (!activeSession) return { active: false, state: "idle" };
  return {
    active: true,
    state: activeSession.state,
    sas: activeSession.sas,
    exp: activeSession.exp,
    payloadJson: activeSession.payloadJson,
    qrDataUrl: activeSession.qrDataUrl,
  };
}

module.exports = {
  startPairingSession,
  stopActiveSession,
  getPairingStatus,
};

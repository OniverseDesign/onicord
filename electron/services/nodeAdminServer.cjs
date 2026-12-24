const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function loadOrCreateAdminToken(dataDir, envToken = null) {
  if (envToken && String(envToken).trim()) {
    return { token: String(envToken).trim(), created: false, filePath: null };
  }
  const filePath = path.join(dataDir, "node-admin.json");
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed && typeof parsed.token === "string" && parsed.token.length >= 16) {
        return { token: parsed.token, created: false, filePath };
      }
    }
  } catch {}
  const token = crypto.randomBytes(24).toString("base64url");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify({ token, createdAt: Date.now() }, null, 2), { mode: 0o600 });
  return { token, created: true, filePath };
}

function loadNodeConfig(dataDir) {
  const filePath = path.join(dataDir, "node-config.json");
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed && typeof parsed === "object") {
        return { roomQuotas: parsed.roomQuotas && typeof parsed.roomQuotas === "object" ? parsed.roomQuotas : {} };
      }
    }
  } catch {}
  return { roomQuotas: {} };
}

function saveNodeConfig(dataDir, config) {
  const filePath = path.join(dataDir, "node-config.json");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(config, null, 2), "utf8");
}

function timingSafeTokenMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("PAYLOAD_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

/**
 * Minimal, self-contained HTML admin UI aligned with Onicord's design-system tokens
 * (dark/light adaptive surfaces, borders, radii, Roboto/Roboto Mono, semantic status colors).
 */
function renderAdminHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Onicord Node</title>
  <style>
    :root {
      --bg-base: #1e1e2e; --bg-surface: #252538; --bg-mantle: #181825; --bg-overlay: #313244;
      --text: #cdd6f4; --subtext: #bac2de; --muted: #8b92ad;
      --border: rgba(255,255,255,0.10); --border-strong: rgba(255,255,255,0.18);
      --accent: #cba6f7; --on-accent: #181825;
      --success: #a6e3a1; --danger: #f38ba8; --warning: #f9e2af;
      --r-outer: 22px; --r-inner: 14px; --r-btn: 10px;
    }
    @media (prefers-color-scheme: light) {
      :root {
        --bg-base: #f4f6fb; --bg-surface: #ffffff; --bg-mantle: #e9edf5; --bg-overlay: #dfe5f0;
        --text: #1e2433; --subtext: #3c465c; --muted: #64708a;
        --border: rgba(15,23,42,0.10); --border-strong: rgba(15,23,42,0.18);
        --accent: #7c3aed; --on-accent: #ffffff;
        --success: #16a34a; --danger: #dc2626; --warning: #d97706;
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Roboto, system-ui, -apple-system, sans-serif; background: var(--bg-mantle); color: var(--text); min-height: 100vh; padding: 24px 16px; }
    .wrap { max-width: 760px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .card { background: var(--bg-surface); border: 1px solid var(--border); border-radius: var(--r-outer); padding: 20px; }
    h1 { margin: 0 0 4px; font-size: 20px; }
    h2 { margin: 0 0 12px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    p.sub { margin: 0; color: var(--muted); font-size: 13px; }
    .mono { font-family: "Roboto Mono", ui-monospace, monospace; font-variant-numeric: tabular-nums; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
    .stat { background: var(--bg-base); border: 1px solid var(--border); border-radius: var(--r-inner); padding: 12px; }
    .stat .val { font-size: 20px; font-weight: 700; margin-top: 2px; }
    .stat .lbl { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; }
    input { flex: 1; min-width: 140px; height: 38px; padding: 0 12px; border-radius: var(--r-btn); border: 1px solid var(--border-strong); background: var(--bg-base); color: var(--text); font-size: 14px; outline: none; }
    input:focus { border-color: var(--accent); }
    button { height: 38px; padding: 0 16px; border-radius: var(--r-btn); border: 1px solid transparent; font-size: 13px; font-weight: 600; cursor: pointer; background: var(--accent); color: var(--on-accent); }
    button.sec { background: var(--bg-overlay); color: var(--text); border-color: var(--border); }
    button.danger { background: transparent; color: var(--danger); border-color: color-mix(in srgb, var(--danger) 35%, transparent); }
    .list { display: flex; flex-direction: column; gap: 8px; }
    .item { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px; background: var(--bg-base); border: 1px solid var(--border); border-radius: var(--r-inner); }
    .item .name { font-weight: 600; font-size: 14px; }
    .item .meta { font-size: 12px; color: var(--muted); }
    .dot { width: 8px; height: 8px; border-radius: 999px; background: var(--success); display: inline-block; margin-right: 6px; }
    .err { color: var(--danger); font-size: 13px; margin-top: 8px; }
    .hidden { display: none; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="row" style="justify-content: space-between;">
        <div>
          <h1>Onicord Node</h1>
          <p class="sub"><span class="dot"></span>Standalone P2P Archive Node</p>
        </div>
        <button id="refreshBtn" class="sec hidden">Refresh</button>
      </div>
    </div>

    <div id="authCard" class="card">
      <h2>Admin Token</h2>
      <div class="row">
        <input id="tokenInput" type="password" placeholder="Paste node-admin token..." />
        <button id="connectBtn">Connect</button>
      </div>
      <div id="authErr" class="err hidden"></div>
    </div>

    <div id="panel" class="hidden" style="display:flex;flex-direction:column;gap:16px;">
      <div class="card">
        <h2>Status</h2>
        <div class="stats">
          <div class="stat"><div class="lbl">Version</div><div id="stVersion" class="val mono">-</div></div>
          <div class="stat"><div class="lbl">Rooms</div><div id="stRooms" class="val mono">0</div></div>
          <div class="stat"><div class="lbl">Peers</div><div id="stPeers" class="val mono">0</div></div>
          <div class="stat"><div class="lbl">Uptime</div><div id="stUptime" class="val mono">0m</div></div>
        </div>
        <div class="row" style="margin-top:12px;">
          <button id="pruneBtn" class="sec">Prune CAS Cache</button>
          <span id="casMsg" class="sub"></span>
        </div>
      </div>

      <div class="card">
        <h2>Add Room</h2>
        <div class="row">
          <input id="roomCode" placeholder="Room code (8 hex chars)" maxlength="8" class="mono" />
          <input id="roomSecret" type="password" placeholder="Room secret (optional)" />
          <input id="roomName" placeholder="Display name (optional)" />
          <button id="addRoomBtn">Add</button>
        </div>
        <div id="roomErr" class="err hidden"></div>
      </div>

      <div class="card">
        <h2>Active Rooms</h2>
        <div id="roomsList" class="list"></div>
      </div>
    </div>
  </div>
  <script>
    let token = sessionStorage.getItem("onicord_node_token") || "";
    const $ = (id) => document.getElementById(id);
    async function api(path, opts = {}) {
      const res = await fetch(path, {
        ...opts,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, ...(opts.headers || {}) }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
      return data;
    }
    async function load() {
      try {
        const [st, rm] = await Promise.all([api("/api/status"), api("/api/rooms")]);
        $("authCard").classList.add("hidden");
        $("panel").classList.remove("hidden");
        $("refreshBtn").classList.remove("hidden");
        $("stVersion").textContent = st.version || "-";
        $("stRooms").textContent = String(st.roomCount || 0);
        $("stPeers").textContent = String(st.totalPeers || 0);
        $("stUptime").textContent = Math.floor((st.uptimeSec || 0) / 60) + "m";
        const list = $("roomsList");
        list.innerHTML = "";
        if (!rm.rooms || rm.rooms.length === 0) {
          list.innerHTML = '<div class="sub">No rooms configured yet.</div>';
          return;
        }
        for (const r of rm.rooms) {
          const el = document.createElement("div");
          el.className = "item";
          const info = document.createElement("div");
          const name = document.createElement("div"); name.className = "name"; name.textContent = r.name || r.roomCode;
          const meta = document.createElement("div"); meta.className = "meta mono"; meta.textContent = r.roomCode + " · " + (r.peerCount || 0) + " peers";
          info.append(name, meta);
          const del = document.createElement("button"); del.className = "danger"; del.textContent = "Remove";
          del.onclick = async () => { await api("/api/rooms/" + encodeURIComponent(r.roomCode), { method: "DELETE" }); load(); };
          el.append(info, del);
          list.appendChild(el);
        }
      } catch (e) {
        $("authErr").textContent = "Authentication failed: " + e.message;
        $("authErr").classList.remove("hidden");
        $("authCard").classList.remove("hidden");
        $("panel").classList.add("hidden");
      }
    }
    $("connectBtn").onclick = () => { token = $("tokenInput").value.trim(); sessionStorage.setItem("onicord_node_token", token); $("authErr").classList.add("hidden"); load(); };
    $("refreshBtn").onclick = load;
    $("pruneBtn").onclick = async () => { await api("/api/cas/prune", { method: "POST" }); $("casMsg").textContent = "Cache pruned."; };
    $("addRoomBtn").onclick = async () => {
      $("roomErr").classList.add("hidden");
      try {
        await api("/api/rooms", {
          method: "POST",
          body: JSON.stringify({ roomCode: $("roomCode").value.trim(), roomSecret: $("roomSecret").value.trim() || null, name: $("roomName").value.trim() || null })
        });
        $("roomCode").value = ""; $("roomSecret").value = ""; $("roomName").value = "";
        load();
      } catch (e) {
        $("roomErr").textContent = e.message;
        $("roomErr").classList.remove("hidden");
      }
    };
    if (token) load();
  </script>
</body>
</html>`;
}

function createNodeAdminServer({
  dataDir,
  version = "0.0.0",
  host = "127.0.0.1",
  port = 47820,
  token = null,
  enableUi = false,
  getStatus,
  listRooms,
  addRoom,
  removeRoom,
  pruneCas,
}) {
  const tokenInfo = loadOrCreateAdminToken(dataDir, token);
  const config = loadNodeConfig(dataDir);

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || "/", `http://${host}:${port}`);
    const pathname = urlObj.pathname;

    // Public lightweight health check
    if (req.method === "GET" && pathname === "/health") {
      return sendJson(res, 200, { status: "ok", version });
    }

    // Optional lightweight web admin UI (no secrets embedded)
    if (enableUi && req.method === "GET" && pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      return res.end(renderAdminHtml());
    }

    // All /api/* endpoints require Bearer authentication
    if (pathname.startsWith("/api/")) {
      const authHeader = req.headers.authorization || "";
      const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      if (!timingSafeTokenMatch(provided, tokenInfo.token)) {
        return sendJson(res, 401, { error: "Unauthorized" });
      }
    }

    try {
      if (req.method === "GET" && pathname === "/api/status") {
        const status = typeof getStatus === "function" ? await getStatus() : {};
        return sendJson(res, 200, {
          status: "ok",
          version,
          uptimeSec: Math.floor(process.uptime()),
          memoryMB: Math.round(process.memoryUsage().rss / (1024 * 1024)),
          ...status,
        });
      }

      if (req.method === "GET" && pathname === "/api/rooms") {
        const rawRooms = typeof listRooms === "function" ? await listRooms() : [];
        // Never expose roomSecret over API
        const rooms = rawRooms.map((r) => ({
          roomCode: r.roomCode,
          name: r.name || r.roomCode,
          peerCount: Number(r.peerCount || 0),
          maxCasBytes: config.roomQuotas[r.roomCode]?.maxCasBytes ?? null,
          maxAgeDays: config.roomQuotas[r.roomCode]?.maxAgeDays ?? null,
        }));
        return sendJson(res, 200, { rooms });
      }

      if (req.method === "POST" && pathname === "/api/rooms") {
        const body = await readJsonBody(req);
        const roomCode = String(body.roomCode || "").trim().toUpperCase();
        if (!/^[A-F0-9]{8}$/.test(roomCode)) {
          return sendJson(res, 400, { error: "Invalid roomCode (expected 8 hex chars)" });
        }
        const roomSecret = body.roomSecret ? String(body.roomSecret).trim() : null;
        const name = body.name ? String(body.name).trim() : `Room ${roomCode}`;
        if (body.maxCasBytes || body.maxAgeDays) {
          config.roomQuotas[roomCode] = {
            maxCasBytes: Number(body.maxCasBytes) || null,
            maxAgeDays: Number(body.maxAgeDays) || null,
          };
          saveNodeConfig(dataDir, config);
        }
        if (typeof addRoom === "function") {
          await addRoom({ roomCode, roomSecret, name });
        }
        return sendJson(res, 201, { ok: true, roomCode, name });
      }

      const deleteMatch = pathname.match(/^\/api\/rooms\/([A-Fa-f0-9]{8})$/);
      if (req.method === "DELETE" && deleteMatch) {
        const roomCode = deleteMatch[1].toUpperCase();
        delete config.roomQuotas[roomCode];
        saveNodeConfig(dataDir, config);
        if (typeof removeRoom === "function") {
          await removeRoom(roomCode);
        }
        return sendJson(res, 200, { ok: true, roomCode });
      }

      if (req.method === "POST" && pathname === "/api/cas/prune") {
        if (typeof pruneCas === "function") {
          await pruneCas();
        }
        return sendJson(res, 200, { ok: true });
      }

      return sendJson(res, 404, { error: "Not Found" });
    } catch (err) {
      const msg = err?.message || "Internal Error";
      const code = msg === "INVALID_JSON" ? 400 : msg === "PAYLOAD_TOO_LARGE" ? 413 : 500;
      return sendJson(res, code, { error: msg });
    }
  });

  return {
    server,
    token: tokenInfo.token,
    tokenCreated: tokenInfo.created,
    host,
    port,
    start: () =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => resolve({ host, port, token: tokenInfo.token, created: tokenInfo.created }));
      }),
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

module.exports = {
  createNodeAdminServer,
  loadOrCreateAdminToken,
  loadNodeConfig,
  saveNodeConfig,
};

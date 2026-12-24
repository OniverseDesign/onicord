const { ipcMain, app, safeStorage } = require("electron");
const { DbManager } = require("../../storage/dbManager.cjs");

const SETTINGS_KEY = "node_admin_config";

function getDb() {
  return DbManager.getInstance(app.getPath("userData")).getGlobalDb("app_config");
}

function readStoredConfig() {
  try {
    const row = getDb().prepare("SELECT value_json FROM app_settings WHERE key = ?").get(SETTINGS_KEY);
    if (!row?.value_json) return { url: "http://127.0.0.1:47820", token: "" };
    const parsed = JSON.parse(row.value_json);
    let token = "";
    if (parsed.tokenEnc && safeStorage.isEncryptionAvailable()) {
      try {
        token = safeStorage.decryptString(Buffer.from(parsed.tokenEnc, "base64"));
      } catch {}
    } else if (typeof parsed.tokenPlain === "string") {
      token = parsed.tokenPlain;
    }
    return {
      url: String(parsed.url || "http://127.0.0.1:47820").replace(/\/+$/, ""),
      token,
    };
  } catch {
    return { url: "http://127.0.0.1:47820", token: "" };
  }
}

function saveStoredConfig({ url, token }) {
  const cleanUrl = String(url || "").trim().replace(/\/+$/, "");
  const cleanToken = String(token || "").trim();
  const payload = { url: cleanUrl };
  if (cleanToken) {
    if (safeStorage.isEncryptionAvailable()) {
      payload.tokenEnc = safeStorage.encryptString(cleanToken).toString("base64");
    } else {
      payload.tokenPlain = cleanToken;
    }
  }
  getDb()
    .prepare(
      "INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .run(SETTINGS_KEY, JSON.stringify(payload), Date.now());
  return { ok: true, url: cleanUrl, hasToken: Boolean(cleanToken) };
}

async function nodeFetch(endpoint, options = {}) {
  const cfg = readStoredConfig();
  if (!cfg.url) throw new Error("Node URL is not configured");
  const parsed = new URL(cfg.url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Node URL must use http:// or https://");
  }
  const res = await fetch(`${cfg.url}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function registerNodeAdminHandlers() {
  ipcMain.handle("nodeAdmin:get-config", () => {
    const cfg = readStoredConfig();
    return { url: cfg.url, hasToken: Boolean(cfg.token) };
  });

  ipcMain.handle("nodeAdmin:save-config", (_event, payload) => {
    return saveStoredConfig(payload || {});
  });

  ipcMain.handle("nodeAdmin:get-status", async () => {
    const [status, roomsRes] = await Promise.all([
      nodeFetch("/api/status"),
      nodeFetch("/api/rooms"),
    ]);
    return { status, rooms: roomsRes.rooms || [] };
  });

  ipcMain.handle("nodeAdmin:add-room", async (_event, payload) => {
    return nodeFetch("/api/rooms", {
      method: "POST",
      body: JSON.stringify({
        roomCode: payload?.roomCode,
        roomSecret: payload?.roomSecret || null,
        name: payload?.name || null,
        maxCasBytes: payload?.maxCasBytes || null,
      }),
    });
  });

  ipcMain.handle("nodeAdmin:remove-room", async (_event, roomCode) => {
    const code = String(roomCode || "").trim().toUpperCase();
    return nodeFetch(`/api/rooms/${encodeURIComponent(code)}`, {
      method: "DELETE",
    });
  });

  ipcMain.handle("nodeAdmin:prune-cas", async () => {
    return nodeFetch("/api/cas/prune", { method: "POST" });
  });
}

module.exports = { registerNodeAdminHandlers };

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const net = require("net");
const os = require("os");
const path = require("path");
const { spawn, execFileSync } = require("child_process");
const binManagerDefault = require("./binManagerService.cjs");

const DEFAULT_MAX_LOCAL_PLAYERS = 4;
const VIGEMBUS_RELEASE_URL = "https://github.com/nefarius/ViGEmBus/releases/latest";
const SUNSHINE_PORTS = [47984, 47989, 47990, 47998, 47999, 48000, 48002, 48010];

function findFreePort(startPort = 48080, endPort = 48099) {
  return new Promise((resolve) => {
    const tryPort = (port) => {
      if (port > endPort) return resolve(startPort);
      const srv = net.createServer();
      srv.unref();
      srv.once("error", () => tryPort(port + 1));
      srv.listen(port, "127.0.0.1", () => {
        srv.close(() => resolve(port));
      });
    };
    tryPort(startPort);
  });
}

function waitForHttpReady(url, timeoutMs = 5000, { require200 = false } = {}) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const attempt = () => {
      const req = http.get(url, { timeout: 500 }, (res) => {
        res.resume();
        const isReady = require200
          ? res.statusCode === 200
          : Boolean(res.statusCode && res.statusCode < 500);
        if (isReady) {
          return resolve(true);
        }
        if (Date.now() - startedAt >= timeoutMs) return resolve(false);
        setTimeout(attempt, 150);
      });
      req.on("error", () => {
        if (Date.now() - startedAt >= timeoutMs) return resolve(false);
        setTimeout(attempt, 150);
      });
      req.on("timeout", () => {
        req.destroy();
        if (Date.now() - startedAt >= timeoutMs) return resolve(false);
        setTimeout(attempt, 150);
      });
    };
    attempt();
  });
}

function httpJsonRequest(urlStr, { method = "GET", headers = {}, body = null, timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: {
          "X-Onicord-User": "onicord",
          ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try {
            resolve({ status: res.statusCode || 0, data: text ? JSON.parse(text) : null, text });
          } catch {
            resolve({ status: res.statusCode || 0, data: null, text });
          }
        });
        res.on("error", reject);
      }
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error(`Timeout calling ${urlStr}`)));
    if (payload) req.write(payload);
    req.end();
  });
}

function attachStderrLogger(proc, tag) {
  if (proc?.stderr && typeof proc.stderr.on === "function") {
    proc.stderr.on("data", (chunk) => {
      const text = String(chunk || "").trim();
      if (text) console.error(`[${tag}] ${text}`);
    });
  }
  if (proc?.stdout && typeof proc.stdout.on === "function") {
    proc.stdout.on("data", (chunk) => {
      const text = String(chunk || "").trim();
      if (text && /(error|failed|fatal|warning)/i.test(text)) {
        console.error(`[${tag}] ${text}`);
      }
    });
  }
}

function buildSunshineConfig({ port = 47989, origin = "http://127.0.0.1", appsPath = null } = {}) {
  const lines = [
    `port = ${Number(port) || 47989}`,
    `origin_web_ui_allowed = pc`,
    `upnp = disabled`,
    `fec_percentage = 20`,
    `min_log_level = warning`,
  ];
  if (appsPath) {
    lines.push(`file_apps = ${appsPath}`);
  }
  lines.push(`# Managed by Onicord (${origin})`);
  return lines.join("\n") + "\n";
}

function getDriverStatus(platform = process.platform, { fsExistsSync = fs.existsSync } = {}) {
  if (platform === "win32") {
    const driverPath = "C:\\Windows\\System32\\drivers\\ViGEmBus.sys";
    const vigemInstalled = Boolean(fsExistsSync(driverPath));
    return {
      platform,
      driverName: "ViGEmBus",
      ready: vigemInstalled,
      requiresInstall: !vigemInstalled,
      supportedAsHostGamepad: true,
      supportedAsGuestGamepad: true,
    };
  }
  if (platform === "linux") {
    const uinputReady = Boolean(fsExistsSync("/dev/uinput"));
    return {
      platform,
      driverName: "uinput",
      ready: uinputReady,
      requiresInstall: false,
      supportedAsHostGamepad: true,
      supportedAsGuestGamepad: true,
    };
  }
  return {
    platform,
    driverName: null,
    ready: true,
    requiresInstall: false,
    supportedAsHostGamepad: false,
    supportedAsGuestGamepad: true,
    note: "macOS host virtual gamepad support is limited by the OS; guest physical gamepads work normally.",
  };
}

function isForegroundMatchingGame({ procName = "", winTitle = "", gameExe = "", gameName = "" } = {}) {
  const proc = String(procName || "").toLowerCase().replace(/\.exe$/i, "").trim();
  const title = String(winTitle || "").toLowerCase().trim();
  const exeBase = String(gameExe || "").toLowerCase().replace(/\.exe$/i, "").trim();
  const nameLower = String(gameName || "").toLowerCase().trim();
  const nameAlnum = nameLower.replace(/[^a-z0-9]/g, "");
  const procAlnum = proc.replace(/[^a-z0-9]/g, "");

  if (exeBase) {
    if (proc === exeBase || proc.startsWith(exeBase) || (proc.length >= 4 && exeBase.startsWith(proc))) {
      return true;
    }
  }
  if (nameLower.length >= 3 && title.includes(nameLower)) {
    return true;
  }
  if (nameAlnum.length >= 4) {
    if (
      procAlnum === nameAlnum ||
      procAlnum.includes(nameAlnum) ||
      (procAlnum.length >= 4 && nameAlnum.includes(procAlnum))
    ) {
      return true;
    }
  }
  return false;
}

class RemotePlayService {
  constructor({
    spawnFn = spawn,
    binManager = binManagerDefault,
    onBroadcast = null,
    onStatusChange = null,
    getLanVirtualIp = null,
    ensureLanTunnel = null,
    stopOwnedLanTunnel = null,
  } = {}) {
    this._spawnFn = spawnFn;
    this._binManager = binManager;
    this._onBroadcast = onBroadcast;
    this._onStatusChange = onStatusChange;
    this._getLanVirtualIp = getLanVirtualIp;
    this._ensureLanTunnel = ensureLanTunnel;
    this._stopOwnedLanTunnel = stopOwnedLanTunnel;
    this._ownedLanTunnel = false;
    this._sunshineProc = null;
    this._bridgeProc = null;
    this._moonlightProc = null;
    this._focusWatcherProc = null;
    this._session = null;
    this._localPeerId = null;
    this._authHeaderPorts = new Set();
    this._bridgePort = null;
  }

  _ensureBridgeAuthHeader(port) {
    if (!port || this._authHeaderPorts.has(port)) return;
    try {
      const { session } = require("electron");
      const defaultSession = session?.defaultSession;
      if (!defaultSession?.webRequest?.onBeforeSendHeaders) return;
      defaultSession.webRequest.onBeforeSendHeaders(
        { urls: [`http://127.0.0.1:${port}/*`] },
        (details, callback) => {
          details.requestHeaders["X-Onicord-User"] = "onicord";
          callback({ requestHeaders: details.requestHeaders });
        }
      );
      this._authHeaderPorts.add(port);
    } catch (_) {}
  }

  _clearBridgeAuthHeaders() {
    if (this._authHeaderPorts.size === 0) return;
    try {
      const { session } = require("electron");
      const defaultSession = session?.defaultSession;
      if (defaultSession?.webRequest?.onBeforeSendHeaders) {
        defaultSession.webRequest.onBeforeSendHeaders(null);
      }
    } catch (_) {}
    this._authHeaderPorts.clear();
  }

  setCallbacks({ onBroadcast, onStatusChange, getLanVirtualIp, ensureLanTunnel, stopOwnedLanTunnel } = {}) {
    if (typeof onBroadcast === "function") this._onBroadcast = onBroadcast;
    if (typeof onStatusChange === "function") this._onStatusChange = onStatusChange;
    if (typeof getLanVirtualIp === "function") this._getLanVirtualIp = getLanVirtualIp;
    if (typeof ensureLanTunnel === "function") this._ensureLanTunnel = ensureLanTunnel;
    if (typeof stopOwnedLanTunnel === "function") this._stopOwnedLanTunnel = stopOwnedLanTunnel;
  }

  getStatus() {
    if (!this._session) {
      return {
        active: false,
        sessionId: null,
        roomCode: null,
        voiceChannelId: null,
        gameName: null,
        hostPeerId: null,
        isHost: false,
        hostIp: null,
        bridgeUrl: null,
        streamReady: false,
        hostGameFocused: true,
        maxLocalPlayers: DEFAULT_MAX_LOCAL_PLAYERS,
        playerCount: 0,
        globalPermissions: { gamepad: false, mouse: false, keyboard: false },
        guests: [],
        driver: getDriverStatus(),
      };
    }

    const guests = Array.from(this._session.guests.values()).map((g) => ({
      peerId: g.peerId,
      nickname: g.nickname,
      view: true,
      gamepad: Boolean(g.gamepad),
      mouse: Boolean(g.mouse),
      keyboard: Boolean(g.keyboard),
      slot: g.slot ?? null,
    }));

    return {
      active: true,
      sessionId: this._session.sessionId,
      roomCode: this._session.roomCode,
      voiceChannelId: this._session.voiceChannelId,
      gameName: this._session.gameName,
      hostPeerId: this._session.hostPeerId,
      isHost: this._session.hostPeerId === this._localPeerId,
      hostIp: this._session.hostIp || null,
      bridgeUrl: this._session.bridgeUrl || null,
      streamReady: Boolean(this._sunshineProc || this._bridgeProc),
      hostGameFocused: this._session.hostGameFocused !== false,
      maxLocalPlayers: this._session.maxLocalPlayers,
      playerCount: 1 + guests.length,
      globalPermissions: {
        gamepad: Boolean(this._session.globalPermissions?.gamepad),
        mouse: Boolean(this._session.globalPermissions?.mouse),
        keyboard: Boolean(this._session.globalPermissions?.keyboard),
      },
      guests,
      driver: getDriverStatus(),
    };
  }

  _emitStatus() {
    const status = this.getStatus();
    if (typeof this._onStatusChange === "function") {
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

  setHostGameFocused(focused, { broadcast = false } = {}) {
    if (!this._session) return this.getStatus();
    const nextFocused = Boolean(focused);
    this._session.hostGameFocused = nextFocused;
    if (broadcast) {
      this._emitBroadcast("remote-play:focus-state", {
        sessionId: this._session.sessionId,
        voiceChannelId: this._session.voiceChannelId,
        hostGameFocused: nextFocused,
      });
    }
    return this._emitStatus();
  }

  _startFocusWatcher({ gameExe, gameName }) {
    if (process.platform !== "win32" || this._spawnFn !== spawn) return;
    if (this._focusWatcherProc) {
      try {
        this._focusWatcherProc.kill("SIGTERM");
      } catch (_) {}
      this._focusWatcherProc = null;
    }

    const exeBaseForWatch = String(gameExe || "")
      .toLowerCase()
      .replace(/\.exe$/i, "")
      .replace(/[^a-z0-9_.\- ]/gi, "");

    const psScript = [
      "Add-Type @'",
      "using System;",
      "using System.Runtime.InteropServices;",
      "using System.Text;",
      "public static class OnicordFgHelper {",
      "  [DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow();",
      "  [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);",
      "  [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);",
      "}",
      "'@",
      "$lastHwnd = [IntPtr]::Zero",
      "$last = ''",
      "$tick = 0",
      "$sb = New-Object System.Text.StringBuilder 512",
      "while ($true) {",
      "  try {",
      "    $hwnd = [OnicordFgHelper]::GetForegroundWindow()",
      "    if ($hwnd -ne [IntPtr]::Zero -and $hwnd -ne $lastHwnd) {",
      "      $lastHwnd = $hwnd",
      "      $wpid = [uint32]0",
      "      [void][OnicordFgHelper]::GetWindowThreadProcessId($hwnd, [ref]$wpid)",
      "      $pname = ''",
      "      if ($wpid -gt 0) {",
      "        $p = Get-Process -Id $wpid -ErrorAction SilentlyContinue",
      "        if ($p) { $pname = $p.ProcessName }",
      "      }",
      "      $sb.Length = 0",
      "      [void][OnicordFgHelper]::GetWindowText($hwnd, $sb, $sb.Capacity)",
      "      $title = $sb.ToString() -replace '[\\r\\n]+', ' '",
      "      $sig = \"$pname|$title\"",
      "      if ($sig -ne $last) {",
      "        $last = $sig",
      "        [Console]::Out.WriteLine(\"FG|$sig\")",
      "        [Console]::Out.Flush()",
      "      }",
      "    }",
      ...(exeBaseForWatch
        ? [
            "    $tick = $tick + 1",
            "    if ($tick -ge 2) {",
            "      $tick = 0",
            `      $alive = Get-Process -Name '${exeBaseForWatch}' -ErrorAction SilentlyContinue`,
            "      if (-not $alive) {",
            "        [Console]::Out.WriteLine('GAME_EXITED')",
            "        [Console]::Out.Flush()",
            "        break",
            "      }",
            "    }",
          ]
        : []),
      "  } catch {}",
      "  Start-Sleep -Milliseconds 1000",
      "}",
    ].join("\n");

    try {
      const proc = this._spawnFn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psScript],
        { stdio: ["ignore", "pipe", "ignore"], windowsHide: true }
      );
      this._focusWatcherProc = proc;
      let buf = "";
      proc.stdout?.on("data", (chunk) => {
        buf += String(chunk || "");
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        for (const line of lines) {
          if (line === "GAME_EXITED") {
            if (this._session && this._session.hostPeerId === this._localPeerId) {
              this.stopSession("game_closed");
            }
            return;
          }
          if (!line.startsWith("FG|")) continue;
          const rest = line.slice(3);
          const sep = rest.indexOf("|");
          const procName = sep >= 0 ? rest.slice(0, sep) : rest;
          const winTitle = sep >= 0 ? rest.slice(sep + 1) : "";
          const focused = isForegroundMatchingGame({ procName, winTitle, gameExe, gameName });
          if (this._session && this._session.hostGameFocused !== focused) {
            this.setHostGameFocused(focused, { broadcast: true });
          }
        }
      });
      proc.on?.("exit", () => {
        if (this._focusWatcherProc === proc) {
          this._focusWatcherProc = null;
        }
      });
    } catch (err) {
      console.error("[RemotePlay] Focus watcher warning:", err?.message || err);
    }
  }

  _nextAvailableSlot() {
    if (!this._session) return null;
    const used = new Set(
      Array.from(this._session.guests.values())
        .map((g) => g.slot)
        .filter((s) => Number.isInteger(s) && s >= 1)
    );
    const maxSlots = this._session.maxLocalPlayers || DEFAULT_MAX_LOCAL_PLAYERS;
    for (let slot = 1; slot <= maxSlots; slot++) {
      if (!used.has(slot)) return slot;
    }
    return null;
  }

  async startHost({ roomCode, voiceChannelId, gameName, gameExe = null, peerId, maxLocalPlayers = DEFAULT_MAX_LOCAL_PLAYERS }) {
    if (this._session) {
      this.stopSession("replaced");
    }

    const sessionId = crypto.randomUUID();
    let hostIp = typeof this._getLanVirtualIp === "function" ? this._getLanVirtualIp() : null;
    let lanTunnelOffer = null;
    const sunshinePort = 47989;

    // Auto-start an ephemeral EasyTier tunnel when no LAN Virtual session is active (B3)
    if (!hostIp && this._spawnFn === spawn && typeof this._ensureLanTunnel === "function") {
      try {
        const tunnel = await this._ensureLanTunnel({
          role: "host",
          roomCode,
          voiceChannelId,
          gameName: gameName || "Remote Play",
          defaultPorts: SUNSHINE_PORTS,
          peerId,
          preferNoTun: true,
        });
        if (tunnel?.virtualIp) {
          hostIp = tunnel.virtualIp;
          lanTunnelOffer = tunnel.offer || null;
          this._ownedLanTunnel = Boolean(tunnel.owned);
        }
      } catch (err) {
        console.error("[RemotePlay] Auto EasyTier tunnel warning:", err?.message || err);
      }
    }

    // Attempt to start Sunshine headless if binary manager provides it
    if (this._binManager && typeof this._binManager.ensureRemotePlayBins === "function") {
      try {
        const bins = await this._binManager.ensureRemotePlayBins({ role: "host", includeNativeMoonlight: false });
        if (bins?.sunshine) {
          const sunshineDir = path.dirname(bins.sunshine);
          const configDir = path.join(sunshineDir, "config");
          fs.mkdirSync(configDir, { recursive: true });
          const appsPath = path.join(configDir, "apps.json");
          if (!fs.existsSync(appsPath)) {
            fs.writeFileSync(
              appsPath,
              JSON.stringify({ env: {}, apps: [{ name: "Desktop", "image-path": "desktop.png" }] }, null, 2),
              "utf8"
            );
          }
          const confPath = path.join(configDir, "onicord-sunshine.conf");
          fs.writeFileSync(confPath, buildSunshineConfig({ port: sunshinePort, appsPath }), "utf8");

          // Launch with `-0` so Sunshine reads pairing PINs directly from stdin (no HTTPS creds race/timeout)
          this._sunshineProc = this._spawnFn(bins.sunshine, ["-0", confPath], {
            cwd: sunshineDir,
            stdio: "pipe",
            windowsHide: true,
          });
          attachStderrLogger(this._sunshineProc, "Sunshine");
          if (this._spawnFn === spawn) {
            const ready = await waitForHttpReady(
              `http://127.0.0.1:${sunshinePort}/serverinfo`,
              30000,
              { require200: true }
            );
            if (ready) {
              await new Promise((r) => setTimeout(r, 500));
            }
          }
        }
      } catch (err) {
        console.error("[RemotePlay] Host start warning:", err?.message || err);
        this._sunshineProc = null;
      }
    }

    this._localPeerId = peerId;
    this._session = {
      sessionId,
      roomCode,
      voiceChannelId,
      gameName: gameName || "Remote Play",
      gameExe: gameExe || null,
      hostPeerId: peerId,
      hostIp: hostIp || "127.0.0.1",
      bridgeUrl: null,
      hostGameFocused: true,
      maxLocalPlayers: Math.max(1, Math.min(4, Number(maxLocalPlayers) || DEFAULT_MAX_LOCAL_PLAYERS)),
      globalPermissions: { gamepad: false, mouse: false, keyboard: false },
      guests: new Map(),
    };

    this._startFocusWatcher({ gameExe, gameName: this._session.gameName });

    this._emitBroadcast("remote-play:session-offer", {
      sessionId,
      roomCode,
      voiceChannelId,
      gameName: this._session.gameName,
      hostPeerId: peerId,
      hostIp: this._session.hostIp,
      hostGameFocused: true,
      maxLocalPlayers: this._session.maxLocalPlayers,
      globalPermissions: { ...this._session.globalPermissions },
      ...(lanTunnelOffer ? { lanTunnelOffer } : {}),
    });

    return this._emitStatus();
  }

  async joinSession({ offer, peerId, nickname = "Guest" }) {
    if (!offer || !offer.hostPeerId) {
      throw new Error("Invalid Remote Play session offer");
    }
    if (this._session) {
      this.stopSession("replaced");
    }

    // Resolve effectiveHostIp: prefer direct 127.0.0.1 if Sunshine is reachable locally (same PC),
    // otherwise join the EasyTier tunnel (and use 127.0.0.1 if EasyTier fell back to --no-tun).
    let effectiveHostIp = offer.hostIp || "127.0.0.1";
    const currentLanIp = typeof this._getLanVirtualIp === "function" ? this._getLanVirtualIp() : null;
    if (this._spawnFn === spawn) {
      const samePcHostReady = await waitForHttpReady("http://127.0.0.1:47989/serverinfo", 800, {
        require200: true,
      });
      if (samePcHostReady) {
        effectiveHostIp = "127.0.0.1";
      } else if (
        !currentLanIp &&
        offer.lanTunnelOffer &&
        typeof this._ensureLanTunnel === "function"
      ) {
        try {
          const tunnel = await this._ensureLanTunnel({
            role: "guest",
            offer: offer.lanTunnelOffer,
            peerId,
            nickname,
            preferNoTun: true,
          });
          if (tunnel?.owned) {
            this._ownedLanTunnel = true;
          }
          if (tunnel?.mode === "no-tun") {
            effectiveHostIp = "127.0.0.1";
          }
        } catch (err) {
          console.error("[RemotePlay] Guest EasyTier tunnel warning:", err?.message || err);
        }
      } else if (currentLanIp && typeof this._ensureLanTunnel === "function") {
        try {
          const tunnel = await this._ensureLanTunnel({ role: "status" });
          if (tunnel?.mode === "no-tun") {
            effectiveHostIp = "127.0.0.1";
          }
        } catch (_) {}
      }
    }

    let bridgeUrl = null;
    let bridgePort = 48080;
    let bridgeReadyForAutoPair = false;
    if (this._binManager && typeof this._binManager.ensureRemotePlayBins === "function") {
      try {
        const bins = await this._binManager.ensureRemotePlayBins({ role: "guest", includeNativeMoonlight: false });
        if (bins?.moonlightWeb) {
          bridgePort = this._spawnFn === spawn ? await findFreePort(48080, 48099) : 48080;
          this._bridgePort = bridgePort;
          const bridgeDir = path.dirname(bins.moonlightWeb);
          const candidateUrl = `http://127.0.0.1:${bridgePort}`;
          this._ensureBridgeAuthHeader(bridgePort);
          this._bridgeProc = this._spawnFn(
            bins.moonlightWeb,
            [
              "--bind-address", `127.0.0.1:${bridgePort}`,
              "--forwarded-header", "X-Onicord-User",
              "--webrtc-include-loopback-candidates", "true",
              "--disable-default-webrtc-ice-servers",
            ],
            { cwd: bridgeDir, stdio: "pipe", windowsHide: true }
          );
          attachStderrLogger(this._bridgeProc, "MoonlightWeb");
          const ready = this._spawnFn === spawn ? await waitForHttpReady(candidateUrl, 5000) : true;
          // In live mode, keep bridgeUrl null until auto-pairing resolves /stream.html?hostId=...&appId=...
          bridgeUrl = this._spawnFn === spawn ? null : ready ? candidateUrl : null;
          bridgeReadyForAutoPair = Boolean(ready && this._spawnFn === spawn);
        }
      } catch (err) {
        console.error("[RemotePlay] Guest bridge warning:", err?.message || err);
        this._bridgeProc = null;
        bridgeUrl = null;
      }
      // Pre-download native Moonlight in the background so opening it later is instant
      if (this._spawnFn === spawn) {
        this._binManager.ensureRemotePlayBins({ role: "moonlight", includeNativeMoonlight: true }).catch(() => {});
      }
    }

    this._localPeerId = peerId;
    this._session = {
      sessionId: offer.sessionId || crypto.randomUUID(),
      roomCode: offer.roomCode,
      voiceChannelId: offer.voiceChannelId,
      gameName: offer.gameName || "Remote Play",
      hostPeerId: offer.hostPeerId,
      hostIp: effectiveHostIp,
      bridgeUrl,
      hostGameFocused: offer.hostGameFocused !== false,
      maxLocalPlayers: offer.maxLocalPlayers || DEFAULT_MAX_LOCAL_PLAYERS,
      globalPermissions: {
        gamepad: Boolean(offer.globalPermissions?.gamepad),
        mouse: Boolean(offer.globalPermissions?.mouse),
        keyboard: Boolean(offer.globalPermissions?.keyboard),
      },
      guests: new Map(),
    };

    // Every guest starts strictly in view-only mode unless host already enabled global permissions
    this._session.guests.set(peerId, {
      peerId,
      nickname,
      view: true,
      gamepad: Boolean(this._session.globalPermissions.gamepad),
      mouse: Boolean(this._session.globalPermissions.mouse),
      keyboard: Boolean(this._session.globalPermissions.keyboard),
      slot: this._session.globalPermissions.gamepad ? this._nextAvailableSlot() : null,
    });

    this._emitBroadcast("remote-play:guest-joined", {
      sessionId: this._session.sessionId,
      voiceChannelId: this._session.voiceChannelId,
      peerId,
      nickname,
    });

    const emitted = this._emitStatus();

    // Auto-pair with host Sunshine and jump directly into /stream.html?hostId=...&appId=...
    if (bridgeReadyForAutoPair) {
      this._autoPairAndResolveStreamUrl({
        bridgePort,
        hostIp: effectiveHostIp,
        httpPort: 47989,
      }).catch((err) => {
        console.error("[RemotePlay] Auto-pair warning:", err?.message || err);
        if (this._session && !this._session.bridgeUrl) {
          this._session.bridgeUrl = `http://127.0.0.1:${bridgePort}`;
          this._emitStatus();
        }
      });
    }

    return emitted;
  }

  addGuest({ peerId, nickname = "Guest" }) {
    if (!this._session || !peerId || peerId === this._session.hostPeerId) {
      return this.getStatus();
    }
    if (!this._session.guests.has(peerId)) {
      const gp = Boolean(this._session.globalPermissions?.gamepad);
      const nextSlot = gp ? this._nextAvailableSlot() : null;
      this._session.guests.set(peerId, {
        peerId,
        nickname,
        view: true,
        gamepad: gp && nextSlot != null,
        mouse: Boolean(this._session.globalPermissions?.mouse),
        keyboard: Boolean(this._session.globalPermissions?.keyboard),
        slot: nextSlot,
      });
    }
    if (this._session.hostGameFocused === false) {
      this._emitBroadcast("remote-play:focus-state", {
        sessionId: this._session.sessionId,
        voiceChannelId: this._session.voiceChannelId,
        hostGameFocused: false,
      });
    }
    return this._emitStatus();
  }

  setGlobalPermissions({ gamepad, mouse, keyboard } = {}, { broadcast = true } = {}) {
    if (!this._session) return this.getStatus();
    if (!this._session.globalPermissions) {
      this._session.globalPermissions = { gamepad: false, mouse: false, keyboard: false };
    }
    const gp = this._session.globalPermissions;
    if (typeof gamepad === "boolean") gp.gamepad = gamepad;
    if (typeof mouse === "boolean") gp.mouse = mouse;
    if (typeof keyboard === "boolean") gp.keyboard = keyboard;

    for (const guest of this._session.guests.values()) {
      if (typeof gamepad === "boolean") {
        guest.gamepad = gamepad;
        if (gamepad && guest.slot == null) {
          guest.slot = this._nextAvailableSlot();
          if (guest.slot == null) {
            guest.gamepad = false;
          }
        } else if (!gamepad) {
          guest.slot = null;
        }
      }
      if (typeof mouse === "boolean") {
        guest.mouse = mouse;
      }
      if (typeof keyboard === "boolean") {
        guest.keyboard = keyboard;
      }
    }

    if (broadcast) {
      this._emitBroadcast("remote-play:permissions-update", {
        sessionId: this._session.sessionId,
        applyAll: true,
        globalPermissions: { ...gp },
      });
    }

    return this._emitStatus();
  }

  revokeAllInput({ broadcast = true } = {}) {
    if (!this._session) return this.getStatus();
    this._session.globalPermissions = { gamepad: false, mouse: false, keyboard: false };
    for (const guest of this._session.guests.values()) {
      guest.gamepad = false;
      guest.mouse = false;
      guest.keyboard = false;
      guest.slot = null;
    }
    if (broadcast) {
      this._emitBroadcast("remote-play:permissions-update", {
        sessionId: this._session.sessionId,
        revokeAll: true,
      });
    }
    return this._emitStatus();
  }

  handleParticipantLeft(peerId) {
    if (!this._session || !peerId) return this.getStatus();
    if (peerId === this._session.hostPeerId) {
      return this.stopSession("host_left");
    }
    this._session.guests.delete(peerId);
    return this._emitStatus();
  }

  async launchNativeMoonlight({ hostIp, appName = "Desktop" } = {}) {
    const bins = await this._binManager.ensureRemotePlayBins({ role: "moonlight", includeNativeMoonlight: true });
    const moonlightPath = bins?.moonlight;
    if (!moonlightPath) {
      throw new Error("Native Moonlight binary is not available");
    }
    const targetHost = hostIp || this._session?.hostIp;
    if (!targetHost) {
      throw new Error("No host IP available for Moonlight");
    }
    const proc = this._spawnFn(moonlightPath, ["stream", targetHost, appName], {
      cwd: path.dirname(moonlightPath),
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    this._moonlightProc = proc;
    return { launched: true, hostIp: targetHost, appName };
  }

  async handlePairPin(pin) {
    const cleanPin = String(pin || "").trim();
    if (!/^\d{4}$/.test(cleanPin) || !this._session || this._session.hostPeerId !== this._localPeerId) {
      return { ok: false, reason: "invalid_or_not_host" };
    }
    if (this._sunshineProc?.stdin?.writable) {
      try {
        this._sunshineProc.stdin.write(`${cleanPin}\n`);
        console.log(`[Sunshine] Submitted pairing PIN via stdin (${cleanPin})`);
        return { ok: true, method: "stdin" };
      } catch (err) {
        console.error("[Sunshine] Pair PIN stdin error:", err?.message || err);
      }
    }
    return { ok: false, reason: "stdin_unavailable" };
  }

  async _autoPairAndResolveStreamUrl({ bridgePort = 48080, hostIp = "127.0.0.1", httpPort = 47989 } = {}) {
    if (!this._session) return null;
    const base = `http://127.0.0.1:${bridgePort}`;

    // Wait for host Sunshine to finish GPU encoder probing and start listening on httpPort
    await waitForHttpReady(`http://${hostIp}:${httpPort}/serverinfo`, 25000, { require200: true });
    if (!this._session) return null;

    // 1. Find or create host entry inside moonlight-web (streaming NDJSON: resolve on first JSON line)
    const listHosts = () =>
      new Promise((resolve) => {
        let settled = false;
        let buf = "";
        const done = (hosts) => {
          if (settled) return;
          settled = true;
          resolve(Array.isArray(hosts) ? hosts : []);
        };
        const req = http.get(
          {
            hostname: "127.0.0.1",
            port: bridgePort,
            path: "/api/hosts",
            headers: { "X-Onicord-User": "onicord" },
            timeout: 5000,
          },
          (res) => {
            res.on("data", (chunk) => {
              buf += String(chunk || "");
              const lines = buf.split(/\r?\n/);
              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith("{")) continue;
                try {
                  const parsed = JSON.parse(trimmed);
                  if (Array.isArray(parsed.hosts)) {
                    res.destroy();
                    req.destroy();
                    return done(parsed.hosts);
                  }
                } catch {}
              }
            });
            res.on("end", () => {
              try {
                const parsed = JSON.parse(buf);
                return done(parsed?.hosts);
              } catch {
                return done([]);
              }
            });
            res.on("error", () => done([]));
          }
        );
        req.on("error", () => done([]));
        req.on("timeout", () => {
          req.destroy();
          done([]);
        });
      });

    let hosts = await listHosts();
    // Clean up stale unpaired hosts from previous virtual IPs (P4)
    for (const stale of hosts) {
      if (
        stale?.host_id != null &&
        stale?.address &&
        stale.address !== hostIp &&
        String(stale.paired || "").toLowerCase() !== "paired"
      ) {
        await httpJsonRequest(`${base}/api/host?host_id=${encodeURIComponent(stale.host_id)}`, {
          method: "DELETE",
        }).catch(() => {});
      }
    }
    let targetHost = hosts.find((h) => h?.address === hostIp);
    for (let attempt = 0; attempt < 3 && (!targetHost || (targetHost.host_id == null && targetHost.host_id !== 0)); attempt++) {
      if (!this._session) return null;
      await httpJsonRequest(`${base}/api/host`, {
        method: "POST",
        body: { address: hostIp, http_port: httpPort },
      }).catch(() => {});
      hosts = await listHosts().catch(() => []);
      targetHost = hosts.find((h) => h?.address === hostIp) || hosts[0];
      if (!targetHost || (targetHost.host_id == null && targetHost.host_id !== 0)) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    if (!this._session || !targetHost || (targetHost.host_id == null && targetHost.host_id !== 0)) {
      return null;
    }

    const hostId = targetHost.host_id;

    // 2. Pair automatically using P2P PIN relay if not paired yet (retry with backoff)
    const pairOnce = () =>
      new Promise((resolve) => {
        let pinSent = false;
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port: bridgePort,
            path: "/api/pair",
            method: "POST",
            headers: {
              "X-Onicord-User": "onicord",
              "Content-Type": "application/json",
            },
            timeout: 20000,
          },
          (res) => {
            res.on("data", (chunk) => {
              const str = String(chunk || "");
              if (!pinSent) {
                const match = str.match(/"[Pp]in"\s*:\s*"?(\d{4})"?/);
                if (match?.[1] && this._session) {
                  pinSent = true;
                  this._emitBroadcast("remote-play:pair-pin", {
                    sessionId: this._session.sessionId,
                    voiceChannelId: this._session.voiceChannelId,
                    pin: match[1],
                  });
                }
              }
            });
            res.on("end", () => resolve());
            res.on("error", () => resolve());
          }
        );
        req.on("error", () => resolve());
        req.on("timeout", () => {
          req.destroy();
          resolve();
        });
        req.write(JSON.stringify({ host_id: hostId }));
        req.end();
      });

    const isPaired = (h) => String(h?.paired || "").toLowerCase() === "paired";
    const pairBackoffs = [1000, 2000];
    for (let attempt = 0; attempt < 3 && !isPaired(targetHost); attempt++) {
      if (!this._session) return null;
      await pairOnce();
      if (!this._session) return null;
      hosts = await listHosts().catch(() => []);
      targetHost = hosts.find((h) => h?.host_id === hostId || h?.address === hostIp) || targetHost;
      if (!isPaired(targetHost) && attempt < pairBackoffs.length) {
        await new Promise((r) => setTimeout(r, pairBackoffs[attempt]));
      }
    }

    if (!this._session) return null;

    // 3. Query apps and resolve direct stream URL (retry up to 8 times)
    const fetchApps = async () => {
      const appsRes = await httpJsonRequest(`${base}/api/apps?host_id=${encodeURIComponent(hostId)}`);
      return Array.isArray(appsRes.data?.apps) ? appsRes.data.apps : [];
    };
    let apps = [];
    for (let attempt = 0; attempt < 8; attempt++) {
      if (!this._session) return null;
      apps = await fetchApps().catch(() => []);
      if (apps.length > 0) break;
      await new Promise((r) => setTimeout(r, 750));
    }
    const desktopApp =
      apps.find((a) => /desktop|escritorio/i.test(a?.title || "")) || apps[0];
    if (!desktopApp || desktopApp.app_id == null) {
      if (this._session && !this._session.bridgeUrl) {
        this._session.bridgeUrl = base;
        this._emitStatus();
      }
      return null;
    }

    const streamUrl = `${base}/stream.html?hostId=${encodeURIComponent(hostId)}&appId=${encodeURIComponent(desktopApp.app_id)}`;
    if (this._session) {
      this._session.bridgeUrl = streamUrl;
      this._emitStatus();
    }
    return streamUrl;
  }

  getRequirements(role = "host") {
    const normalizedRole = role === "guest" ? "guest" : "host";
    const paths = typeof this._binManager?.getRemotePlayPaths === "function"
      ? this._binManager.getRemotePlayPaths()
      : { sunshine: null, moonlightWeb: null, moonlight: null };
    const easytierPath = typeof this._binManager?.getEasytierPath === "function"
      ? this._binManager.getEasytierPath()
      : null;
    const driver = getDriverStatus();

    const items = [
      { id: "easytier", ready: Boolean(easytierPath), note: null },
      { id: "sunshine", ready: Boolean(paths?.sunshine), note: null },
      { id: "vigembus", ready: Boolean(driver.ready), note: driver.note || null },
      { id: "moonlightWeb", ready: Boolean(paths?.moonlightWeb), note: null },
      { id: "moonlight", ready: Boolean(paths?.moonlight), note: null },
    ];

    const completedCount = items.filter((item) => item.ready).length;
    return {
      mode: "remotePlay",
      role: normalizedRole,
      items,
      completedCount,
      totalCount: items.length,
      allReady: completedCount === items.length,
    };
  }

  async installRequirement(id, role = "host") {
    if (id === "easytier") {
      await this._binManager.ensureEasytier();
    } else if (id === "sunshine") {
      await this._binManager.ensureRemotePlayBins({ role: "host", includeNativeMoonlight: false });
    } else if (id === "vigembus") {
      await this.installDriver();
    } else if (id === "moonlightWeb") {
      await this._binManager.ensureRemotePlayBins({ role: "guest", includeNativeMoonlight: false });
    } else if (id === "moonlight") {
      await this._binManager.ensureRemotePlayBins({ role: "moonlight", includeNativeMoonlight: true });
    }
    return this.getRequirements(role);
  }

  async installDriver() {
    const status = getDriverStatus();
    if (!status.requiresInstall) {
      return { installed: true, driver: status };
    }
    if (process.platform !== "win32") {
      return { installed: false, driver: status };
    }
    try {
      const installerPath = await this._binManager.ensureVigemInstaller();
      if (!installerPath) {
        throw new Error("Could not download ViGEmBus installer");
      }
      const { execFile } = require("child_process");
      const escapedPath = installerPath.replace(/'/g, "''");
      // Verify Windows Authenticode signature before elevated execution (S4)
      await new Promise((resolve, reject) => {
        execFile(
          "powershell.exe",
          [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            `$sig = Get-AuthenticodeSignature -FilePath '${escapedPath}'; if ($sig.Status -ne 'Valid') { throw "Invalid Authenticode signature: $($sig.Status)" }`,
          ],
          { windowsHide: true },
          (err) => (err ? reject(err) : resolve())
        );
      });
      await new Promise((resolve, reject) => {
        execFile(
          "powershell.exe",
          [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            `Start-Process -FilePath '${escapedPath}' -ArgumentList '/passive','/norestart' -Verb RunAs -Wait`,
          ],
          { windowsHide: true },
          (err) => (err ? reject(err) : resolve())
        );
      });
      const nextDriver = getDriverStatus();
      this._emitStatus();
      return { installed: nextDriver.ready, driver: nextDriver };
    } catch (err) {
      console.error("[RemotePlay] ViGEmBus install error:", err?.message || err);
      return { installed: false, error: err?.message || String(err), driver: getDriverStatus() };
    }
  }

  _killProcesses() {
    for (const proc of [this._sunshineProc, this._bridgeProc, this._moonlightProc, this._focusWatcherProc]) {
      if (proc && typeof proc.kill === "function") {
        try {
          proc.kill("SIGTERM");
        } catch (_) {}
      }
    }
    this._sunshineProc = null;
    this._bridgeProc = null;
    this._moonlightProc = null;
    this._focusWatcherProc = null;
    this._bridgePort = null;
    this._clearBridgeAuthHeaders();
  }

  stopSession(reason = "manual", { broadcast = true } = {}) {
    const prev = this._session;
    const shouldStopTunnel = this._ownedLanTunnel;
    this._ownedLanTunnel = false;
    this._killProcesses();
    this._session = null;
    if (shouldStopTunnel && typeof this._stopOwnedLanTunnel === "function") {
      try {
        this._stopOwnedLanTunnel();
      } catch (_) {}
    }
    if (prev && broadcast) {
      this._emitBroadcast(
        "remote-play:session-close",
        {
          sessionId: prev.sessionId,
          voiceChannelId: prev.voiceChannelId,
          reason,
        },
        prev.roomCode
      );
    }
    return this._emitStatus();
  }

  shutdown() {
    this.stopSession("app_quit");
  }
}

const instance = new RemotePlayService();
instance._internals = {
  RemotePlayService,
  getDriverStatus,
  buildSunshineConfig,
  isForegroundMatchingGame,
  VIGEMBUS_RELEASE_URL,
  DEFAULT_MAX_LOCAL_PLAYERS,
};

module.exports = instance;

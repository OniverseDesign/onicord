const fs = require("fs");
const path = require("path");
const os = require("os");
const https = require("https");
const zlib = require("zlib");
const crypto = require("crypto");

let electronApp = null;
try {
  electronApp = require("electron").app;
} catch {
  electronApp = null;
}

const YTDLP_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours
const FFMPEG_CHECK_INTERVAL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const BACKGROUND_LOOP_MS = 24 * 60 * 60 * 1000; // 24 hours

const MIN_YTDLP_BYTES = 100 * 1024;
const MIN_FFMPEG_BYTES = 5 * 1024 * 1024;
const MIN_EASYTIER_BYTES = 1 * 1024 * 1024;
const MIN_REMOTE_PLAY_BIN_BYTES = 512 * 1024;

const YTDLP_LATEST_URL = "https://github.com/yt-dlp/yt-dlp/releases/latest";
const EASYTIER_LATEST_URL = "https://github.com/EasyTier/EasyTier/releases/latest";
const SUNSHINE_LATEST_URL = "https://github.com/LizardByte/Sunshine/releases/latest";
const MOONLIGHT_WEB_LATEST_URL = "https://github.com/MrCreativ3001/moonlight-web-stream/releases/latest";
const MOONLIGHT_LATEST_URL = "https://github.com/moonlight-stream/moonlight-qt/releases/latest";
const VIGEMBUS_LATEST_URL = "https://github.com/nefarius/ViGEmBus/releases/latest";
const MIN_VIGEMBUS_BYTES = 512 * 1024;

function parseSha256Sums(content, assetName) {
  if (!content || typeof content !== "string" || !assetName) return null;
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length >= 2 && parts[1] === assetName && /^[a-f0-9]{64}$/i.test(parts[0])) {
      return parts[0].toLowerCase();
    }
  }
  return null;
}

function atomicReplaceFile(tmpPath, destPath, retries = 3) {
  const retryableCodes = new Set(["EBUSY", "EPERM", "EACCES"]);
  const sleepBuf = new Int32Array(new SharedArrayBuffer(4));

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      fs.renameSync(tmpPath, destPath);
      return destPath;
    } catch (err) {
      if (attempt < retries && retryableCodes.has(err?.code)) {
        Atomics.wait(sleepBuf, 0, 0, 120 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  return destPath;
}

function getYtdlpAssetName() {
  if (process.platform === "win32") return "yt-dlp.exe";
  if (process.platform === "darwin") return "yt-dlp_macos";
  if (process.arch === "arm64") return "yt-dlp_linux_aarch64";
  return "yt-dlp";
}

function getEasytierAssetRegex(platform = process.platform, arch = process.arch) {
  const normArch = arch === "arm64" ? "(?:aarch64|arm64)" : "(?:x86_64|amd64|x64)";
  if (platform === "win32") return new RegExp(`^easytier-windows-${normArch}.*\\.zip$`, "i");
  if (platform === "darwin") return new RegExp(`^easytier-macos-${normArch}.*\\.zip$`, "i");
  return new RegExp(`^easytier-linux-${normArch}.*\\.zip$`, "i");
}

function getRemotePlayAssetRegexes(platform = process.platform, arch = process.arch) {
  const normArch = arch === "arm64" ? "(?:aarch64|arm64)" : "(?:x86_64|amd64|x64)";
  if (platform === "win32") {
    return {
      sunshine: new RegExp(`^sunshine-windows-${arch === "arm64" ? "(?:arm64|aarch64)" : "(?:amd64|x86_64|x64)"}.*\\.zip$`, "i"),
      moonlightWeb: new RegExp(`^moonlight[-_]web.*${normArch}.*windows.*\\.zip$`, "i"),
      moonlight: new RegExp(`^MoonlightPortable-${arch === "arm64" ? "ARM64" : "x64"}.*\\.zip$`, "i"),
    };
  }
  if (platform === "darwin") {
    return {
      sunshine: new RegExp(`^sunshine.*(?:macos|darwin).*${normArch}.*\\.(?:dmg|tar\\.gz|zip)$`, "i"),
      moonlightWeb: new RegExp(`^moonlight[-_]web.*${normArch}.*darwin.*\\.(?:tar\\.gz|zip)$`, "i"),
      moonlight: new RegExp(`^Moonlight.*\\.dmg$`, "i"),
    };
  }
  return {
    sunshine: new RegExp(`^sunshine.*(?:linux|${normArch}).*\\.AppImage$`, "i"),
    moonlightWeb: new RegExp(`^moonlight[-_]web.*${normArch}.*linux-gnu.*\\.(?:tar\\.gz|zip)$`, "i"),
    moonlight: new RegExp(`^Moonlight.*${normArch}.*\\.AppImage$`, "i"),
  };
}

function findExecutableInDir(dir, candidates = []) {
  if (!dir || !fs.existsSync(dir)) return null;
  const normalized = candidates.map((c) => String(c).toLowerCase());
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && normalized.includes(entry.name.toLowerCase())) {
        return fullPath;
      }
    }
  }
  return null;
}

function matchReleaseAsset(assets, pattern) {
  if (!Array.isArray(assets) || !pattern) return null;
  for (const asset of assets) {
    if (!asset?.name || !asset?.browser_download_url) continue;
    if (pattern.test(asset.name)) {
      return {
        name: asset.name,
        downloadUrl: asset.browser_download_url,
        size: asset.size || 0,
      };
    }
  }
  return null;
}

async function resolveGitHubReleaseAsset(repoSlug, pattern) {
  const apiUrl = `https://api.github.com/repos/${repoSlug}/releases/latest`;
  const raw = await fetchText(apiUrl);
  const release = JSON.parse(raw);
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const matched = matchReleaseAsset(assets, pattern);
  const sumsAsset = matchReleaseAsset(assets, /^SHA256SUMS(?:\.txt)?$/i);
  return {
    tag: release?.tag_name || null,
    asset: matched,
    sumsUrl: sumsAsset?.downloadUrl || null,
  };
}

function getFfmpegAssetName() {
  return `ffmpeg-${process.platform}-${process.arch}.gz`;
}

function assertSafeExtractPath(targetDir, entryName) {
  const baseDir = path.resolve(targetDir);
  const resolved = path.resolve(baseDir, String(entryName || ""));
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw new Error(`Unsafe archive entry path (Zip-Slip blocked): ${entryName}`);
  }
  return resolved;
}

function fetchText(urlStr, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    if (redirectsLeft <= 0) {
      return reject(new Error("Too many redirects"));
    }
    https
      .get(
        urlStr,
        {
          headers: { "User-Agent": "Onicord-BinManager/1.0" },
          timeout: 15000,
        },
        (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            const nextUrl = new URL(res.headers.location, urlStr).toString();
            res.resume();
            return resolve(fetchText(nextUrl, redirectsLeft - 1));
          }
          if (res.statusCode !== 200) {
            res.resume();
            return reject(new Error(`HTTP ${res.statusCode} fetching ${urlStr}`));
          }
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
          res.on("error", reject);
        }
      )
      .on("error", reject)
      .on("timeout", function () {
        this.destroy(new Error(`Timeout fetching ${urlStr}`));
      });
  });
}

function resolveLatestReleaseTag(latestUrl) {
  return new Promise((resolve, reject) => {
    https
      .get(
        latestUrl,
        {
          headers: { "User-Agent": "Onicord-BinManager/1.0" },
          timeout: 15000,
        },
        (res) => {
          res.resume();
          const location = res.headers.location || "";
          const match = location.match(/\/releases\/tag\/([^/?#]+)/);
          if (match && match[1]) {
            return resolve(decodeURIComponent(match[1]));
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            return resolve(null);
          }
          return reject(new Error(`Could not resolve release tag from ${latestUrl} (HTTP ${res.statusCode})`));
        }
      )
      .on("error", reject)
      .on("timeout", function () {
        this.destroy(new Error(`Timeout resolving tag from ${latestUrl}`));
      });
  });
}

function downloadToFile(urlStr, destPath, options = {}, redirectsLeft = 5) {
  const {
    gunzip = false,
    minBytes = 100 * 1024,
    expectedSha256 = null,
    onProgress = null,
  } = options;

  return new Promise((resolve, reject) => {
    if (redirectsLeft <= 0) {
      return reject(new Error("Too many redirects during download"));
    }

    https
      .get(
        urlStr,
        {
          headers: { "User-Agent": "Onicord-BinManager/1.0" },
          timeout: 30000,
        },
        (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            const nextUrl = new URL(res.headers.location, urlStr).toString();
            res.resume();
            return resolve(downloadToFile(nextUrl, destPath, options, redirectsLeft - 1));
          }

          if (res.statusCode !== 200) {
            res.resume();
            return reject(new Error(`HTTP ${res.statusCode} downloading ${urlStr}`));
          }

          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          const tmpPath = `${destPath}.${process.pid}.tmp`;
          const fileStream = fs.createWriteStream(tmpPath);
          const hash = expectedSha256 ? crypto.createHash("sha256") : null;
          const totalBytes = Number(res.headers["content-length"]) || 0;
          let downloadedBytes = 0;
          let settled = false;

          const cleanupTmp = () => {
            try {
              if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
            } catch {}
          };

          const fail = (err) => {
            if (settled) return;
            settled = true;
            try {
              fileStream.destroy();
            } catch {}
            cleanupTmp();
            reject(err);
          };

          res.on("data", (chunk) => {
            downloadedBytes += chunk.length;
            if (hash) hash.update(chunk);
            if (typeof onProgress === "function" && totalBytes > 0) {
              const pct = Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
              onProgress(pct, downloadedBytes, totalBytes);
            }
          });

          res.on("error", fail);
          fileStream.on("error", fail);

          if (gunzip) {
            const gunzipStream = zlib.createGunzip();
            gunzipStream.on("error", fail);
            res.pipe(gunzipStream).pipe(fileStream);
          } else {
            res.pipe(fileStream);
          }

          fileStream.on("finish", () => {
            fileStream.close(() => {
              if (settled) return;
              settled = true;
              try {
                const stat = fs.statSync(tmpPath);
                if (stat.size < minBytes) {
                  cleanupTmp();
                  return reject(new Error(`Downloaded file too small (${stat.size} bytes < ${minBytes})`));
                }

                if (hash && expectedSha256) {
                  const actual = hash.digest("hex").toLowerCase();
                  if (actual !== expectedSha256.toLowerCase()) {
                    cleanupTmp();
                    return reject(
                      new Error(`SHA256 mismatch for ${path.basename(destPath)}: expected ${expectedSha256}, got ${actual}`)
                    );
                  }
                }

                if (process.platform !== "win32") {
                  fs.chmodSync(tmpPath, 0o755);
                }
                atomicReplaceFile(tmpPath, destPath);
                resolve(destPath);
              } catch (err) {
                cleanupTmp();
                reject(err);
              }
            });
          });
        }
      )
      .on("error", reject)
      .on("timeout", function () {
        this.destroy(new Error(`Timeout downloading ${urlStr}`));
      });
  });
}

class BinManagerService {
  constructor() {
    this._ytdlpPromise = null;
    this._ffmpegPromise = null;
    this._toolPromises = new Map();
    this._initialized = false;
    this._updateTimer = null;
    this._status = {
      ytdlp: { downloading: false, progress: 0 },
      ffmpeg: { downloading: false, progress: 0 },
      easytier: { downloading: false, progress: 0 },
      sunshine: { downloading: false, progress: 0 },
      moonlightWeb: { downloading: false, progress: 0 },
      moonlight: { downloading: false, progress: 0 },
      vigembus: { downloading: false, progress: 0 },
    };
  }

  getBinDir() {
    if (process.env.ONICORD_BIN_DIR) {
      return process.env.ONICORD_BIN_DIR;
    }
    const base =
      electronApp && typeof electronApp.getPath === "function"
        ? electronApp.getPath("userData")
        : path.join(os.tmpdir(), "onicord-appdata");
    return path.join(base, "bin");
  }

  getYtdlpTargetPath() {
    const binName = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
    return path.join(this.getBinDir(), binName);
  }

  getFfmpegTargetPath() {
    const binName = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
    return path.join(this.getBinDir(), binName);
  }

  getEasytierTargetPath() {
    const binName = process.platform === "win32" ? "easytier-core.exe" : "easytier-core";
    return path.join(this.getBinDir(), "easytier", binName);
  }

  getRemotePlayBinPaths() {
    const rpDir = path.join(this.getBinDir(), "remote-play");
    const isWin = process.platform === "win32";
    const isMac = process.platform === "darwin";
    const sunshineName = isWin ? "sunshine.exe" : isMac ? "sunshine" : "sunshine.AppImage";
    const moonlightWebName = isWin ? "moonlight-web.exe" : "moonlight-web";
    const moonlightName = isWin ? "Moonlight.exe" : isMac ? "Moonlight" : "Moonlight.AppImage";
    return {
      sunshine: path.join(rpDir, "sunshine", sunshineName),
      moonlightWeb: path.join(rpDir, "moonlight-web", moonlightWebName),
      moonlight: path.join(rpDir, "moonlight", moonlightName),
    };
  }

  _emitDownloadProgress(payload, onProgress) {
    const eventPayload = {
      tool: payload.tool,
      phase: payload.phase || "downloading",
      percent: Math.max(0, Math.min(100, Math.round(payload.percent || 0))),
      bytesDownloaded: payload.bytesDownloaded || 0,
      totalBytes: payload.totalBytes || 0,
      ...(payload.error ? { error: payload.error } : {}),
    };
    if (this._status[eventPayload.tool]) {
      this._status[eventPayload.tool].downloading =
        eventPayload.phase === "resolving" || eventPayload.phase === "downloading" || eventPayload.phase === "extracting";
      this._status[eventPayload.tool].progress = eventPayload.percent;
    }
    if (typeof onProgress === "function") {
      try {
        onProgress(eventPayload);
      } catch (_) {}
    }
    try {
      const win = global.mainWindow;
      if (win && !win.isDestroyed()) {
        win.webContents.send("bin:download-progress", eventPayload);
      }
    } catch (_) {}
  }

  getManifestPath() {
    return path.join(this.getBinDir(), "bin-versions.json");
  }

  _readManifest() {
    try {
      const p = this.getManifestPath();
      if (!fs.existsSync(p)) return {};
      return JSON.parse(fs.readFileSync(p, "utf8")) || {};
    } catch {
      return {};
    }
  }

  _writeManifest(patch) {
    try {
      const binDir = this.getBinDir();
      fs.mkdirSync(binDir, { recursive: true });
      const current = this._readManifest();
      const next = {
        ...current,
        ...patch,
      };
      fs.writeFileSync(this.getManifestPath(), JSON.stringify(next, null, 2), "utf8");
    } catch (err) {
      console.warn("[BinManager] No se pudo escribir bin-versions.json:", err.message);
    }
  }

  _isValidBinary(filePath, minBytes) {
    try {
      return Boolean(filePath && fs.existsSync(filePath) && fs.statSync(filePath).size >= minBytes);
    } catch {
      return false;
    }
  }

  getYtdlpPath() {
    const p = this.getYtdlpTargetPath();
    return this._isValidBinary(p, MIN_YTDLP_BYTES) ? p : null;
  }

  getFfmpegPath() {
    const p = this.getFfmpegTargetPath();
    return this._isValidBinary(p, MIN_FFMPEG_BYTES) ? p : null;
  }

  getEasytierPath() {
    const manifest = this._readManifest();
    const manifestPath = manifest?.easytier?.binPath;
    if (manifestPath && this._isValidBinary(manifestPath, MIN_EASYTIER_BYTES)) {
      return manifestPath;
    }
    const p = this.getEasytierTargetPath();
    if (this._isValidBinary(p, MIN_EASYTIER_BYTES)) return p;
    const found = findExecutableInDir(path.dirname(p), [path.basename(p)]);
    return found && this._isValidBinary(found, MIN_EASYTIER_BYTES) ? found : null;
  }

  getRemotePlayPaths() {
    const manifest = this._readManifest();
    const targets = this.getRemotePlayBinPaths();
    const resolveTool = (tool, targetPath, extraNames = []) => {
      const manifestPath = manifest?.[tool]?.binPath;
      if (manifestPath && this._isValidBinary(manifestPath, MIN_REMOTE_PLAY_BIN_BYTES)) {
        return manifestPath;
      }
      if (this._isValidBinary(targetPath, MIN_REMOTE_PLAY_BIN_BYTES)) {
        return targetPath;
      }
      const found = findExecutableInDir(path.dirname(targetPath), [path.basename(targetPath), ...extraNames]);
      return found && this._isValidBinary(found, MIN_REMOTE_PLAY_BIN_BYTES) ? found : null;
    };
    const sunshinePath = resolveTool("sunshine", targets.sunshine, ["sunshine.exe", "sunshine"]);
    const isSunshineBundleComplete =
      sunshinePath &&
      (sunshinePath.toLowerCase().endsWith(".appimage") ||
        sunshinePath.toLowerCase().endsWith(".dmg") ||
        fs.existsSync(path.join(path.dirname(sunshinePath), "assets")));
    return {
      sunshine: isSunshineBundleComplete ? sunshinePath : null,
      moonlightWeb: resolveTool("moonlightWeb", targets.moonlightWeb, ["moonlight-web.exe", "moonlight-web", "web-server.exe", "web-server"]),
      moonlight: resolveTool("moonlight", targets.moonlight, ["Moonlight.exe", "Moonlight"]),
    };
  }

  getStatus() {
    const rp = this.getRemotePlayPaths();
    return {
      ytdlp: {
        ready: Boolean(this.getYtdlpPath()),
        downloading: this._status.ytdlp.downloading,
        progress: this._status.ytdlp.progress,
      },
      ffmpeg: {
        ready: Boolean(this.getFfmpegPath()),
        downloading: this._status.ffmpeg.downloading,
        progress: this._status.ffmpeg.progress,
      },
      easytier: {
        ready: Boolean(this.getEasytierPath()),
        downloading: this._status.easytier.downloading,
        progress: this._status.easytier.progress,
      },
      sunshine: {
        ready: Boolean(rp.sunshine),
        downloading: this._status.sunshine.downloading,
        progress: this._status.sunshine.progress,
      },
      moonlightWeb: {
        ready: Boolean(rp.moonlightWeb),
        downloading: this._status.moonlightWeb.downloading,
        progress: this._status.moonlightWeb.progress,
      },
      moonlight: {
        ready: Boolean(rp.moonlight),
        downloading: this._status.moonlight.downloading,
        progress: this._status.moonlight.progress,
      },
    };
  }

  async _fetchYtdlpExpectedSha256(assetName) {
    try {
      const sumsUrl = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS";
      const content = await fetchText(sumsUrl);
      return parseSha256Sums(content, assetName);
    } catch (err) {
      console.warn("[BinManager] No se pudo obtener SHA2-256SUMS de yt-dlp:", err.message);
    }
    return null;
  }

  async _downloadYtdlp() {
    const targetPath = this.getYtdlpTargetPath();
    const assetName = getYtdlpAssetName();
    const downloadUrl = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${assetName}`;

    this._status.ytdlp = { downloading: true, progress: 0 };
    console.log(`[BinManager] Descargando yt-dlp en segundo plano (${assetName})...`);

    try {
      let latestTag = null;
      try {
        latestTag = await resolveLatestReleaseTag(YTDLP_LATEST_URL);
      } catch {}

      const expectedSha256 = await this._fetchYtdlpExpectedSha256(assetName);
      await downloadToFile(downloadUrl, targetPath, {
        gunzip: false,
        minBytes: MIN_YTDLP_BYTES,
        expectedSha256,
        onProgress: (pct) => {
          this._status.ytdlp.progress = pct;
        },
      });
      this._writeManifest({
        ytdlp: {
          asset: assetName,
          tag: latestTag || "latest",
          lastCheckedAt: Date.now(),
        },
      });
      this._status.ytdlp = { downloading: false, progress: 100 };
      console.log(`[BinManager] yt-dlp listo en: ${targetPath} (tag=${latestTag || "latest"})`);
      return targetPath;
    } catch (err) {
      this._status.ytdlp = { downloading: false, progress: 0 };
      console.warn("[BinManager] Error descargando yt-dlp:", err.message);
      return null;
    }
  }

  async _downloadFfmpeg() {
    const targetPath = this.getFfmpegTargetPath();
    const assetName = getFfmpegAssetName();
    const latestPageUrl = "https://github.com/eugeneware/ffmpeg-static/releases/latest";
    const downloadUrl = `https://github.com/eugeneware/ffmpeg-static/releases/latest/download/${assetName}`;

    this._status.ffmpeg = { downloading: true, progress: 0 };
    console.log(`[BinManager] Descargando ffmpeg en segundo plano (${assetName})...`);

    try {
      let latestTag = null;
      try {
        latestTag = await resolveLatestReleaseTag(latestPageUrl);
      } catch {}

      await downloadToFile(downloadUrl, targetPath, {
        gunzip: true,
        minBytes: MIN_FFMPEG_BYTES,
        onProgress: (pct) => {
          this._status.ffmpeg.progress = pct;
        },
      });

      this._writeManifest({
        ffmpeg: {
          asset: assetName,
          tag: latestTag || "latest",
          lastCheckedAt: Date.now(),
        },
      });
      this._status.ffmpeg = { downloading: false, progress: 100 };
      console.log(`[BinManager] ffmpeg listo en: ${targetPath} (tag=${latestTag || "latest"})`);
      return targetPath;
    } catch (err) {
      this._status.ffmpeg = { downloading: false, progress: 0 };
      console.warn("[BinManager] Error descargando ffmpeg:", err.message);
      return null;
    }
  }

  async ensureYtdlp() {
    const existing = this.getYtdlpPath();
    if (existing) return existing;

    if (!this._ytdlpPromise) {
      this._ytdlpPromise = this._downloadYtdlp().finally(() => {
        this._ytdlpPromise = null;
      });
    }
    return this._ytdlpPromise;
  }

  async ensureFfmpeg() {
    const existing = this.getFfmpegPath();
    if (existing) return existing;

    if (!this._ffmpegPromise) {
      this._ffmpegPromise = this._downloadFfmpeg().finally(() => {
        this._ffmpegPromise = null;
      });
    }
    return this._ffmpegPromise;
  }

  async checkYtdlpUpdate({ force = false, resolveTag = resolveLatestReleaseTag } = {}) {
    const ytdlpPath = this.getYtdlpPath();
    if (!ytdlpPath) {
      return this.ensureYtdlp();
    }

    const manifest = this._readManifest();
    const lastChecked = manifest?.ytdlp?.lastCheckedAt || 0;
    if (!force && Date.now() - lastChecked < YTDLP_CHECK_INTERVAL_MS) {
      return ytdlpPath;
    }

    try {
      const latestTag = await resolveTag(YTDLP_LATEST_URL);
      const currentTag = manifest?.ytdlp?.tag;

      if (latestTag && (force || (currentTag && latestTag !== currentTag))) {
        console.log(`[BinManager] Nueva versión de yt-dlp detectada (${currentTag || "unknown"} -> ${latestTag}). Actualizando...`);
        if (!this._ytdlpPromise) {
          this._ytdlpPromise = this._downloadYtdlp().finally(() => {
            this._ytdlpPromise = null;
          });
        }
        await this._ytdlpPromise;
      } else {
        this._writeManifest({
          ytdlp: {
            ...(manifest.ytdlp || {}),
            tag: latestTag || currentTag || "latest",
            lastCheckedAt: Date.now(),
          },
        });
      }
    } catch (err) {
      console.warn("[BinManager] Error verificando actualización de yt-dlp:", err.message);
    }

    return this.getYtdlpPath();
  }

  async checkFfmpegUpdate({ force = false } = {}) {
    const ffmpegPath = this.getFfmpegPath();
    if (!ffmpegPath) {
      return this.ensureFfmpeg();
    }

    const manifest = this._readManifest();
    const lastChecked = manifest?.ffmpeg?.lastCheckedAt || 0;
    if (!force && Date.now() - lastChecked < FFMPEG_CHECK_INTERVAL_MS) {
      return ffmpegPath;
    }

    try {
      const latestTag = await resolveLatestReleaseTag("https://github.com/eugeneware/ffmpeg-static/releases/latest");
      const currentTag = manifest?.ffmpeg?.tag;

      if (latestTag && currentTag && latestTag !== currentTag) {
        console.log(`[BinManager] Nueva versión de ffmpeg detectada (${currentTag} -> ${latestTag}). Actualizando...`);
        if (!this._ffmpegPromise) {
          this._ffmpegPromise = this._downloadFfmpeg().finally(() => {
            this._ffmpegPromise = null;
          });
        }
        await this._ffmpegPromise;
      } else {
        this._writeManifest({
          ffmpeg: {
            ...(manifest.ffmpeg || {}),
            tag: latestTag || currentTag || "latest",
            lastCheckedAt: Date.now(),
          },
        });
      }
    } catch (err) {
      console.warn("[BinManager] Error verificando actualización de ffmpeg:", err.message);
    }

    return this.getFfmpegPath();
  }

  _runDeduplicatedTool(tool, fn) {
    if (!this._toolPromises.has(tool)) {
      const p = Promise.resolve()
        .then(fn)
        .finally(() => {
          this._toolPromises.delete(tool);
        });
      this._toolPromises.set(tool, p);
    }
    return this._toolPromises.get(tool);
  }

  async _downloadArchiveBinary({ tool, repoSlug, assetRegex, latestUrl, assetName, targetPath, minBytes, onProgress }) {
    const targetDir = path.dirname(targetPath);
    fs.mkdirSync(targetDir, { recursive: true });
    this._emitDownloadProgress({ tool, phase: "resolving", percent: 0 }, onProgress);

    let tag = null;
    let resolvedAssetName = assetName || "";
    let downloadUrl = null;
    let sumsUrl = null;

    if (repoSlug && assetRegex) {
      try {
        const resolved = await resolveGitHubReleaseAsset(repoSlug, assetRegex);
        tag = resolved.tag;
        if (resolved.asset) {
          resolvedAssetName = resolved.asset.name;
          downloadUrl = resolved.asset.downloadUrl;
        }
        sumsUrl = resolved.sumsUrl;
      } catch (_) {
        // Fallback to direct latest URL resolution below
      }
    }

    if (!downloadUrl) {
      if (!resolvedAssetName) {
        throw new Error(`Could not resolve release asset for ${tool}`);
      }
      tag = tag || (await resolveLatestReleaseTag(latestUrl));
      if (!tag) {
        throw new Error(`Could not resolve latest release tag for ${tool}`);
      }
      const baseUrl = `${latestUrl.replace(/\/latest$/, "")}/download/${encodeURIComponent(tag)}`;
      downloadUrl = `${baseUrl}/${encodeURIComponent(resolvedAssetName)}`;
      sumsUrl = sumsUrl || `${baseUrl}/SHA256SUMS`;
    }

    const tmpArchive = path.join(targetDir, `${resolvedAssetName}.download.tmp`);

    let expectedSha256 = null;
    if (sumsUrl) {
      try {
        const sumsText = await fetchText(sumsUrl);
        expectedSha256 = parseSha256Sums(sumsText, resolvedAssetName);
      } catch {
        expectedSha256 = null;
      }
    }

    try {
      await downloadToFile(downloadUrl, tmpArchive, {
        expectedSha256,
        minBytes,
        onProgress: (pct, bytesDownloaded, totalBytes) => {
          const percent = Math.min(90, Math.round((Number(pct) || 0) * 0.9));
          this._emitDownloadProgress({ tool, phase: "downloading", percent, bytesDownloaded, totalBytes }, onProgress);
        },
      });

      this._emitDownloadProgress({ tool, phase: "extracting", percent: 95 }, onProgress);
      let resolvedBinPath = targetPath;
      const candidateNames =
        tool === "moonlightWeb"
          ? [path.basename(targetPath), "moonlight-web.exe", "moonlight-web", "web-server.exe", "web-server"]
          : [path.basename(targetPath)];

      if (resolvedAssetName.toLowerCase().endsWith(".zip")) {
        const AdmZip = require("adm-zip");
        const zip = new AdmZip(tmpArchive);
        // Validate every entry path against Zip-Slip before extracting (S5)
        for (const entry of zip.getEntries()) {
          assertSafeExtractPath(targetDir, entry.entryName);
        }
        zip.extractAllTo(targetDir, true);
        try {
          fs.unlinkSync(tmpArchive);
        } catch (_) {}
        const found = findExecutableInDir(targetDir, candidateNames);
        if (!found) {
          throw new Error(`Archive ${resolvedAssetName} does not contain ${path.basename(targetPath)}`);
        }
        resolvedBinPath = found;
      } else if (resolvedAssetName.toLowerCase().endsWith(".tar.gz")) {
        const { execFileSync } = require("child_process");
        const listing = execFileSync("tar", ["-tzf", tmpArchive], { encoding: "utf8", windowsHide: true });
        for (const line of String(listing || "").split(/\r?\n/)) {
          const entry = line.trim();
          if (entry) assertSafeExtractPath(targetDir, entry);
        }
        execFileSync("tar", ["-xzf", tmpArchive, "-C", targetDir], { stdio: "ignore", windowsHide: true });
        try {
          fs.unlinkSync(tmpArchive);
        } catch (_) {}
        const found = findExecutableInDir(targetDir, candidateNames);
        if (found) resolvedBinPath = found;
      } else {
        atomicReplaceFile(tmpArchive, targetPath);
      }

      if (process.platform !== "win32") {
        try {
          fs.chmodSync(resolvedBinPath, 0o755);
        } catch (_) {}
      }

      this._writeManifest({
        [tool]: {
          tag: tag || "latest",
          assetName: resolvedAssetName,
          binPath: resolvedBinPath,
          sha256: expectedSha256,
          lastCheckedAt: Date.now(),
        },
      });

      this._emitDownloadProgress({ tool, phase: "ready", percent: 100 }, onProgress);
      return resolvedBinPath;
    } catch (err) {
      console.error(`[BinManager] Error downloading ${tool}:`, err?.message || err);
      try {
        if (fs.existsSync(tmpArchive)) fs.unlinkSync(tmpArchive);
      } catch (_) {}
      this._emitDownloadProgress({ tool, phase: "error", percent: 0, error: err?.message || String(err) }, onProgress);
      throw err;
    }
  }

  async ensureEasytier({ onProgress } = {}) {
    const existing = this.getEasytierPath();
    if (existing) return existing;
    return this._runDeduplicatedTool("easytier", () =>
      this._downloadArchiveBinary({
        tool: "easytier",
        repoSlug: "EasyTier/EasyTier",
        assetRegex: getEasytierAssetRegex(),
        latestUrl: EASYTIER_LATEST_URL,
        assetName: "",
        targetPath: this.getEasytierTargetPath(),
        minBytes: MIN_EASYTIER_BYTES,
        onProgress,
      })
    );
  }

  async ensureRemotePlayBins({ role = "all", includeNativeMoonlight = false, onProgress } = {}) {
    const current = this.getRemotePlayPaths();
    const targets = this.getRemotePlayBinPaths();
    const regexes = getRemotePlayAssetRegexes();
    const tasks = [];
    const wantHost = role === "all" || role === "host";
    const wantGuest = role === "all" || role === "guest";
    const wantMoonlight = role === "moonlight" || includeNativeMoonlight;

    if (wantHost && !current.sunshine) {
      tasks.push(
        this._runDeduplicatedTool("sunshine", () =>
          this._downloadArchiveBinary({
            tool: "sunshine",
            repoSlug: "LizardByte/Sunshine",
            assetRegex: regexes.sunshine,
            latestUrl: SUNSHINE_LATEST_URL,
            assetName: "",
            targetPath: targets.sunshine,
            minBytes: MIN_REMOTE_PLAY_BIN_BYTES,
            onProgress,
          })
        )
      );
    }
    if (wantGuest && !current.moonlightWeb) {
      tasks.push(
        this._runDeduplicatedTool("moonlightWeb", () =>
          this._downloadArchiveBinary({
            tool: "moonlightWeb",
            repoSlug: "MrCreativ3001/moonlight-web-stream",
            assetRegex: regexes.moonlightWeb,
            latestUrl: MOONLIGHT_WEB_LATEST_URL,
            assetName: "",
            targetPath: targets.moonlightWeb,
            minBytes: MIN_REMOTE_PLAY_BIN_BYTES,
            onProgress,
          })
        )
      );
    }
    if (wantMoonlight && !current.moonlight) {
      tasks.push(
        this._runDeduplicatedTool("moonlight", () =>
          this._downloadArchiveBinary({
            tool: "moonlight",
            repoSlug: "moonlight-stream/moonlight-qt",
            assetRegex: regexes.moonlight,
            latestUrl: MOONLIGHT_LATEST_URL,
            assetName: "",
            targetPath: targets.moonlight,
            minBytes: MIN_REMOTE_PLAY_BIN_BYTES,
            onProgress,
          })
        )
      );
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
    return this.getRemotePlayPaths();
  }

  async ensureVigemInstaller({ onProgress } = {}) {
    const targetPath = path.join(this.getBinDir(), "drivers", "ViGEmBusSetup.exe");
    if (this._isValidBinary(targetPath, MIN_VIGEMBUS_BYTES)) {
      return targetPath;
    }
    return this._runDeduplicatedTool("vigembus", () =>
      this._downloadArchiveBinary({
        tool: "vigembus",
        repoSlug: "nefarius/ViGEmBus",
        assetRegex: /^ViGEmBus_.*\.exe$/i,
        latestUrl: VIGEMBUS_LATEST_URL,
        assetName: "ViGEmBus_1.22.0_x64_x86_arm64.exe",
        targetPath,
        minBytes: MIN_VIGEMBUS_BYTES,
        onProgress,
      })
    );
  }

  initBackgroundDownloads() {
    if (this._initialized) return;
    this._initialized = true;

    const runCycle = () => {
      this.checkYtdlpUpdate().catch((err) => {
        console.warn("[BinManager] Ciclo yt-dlp fallido:", err?.message || err);
      });
      this.checkFfmpegUpdate().catch((err) => {
        console.warn("[BinManager] Ciclo ffmpeg fallido:", err?.message || err);
      });
    };

    // Start immediately in background without blocking main window startup
    setImmediate(runCycle);

    this._updateTimer = setInterval(runCycle, BACKGROUND_LOOP_MS);
    if (typeof this._updateTimer.unref === "function") {
      this._updateTimer.unref();
    }
  }
}

const instance = new BinManagerService();
instance._internals = {
  parseSha256Sums,
  atomicReplaceFile,
  assertSafeExtractPath,
  BinManagerService,
  resolveLatestReleaseTag,
  getEasytierAssetRegex,
  getRemotePlayAssetRegexes,
  matchReleaseAsset,
  MIN_YTDLP_BYTES,
  MIN_FFMPEG_BYTES,
  MIN_EASYTIER_BYTES,
  MIN_REMOTE_PLAY_BIN_BYTES,
};

module.exports = instance;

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

const YTDLP_LATEST_URL = "https://github.com/yt-dlp/yt-dlp/releases/latest";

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

function getFfmpegAssetName() {
  return `ffmpeg-${process.platform}-${process.arch}.gz`;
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
              onProgress(Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)));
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
    this._initialized = false;
    this._updateTimer = null;
    this._status = {
      ytdlp: { downloading: false, progress: 0 },
      ffmpeg: { downloading: false, progress: 0 },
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

  getStatus() {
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
  BinManagerService,
  resolveLatestReleaseTag,
  MIN_YTDLP_BYTES,
  MIN_FFMPEG_BYTES,
};

module.exports = instance;

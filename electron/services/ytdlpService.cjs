const { app } = require("electron");
const { spawn, execFile } = require("child_process");
const fs = require("fs");
const fsPromises = require("fs/promises");
const path = require("path");
const http = require("http");
const https = require("https");
const url = require("url");
const crypto = require("crypto");
const binManagerService = require("./binManagerService.cjs");

const ALLOWED_MEDIA_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "soundcloud.com",
  "www.soundcloud.com",
  "m.soundcloud.com",
  "on.soundcloud.com",
]);

function sanitizeAndValidateMediaUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    throw new Error("URL inválida.");
  }
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("-") || trimmed.startsWith("/")) {
    throw new Error("Parámetro no permitido en URL.");
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Formato de URL no válido.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Solo se permiten URLs seguras HTTPS.");
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_MEDIA_HOSTS.has(host)) {
    throw new Error(`Dominio multimedia no autorizado: ${host}`);
  }

  return parsed.toString();
}

function sanitizeAndResolveMediaInput(rawInput) {
  if (typeof rawInput !== "string") {
    throw new Error("Entrada multimedia inválida.");
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("Ingresa una URL o búsqueda válida.");
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1F\x7F]/.test(trimmed)) {
    throw new Error("Caracteres de control no permitidos.");
  }
  if (trimmed.startsWith("-") || trimmed.startsWith("/")) {
    throw new Error("Parámetro no permitido en entrada multimedia.");
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return { target: sanitizeAndValidateMediaUrl(trimmed), isSearch: false };
  }

  const normalizedQuery = trimmed.replace(/\s+/g, " ").slice(0, 180);
  return { target: `ytsearch1:${normalizedQuery}`, isSearch: true };
}

class YtdlpService {
  constructor() {
    const isWin = process.platform === "win32";
    const platFolder = isWin ? "win" : process.platform === "darwin" ? "mac" : "linux";
    const binName = isWin ? "yt-dlp.exe" : "yt-dlp";
    const candidates = [
      binManagerService.getYtdlpPath(),
      path.join(process.resourcesPath || "", "bin", binName),
      path.join(process.resourcesPath || "", "app.asar.unpacked", "electron", "bin", platFolder, binName),
      path.join(process.resourcesPath || "", "app.asar.unpacked", "electron", "bin", binName),
      path.join(__dirname, "..", "bin", platFolder, binName),
      path.join(__dirname, "..", "bin", binName),
    ];
    this.ytdlpBinaryPath = candidates.find((p) => p && fs.existsSync(p)) || binManagerService.getYtdlpTargetPath();
    if (!isWin && fs.existsSync(this.ytdlpBinaryPath)) {
      try { fs.chmodSync(this.ytdlpBinaryPath, 0o755); } catch {}
    }

    this.streamServer = null;
    this.streamTargetUrls = new Map(); // trackId -> targetStreamUrl
    this.currentTargetStreamUrl = "";
    this.streamPort = 42883;
    this.sessionToken = crypto.randomBytes(16).toString("hex");
    this.activeYoutubeProcess = null;
    this.activeBackgroundDownloads = new Set();
    this.preferredCookieBrowser = null;
    this.playlistLoadingCancelled = false;
    this.playlistGenerationId = 0;
    this.currentExtractingUrl = null;
    this.inFlightExtractions = new Map();

    global.activeDownloadBytesThisSecond = 0;
  }

  _isYoutubeUrl(targetUrl) {
    if (typeof targetUrl !== "string") return false;
    return (
      targetUrl.includes("youtube.com") ||
      targetUrl.includes("youtu.be") ||
      targetUrl.startsWith("ytsearch")
    );
  }

  _appendYoutubeArgs(args, targetUrl) {
    if (this._isYoutubeUrl(targetUrl)) {
      args.push("--js-runtimes", "node");
    }
    return args;
  }

  _getAudioMimeType(filePath) {
    const ext = path.extname(String(filePath || "")).toLowerCase();
    switch (ext) {
      case ".m4a":
      case ".mp4":
        return "audio/mp4";
      case ".mp3":
        return "audio/mpeg";
      case ".ogg":
        return "audio/ogg";
      case ".opus":
        return "audio/opus";
      case ".webm":
      default:
        return 'audio/webm; codecs="opus"';
    }
  }

  _findCachedTrackFile(cacheDir, trackId) {
    const safeTrackId = path.basename(String(trackId || "")).replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeTrackId || !cacheDir || !fs.existsSync(cacheDir)) return null;
    try {
      const files = fs.readdirSync(cacheDir);
      const match = files.find(
        (f) => f.startsWith(`${safeTrackId}_`) && /\.(webm|m4a|mp3|ogg|opus|mp4)$/i.test(f)
      );
      if (match) {
        const fullPath = path.join(cacheDir, match);
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).size > 1000) {
          return fullPath;
        }
      }
    } catch {}
    return null;
  }

  _extractFirstErrorLine(stderrText) {
    const lines = String(stderrText || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return lines.find((l) => /^ERROR:/i.test(l)) || lines[0] || "";
  }

  _classifyYtdlpError(stderrText, targetUrl = "") {
    const raw = String(stderrText || "");
    const lower = raw.toLowerCase();

    if (lower.includes("drm protected") || lower.includes("has drm")) {
      return {
        errorCode: "DRM_PROTECTED",
        error: "This track is DRM-protected (e.g., SoundCloud Go+) and cannot be played.",
        isBotOrAuth: false,
      };
    }

    if (
      lower.includes("private video") ||
      lower.includes("video unavailable") ||
      lower.includes("this video is unavailable") ||
      lower.includes("has been removed") ||
      lower.includes("members-only") ||
      lower.includes("http error 404") ||
      lower.includes("track is not available")
    ) {
      return {
        errorCode: "UNAVAILABLE",
        error: "This track is private, removed, or unavailable.",
        isBotOrAuth: false,
      };
    }

    if (
      lower.includes("geo-restricted") ||
      lower.includes("not available in your country") ||
      lower.includes("blocked it in your country")
    ) {
      return {
        errorCode: "GEO_BLOCKED",
        error: "This track is geo-restricted in your region.",
        isBotOrAuth: false,
      };
    }

    if (
      lower.includes("sign in to confirm") ||
      lower.includes("not a bot") ||
      lower.includes("confirm your age") ||
      lower.includes("login required") ||
      lower.includes("cookies")
    ) {
      return {
        errorCode: "YOUTUBE_BOT_BLOCKED",
        error: this._isYoutubeUrl(targetUrl)
          ? "YouTube requested bot verification or sign-in."
          : "Authentication is required to play this track.",
        isBotOrAuth: true,
      };
    }

    if (lower.includes("etimedout") || lower.includes("timed out") || lower.includes("timeout")) {
      return {
        errorCode: "TIMEOUT",
        error: "Track extraction timed out. Please try again.",
        isBotOrAuth: false,
      };
    }

    return {
      errorCode: "EXTRACTION_FAILED",
      error: "Could not extract audio from this link.",
      isBotOrAuth: false,
    };
  }

  _resolvePlaylistEntryUrl(entry, playlistUrl = "") {
    if (!entry || typeof entry !== "object") return "";
    if (entry.url && /^https?:\/\//i.test(entry.url)) return entry.url;
    if (entry.webpage_url && /^https?:\/\//i.test(entry.webpage_url)) return entry.webpage_url;
    if (this._isYoutubeUrl(playlistUrl) && entry.id) {
      return `https://www.youtube.com/watch?v=${entry.id}`;
    }
    const subId = entry.id || entry.id_str || "";
    const userSlug = entry.user?.permalink || "tracks";
    const trackSlug = entry.permalink || subId;
    return `https://soundcloud.com/${userSlug}/${trackSlug}`;
  }

  async autoUpdateYtdlp() {
    const resolved = await binManagerService.checkYtdlpUpdate();
    if (resolved) {
      this.ytdlpBinaryPath = resolved;
    }
  }

  startLocalStreamServer() {
    if (this.streamServer) return;

    const torrentService = require("./torrentService.cjs");

    this.streamServer = http.createServer((req, res) => {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "*",
        });
        return res.end();
      }

      const parsedUrl = url.parse(req.url, true);

      if (parsedUrl.pathname && parsedUrl.pathname.startsWith("/torrent/")) {
        const origin = String(req.headers.origin || "").toLowerCase();
        if (
          origin &&
          origin !== "null" &&
          !origin.startsWith("file://") &&
          !origin.startsWith("onicord-media://") &&
          !origin.startsWith("http://127.0.0.1") &&
          !origin.startsWith("http://localhost") &&
          !origin.startsWith("https://127.0.0.1") &&
          !origin.startsWith("https://localhost")
        ) {
          res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
          return res.end("Forbidden: Cross-origin request blocked");
        }
        return torrentService.handleHttpRequest(req, res, parsedUrl);
      }

      if (parsedUrl.pathname === "/proxy-embed-image") {
        const targetImgUrl = parsedUrl.query.url;

        try {
          const targetUrlObj = new URL(targetImgUrl);
          if (targetUrlObj.protocol !== "https:") {
            console.warn("⚠️ Proxy bloqueado: Solo se permite protocolo HTTPS.", targetImgUrl);
            res.writeHead(403);
            return res.end("Forbidden: Only HTTPS allowed");
          }
          const host = targetUrlObj.hostname.toLowerCase();
          const isPrivate =
            host === "localhost" ||
            host === "127.0.0.1" ||
            host === "::1" ||
            host === "0.0.0.0" ||
            host.endsWith(".local") ||
            host.endsWith(".internal") ||
            /^10\./.test(host) ||
            /^192\.168\./.test(host) ||
            /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) ||
            /^169\.254\./.test(host);
          if (isPrivate) {
            console.warn("⚠️ Proxy bloqueado: Destino privado no permitido.", host);
            res.writeHead(403);
            return res.end("Forbidden: Private network destination");
          }
        } catch (e) {
          res.writeHead(400);
          return res.end("Bad Request: Invalid URL");
        }

        const clientHttp = targetImgUrl.startsWith("https") ? https : http;
        return clientHttp
          .get(targetImgUrl, (streamRes) => {
            streamRes.pipe(res);
          })
          .on("error", () => {
            res.end();
          });
      }

      if (
        parsedUrl.pathname === "/onicord-media-stream" ||
        req.url.includes("onicord-media://stream")
      ) {
        const trackId = parsedUrl.query.v;
        const cacheDir = path.join(app.getPath("userData"), "music_cache");
        const diskFilePath = this._findCachedTrackFile(cacheDir, trackId);

        if (diskFilePath) {
          console.log(`\n⚡ [Proxy HTTP] Sirviendo directamente desde caché local en disco para ID: ${trackId}`);
          const stat = fs.statSync(diskFilePath);
          const fileSize = stat.size;
          const range = req.headers.range;
          const audioMimeType = this._getAudioMimeType(diskFilePath);

          if (range) {
            const parts = range.replace(/bytes=/, "").split("-");
            const start = parseInt(parts[0], 10);
            if (isNaN(start) || start < 0 || start >= fileSize) {
              res.writeHead(416, {
                "Content-Range": `bytes */${fileSize}`,
                "Access-Control-Allow-Origin": "*",
              });
              return res.end();
            }
            const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
            const safeEnd = Math.max(start, Math.min(isNaN(end) ? fileSize - 1 : end, fileSize - 1));
            const chunksize = safeEnd - start + 1;
            const file = fs.createReadStream(diskFilePath, { start, end: safeEnd });
            res.writeHead(206, {
              "Content-Range": `bytes ${start}-${safeEnd}/${fileSize}`,
              "Accept-Ranges": "bytes",
              "Content-Length": chunksize,
              "Content-Type": audioMimeType,
              "Access-Control-Allow-Origin": "*",
            });
            req.on("close", () => file.destroy());
            res.on("close", () => file.destroy());
            file.pipe(res);
          } else {
            const file = fs.createReadStream(diskFilePath);
            res.writeHead(200, {
              "Content-Length": fileSize,
              "Content-Type": audioMimeType,
              "Access-Control-Allow-Origin": "*",
            });
            req.on("close", () => file.destroy());
            res.on("close", () => file.destroy());
            file.pipe(res);
          }
          return;
        }

        const targetStreamUrl =
          (trackId && this.streamTargetUrls.get(trackId)) ||
          this.currentTargetStreamUrl;

        if (!targetStreamUrl) {
          console.error("❌ [Proxy HTTP] Petición entrante pero targetStreamUrl está vacío.");
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          return res.end("No hay un flujo de audio activo en la sala.");
        }

        console.log(`\n📡 [Proxy HTTP] Sincronizando tubería de audio remota para ID: ${trackId || "Desconocido"}`);

        const pipeStream = (targetUrl) => {
          const reqHeaders = {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            Accept: "*/*",
          };
          if (req.headers.range) {
            reqHeaders.Range = req.headers.range;
          }

          const request = https.get(
            targetUrl,
            { headers: reqHeaders },
            (streamResponse) => {
              if (
                (streamResponse.statusCode === 302 ||
                  streamResponse.statusCode === 301) &&
                streamResponse.headers.location
              ) {
                return pipeStream(streamResponse.headers.location);
              }

              const resHeaders = {
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "GET, OPTIONS, HEAD",
                "Content-Type": streamResponse.headers["content-type"] || 'audio/webm; codecs="opus"',
              };

              if (streamResponse.headers["content-length"]) {
                resHeaders["Content-Length"] = streamResponse.headers["content-length"];
              }
              if (streamResponse.headers["content-range"]) {
                resHeaders["Content-Range"] = streamResponse.headers["content-range"];
              }
              if (streamResponse.headers["accept-ranges"]) {
                resHeaders["Accept-Ranges"] = streamResponse.headers["accept-ranges"];
              }

              res.writeHead(streamResponse.statusCode || 200, resHeaders);

              const cleanup = () => {
                try {
                  request.destroy();
                  streamResponse.destroy();
                } catch (e) {}
              };

              req.on("close", cleanup);
              res.on("close", cleanup);

              streamResponse.on("error", (streamErr) => {
                console.warn("⚠️ [Proxy HTTP] Sockets de YouTube en espera pausada:", streamErr.message);
              });
              streamResponse.pipe(res);
            }
          );
          request.on("error", (err) => {
            console.error("❌ [Proxy HTTP Error] Conexión TLS interceptada de forma segura:", err.message);
            if (!res.headersSent) res.writeHead(500);
            res.end();
          });
        };

        pipeStream(targetStreamUrl);
      } else {
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          `<div style="background:#1e1e2e;color:#cdd6f4;padding:20px;font-family:sans-serif;">Onicord Core Proxy Activo</div>`
        );
      }
    });

    const tryListen = (port) => {
      try {
        this.streamServer.listen(port, "127.0.0.1", () => {
          const addr = this.streamServer.address();
          if (addr && addr.port) {
            this.streamPort = addr.port;
          }
          console.log(`🟢 [Onicord Proxy Core] Canal multimedia unificado en http://127.0.0.1:${this.streamPort}`);
        });
      } catch (e) {
        console.warn("⚠️ Error iniciando puerto del servidor de stream:", e.message);
      }
    };

    this.streamServer.on("error", (err) => {
      if (err.code === "EADDRINUSE") {
        console.log(`[Onicord Proxy Core] Puerto ${this.streamPort} ocupado por otra instancia. Asignando puerto dinámico...`);
        tryListen(0);
      } else {
        console.error("❌ [Onicord Proxy Core Error]", err.message);
      }
    });

    tryListen(this.streamPort);
  }

  abortAllMusicDownloads() {
    this.playlistLoadingCancelled = true;
    this.playlistGenerationId += 1;
    this.currentExtractingUrl = null;
    console.log("🛑 Cancelando todas las descargas...");

    if (this.activeYoutubeProcess) {
      try {
        this.activeYoutubeProcess.kill("SIGKILL");
      } catch { }
      this.activeYoutubeProcess = null;
    }

    for (const proc of this.activeBackgroundDownloads) {
      try {
        proc.kill("SIGKILL");
      } catch { }
    }
    this.activeBackgroundDownloads.clear();
    this.inFlightExtractions.clear();
  }

  stop() {
    this.abortAllMusicDownloads();
    if (this.streamServer) {
      try {
        this.streamServer.close();
      } catch {}
      this.streamServer = null;
    }
  }

  async _pruneMusicCache(cacheDir) {
    try {
      if (!cacheDir || !fs.existsSync(cacheDir)) return;
      const files = await fsPromises.readdir(cacheDir);
      const webmFiles = files.filter((f) => /\.(webm|m4a|mp3|ogg|opus|mp4|part)$/i.test(f));
      if (webmFiles.length <= 40) return;

      const entries = [];
      for (const file of webmFiles) {
        const fullPath = path.join(cacheDir, file);
        try {
          const stat = await fsPromises.stat(fullPath);
          entries.push({ fullPath, mtimeMs: stat.mtimeMs || 0 });
        } catch {}
      }
      entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
      const toDelete = entries.slice(40);
      for (const item of toDelete) {
        try {
          await fsPromises.unlink(item.fullPath);
        } catch {}
      }
    } catch {}
  }

  async extractTrack(videoUrl, options = {}) {
    const binPath = await binManagerService.ensureYtdlp();
    if (!binPath) {
      return {
        success: false,
        error: "Motor de reproducción (yt-dlp) no disponible todavía. Verifica tu conexión a internet e intenta de nuevo.",
      };
    }
    this.ytdlpBinaryPath = binPath;

    let resolvedInput;
    try {
      resolvedInput = sanitizeAndResolveMediaInput(videoUrl);
    } catch (err) {
      console.warn("❌ [URL Validation Error]", err.message);
      return { success: false, error: String(err.message) };
    }

    const { target: cleanUrl, isSearch } = resolvedInput;
    const isPlaylist =
      !isSearch &&
      (cleanUrl.includes("/sets/") ||
        cleanUrl.includes("playlist") ||
        cleanUrl.includes("&list=") ||
        cleanUrl.includes("?list="));

    if (!isPlaylist && this.inFlightExtractions.has(cleanUrl)) {
      console.log(`♻️ [Orcesthrator] Reutilizando extracción en vuelo para: ${cleanUrl}`);
      return this.inFlightExtractions.get(cleanUrl);
    }

    const extractionPromise = new Promise((resolve) => {
      let isPromiseResolved = false;

      const safeResolve = (response) => {
        if (isPromiseResolved) return;
        isPromiseResolved = true;
        if (timeoutId) clearTimeout(timeoutId);
        return resolve(response);
      };

      const timeoutId = setTimeout(() => {
        console.warn("⏳ [IPC Timeout] La extracción multimedia tardó demasiado o se canceló en Node sin responder.");
        safeResolve({
          success: false,
          error: "Timeout o proceso abortado en el backend.",
          errorCode: "TIMEOUT",
        });
      }, 60000);

      console.log(`\n📥 [Orcesthrator] Evaluando entrada validada: ${cleanUrl} (Silent: ${Boolean(options?.silent)})`);

      if (isPlaylist) {
        return this.procesarListaDeReproduccion(cleanUrl, safeResolve, options);
      }

      this.playlistLoadingCancelled = false;
      return this.iniciarExtraccionTradicional(cleanUrl, false, safeResolve, options);
    }).finally(() => {
      if (!isPlaylist && this.inFlightExtractions.get(cleanUrl) === extractionPromise) {
        this.inFlightExtractions.delete(cleanUrl);
      }
    });

    if (!isPlaylist) {
      this.inFlightExtractions.set(cleanUrl, extractionPromise);
    }

    return extractionPromise;
  }

  _buildFlatTrackData(entry, playlistUrl) {
    const trackId = String(entry.id || entry.id_str || Date.now());
    const totalSeconds = parseInt(entry.duration, 10) || 0;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const durationFormatted = `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
    const cleanTitle = String(entry.title || "Room Audio")
      .replace(/\s*[([][^()[\]]*official[^()[\]]*[)\]]/gi, "")
      .replace(/\s*[([][^()[\]]*video[^()[\]]*[)\]]/gi, "");
    const author =
      entry.artist ||
      entry.uploader ||
      entry.channel ||
      entry.uploader_id ||
      "YouTube";
    const thumbList = Array.isArray(entry.thumbnails) ? entry.thumbnails : [];
    const thumbnail =
      entry.thumbnail ||
      (thumbList.length > 0 ? thumbList[thumbList.length - 1]?.url || thumbList[0]?.url : "") ||
      `https://img.youtube.com/vi/${trackId}/mqdefault.jpg`;

    return {
      title: cleanTitle,
      author: String(author),
      duration: durationFormatted,
      durationSeconds: Number(totalSeconds),
      thumbnail,
      audioUrl: "",
      trackId,
      fileName: "",
      localPath: "",
      source: "Youtube",
      originalUrl: this._resolvePlaylistEntryUrl(entry, playlistUrl),
    };
  }

  procesarListaDeReproduccion(targetUrl, safeResolve, options = {}) {
    if (!options?.silent && options?.abortExisting !== false) {
      this.abortAllMusicDownloads();
    }
    this.playlistLoadingCancelled = false;
    const generationId = ++this.playlistGenerationId;
    const isYoutubePlaylist = this._isYoutubeUrl(targetUrl);
    console.log("📋 [Playlist Module] Iniciando escáner de URLs planas...");

    const flatArgs = [
      "--flat-playlist",
      "--playlist-end",
      "100",
      "--dump-json",
      "--no-warnings",
    ];
    if (isYoutubePlaylist) {
      flatArgs.push("--yes-playlist");
    }
    this._appendYoutubeArgs(flatArgs, targetUrl);
    flatArgs.push("--", targetUrl);

    execFile(
      this.ytdlpBinaryPath,
      flatArgs,
      { timeout: 25000, maxBuffer: 10 * 1024 * 1024 },
      async (flatErr, flatStdout, flatStderr) => {
        if (this.playlistLoadingCancelled || this.playlistGenerationId !== generationId) {
          return safeResolve({ success: false, error: "Playlist loading cancelled.", errorCode: "CANCELLED" });
        }

        if (flatErr || !flatStdout) {
          const detail = this._extractFirstErrorLine(flatStderr || flatErr?.message);
          console.warn("⚠️ [Playlist Module] Falló desglose plano. Derivando a track único...", detail);
          return this.iniciarExtraccionTradicional(targetUrl, false, safeResolve, {
            ...options,
            abortExisting: false,
          });
        }

        try {
          let cancionesDetectadas = [];
          const crudoLimpio = flatStdout.trim();

          if (crudoLimpio.startsWith("{") && !crudoLimpio.includes("\n")) {
            const playlistObjeto = JSON.parse(crudoLimpio);
            if (playlistObjeto.entries && Array.isArray(playlistObjeto.entries)) {
              cancionesDetectadas = playlistObjeto.entries;
            }
          } else {
            const lineas = crudoLimpio.split("\n").filter((l) => l.trim().length > 0);
            cancionesDetectadas = lineas.map((l) => JSON.parse(l));
          }

          cancionesDetectadas = cancionesDetectadas.filter(Boolean);
          let skippedCount = 0;

          if (isYoutubePlaylist) {
            const availableEntries = [];
            for (const entry of cancionesDetectadas) {
              const titleText = String(entry?.title || "").trim();
              if (
                /^\[(deleted|private|unavailable) video\]$/i.test(titleText) ||
                entry?.availability === "private"
              ) {
                skippedCount++;
              } else {
                availableEntries.push(entry);
              }
            }
            cancionesDetectadas = availableEntries;

            if (cancionesDetectadas.length > 1) {
              try {
                const parsedTarget = new URL(targetUrl);
                const startVideoId = parsedTarget.searchParams.get("v");
                const startIndexParam = parseInt(parsedTarget.searchParams.get("index"), 10);
                let startIdx = -1;
                if (startVideoId) {
                  startIdx = cancionesDetectadas.findIndex((e) => String(e?.id || "") === startVideoId);
                } else if (
                  !Number.isNaN(startIndexParam) &&
                  startIndexParam >= 1 &&
                  startIndexParam <= cancionesDetectadas.length
                ) {
                  startIdx = startIndexParam - 1;
                }
                if (startIdx > 0) {
                  cancionesDetectadas = cancionesDetectadas.slice(startIdx);
                }
              } catch {}
            }
          }

          if (cancionesDetectadas.length === 0) {
            return this.iniciarExtraccionTradicional(targetUrl, false, safeResolve, {
              ...options,
              abortExisting: false,
            });
          }

          console.log(`🎉 [Playlist Module] ¡Éxito! Se detectaron ${cancionesDetectadas.length} tracks.`);

          let drmCount = 0;
          let alfaResult = null;
          let alfaIndex = -1;

          for (let idx = 0; idx < cancionesDetectadas.length; idx++) {
            if (this.playlistLoadingCancelled || this.playlistGenerationId !== generationId) {
              return safeResolve({ success: false, error: "Playlist loading cancelled.", errorCode: "CANCELLED" });
            }

            const candidateUrl = this._resolvePlaylistEntryUrl(cancionesDetectadas[idx], targetUrl);
            if (!candidateUrl) {
              skippedCount++;
              continue;
            }

            console.log(`🔥 [Playlist Module] Lanzando prioridad Alfa [${idx + 1}/${cancionesDetectadas.length}]: ${candidateUrl}`);
            const res = await new Promise((resolveAlfa) => {
              this.iniciarExtraccionTradicional(candidateUrl, false, resolveAlfa, {
                ...options,
                abortExisting: false,
              });
            });

            if (res?.success && res?.track) {
              alfaResult = res;
              alfaIndex = idx;
              break;
            }

            skippedCount++;
            if (res?.errorCode === "DRM_PROTECTED") drmCount++;
          }

          if (!alfaResult) {
            return safeResolve({
              success: false,
              error:
                drmCount > 0
                  ? "All tracks in this playlist are DRM-protected or unavailable."
                  : "No playable tracks found in this playlist.",
              errorCode: drmCount > 0 ? "DRM_PROTECTED" : "PLAYLIST_EMPTY",
            });
          }

          safeResolve({
            success: true,
            track: alfaResult.track,
            isPlaylist: true,
            totalTracks: cancionesDetectadas.length,
          });

          const restoDePistas = cancionesDetectadas.slice(alfaIndex + 1);
          const hasRichYoutubeBatch =
            isYoutubePlaylist &&
            restoDePistas.length > 0 &&
            restoDePistas.every((entry) => entry?.id && entry?.title);

          if (hasRichYoutubeBatch) {
            setTimeout(() => {
              if (this.playlistLoadingCancelled || this.playlistGenerationId !== generationId) return;
              const batchTracks = restoDePistas.map((entry) => this._buildFlatTrackData(entry, targetUrl));
              if (!options?.silent && global.mainWindow && !global.mainWindow.webContents.isDestroyed()) {
                console.log(`⚡ [Playlist Module] Enviando lote rápido de ${batchTracks.length} tracks de YouTube a la cola.`);
                global.mainWindow.webContents.send("music:queue-batch", batchTracks);
                if (skippedCount > 0) {
                  global.mainWindow.webContents.send("music:playlist-notice", {
                    skippedCount,
                    drmCount,
                    totalTracks: cancionesDetectadas.length + skippedCount,
                  });
                }
              }
            }, 300);
          } else if (restoDePistas.length > 0) {
            this._preloadPlaylistRemainder(restoDePistas, targetUrl, generationId, options, {
              skippedCount,
              drmCount,
              totalTracks: cancionesDetectadas.length,
            });
          } else if (
            skippedCount > 0 &&
            !options?.silent &&
            global.mainWindow &&
            !global.mainWindow.webContents.isDestroyed()
          ) {
            global.mainWindow.webContents.send("music:playlist-notice", {
              skippedCount,
              drmCount,
              totalTracks: cancionesDetectadas.length,
            });
          }
        } catch (e) {
          console.error("💥 [Playlist Module Error] Falló el árbol de parsing:", e.message);
          return this.iniciarExtraccionTradicional(targetUrl, false, safeResolve, {
            ...options,
            abortExisting: false,
          });
        }
      }
    );
  }

  async _preloadPlaylistRemainder(restoDePistas, playlistUrl, generationId, options = {}, stats = {}) {
    let skippedCount = stats.skippedCount || 0;
    let drmCount = stats.drmCount || 0;
    const totalTracks = stats.totalTracks || restoDePistas.length + 1;

    console.log(`[Pre-cargador] Encolando metadatos secuenciales para ${restoDePistas.length} tracks...`);
    await new Promise((r) => setTimeout(r, 350));

    for (let i = 0; i < restoDePistas.length; i++) {
      if (this.playlistLoadingCancelled || this.playlistGenerationId !== generationId) {
        console.log("[Pre-cargador] Bucle interrumpido por Kill Switch o nueva sesión.");
        return;
      }

      const subTrackUrl = this._resolvePlaylistEntryUrl(restoDePistas[i], playlistUrl);
      if (!subTrackUrl) {
        skippedCount++;
        continue;
      }

      console.log(
        `[Pre-cargador] Procesando track de cola [${i + 2}/${totalTracks}] (metadataOnly=true): ${subTrackUrl}`
      );

      const subRes = await new Promise((resolveSub) => {
        this.iniciarExtraccionTradicional(subTrackUrl, true, resolveSub, {
          ...options,
          abortExisting: false,
          metadataOnly: true,
        });
      });

      if (this.playlistLoadingCancelled || this.playlistGenerationId !== generationId) {
        console.log("[Pre-cargador] Cancelando precarga tras finalizar paso.");
        return;
      }

      if (!subRes?.success) {
        skippedCount++;
        if (subRes?.errorCode === "DRM_PROTECTED") drmCount++;
      }

      await new Promise((r) => setTimeout(r, 180));
    }

    if (
      skippedCount > 0 &&
      !options?.silent &&
      global.mainWindow &&
      !global.mainWindow.webContents.isDestroyed()
    ) {
      global.mainWindow.webContents.send("music:playlist-notice", {
        skippedCount,
        drmCount,
        totalTracks,
      });
    }
  }

  iniciarExtraccionTradicional(urlDeTurno, esCancionDeCola, safeResolve, options = {}) {
    if (!esCancionDeCola && !options?.silent && options?.abortExisting !== false) {
      if (this.currentExtractingUrl !== urlDeTurno) {
        this.abortAllMusicDownloads();
        this.currentExtractingUrl = urlDeTurno;
      }
      this.playlistLoadingCancelled = false;
    }

    if (esCancionDeCola && this.playlistLoadingCancelled) {
      return safeResolve({ success: false, error: "Cancelled", errorCode: "CANCELLED" });
    }

    const metaArgs = [
      "--dump-json",
      "--simulate",
      "--no-playlist",
      "--no-warnings",
      "--user-agent",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    ];

    this._appendYoutubeArgs(metaArgs, urlDeTurno);
    metaArgs.push("--", urlDeTurno);

    execFile(
      this.ytdlpBinaryPath,
      metaArgs,
      { timeout: 15000, maxBuffer: 10 * 1024 * 1024 },
      (metaError, metaStdout, metaStderr) => {
        if (metaError) {
          const stderrText = metaStderr || metaError.message || "";
          const firstErr = this._extractFirstErrorLine(stderrText);
          const classified = this._classifyYtdlpError(stderrText, urlDeTurno);
          console.warn(`⚠️ [Extractor Module] Fallo extrayendo metadatos (${classified.errorCode}): ${firstErr || metaError.message}`);

          if (this._isYoutubeUrl(urlDeTurno) && classified.isBotOrAuth) {
            console.log("🔐 [Extractor Module] Bot/Auth detectado en YouTube. Activando puente elástico de cookies...");
            return this.tryMetadataWithCookies(urlDeTurno, esCancionDeCola, safeResolve, options);
          }

          return safeResolve({
            success: false,
            error: classified.error,
            errorCode: classified.errorCode,
          });
        } else if (metaStdout) {
          return this.parseAndDownload(
            metaStdout,
            urlDeTurno,
            !esCancionDeCola,
            null,
            safeResolve,
            options
          );
        } else {
          return safeResolve({
            success: false,
            error: "Could not extract track metadata.",
            errorCode: "EXTRACTION_FAILED",
          });
        }
      }
    );
  }

  tryMetadataWithCookies(urlDeTurno, esCancionDeCola, safeResolve, options = {}) {
    const baseBrowsers = ["chrome", "edge", "brave", "firefox", "opera", "vivaldi"];
    const browsers = this.preferredCookieBrowser
      ? [this.preferredCookieBrowser, ...baseBrowsers.filter((b) => b !== this.preferredCookieBrowser)]
      : baseBrowsers;
    console.log(`🔐 [Extractor Module] Inicializando barrido elástico de navegadores locales...`);

    const tryNextBrowser = (index) => {
      if (index >= browsers.length) {
        console.error("❌ [Extractor Module] Ningún navegador local pudo evadir el bloqueo.");
        return safeResolve({
          success: false,
          error: "YouTube requested bot verification or sign-in.",
          errorCode: "YOUTUBE_BOT_BLOCKED",
        });
      }

      const browser = browsers[index];
      console.log(`🛰️ [Extractor Module] Probando puente elástico con: ${browser}...`);

      const retryArgs = [
        "--dump-json",
        "--simulate",
        "--no-playlist",
        "--no-warnings",
        "--cookies-from-browser",
        browser,
      ];
      this._appendYoutubeArgs(retryArgs, urlDeTurno);
      retryArgs.push("--", urlDeTurno);

      execFile(
        this.ytdlpBinaryPath,
        retryArgs,
        { timeout: 10000, maxBuffer: 10 * 1024 * 1024 },
        (err, stdout) => {
          if (!err && stdout) {
            console.log(`🎉 [Extractor Module] ¡Éxito absoluto! Puente tendido usando cookies de: ${browser}`);
            this.preferredCookieBrowser = browser;
            return this.parseAndDownload(
              stdout,
              urlDeTurno,
              !esCancionDeCola,
              browser,
              safeResolve,
              options
            );
          }
          tryNextBrowser(index + 1);
        }
      );
    };

    tryNextBrowser(0);
  }

  parseAndDownload(jsonText, urlFisica, esPrincipal, cookieBrowser, safeResolve, options = {}) {
    let title = "Room Audio";
    let author = "Stream Audio";
    let durationFormatted = "0:00";
    let totalSeconds = 0;
    let thumbnail = "";
    let source = "Audio";
    let trackId = String(Date.now());
    let selectedExt = "webm";

    const RepublicaYoutube = this._isYoutubeUrl(urlFisica);
    let canonicalUrl = urlFisica;

    let directStreamUrl = null;
    if (jsonText) {
      try {
        const output = JSON.parse(jsonText);
        trackId = String(output.id || Date.now());
        source = output.extractor_key || output.extractor || "Audio";
        thumbnail = output.thumbnail || output.thumbnails?.[0]?.url || "";
        if (!thumbnail && RepublicaYoutube) {
          thumbnail = `https://img.youtube.com/vi/${trackId}/mqdefault.jpg`;
        }
        if (urlFisica.startsWith("ytsearch")) {
          canonicalUrl = output.webpage_url || (trackId ? `https://www.youtube.com/watch?v=${trackId}` : urlFisica);
        } else if (output.webpage_url && /^https?:\/\//i.test(output.webpage_url)) {
          canonicalUrl = output.webpage_url;
        }

        const isHls = (u) => {
          if (!u || typeof u !== "string") return false;
          const lower = u.toLowerCase();
          return (
            lower.includes(".m3u8") ||
            lower.includes("/hls/") ||
            lower.includes("protocol=m3u8") ||
            lower.includes("format=hls") ||
            lower.includes("manifest/hls") ||
            lower.includes("protocol_type=hls")
          );
        };

        let chosenFormat = null;
        if (Array.isArray(output.formats) && output.formats.length > 0) {
          const audioFormats = output.formats.filter(
            (f) => f && f.acodec && f.acodec !== "none" && f.url && !isHls(f.url)
          );
          const audioOnlyFormats = audioFormats.filter((f) => f.vcodec === "none");
          const pool = audioOnlyFormats.length > 0 ? audioOnlyFormats : audioFormats;
          if (pool.length > 0) {
            pool.sort((a, b) => {
              const aOpus = a.acodec === "opus" ? 1 : 0;
              const bOpus = b.acodec === "opus" ? 1 : 0;
              if (bOpus !== aOpus) return bOpus - aOpus;
              return (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0);
            });
            chosenFormat = pool[0];
            directStreamUrl = chosenFormat.url;
          }
        } else if (output.url && !isHls(output.url)) {
          directStreamUrl = output.url;
        }

        const rawExt = String(chosenFormat?.ext || output.ext || "webm").toLowerCase();
        if (/^(webm|m4a|mp3|ogg|opus|mp4)$/.test(rawExt)) {
          selectedExt = rawExt;
        } else if (RepublicaYoutube) {
          selectedExt = "webm";
        }

        title = (output.title || "Room Audio")
          .replace(/\s*[([][^()[\]]*official[^()[\]]*[)\]]/gi, "")
          .replace(/\s*[([][^()[\]]*video[^()[\]]*[)\]]/gi, "");
        author =
          output.artist ||
          output.uploader ||
          output.creator ||
          output.channel ||
          output.uploader_id ||
          "Unknown Artist";
        totalSeconds = parseInt(output.duration, 10) || 0;

        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        durationFormatted = `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
      } catch (pErr) {
        console.warn("⚠️ [Core Downloader] Error parseando JSON de pista:", pErr.message);
      }
    }

    if (!esPrincipal && this.playlistLoadingCancelled) {
      console.log(`[Core Downloader] Bloqueando spawn pasivo pos-aborto para: "${title}"`);
      return safeResolve({ success: false, error: "Cancelled", errorCode: "CANCELLED" });
    }

    const cacheDir = path.join(app.getPath("userData"), "music_cache");
    if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });

    const trackFileName = `${trackId}_${Date.now()}.${selectedExt}`;
    const localTrackPath = path.join(cacheDir, trackFileName);

    const buildTrackData = (audioUrl) => ({
      title: String(title),
      author: String(author),
      duration: String(durationFormatted),
      durationSeconds: Number(totalSeconds),
      thumbnail:
        thumbnail ||
        "https://images.unsplash.com/photo-1614680376593-902f74fa0d41?w=120&auto=format&fit=crop&q=60",
      audioUrl,
      trackId,
      fileName: trackFileName,
      localPath: localTrackPath,
      source: String(source),
      originalUrl: canonicalUrl,
    });

    const emitAndResolve = (trackData) => {
      if (!esPrincipal && !options?.silent && global.mainWindow && !global.mainWindow.webContents.isDestroyed()) {
        global.mainWindow.webContents.send("music:queue-bridge", trackData);
      }
      return safeResolve({ success: true, track: trackData });
    };

    const existingCached = this._findCachedTrackFile(cacheDir, trackId);
    if (existingCached) {
      console.log(`⚡ [Core Downloader] Caché en disco encontrado para "${title}": ${path.basename(existingCached)}`);
      const formattedPath = existingCached.replace(/\\/g, "/");
      const trackData = buildTrackData(`onicord-media://win-disk/${formattedPath}?t=${Date.now()}`);
      trackData.fileName = path.basename(existingCached);
      trackData.localPath = existingCached;
      return emitAndResolve(trackData);
    }

    if (options?.metadataOnly) {
      let metaAudioUrl = "";
      if (directStreamUrl && !RepublicaYoutube) {
        this.streamTargetUrls.set(trackId, directStreamUrl);
        this.startLocalStreamServer();
        metaAudioUrl = `http://127.0.0.1:${this.streamPort}/onicord-media-stream?v=${trackId}&t=${Date.now()}`;
      }
      return emitAndResolve(buildTrackData(metaAudioUrl));
    }

    const formatoDeAudio = RepublicaYoutube
      ? "bestaudio[vcodec=none][acodec=opus]/bestaudio/best"
      : "bestaudio/best";

    const downloadArgs = [
      "--no-playlist",
      "--no-warnings",
      "--format",
      formatoDeAudio,
      "-o",
      localTrackPath,
      "--user-agent",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    ];

    if (cookieBrowser) downloadArgs.push("--cookies-from-browser", cookieBrowser);
    this._appendYoutubeArgs(downloadArgs, canonicalUrl);
    downloadArgs.push("--", canonicalUrl);

    console.log(`\n[Core Downloader] Abriendo cañería para [${source}]: "${title}" (Es Principal: ${esPrincipal})`);

    if (esPrincipal && this.activeYoutubeProcess) {
      try {
        this.activeYoutubeProcess.kill("SIGKILL");
      } catch {}
      this.activeYoutubeProcess = null;
    }

    const procesoDeDescarga = spawn(this.ytdlpBinaryPath, downloadArgs);

    if (esPrincipal) {
      this.activeYoutubeProcess = procesoDeDescarga;
    } else {
      this.activeBackgroundDownloads.add(procesoDeDescarga);
    }

    let hasTriggeredReact = false;
    let downloadStderr = "";

    const triggerPlayback = (streamUrlOverride = null) => {
      if (hasTriggeredReact) return;

      let audioUrl = streamUrlOverride;
      if (!audioUrl) {
        const formattedPath = localTrackPath.replace(/\\/g, "/");
        audioUrl = `onicord-media://win-disk/${formattedPath}?t=${Date.now()}`;
      }

      const isFileAvailable = fs.existsSync(localTrackPath) && fs.statSync(localTrackPath).size > 200;
      if (!streamUrlOverride && !isFileAvailable) {
        return;
      }

      hasTriggeredReact = true;
      console.log(`[Core Downloader] ¡Bytes listos para "${title}"! Sincronizando (Stream Instantáneo: ${Boolean(streamUrlOverride)})...`);

      const trackData = buildTrackData(audioUrl);
      emitAndResolve(trackData);
    };

    // Never proxy YouTube googlevideo URLs directly: YouTube enforces an available_at delay (~6s)
    // and returns HTTP 403 to direct Node HTTP requests while yt-dlp honors the site sleep cleanly.
    if (directStreamUrl && !RepublicaYoutube) {
      this.currentTargetStreamUrl = directStreamUrl;
      this.streamTargetUrls.set(trackId, directStreamUrl);
      this.startLocalStreamServer();
      const streamProxyUrl = `http://127.0.0.1:${this.streamPort}/onicord-media-stream?v=${trackId}&t=${Date.now()}`;
      triggerPlayback(streamProxyUrl);
    }

    procesoDeDescarga.stdout.on("data", (chunk) => {
      if (chunk && chunk.length) {
        global.activeDownloadBytesThisSecond += chunk.length;
      }
      triggerPlayback();
    });

    procesoDeDescarga.stderr.on("data", (chunk) => {
      if (chunk && chunk.length) {
        global.activeDownloadBytesThisSecond += chunk.length;
        if (downloadStderr.length < 4096) {
          downloadStderr += chunk.toString("utf8");
        }
      }
      triggerPlayback();
    });

    procesoDeDescarga.on("error", (err) => {
      this.activeBackgroundDownloads.delete(procesoDeDescarga);
      if (esPrincipal) {
        this.activeYoutubeProcess = null;
      }
      return safeResolve({
        success: false,
        error: err.message,
        errorCode: "EXTRACTION_FAILED",
      });
    });

    procesoDeDescarga.on("close", (code) => {
      this.activeBackgroundDownloads.delete(procesoDeDescarga);
      console.log(`Proceso finalizado. Código: ${code}`);
      if (!hasTriggeredReact && code === 0) {
        triggerPlayback();
      }
      if (esPrincipal) {
        this.activeYoutubeProcess = null;
      }
      if (code === 0) {
        this._pruneMusicCache(cacheDir).catch(() => {});
      } else {
        const firstErr = this._extractFirstErrorLine(downloadStderr);
        const classified = this._classifyYtdlpError(downloadStderr, urlFisica);
        console.error(`El proceso falló con código: ${code} (${classified.errorCode}) ${firstErr}`);
        if (!hasTriggeredReact) {
          return safeResolve({
            success: false,
            error: classified.error,
            errorCode: classified.errorCode,
          });
        }
      }
    });
  }

  async localizeTrack(track) {
    if (!track || !track.trackId) {
      return { success: false, error: "Invalid track data" };
    }

    const cacheDir = path.join(app.getPath("userData"), "music_cache");
    const cachedPath = this._findCachedTrackFile(cacheDir, track.trackId);
    if (cachedPath) {
      const formattedPath = cachedPath.replace(/\\/g, "/");
      const proxyUrl = `onicord-media://win-disk/${formattedPath}`;
      console.log(`[Localizer] Found cached music file locally: ${path.basename(cachedPath)}`);
      return { success: true, audioUrl: proxyUrl };
    }

    if (this.streamTargetUrls.has(track.trackId)) {
      const streamProxyUrl = `http://127.0.0.1:${this.streamPort}/onicord-media-stream?v=${track.trackId}`;
      return { success: true, audioUrl: streamProxyUrl };
    }

    console.log(`[Localizer] Music file not found locally for track: ${track.title}. Downloading/resolving...`);
    const res = await this.extractTrack(track.originalUrl, { silent: true, abortExisting: false });
    if (res.success && res.track) {
      return { success: true, audioUrl: res.track.audioUrl };
    } else {
      return {
        success: false,
        error: res.error || "Failed to download track",
        errorCode: res.errorCode,
      };
    }
  }

  async prefetchTrack(track) {
    if (!track || !track.trackId || !track.originalUrl) {
      return { success: false, error: "Invalid track data" };
    }
    const cacheDir = path.join(app.getPath("userData"), "music_cache");
    const cachedPath = this._findCachedTrackFile(cacheDir, track.trackId);
    if (cachedPath) {
      return { success: true, cached: true };
    }
    const res = await this.extractTrack(track.originalUrl, {
      silent: true,
      abortExisting: false,
    });
    return { success: Boolean(res?.success), error: res?.error, errorCode: res?.errorCode };
  }

  async resolveAndPrepareStream(videoUrl) {
    if (!videoUrl) return { success: false, error: "No URL provided" };
    console.log(`📡 [YtdlpService] Sincronizando flujo de audio para oyente remoto: ${videoUrl}`);
    return this.extractTrack(videoUrl, { silent: true, abortExisting: false });
  }
}

module.exports = new YtdlpService();

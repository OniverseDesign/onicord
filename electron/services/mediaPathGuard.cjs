const fs = require("fs");
const path = require("path");
const os = require("os");

const SAFE_ONICORD_SUBDIRS = ["cas", "downloads", "stickers", "emojis", "addons"];

const VIRTUAL_MEDIA_ROOTS = {
  music: "music_cache",
  plugins: "plugins",
};

const SENSITIVE_BASENAMES = new Set([
  "drive-tokens.enc",
  "drive-oauth-config.json",
  ".env",
  "app_config.db",
  "app_config.db-wal",
  "app_config.db-shm",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "id_dsa",
  "known_hosts",
  "authorized_keys",
  "credentials",
  "credentials.json",
  "cookies",
  "login data",
  "web data",
  "key4.db",
  "logins.json",
]);

function normalizeForPlatform(targetPath, platform) {
  if (!targetPath || typeof targetPath !== "string") return "";
  if (platform === "win32") {
    return path.win32.normalize(targetPath).replace(/\/+/g, "\\").toLowerCase().replace(/\\+$/, "");
  }
  return path.posix.normalize(targetPath.replace(/\\/g, "/")).replace(/\/+$/, "") || "/";
}

function isSubPathOrEqual(candidate, root, platform) {
  const normCandidate = normalizeForPlatform(candidate, platform);
  const normRoot = normalizeForPlatform(root, platform);
  if (!normCandidate || !normRoot) return false;
  if (normCandidate === normRoot) return true;
  const sep = platform === "win32" ? "\\" : "/";
  const prefix = normRoot.endsWith(sep) ? normRoot : normRoot + sep;
  return normCandidate.startsWith(prefix);
}

/**
 * Resolves symlinks/junctions when the file exists on disk so attackers cannot
 * bypass directory blocklists via a symlink placed in a user folder.
 * Falls back to path.resolve() when the file does not exist so the protocol
 * can return a standard 404 response.
 */
function resolveCanonicalPath(rawPath, options = {}) {
  const platform = options.platform || process.platform;
  const resolved = platform === "win32" ? path.win32.resolve(rawPath) : path.posix.resolve(rawPath);
  if (options.skipRealpath) return resolved;
  try {
    if (fs.existsSync(resolved)) {
      return fs.realpathSync(resolved);
    }
  } catch (_) {
    // If realpath fails (e.g., broken symlink or permission denied), fall back to resolved.
  }
  return resolved;
}

function buildBlockedDirs({ platform, homeDir, env = process.env }) {
  const blocked = [];

  if (platform === "win32") {
    const sysDrive = (env.SystemDrive || "C:").replace(/\\+$/, "");
    blocked.push(
      `${sysDrive}\\Windows`,
      `${sysDrive}\\Program Files`,
      `${sysDrive}\\Program Files (x86)`,
      `${sysDrive}\\ProgramData`,
      `${sysDrive}\\System Volume Information`,
      `${sysDrive}\\$Recycle.Bin`,
    );
    if (env.WINDIR) blocked.push(env.WINDIR);
    if (env.APPDATA) blocked.push(env.APPDATA);
    if (env.LOCALAPPDATA) blocked.push(env.LOCALAPPDATA);
    if (homeDir) {
      blocked.push(
        path.win32.join(homeDir, "AppData", "Roaming"),
        path.win32.join(homeDir, "AppData", "Local"),
        path.win32.join(homeDir, ".ssh"),
        path.win32.join(homeDir, ".gnupg"),
        path.win32.join(homeDir, ".aws"),
        path.win32.join(homeDir, ".kube"),
        path.win32.join(homeDir, ".config"),
      );
    }
  } else if (platform === "darwin") {
    blocked.push(
      "/System",
      "/Library",
      "/private/etc",
      "/private/var",
      "/etc",
      "/var",
      "/dev",
    );
    if (homeDir) {
      blocked.push(
        path.posix.join(homeDir, "Library", "Keychains"),
        path.posix.join(homeDir, "Library", "Caches"),
        path.posix.join(homeDir, "Library", "Application Support"),
        path.posix.join(homeDir, ".ssh"),
        path.posix.join(homeDir, ".gnupg"),
        path.posix.join(homeDir, ".aws"),
        path.posix.join(homeDir, ".kube"),
      );
    }
  } else {
    // Linux and other POSIX systems
    blocked.push(
      "/etc",
      "/proc",
      "/sys",
      "/dev",
      "/var",
      "/boot",
      "/root",
    );
    if (homeDir) {
      blocked.push(
        path.posix.join(homeDir, ".ssh"),
        path.posix.join(homeDir, ".gnupg"),
        path.posix.join(homeDir, ".aws"),
        path.posix.join(homeDir, ".kube"),
        path.posix.join(homeDir, ".cache"),
        path.posix.join(homeDir, ".config"),
        path.posix.join(homeDir, ".local", "share"),
      );
    }
  }

  return blocked.filter(Boolean);
}

function isAllowedMediaPath(rawPath, options = {}) {
  if (!rawPath || typeof rawPath !== "string") {
    return { allowed: false, reason: "INVALID_PATH", canonicalPath: "" };
  }
  const platform = options.platform || process.platform;
  const homeDir = options.homeDir !== undefined ? options.homeDir : os.homedir();
  const userDataDir = options.userDataDir || null;
  const extraAllowedDirs = Array.isArray(options.extraAllowedDirs) ? options.extraAllowedDirs : [];

  const canonicalPath = resolveCanonicalPath(rawPath, options);
  const baseName = (platform === "win32" ? path.win32.basename(canonicalPath) : path.posix.basename(canonicalPath)).toLowerCase();

  // Always block known sensitive credential/config basenames
  if (SENSITIVE_BASENAMES.has(baseName) || baseName.startsWith("drive-tokens") || baseName.startsWith("client_secret_")) {
    return { allowed: false, reason: "SENSITIVE_FILE", canonicalPath };
  }

  // Always block Onicord's own internal db/logs dirs even inside userDataDir
  if (userDataDir) {
    const pathMod = platform === "win32" ? path.win32 : path.posix;
    const internalBlocked = [
      pathMod.join(userDataDir, "db"),
      pathMod.join(userDataDir, "logs"),
    ];
    for (const dir of internalBlocked) {
      if (isSubPathOrEqual(canonicalPath, dir, platform)) {
        return { allowed: false, reason: "INTERNAL_ONICORD_DIR", canonicalPath };
      }
    }

    // Explicitly allow Onicord's safe media subdirs (cas, downloads, stickers, emojis, addons)
    for (const sub of SAFE_ONICORD_SUBDIRS) {
      if (isSubPathOrEqual(canonicalPath, pathMod.join(userDataDir, sub), platform)) {
        return { allowed: true, reason: "SAFE_ONICORD_SUBDIR", canonicalPath };
      }
    }
  }

  // Allow explicitly configured safe extra dirs (e.g. dev-user-2/cas)
  for (const dir of extraAllowedDirs) {
    if (isSubPathOrEqual(canonicalPath, dir, platform)) {
      return { allowed: true, reason: "EXTRA_ALLOWED_DIR", canonicalPath };
    }
  }

  // Block OS system, cache, and credential directories
  const blockedDirs = buildBlockedDirs({ platform, homeDir, env: options.env });
  for (const dir of blockedDirs) {
    if (isSubPathOrEqual(canonicalPath, dir, platform)) {
      return { allowed: false, reason: "BLOCKED_SYSTEM_OR_CREDENTIAL_DIR", canonicalPath };
    }
  }

  // Allow normal user-accessible paths across drives/folders (no file duplication)
  return { allowed: true, reason: "USER_PATH", canonicalPath };
}

/**
 * Resolves virtual internal Onicord media routes (e.g. `music/<file>`, `plugins/<id>/<asset>`)
 * directly against their dedicated subdirectory inside `userDataDir`, keeping `win-disk/`
 * and `SAFE_ONICORD_SUBDIRS` locked down.
 */
function resolveVirtualMediaPath(urlPath, options = {}) {
  if (!urlPath || typeof urlPath !== "string") {
    return { matched: false };
  }

  let matchedRoute = null;
  let subdir = null;
  for (const [route, dir] of Object.entries(VIRTUAL_MEDIA_ROOTS)) {
    if (urlPath.startsWith(`${route}/`)) {
      matchedRoute = route;
      subdir = dir;
      break;
    }
  }
  if (!matchedRoute) {
    return { matched: false };
  }

  const userDataDir = options.userDataDir || null;
  if (!userDataDir) {
    return { matched: true, allowed: false, reason: "MISSING_USER_DATA_DIR", canonicalPath: "" };
  }

  let decodedRel;
  try {
    decodedRel = decodeURIComponent(urlPath.slice(matchedRoute.length + 1));
  } catch {
    return { matched: true, allowed: false, reason: "INVALID_PATH", canonicalPath: "" };
  }

  if (
    !decodedRel ||
    decodedRel.includes("\0") ||
    decodedRel.startsWith("/") ||
    decodedRel.startsWith("\\") ||
    /^[a-zA-Z]:/.test(decodedRel) ||
    decodedRel.split(/[\\/]/).includes("..")
  ) {
    return { matched: true, allowed: false, reason: "INVALID_PATH", canonicalPath: "" };
  }

  const platform = options.platform || process.platform;
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  const rootDir = pathMod.join(userDataDir, subdir);
  const canonicalRoot = resolveCanonicalPath(rootDir, options);
  const candidate = pathMod.resolve(rootDir, decodedRel);
  const canonicalPath = resolveCanonicalPath(candidate, options);
  const baseName = pathMod.basename(canonicalPath).toLowerCase();

  if (SENSITIVE_BASENAMES.has(baseName) || baseName.startsWith("drive-tokens") || baseName.startsWith("client_secret_")) {
    return { matched: true, allowed: false, reason: "SENSITIVE_FILE", canonicalPath };
  }

  if (
    !isSubPathOrEqual(canonicalPath, canonicalRoot, platform) ||
    normalizeForPlatform(canonicalPath, platform) === normalizeForPlatform(canonicalRoot, platform)
  ) {
    return { matched: true, allowed: false, reason: "VIRTUAL_ROUTE_ESCAPE", canonicalPath };
  }

  return {
    matched: true,
    allowed: true,
    reason: `VIRTUAL_${matchedRoute.toUpperCase()}_ROUTE`,
    canonicalPath,
  };
}

module.exports = {
  SAFE_ONICORD_SUBDIRS,
  VIRTUAL_MEDIA_ROOTS,
  SENSITIVE_BASENAMES,
  resolveCanonicalPath,
  isAllowedMediaPath,
  resolveVirtualMediaPath,
  isSubPathOrEqual,
};

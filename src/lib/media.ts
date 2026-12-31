/**
 * Centralized utility to format and generate safe local media URLs using the onicord-media:// protocol.
 * Correctly handles Windows drive letters to prevent Chromium URL parsing issues (via win-disk/).
 * Escapes special characters such as spaces or accent marks cleanly.
 *
 * @param {string} localPath - Absolute or relative local file path.
 * @returns {string} Safe onicord-media:// URL.
 */
export function getMediaUrl(localPath?: string | null): string {
  if (!localPath || typeof localPath !== "string") return "";

  // Strip existing protocol/host prefix if already formatted
  let cleanPath = localPath.trim();
  if (/^onicord-media:\/\/(cas|music|plugins)\//.test(cleanPath)) {
    return cleanPath;
  }
  if (cleanPath.startsWith("onicord-media://")) {
    cleanPath = cleanPath.slice("onicord-media://".length);
  }
  if (cleanPath.startsWith("win-disk/")) {
    cleanPath = cleanPath.slice("win-disk/".length);
  }

  // Normalize backslashes to forward slashes
  cleanPath = cleanPath.replace(/\\/g, "/");

  // Prepend win-disk/ on Windows drive letters so Chromium does not break unit letters (e.g. D:)
  if (/^[a-zA-Z]:/.test(cleanPath)) {
    return `onicord-media://win-disk/${encodeURI(cleanPath)}`;
  }

  return `onicord-media://${encodeURI(cleanPath)}`;
}

/**
 * Formats a byte count into a human-readable string.
 *
 * @param {number} bytes - Raw byte count.
 * @param {number} [decimals=2] - Maximum fraction digits.
 * @param {boolean} [shortUnits=false] - Use "B" instead of "Bytes".
 * @returns {string}
 */
export function formatBytes(bytes?: number | null, decimals = 2, shortUnits = false): string {
  const sizes = shortUnits ? ["B", "KB", "MB", "GB", "TB"] : ["Bytes", "KB", "MB", "GB", "TB"];
  if (!bytes || bytes <= 0) return `0 ${sizes[0]}`;
  const k = 1024;
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(decimals))} ${sizes[i]}`;
}

const os = require("os");
const fs = require("fs");
const path = require("path");
const { spawn, execFile } = require("child_process");

let electronApp = null;
let electronSession = null;
try {
  const electron = require("electron");
  if (electron && typeof electron === "object") {
    electronApp = electron.app || null;
    electronSession = electron.session || null;
  }
} catch {
  // Running in plain Node (e.g., unit tests)
}

const SNAPSHOT_TTL_MS = 1000;
const GPU_IDLE_TIMEOUT_MS = 15000;
const GPU_RETRY_COOLDOWN_MS = 15000;
const GPU_IDLE_CHECK_MS = 5000;

const IGNORED_NET_PROTOCOLS = new Set([
  "file:",
  "onicord:",
  "data:",
  "blob:",
  "devtools:",
  "chrome-extension:",
]);

/**
 * Sum memory usage across all Electron processes in MB.
 * On Windows, Task Manager reports Private Working Set; min(privateBytes, workingSetSize)
 * closely matches that per process when both are available.
 * @param {Array<object>} metrics
 * @param {string} [platform]
 * @returns {number}
 */
function computeTotalRamMB(metrics, platform = process.platform) {
  if (!Array.isArray(metrics) || metrics.length === 0) return 0;
  let totalKB = 0;
  for (const m of metrics) {
    const ws = Number(m?.memory?.workingSetSize) || 0;
    const priv = Number(m?.memory?.privateBytes) || 0;
    if (platform === "win32") {
      totalKB += priv > 0 && ws > 0 ? Math.min(priv, ws) : priv || ws;
    } else {
      totalKB += ws;
    }
  }
  return Math.round(totalKB / 1024);
}

/**
 * Sum CPU percent usage across all Electron processes normalized to 0-100%
 * (matching Task Manager's overall CPU column).
 * @param {Array<object>} metrics
 * @param {number} [cpuCores]
 * @returns {number}
 */
function computeTotalCpuPercent(metrics, cpuCores = os.cpus()?.length || 1) {
  if (!Array.isArray(metrics) || metrics.length === 0) return 0;
  let rawTotal = 0;
  for (const m of metrics) {
    rawTotal += Number(m?.cpu?.percentCPUUsage) || 0;
  }
  const cores = Math.max(1, Number(cpuCores) || 1);
  return Math.max(0, Math.min(100, rawTotal / cores));
}

/**
 * Parse the PDH-CSV header line from Windows `typeperf.exe` into an array mapping
 * column index -> GPU engine type (e.g., "3D", "Copy", "VideoDecode").
 * @param {string} headerLine
 * @returns {string[]}
 */
function parseTypeperfHeader(headerLine) {
  if (typeof headerLine !== "string") return [];
  const matches = headerLine.match(/"([^"]*)"/g);
  if (!matches) return [];
  return matches.map((token, idx) => {
    const clean = token.slice(1, -1);
    if (idx === 0) return "__timestamp__";
    const match = clean.match(/engtype_([^)\\"]+)/i);
    return match ? match[1] : `eng_${idx}`;
  });
}

/**
 * Parse a `typeperf.exe` CSV data row using the parsed column engine map.
 * Sums utilization per engine type and returns the maximum across engine types (0-100%),
 * matching Windows Task Manager's GPU column.
 * @param {string} dataLine
 * @param {string[]} colEngines
 * @returns {number}
 */
function parseTypeperfRow(dataLine, colEngines) {
  if (typeof dataLine !== "string" || !Array.isArray(colEngines) || colEngines.length < 2) {
    return 0;
  }
  const matches = dataLine.match(/"([^"]*)"/g);
  if (!matches || matches.length < 2) return 0;

  const totalsByEngine = Object.create(null);
  const limit = Math.min(matches.length, colEngines.length);
  for (let i = 1; i < limit; i++) {
    const val = parseFloat(matches[i].slice(1, -1));
    if (!Number.isFinite(val) || val < 0) continue;
    const engine = colEngines[i] || `eng_${i}`;
    totalsByEngine[engine] = (totalsByEngine[engine] || 0) + val;
  }

  let maxEngineSum = 0;
  for (const engine in totalsByEngine) {
    if (totalsByEngine[engine] > maxEngineSum) {
      maxEngineSum = totalsByEngine[engine];
    }
  }
  return Math.max(0, Math.min(100, maxEngineSum));
}

/**
 * Format bytes/sec into a readable KB/s or MB/s string.
 * @param {number} bytesPerSec
 * @returns {string}
 */
function formatNetSpeed(bytesPerSec) {
  const kbs = Math.max(0, Number(bytesPerSec) || 0) / 1024;
  if (kbs >= 1024) {
    return `${(kbs / 1024).toFixed(1)} MB/s`;
  }
  return `${kbs.toFixed(1)} KB/s`;
}

/**
 * Parse a `typeperf.exe` PDH-CSV header line for two process counters:
 * [ID Process, Working Set - Private].
 * Uses the 1st distinct counter suffix as "pid" and the 2nd as "wsPrivate" so it is
 * immune to Windows OEM console encoding of localized/accented counter names.
 * @param {string} headerLine
 * @returns {Array<{ index: number, instance: string, kind: string }>}
 */
function parseRamTypeperfHeader(headerLine) {
  if (typeof headerLine !== "string") return [];
  const matches = headerLine.match(/"([^"]*)"/g);
  if (!matches) return [];

  let firstSuffix = null;
  let secondSuffix = null;

  return matches.map((token, index) => {
    const clean = token.slice(1, -1);
    if (index === 0) {
      return { index, instance: "", kind: "timestamp" };
    }
    const lastSlash = clean.lastIndexOf("\\");
    const left = lastSlash >= 0 ? clean.slice(0, lastSlash) : clean;
    const suffix = lastSlash >= 0 ? clean.slice(lastSlash + 1) : "";
    const instMatch = left.match(/\(([^)]+)\)$/);
    const instance = instMatch ? instMatch[1] : "";

    let kind = "unknown";
    if (suffix) {
      if (firstSuffix === null) {
        firstSuffix = suffix;
      }
      if (suffix === firstSuffix) {
        kind = "pid";
      } else {
        if (secondSuffix === null) {
          secondSuffix = suffix;
        }
        if (suffix === secondSuffix) {
          kind = "wsPrivate";
        }
      }
    }

    return { index, instance, kind };
  });
}

/**
 * Parse a `typeperf.exe` CSV data row using descriptors from `parseRamTypeperfHeader`.
 * Sums `Working Set - Private` bytes only for instances whose PID is in `allowedPids`.
 * @param {string} dataLine
 * @param {Array<{ index: number, instance: string, kind: string }>} colDescriptors
 * @param {Set<number>|null|undefined} allowedPids
 * @returns {number|null} Total RAM in MB, or null if no matching PIDs found
 */
function parseRamTypeperfRow(dataLine, colDescriptors, allowedPids) {
  if (typeof dataLine !== "string" || !Array.isArray(colDescriptors) || colDescriptors.length < 2) {
    return null;
  }
  const matches = dataLine.match(/"([^"]*)"/g);
  if (!matches || matches.length < 2) return null;

  const pidsByInstance = Object.create(null);
  const wsByInstance = Object.create(null);
  const limit = Math.min(matches.length, colDescriptors.length);

  for (let i = 1; i < limit; i++) {
    const desc = colDescriptors[i];
    if (!desc || !desc.instance) continue;
    const val = parseFloat(matches[i].slice(1, -1));
    if (!Number.isFinite(val) || val < 0) continue;

    if (desc.kind === "pid") {
      pidsByInstance[desc.instance] = Math.round(val);
    } else if (desc.kind === "wsPrivate") {
      wsByInstance[desc.instance] = val;
    }
  }

  const hasFilter = allowedPids instanceof Set && allowedPids.size > 0;
  let totalBytes = 0;
  let matchedCount = 0;

  for (const instance of Object.keys(pidsByInstance)) {
    const pid = pidsByInstance[instance];
    if (hasFilter && !allowedPids.has(pid)) continue;
    const bytes = wsByInstance[instance];
    if (Number.isFinite(bytes) && bytes >= 0) {
      totalBytes += bytes;
      matchedCount++;
    }
  }

  if (matchedCount === 0) return null;
  return Math.round(totalBytes / (1024 * 1024));
}

/**
 * Parse `Pss:` in kB from Linux `/proc/<pid>/smaps_rollup`.
 * @param {string} content
 * @returns {number|null}
 */
function parseLinuxSmapsRollupPssKB(content) {
  if (typeof content !== "string" || !content) return null;
  const match = content.match(/^Pss:\s+(\d+)\s*kB/mi);
  if (!match) return null;
  const kb = parseInt(match[1], 10);
  return Number.isFinite(kb) && kb >= 0 ? kb : null;
}

/**
 * Parse DRM engine utilization counters from Linux `/proc/<pid>/fdinfo/<fd>`
 * (AMD `amdgpu` and Intel `i915`/`xe`). Normalizes values to nanoseconds.
 * @param {string} content
 * @returns {{ clientId: string|null, engines: Record<string, number> }|null}
 */
function parseLinuxDrmFdinfo(content) {
  if (typeof content !== "string" || !content) return null;
  const clientMatch = content.match(/^\s*drm-client-id:\s*(\S+)/mi);
  const clientId = clientMatch ? clientMatch[1] : null;

  const engines = {};
  let count = 0;
  const re = /^\s*drm-engine-([a-z0-9_-]+):\s*(\d+)\s*(ns|us|ms)?/gmi;
  let m;
  while ((m = re.exec(content)) !== null) {
    const name = m[1].toLowerCase();
    const raw = Number(m[2]);
    if (!Number.isFinite(raw) || raw < 0) continue;
    const unit = (m[3] || "ns").toLowerCase();
    const mult = unit === "ms" ? 1e6 : unit === "us" ? 1e3 : 1;
    engines[name] = (engines[name] || 0) + raw * mult;
    count++;
  }

  if (count === 0) return null;
  return { clientId, engines };
}

/**
 * Compute GPU utilization percentage (0-100) between two DRM fdinfo snapshots.
 * @param {Record<string, number>|null} prevEngines
 * @param {Record<string, number>|null} currEngines
 * @param {number} elapsedNs
 * @returns {number}
 */
function computeLinuxDrmGpuPercent(prevEngines, currEngines, elapsedNs) {
  if (!prevEngines || !currEngines || !Number.isFinite(elapsedNs) || elapsedNs <= 0) {
    return 0;
  }
  let maxPct = 0;
  for (const key of Object.keys(currEngines)) {
    if (typeof prevEngines[key] !== "number") continue;
    const deltaNs = Math.max(0, currEngines[key] - prevEngines[key]);
    const pct = (deltaNs / elapsedNs) * 100;
    if (pct > maxPct) maxPct = pct;
  }
  return Math.max(0, Math.min(100, maxPct));
}

/**
 * Parse one data line from `nvidia-smi pmon -d 2 -s u`.
 * @param {string} line
 * @param {Set<number>|null|undefined} allowedPids
 * @returns {{ pid: number, util: number }|null}
 */
function parseNvidiaSmiPmonLine(line, allowedPids) {
  if (typeof line !== "string") return null;
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const parts = trimmed.split(/\s+/);
  if (parts.length < 7) return null;

  const pid = parseInt(parts[1], 10);
  if (!Number.isFinite(pid) || pid <= 0) return null;
  if (allowedPids instanceof Set && allowedPids.size > 0 && !allowedPids.has(pid)) {
    return null;
  }

  const parseUtil = (val) => {
    const n = parseFloat(val);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const sm = parseUtil(parts[3]);
  const enc = parseUtil(parts[5]);
  const dec = parseUtil(parts[6]);
  const util = Math.max(0, Math.min(100, Math.max(sm, enc, dec)));
  return { pid, util };
}

// Runtime state
let initialized = false;
let webRequestHooked = false;
let pendingNetBytes = 0;
let lastNetSampleAt = Date.now();
let lastSnapshotAt = 0;
let cachedSnapshot = null;
let lastRequestedAt = 0;

// Windows GPU typeperf monitor state
let gpuProc = null;
let gpuWatchedPid = null;
let gpuColEngines = [];
let gpuStdoutBuffer = "";
let lastGpuPercent = 0;
let gpuRetryAfter = 0;
let gpuIdleTimer = null;

// Windows Private Working Set (Task Manager RAM) typeperf monitor state
const DEFAULT_WIN_COUNTERS = {
  procObj: "Process",
  idCounter: "ID Process",
  wsPrivateCounter: "Working Set - Private",
};
let resolvedWinCounters = null;
let resolvedWinCountersPromise = null;
let ramProc = null;
let ramWatchedPidsKey = "";
let ramColDescriptors = [];
let ramStdoutBuffer = "";
let currentAppPids = new Set();
let lastPrivateWorkingSetMB = null;
let ramRetryAfter = 0;
let ramIdleTimer = null;
let ramSampleWaiters = [];

// Linux GPU (DRM fdinfo + NVIDIA pmon) monitor state
let linuxDrmPrevEngines = null;
let linuxDrmPrevTimeNs = 0n;
let nvidiaProc = null;
let nvidiaStdoutBuffer = "";
let nvidiaRetryAfter = 0;
let nvidiaIdleTimer = null;
let nvidiaSmiUnavailable = false;
let nvidiaSeenDataInBatch = false;
let nvidiaBatchMax = 0;

function recordNetworkBytes(bytes) {
  const num = Number(bytes);
  if (Number.isFinite(num) && num > 0) {
    pendingNetBytes += num;
  }
}

function attachWebRequestListener() {
  if (webRequestHooked || !electronSession?.defaultSession?.webRequest) return;
  webRequestHooked = true;
  try {
    electronSession.defaultSession.webRequest.onCompleted((details) => {
      if (!details || details.fromCache) return;
      try {
        const proto = new URL(details.url).protocol.toLowerCase();
        if (IGNORED_NET_PROTOCOLS.has(proto)) return;
      } catch {
        return;
      }
      const headers = details.responseHeaders;
      if (!headers || typeof headers !== "object") return;
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === "content-length") {
          const raw = headers[key];
          const val = Array.isArray(raw) ? raw[0] : raw;
          const len = parseInt(String(val || ""), 10);
          if (Number.isFinite(len) && len > 0) {
            recordNetworkBytes(len);
          }
          break;
        }
      }
    });
  } catch (err) {
    webRequestHooked = false;
    console.warn("[Telemetry] Failed attaching webRequest listener:", err.message);
  }
}

function stopGpuMonitor() {
  if (gpuIdleTimer) {
    clearInterval(gpuIdleTimer);
    gpuIdleTimer = null;
  }
  if (gpuProc) {
    const procToKill = gpuProc;
    gpuProc = null;
    gpuWatchedPid = null;
    gpuColEngines = [];
    gpuStdoutBuffer = "";
    try {
      procToKill.removeAllListeners();
      procToKill.kill();
    } catch {}
  }
  lastGpuPercent = 0;
}

function flushRamWaiters() {
  if (ramSampleWaiters.length === 0) return;
  const waiters = ramSampleWaiters;
  ramSampleWaiters = [];
  for (const resolve of waiters) {
    try {
      resolve();
    } catch {}
  }
}

function resolveWinProcessCounters() {
  if (resolvedWinCounters) return Promise.resolve(resolvedWinCounters);
  if (resolvedWinCountersPromise) return resolvedWinCountersPromise;
  if (process.platform !== "win32") {
    resolvedWinCounters = DEFAULT_WIN_COUNTERS;
    return Promise.resolve(resolvedWinCounters);
  }

  const psScript = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    '$enCounters = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Perflib\\009").Counter',
    '$loc = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Perflib\\CurrentLanguage").Counter',
    "$locMap = @{}; for ($i = 0; $i -lt $loc.Length - 1; $i += 2) { $locMap[$loc[$i]] = $loc[$i + 1] }",
    "function Find-Loc($target) { for ($i = 0; $i -lt $enCounters.Length - 1; $i += 2) { if ($enCounters[$i + 1] -eq $target) { $v = $locMap[$enCounters[$i]]; if ($v) { return $v } } }; return $target }",
    '@{ procObj = Find-Loc "Process"; idCounter = Find-Loc "ID Process"; wsPrivateCounter = Find-Loc "Working Set - Private" } | ConvertTo-Json -Compress',
  ].join("; ");

  resolvedWinCountersPromise = new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-Command", psScript],
      { windowsHide: true, timeout: 5000, encoding: "utf8" },
      (err, stdout) => {
        if (!err && stdout) {
          try {
            const parsed = JSON.parse(stdout.trim());
            if (parsed && parsed.procObj && parsed.idCounter && parsed.wsPrivateCounter) {
              resolvedWinCounters = {
                procObj: String(parsed.procObj),
                idCounter: String(parsed.idCounter),
                wsPrivateCounter: String(parsed.wsPrivateCounter),
              };
              resolve(resolvedWinCounters);
              return;
            }
          } catch {}
        }
        resolvedWinCounters = DEFAULT_WIN_COUNTERS;
        resolve(resolvedWinCounters);
      }
    );
  });

  return resolvedWinCountersPromise;
}

function stopRamMonitor(resetValue = true) {
  if (ramIdleTimer) {
    clearInterval(ramIdleTimer);
    ramIdleTimer = null;
  }
  if (ramProc) {
    const procToKill = ramProc;
    ramProc = null;
    ramWatchedPidsKey = "";
    ramColDescriptors = [];
    ramStdoutBuffer = "";
    try {
      procToKill.removeAllListeners();
      procToKill.kill();
    } catch {}
  }
  if (resetValue) {
    lastPrivateWorkingSetMB = null;
  }
}

function ensureRamMonitor(metrics) {
  if (process.platform !== "win32") return;
  const pids = Array.isArray(metrics) ? metrics.map((m) => m?.pid).filter(Boolean) : [];
  currentAppPids = new Set(pids);
  if (currentAppPids.size === 0) {
    if (ramProc) stopRamMonitor(true);
    return;
  }

  if (!resolvedWinCounters) {
    resolveWinProcessCounters().then(() => {
      if (Date.now() - lastRequestedAt <= GPU_IDLE_TIMEOUT_MS) {
        ensureRamMonitor(metrics);
      }
    });
    return;
  }

  const pidsKey = [...currentAppPids].sort((a, b) => a - b).join(",");
  if (ramProc && ramWatchedPidsKey === pidsKey) {
    return;
  }

  if (ramProc && ramWatchedPidsKey !== pidsKey) {
    stopRamMonitor(false);
  }

  if (Date.now() < ramRetryAfter) {
    return;
  }

  try {
    const exeName = path.parse(process.execPath).name;
    const { procObj, idCounter, wsPrivateCounter } = resolvedWinCounters;
    const idPath = `\\${procObj}(${exeName}*)\\${idCounter}`;
    const wsPath = `\\${procObj}(${exeName}*)\\${wsPrivateCounter}`;

    ramWatchedPidsKey = pidsKey;
    ramColDescriptors = [];
    ramStdoutBuffer = "";

    const child = spawn("typeperf.exe", [idPath, wsPath, "-si", "2"], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    ramProc = child;

    child.stdout.on("data", (chunk) => {
      ramStdoutBuffer += chunk.toString("utf8");
      let idx;
      while ((idx = ramStdoutBuffer.indexOf("\n")) !== -1) {
        const line = ramStdoutBuffer.slice(0, idx).trim();
        ramStdoutBuffer = ramStdoutBuffer.slice(idx + 1);
        if (!line || !line.startsWith('"')) continue;
        if (line.startsWith('"(PDH-CSV')) {
          ramColDescriptors = parseRamTypeperfHeader(line);
        } else if (ramColDescriptors.length > 1) {
          const mb = parseRamTypeperfRow(line, ramColDescriptors, currentAppPids);
          if (mb !== null && mb > 0) {
            lastPrivateWorkingSetMB = mb;
            lastSnapshotAt = 0;
            flushRamWaiters();
          }
        }
      }
    });

    const handleStop = () => {
      if (ramProc === child) {
        ramProc = null;
        ramWatchedPidsKey = "";
        ramColDescriptors = [];
        ramStdoutBuffer = "";
        ramRetryAfter = Date.now() + GPU_RETRY_COOLDOWN_MS;
        if (ramIdleTimer) {
          clearInterval(ramIdleTimer);
          ramIdleTimer = null;
        }
        flushRamWaiters();
      }
    };

    child.on("error", handleStop);
    child.on("exit", handleStop);

    if (!ramIdleTimer) {
      ramIdleTimer = setInterval(() => {
        if (Date.now() - lastRequestedAt > GPU_IDLE_TIMEOUT_MS) {
          stopRamMonitor(true);
        }
      }, GPU_IDLE_CHECK_MS);
      ramIdleTimer.unref?.();
    }
  } catch {
    ramProc = null;
    ramWatchedPidsKey = "";
    ramRetryAfter = Date.now() + GPU_RETRY_COOLDOWN_MS;
    flushRamWaiters();
  }
}

function ensureGpuMonitor(metrics) {
  if (process.platform !== "win32") return;
  const gpuEntry = Array.isArray(metrics) ? metrics.find((m) => m?.type === "GPU") : null;
  const gpuPid = gpuEntry?.pid;
  if (!gpuPid) {
    if (gpuProc) stopGpuMonitor();
    return;
  }

  if (gpuProc && gpuWatchedPid === gpuPid) {
    return;
  }

  if (gpuProc && gpuWatchedPid !== gpuPid) {
    stopGpuMonitor();
  }

  if (Date.now() < gpuRetryAfter) {
    return;
  }

  try {
    gpuWatchedPid = gpuPid;
    gpuColEngines = [];
    gpuStdoutBuffer = "";
    const counter = `\\GPU Engine(pid_${gpuPid}_*)\\Utilization Percentage`;
    const child = spawn("typeperf.exe", [counter, "-si", "2"], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    gpuProc = child;

    child.stdout.on("data", (chunk) => {
      gpuStdoutBuffer += chunk.toString("utf8");
      let idx;
      while ((idx = gpuStdoutBuffer.indexOf("\n")) !== -1) {
        const line = gpuStdoutBuffer.slice(0, idx).trim();
        gpuStdoutBuffer = gpuStdoutBuffer.slice(idx + 1);
        if (!line || !line.startsWith('"')) continue;
        if (line.startsWith('"(PDH-CSV')) {
          gpuColEngines = parseTypeperfHeader(line);
        } else if (gpuColEngines.length > 1) {
          lastGpuPercent = parseTypeperfRow(line, gpuColEngines);
        }
      }
    });

    const handleStop = () => {
      if (gpuProc === child) {
        gpuProc = null;
        gpuWatchedPid = null;
        gpuColEngines = [];
        gpuStdoutBuffer = "";
        lastGpuPercent = 0;
        gpuRetryAfter = Date.now() + GPU_RETRY_COOLDOWN_MS;
        if (gpuIdleTimer) {
          clearInterval(gpuIdleTimer);
          gpuIdleTimer = null;
        }
      }
    };

    child.on("error", handleStop);
    child.on("exit", handleStop);

    if (!gpuIdleTimer) {
      gpuIdleTimer = setInterval(() => {
        if (Date.now() - lastRequestedAt > GPU_IDLE_TIMEOUT_MS) {
          stopGpuMonitor();
        }
      }, GPU_IDLE_CHECK_MS);
      gpuIdleTimer.unref?.();
    }
  } catch {
    gpuProc = null;
    gpuWatchedPid = null;
    lastGpuPercent = 0;
    gpuRetryAfter = Date.now() + GPU_RETRY_COOLDOWN_MS;
  }
}

function readLinuxPssRamMB(metrics) {
  if (process.platform !== "linux" || !Array.isArray(metrics) || metrics.length === 0) {
    return null;
  }
  let totalKB = 0;
  let readCount = 0;
  for (const m of metrics) {
    const pid = m?.pid;
    let pssKB = null;
    if (pid) {
      try {
        const content = fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
        pssKB = parseLinuxSmapsRollupPssKB(content);
      } catch {}
    }
    if (pssKB !== null) {
      totalKB += pssKB;
      readCount++;
    } else {
      totalKB += Number(m?.memory?.workingSetSize) || 0;
    }
  }
  if (readCount === 0) return null;
  return Math.round(totalKB / 1024);
}

function stopNvidiaGpuMonitor() {
  if (nvidiaIdleTimer) {
    clearInterval(nvidiaIdleTimer);
    nvidiaIdleTimer = null;
  }
  if (nvidiaProc) {
    const procToKill = nvidiaProc;
    nvidiaProc = null;
    nvidiaStdoutBuffer = "";
    nvidiaSeenDataInBatch = false;
    nvidiaBatchMax = 0;
    try {
      procToKill.removeAllListeners();
      procToKill.kill();
    } catch {}
  }
}

function ensureNvidiaGpuMonitor() {
  if (process.platform !== "linux" || nvidiaSmiUnavailable) return;
  if (nvidiaProc || Date.now() < nvidiaRetryAfter) return;

  try {
    nvidiaStdoutBuffer = "";
    nvidiaSeenDataInBatch = false;
    nvidiaBatchMax = 0;

    const child = spawn("nvidia-smi", ["pmon", "-d", "2", "-s", "u"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    nvidiaProc = child;

    child.stdout.on("data", (chunk) => {
      nvidiaStdoutBuffer += chunk.toString("utf8");
      let idx;
      while ((idx = nvidiaStdoutBuffer.indexOf("\n")) !== -1) {
        const line = nvidiaStdoutBuffer.slice(0, idx).trim();
        nvidiaStdoutBuffer = nvidiaStdoutBuffer.slice(idx + 1);
        if (!line) continue;
        if (line.startsWith("#")) {
          if (nvidiaSeenDataInBatch) {
            lastGpuPercent = nvidiaBatchMax;
            nvidiaBatchMax = 0;
            nvidiaSeenDataInBatch = false;
          }
          continue;
        }
        nvidiaSeenDataInBatch = true;
        const parsed = parseNvidiaSmiPmonLine(line, currentAppPids);
        if (parsed) {
          nvidiaBatchMax = Math.max(nvidiaBatchMax, parsed.util);
          lastGpuPercent = nvidiaBatchMax;
        }
      }
    });

    child.on("error", (err) => {
      if (err && err.code === "ENOENT") {
        nvidiaSmiUnavailable = true;
      }
      if (nvidiaProc === child) {
        nvidiaProc = null;
        nvidiaStdoutBuffer = "";
        lastGpuPercent = 0;
        nvidiaRetryAfter = Date.now() + GPU_RETRY_COOLDOWN_MS;
        if (nvidiaIdleTimer) {
          clearInterval(nvidiaIdleTimer);
          nvidiaIdleTimer = null;
        }
      }
    });

    child.on("exit", () => {
      if (nvidiaProc === child) {
        nvidiaProc = null;
        nvidiaStdoutBuffer = "";
        lastGpuPercent = 0;
        nvidiaRetryAfter = Date.now() + GPU_RETRY_COOLDOWN_MS;
        if (nvidiaIdleTimer) {
          clearInterval(nvidiaIdleTimer);
          nvidiaIdleTimer = null;
        }
      }
    });

    if (!nvidiaIdleTimer) {
      nvidiaIdleTimer = setInterval(() => {
        if (Date.now() - lastRequestedAt > GPU_IDLE_TIMEOUT_MS) {
          stopNvidiaGpuMonitor();
          lastGpuPercent = 0;
        }
      }, GPU_IDLE_CHECK_MS);
      nvidiaIdleTimer.unref?.();
    }
  } catch {
    nvidiaProc = null;
    nvidiaRetryAfter = Date.now() + GPU_RETRY_COOLDOWN_MS;
  }
}

function sampleLinuxGpuPercent(metrics) {
  if (process.platform !== "linux") return 0;

  const gpuEntry = Array.isArray(metrics) ? metrics.find((m) => m?.type === "GPU") : null;
  const targetPid = gpuEntry?.pid || process.pid;

  let drmFound = false;
  const aggregatedEngines = Object.create(null);
  const seenClientIds = new Set();

  try {
    const fdDir = `/proc/${targetPid}/fdinfo`;
    const entries = fs.readdirSync(fdDir);
    for (const entry of entries) {
      try {
        const content = fs.readFileSync(path.join(fdDir, entry), "utf8");
        const parsed = parseLinuxDrmFdinfo(content);
        if (!parsed) continue;
        if (parsed.clientId) {
          if (seenClientIds.has(parsed.clientId)) continue;
          seenClientIds.add(parsed.clientId);
        }
        drmFound = true;
        for (const [eng, ns] of Object.entries(parsed.engines)) {
          aggregatedEngines[eng] = (aggregatedEngines[eng] || 0) + ns;
        }
      } catch {}
    }
  } catch {}

  if (drmFound) {
    if (nvidiaProc) stopNvidiaGpuMonitor();
    const nowNs = process.hrtime.bigint();
    if (linuxDrmPrevEngines && linuxDrmPrevTimeNs > 0n) {
      const elapsedNs = Number(nowNs - linuxDrmPrevTimeNs);
      lastGpuPercent = computeLinuxDrmGpuPercent(linuxDrmPrevEngines, aggregatedEngines, elapsedNs);
    }
    linuxDrmPrevEngines = aggregatedEngines;
    linuxDrmPrevTimeNs = nowNs;
    return lastGpuPercent;
  }

  linuxDrmPrevEngines = null;
  linuxDrmPrevTimeNs = 0n;
  ensureNvidiaGpuMonitor();
  return lastGpuPercent;
}

function init() {
  if (initialized) return;
  initialized = true;

  if (process.platform === "win32") {
    resolveWinProcessCounters().catch(() => {});
  }

  if (electronApp) {
    try {
      if (electronApp.isReady()) {
        electronApp.getAppMetrics();
        attachWebRequestListener();
      } else {
        electronApp.whenReady().then(() => {
          try {
            electronApp.getAppMetrics();
          } catch {}
          attachWebRequestListener();
        });
      }
    } catch {}
  }
}

function getSnapshot() {
  const now = Date.now();
  lastRequestedAt = now;

  if (cachedSnapshot && now - lastSnapshotAt < SNAPSHOT_TTL_MS) {
    return cachedSnapshot;
  }

  let metrics = [];
  let ramNum = 0;
  try {
    if (electronApp?.getAppMetrics) {
      metrics = electronApp.getAppMetrics() || [];
    }
  } catch {
    metrics = [];
  }

  currentAppPids = new Set((metrics || []).map((m) => m?.pid).filter(Boolean));
  ensureRamMonitor(metrics);

  if (process.platform === "win32" && lastPrivateWorkingSetMB !== null && lastPrivateWorkingSetMB > 0) {
    ramNum = lastPrivateWorkingSetMB;
  } else if (process.platform === "linux") {
    const pssMB = readLinuxPssRamMB(metrics);
    if (pssMB !== null) {
      ramNum = pssMB;
    } else if (metrics.length > 0) {
      ramNum = computeTotalRamMB(metrics, process.platform);
    } else {
      ramNum = Math.round(process.memoryUsage().rss / 1024 / 1024);
    }
  } else if (metrics.length > 0) {
    ramNum = computeTotalRamMB(metrics, process.platform);
  } else {
    ramNum = Math.round(process.memoryUsage().rss / 1024 / 1024);
  }

  const cpuCores = os.cpus()?.length || 1;
  const cpuNum = computeTotalCpuPercent(metrics, cpuCores);

  let gpuNum = 0;
  if (process.platform === "win32") {
    ensureGpuMonitor(metrics);
    gpuNum = lastGpuPercent;
  } else if (process.platform === "linux") {
    gpuNum = sampleLinuxGpuPercent(metrics);
  }

  const dlBytes = Number(global.activeDownloadBytesThisSecond) || 0;
  global.activeDownloadBytesThisSecond = 0;
  const totalBytes = pendingNetBytes + dlBytes;
  pendingNetBytes = 0;

  const elapsedSec = Math.max(0.5, (now - lastNetSampleAt) / 1000);
  lastNetSampleAt = now;

  const netBytesPerSec = totalBytes / elapsedSec;
  const netKbs = netBytesPerSec / 1024;

  cachedSnapshot = {
    cpuNum,
    cpuText: cpuNum.toFixed(1),
    ramNum,
    ramText: `${ramNum} MB`,
    gpuNum,
    gpuText: gpuNum.toFixed(1),
    netBytesPerSec,
    netKbs,
    netText: formatNetSpeed(netBytesPerSec),
    processCount: metrics.length || 1,
  };
  lastSnapshotAt = now;
  return cachedSnapshot;
}

async function getSnapshotAsync(timeoutMs = 2500) {
  const snap = getSnapshot();
  if (process.platform !== "win32" || lastPrivateWorkingSetMB !== null) {
    return snap;
  }

  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    timer.unref?.();
    ramSampleWaiters.push(done);
  });

  lastSnapshotAt = 0;
  return getSnapshot();
}

function shutdown() {
  stopGpuMonitor();
  stopRamMonitor(true);
  stopNvidiaGpuMonitor();
  flushRamWaiters();
}

module.exports = {
  init,
  getSnapshot,
  getSnapshotAsync,
  recordNetworkBytes,
  shutdown,
  computeTotalRamMB,
  computeTotalCpuPercent,
  parseTypeperfHeader,
  parseTypeperfRow,
  parseRamTypeperfHeader,
  parseRamTypeperfRow,
  parseLinuxSmapsRollupPssKB,
  parseLinuxDrmFdinfo,
  computeLinuxDrmGpuPercent,
  parseNvidiaSmiPmonLine,
  formatNetSpeed,
};

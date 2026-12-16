const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

let electronModule = null;
try {
  electronModule = require("electron");
} catch (_) {
  electronModule = null;
}

const PROVIDER_PRESETS = {
  ollama: {
    id: "ollama",
    label: "Ollama (Local)",
    shortLabel: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    requiresApiKey: false,
    category: "local",
  },
  lmstudio: {
    id: "lmstudio",
    label: "LM Studio (Local)",
    shortLabel: "LM Studio",
    baseUrl: "http://127.0.0.1:1234/v1",
    requiresApiKey: false,
    category: "local",
  },
  llamacpp: {
    id: "llamacpp",
    label: "llama.cpp (Local)",
    shortLabel: "llama.cpp",
    baseUrl: "http://127.0.0.1:8080/v1",
    requiresApiKey: false,
    category: "local",
  },
  bigmoe: {
    id: "bigmoe",
    label: "BigMoeOnEdge (Local)",
    shortLabel: "BigMoe",
    baseUrl: "http://127.0.0.1:8765/v1",
    requiresApiKey: false,
    category: "local",
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    shortLabel: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    requiresApiKey: true,
    category: "cloud",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    shortLabel: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    requiresApiKey: true,
    category: "cloud",
  },
  claude: {
    id: "claude",
    label: "Anthropic Claude",
    shortLabel: "Claude",
    baseUrl: "https://api.anthropic.com/v1",
    requiresApiKey: true,
    category: "cloud",
  },
  meta: {
    id: "meta",
    label: "Meta (Llama API)",
    shortLabel: "Meta",
    baseUrl: "https://api.llama.com/compat/v1",
    requiresApiKey: true,
    category: "cloud",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    shortLabel: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    requiresApiKey: true,
    category: "cloud",
  },
  groq: {
    id: "groq",
    label: "Groq",
    shortLabel: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    requiresApiKey: true,
    category: "cloud",
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    shortLabel: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    requiresApiKey: true,
    category: "cloud",
  },
  xai: {
    id: "xai",
    label: "xAI (Grok)",
    shortLabel: "Grok",
    baseUrl: "https://api.x.ai/v1",
    requiresApiKey: true,
    category: "cloud",
  },
  mistral: {
    id: "mistral",
    label: "Mistral AI",
    shortLabel: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    requiresApiKey: true,
    category: "cloud",
  },
  custom: {
    id: "custom",
    label: "Custom / API",
    shortLabel: "Custom",
    baseUrl: "",
    requiresApiKey: true,
    category: "custom",
  },
};

const VALID_APPROVAL_MODES = new Set(["request", "auto", "turbo"]);

const INTERNAL_PROTOCOL_PREFIXES = [
  "[REACTION_ACTION]:",
  "[EDIT_MESSAGE]:",
  "[PIN_ACTION]:",
  "[FORWARD_MESSAGE]:",
  "[PLUGIN_EMBED]:",
  "[PLUGIN_ACTION]:",
  "[WHITEBOARD_ACTION]:",
  "[CINEMA_ACTION]:",
  "[FILE_ATTACHMENT]:",
];

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".markdown", ".json", ".js", ".jsx", ".ts", ".tsx", ".css", ".scss",
  ".html", ".htm", ".py", ".cjs", ".mjs", ".yml", ".yaml", ".csv", ".log", ".xml",
  ".sql", ".sh", ".bat", ".ps1", ".ini", ".toml", ".env",
]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const MAX_TEXT_BYTES = 24 * 1024;

function isLocalEndpoint(baseUrl) {
  const raw = String(baseUrl || "").trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    const host = String(parsed.hostname || "").toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  } catch (_) {
    return false;
  }
}

function containsReservedProtocolPrefix(text) {
  const raw = String(text || "");
  if (!raw.trim()) return false;
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim().toUpperCase();
    if (!trimmed) continue;
    if (INTERNAL_PROTOCOL_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
      return true;
    }
  }
  return false;
}

function canSendAttachmentToEndpoint({ baseUrl, authorId, currentUserId } = {}) {
  if (isLocalEndpoint(baseUrl)) {
    return { allowed: true };
  }
  if (authorId && currentUserId && String(authorId) === String(currentUserId)) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: "external_peer_attachment_blocked",
  };
}

const DEFAULT_CONFIG = {
  enabled: false,
  provider: "ollama",
  baseUrl: "http://127.0.0.1:11434/v1",
  apiKey: "",
  model: "",
  providerProfiles: {},
  systemPrompt: "",
  temperature: 0.7,
  contextMessageLimit: 25,
  approvalMode: "auto",
  autoApproveTools: {
    read_channel_history: true,
    send_chat_message: false,
    react_to_message: false,
  },
};

const activeRequests = new Map();

/**
 * Normalizes and validates an LLM provider base URL.
 * Allows empty string (when custom preset is unconfigured), otherwise requires http: or https:.
 */
function normalizeBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_) {
    throw new Error("Invalid provider URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Provider URL must use http:// or https://");
  }

  return trimmed.replace(/\/+$/, "");
}

/**
 * Extracts a deduplicated sorted list of model IDs from OpenAI (/v1/models)
 * or Ollama (/api/tags) responses.
 */
function extractModelIds(payload) {
  if (!payload || typeof payload !== "object") return [];
  const ids = new Set();

  if (Array.isArray(payload.data)) {
    for (const item of payload.data) {
      const id = typeof item?.id === "string" ? item.id.trim() : "";
      if (id) ids.add(id);
    }
  }

  if (Array.isArray(payload.models)) {
    for (const item of payload.models) {
      const name = typeof item?.name === "string"
        ? item.name.trim()
        : typeof item?.model === "string"
          ? item.model.trim()
          : "";
      if (name) ids.add(name);
    }
  }

  return Array.from(ids).sort((a, b) => a.localeCompare(b));
}

/**
 * Parses an incoming SSE text chunk combined with any leftover line buffer.
 */
function parseSseChunk(buffer, chunkText) {
  const combined = `${buffer || ""}${chunkText || ""}`;
  const lines = combined.split(/\r?\n/);
  const remainder = lines.pop() ?? "";
  const events = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(":")) continue;
    if (!line.startsWith("data:")) continue;

    const dataPart = line.slice(5).trim();
    if (!dataPart) continue;
    if (dataPart === "[DONE]") {
      events.push({ done: true });
      continue;
    }

    try {
      const parsed = JSON.parse(dataPart);
      events.push(parsed);
    } catch (_) {
      // Ignore malformed SSE JSON fragments gracefully
    }
  }

  return { events, remainder };
}

function deepMergePlain(target, source) {
  const out = target && typeof target === "object" && !Array.isArray(target) ? { ...target } : {};
  if (!source || typeof source !== "object" || Array.isArray(source)) return out;
  for (const [key, val] of Object.entries(source)) {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      out[key] = deepMergePlain(out[key], val);
    } else if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Accumulates streamed OpenAI-format tool_call delta chunks by index.
 */
function accumulateToolCallDeltas(accMap, deltaToolCalls) {
  if (!accMap || !Array.isArray(deltaToolCalls)) return accMap;

  for (const delta of deltaToolCalls) {
    if (!delta || typeof delta !== "object") continue;
    const idx = Number.isInteger(delta.index) ? delta.index : 0;

    let entry = accMap.get(idx);
    if (!entry) {
      entry = {
        id: "",
        type: "function",
        function: {
          name: "",
          arguments: "",
        },
      };
      accMap.set(idx, entry);
    }

    if (typeof delta.id === "string" && delta.id) {
      entry.id = delta.id;
    }
    if (typeof delta.type === "string" && delta.type) {
      entry.type = delta.type;
    }
    if (delta.extra_content && typeof delta.extra_content === "object") {
      entry.extra_content = deepMergePlain(entry.extra_content, delta.extra_content);
    }
    if (typeof delta.thought_signature === "string" && delta.thought_signature) {
      entry.thought_signature = delta.thought_signature;
    }
    if (delta.function && typeof delta.function === "object") {
      if (typeof delta.function.name === "string") {
        entry.function.name += delta.function.name;
      }
      if (typeof delta.function.arguments === "string") {
        entry.function.arguments += delta.function.arguments;
      }
    }
  }

  return accMap;
}

function getConfigPath() {
  const app = electronModule?.app;
  if (!app) return null;
  return path.join(app.getPath("userData"), "ai-copilot-config.json");
}

function encryptApiKey(plainKey) {
  const value = String(plainKey || "");
  if (!value) return "";
  const safeStorage = electronModule?.safeStorage;
  try {
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === "function" && safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(value);
      return `enc:${encrypted.toString("base64")}`;
    }
  } catch (_) {
    // Fallback to plain storage if safeStorage is unavailable
  }
  return value;
}

function decryptApiKey(storedKey) {
  const value = String(storedKey || "");
  if (!value) return "";
  if (!value.startsWith("enc:")) return value;

  const safeStorage = electronModule?.safeStorage;
  try {
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === "function" && safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(value.slice(4), "base64");
      return safeStorage.decryptString(buf);
    }
  } catch (_) {
    return "";
  }
  return "";
}

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeProviderProfiles(rawProfiles) {
  if (!rawProfiles || typeof rawProfiles !== "object" || Array.isArray(rawProfiles)) {
    return {};
  }

  const out = {};
  for (const [id, rawEntry] of Object.entries(rawProfiles)) {
    const preset = PROVIDER_PRESETS[id];
    if (!preset || !rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
      continue;
    }

    let entryBaseUrl = preset.baseUrl;
    if (rawEntry.baseUrl !== undefined) {
      try {
        entryBaseUrl = normalizeBaseUrl(rawEntry.baseUrl);
      } catch (_) {
        entryBaseUrl = preset.baseUrl;
      }
    }

    const entryModel = typeof rawEntry.model === "string" ? rawEntry.model.trim() : "";
    const entryApiKey = typeof rawEntry.apiKey === "string" ? rawEntry.apiKey : "";
    const modelSet = new Set();
    if (Array.isArray(rawEntry.models)) {
      for (const m of rawEntry.models) {
        const trimmed = String(m || "").trim();
        if (trimmed) {
          modelSet.add(trimmed);
          if (modelSet.size >= 100) break;
        }
      }
    }
    if (entryModel && modelSet.size < 100) {
      modelSet.add(entryModel);
    }

    const updatedAt = Number(rawEntry.updatedAt);
    out[id] = {
      baseUrl: entryBaseUrl,
      apiKey: entryApiKey,
      model: entryModel,
      models: Array.from(modelSet),
      updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : Date.now(),
    };
  }
  return out;
}

function mergeWithDefaults(raw = {}) {
  const provider = PROVIDER_PRESETS[raw.provider] ? raw.provider : DEFAULT_CONFIG.provider;
  let baseUrl = DEFAULT_CONFIG.baseUrl;
  try {
    baseUrl = raw.baseUrl !== undefined
      ? normalizeBaseUrl(raw.baseUrl)
      : PROVIDER_PRESETS[provider].baseUrl;
  } catch (_) {
    baseUrl = PROVIDER_PRESETS[provider].baseUrl;
  }

  const apiKey = typeof raw.apiKey === "string" ? raw.apiKey : "";
  const model = typeof raw.model === "string" ? raw.model.trim() : "";

  let providerProfiles = sanitizeProviderProfiles(raw.providerProfiles);
  if (Object.keys(providerProfiles).length === 0 && (model || apiKey)) {
    providerProfiles[provider] = {
      baseUrl,
      apiKey,
      model,
      models: model ? [model] : [],
      updatedAt: Date.now(),
    };
  }

  const approvalMode = VALID_APPROVAL_MODES.has(raw.approvalMode)
    ? raw.approvalMode
    : DEFAULT_CONFIG.approvalMode;

  return {
    enabled: Boolean(raw.enabled),
    provider,
    baseUrl,
    apiKey,
    model,
    providerProfiles,
    systemPrompt: typeof raw.systemPrompt === "string" ? raw.systemPrompt : "",
    temperature: clampNumber(raw.temperature, 0, 2, DEFAULT_CONFIG.temperature),
    contextMessageLimit: Math.round(
      clampNumber(raw.contextMessageLimit, 5, 100, DEFAULT_CONFIG.contextMessageLimit)
    ),
    approvalMode,
    autoApproveTools: {
      ...DEFAULT_CONFIG.autoApproveTools,
      ...(raw.autoApproveTools && typeof raw.autoApproveTools === "object"
        ? {
            read_channel_history: Boolean(raw.autoApproveTools.read_channel_history ?? DEFAULT_CONFIG.autoApproveTools.read_channel_history),
            send_chat_message: Boolean(raw.autoApproveTools.send_chat_message ?? DEFAULT_CONFIG.autoApproveTools.send_chat_message),
            react_to_message: Boolean(raw.autoApproveTools.react_to_message ?? DEFAULT_CONFIG.autoApproveTools.react_to_message),
          }
        : {}),
    },
  };
}

function getConfig() {
  const configPath = getConfigPath();
  if (!configPath || !fs.existsSync(configPath)) {
    return mergeWithDefaults({});
  }

  try {
    const rawText = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(rawText || "{}");
    let decryptedProfiles = {};
    if (parsed.providerProfiles && typeof parsed.providerProfiles === "object" && !Array.isArray(parsed.providerProfiles)) {
      for (const [id, entry] of Object.entries(parsed.providerProfiles)) {
        if (entry && typeof entry === "object") {
          decryptedProfiles[id] = {
            ...entry,
            apiKey: decryptApiKey(entry.apiKey),
          };
        }
      }
    }
    const decrypted = {
      ...parsed,
      apiKey: decryptApiKey(parsed.apiKey),
      providerProfiles: decryptedProfiles,
    };
    return mergeWithDefaults(decrypted);
  } catch (err) {
    console.warn("[AiCopilot] Failed to read config, using defaults:", err.message);
    return mergeWithDefaults({});
  }
}

function saveConfig(partial = {}) {
  const current = getConfig();
  const nextProvider = partial.provider && PROVIDER_PRESETS[partial.provider]
    ? partial.provider
    : current.provider;

  const rawBaseUrl = partial.baseUrl !== undefined ? partial.baseUrl : current.baseUrl;
  const normalizedBaseUrl = normalizeBaseUrl(rawBaseUrl);

  const hasExplicitProfiles =
    partial.providerProfiles &&
    typeof partial.providerProfiles === "object" &&
    !Array.isArray(partial.providerProfiles);

  let nextProfiles = hasExplicitProfiles
    ? sanitizeProviderProfiles(partial.providerProfiles)
    : { ...(current.providerProfiles || {}) };

  const nextApiKey = partial.apiKey !== undefined
    ? (typeof partial.apiKey === "string" ? partial.apiKey : "")
    : current.apiKey;
  const nextModel = partial.model !== undefined
    ? (typeof partial.model === "string" ? partial.model.trim() : "")
    : current.model;

  if (!hasExplicitProfiles) {
    const existingEntry = nextProfiles[nextProvider] || {};
    const modelSet = new Set(Array.isArray(existingEntry.models) ? existingEntry.models : []);
    if (nextModel) modelSet.add(nextModel);
    if (nextModel || nextApiKey || normalizedBaseUrl) {
      nextProfiles[nextProvider] = {
        baseUrl: normalizedBaseUrl,
        apiKey: nextApiKey,
        model: nextModel,
        models: Array.from(modelSet),
        updatedAt: Date.now(),
      };
    }
  }

  const merged = mergeWithDefaults({
    ...current,
    ...partial,
    provider: nextProvider,
    baseUrl: normalizedBaseUrl,
    providerProfiles: nextProfiles,
    autoApproveTools: {
      ...current.autoApproveTools,
      ...(partial.autoApproveTools || {}),
    },
  });

  const configPath = getConfigPath();
  if (configPath) {
    const dir = path.dirname(configPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const encryptedProfiles = {};
    for (const [id, entry] of Object.entries(merged.providerProfiles || {})) {
      encryptedProfiles[id] = {
        ...entry,
        apiKey: encryptApiKey(entry.apiKey),
      };
    }
    const payloadToWrite = {
      ...merged,
      apiKey: encryptApiKey(merged.apiKey),
      providerProfiles: encryptedProfiles,
    };
    const tmpPath = `${configPath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payloadToWrite, null, 2), "utf8");
    fs.renameSync(tmpPath, configPath);
  }

  return merged;
}

function buildAuthHeaders(apiKey) {
  const headers = {
    "Content-Type": "application/json",
  };
  const key = String(apiKey || "").trim();
  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errText = await response.text();
        if (errText) detail = `${detail}: ${errText.slice(0, 200)}`;
      } catch (_) {}
      throw new Error(detail);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function testConnection(opts = {}) {
  const current = getConfig();
  const provider = opts.provider || current.provider;
  const apiKey = opts.apiKey !== undefined ? opts.apiKey : current.apiKey;
  let baseUrl;
  try {
    baseUrl = normalizeBaseUrl(opts.baseUrl !== undefined ? opts.baseUrl : current.baseUrl);
  } catch (err) {
    return { ok: false, models: [], latencyMs: 0, error: err.message };
  }

  if (!baseUrl) {
    return { ok: false, models: [], latencyMs: 0, error: "Provider URL is required" };
  }

  const startedAt = Date.now();
  const headers = buildAuthHeaders(apiKey);

  try {
    const data = await fetchJsonWithTimeout(`${baseUrl}/models`, { method: "GET", headers }, 8000);
    const models = extractModelIds(data);
    if (models.length > 0 || provider !== "ollama") {
      return {
        ok: true,
        models,
        latencyMs: Date.now() - startedAt,
        error: null,
      };
    }
  } catch (primaryErr) {
    if (provider !== "ollama") {
      return {
        ok: false,
        models: [],
        latencyMs: Date.now() - startedAt,
        error: primaryErr.name === "AbortError" ? "Connection timed out (8s)" : primaryErr.message,
      };
    }
  }

  // Ollama fallback: GET {origin}/api/tags
  try {
    const origin = new URL(baseUrl).origin;
    const tagsData = await fetchJsonWithTimeout(`${origin}/api/tags`, { method: "GET", headers }, 8000);
    const models = extractModelIds(tagsData);
    return {
      ok: true,
      models,
      latencyMs: Date.now() - startedAt,
      error: null,
    };
  } catch (fallbackErr) {
    return {
      ok: false,
      models: [],
      latencyMs: Date.now() - startedAt,
      error: fallbackErr.name === "AbortError" ? "Connection timed out (8s)" : fallbackErr.message,
    };
  }
}

async function listModels(opts = {}) {
  const result = await testConnection(opts);
  return {
    ok: result.ok,
    models: result.models,
    error: result.error,
  };
}

async function streamChat({ requestId, messages, tools, configOverrides } = {}, onEvent) {
  const reqId = String(requestId || crypto.randomUUID());
  const emit = (payload) => {
    if (typeof onEvent === "function") {
      onEvent({ requestId: reqId, ...payload });
    }
  };

  const baseConfig = getConfig();
  const merged = mergeWithDefaults({
    ...baseConfig,
    ...(configOverrides || {}),
  });

  if (!merged.baseUrl) {
    emit({ type: "error", error: "Provider base URL is not configured", aborted: false });
    return { ok: false, error: "Provider base URL is not configured" };
  }
  if (!merged.model) {
    emit({ type: "error", error: "No model selected", aborted: false });
    return { ok: false, error: "No model selected" };
  }

  const controller = new AbortController();
  activeRequests.set(reqId, controller);

  const body = {
    model: merged.model,
    messages: Array.isArray(messages) ? messages : [],
    temperature: merged.temperature,
    stream: true,
  };
  if (Array.isArray(tools) && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto";
  }

  try {
    const response = await fetch(`${merged.baseUrl}/chat/completions`, {
      method: "POST",
      headers: buildAuthHeaders(merged.apiKey),
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const text = await response.text();
        if (text) detail = `${detail}: ${text.slice(0, 300)}`;
      } catch (_) {}
      throw new Error(detail);
    }

    if (!response.body) {
      throw new Error("Streaming response body is empty");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let sseBuffer = "";
    const toolCallAcc = new Map();
    let finishReason = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      const chunkText = decoder.decode(value, { stream: true });
      const { events, remainder } = parseSseChunk(sseBuffer, chunkText);
      sseBuffer = remainder;

      for (const evt of events) {
        if (evt.done) continue;
        const choice = evt.choices?.[0];
        if (!choice) continue;

        if (choice.finish_reason) {
          finishReason = choice.finish_reason;
        }

        const delta = choice.delta || {};
        if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
          emit({ type: "reasoning", text: delta.reasoning_content });
        } else if (typeof delta.reasoning === "string" && delta.reasoning) {
          emit({ type: "reasoning", text: delta.reasoning });
        }

        if (typeof delta.content === "string" && delta.content) {
          emit({ type: "token", text: delta.content });
        }

        if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
          accumulateToolCallDeltas(toolCallAcc, delta.tool_calls);
        }
      }
    }

    // Flush trailing decoder/SSE buffer if any
    const trailing = decoder.decode();
    if (trailing || sseBuffer) {
      const { events } = parseSseChunk(sseBuffer, `${trailing}\n`);
      for (const evt of events) {
        if (evt.done) continue;
        const choice = evt.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta || {};
        if (typeof delta.content === "string" && delta.content) {
          emit({ type: "token", text: delta.content });
        }
        if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
          accumulateToolCallDeltas(toolCallAcc, delta.tool_calls);
        }
      }
    }

    if (toolCallAcc.size > 0) {
      const sortedIndices = Array.from(toolCallAcc.keys()).sort((a, b) => a - b);
      const toolCalls = sortedIndices.map((idx) => {
        const entry = toolCallAcc.get(idx);
        return {
          id: entry.id || `call_${reqId}_${idx}`,
          name: entry.function.name,
          arguments: entry.function.arguments || "{}",
          ...(entry.extra_content ? { extra_content: entry.extra_content } : {}),
          ...(entry.thought_signature ? { thought_signature: entry.thought_signature } : {}),
        };
      });
      emit({ type: "tool_calls", toolCalls });
    }

    emit({ type: "done", finishReason: finishReason || "stop" });
    return { ok: true };
  } catch (err) {
    const aborted = err?.name === "AbortError";
    emit({
      type: "error",
      error: aborted ? "Request aborted" : err?.message || "Unknown streaming error",
      aborted,
    });
    return { ok: false, aborted, error: err?.message };
  } finally {
    activeRequests.delete(reqId);
  }
}

function abortRequest(requestId) {
  const reqId = String(requestId || "");
  const controller = activeRequests.get(reqId);
  if (!controller) return { ok: false };
  try {
    controller.abort();
  } catch (_) {}
  activeRequests.delete(reqId);
  return { ok: true };
}

function isPathInsideDir(targetPath, baseDir) {
  if (!targetPath || !baseDir) return false;
  const rel = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function getAllowedAttachmentDirs() {
  const app = electronModule?.app;
  if (!app) return [];
  const dirs = [];
  for (const key of ["userData", "downloads", "temp"]) {
    try {
      const p = app.getPath(key);
      if (p) dirs.push(path.resolve(p));
    } catch (_) {}
  }
  return dirs;
}

function getImageMimeType(ext, fallbackType) {
  const lower = String(ext || "").toLowerCase();
  if (lower === ".png") return "image/png";
  if (lower === ".webp") return "image/webp";
  if (lower === ".gif") return "image/gif";
  if (lower === ".jpg" || lower === ".jpeg") return "image/jpeg";
  if (typeof fallbackType === "string" && fallbackType.startsWith("image/")) return fallbackType;
  return "image/png";
}

function prepareAttachment({
  baseUrl,
  filePath,
  fileName,
  fileType,
  authorId,
  currentUserId,
  isUserUpload = false,
} = {}) {
  const effectiveBaseUrl = baseUrl !== undefined ? baseUrl : getConfig().baseUrl;
  const policy = canSendAttachmentToEndpoint({
    baseUrl: effectiveBaseUrl,
    authorId,
    currentUserId,
  });
  if (!policy.allowed) {
    return {
      ok: false,
      blocked: true,
      reason: policy.reason,
      error: "Privacy policy: attachments from other users cannot be sent to external APIs.",
    };
  }

  const rawPath = typeof filePath === "string" ? filePath.trim() : "";
  if (!rawPath) {
    return {
      ok: false,
      notDownloaded: true,
      error: "Attachment is not downloaded locally yet.",
    };
  }

  const resolvedPath = path.resolve(rawPath);
  if (!isUserUpload) {
    const allowedDirs = getAllowedAttachmentDirs();
    if (allowedDirs.length > 0 && !allowedDirs.some((dir) => isPathInsideDir(resolvedPath, dir))) {
      return {
        ok: false,
        blocked: true,
        error: "Attachment path is outside allowed Onicord directories.",
      };
    }
  }

  if (!fs.existsSync(resolvedPath)) {
    return {
      ok: false,
      notDownloaded: true,
      error: "Attachment file is not available locally yet.",
    };
  }

  let stat;
  try {
    stat = fs.statSync(resolvedPath);
  } catch (err) {
    return { ok: false, error: err.message };
  }
  if (!stat.isFile()) {
    return { ok: false, error: "Attachment path is not a file." };
  }

  const displayName = String(fileName || path.basename(resolvedPath));
  const ext = path.extname(displayName || resolvedPath).toLowerCase();
  const mime = String(fileType || "").toLowerCase();

  // 1. Images
  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith("image/")) {
    if (stat.size > MAX_IMAGE_BYTES) {
      return {
        ok: false,
        error: `Image exceeds the ${Math.round(MAX_IMAGE_BYTES / (1024 * 1024))} MB limit.`,
      };
    }
    try {
      const nativeImage = electronModule?.nativeImage;
      if (nativeImage && typeof nativeImage.createFromPath === "function" && ext !== ".gif") {
        const img = nativeImage.createFromPath(resolvedPath);
        if (img && !img.isEmpty()) {
          const { width, height } = img.getSize();
          if (width > 1536 || height > 1536) {
            const resized = width >= height
              ? img.resize({ width: 1536 })
              : img.resize({ height: 1536 });
            const outBuf = ext === ".png" ? resized.toPNG() : resized.toJPEG(88);
            const outMime = ext === ".png" ? "image/png" : "image/jpeg";
            return {
              ok: true,
              kind: "image",
              fileName: displayName,
              mimeType: outMime,
              dataUrl: `data:${outMime};base64,${outBuf.toString("base64")}`,
            };
          }
        }
      }
      const rawBuf = fs.readFileSync(resolvedPath);
      const outMime = getImageMimeType(ext, mime);
      return {
        ok: true,
        kind: "image",
        fileName: displayName,
        mimeType: outMime,
        dataUrl: `data:${outMime};base64,${rawBuf.toString("base64")}`,
      };
    } catch (err) {
      return { ok: false, error: `Failed reading image: ${err.message}` };
    }
  }

  // 2. PDFs (raw bytes returned for renderer-side pdfjs-dist extraction)
  if (ext === ".pdf" || mime === "application/pdf") {
    if (stat.size > MAX_PDF_BYTES) {
      return {
        ok: false,
        error: `PDF exceeds the ${Math.round(MAX_PDF_BYTES / (1024 * 1024))} MB limit.`,
      };
    }
    try {
      const buf = fs.readFileSync(resolvedPath);
      return {
        ok: true,
        kind: "pdf_bytes",
        fileName: displayName,
        base64: buf.toString("base64"),
      };
    } catch (err) {
      return { ok: false, error: `Failed reading PDF: ${err.message}` };
    }
  }

  // 3. Text & code files
  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith("text/") || mime === "application/json") {
    try {
      const fd = fs.openSync(resolvedPath, "r");
      try {
        const readLen = Math.min(stat.size, MAX_TEXT_BYTES);
        const buf = Buffer.alloc(readLen);
        fs.readSync(fd, buf, 0, readLen, 0);
        return {
          ok: true,
          kind: "text",
          fileName: displayName,
          text: buf.toString("utf8"),
          truncated: stat.size > MAX_TEXT_BYTES,
        };
      } finally {
        fs.closeSync(fd);
      }
    } catch (err) {
      return { ok: false, error: `Failed reading text file: ${err.message}` };
    }
  }

  return {
    ok: false,
    error: `Unsupported file type (${ext || mime || "unknown"}).`,
  };
}

module.exports = {
  PROVIDER_PRESETS,
  DEFAULT_CONFIG,
  INTERNAL_PROTOCOL_PREFIXES,
  isLocalEndpoint,
  containsReservedProtocolPrefix,
  canSendAttachmentToEndpoint,
  normalizeBaseUrl,
  extractModelIds,
  parseSseChunk,
  accumulateToolCallDeltas,
  getConfig,
  saveConfig,
  testConnection,
  listModels,
  streamChat,
  abortRequest,
  prepareAttachment,
};

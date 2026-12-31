import { create } from "zustand";
import i18n from "../i18n/config";
import {
  COPILOT_TOOLS,
  shouldAutoApproveTool,
  summarizeMessageForAi,
  extractAttachmentInfo,
} from "../lib/aiCopilotTools";
import {
  safeParseArgs,
  resolveChipPayload,
  executeCopilotTool,
  buildOpenAiMessages,
} from "../lib/aiCopilotToolExecutor";

export { COPILOT_TOOLS, shouldAutoApproveTool };

export interface AiProviderPreset {
  id: string;
  label: string;
  shortLabel: string;
  baseUrl: string;
  requiresApiKey: boolean;
  category: "local" | "cloud" | "custom";
}

export interface AiProviderProfile {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  models?: string[];
  updatedAt?: number;
}

export interface AiAutoApproveTools {
  read_channel_history: boolean;
  send_chat_message: boolean;
  react_to_message: boolean;
  [key: string]: boolean;
}

export interface AiCopilotConfig {
  enabled: boolean;
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  providerProfiles: Record<string, AiProviderProfile>;
  systemPrompt: string;
  temperature: number;
  contextMessageLimit: number;
  approvalMode: "auto" | "turbo" | "request";
  autoApproveTools: AiAutoApproveTools;
  [key: string]: unknown;
}

export interface AiContextChip {
  id: string;
  type: string;
  messageId?: string;
  channelId?: string | null;
  authorId?: string | null;
  label: string;
  summary?: unknown;
  attachment?: unknown;
  [key: string]: unknown;
}

export interface AiToolCall {
  id: string;
  name: string;
  arguments?: unknown;
  [key: string]: unknown;
}

export interface AiPreparedContext {
  textBlocks: string[];
  imageParts: unknown[];
}

export interface AiChatMessage {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  reasoning?: string;
  toolCalls?: AiToolCall[];
  toolCallId?: string;
  toolName?: string;
  chips?: AiContextChip[];
  warnings?: unknown[];
  preparedContext?: AiPreparedContext;
  status?: "streaming" | "done" | "aborted" | "error";
  error?: string;
  timestamp: number;
}

export interface AiChatSession {
  id: string;
  title: string;
  scopeKey: string;
  serverName?: string;
  channelName?: string;
  createdAt: number;
  updatedAt: number;
  messages: AiChatMessage[];
}

export interface AiPendingApproval {
  scopeKey: string;
  sessionId: string;
  toolCall: AiToolCall;
  status: "pending" | "approved" | "rejected";
  result?: unknown;
}

export interface AiPendingBatch {
  scopeKey: string;
  depth: number;
  toolCallIds: string[];
}

export interface AiRoomContext {
  serverName?: string;
  channelName?: string | null;
  channelId?: string | null;
  [key: string]: unknown;
}

export interface AiCopilotStoreState {
  config: AiCopilotConfig;
  isConfigLoaded: boolean;
  isOpen: boolean;
  includeChannelContext: boolean;
  sessions: Record<string, AiChatSession>;
  activeSessionByScope: Record<string, string>;
  contextChipsByScope: Record<string, AiContextChip[]>;
  isStreaming: boolean;
  streamingScopeKey: string | null;
  streamingSessionId: string | null;
  activeRequestId: string | null;
  pendingApprovals: Record<string, AiPendingApproval>;
  pendingBatches: Record<string, AiPendingBatch>;
  availableModels: string[];
  isLoadingModels: boolean;
  setOpen: (isOpen: boolean) => void;
  toggleOpen: () => void;
  setIncludeChannelContext: (include: boolean) => void;
  addContextChip: (scopeKey: string, chip: AiContextChip) => void;
  removeContextChip: (scopeKey: string, chipId: string) => void;
  clearContextChips: (scopeKey: string) => void;
  attachMessageAndOpen: (scopeKey: string, msg: { id?: string; authorId?: string | null; [key: string]: unknown }, channelId?: string | null) => void;
  fetchAvailableModels: (targetProviderId?: string | null) => Promise<string[]>;
  switchProviderModel: (providerId: string, modelId: string) => Promise<AiCopilotConfig>;
  setModel: (model: string) => Promise<AiCopilotConfig>;
  setApprovalMode: (mode: string) => Promise<AiCopilotConfig>;
  loadConfig: () => Promise<AiCopilotConfig>;
  saveConfig: (partial?: Partial<AiCopilotConfig> | null) => Promise<AiCopilotConfig>;
  startNewSession: (scopeKey: string) => void;
  selectSession: (scopeKey: string, sessionId: string) => void;
  deleteSession: (sessionId: string) => void;
  clearThread: (scopeKey: string) => void;
  abortStreaming: () => Promise<void>;
  sendMessage: (params: { scopeKey: string; prompt: string; roomContext?: AiRoomContext }) => Promise<void>;
  resolveToolApproval: (params: { scopeKey: string; toolCallId: string; approved: boolean; roomContext?: AiRoomContext }) => Promise<void>;
  _runModelTurn: (scopeKey: string, sessionId: string, roomContext?: AiRoomContext, depth?: number) => Promise<void>;
}

export const AI_PROVIDER_PRESETS: Record<string, AiProviderPreset> = {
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

export const DEFAULT_AI_CONFIG: AiCopilotConfig = {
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

const MAX_AGENT_DEPTH = 6;
const LOCAL_STORAGE_AI_CONFIG_KEY = "onicord_ai_copilot_config";
const LOCAL_STORAGE_AI_HISTORY_KEY = "onicord_ai_copilot_history_v1";
const MAX_SAVED_SESSIONS = 40;
const MAX_MESSAGES_PER_SESSION = 120;
let configListenerRegistered = false;

function makeSessionTitle(text: string): string {
  const collapsed = String(text || "").replace(/\s+/g, " ").trim();
  if (!collapsed) return i18n.t("aiCopilot.newChat", "New chat");
  if (collapsed.length <= 60) return collapsed;
  return `${collapsed.slice(0, 59).trimEnd()}…`;
}

function sanitizeMessageForStorage(msg: AiChatMessage | null | undefined): AiChatMessage | null {
  if (!msg || typeof msg !== "object") return null;
  const cloned: AiChatMessage = { ...msg };
  if (cloned.status === "streaming") {
    cloned.status = "aborted";
  }
  if (cloned.preparedContext && typeof cloned.preparedContext === "object") {
    const rawBlocks = Array.isArray(cloned.preparedContext.textBlocks)
      ? cloned.preparedContext.textBlocks
      : [];
    cloned.preparedContext = {
      textBlocks: rawBlocks.slice(0, 4).map((b) => String(b || "").slice(0, 2000)),
      imageParts: [],
    };
  }
  return cloned;
}

function buildCompactHistoryPayload(
  sessions: Record<string, AiChatSession> | null | undefined,
  activeSessionByScope: Record<string, string> | null | undefined,
  maxSessions = MAX_SAVED_SESSIONS
): { sessions: Record<string, AiChatSession>; activeSessionByScope: Record<string, string> } {
  const validEntries = Object.values(sessions || {})
    .filter((s): s is AiChatSession => Boolean(s && s.id && Array.isArray(s.messages) && s.messages.length > 0))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, maxSessions);

  const nextSessions: Record<string, AiChatSession> = {};
  for (const s of validEntries) {
    const sanitizedMessages = s.messages
      .slice(-MAX_MESSAGES_PER_SESSION)
      .map(sanitizeMessageForStorage)
      .filter((m): m is AiChatMessage => m !== null);
    if (sanitizedMessages.length === 0) continue;
    nextSessions[s.id] = {
      ...s,
      messages: sanitizedMessages,
    };
  }

  const nextActive: Record<string, string> = {};
  for (const [scope, sid] of Object.entries(activeSessionByScope || {})) {
    if (sid && nextSessions[sid]) {
      nextActive[scope] = sid;
    }
  }

  return {
    sessions: nextSessions,
    activeSessionByScope: nextActive,
  };
}

function readHistoryFromStorage(): {
  sessions: Record<string, AiChatSession>;
  activeSessionByScope: Record<string, string>;
} {
  try {
    if (typeof localStorage === "undefined") {
      return { sessions: {}, activeSessionByScope: {} };
    }
    const raw = localStorage.getItem(LOCAL_STORAGE_AI_HISTORY_KEY);
    if (!raw) return { sessions: {}, activeSessionByScope: {} };
    const parsed = JSON.parse(raw) as {
      sessions?: Record<string, AiChatSession>;
      activeSessionByScope?: Record<string, string>;
    } | null;
    if (!parsed || typeof parsed !== "object") {
      return { sessions: {}, activeSessionByScope: {} };
    }
    return buildCompactHistoryPayload(parsed.sessions, parsed.activeSessionByScope, MAX_SAVED_SESSIONS);
  } catch {
    return { sessions: {}, activeSessionByScope: {} };
  }
}

function writeHistoryToStorage(
  sessions: Record<string, AiChatSession>,
  activeSessionByScope: Record<string, string>
): void {
  try {
    if (typeof localStorage === "undefined") return;
    let limit = MAX_SAVED_SESSIONS;
    for (let attempt = 0; attempt < 4; attempt++) {
      const payload = buildCompactHistoryPayload(sessions, activeSessionByScope, limit);
      try {
        localStorage.setItem(LOCAL_STORAGE_AI_HISTORY_KEY, JSON.stringify(payload));
        return;
      } catch {
        if (attempt >= 3 || limit <= 1) return;
        limit = Math.max(1, Math.floor(limit / 2));
      }
    }
  } catch {}
}

function readLocalStorageConfig(): Partial<AiCopilotConfig> | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_AI_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Partial<AiCopilotConfig>) : null;
  } catch {
    return null;
  }
}

function writeLocalStorageConfig(cfg: AiCopilotConfig): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_AI_CONFIG_KEY, JSON.stringify(cfg));
  } catch {}
}

function makeId(prefix = "ai"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

const initialHistory = readHistoryFromStorage();

export const useAiCopilotStore = create<AiCopilotStoreState>()((set, get) => ({
  config: DEFAULT_AI_CONFIG,
  isConfigLoaded: false,
  isOpen: false,
  includeChannelContext: true,
  sessions: initialHistory.sessions,
  activeSessionByScope: initialHistory.activeSessionByScope,
  contextChipsByScope: {},
  isStreaming: false,
  streamingScopeKey: null,
  streamingSessionId: null,
  activeRequestId: null,
  pendingApprovals: {},
  pendingBatches: {},
  availableModels: [],
  isLoadingModels: false,

  setOpen: (isOpen) => set({ isOpen: Boolean(isOpen) }),
  toggleOpen: () => set((state) => ({ isOpen: !state.isOpen })),
  setIncludeChannelContext: (include) => set({ includeChannelContext: Boolean(include) }),

  addContextChip: (scopeKey, chip) => {
    if (!scopeKey || !chip?.id) return;
    set((prev) => {
      const existing = prev.contextChipsByScope[scopeKey] || [];
      if (existing.some((c) => c.id === chip.id)) return prev;
      return {
        contextChipsByScope: {
          ...prev.contextChipsByScope,
          [scopeKey]: [...existing.slice(-7), chip],
        },
      };
    });
  },

  removeContextChip: (scopeKey, chipId) => {
    if (!scopeKey || !chipId) return;
    set((prev) => {
      const existing = prev.contextChipsByScope[scopeKey] || [];
      return {
        contextChipsByScope: {
          ...prev.contextChipsByScope,
          [scopeKey]: existing.filter((c) => c.id !== chipId),
        },
      };
    });
  },

  clearContextChips: (scopeKey) => {
    if (!scopeKey) return;
    set((prev) => ({
      contextChipsByScope: { ...prev.contextChipsByScope, [scopeKey]: [] },
    }));
  },

  attachMessageAndOpen: (scopeKey, msg, channelId = null) => {
    if (!scopeKey || !msg?.id) return;
    const summary = summarizeMessageForAi(msg, 4000);
    const att = extractAttachmentInfo(msg);
    const chip = {
      id: `msg:${msg.id}`,
      type: att ? "attachment" : "message",
      messageId: msg.id,
      channelId,
      authorId: msg.authorId || null,
      label: att
        ? `${att.fileName} (${summary?.author || "User"})`
        : `${summary?.author || "User"}: ${(summary?.text || "").slice(0, 36)}`,
      summary,
      attachment: att,
    };
    get().addContextChip(scopeKey, chip);
    set({ isOpen: true });
  },

  fetchAvailableModels: async (targetProviderId = null) => {
    if (!window.electronAPI?.aiListModels) return [];
    const config = get().config || DEFAULT_AI_CONFIG;
    const pid = targetProviderId || config.provider || "ollama";
    const profile = config.providerProfiles?.[pid] || null;
    const preset = AI_PROVIDER_PRESETS[pid];
    const isActive = pid === config.provider;
    const baseUrl = isActive
      ? config.baseUrl || profile?.baseUrl || preset?.baseUrl || ""
      : profile?.baseUrl || preset?.baseUrl || "";
    const apiKey = isActive
      ? config.apiKey ?? profile?.apiKey ?? ""
      : profile?.apiKey ?? "";

    set({ isLoadingModels: true });
    try {
      const res = await window.electronAPI.aiListModels({ provider: pid, baseUrl, apiKey });
      const models = Array.isArray(res?.models) ? res.models : [];
      if (isActive) {
        set({ availableModels: models, isLoadingModels: false });
      } else {
        set({ isLoadingModels: false });
      }
      if (models.length > 0) {
        const latest = get().config || DEFAULT_AI_CONFIG;
        const existingEntry = latest.providerProfiles?.[pid] || {};
        const currentModel = isActive ? latest.model || existingEntry.model || "" : existingEntry.model || "";
        const mergedModels = Array.from(
          new Set([...models, ...(currentModel ? [currentModel] : [])])
        );
        const nextProfiles = {
          ...(latest.providerProfiles || {}),
          [pid]: {
            baseUrl: existingEntry.baseUrl || baseUrl,
            apiKey: existingEntry.apiKey !== undefined ? existingEntry.apiKey : apiKey,
            model: currentModel,
            models: mergedModels,
            updatedAt: Date.now(),
          },
        };
        await get().saveConfig({ providerProfiles: nextProfiles });
      }
      return models;
    } catch (_) {
      set({ isLoadingModels: false });
      return [];
    }
  },

  switchProviderModel: async (providerId, modelId) => {
    const pid = AI_PROVIDER_PRESETS[providerId] ? providerId : get().config?.provider || "ollama";
    const nextModel = String(modelId || "").trim();
    if (!nextModel) return get().config;

    const config = get().config || DEFAULT_AI_CONFIG;
    const preset = AI_PROVIDER_PRESETS[pid];
    const profile = config.providerProfiles?.[pid] || null;
    const nextBaseUrl =
      profile?.baseUrl || (pid === config.provider ? config.baseUrl : preset?.baseUrl || "");
    const nextApiKey =
      profile?.apiKey !== undefined
        ? profile.apiKey
        : pid === config.provider
          ? config.apiKey || ""
          : "";
    const nextModels = Array.from(
      new Set([nextModel, ...(Array.isArray(profile?.models) ? profile.models : [])])
    );

    const nextProfiles = {
      ...(config.providerProfiles || {}),
      [pid]: {
        baseUrl: nextBaseUrl,
        apiKey: nextApiKey,
        model: nextModel,
        models: nextModels,
        updatedAt: Date.now(),
      },
    };

    const saved = await get().saveConfig({
      provider: pid,
      baseUrl: nextBaseUrl,
      apiKey: nextApiKey,
      model: nextModel,
      providerProfiles: nextProfiles,
    });
    set({ availableModels: nextModels });
    return saved;
  },

  setModel: async (model) => {
    const nextModel = String(model || "").trim();
    if (!nextModel) return get().config;
    return await get().switchProviderModel(get().config?.provider || "ollama", nextModel);
  },

  setApprovalMode: async (mode) => {
    const validMode = mode === "turbo" || mode === "request" ? mode : "auto";
    const presetTools =
      validMode === "turbo"
        ? { read_channel_history: true, send_chat_message: true, react_to_message: true }
        : validMode === "request"
          ? { read_channel_history: false, send_chat_message: false, react_to_message: false }
          : { read_channel_history: true, send_chat_message: false, react_to_message: false };

    return await get().saveConfig({
      approvalMode: validMode,
      autoApproveTools: presetTools,
    });
  },

  loadConfig: async () => {
    if (!window.electronAPI?.aiGetConfig) {
      const localCfg = readLocalStorageConfig();
      const merged = { ...DEFAULT_AI_CONFIG, ...(localCfg || {}) };
      set({ config: merged, isConfigLoaded: true });
      return merged;
    }

    if (!configListenerRegistered && window.electronAPI?.onAiConfigUpdated) {
      configListenerRegistered = true;
      window.electronAPI.onAiConfigUpdated((updated) => {
        if (updated && typeof updated === "object") {
          const merged = { ...DEFAULT_AI_CONFIG, ...updated };
          writeLocalStorageConfig(merged);
          set({ config: merged, isConfigLoaded: true });
        }
      });
    }

    try {
      const cfg = await window.electronAPI.aiGetConfig();
      const merged = { ...DEFAULT_AI_CONFIG, ...(cfg || {}) };
      writeLocalStorageConfig(merged);
      set({ config: merged, isConfigLoaded: true });
      return merged;
    } catch (err) {
      console.warn("[AiCopilotStore] Failed loading config:", err);
      const localCfg = readLocalStorageConfig();
      const merged = { ...DEFAULT_AI_CONFIG, ...(localCfg || {}) };
      set({ config: merged, isConfigLoaded: true });
      return merged;
    }
  },

  saveConfig: async (partial) => {
    const current = get().config || DEFAULT_AI_CONFIG;
    const hasExplicitProfiles =
      partial?.providerProfiles &&
      typeof partial.providerProfiles === "object" &&
      !Array.isArray(partial.providerProfiles);
    const nextProfiles: Record<string, AiProviderProfile> = hasExplicitProfiles && partial.providerProfiles
      ? partial.providerProfiles
      : { ...(current.providerProfiles || {}) };

    const optimistic: AiCopilotConfig = {
      ...DEFAULT_AI_CONFIG,
      ...current,
      ...(partial || {}),
      providerProfiles: nextProfiles,
      autoApproveTools: {
        ...DEFAULT_AI_CONFIG.autoApproveTools,
        ...(current.autoApproveTools || {}),
        ...(partial?.autoApproveTools || {}),
      },
    };

    if (!window.electronAPI?.aiSaveConfig) {
      writeLocalStorageConfig(optimistic);
      set({ config: optimistic, isConfigLoaded: true });
      return optimistic;
    }

    const saved = await window.electronAPI.aiSaveConfig(partial || {});
    const merged: AiCopilotConfig = {
      ...DEFAULT_AI_CONFIG,
      ...((saved && typeof saved === "object" ? (saved as Partial<AiCopilotConfig>) : optimistic) || optimistic),
      providerProfiles:
        saved && typeof saved === "object" && (saved as Partial<AiCopilotConfig>).providerProfiles
          ? ((saved as Partial<AiCopilotConfig>).providerProfiles as Record<string, AiProviderProfile>)
          : optimistic.providerProfiles,
      autoApproveTools:
        saved && typeof saved === "object" && (saved as Partial<AiCopilotConfig>).autoApproveTools
          ? ((saved as Partial<AiCopilotConfig>).autoApproveTools as AiAutoApproveTools)
          : optimistic.autoApproveTools,
    };
    writeLocalStorageConfig(merged);
    set({ config: merged, isConfigLoaded: true });
    return merged;
  },

  startNewSession: (scopeKey) => {
    if (!scopeKey) return;
    const state = get();
    const activeId = state.activeSessionByScope?.[scopeKey] || null;
    if (
      state.isStreaming &&
      (state.streamingScopeKey === scopeKey || (activeId && state.streamingSessionId === activeId))
    ) {
      state.abortStreaming();
    }
    set((prev) => {
      const nextActive = { ...prev.activeSessionByScope };
      delete nextActive[scopeKey];

      const nextApprovals = { ...prev.pendingApprovals };
      for (const [id, entry] of Object.entries(nextApprovals)) {
        if (entry?.scopeKey === scopeKey || (activeId && entry?.sessionId === activeId)) {
          delete nextApprovals[id];
        }
      }

      const nextBatches = { ...prev.pendingBatches };
      if (activeId) {
        delete nextBatches[activeId];
      }
      for (const [batchKey, batch] of Object.entries(nextBatches)) {
        if (batch?.scopeKey === scopeKey) {
          delete nextBatches[batchKey];
        }
      }

      writeHistoryToStorage(prev.sessions, nextActive);
      return {
        activeSessionByScope: nextActive,
        pendingApprovals: nextApprovals,
        pendingBatches: nextBatches,
      };
    });
  },

  selectSession: (scopeKey, sessionId) => {
    if (!scopeKey || !sessionId) return;
    const state = get();
    if (!state.sessions?.[sessionId]) return;
    set((prev) => {
      const nextActive = {
        ...prev.activeSessionByScope,
        [scopeKey]: sessionId,
      };
      writeHistoryToStorage(prev.sessions, nextActive);
      return { activeSessionByScope: nextActive };
    });
  },

  deleteSession: (sessionId) => {
    if (!sessionId) return;
    const state = get();
    if (state.isStreaming && state.streamingSessionId === sessionId) {
      state.abortStreaming();
    }
    set((prev) => {
      const nextSessions = { ...prev.sessions };
      delete nextSessions[sessionId];

      const nextActive = { ...prev.activeSessionByScope };
      for (const [scope, sid] of Object.entries(nextActive)) {
        if (sid === sessionId) {
          delete nextActive[scope];
        }
      }

      const nextApprovals = { ...prev.pendingApprovals };
      for (const [id, entry] of Object.entries(nextApprovals)) {
        if (entry?.sessionId === sessionId) {
          delete nextApprovals[id];
        }
      }

      const nextBatches = { ...prev.pendingBatches };
      delete nextBatches[sessionId];

      writeHistoryToStorage(nextSessions, nextActive);
      return {
        sessions: nextSessions,
        activeSessionByScope: nextActive,
        pendingApprovals: nextApprovals,
        pendingBatches: nextBatches,
      };
    });
  },

  clearThread: (scopeKey) => {
    get().startNewSession(scopeKey);
  },

  abortStreaming: async () => {
    const reqId = get().activeRequestId;
    if (reqId && window.electronAPI?.aiAbortChat) {
      try {
        await window.electronAPI.aiAbortChat(reqId);
      } catch (_) {}
    }
    set((prev) => {
      const sid = prev.streamingSessionId;
      if (!sid || !prev.sessions[sid]) {
        return {
          isStreaming: false,
          activeRequestId: null,
          streamingScopeKey: null,
          streamingSessionId: null,
        };
      }
      const updatedMessages: AiChatMessage[] = (prev.sessions[sid].messages || []).map((m) =>
        m.status === "streaming" ? { ...m, status: "aborted" as const } : m
      );
      const nextSessions = {
        ...prev.sessions,
        [sid]: {
          ...prev.sessions[sid],
          updatedAt: Date.now(),
          messages: updatedMessages,
        },
      };
      writeHistoryToStorage(nextSessions, prev.activeSessionByScope);
      return {
        isStreaming: false,
        activeRequestId: null,
        streamingScopeKey: null,
        streamingSessionId: null,
        sessions: nextSessions,
      };
    });
  },

  sendMessage: async ({ scopeKey, prompt, roomContext }) => {
    const trimmed = String(prompt || "").trim();
    if (!trimmed || !scopeKey) return;
    if (get().isStreaming) return;

    const activeChips = get().contextChipsByScope[scopeKey] || [];
    const config = get().config;

    const aggregatedTextBlocks = [];
    const aggregatedImageParts = [];
    const aggregatedWarnings = [];

    for (const chip of activeChips) {
      const resolved = await resolveChipPayload(chip, roomContext, config);
      aggregatedTextBlocks.push(...resolved.textBlocks);
      aggregatedImageParts.push(...resolved.imageParts);
      aggregatedWarnings.push(...resolved.warnings);
    }

    const now = Date.now();
    const userMsg: AiChatMessage = {
      id: makeId("usr"),
      role: "user",
      content: trimmed,
      chips: activeChips,
      warnings: aggregatedWarnings,
      preparedContext: {
        textBlocks: aggregatedTextBlocks,
        imageParts: aggregatedImageParts,
      },
      timestamp: now,
    };

    const existingId = get().activeSessionByScope?.[scopeKey];
    const hasExisting = Boolean(existingId && get().sessions?.[existingId]);
    const sessionId: string = hasExisting && existingId ? existingId : makeId("chat");

    set((prev) => {
      const prevSession = hasExisting ? prev.sessions[sessionId] : null;
      const nextSession = prevSession
        ? {
            ...prevSession,
            title: prevSession.title || makeSessionTitle(trimmed),
            updatedAt: now,
            messages: [...(prevSession.messages || []), userMsg],
          }
        : {
            id: sessionId,
            title: makeSessionTitle(trimmed),
            scopeKey,
            serverName: roomContext?.serverName || "",
            channelName: roomContext?.channelName || roomContext?.channelId || "",
            createdAt: now,
            updatedAt: now,
            messages: [userMsg],
          };

      const nextSessions = { ...prev.sessions, [sessionId]: nextSession };
      const nextActive = { ...prev.activeSessionByScope, [scopeKey]: sessionId };
      writeHistoryToStorage(nextSessions, nextActive);

      return {
        contextChipsByScope: { ...prev.contextChipsByScope, [scopeKey]: [] },
        activeSessionByScope: nextActive,
        sessions: nextSessions,
      };
    });

    await get()._runModelTurn(scopeKey, sessionId, roomContext, 0);
  },

  resolveToolApproval: async ({ scopeKey, toolCallId, approved, roomContext }) => {
    const entry = get().pendingApprovals[toolCallId];
    if (!entry || entry.status !== "pending") return;

    const { toolCall } = entry;
    const targetSessionId = entry.sessionId || get().activeSessionByScope?.[scopeKey];
    const targetScopeKey = entry.scopeKey || scopeKey;
    let toolResult: unknown;

    if (approved) {
      try {
        toolResult = await executeCopilotTool(toolCall, roomContext, get().config);
      } catch (err) {
        toolResult = { ok: false, error: err instanceof Error ? err.message : "Tool execution failed" };
      }
    } else {
      toolResult = { ok: false, rejected: true, reason: "Rejected by user" };
    }

    const now = Date.now();
    const toolMessage: AiChatMessage = {
      id: makeId("tool"),
      role: "tool",
      toolCallId: toolCall.id,
      toolName: toolCall.name,
      content: JSON.stringify(toolResult),
      timestamp: now,
    };

    let shouldResume = false;
    let resumeDepth = 0;

    set((prev) => {
      const nextApprovals: Record<string, AiPendingApproval> = {
        ...prev.pendingApprovals,
        [toolCallId]: {
          ...entry,
          status: approved ? ("approved" as const) : ("rejected" as const),
          result: toolResult,
        },
      };

      const batch = targetSessionId ? prev.pendingBatches[targetSessionId] : null;
      let nextBatches = prev.pendingBatches;
      if (batch && Array.isArray(batch.toolCallIds)) {
        const anyStillPending = batch.toolCallIds.some(
          (id) => nextApprovals[id]?.status === "pending"
        );
        if (!anyStillPending) {
          shouldResume = true;
          resumeDepth = batch.depth;
          nextBatches = { ...prev.pendingBatches };
          delete nextBatches[targetSessionId];
        }
      }

      const existingSession = targetSessionId ? prev.sessions[targetSessionId] : null;
      let nextSessions = prev.sessions;
      if (existingSession) {
        nextSessions = {
          ...prev.sessions,
          [targetSessionId]: {
            ...existingSession,
            updatedAt: now,
            messages: [...(existingSession.messages || []), toolMessage],
          },
        };
      }
      writeHistoryToStorage(nextSessions, prev.activeSessionByScope);

      return {
        pendingApprovals: nextApprovals,
        pendingBatches: nextBatches,
        sessions: nextSessions,
      };
    });

    if (shouldResume && targetSessionId) {
      await get()._runModelTurn(targetScopeKey, targetSessionId, roomContext, resumeDepth + 1);
    }
  },

  _runModelTurn: async (scopeKey, sessionId, roomContext, depth = 0) => {
    const state = get();
    if (!sessionId || !state.sessions?.[sessionId]) return;

    if (depth >= MAX_AGENT_DEPTH) {
      set((prev) => {
        const sess = prev.sessions[sessionId];
        if (!sess) {
          return {
            isStreaming: false,
            activeRequestId: null,
            streamingScopeKey: null,
            streamingSessionId: null,
          };
        }
        const now = Date.now();
        const errMsg: AiChatMessage = {
          id: makeId("err"),
          role: "assistant",
          content: "Se alcanzó el límite máximo de pasos consecutivos del agente.",
          status: "error",
          timestamp: now,
        };
        const nextSessions: Record<string, AiChatSession> = {
          ...prev.sessions,
          [sessionId]: {
            ...sess,
            updatedAt: now,
            messages: [...(sess.messages || []), errMsg],
          },
        };
        writeHistoryToStorage(nextSessions, prev.activeSessionByScope);
        return {
          isStreaming: false,
          activeRequestId: null,
          streamingScopeKey: null,
          streamingSessionId: null,
          sessions: nextSessions,
        };
      });
      return;
    }

    if (!window.electronAPI?.aiStreamChat || !window.electronAPI?.onAiStreamEvent) {
      return;
    }

    const config = state.config;
    const thread = state.sessions[sessionId].messages || [];
    const apiMessages = buildOpenAiMessages({
      thread,
      config,
      includeChannelContext: state.includeChannelContext,
      roomContext,
    });

    const requestId = makeId("req");
    const assistantMsgId = makeId("ast");

    set((prev) => {
      const sess = prev.sessions[sessionId];
      if (!sess) return prev;
      const now = Date.now();
      return {
        isStreaming: true,
        streamingScopeKey: scopeKey,
        streamingSessionId: sessionId,
        activeRequestId: requestId,
        sessions: {
          ...prev.sessions,
          [sessionId]: {
            ...sess,
            updatedAt: now,
            messages: [
              ...(sess.messages || []),
              {
                id: assistantMsgId,
                role: "assistant",
                content: "",
                reasoning: "",
                toolCalls: [],
                status: "streaming",
                timestamp: now,
              },
            ],
          },
        },
      };
    });

    let receivedToolCalls: AiToolCall[] | null = null;
    let streamErrored = false;

    const updateAssistantMessage = (updater: (m: AiChatMessage) => AiChatMessage): void => {
      set((prev) => {
        const sess = prev.sessions[sessionId];
        if (!sess) return prev;
        const list = sess.messages || [];
        const nextList = list.map((m) => (m.id === assistantMsgId ? updater(m) : m));
        return {
          sessions: {
            ...prev.sessions,
            [sessionId]: {
              ...sess,
              updatedAt: Date.now(),
              messages: nextList,
            },
          },
        };
      });
    };

    const unsubscribe = window.electronAPI.onAiStreamEvent((evt) => {
      if (!evt || evt.requestId !== requestId) return;

      if (evt.type === "token" && evt.text) {
        updateAssistantMessage((m) => ({ ...m, content: `${m.content || ""}${evt.text}` }));
      } else if (evt.type === "reasoning" && evt.text) {
        updateAssistantMessage((m) => ({ ...m, reasoning: `${m.reasoning || ""}${evt.text}` }));
      } else if (evt.type === "tool_calls" && Array.isArray(evt.toolCalls)) {
        receivedToolCalls = evt.toolCalls;
        updateAssistantMessage((m) => ({ ...m, toolCalls: evt.toolCalls }));
      } else if (evt.type === "error") {
        streamErrored = true;
        updateAssistantMessage((m) => ({
          ...m,
          status: evt.aborted ? "aborted" : "error",
          error: evt.error || "Error generating response",
        }));
      } else if (evt.type === "done") {
        updateAssistantMessage((m) => ({
          ...m,
          status: m.status === "streaming" ? "done" : m.status,
        }));
      }
    });

    try {
      await window.electronAPI.aiStreamChat({
        requestId,
        messages: apiMessages,
        tools: COPILOT_TOOLS,
      });
    } catch (err) {
      streamErrored = true;
      updateAssistantMessage((m) => ({
        ...m,
        status: "error",
        error: err instanceof Error ? err.message : "Failed to reach AI service",
      }));
    } finally {
      unsubscribe();
      updateAssistantMessage((m) => ({
        ...m,
        status: m.status === "streaming" ? "done" : m.status,
      }));
      const afterStream = get();
      writeHistoryToStorage(afterStream.sessions, afterStream.activeSessionByScope);
    }

    const toolCallList: AiToolCall[] = receivedToolCalls ?? [];
    if (streamErrored || toolCallList.length === 0) {
      set((prev) => ({
        isStreaming: false,
        activeRequestId: prev.activeRequestId === requestId ? null : prev.activeRequestId,
        streamingScopeKey: prev.activeRequestId === requestId ? null : prev.streamingScopeKey,
        streamingSessionId: prev.activeRequestId === requestId ? null : prev.streamingSessionId,
      }));
      return;
    }

    const latestConfig = get().config;
    const autoCalls: AiToolCall[] = [];
    const manualCalls: AiToolCall[] = [];

    for (const tc of toolCallList) {
      if (shouldAutoApproveTool(latestConfig, tc.name)) {
        autoCalls.push(tc);
      } else {
        manualCalls.push(tc);
      }
    }

    const autoResults: AiChatMessage[] = [];
    for (const tc of autoCalls) {
      if (get().activeRequestId !== requestId) {
        return;
      }
      let result: unknown;
      try {
        result = await executeCopilotTool(tc, roomContext, latestConfig);
      } catch (err) {
        result = { ok: false, error: err instanceof Error ? err.message : "Tool execution failed" };
      }
      autoResults.push({
        id: makeId("tool"),
        role: "tool",
        toolCallId: tc.id,
        toolName: tc.name,
        content: JSON.stringify(result),
        timestamp: Date.now(),
      });
    }

    const shouldPauseForManual = manualCalls.length > 0;

    set((prev) => {
      const nextApprovals = { ...prev.pendingApprovals };
      for (let i = 0; i < autoCalls.length; i++) {
        const tc = autoCalls[i];
        nextApprovals[tc.id] = {
          scopeKey,
          sessionId,
          toolCall: tc,
          status: "approved",
          result: safeParseArgs(autoResults[i].content),
        };
      }
      for (const tc of manualCalls) {
        nextApprovals[tc.id] = {
          scopeKey,
          sessionId,
          toolCall: tc,
          status: "pending",
        };
      }

      const nextBatches = { ...prev.pendingBatches };
      if (shouldPauseForManual) {
        nextBatches[sessionId] = {
          scopeKey,
          depth,
          toolCallIds: manualCalls.map((tc) => tc.id),
        };
      }

      const sess = prev.sessions[sessionId];
      let nextSessions = prev.sessions;
      if (sess) {
        nextSessions = {
          ...prev.sessions,
          [sessionId]: {
            ...sess,
            updatedAt: Date.now(),
            messages: [...(sess.messages || []), ...autoResults],
          },
        };
      }
      writeHistoryToStorage(nextSessions, prev.activeSessionByScope);

      return {
        isStreaming: !shouldPauseForManual,
        activeRequestId: shouldPauseForManual ? null : prev.activeRequestId,
        streamingScopeKey: shouldPauseForManual ? null : prev.streamingScopeKey,
        streamingSessionId: shouldPauseForManual ? null : prev.streamingSessionId,
        pendingApprovals: nextApprovals,
        pendingBatches: nextBatches,
        sessions: nextSessions,
      };
    });

    if (!shouldPauseForManual && get().activeRequestId === requestId) {
      await get()._runModelTurn(scopeKey, sessionId, roomContext, depth + 1);
    }
  },
}));

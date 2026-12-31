import {
  useState,
  useRef,
  useEffect,
  useMemo,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../../icons/MaterialIcon";
import Tooltip from "../../ui/Tooltip";
import ContextMenu, { type ContextMenuActionItem } from "../../ui/ContextMenu";
import { buildInputContextMenuItems } from "../../../lib/inputContextMenu";
import { useAiCopilotStore, AI_PROVIDER_PRESETS } from "../../../stores/useAiCopilotStore";
import {
  isLocalEndpoint,
  summarizeMessageForAi,
  extractAttachmentInfo,
} from "../../../lib/aiCopilotTools";
import { safeParseArgs } from "../../../lib/aiCopilotToolExecutor";
import FormattedContent from "./CopilotFormattedContent";
import ToolCallCard from "./CopilotToolCallCard";

interface MentionMatch {
  query: string;
  startIndex: number;
  endIndex: number;
}

interface CopilotChipLike {
  id: string;
  type: string;
  label: string;
  messageId?: string;
  channelId?: string | null;
  channelType?: string;
  authorId?: string | null;
  memberId?: string;
  roles?: string;
  summary?: unknown;
  attachment?: unknown;
  [key: string]: unknown;
}

interface MentionCandidate {
  id: string;
  group: string;
  icon: string;
  label: string;
  sublabel: string | null;
  blockedExternal?: boolean;
  chip: CopilotChipLike;
}

interface CopilotRoomContext {
  channelId?: string | null;
  channelName?: string | null;
  profile?: { id?: string; [key: string]: unknown } | null;
  getRecentMessages?: (limit?: number) => Array<{
    id?: string;
    isSystemMessage?: boolean;
    authorId?: string;
    [key: string]: unknown;
  }>;
  getMentionCandidates?: () => {
    channels?: Array<{ id: string; name?: string; type: string }>;
    members?: Array<{ id: string; nickname: string; rolesText?: string }>;
  };
  [key: string]: unknown;
}

interface ProviderModelGroup {
  providerId: string;
  label: string;
  shortLabel: string;
  isCurrent: boolean;
  models: string[];
}

export interface AiCopilotSidePanelProps {
  scopeKey: string;
  roomContext?: CopilotRoomContext;
  onOpenSettings?: () => void;
}

function formatSessionTime(
  timestamp: unknown,
  t: (key: string, defaultValue: string) => string
) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const diffMs = Date.now() - ts;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return t("aiCopilot.timeJustNow", "Ahora");
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return t("aiCopilot.timeYesterday", "Ayer");
  try {
    return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  } catch (_) {
    return "";
  }
}

function getActiveMentionMatch(text: string, cursorPos: number | null | undefined): MentionMatch | null {
  const before = String(text || "").slice(0, cursorPos ?? String(text || "").length);
  const match = before.match(/(?:^|\s)@([^\s@]*)$/);
  if (!match) return null;
  const atIndex = before.lastIndexOf("@");
  return {
    query: match[1].toLowerCase(),
    startIndex: atIndex,
    endIndex: cursorPos ?? before.length,
  };
}

export default function AiCopilotSidePanel({
  scopeKey,
  roomContext,
  onOpenSettings,
}: AiCopilotSidePanelProps) {
  const { t } = useTranslation();
  const [inputText, setInputText] = useState("");
  const [openMenu, setOpenMenu] = useState<"model" | "approval" | "mention" | "history" | null>(null); // "model" | "approval" | "mention" | "history" | null
  const [modelMenuRect, setModelMenuRect] = useState<{
    top: number;
    left: number;
    right: number;
    bottom: number;
  } | null>(null);
  const [textMenu, setTextMenu] = useState<{
    x: number;
    y: number;
    start: number;
    end: number;
  } | null>(null);
  const [mentionMatch, setMentionMatch] = useState<MentionMatch | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const modelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isNearBottomRef = useRef(true);

  const config = useAiCopilotStore((s) => s.config);
  const includeChannelContext = useAiCopilotStore((s) => s.includeChannelContext);
  const setIncludeChannelContext = useAiCopilotStore((s) => s.setIncludeChannelContext);
  const sessions = useAiCopilotStore((s) => s.sessions);
  const activeSessionByScope = useAiCopilotStore((s) => s.activeSessionByScope);
  const contextChipsByScope = useAiCopilotStore((s) => s.contextChipsByScope);
  const addContextChip = useAiCopilotStore((s) => s.addContextChip);
  const removeContextChip = useAiCopilotStore((s) => s.removeContextChip);
  const isStreaming = useAiCopilotStore((s) => s.isStreaming);
  const streamingSessionId = useAiCopilotStore((s) => s.streamingSessionId);
  const pendingApprovals = useAiCopilotStore((s) => s.pendingApprovals);
  const availableModels = useAiCopilotStore((s) => s.availableModels);
  const isLoadingModels = useAiCopilotStore((s) => s.isLoadingModels);
  const fetchAvailableModels = useAiCopilotStore((s) => s.fetchAvailableModels);
  const switchProviderModel = useAiCopilotStore((s) => s.switchProviderModel);
  const setApprovalMode = useAiCopilotStore((s) => s.setApprovalMode);
  const sendMessage = useAiCopilotStore((s) => s.sendMessage);
  const resolveToolApproval = useAiCopilotStore((s) => s.resolveToolApproval);
  const abortStreaming = useAiCopilotStore((s) => s.abortStreaming);
  const selectSession = useAiCopilotStore((s) => s.selectSession);
  const startNewSession = useAiCopilotStore((s) => s.startNewSession);
  const deleteSession = useAiCopilotStore((s) => s.deleteSession);

  const activeChips = contextChipsByScope[scopeKey] || [];
  const isLocal = isLocalEndpoint(config?.baseUrl);

  useEffect(() => {
    // ContextMenu manages its own outside-click and Escape handling
    if (!openMenu || openMenu === "model") return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      const inComposer = composerRef.current && target && composerRef.current.contains(target);
      const inHeader = headerMenuRef.current && target && headerMenuRef.current.contains(target);
      if (!inComposer && !inHeader) {
        setOpenMenu(null);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [openMenu]);

  const activeProviderPreset = AI_PROVIDER_PRESETS[config?.provider] || AI_PROVIDER_PRESETS.custom;
  const activeModelLabel = config?.model
    ? `${activeProviderPreset.shortLabel || activeProviderPreset.label} › ${config.model}`
    : t("aiCopilot.noModel", "Sin modelo configurado");

  const providerModelGroups = useMemo<ProviderModelGroup[]>(() => {
    const profiles = (config?.providerProfiles || {}) as Record<
      string,
      { baseUrl?: string; model?: string; models?: string[] } | undefined
    >;
    const activePid = config?.provider || "ollama";
    const groupMap = new Map<string, ProviderModelGroup>();

    const addGroup = (
      pid: string,
      entry: { baseUrl?: string; model?: string; models?: string[] } | null | undefined
    ) => {
      const preset = AI_PROVIDER_PRESETS[pid] || AI_PROVIDER_PRESETS.custom;
      const isCurrent = pid === activePid;
      const modelSet = new Set<string>();
      if (Array.isArray(entry?.models)) {
        for (const m of entry.models) {
          const trimmed = String(m || "").trim();
          if (trimmed) modelSet.add(trimmed);
        }
      }
      if (entry?.model?.trim()) {
        modelSet.add(entry.model.trim());
      }
      if (isCurrent) {
        if (Array.isArray(availableModels)) {
          for (const m of availableModels) {
            const trimmed = String(m || "").trim();
            if (trimmed) modelSet.add(trimmed);
          }
        }
        if (config?.model?.trim()) {
          modelSet.add(config.model.trim());
        }
      }

      groupMap.set(pid, {
        providerId: pid,
        label:
          pid === "custom"
            ? t("settings.aiCopilot.presetCustom", "Custom / API")
            : preset.label,
        shortLabel: preset.shortLabel || preset.label,
        isCurrent,
        models: Array.from(modelSet),
      });
    };

    for (const [pid, entry] of Object.entries(profiles)) {
      if (!entry) continue;
      if (entry.baseUrl || entry.model || (Array.isArray(entry.models) && entry.models.length > 0)) {
        addGroup(pid, entry);
      }
    }

    if (!groupMap.has(activePid)) {
      addGroup(activePid, profiles[activePid] || null);
    }

    return Array.from(groupMap.values()).sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
  }, [config?.provider, config?.model, config?.providerProfiles, availableModels, t]);

  const approvalMode = config?.approvalMode || "auto";
  const approvalMeta = useMemo(() => {
    if (approvalMode === "turbo") {
      return {
        icon: "bolt",
        label: t("settings.aiCopilot.approvalModeTurbo", "Turbo"),
      };
    }
    if (approvalMode === "request") {
      return {
        icon: "gpp_maybe",
        label: t("settings.aiCopilot.approvalModeRequest", "Request"),
      };
    }
    return {
      icon: "verified_user",
      label: t("settings.aiCopilot.approvalModeAuto", "Auto"),
    };
  }, [approvalMode, t]);

  const approvalOptions = useMemo(
    () => [
      {
        id: "request",
        icon: "gpp_maybe",
        label: t("settings.aiCopilot.approvalModeRequest", "Request"),
        desc: t("aiCopilot.approvalRequestShort", "Pide confirmación siempre"),
      },
      {
        id: "auto",
        icon: "verified_user",
        label: t("settings.aiCopilot.approvalModeAuto", "Auto"),
        desc: t("aiCopilot.approvalAutoShort", "Lee libremente, pide permiso al escribir"),
      },
      {
        id: "turbo",
        icon: "bolt",
        label: t("settings.aiCopilot.approvalModeTurbo", "Turbo"),
        desc: t("aiCopilot.approvalTurboShort", "Ejecuta todas las acciones directo"),
      },
    ],
    [t]
  );

  const mentionCandidates = useMemo<MentionCandidate[]>(() => {
    if (openMenu !== "mention") return [];
    const query = mentionMatch?.query || "";
    const items: MentionCandidate[] = [];

    // 1. Recent messages & attachments from current channel
    const recentMsgs = roomContext?.getRecentMessages ? roomContext.getRecentMessages(25) : [];
    const reversed = Array.isArray(recentMsgs) ? [...recentMsgs].reverse() : [];
    for (const m of reversed) {
      if (!m || m.isSystemMessage) continue;
      const summary = summarizeMessageForAi(m, 140);
      if (!summary) continue;
      const att = extractAttachmentInfo(m);
      const searchStr = `${summary.author} ${summary.text} ${att?.fileName || ""}`.toLowerCase();
      if (query && !searchStr.includes(query)) continue;

      const blockedExternal = Boolean(
        att && !isLocal && att.authorId && att.authorId !== roomContext?.profile?.id
      );

      items.push({
        id: `msg:${m.id}`,
        group: att ? "attachment" : "message",
        icon: att
          ? String(att.fileType || "").startsWith("image/")
            ? "image"
            : "attach_file"
          : "chat_bubble_outline",
        label: att ? att.fileName : `${summary.author}: ${summary.text.slice(0, 48)}`,
        sublabel: att ? `${summary.author}` : null,
        blockedExternal,
        chip: {
          id: `msg:${m.id}`,
          type: att ? "attachment" : "message",
          messageId: m.id,
          channelId: roomContext?.channelId,
          authorId: m.authorId || null,
          label: att
            ? `${att.fileName} (${summary.author})`
            : `${summary.author}: ${summary.text.slice(0, 32)}`,
          summary: summarizeMessageForAi(m, 4000),
          attachment: att,
        },
      });
      if (items.length >= 8) break;
    }

    // 2. Channels in the same server (non-DM text & whiteboard)
    const extra = roomContext?.getMentionCandidates?.() || {};
    for (const ch of extra.channels || []) {
      const searchStr = `${ch.name} ${ch.type}`.toLowerCase();
      if (query && !searchStr.includes(query)) continue;
      items.push({
        id: `ch:${ch.id}`,
        group: "channel",
        icon: ch.type === "whiteboard" ? "draw" : "tag",
        label: `#${ch.name}`,
        sublabel: ch.type === "whiteboard" ? t("aiCopilot.whiteboardLabel", "Pizarra") : null,
        chip: {
          id: `ch:${ch.id}`,
          type: "channel",
          channelId: ch.id,
          channelType: ch.type,
          label: `#${ch.name}`,
        },
      });
    }

    // 3. Members in the room
    for (const mem of extra.members || []) {
      const searchStr = `${mem.nickname}`.toLowerCase();
      if (query && !searchStr.includes(query)) continue;
      items.push({
        id: `mem:${mem.id}`,
        group: "member",
        icon: "person",
        label: mem.nickname,
        sublabel: mem.rolesText || null,
        chip: {
          id: `mem:${mem.id}`,
          type: "member",
          memberId: mem.id,
          label: mem.nickname,
          roles: mem.rolesText || "",
        },
      });
    }

    return items.slice(0, 14);
  }, [openMenu, mentionMatch?.query, roomContext, isLocal, t]);

  const handleToggleModelMenu = () => {
    const next = openMenu === "model" ? null : "model";
    if (next === "model") {
      const rect = modelTriggerRef.current?.getBoundingClientRect();
      if (rect) {
        setModelMenuRect({
          top: rect.top,
          left: rect.left,
          right: rect.right,
          bottom: rect.bottom,
        });
      }
      if (availableModels.length === 0 && !isLoadingModels) {
        fetchAvailableModels();
      }
    }
    setOpenMenu(next);
  };

  const modelContextMenuItems = useMemo<ContextMenuActionItem[]>(() => {
    return providerModelGroups.map((group) => {
      const modelItems: ContextMenuActionItem[] =
        group.models.length === 0
          ? [
              {
                label:
                  isLoadingModels && group.isCurrent
                    ? t("aiCopilot.loadingModels", "Cargando modelos...")
                    : t("aiCopilot.noModelsFound", "Sin modelos detectados"),
                disabled: true,
                onClick: () => {},
              },
            ]
          : group.models.map((modelId) => {
              const selected = group.isCurrent && modelId === config?.model;
              return {
                label: modelId,
                active: selected,
                icon: selected ? <MaterialIcon name="check" size="sm" /> : null,
                onClick: () => switchProviderModel(group.providerId, modelId),
              };
            });

      return {
        label: group.label,
        active: group.isCurrent,
        submenuTitle: group.label,
        submenu: modelItems,
      };
    });
  }, [providerModelGroups, config?.model, isLoadingModels, switchProviderModel, t]);

  const activeSessionId = activeSessionByScope?.[scopeKey] || null;
  const rawMessages = useMemo(
    () => (activeSessionId && sessions?.[activeSessionId]?.messages) || [],
    [sessions, activeSessionId]
  );

  const messages = useMemo(
    () => rawMessages.filter((m) => m && m.role !== "tool"),
    [rawMessages]
  );

  const toolResultsByCallId = useMemo<
    Record<string, { status: string; result: unknown }>
  >(() => {
    const map: Record<string, { status: string; result: unknown }> = {};
    for (const m of rawMessages) {
      if (m && m.role === "tool" && m.toolCallId) {
        const parsed = safeParseArgs(m.content) as { rejected?: boolean } | null;
        map[m.toolCallId] = {
          status: parsed?.rejected ? "rejected" : "approved",
          result: parsed,
        };
      }
    }
    return map;
  }, [rawMessages]);

  const historySessions = useMemo(
    () =>
      Object.values(sessions || {})
        .filter((s) => s && Array.isArray(s.messages) && s.messages.length > 0)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    [sessions]
  );

  const isStreamingHere = isStreaming && Boolean(activeSessionId) && streamingSessionId === activeSessionId;
  const isConfigured = Boolean(config?.baseUrl?.trim() && config?.model?.trim());

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  };

  useEffect(() => {
    if (isNearBottomRef.current) {
      listEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages]);

  const handleTextChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setInputText(val);
    const match = getActiveMentionMatch(val, e.target.selectionStart);
    if (match) {
      setMentionMatch(match);
      setOpenMenu("mention");
    } else if (openMenu === "mention") {
      setMentionMatch(null);
      setOpenMenu(null);
    }
  };

  const handleSelectMention = (candidate: MentionCandidate) => {
    if (!candidate?.chip) return;
    addContextChip(scopeKey, candidate.chip);
    if (mentionMatch) {
      const nextVal =
        inputText.slice(0, mentionMatch.startIndex) +
        inputText.slice(mentionMatch.endIndex);
      setInputText(nextVal.replace(/^\s+/, ""));
    }
    setMentionMatch(null);
    setOpenMenu(null);
    textareaRef.current?.focus();
  };

  const handleSubmit = async (customPrompt: string | null = null) => {
    const text = typeof customPrompt === "string" ? customPrompt : inputText;
    if (!text.trim() || !isConfigured || isStreamingHere) return;
    if (typeof customPrompt !== "string") {
      setInputText("");
    }
    setMentionMatch(null);
    setOpenMenu(null);
    isNearBottomRef.current = true;
    await sendMessage({
      scopeKey,
      prompt: text,
      roomContext,
    });
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (openMenu === "mention" && mentionCandidates.length > 0) {
        handleSelectMention(mentionCandidates[0]);
        return;
      }
      handleSubmit();
    }
  };

  const quickPrompts = [
    t("aiCopilot.quickSummarize", "Resume lo último que se habló en este canal"),
    t("aiCopilot.quickReply", "Sugiéreme una respuesta breve y natural"),
    t("aiCopilot.quickTasks", "Extrae acuerdos o tareas pendientes del chat"),
  ];

  return (
    <div className="h-full w-full flex flex-col bg-onicord-base text-onicord-text relative overflow-hidden">
      {/* Header Bar (matched to ThreadSidePanel) */}
      <div
        ref={headerMenuRef}
        className="h-14 px-4 shrink-0 flex items-center justify-between gap-2 bg-onicord-base select-none relative z-30"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <MaterialIcon name="auto_awesome" size={20} className="text-onicord-accent shrink-0" />
          <div className="flex flex-col min-w-0">
            <h3 className="text-sm font-bold text-onicord-text truncate leading-snug">
              {t("aiCopilot.title", "Onicord Agent")}
            </h3>
            <span className="text-xs text-onicord-muted truncate font-mono">
              {activeModelLabel}
            </span>
          </div>
        </div>

        <Tooltip content={t("aiCopilot.historyBtn", "Historial de chats")} side="left">
          <button
            type="button"
            onClick={() => setOpenMenu((prev) => (prev === "history" ? null : "history"))}
            className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 transition-colors duration-fast cursor-pointer ${
              openMenu === "history"
                ? "bg-onicord-accent/15 text-onicord-accent"
                : "text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover"
            }`}
            aria-label={t("aiCopilot.historyBtn", "Historial de chats")}
          >
            <MaterialIcon name="history" size={18} />
          </button>
        </Tooltip>

        {openMenu === "history" && (
          <div className="absolute top-full right-3 mt-1.5 w-80 max-h-96 rounded-onicord-inner bg-onicord-base/95 backdrop-blur-onicord-popover border border-onicord-island shadow-2xl z-40 flex flex-col overflow-hidden onicord-animate-popup-in origin-top-right">
            <div className="px-3 py-2 border-b border-onicord-border flex items-center justify-between gap-2 shrink-0">
              <span className="text-2xs font-bold uppercase tracking-wider text-onicord-muted">
                {t("aiCopilot.historyTitle", "Historial de chats")}
              </span>
              <button
                type="button"
                onClick={() => {
                  startNewSession(scopeKey);
                  setOpenMenu(null);
                }}
                className="h-6 px-2 rounded-md bg-onicord-accent/15 hover:bg-onicord-accent/25 text-onicord-accent text-2xs font-semibold flex items-center gap-1 transition-colors duration-fast cursor-pointer shrink-0"
              >
                <MaterialIcon name="add" size={14} />
                <span>{t("aiCopilot.newChat", "Nuevo chat")}</span>
              </button>
            </div>

            <div className="p-1.5 overflow-y-auto minimal-scrollbar space-y-0.5">
              {historySessions.length === 0 ? (
                <div className="px-3 py-5 text-center text-xs text-onicord-muted">
                  {t("aiCopilot.historyEmpty", "Todavía no hay chats guardados")}
                </div>
              ) : (
                historySessions.map((session) => {
                  const isActive = session.id === activeSessionId;
                  const relTime = formatSessionTime(session.updatedAt, (k, d) => t(k, d));
                  const metaParts: string[] = [];
                  if (session.channelName) metaParts.push(`#${session.channelName}`);
                  if (relTime) metaParts.push(relTime);
                  const metaText = metaParts.join(" · ");

                  return (
                    <div
                      key={session.id}
                      className={`group flex items-center gap-1 rounded-lg transition-colors duration-fast ${
                        isActive
                          ? "bg-onicord-accent/15"
                          : "hover:bg-onicord-hover"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          selectSession(scopeKey, session.id);
                          setOpenMenu(null);
                        }}
                        className="flex-1 min-w-0 px-2.5 py-2 text-left cursor-pointer"
                      >
                        <div
                          className={`text-xs font-medium truncate ${
                            isActive ? "text-onicord-accent font-semibold" : "text-onicord-text"
                          }`}
                        >
                          {session.title || t("aiCopilot.newChat", "Nuevo chat")}
                        </div>
                        {metaText && (
                          <div className="text-2xs text-onicord-muted truncate mt-0.5">
                            {metaText}
                          </div>
                        )}
                      </button>

                      <Tooltip content={t("aiCopilot.deleteChat", "Eliminar chat")} side="left">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteSession(session.id);
                          }}
                          className="w-7 h-7 mr-1 rounded-md flex items-center justify-center shrink-0 text-onicord-muted opacity-0 group-hover:opacity-100 hover:text-onicord-danger hover:bg-onicord-danger/10 transition-all duration-fast cursor-pointer"
                          aria-label={t("aiCopilot.deleteChat", "Eliminar chat")}
                        >
                          <MaterialIcon name="delete_outline" size={15} />
                        </button>
                      </Tooltip>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Unconfigured Banner */}
      {!isConfigured && (
        <div className="mx-4 mt-4 p-4 rounded-onicord-inner bg-onicord-surface/80 border border-onicord-island space-y-3 shrink-0">
          <div className="flex items-start gap-2.5">
            <MaterialIcon name="info" size={18} className="text-onicord-accent shrink-0 mt-0.5" />
            <p className="text-xs text-onicord-text leading-relaxed">
              {t(
                "aiCopilot.unconfiguredDesc",
                "Configura la URL de tu servidor local (Ollama, LM Studio, llama.cpp) o API y elige un modelo para empezar."
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="onicord-btn-primary w-full"
          >
            {t("aiCopilot.goToSettings", "Configurar Onicord Agent")}
          </button>
        </div>
      )}

      {/* Scrollable Message Area (matched to ThreadSidePanel) */}
      <div className="flex-1 min-h-0 relative flex flex-col w-full">
        <div className="absolute top-0 left-0 right-0 h-4 bg-gradient-to-b from-onicord-base via-onicord-base/70 to-transparent pointer-events-none z-20" />

        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="w-full h-full overflow-y-auto minimal-scrollbar px-4 py-4 space-y-5 select-text relative"
        >
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-2 py-6 space-y-4">
              <div className="onicord-channel-welcome-icon !mb-0 text-onicord-accent">
                <MaterialIcon name="auto_awesome" size={28} />
              </div>
              <div className="space-y-1 max-w-xs">
                <p className="text-sm font-bold text-onicord-text">
                  {t("aiCopilot.emptyTitle", "Onicord Agent")}
                </p>
                <p className="text-xs text-onicord-muted leading-relaxed">
                  {t(
                    "aiCopilot.emptyDesc",
                    "Tu asistente privado en el canal. Usa @ para vincular mensajes, archivos o canales, o pídele ayuda con el chat y la pizarra."
                  )}
                </p>
              </div>

              {isConfigured && (
                <div className="w-full space-y-2 pt-1">
                  {quickPrompts.map((qp, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSubmit(qp)}
                      className="w-full text-left px-3.5 py-2.5 rounded-onicord-inner bg-onicord-surface/80 hover:bg-onicord-hover border border-onicord-border hover:border-onicord-accent/40 text-xs text-onicord-text transition-colors duration-fast cursor-pointer flex items-center gap-2.5"
                    >
                      <MaterialIcon name="bolt" size={16} className="text-onicord-accent shrink-0" />
                      <span className="truncate">{qp}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              if (isUser) {
                return (
                  <div key={msg.id} className="flex flex-col items-end">
                    <div className="max-w-[88%] px-3.5 py-2.5 rounded-2xl bg-onicord-accent/15 border border-onicord-accent/25 text-sm text-onicord-text">
                      {Array.isArray(msg.chips) && msg.chips.length > 0 && (
                        <div className="flex flex-wrap gap-1 mb-2">
                          {msg.chips.map((chip) => (
                            <span
                              key={chip.id}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-onicord-base/70 border border-onicord-border text-2xs text-onicord-muted max-w-full"
                            >
                              <MaterialIcon
                                name={
                                  chip.type === "channel"
                                    ? "tag"
                                    : chip.type === "attachment"
                                      ? "attach_file"
                                      : chip.type === "member"
                                        ? "person"
                                        : "chat_bubble_outline"
                                }
                                size={12}
                                className="text-onicord-accent shrink-0"
                              />
                              <span className="truncate">{chip.label}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {Array.isArray(msg.warnings) && msg.warnings.length > 0 && (
                        <div className="mb-2 space-y-1">
                          {msg.warnings.map((warn, wIdx) => (
                            <div
                              key={wIdx}
                              className="p-2 rounded-lg bg-onicord-warning/10 border border-onicord-warning/30 text-2xs text-onicord-warning flex items-start gap-1.5"
                            >
                              <MaterialIcon name="lock" size={13} className="shrink-0 mt-0.5" />
                              <span>{String(warn)}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      <FormattedContent text={msg.content} />
                    </div>
                  </div>
                );
              }

              const isThinkingNow =
                msg.status === "streaming" && !msg.content && !((msg.toolCalls?.length ?? 0) > 0);

              return (
                <div key={msg.id} className="w-full space-y-2.5 text-sm text-onicord-text">
                  {msg.reasoning ? (
                    <details className="group onicord-thinking-enter">
                      <summary className="list-none flex items-center gap-1.5 text-sm leading-[1.6] text-onicord-muted hover:text-onicord-text cursor-pointer select-none">
                        <span
                          className={
                            isThinkingNow
                              ? "font-medium onicord-thinking-shimmer"
                              : "font-medium"
                          }
                        >
                          {isThinkingNow
                            ? t("aiCopilot.thinking", "Pensando...")
                            : t("aiCopilot.reasoningLabel", "Razonamiento del modelo")}
                        </span>
                        <MaterialIcon
                          name="expand_more"
                          size={16}
                          className="opacity-70 transition-transform duration-fast group-open:rotate-180"
                        />
                      </summary>
                      <p className="mt-1.5 pl-3 border-l-2 border-onicord-border text-sm text-onicord-muted/90 whitespace-pre-wrap break-words leading-[1.6]">
                        {msg.reasoning}
                      </p>
                    </details>
                  ) : (
                    isThinkingNow && (
                      <div className="onicord-thinking-enter py-0.5">
                        <span className="text-sm leading-[1.6] font-medium onicord-thinking-shimmer">
                          {t("aiCopilot.thinking", "Pensando...")}
                        </span>
                      </div>
                    )
                  )}

                  {msg.content && <FormattedContent text={msg.content} />}

                  {Array.isArray(msg.toolCalls) &&
                    msg.toolCalls.map((tc) => (
                      <ToolCallCard
                        key={tc.id}
                        toolCall={tc}
                        approvalEntry={
                          (pendingApprovals[tc.id] ||
                            toolResultsByCallId[tc.id] || { status: "expired" }) as Parameters<
                            typeof ToolCallCard
                          >[0]["approvalEntry"]
                        }
                        roomContext={
                          roomContext as Parameters<typeof ToolCallCard>[0]["roomContext"]
                        }
                        onApprove={() =>
                          resolveToolApproval({
                            scopeKey,
                            toolCallId: tc.id,
                            approved: true,
                            roomContext,
                          })
                        }
                        onReject={() =>
                          resolveToolApproval({
                            scopeKey,
                            toolCallId: tc.id,
                            approved: false,
                            roomContext,
                          })
                        }
                      />
                    ))}

                  {msg.status === "error" && msg.error && (
                    <div className="p-2.5 rounded-onicord-button bg-onicord-danger/10 border border-onicord-danger/30 text-xs text-onicord-danger flex items-start gap-2">
                      <MaterialIcon name="error" size={16} className="shrink-0 mt-0.5" />
                      <span className="break-words">{msg.error}</span>
                    </div>
                  )}

                  {msg.status === "aborted" && (
                    <p className="text-xs text-onicord-muted italic">
                      {t("aiCopilot.aborted", "Generación detenida")}
                    </p>
                  )}
                </div>
              );
            })
          )}
          <div ref={listEndRef} />
        </div>

        <div className="absolute bottom-0 left-0 right-0 h-4 bg-gradient-to-t from-onicord-base via-onicord-base/70 to-transparent pointer-events-none z-20" />
      </div>

      {/* Footer Composer (2-row Antigravity-style bar in Onicord styling) */}
      <div ref={composerRef} className="px-2.5 pb-2.5 pt-1 shrink-0 bg-onicord-base">
        <div className="onicord-chat-input-bar focus-within:border-onicord-accent/50 transition-colors duration-fast px-3 py-3 gap-1.5 relative !overflow-visible">
          {/* Upward @ Mention Popover */}
          {openMenu === "mention" && (
            <div className="absolute bottom-full left-0 right-0 mb-2 max-h-64 rounded-onicord-inner bg-onicord-base/95 backdrop-blur-onicord-popover border border-onicord-island shadow-2xl z-30 flex flex-col overflow-hidden onicord-animate-popup-in origin-bottom">
              <div className="px-3 py-2 border-b border-onicord-border flex items-center justify-between">
                <span className="text-2xs font-bold uppercase tracking-wider text-onicord-muted">
                  {t("aiCopilot.mentionTitle", "Vincular contexto (@)")}
                </span>
                <span className="text-2xs text-onicord-muted font-mono">
                  @{mentionMatch?.query || ""}
                </span>
              </div>
              <div className="p-1.5 overflow-y-auto minimal-scrollbar space-y-0.5">
                {mentionCandidates.length === 0 ? (
                  <div className="px-2.5 py-2 text-xs text-onicord-muted">
                    {t("aiCopilot.mentionEmpty", "Sin coincidencias en este servidor")}
                  </div>
                ) : (
                  mentionCandidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => handleSelectMention(cand)}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-onicord-hover flex items-center justify-between gap-2 transition-colors duration-fast cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <MaterialIcon
                          name={cand.icon}
                          size={15}
                          className="text-onicord-accent shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs text-onicord-text truncate">{cand.label}</div>
                          {cand.sublabel && (
                            <div className="text-2xs text-onicord-muted truncate">{cand.sublabel}</div>
                          )}
                        </div>
                      </div>
                      {cand.blockedExternal && (
                        <Tooltip
                          content={t(
                            "aiCopilot.externalBlockedTooltip",
                            "Bloqueado en APIs externas (archivo de otro usuario)"
                          )}
                          side="left"
                        >
                          <MaterialIcon name="lock" size={14} className="text-onicord-warning shrink-0" />
                        </Tooltip>
                      )}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Attached context chips */}
          {activeChips.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pb-1">
              {activeChips.map((chip) => (
                <span
                  key={chip.id}
                  className="inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-lg bg-onicord-surface border border-onicord-border text-xs text-onicord-text max-w-full"
                >
                  <MaterialIcon
                    name={
                      chip.type === "channel"
                        ? "tag"
                        : chip.type === "attachment"
                          ? "attach_file"
                          : chip.type === "member"
                            ? "person"
                            : "chat_bubble_outline"
                    }
                    size={13}
                    className="text-onicord-accent shrink-0"
                  />
                  <span className="truncate max-w-[220px]">{chip.label}</span>
                  <button
                    type="button"
                    onClick={() => removeContextChip(scopeKey, chip.id)}
                    className="w-4 h-4 rounded-full flex items-center justify-center text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover cursor-pointer shrink-0"
                    aria-label={t("common.remove", "Quitar")}
                  >
                    <MaterialIcon name="close" size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={2}
            value={inputText}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setTextMenu({
                x: e.clientX,
                y: e.clientY,
                start: e.currentTarget.selectionStart,
                end: e.currentTarget.selectionEnd,
              });
            }}
            disabled={!isConfigured}
            placeholder={
              isConfigured
                ? t("aiCopilot.inputPlaceholder", "Pregúntale a Onicord Agent, usa @ para vincular...")
                : t("aiCopilot.inputDisabledPlaceholder", "Configura un modelo para escribir...")
            }
            className="w-full min-h-[36px] max-h-32 bg-transparent text-sm leading-5 text-onicord-text placeholder:text-onicord-muted outline-none resize-none minimal-scrollbar disabled:opacity-50"
          />

          {textMenu && (
            <ContextMenu
              x={textMenu.x}
              y={textMenu.y}
              zIndex="var(--z-popover, 50)"
              title={t("contextMenu.editOptions", "Opciones de edición")}
              items={buildInputContextMenuItems({
                t: (k, d) => t(k, d ?? k),
                data: { start: textMenu.start, end: textMenu.end },
                input: inputText,
                setInput: setInputText,
                inputRef: textareaRef,
                isTextarea: true,
              })}
              onClose={() => setTextMenu(null)}
            />
          )}

          <div className="flex items-center justify-between gap-1.5 pt-1">
            {/* Left controls: context toggle + @ trigger + model selector */}
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <Tooltip
                content={
                  includeChannelContext
                    ? `${t("aiCopilot.contextOn", "Contexto del canal activo")} (#${roomContext?.channelName || roomContext?.channelId || "general"})`
                    : t("aiCopilot.contextOff", "Sin contexto del canal")
                }
                side="top"
              >
                <button
                  type="button"
                  onClick={() => setIncludeChannelContext(!includeChannelContext)}
                  className={`h-7 w-7 rounded-lg flex items-center justify-center shrink-0 transition-colors duration-fast cursor-pointer ${
                    includeChannelContext
                      ? "bg-onicord-accent/15 text-onicord-accent hover:bg-onicord-accent/25"
                      : "text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover"
                  }`}
                  aria-label={
                    includeChannelContext
                      ? t("aiCopilot.contextOn", "Contexto del canal activo")
                      : t("aiCopilot.contextOff", "Sin contexto del canal")
                  }
                >
                  <MaterialIcon name="forum" size={16} />
                </button>
              </Tooltip>

              <Tooltip content={t("aiCopilot.mentionTitle", "Vincular contexto (@)")} side="top">
                <button
                  type="button"
                  onClick={() => {
                    setMentionMatch({ query: "", startIndex: inputText.length, endIndex: inputText.length });
                    setOpenMenu((prev) => (prev === "mention" ? null : "mention"));
                  }}
                  className={`h-7 w-7 rounded-lg flex items-center justify-center shrink-0 transition-colors duration-fast cursor-pointer ${
                    openMenu === "mention"
                      ? "bg-onicord-accent/15 text-onicord-accent"
                      : "text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover"
                  }`}
                  aria-label={t("aiCopilot.mentionTitle", "Vincular contexto (@)")}
                >
                  <MaterialIcon name="alternate_email" size={16} />
                </button>
              </Tooltip>

              <div className="relative min-w-0">
                <button
                  ref={modelTriggerRef}
                  type="button"
                  onClick={handleToggleModelMenu}
                  className="h-7 px-2 rounded-lg text-xs font-medium text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover transition-colors duration-fast cursor-pointer flex items-center gap-1 min-w-0 max-w-full"
                >
                  <span className="truncate font-mono">
                    {activeModelLabel}
                  </span>
                  <MaterialIcon name="expand_more" size={16} className="shrink-0 opacity-75" />
                </button>

                {openMenu === "model" && modelMenuRect && (
                  <ContextMenu
                    x={modelMenuRect.left}
                    y={modelMenuRect.top}
                    openUpward={true}
                    zIndex="var(--z-popover, 50)"
                    title={t("aiCopilot.selectModel", "Modelo")}
                    items={modelContextMenuItems}
                    className="w-60"
                    onClose={() => setOpenMenu(null)}
                  />
                )}
              </div>
            </div>

            {/* Right controls: approval mode selector + circular send/stop button */}
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenMenu((prev) => (prev === "approval" ? null : "approval"))}
                  className="h-7 px-2 rounded-lg text-xs font-medium text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover transition-colors duration-fast cursor-pointer flex items-center gap-1 shrink-0"
                >
                  <MaterialIcon name={approvalMeta.icon} size={15} className="text-onicord-accent shrink-0" />
                  <span>{approvalMeta.label}</span>
                  <MaterialIcon name="expand_more" size={16} className="opacity-75 shrink-0" />
                </button>

                {openMenu === "approval" && (
                  <div className="absolute bottom-full right-0 mb-2 w-56 rounded-onicord-inner bg-onicord-base/95 backdrop-blur-onicord-popover border border-onicord-island shadow-2xl z-30 p-1.5 space-y-0.5 onicord-animate-popup-in origin-bottom-right">
                    {approvalOptions.map((opt) => {
                      const active = approvalMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setApprovalMode(opt.id);
                            setOpenMenu(null);
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg text-left flex items-start justify-between gap-2 transition-colors duration-fast cursor-pointer ${
                            active
                              ? "bg-onicord-accent/15 text-onicord-text"
                              : "text-onicord-text hover:bg-onicord-hover"
                          }`}
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <MaterialIcon
                              name={opt.icon}
                              size={15}
                              className={`mt-0.5 shrink-0 ${active ? "text-onicord-accent" : "text-onicord-muted"}`}
                            />
                            <div className="min-w-0">
                              <div className={`text-xs font-semibold leading-tight ${active ? "text-onicord-accent" : "text-onicord-text"}`}>
                                {opt.label}
                              </div>
                              <div className="text-2xs text-onicord-muted leading-snug mt-0.5">
                                {opt.desc}
                              </div>
                            </div>
                          </div>
                          {active && (
                            <MaterialIcon name="check" size={14} className="text-onicord-accent shrink-0 mt-0.5" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {isStreamingHere ? (
                <Tooltip key="copilot-stop" content={t("aiCopilot.stopBtn", "Detener")} side="top">
                  <button
                    type="button"
                    onClick={abortStreaming}
                    className="h-8 w-8 rounded-full bg-onicord-danger/15 hover:bg-onicord-danger/25 border border-onicord-danger/40 text-onicord-danger flex items-center justify-center shrink-0 transition-colors duration-fast cursor-pointer active:scale-[0.96]"
                    aria-label={t("aiCopilot.stopBtn", "Detener")}
                  >
                    <MaterialIcon name="stop" size={18} />
                  </button>
                </Tooltip>
              ) : (
                <Tooltip key="copilot-send" content={t("aiCopilot.sendBtn", "Enviar")} side="top">
                  <button
                    type="button"
                    onClick={() => handleSubmit()}
                    disabled={!isConfigured || !inputText.trim()}
                    className="h-8 w-8 rounded-full bg-onicord-accent hover:opacity-90 text-onicord-on-accent flex items-center justify-center shrink-0 transition-all duration-fast cursor-pointer active:scale-[0.96] disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
                    aria-label={t("aiCopilot.sendBtn", "Enviar")}
                  >
                    <MaterialIcon name="arrow_upward" size={18} />
                  </button>
                </Tooltip>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

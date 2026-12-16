import { useState, useRef, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../../icons/MaterialIcon";
import Tooltip from "../../ui/Tooltip";
import { useAiCopilotStore, AI_PROVIDER_PRESETS } from "../../../stores/useAiCopilotStore";
import {
  isLocalEndpoint,
  summarizeMessageForAi,
  extractAttachmentInfo,
  SAFE_APP_SETTINGS_SCHEMA,
} from "../../../lib/aiCopilotTools";

function safeParseArgs(rawArgs) {
  if (rawArgs && typeof rawArgs === "object") return rawArgs;
  try {
    return JSON.parse(String(rawArgs || "{}"));
  } catch (_) {
    return {};
  }
}

function formatSessionTime(timestamp, t) {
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

function getActiveMentionMatch(text, cursorPos) {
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

function InlineFormattedText({ text }) {
  const parts = useMemo(() => {
    const raw = String(text || "");
    const tokens = [];
    const regex = /(\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|\*[^*\n]+\*|~~[^~\n]+~~|`[^`\n]+`)/g;
    let last = 0;
    let match;
    while ((match = regex.exec(raw)) !== null) {
      if (match.index > last) {
        tokens.push({ type: "plain", value: raw.slice(last, match.index) });
      }
      const token = match[0];
      if (token.startsWith("***") && token.endsWith("***") && token.length > 6) {
        tokens.push({ type: "bold_italic", value: token.slice(3, -3) });
      } else if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
        tokens.push({ type: "bold", value: token.slice(2, -2) });
      } else if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
        tokens.push({ type: "italic", value: token.slice(1, -1) });
      } else if (token.startsWith("~~") && token.endsWith("~~") && token.length > 4) {
        tokens.push({ type: "strike", value: token.slice(2, -2) });
      } else if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
        tokens.push({ type: "inlineCode", value: token.slice(1, -1) });
      } else {
        tokens.push({ type: "plain", value: token });
      }
      last = regex.lastIndex;
    }
    if (last < raw.length) {
      tokens.push({ type: "plain", value: raw.slice(last) });
    }
    return tokens;
  }, [text]);

  return (
    <>
      {parts.map((part, idx) => {
        if (part.type === "bold_italic") {
          return (
            <strong key={idx} className="font-semibold italic text-onicord-text">
              {part.value}
            </strong>
          );
        }
        if (part.type === "bold") {
          return (
            <strong key={idx} className="font-semibold text-onicord-text">
              {part.value}
            </strong>
          );
        }
        if (part.type === "italic") {
          return (
            <em key={idx} className="italic text-onicord-text">
              {part.value}
            </em>
          );
        }
        if (part.type === "strike") {
          return (
            <del key={idx} className="line-through text-onicord-muted">
              {part.value}
            </del>
          );
        }
        if (part.type === "inlineCode") {
          return (
            <code
              key={idx}
              className="px-1.5 py-0.5 rounded-md bg-onicord-surface border border-onicord-border font-mono text-xs text-onicord-text"
            >
              {part.value}
            </code>
          );
        }
        return <span key={idx}>{part.value}</span>;
      })}
    </>
  );
}

function CodeBlock({ lang, content }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText?.(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch (_) {}
  };

  return (
    <div className="rounded-onicord-inner bg-onicord-surface/85 border border-onicord-border overflow-hidden my-1">
      <div className="px-3 py-1.5 border-b border-onicord-border flex items-center justify-between gap-2 bg-onicord-base/40">
        <span className="text-2xs font-mono uppercase tracking-wider text-onicord-muted truncate">
          {lang || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="h-6 px-1.5 rounded-md flex items-center gap-1 text-2xs text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover transition-colors duration-fast cursor-pointer shrink-0"
          aria-label={t("common.copy", "Copiar")}
        >
          <MaterialIcon name={copied ? "check" : "content_copy"} size={13} className={copied ? "text-onicord-success" : ""} />
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-xs font-mono text-onicord-text whitespace-pre minimal-scrollbar">
        {content}
      </pre>
    </div>
  );
}

function FormattedContent({ text }) {
  const blocks = useMemo(() => {
    const raw = String(text || "");
    const parts = [];
    const codeFenceRegex = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g;
    let lastIndex = 0;
    let match;

    while ((match = codeFenceRegex.exec(raw)) !== null) {
      if (match.index > lastIndex) {
        const prose = raw.slice(lastIndex, match.index).replace(/^\n+|\n+$/g, "");
        if (prose) {
          parts.push({ type: "text", content: prose });
        }
      }
      parts.push({
        type: "code",
        lang: match[1] || "",
        content: match[2].replace(/\n$/, ""),
      });
      lastIndex = codeFenceRegex.lastIndex;
    }

    if (lastIndex < raw.length) {
      const prose = raw.slice(lastIndex).replace(/^\n+|\n+$/g, "");
      if (prose) {
        parts.push({ type: "text", content: prose });
      }
    }
    return parts;
  }, [text]);

  if (!text) return null;

  return (
    <div className="space-y-2.5 text-sm leading-[1.6] break-words text-onicord-text">
      {blocks.map((block, idx) =>
        block.type === "code" ? (
          <CodeBlock key={idx} lang={block.lang} content={block.content} />
        ) : (
          <p key={idx} className="whitespace-pre-wrap text-onicord-text">
            <InlineFormattedText text={block.content} />
          </p>
        )
      )}
    </div>
  );
}

function ToolCallCard({ toolCall, approvalEntry, roomContext, onApprove, onReject }) {
  const { t } = useTranslation();
  const args = useMemo(() => safeParseArgs(toolCall?.arguments), [toolCall?.arguments]);
  const status = approvalEntry?.status || "pending";

  let icon = "build";
  let label = toolCall?.name || "Tool";
  let summary = "";
  let isSensitive = false;
  let isDanger = false;

  if (toolCall?.name === "send_chat_message") {
    icon = "send";
    label = t("aiCopilot.tools.sendMessage", "Enviar mensaje al canal");
    summary = args.text || "";
  } else if (toolCall?.name === "react_to_message") {
    icon = "add_reaction";
    label = t("aiCopilot.tools.react", "Reaccionar a mensaje");
    summary = `${args.emoji || ""} (${args.messageId || ""})`;
  } else if (toolCall?.name === "read_channel_history") {
    icon = "history";
    label = t("aiCopilot.tools.readHistory", "Leer historial del canal");
    summary = args.limit ? `${args.limit}` : "";
  } else if (toolCall?.name === "inspect_message") {
    icon = "manage_search";
    label = t("aiCopilot.tools.inspectMessage", "Inspeccionar mensaje");
    summary = args.messageId || "";
  } else if (toolCall?.name === "get_room_members") {
    icon = "group";
    label = t("aiCopilot.tools.getMembers", "Consultar miembros de la sala");
  } else if (toolCall?.name === "get_room_overview") {
    icon = "dns";
    label = t("aiCopilot.tools.getOverview", "Consultar canales y addons");
  } else if (toolCall?.name === "invoke_addon_command") {
    icon = "extension";
    label = t("aiCopilot.tools.invokeAddon", "Ejecutar comando de addon");
    summary = `${args.command || ""} ${args.args || ""}`.trim();
  } else if (toolCall?.name === "whiteboard_read_elements") {
    icon = "draw";
    label = t("aiCopilot.tools.wbRead", "Leer pizarra");
  } else if (toolCall?.name === "whiteboard_create_diagram") {
    icon = "schema";
    label = t("aiCopilot.tools.wbCreate", "Dibujar diagrama en pizarra");
    const nodeLabels = Array.isArray(args.nodes)
      ? args.nodes.slice(0, 6).map((n) => n?.label || n?.id).join(", ")
      : "";
    const countText = `${Array.isArray(args.nodes) ? args.nodes.length : 0} nodos · ${Array.isArray(args.edges) ? args.edges.length : 0} conectores`;
    summary = nodeLabels ? `${countText}\n${nodeLabels}` : countText;
  } else if (toolCall?.name === "whiteboard_update_elements") {
    icon = "edit_note";
    label = t("aiCopilot.tools.wbUpdate", "Modificar elementos de pizarra");
    summary = `${Array.isArray(args.updates) ? args.updates.length : 0} edic. · ${Array.isArray(args.deleteIds) ? args.deleteIds.length : 0} elim.`;
  } else if (toolCall?.name === "whiteboard_clear") {
    icon = "delete_sweep";
    label = t("aiCopilot.tools.wbClear", "Limpiar toda la pizarra");
    summary = t("aiCopilot.tools.wbClearWarn", "Esta acción eliminará todos los elementos del lienzo actual.");
    isSensitive = true;
    isDanger = true;
  } else if (toolCall?.name === "get_safe_app_settings") {
    icon = "tune";
    label = t("aiCopilot.tools.getSettings", "Leer ajustes seguros");
  } else if (toolCall?.name === "update_app_setting") {
    icon = "admin_panel_settings";
    label = t("aiCopilot.tools.updateSetting", "Cambiar ajuste de Onicord");
    isSensitive = true;
    const spec = SAFE_APP_SETTINGS_SCHEMA[args.key];
    const currentSnapshot = roomContext?.settings?.getSafeSettingsSnapshot?.();
    const prevVal = currentSnapshot && args.key in currentSnapshot ? currentSnapshot[args.key] : "?";
    summary = `${spec?.label || args.key || ""}: ${String(prevVal)} → ${String(args.value)}`;
  } else if (toolCall?.name === "join_voice_channel") {
    icon = "volume_up";
    label = t("aiCopilot.tools.joinVoice", "Unirse a canal de voz");
    summary = args.channelName || args.channelId || "";
  } else if (toolCall?.name === "leave_voice_channel") {
    icon = "call_end";
    label = t("aiCopilot.tools.leaveVoice", "Salir del canal de voz");
  } else if (toolCall?.name === "switch_channel") {
    icon = "tag";
    label = t("aiCopilot.tools.switchChannel", "Cambiar de canal");
    summary = args.channelName || args.channelId || "";
  } else if (toolCall?.name === "draft_chat_message") {
    icon = "edit";
    label = t("aiCopilot.tools.draftMessage", "Redactar borrador en el input");
    summary = args.title ? `${args.title}\n${args.text || ""}` : args.text || "";
  } else if (toolCall?.name === "get_drafted_message") {
    icon = "visibility";
    label = t("aiCopilot.tools.getDraft", "Leer borrador del input");
  } else if (toolCall?.name === "clear_drafted_message") {
    icon = "delete_sweep";
    label = t("aiCopilot.tools.clearDraft", "Eliminar borrador del input");
  } else if (toolCall?.name === "send_drafted_message") {
    icon = "send";
    label = t("aiCopilot.tools.sendDraft", "Enviar borrador del input");
  } else if (toolCall?.name === "read_thread_replies") {
    icon = "forum";
    label = t("aiCopilot.tools.readThread", "Leer respuestas del hilo");
    summary = args.parentMessageId || "";
  } else if (toolCall?.name === "reply_to_thread") {
    icon = "reply";
    label = t("aiCopilot.tools.replyThread", "Responder en hilo");
    summary = args.text || "";
  } else if (toolCall?.name === "create_forum_post") {
    icon = "post_add";
    label = t("aiCopilot.tools.createForumPost", "Crear publicación en foro");
    summary = `${args.title || ""}\n${args.body || ""}`.trim();
  } else if (toolCall?.name === "list_custom_emojis_and_stickers") {
    icon = "emoji_emotions";
    label = t("aiCopilot.tools.listEmojisStickers", "Consultar emojis y stickers");
    summary = args.query || "";
  } else if (toolCall?.name === "send_sticker") {
    icon = "sticky_note_2";
    label = t("aiCopilot.tools.sendSticker", "Enviar sticker");
    summary = args.stickerName || args.stickerId || "";
  } else if (toolCall?.name === "create_poll") {
    icon = "poll";
    label = t("aiCopilot.tools.createPoll", "Crear encuesta");
    summary = `${args.question || ""}${Array.isArray(args.options) ? `\n${args.options.join(" · ")}` : ""}`;
  } else if (toolCall?.name === "edit_own_message") {
    icon = "edit_note";
    label = t("aiCopilot.tools.editOwnMessage", "Editar mensaje propio");
    summary = args.newText || "";
  } else if (toolCall?.name === "delete_message") {
    icon = "delete";
    label = t("aiCopilot.tools.deleteMessage", "Eliminar mensaje");
    summary = args.messageId || "";
    isSensitive = true;
    isDanger = true;
  } else if (toolCall?.name === "toggle_pin_message") {
    icon = "push_pin";
    label = t("aiCopilot.tools.togglePin", "Fijar / desfijar mensaje");
    summary = args.messageId || "";
  }

  const isFailedOrBlocked = status === "approved" && approvalEntry?.result?.ok === false;

  return (
    <div
      className={`p-3 rounded-onicord-inner bg-onicord-surface/75 border space-y-2.5 ${
        isDanger ? "border-onicord-danger/40" : "border-onicord-island"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MaterialIcon
            name={icon}
            size={16}
            className={isDanger ? "text-onicord-danger shrink-0" : "text-onicord-accent shrink-0"}
          />
          <span className="text-xs font-semibold text-onicord-text truncate">{label}</span>
          {isSensitive && status === "pending" && (
            <span className="px-1.5 py-0.5 rounded bg-onicord-warning/15 text-onicord-warning border border-onicord-warning/30 text-2xs font-semibold shrink-0">
              {t("aiCopilot.tools.sensitiveBadge", "Confirmación")}
            </span>
          )}
        </div>

        {status === "approved" && !isFailedOrBlocked && (
          <span className="px-2 py-0.5 rounded-full bg-onicord-success/15 text-onicord-success border border-onicord-success/30 text-2xs font-semibold shrink-0">
            {t("aiCopilot.tools.executed", "Ejecutado")}
          </span>
        )}
        {isFailedOrBlocked && (
          <span className="px-2 py-0.5 rounded-full bg-onicord-danger/15 text-onicord-danger border border-onicord-danger/30 text-2xs font-semibold shrink-0">
            {approvalEntry?.result?.blocked
              ? t("aiCopilot.tools.denied", "Denegado")
              : t("aiCopilot.tools.failed", "Error")}
          </span>
        )}
        {status === "rejected" && (
          <span className="px-2 py-0.5 rounded-full bg-onicord-danger/15 text-onicord-danger border border-onicord-danger/30 text-2xs font-semibold shrink-0">
            {t("aiCopilot.tools.rejected", "Rechazado")}
          </span>
        )}
      </div>

      {summary && (
        <div
          className={`p-2.5 rounded-onicord-button border text-xs break-words whitespace-pre-wrap ${
            isDanger
              ? "bg-onicord-danger/10 border-onicord-danger/30 text-onicord-danger"
              : "bg-onicord-surface/60 border-onicord-border text-onicord-text"
          }`}
        >
          {summary}
        </div>
      )}

      {isFailedOrBlocked && approvalEntry?.result?.error && (
        <div className="p-2.5 rounded-onicord-button border bg-onicord-danger/10 border-onicord-danger/30 text-xs text-onicord-danger break-words">
          {approvalEntry.result.error}
        </div>
      )}

      {status === "pending" && (
        <div className="flex items-center justify-end gap-2 pt-0.5">
          <button
            type="button"
            onClick={onReject}
            className="onicord-btn-secondary-outline onicord-btn-sm !flex-none"
          >
            {t("aiCopilot.tools.rejectBtn", "Rechazar")}
          </button>
          <button
            type="button"
            onClick={onApprove}
            className={
              isDanger
                ? "onicord-btn-danger onicord-btn-sm gap-1.5"
                : "onicord-btn-primary onicord-btn-sm gap-1.5"
            }
          >
            <MaterialIcon name="check" size={15} />
            <span>{t("aiCopilot.tools.approveBtn", "Aprobar")}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default function AiCopilotSidePanel({
  scopeKey,
  roomContext,
  onOpenSettings,
}) {
  const { t } = useTranslation();
  const [inputText, setInputText] = useState("");
  const [openMenu, setOpenMenu] = useState(null); // "model" | "approval" | "mention" | "history" | null
  const [activeFlyoutProviderId, setActiveFlyoutProviderId] = useState(null);
  const [modelMenuRect, setModelMenuRect] = useState(null);
  const [mentionMatch, setMentionMatch] = useState(null);
  const listEndRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const headerMenuRef = useRef(null);
  const composerRef = useRef(null);
  const modelTriggerRef = useRef(null);
  const modelPortalRef = useRef(null);
  const textareaRef = useRef(null);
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
    if (openMenu !== "model") {
      setActiveFlyoutProviderId(null);
    }
    if (!openMenu) return;
    const handlePointerDown = (e) => {
      const inComposer = composerRef.current && composerRef.current.contains(e.target);
      const inHeader = headerMenuRef.current && headerMenuRef.current.contains(e.target);
      const inModelPortal = modelPortalRef.current && modelPortalRef.current.contains(e.target);
      if (!inComposer && !inHeader && !inModelPortal) {
        setOpenMenu(null);
      }
    };
    const handleEscape = (e) => {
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

  const providerModelGroups = useMemo(() => {
    const profiles = config?.providerProfiles || {};
    const activePid = config?.provider || "ollama";
    const groupMap = new Map();

    const addGroup = (pid, entry) => {
      const preset = AI_PROVIDER_PRESETS[pid] || AI_PROVIDER_PRESETS.custom;
      const isCurrent = pid === activePid;
      const modelSet = new Set();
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

  const mentionCandidates = useMemo(() => {
    if (openMenu !== "mention") return [];
    const query = mentionMatch?.query || "";
    const items = [];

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
      setActiveFlyoutProviderId(null);
      if (availableModels.length === 0 && !isLoadingModels) {
        fetchAvailableModels();
      }
    }
    setOpenMenu(next);
  };

  const activeFlyoutGroup = useMemo(
    () => providerModelGroups.find((g) => g.providerId === activeFlyoutProviderId) || null,
    [providerModelGroups, activeFlyoutProviderId]
  );

  const activeSessionId = activeSessionByScope?.[scopeKey] || null;
  const rawMessages = useMemo(
    () => (activeSessionId && sessions?.[activeSessionId]?.messages) || [],
    [sessions, activeSessionId]
  );

  const messages = useMemo(
    () => rawMessages.filter((m) => m && m.role !== "tool"),
    [rawMessages]
  );

  const toolResultsByCallId = useMemo(() => {
    const map = {};
    for (const m of rawMessages) {
      if (m && m.role === "tool" && m.toolCallId) {
        const parsed = safeParseArgs(m.content);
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

  const handleTextChange = (e) => {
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

  const handleSelectMention = (candidate) => {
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

  const handleSubmit = async (customPrompt = null) => {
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

  const handleKeyDown = (e) => {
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
                  const relTime = formatSessionTime(session.updatedAt, t);
                  const metaParts = [];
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
                              <span>{warn}</span>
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
                msg.status === "streaming" && !msg.content && !(msg.toolCalls?.length > 0);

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
                          pendingApprovals[tc.id] ||
                          toolResultsByCallId[tc.id] || { status: "expired" }
                        }
                        roomContext={roomContext}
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
            disabled={!isConfigured}
            placeholder={
              isConfigured
                ? t("aiCopilot.inputPlaceholder", "Pregúntale a Onicord Agent, usa @ para vincular...")
                : t("aiCopilot.inputDisabledPlaceholder", "Configura un modelo para escribir...")
            }
            className="w-full min-h-[36px] max-h-32 bg-transparent text-sm leading-5 text-onicord-text placeholder:text-onicord-muted outline-none resize-none minimal-scrollbar disabled:opacity-50"
          />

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

                {openMenu === "model" &&
                  modelMenuRect &&
                  typeof document !== "undefined" &&
                  createPortal(
                    (() => {
                      const mainWidth = 240;
                      const subWidth = 256;
                      const gap = 6;
                      const mainLeft = Math.max(
                        8,
                        Math.min(modelMenuRect.left, window.innerWidth - mainWidth - 8)
                      );
                      const mainBottom = Math.max(
                        8,
                        window.innerHeight - modelMenuRect.top + 8
                      );
                      const subLeft =
                        mainLeft - subWidth - gap >= 8
                          ? mainLeft - subWidth - gap
                          : Math.min(window.innerWidth - subWidth - 8, mainLeft + mainWidth + gap);

                      return (
                        <div ref={modelPortalRef}>
                          <div
                            style={{
                              position: "fixed",
                              bottom: `${mainBottom}px`,
                              left: `${mainLeft}px`,
                              width: `${mainWidth}px`,
                            }}
                            className="max-h-80 rounded-onicord-inner bg-onicord-base/95 backdrop-blur-onicord-popover border border-onicord-island shadow-2xl z-50 flex flex-col overflow-hidden onicord-animate-popup-in origin-bottom-left"
                          >
                            <div className="px-3 py-2 border-b border-onicord-border flex items-center justify-between gap-2 shrink-0">
                              <span className="text-2xs font-bold uppercase tracking-wider text-onicord-muted">
                                {t("aiCopilot.selectModel", "Modelo")}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  fetchAvailableModels(activeFlyoutProviderId || config?.provider)
                                }
                                disabled={isLoadingModels}
                                className="w-6 h-6 rounded-full flex items-center justify-center text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover transition-colors duration-fast cursor-pointer disabled:opacity-50"
                                aria-label={t("aiCopilot.refreshModels", "Actualizar modelos")}
                              >
                                <MaterialIcon
                                  name="refresh"
                                  size={14}
                                  className={isLoadingModels ? "animate-spin text-onicord-accent" : ""}
                                />
                              </button>
                            </div>

                            <div className="p-1.5 overflow-y-auto minimal-scrollbar space-y-0.5">
                              {providerModelGroups.map((group) => {
                                const isFlyoutOpen = activeFlyoutProviderId === group.providerId;
                                return (
                                  <button
                                    key={group.providerId}
                                    type="button"
                                    onMouseEnter={() => setActiveFlyoutProviderId(group.providerId)}
                                    onClick={() => setActiveFlyoutProviderId(group.providerId)}
                                    className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition-colors duration-fast cursor-pointer ${
                                      isFlyoutOpen
                                        ? "bg-onicord-hover text-onicord-text"
                                        : group.isCurrent
                                          ? "bg-onicord-accent/15 text-onicord-accent"
                                          : "text-onicord-text hover:bg-onicord-hover"
                                    }`}
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span
                                          className={`text-xs truncate ${
                                            group.isCurrent ? "font-semibold" : "font-medium"
                                          }`}
                                        >
                                          {group.label}
                                        </span>
                                      </div>
                                      {group.isCurrent && config?.model && (
                                        <div className="text-2xs text-onicord-muted font-mono truncate mt-0.5">
                                          {config.model}
                                        </div>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-1 shrink-0">
                                      {group.isCurrent && (
                                        <MaterialIcon
                                          name="check"
                                          size={14}
                                          className="text-onicord-accent"
                                        />
                                      )}
                                      <MaterialIcon
                                        name="chevron_right"
                                        size={15}
                                        className="text-onicord-muted"
                                      />
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {activeFlyoutGroup && (
                            <div
                              style={{
                                position: "fixed",
                                bottom: `${mainBottom}px`,
                                left: `${subLeft}px`,
                                width: `${subWidth}px`,
                              }}
                              className="max-h-80 rounded-onicord-inner bg-onicord-base/95 backdrop-blur-onicord-popover border border-onicord-island shadow-2xl z-50 flex flex-col overflow-hidden onicord-animate-popup-in"
                            >
                              <div className="px-3 py-2 border-b border-onicord-border flex items-center justify-between gap-2 shrink-0">
                                <span className="text-2xs font-bold uppercase tracking-wider text-onicord-muted truncate">
                                  {activeFlyoutGroup.label}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    fetchAvailableModels(activeFlyoutGroup.providerId);
                                  }}
                                  disabled={isLoadingModels}
                                  className="w-6 h-6 rounded-full flex items-center justify-center text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover transition-colors duration-fast cursor-pointer disabled:opacity-50 shrink-0"
                                  aria-label={t(
                                    "aiCopilot.refreshProviderModels",
                                    "Actualizar modelos del proveedor"
                                  )}
                                >
                                  <MaterialIcon
                                    name="refresh"
                                    size={14}
                                    className={isLoadingModels ? "animate-spin text-onicord-accent" : ""}
                                  />
                                </button>
                              </div>

                              <div className="p-1.5 overflow-y-auto minimal-scrollbar space-y-0.5">
                                {activeFlyoutGroup.models.length === 0 ? (
                                  <div className="px-2.5 py-2 text-xs text-onicord-muted flex items-center gap-2">
                                    {isLoadingModels && activeFlyoutGroup.isCurrent ? (
                                      <>
                                        <MaterialIcon
                                          name="sync"
                                          size={14}
                                          className="animate-spin text-onicord-accent"
                                        />
                                        <span>
                                          {t("aiCopilot.loadingModels", "Cargando modelos...")}
                                        </span>
                                      </>
                                    ) : (
                                      <span>
                                        {t("aiCopilot.noModelsFound", "Sin modelos detectados")}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  activeFlyoutGroup.models.map((modelId) => {
                                    const selected =
                                      activeFlyoutGroup.isCurrent && modelId === config?.model;
                                    return (
                                      <button
                                        key={`${activeFlyoutGroup.providerId}:${modelId}`}
                                        type="button"
                                        onClick={() => {
                                          switchProviderModel(
                                            activeFlyoutGroup.providerId,
                                            modelId
                                          );
                                          setOpenMenu(null);
                                        }}
                                        className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-mono flex items-center justify-between gap-2 transition-colors duration-fast cursor-pointer ${
                                          selected
                                            ? "bg-onicord-accent/15 text-onicord-accent font-semibold"
                                            : "text-onicord-text hover:bg-onicord-hover"
                                        }`}
                                      >
                                        <span className="truncate">{modelId}</span>
                                        {selected && (
                                          <MaterialIcon name="check" size={14} className="shrink-0" />
                                        )}
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })(),
                    document.body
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

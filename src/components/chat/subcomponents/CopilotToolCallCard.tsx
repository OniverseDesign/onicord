import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../../icons/MaterialIcon";
import { SAFE_APP_SETTINGS_SCHEMA } from "../../../lib/aiCopilotTools";
import { safeParseArgs } from "../../../lib/aiCopilotToolExecutor";

import type { TFunction } from "i18next";

interface ToolCallRoomContextLike {
  settings?: {
    getSafeSettingsSnapshot?: () => Record<string, unknown> | null | undefined;
  };
}

interface ToolCallSpec {
  icon: string;
  labelKey: string;
  fallback: string;
  isSensitive?: boolean;
  isDanger?: boolean;
  summary?: (
    args: Record<string, unknown>,
    ctx: { t: TFunction; roomContext?: ToolCallRoomContextLike | null }
  ) => string;
}

const TOOL_CARD_SPECS: Readonly<Record<string, ToolCallSpec>> = Object.freeze({
  send_chat_message: {
    icon: "send",
    labelKey: "aiCopilot.tools.sendMessage",
    fallback: "Enviar mensaje al canal",
    summary: (args) => String(args.text || ""),
  },
  react_to_message: {
    icon: "add_reaction",
    labelKey: "aiCopilot.tools.react",
    fallback: "Reaccionar a mensaje",
    summary: (args) => `${String(args.emoji || "")} (${String(args.messageId || "")})`,
  },
  read_channel_history: {
    icon: "history",
    labelKey: "aiCopilot.tools.readHistory",
    fallback: "Leer historial del canal",
    summary: (args) => (args.limit ? `${String(args.limit)}` : ""),
  },
  inspect_message: {
    icon: "manage_search",
    labelKey: "aiCopilot.tools.inspectMessage",
    fallback: "Inspeccionar mensaje",
    summary: (args) => String(args.messageId || ""),
  },
  get_room_members: {
    icon: "group",
    labelKey: "aiCopilot.tools.getMembers",
    fallback: "Consultar miembros de la sala",
  },
  get_room_overview: {
    icon: "dns",
    labelKey: "aiCopilot.tools.getOverview",
    fallback: "Consultar canales y addons",
  },
  invoke_addon_command: {
    icon: "extension",
    labelKey: "aiCopilot.tools.invokeAddon",
    fallback: "Ejecutar comando de addon",
    summary: (args) => `${String(args.command || "")} ${String(args.args || "")}`.trim(),
  },
  whiteboard_read_elements: {
    icon: "draw",
    labelKey: "aiCopilot.tools.wbRead",
    fallback: "Leer pizarra",
  },
  whiteboard_create_diagram: {
    icon: "schema",
    labelKey: "aiCopilot.tools.wbCreate",
    fallback: "Dibujar diagrama en pizarra",
    summary: (args) => {
      const nodeLabels = Array.isArray(args.nodes)
        ? (args.nodes as Array<{ label?: string; id?: string } | null>)
            .slice(0, 6)
            .map((n) => n?.label || n?.id)
            .join(", ")
        : "";
      const countText = `${Array.isArray(args.nodes) ? args.nodes.length : 0} nodos · ${Array.isArray(args.edges) ? args.edges.length : 0} conectores`;
      return nodeLabels ? `${countText}\n${nodeLabels}` : countText;
    },
  },
  whiteboard_update_elements: {
    icon: "edit_note",
    labelKey: "aiCopilot.tools.wbUpdate",
    fallback: "Modificar elementos de pizarra",
    summary: (args) =>
      `${Array.isArray(args.updates) ? args.updates.length : 0} edic. · ${Array.isArray(args.deleteIds) ? args.deleteIds.length : 0} elim.`,
  },
  whiteboard_clear: {
    icon: "delete_sweep",
    labelKey: "aiCopilot.tools.wbClear",
    fallback: "Limpiar toda la pizarra",
    isSensitive: true,
    isDanger: true,
    summary: (_args, { t }) =>
      t("aiCopilot.tools.wbClearWarn", "Esta acción eliminará todos los elementos del lienzo actual."),
  },
  get_safe_app_settings: {
    icon: "tune",
    labelKey: "aiCopilot.tools.getSettings",
    fallback: "Leer ajustes seguros",
  },
  update_app_setting: {
    icon: "admin_panel_settings",
    labelKey: "aiCopilot.tools.updateSetting",
    fallback: "Cambiar ajuste de Onicord",
    isSensitive: true,
    summary: (args, { roomContext }) => {
      const key = String(args.key || "");
      const spec = (SAFE_APP_SETTINGS_SCHEMA as Record<string, { label?: string } | undefined>)[key];
      const currentSnapshot = roomContext?.settings?.getSafeSettingsSnapshot?.();
      const prevVal = currentSnapshot && key in currentSnapshot ? currentSnapshot[key] : "?";
      return `${spec?.label || key}: ${String(prevVal)} → ${String(args.value)}`;
    },
  },
  join_voice_channel: {
    icon: "volume_up",
    labelKey: "aiCopilot.tools.joinVoice",
    fallback: "Unirse a canal de voz",
    summary: (args) => String(args.channelName || args.channelId || ""),
  },
  leave_voice_channel: {
    icon: "call_end",
    labelKey: "aiCopilot.tools.leaveVoice",
    fallback: "Salir del canal de voz",
  },
  switch_channel: {
    icon: "tag",
    labelKey: "aiCopilot.tools.switchChannel",
    fallback: "Cambiar de canal",
    summary: (args) => String(args.channelName || args.channelId || ""),
  },
  draft_chat_message: {
    icon: "edit",
    labelKey: "aiCopilot.tools.draftMessage",
    fallback: "Redactar borrador en el input",
    summary: (args) =>
      args.title ? `${String(args.title)}\n${String(args.text || "")}` : String(args.text || ""),
  },
  get_drafted_message: {
    icon: "visibility",
    labelKey: "aiCopilot.tools.getDraft",
    fallback: "Leer borrador del input",
  },
  clear_drafted_message: {
    icon: "delete_sweep",
    labelKey: "aiCopilot.tools.clearDraft",
    fallback: "Eliminar borrador del input",
  },
  send_drafted_message: {
    icon: "send",
    labelKey: "aiCopilot.tools.sendDraft",
    fallback: "Enviar borrador del input",
  },
  read_thread_replies: {
    icon: "forum",
    labelKey: "aiCopilot.tools.readThread",
    fallback: "Leer respuestas del hilo",
    summary: (args) => String(args.parentMessageId || ""),
  },
  reply_to_thread: {
    icon: "reply",
    labelKey: "aiCopilot.tools.replyThread",
    fallback: "Responder en hilo",
    summary: (args) => String(args.text || ""),
  },
  create_forum_post: {
    icon: "post_add",
    labelKey: "aiCopilot.tools.createForumPost",
    fallback: "Crear publicación en foro",
    summary: (args) => `${String(args.title || "")}\n${String(args.body || "")}`.trim(),
  },
  list_custom_emojis_and_stickers: {
    icon: "emoji_emotions",
    labelKey: "aiCopilot.tools.listEmojisStickers",
    fallback: "Consultar emojis y stickers",
    summary: (args) => String(args.query || ""),
  },
  send_sticker: {
    icon: "sticky_note_2",
    labelKey: "aiCopilot.tools.sendSticker",
    fallback: "Enviar sticker",
    summary: (args) => String(args.stickerName || args.stickerId || ""),
  },
  create_poll: {
    icon: "poll",
    labelKey: "aiCopilot.tools.createPoll",
    fallback: "Crear encuesta",
    summary: (args) =>
      `${String(args.question || "")}${Array.isArray(args.options) ? `\n${args.options.join(" · ")}` : ""}`,
  },
  edit_own_message: {
    icon: "edit_note",
    labelKey: "aiCopilot.tools.editOwnMessage",
    fallback: "Editar mensaje propio",
    summary: (args) => String(args.newText || ""),
  },
  delete_message: {
    icon: "delete",
    labelKey: "aiCopilot.tools.deleteMessage",
    fallback: "Eliminar mensaje",
    summary: (args) => String(args.messageId || ""),
    isSensitive: true,
    isDanger: true,
  },
  toggle_pin_message: {
    icon: "push_pin",
    labelKey: "aiCopilot.tools.togglePin",
    fallback: "Fijar / desfijar mensaje",
    summary: (args) => String(args.messageId || ""),
  },
});

export interface ToolCallCardProps {
  toolCall?: { name?: string; arguments?: unknown } | null;
  approvalEntry?: {
    status?: string;
    result?: { ok?: boolean; blocked?: boolean; error?: string };
  } | null;
  roomContext?: ToolCallRoomContextLike | null;
  onApprove?: () => void;
  onReject?: () => void;
}

export default function ToolCallCard({
  toolCall,
  approvalEntry,
  roomContext,
  onApprove,
  onReject,
}: ToolCallCardProps) {
  const { t } = useTranslation();
  const args = useMemo(() => safeParseArgs(toolCall?.arguments), [toolCall?.arguments]);
  const status = approvalEntry?.status || "pending";
  const spec =
    toolCall?.name && Object.prototype.hasOwnProperty.call(TOOL_CARD_SPECS, toolCall.name)
      ? TOOL_CARD_SPECS[toolCall.name]
      : null;

  const icon = spec?.icon || "build";
  const label = spec ? t(spec.labelKey, spec.fallback) : toolCall?.name || "Tool";
  const summary = spec?.summary ? spec.summary(args, { t, roomContext }) : "";
  const isSensitive = Boolean(spec?.isSensitive);
  const isDanger = Boolean(spec?.isDanger);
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

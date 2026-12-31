import React, { useMemo } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import SmartAnimatedImage from "../ui/SmartAnimatedImage";
import Heading from "../ui/Heading";
import Text from "../ui/Text";
import MessagePluginEmbed from "../chat/subcomponents/MessagePluginEmbed";
import MessageEmbedCard from "../chat/subcomponents/MessageEmbedCard";
import MessageTextContent from "../chat/subcomponents/MessageTextContent";
import MessageStickerContent from "../chat/subcomponents/MessageStickerContent";
import MessageWebhookEmbed from "../chat/subcomponents/MessageWebhookEmbed";
import { isInviteUrl } from "../../lib/inviteUtils";
import { cn } from "../../lib/cn";
import { useInternalClose } from "../../hooks/useAnimatedMount";

const URL_REGEX = /(https?:\/\/[^\s)]+)/;

interface MessageLike {
  id?: string;
  text?: string;
  timestamp?: number;
  linkUrl?: string | null;
  hidePreview?: boolean;
  suppressEmbeds?: boolean;
  embeds?: unknown[];
  [key: string]: unknown;
}

interface ProfileLike {
  id?: string;
  general?: {
    enableOpenGraph?: boolean;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

interface ServerLike {
  roles?: unknown[];
  [key: string]: unknown;
}

interface ParsedMessagePreview {
  textContent: string;
  isPluginEmbedPayload: boolean;
  isStickerPayload: boolean;
  isFilePayload: boolean;
  detectedUrl: string | null;
}

export interface DeleteMessageModalProps {
  message: MessageLike | null | undefined;
  authorName?: string;
  authorAvatar?: string | null;
  profile?: ProfileLike | null;
  peers?: unknown;
  server?: ServerLike | null;
  onClose: () => void;
  onConfirm: () => void;
}

/**
 * Unwraps raw message payload prefixes/JSON so the delete confirmation modal
 * renders the same visual cards and formatted content as the chat feed.
 */
function parseMessagePreview(
  message: MessageLike | null | undefined,
  profile: ProfileLike | null | undefined
): ParsedMessagePreview {
  let textContent = typeof message?.text === "string" ? message.text : "";

  if (textContent.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(textContent);
      if (parsed && typeof parsed === "object" && parsed.body !== undefined) {
        textContent = typeof parsed.body === "string" ? parsed.body : "";
      }
    } catch {
      // Not a wrapped JSON message object
    }
  }

  if (textContent.startsWith("[FORWARD_MESSAGE]:")) {
    try {
      const forwardPayload = JSON.parse(textContent.slice("[FORWARD_MESSAGE]:".length));
      if (forwardPayload && forwardPayload.text !== undefined) {
        textContent = typeof forwardPayload.text === "string" ? forwardPayload.text : "";
      }
    } catch {
      // Ignore malformed forward payload
    }
  }

  if (textContent.startsWith("[TTS_MESSAGE]:")) {
    textContent = textContent.slice("[TTS_MESSAGE]:".length);
  }

  const isPluginEmbedPayload = textContent.startsWith("[PLUGIN_EMBED]:");

  const isStickerPayload = (() => {
    const trimmed = textContent.trim();
    if (trimmed.startsWith('{"type":"sticker"')) return true;
    if (!trimmed.startsWith("{")) return false;
    try {
      const obj = JSON.parse(trimmed);
      if (obj?.type === "sticker") return true;
      if (typeof obj?.body === "string" && obj.body.trim().startsWith('{"type":"sticker"')) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  })();

  const isFilePayload = textContent.includes("[FILE_ATTACHMENT]:");
  if (isFilePayload) {
    textContent = textContent.split("[FILE_ATTACHMENT]:")[0].trim();
  }

  let linkUrlOverride = message?.linkUrl || null;
  if (textContent.includes("[LINK]:")) {
    const parts = textContent.split("[LINK]:");
    textContent = parts[0] ? parts[0].trim() : "";
    linkUrlOverride = parts[1] ? parts[1].trim() : linkUrlOverride;
  }

  const isOgEnabled = profile?.general?.enableOpenGraph ?? true;
  const rawDetectedUrl = linkUrlOverride || (textContent ? textContent.match(URL_REGEX)?.[0] : null);
  const isInvite = Boolean(rawDetectedUrl && isInviteUrl(rawDetectedUrl));
  const hasLink =
    Boolean(rawDetectedUrl) &&
    !isInvite &&
    isOgEnabled &&
    !isStickerPayload &&
    !isPluginEmbedPayload &&
    !message?.hidePreview &&
    !message?.suppressEmbeds;

  return {
    textContent,
    isPluginEmbedPayload,
    isStickerPayload,
    isFilePayload,
    detectedUrl: hasLink ? (rawDetectedUrl ?? null) : null,
  };
}

export default function DeleteMessageModal({
  message,
  authorName,
  authorAvatar,
  profile,
  peers,
  server,
  onClose,
  onConfirm,
}: DeleteMessageModalProps) {
  const { t } = useTranslation();
  const { isClosing, triggerClose } = useInternalClose(onClose, 140);

  const preview = useMemo(
    () => (message ? parseMessagePreview(message, profile) : null),
    [message, profile]
  );

  if (!message || !preview) return null;

  const timeStr = message.timestamp
    ? new Date(message.timestamp).toLocaleDateString("es", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }) +
      " " +
      new Date(message.timestamp).toLocaleTimeString("es", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  const hasEmbeds = Array.isArray(message.embeds) && message.embeds.length > 0;
  const { textContent, isPluginEmbedPayload, isStickerPayload, isFilePayload, detectedUrl } = preview;

  return createPortal(
    <div
      className={cn("onicord-modal-backdrop", isClosing && "onicord-animate-backdrop-out")}
      onClick={triggerClose}
    >
      <div
        className={cn(
          "onicord-modal-card-destructive !max-w-[520px] w-full max-h-[85vh] flex flex-col overflow-hidden",
          isClosing && "onicord-animate-modal-out"
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={triggerClose}
          className="onicord-icon-btn absolute right-5 top-5"
          aria-label={t("common.close", "Cerrar")}
        >
          <MaterialIcon name="close" size="base" />
        </button>

        <div className="pb-3 shrink-0">
          <Heading level={2} size="xl">
            {t("chat.deleteModalTitle", "Eliminar mensaje")}
          </Heading>
          <Text variant="sm" color="muted" className="mt-1 leading-normal">
            {t("chat.deleteModalConfirm", "¿Estás seguro de que deseas eliminar este mensaje? Esta acción no se puede deshacer.")}
          </Text>
        </div>

        <div className="space-y-4 flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Preview box */}
          <div className="onicord-modal-preview-box !items-start !justify-start gap-3.5 p-3.5 max-h-[340px] overflow-hidden shrink-0">
            <div className={`h-10 w-10 shrink-0 overflow-hidden rounded-full select-none ${authorAvatar ? "" : "bg-onicord-accent"}`}>
              {authorAvatar ? (
                <SmartAnimatedImage
                  src={authorAvatar}
                  alt=""
                  className="h-full w-full object-cover rounded-full"
                  isAvatar={true}
                />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-sm font-semibold text-onicord-surface">
                  {(authorName || "?").charAt(0).toUpperCase()}
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1 text-left flex flex-col max-h-[305px]">
              <div className="flex items-baseline gap-2 shrink-0">
                <Text as="span" variant="sm" weight="semibold" color="default" truncate>
                  {authorName}
                </Text>
                <Text as="time" variant="xs" color="muted" className="shrink-0">
                  {timeStr}
                </Text>
              </div>
              <div className="mt-1 overflow-y-auto max-h-[275px] pr-1.5 minimal-scrollbar break-words [overflow-wrap:anywhere] text-sm text-onicord-text leading-relaxed font-normal pointer-events-none select-none">
                {isPluginEmbedPayload ? (
                  <MessagePluginEmbed
                    rawText={textContent}
                    msgId={message.id}
                    profile={profile}
                    peers={peers}
                    server={server}
                  />
                ) : isStickerPayload ? (
                  <MessageStickerContent
                    rawText={textContent}
                    timestamp={message.timestamp}
                  />
                ) : textContent ? (
                  <MessageTextContent
                    textContent={textContent}
                    peers={peers as never}
                    profile={profile}
                    roles={(server?.roles || []) as never}
                  />
                ) : null}

                {detectedUrl && <MessageEmbedCard url={detectedUrl} />}

                {hasEmbeds && (
                  <MessageWebhookEmbed embeds={message.embeds as never} />
                )}

                {isFilePayload && !textContent && !hasEmbeds && (
                  <span>{t("chat.attachment", "Archivo adjunto")}</span>
                )}
              </div>
            </div>
          </div>

          {/* Consejo banner */}
          <div className="onicord-modal-warning-box shrink-0 text-left">
            <strong className="block text-onicord-success text-xs uppercase font-bold tracking-wider mb-1">
              {t("common.tip", "Consejo")}:
            </strong>
            <span className="text-xs leading-relaxed text-onicord-muted">
              {t(
                "chat.shiftDeleteTip",
                "Puedes mantener pulsado Shift al hacer clic en eliminar mensaje para omitir esta confirmación en el futuro."
              )}
            </span>
          </div>
        </div>

        <div className="pt-5 flex items-center justify-end gap-3 shrink-0">
          <button type="button" onClick={triggerClose} className="onicord-btn-secondary">
            {t("common.cancel", "Cancelar")}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="onicord-btn-destructive"
          >
            {t("common.delete", "Eliminar")}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

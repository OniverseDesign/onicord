import { memo, useState, useEffect, useMemo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { resolveAuthorDisplay, buildPeerLookup } from "../../lib/profileUtils";
import { resolveWelcomeMessageText } from "../../lib/welcomeUtils";
import EmojiPickerPopover from "../ui/EmojiPickerPopover";
import MaterialIcon from "../icons/MaterialIcon";
import IconEstrella from "../icons/Estrella.svg?react";

import MessageAvatar from "./subcomponents/MessageAvatar";
import MessageHeader, { formatTime, EphemeralCountdownBadge } from "./subcomponents/MessageHeader";
import MessageThreadBadge from "./subcomponents/MessageThreadBadge";
import MessageReactionsBar from "./subcomponents/MessageReactionsBar";
import MessageActionsHoverBar from "./subcomponents/MessageActionsHoverBar";
import MessageEmbedCard from "./subcomponents/MessageEmbedCard";
import MessageMediaAttachment from "./subcomponents/MessageMediaAttachment";
import MessageMediaGallery, { isImageFile } from "./subcomponents/MessageMediaGallery";
import MessageStickerContent from "./subcomponents/MessageStickerContent";
import MessagePluginEmbed from "./subcomponents/MessagePluginEmbed";
import MessageWebhookEmbed from "./subcomponents/MessageWebhookEmbed";
import MessageTextContent, { parseMessageText } from "./subcomponents/MessageTextContent";
import { isInviteUrl } from "../../lib/inviteUtils";

interface ChatAttachmentData {
  id?: string;
  name?: string;
  [key: string]: unknown;
}

interface ChatMessageUser {
  id?: string;
  nickname?: string;
  avatar?: string | null;
}

interface ChatReplyData {
  id?: string;
  authorId?: string;
  text?: string;
  [key: string]: unknown;
}

interface ChatMessageLike {
  id?: string;
  authorId?: string;
  userId?: string;
  authorNickname?: string;
  authorAvatar?: string | null;
  avatar?: string | null;
  complementName?: string;
  user?: ChatMessageUser;
  roomCode?: string;
  text?: string;
  rawText?: string;
  timestamp?: number;
  edited?: boolean;
  isForwarded?: boolean;
  isComplement?: boolean;
  isWebhook?: boolean;
  isEphemeral?: boolean;
  expiresAt?: number | null;
  isSystemMessage?: boolean;
  systemType?: string;
  systemData?: { nickname?: string; [key: string]: unknown };
  replyTo?: ChatReplyData | null;
  threadParentId?: string | null;
  linkUrl?: string | null;
  hidePreview?: boolean;
  suppressEmbeds?: boolean;
  embeds?: unknown[];
  reactions?: Record<string, string[]>;
  [key: string]: unknown;
}

interface ProfileLike {
  id?: string;
  userId?: string;
  _id?: string;
  nickname?: string;
  general?: { enableOpenGraph?: boolean; [key: string]: unknown };
  [key: string]: unknown;
}

interface RoleItem {
  id: string;
  name?: string;
  [key: string]: unknown;
}

interface ServerLike {
  id?: string;
  roomCode?: string;
  roles?: RoleItem[];
  userRoles?: Record<string, string | string[]>;
  [key: string]: unknown;
}

export interface ChatMessageItemProps {
  msg: ChatMessageLike | null | undefined;
  index?: number;
  messages?: ChatMessageLike[];
  allMessages?: ChatMessageLike[] | null;
  threadRepliesCount?: number;
  precomputedThreadParticipants?: unknown[];
  peersLookup?: unknown;
  showDivider?: boolean;
  isReplyPreview?: boolean;
  disableThreadAction?: boolean;
  profile?: ProfileLike | null;
  peers?: unknown[];
  server?: ServerLike | null;
  nameColor?: string | null;
  fileProgress?: Record<string, unknown>;
  onDownloadFile?: (...args: unknown[]) => void;
  onCancelDownload?: (...args: unknown[]) => void;
  onOpenDeleteModal?: (...args: unknown[]) => void;
  onContextMenu?: (...args: unknown[]) => void;
  onReplyClick?: (...args: unknown[]) => void;
  onShowAlert?: (title?: string, message?: string) => void;
  onOpenPreview?: (...args: unknown[]) => void;
  onToggleReaction?: (msgId: string | undefined, emoji: string) => void;
  onForwardClick?: (...args: unknown[]) => void;
  onOpenThread?: (msg: ChatMessageLike) => void;
  onJumpToMessage?: (targetChannelId: string | null, targetMsgId: string) => void;
  onPluginAction?: (...args: unknown[]) => void;
  searchQuery?: string;
}

const ChatMessageItem = memo(
  ({
    msg,
    index = 0,
    messages = [],
    allMessages = null,
    threadRepliesCount: passedThreadRepliesCount,
    precomputedThreadParticipants,
    peersLookup: passedPeersLookup,
    showDivider = false,
    isReplyPreview = false,
    disableThreadAction = false,
    profile,
    peers = [],
    server,
    nameColor,
    fileProgress = {},
    onDownloadFile = () => {},
    onCancelDownload = () => {},
    onOpenDeleteModal = () => {},
    onContextMenu = () => {},
    onReplyClick = () => {},
    onShowAlert = () => {},
    onOpenPreview = () => {},
    onToggleReaction = () => {},
    onForwardClick = () => {},
    onOpenThread = () => {},
    onJumpToMessage = () => {},
    onPluginAction = () => {},
    searchQuery = "",
  }: ChatMessageItemProps) => {
    const { t } = useTranslation();
    const [pickerTargetRect, setPickerTargetRect] = useState<DOMRect | null>(null);

    const isInvalidOrHiddenMusic =
      !msg ||
      typeof msg.text !== "string" ||
      msg.text.includes("[MUSIC_ACTION]:");

    const prevMsg = Array.isArray(messages) && index > 0 ? messages[index - 1] : null;

    const peersLookup = useMemo(
      () => passedPeersLookup || buildPeerLookup(peers as never),
      [passedPeersLookup, peers]
    );

    const safeMsg: ChatMessageLike = msg || {};

    let { nickname, avatar } = resolveAuthorDisplay(
      safeMsg.authorId,
      profile as never,
      peersLookup as never,
      safeMsg as never,
      server as never,
    );

    if (safeMsg.authorId === "onicord-bot") {
      nickname = "Onicord";
      avatar = "bot-star";
    }

    if (safeMsg.isComplement) {
      nickname = safeMsg.complementName || safeMsg.user?.nickname || "Complemento";
      avatar = safeMsg.authorAvatar || safeMsg.avatar || safeMsg.user?.avatar || null;
    }

    if (safeMsg.isWebhook) {
      nickname = safeMsg.authorNickname || "Webhook";
      avatar = safeMsg.authorAvatar || null;
    }
    const isMyMessage = Boolean(profile?.id && (safeMsg.authorId === profile.id || safeMsg.authorId === "self")) || safeMsg.authorId === "self";

    let isSameAuthor = false;
    if (prevMsg && msg) {
      const prevIsMe = Boolean(profile?.id && (prevMsg.authorId === profile.id || prevMsg.authorId === "self")) || prevMsg.authorId === "self";
      const currentIsMe = isMyMessage;

      // 1. Never group local user messages with messages from other peers
      if (prevIsMe === currentIsMe) {
        const prevIsComp = Boolean(prevMsg.isComplement || prevMsg.authorId === "onicord-bot" || prevMsg.isWebhook);
        const currentIsComp = Boolean(msg.isComplement || msg.authorId === "onicord-bot" || msg.isWebhook);

        // 2. Never group plugins/bots/webhooks with regular user messages
        if (prevIsComp === currentIsComp) {
          if (prevIsComp) {
            const prevCompName = prevMsg.complementName || prevMsg.authorNickname || "Complemento";
            const currentCompName = msg.complementName || msg.authorNickname || "Complemento";
            isSameAuthor = prevCompName === currentCompName;
          } else {
            const prevId = prevMsg.authorId || prevMsg.userId || prevMsg.user?.id;
            const currentId = msg.authorId || msg.userId || msg.user?.id;

            const bothHaveIds = Boolean(prevId && currentId && prevId !== "self" && currentId !== "self");
            const sameId = bothHaveIds && prevId === currentId;

            const prevDisplay = resolveAuthorDisplay(
              prevMsg.authorId,
              profile as never,
              peersLookup as never,
              prevMsg as never,
              server as never
            );
            const prevNick = prevDisplay.nickname;
            const currentNick = nickname;
            const sameNick = Boolean(prevNick && currentNick && prevNick === currentNick);

            if (sameId || sameNick || (prevIsMe && currentIsMe)) {
              isSameAuthor = true;
            }
          }
        }
      }
    }

    const isRecent =
      prevMsg && (safeMsg.timestamp ?? 0) - (prevMsg.timestamp ?? 0) < 5 * 60 * 1000;

    let textContent = safeMsg.text || "";
    let fileData: ChatAttachmentData | null = null;
    let replyToData: ChatReplyData | null = safeMsg.replyTo || null;
    let effectiveThreadParentId: string | null = safeMsg.threadParentId || null;
    let isEphemeral = Boolean(safeMsg.isEphemeral);
    let expiresAt: number | null = safeMsg.expiresAt || null;
    let isForwarded = false;
    let originChannelName: string | null = null;
    let originChannelId: string | null = null;
    let originalMessageId: string | null = null;

    if (
      safeMsg.text &&
      typeof safeMsg.text === "string" &&
      safeMsg.text.trim().startsWith("{")
    ) {
      try {
        const parsedReplyObj = JSON.parse(safeMsg.text);
        if (parsedReplyObj && typeof parsedReplyObj === "object") {
          if (parsedReplyObj.isEphemeral) isEphemeral = true;
          if (parsedReplyObj.expiresAt) expiresAt = parsedReplyObj.expiresAt;
          if (parsedReplyObj.body !== undefined) {
            textContent = parsedReplyObj.body;
            replyToData = parsedReplyObj.replyTo || replyToData;
            if (parsedReplyObj.threadParentId) {
              effectiveThreadParentId = parsedReplyObj.threadParentId;
            }
          }
        }
      } catch (e) {}
    } else if (
      safeMsg.rawText &&
      typeof safeMsg.rawText === "string" &&
      safeMsg.rawText.trim().startsWith("{")
    ) {
      try {
        const parsedReplyObj = JSON.parse(safeMsg.rawText);
        if (parsedReplyObj && typeof parsedReplyObj === "object") {
          if (parsedReplyObj.isEphemeral) isEphemeral = true;
          if (parsedReplyObj.expiresAt) expiresAt = parsedReplyObj.expiresAt;
          if (!replyToData && parsedReplyObj.replyTo) {
            replyToData = parsedReplyObj.replyTo;
          }
          if (parsedReplyObj.threadParentId) {
            effectiveThreadParentId = parsedReplyObj.threadParentId;
          }
        }
      } catch (e) {}
    }

    if (isEphemeral && !expiresAt && safeMsg.timestamp) {
      expiresAt = safeMsg.timestamp + 60000;
    }

    if (textContent && typeof textContent === "string" && textContent.startsWith("[FORWARD_MESSAGE]:")) {
      try {
        const forwardPayload = JSON.parse(textContent.replace("[FORWARD_MESSAGE]:", ""));
        if (forwardPayload && forwardPayload.text !== undefined) {
          isForwarded = true;
          originChannelName = forwardPayload.originChannelName || "canal";
          originChannelId = forwardPayload.originChannelId || null;
          originalMessageId = forwardPayload.originalMessageId || null;
          textContent = forwardPayload.text;
        }
      } catch (err) {
        console.error("Error parsing FORWARD_MESSAGE payload:", err);
      }
    }

    const isGrouped = Boolean(isSameAuthor && isRecent && !showDivider && !replyToData && !isForwarded && !isReplyPreview);

    const isHiddenLog =
      isInvalidOrHiddenMusic ||
      (typeof textContent === "string" &&
        (textContent.includes("[NUDGE_MESSAGE]") ||
          textContent.startsWith("[NUDGE_MESSAGE]")));

    const isStickerPayload = (() => {
      if (isHiddenLog || typeof textContent !== "string") return false;
      const trimmed = textContent.trim();
      if (trimmed.startsWith('{"type":"sticker"')) return true;
      try {
        const obj = JSON.parse(trimmed);
        if (obj?.type === "sticker") return true;
        if (typeof obj?.body === "string" && obj.body.trim().startsWith('{"type":"sticker"')) return true;
      } catch (_) {}
      return false;
    })();

    const isFilePayload = !isHiddenLog && typeof textContent === "string" && textContent.includes("[FILE_ATTACHMENT]:");
    const isTTSPayload = !isHiddenLog && typeof textContent === "string" && textContent.startsWith("[TTS_MESSAGE]:");
    const isPluginEmbedPayload = !isHiddenLog && typeof textContent === "string" && textContent.startsWith("[PLUGIN_EMBED]:");

    let ttsCleanText = textContent;
    if (isTTSPayload) {
      textContent = textContent.replace("[TTS_MESSAGE]:", "");
      ttsCleanText = textContent;
    }

    useEffect(() => {
      if (!isHiddenLog && isTTSPayload && ttsCleanText) {
        try {
          const ahora = Date.now();
          const edadDelMensaje = ahora - (safeMsg.timestamp ?? 0);

          if (edadDelMensaje > 4000) {
            console.log(
              `[Onicord TTS] Ignoring historical audio message: ID ${safeMsg.id}`,
            );
            return;
          }

          window.speechSynthesis.cancel();

          const fraseUnificada = `${nickname} dice: ${ttsCleanText}`;
          const utterance = new SpeechSynthesisUtterance(fraseUnificada);

          utterance.rate = 1.2;
          utterance.pitch = 1.2;
          utterance.lang = "es-AR";

          window.speechSynthesis.speak(utterance);
        } catch (audioErr) {
          console.error("Webkit SpeechSynthesis engine error:", audioErr);
        }
      }
    }, [isHiddenLog, safeMsg.id, isTTSPayload, ttsCleanText, nickname, safeMsg.timestamp]);

    const fullChannelMessages = allMessages || messages;

    const checkIsThreadReply = useCallback((m: ChatMessageLike | null | undefined) => {
      if (!m || !safeMsg?.id || m.id === safeMsg.id) return false;
      if (m.threadParentId === safeMsg.id) return true;
      if (typeof m.text === "string" && m.text.includes(safeMsg.id)) {
        if (m.text.includes(`"threadParentId":"${safeMsg.id}"`) || m.text.includes(`"threadParentId": "${safeMsg.id}"`)) {
          return true;
        }
        try {
          const parsed = JSON.parse(m.text);
          if (parsed?.threadParentId === safeMsg.id) return true;
          if (typeof parsed?.body === "string" && parsed.body.includes(safeMsg.id)) {
            const inner = JSON.parse(parsed.body);
            if (inner?.threadParentId === safeMsg.id) return true;
          }
        } catch (_) {}
      }
      return false;
    }, [safeMsg?.id]);

    const threadRepliesCount = useMemo(() => {
      if (isHiddenLog) return 0;
      if (passedThreadRepliesCount !== undefined) return passedThreadRepliesCount;
      if (!fullChannelMessages || !Array.isArray(fullChannelMessages) || isReplyPreview || disableThreadAction || !safeMsg?.id) return 0;
      return fullChannelMessages.filter(checkIsThreadReply).length;
    }, [isHiddenLog, passedThreadRepliesCount, fullChannelMessages, checkIsThreadReply, isReplyPreview, disableThreadAction, safeMsg?.id]);

    const threadParticipants = useMemo(() => {
      if (isHiddenLog || isReplyPreview || disableThreadAction || !safeMsg?.id) return [];
      if (Array.isArray(precomputedThreadParticipants)) return precomputedThreadParticipants;
      if (!fullChannelMessages || !Array.isArray(fullChannelMessages)) return [];
      const replies = fullChannelMessages.filter(checkIsThreadReply);

      const userMap = new Map<string, unknown>();
      replies.forEach((r) => {
        const key = r.authorId || "";
        if (!userMap.has(key)) {
          userMap.set(key, resolveAuthorDisplay(r.authorId, profile as never, peersLookup as never, r as never, server as never));
        }
      });

      return Array.from(userMap.values());
    }, [isHiddenLog, precomputedThreadParticipants, fullChannelMessages, checkIsThreadReply, isReplyPreview, disableThreadAction, profile, peersLookup, safeMsg?.id, server]);

    if (isHiddenLog || !msg) {
      return null;
    }

    const allAttachments: ChatAttachmentData[] = [];
    if (isFilePayload && textContent) {
      try {
        const parts = textContent.split("[FILE_ATTACHMENT]:");
        textContent = parts[0] ? parts[0].trim() : "";
        for (let i = 1; i < parts.length; i++) {
          try {
            const parsed = JSON.parse(parts[i]) as ChatAttachmentData | null;
            if (parsed) allAttachments.push(parsed);
          } catch {}
        }
        fileData = allAttachments[0] || null;
      } catch (e) {
        console.error("Error al desempaquetar mensaje unificado:", e);
      }
    }

    const imageAttachments = allAttachments.filter((att) => isImageFile(att.name));
    const otherAttachments = allAttachments.filter((att) => !isImageFile(att.name));

    let linkUrlOverride: string | null = msg.linkUrl || null;
    if (textContent && textContent.includes("[LINK]:")) {
      const parts = textContent.split("[LINK]:");
      textContent = parts[0] ? parts[0].trim() : "";
      linkUrlOverride = parts[1] ? parts[1].trim() : linkUrlOverride;
    }

    const isOgEnabled = profile?.general?.enableOpenGraph ?? true;
    const urlRegex = /(https?:\/\/[^\s)]+)/;
    const rawDetectedUrl = linkUrlOverride || (textContent ? textContent.match(urlRegex)?.[0] : null);
    const isInvite = Boolean(rawDetectedUrl && isInviteUrl(rawDetectedUrl));
    const hasLink =
      Boolean(rawDetectedUrl) &&
      !isInvite &&
      isOgEnabled &&
      !isStickerPayload &&
      !isPluginEmbedPayload &&
      !msg.hidePreview &&
      !msg.suppressEmbeds;
    const detectedUrl = hasLink ? rawDetectedUrl : null;

    const handleJumpToMessage = (targetId: string | undefined) => {
      if (!targetId) return;
      if (typeof onJumpToMessage === "function") {
        onJumpToMessage(null, targetId);
        return;
      }
      const el = document.getElementById(`msg-${targetId}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add(
          "bg-onicord-accent/10",
          "rounded-xl",
          "transition-all",
          "duration-relaxed",
        );
        setTimeout(() => {
          el.classList.remove("bg-onicord-accent/10", "rounded-xl");
        }, 2000);
      } else {
        onShowAlert?.(
          t("chat.messageNotFoundTitle"),
          t("chat.originalMessageNotFound"),
        );
      }
    };

    const targetOriginalMsg = replyToData
      ? fullChannelMessages?.find((m) => m.id === replyToData.id)
      : null;

    const fallbackForReply = {
      ...replyToData,
      ...(targetOriginalMsg
        ? {
            authorNickname:
              targetOriginalMsg.authorNickname ||
              targetOriginalMsg.complementName ||
              targetOriginalMsg.user?.nickname,
            authorAvatar:
              targetOriginalMsg.authorAvatar ||
              targetOriginalMsg.avatar ||
              targetOriginalMsg.user?.avatar,
            isComplement: targetOriginalMsg.isComplement,
            complementName: targetOriginalMsg.complementName,
          }
        : {}),
    };

    const usuarioCitado = replyToData
      ? resolveAuthorDisplay(
          replyToData.authorId,
          profile as never,
          peersLookup as never,
          fallbackForReply as never,
          server as never,
        )
      : { nickname: "Usuario", avatar: null, isComplement: false };

    const isMentioned = (() => {
      if (!textContent) return false;
      const textLower = textContent.toLowerCase();

      const myNick = (profile?.nickname || "").toLowerCase();
      if (myNick && textLower.includes(`@${myNick}`)) return true;

      const myUserIds = [profile?.id, profile?.userId, profile?._id].filter(
        (id): id is string => Boolean(id)
      );
      const myRoleIds: string[] = [];
      const userRolesObj = server?.userRoles || {};

      for (const uid of myUserIds) {
        const r = userRolesObj[uid];
        if (r) {
          if (Array.isArray(r)) {
            myRoleIds.push(...r);
          } else {
            myRoleIds.push(r);
          }
        }
      }

      const serverRoles = server?.roles || [];
      const myRoleNames = serverRoles
        .filter((role) => myRoleIds.some((id) => String(id) === String(role.id)))
        .map((role) => role.name?.toLowerCase())
        .filter(Boolean);

      return myRoleNames.some((rName) => rName && textLower.includes(`@${rName}`));
    })();

    const isWelcomeMessage = Boolean(
      msg.isSystemMessage && msg.systemType === "welcome"
    ) || (typeof textContent === "string" && textContent.startsWith("[SYSTEM_WELCOME]:"));

    if (isWelcomeMessage) {
      let welcomeData = msg.systemData || {};
      let welcomeText = textContent;
      if (typeof textContent === "string" && textContent.startsWith("[SYSTEM_WELCOME]:")) {
        try {
          const parsed = JSON.parse(textContent.replace("[SYSTEM_WELCOME]:", ""));
          welcomeData = parsed;
          welcomeText = parsed.text || parsed.message || "";
        } catch (_) {}
      }

      const resolvedWelcome = resolveWelcomeMessageText(welcomeText, welcomeData as never, server as never, t);
      welcomeText = resolvedWelcome.text;
      const displayNickname = resolvedWelcome.userNick || welcomeData.nickname || t("chat.newMember", "Nuevo Miembro");

      return (
        <div
          id={isReplyPreview ? undefined : `msg-${msg.id}`}
          className="flex items-center gap-3 px-4 py-2.5 my-1 mx-2 rounded-xl bg-onicord-accent/5 border border-onicord-accent/20 animate-fade-in text-left select-none group/welcome hover:bg-onicord-accent/10 transition-colors"
        >
          <div className="w-9 h-9 rounded-full bg-onicord-accent/20 border border-onicord-accent/40 flex items-center justify-center shrink-0 text-onicord-accent shadow-sm">
            <MaterialIcon name="celebration" size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="font-bold text-xs text-onicord-accent">
                {displayNickname}
              </span>
              <span className="px-1.5 py-0.2 rounded bg-onicord-accent/20 text-onicord-accent text-2xs font-bold tracking-wider uppercase">
                {t("chat.welcomeBadge", "Bienvenida")}
              </span>
              <span className="text-2xs text-onicord-muted ml-auto">
                {formatTime(msg.timestamp ?? Date.now())}
              </span>
            </div>
            <p className="text-xs text-onicord-text/90 mt-0.5 whitespace-pre-wrap font-medium">
              {welcomeText}
            </p>
          </div>
        </div>
      );
    }

    return (
      <div
        id={isReplyPreview ? undefined : `msg-${msg.id}`}
        className="flex flex-col w-full relative group/row transition-all duration-relaxed"
      >
        {replyToData && (
          <div
            onClick={() => handleJumpToMessage(replyToData.id)}
            className="flex items-center gap-2 ml-[110px] -mb-1 mt-1 pt-1 text-xs select-none opacity-85 hover:opacity-100 cursor-pointer transition-all animate-fade-in group/reply"
            title={t("chat.jumpToOriginal")}
          >
            <div className="w-8 h-3.5 border-l-2 border-t-2 border-onicord-accent rounded-tl-[6px] mt-3 shrink-0 ml-[-28px] mr-0.5 opacity-25 group-hover/reply:opacity-80 transition-opacity" />
            <div className="h-4 w-4 rounded-full bg-onicord-accent overflow-hidden shrink-0 flex items-center justify-center text-2xs font-bold text-onicord-on-accent">
              {usuarioCitado.avatar === "bot-star" ||
              (usuarioCitado.isComplement && !usuarioCitado.avatar) ? (
                <IconEstrella className="w-2.5 h-2.5 text-onicord-on-accent" />
              ) : usuarioCitado.avatar ? (
                <img
                  src={usuarioCitado.avatar}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span>
                  {(usuarioCitado.nickname || "?").charAt(0).toUpperCase()}
                </span>
              )}
            </div>
            <span className="onicord-mention">
              @{usuarioCitado.nickname}
            </span>
            <div className="text-onicord-muted/60 group-hover/reply:text-onicord-text truncate max-w-[550px] text-sm flex items-center gap-1 transition-colors">
              {replyToData.text?.includes("[FILE_ATTACHMENT]:") ? (
                <span className="italic flex items-center gap-1 text-sm opacity-80">
                  Archivo adjunto
                </span>
              ) : (
                <span className="truncate block">
                  {parseMessageText(
                    replyToData.text,
                    peers as never,
                    profile,
                    searchQuery,
                    true,
                    (server?.roles || []) as never,
                  )}
                </span>
              )}
            </div>
          </div>
        )}

        {isForwarded && !replyToData && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (originChannelId && originalMessageId) {
                onJumpToMessage?.(originChannelId, originalMessageId);
              }
            }}
            className={`flex items-center gap-2 ml-[110px] -mb-1 mt-1 pt-1 text-xs select-none opacity-85 hover:opacity-100 transition-all animate-fade-in group/forward ${
              originChannelId && originalMessageId ? "cursor-pointer" : ""
            }`}
            title={
              originChannelId && originalMessageId
                ? t("chat.jumpToOriginal", "Ir al mensaje original")
                : undefined
            }
          >
            <div className="w-8 h-3.5 border-l-2 border-t-2 border-onicord-accent rounded-tl-[6px] mt-3 shrink-0 ml-[-28px] mr-0.5 opacity-25 group-hover/forward:opacity-80 transition-opacity" />
            <span className="text-onicord-muted/70 group-hover/forward:text-onicord-muted text-sm font-medium">
              {t("chat.forwardedFromChannel", "Reenviado desde")}
            </span>
            <span className="onicord-mention flex items-center gap-0.5 text-sm font-semibold">
              <MaterialIcon name="tag" size={12} className="opacity-80" />
              {originChannelName}
            </span>
          </div>
        )}

        <div
          className={`onicord-message-row group relative transition-all duration-relaxed ${
            isGrouped ? "py-0.5" : "py-1 mt-2"
          } ${
            isMentioned
              ? "bg-onicord-accent/10 pl-3 pr-2 py-2 my-1"
              : ""
          }`}
          onContextMenu={(e) =>
            onContextMenu(e, msg, nickname, avatar, isMyMessage)
          }
        >
          {isGrouped ? (
            <div className="w-11 shrink-0 flex items-center justify-end select-none text-2xs text-onicord-muted font-medium pr-1">
              {isEphemeral && expiresAt ? (
                <EphemeralCountdownBadge expiresAt={expiresAt} compact />
              ) : (
                <span className="opacity-0 group-hover:opacity-60">
                  {formatTime(msg.timestamp ?? Date.now())}
                </span>
              )}
            </div>
          ) : (
            <MessageAvatar
              src={avatar}
              name={nickname}
              nameColor={nameColor}
              timestamp={msg.timestamp ?? Date.now()}
              isComplement={msg.isComplement}
            />
          )}

          <div className="min-w-0 flex-1 mt-0.5">
            {!isGrouped && (
              <MessageHeader
                nickname={nickname}
                nameColor={nameColor}
                isComplement={msg.isComplement}
                isWebhook={msg.isWebhook}
                timestamp={msg.timestamp ?? Date.now()}
                edited={msg.edited}
                isForwarded={msg.isForwarded}
                isEphemeral={isEphemeral}
                expiresAt={expiresAt}
              />
            )}

            {isPluginEmbedPayload ? (
              <MessagePluginEmbed
                rawText={textContent}
                msgId={msg.id}
                profile={profile}
                peers={peers}
                server={server}
                onPluginAction={onPluginAction}
              />
            ) : isStickerPayload ? (
              <MessageStickerContent
                rawText={textContent}
                timestamp={msg.timestamp ?? Date.now()}
              />
            ) : (
              <MessageTextContent
                textContent={textContent}
                peers={peers as never}
                profile={profile}
                searchQuery={searchQuery}
                roles={(server?.roles || []) as never}
                server={server as never}
                msg={msg as never}
              />
            )}

            {hasLink && detectedUrl && <MessageEmbedCard url={detectedUrl} />}

            {Array.isArray(msg.embeds) && msg.embeds.length > 0 && (
              <MessageWebhookEmbed embeds={msg.embeds as never} />
            )}

            {imageAttachments.length > 0 && (
              <div className="mb-2 max-w-2xl">
                <MessageMediaGallery
                  images={imageAttachments as never}
                  msg={msg as never}
                  isMyMessage={isMyMessage}
                  profile={profile as never}
                  fileProgress={fileProgress as never}
                  onDownloadFile={onDownloadFile}
                  onOpenPreview={onOpenPreview}
                />
              </div>
            )}

            {otherAttachments.map((otherAtt, attIdx) => (
              <MessageMediaAttachment
                key={otherAtt.id || attIdx}
                fileData={otherAtt as never}
                msg={msg}
                isMyMessage={isMyMessage}
                profile={profile as never}
                server={server}
                fileProgress={fileProgress as never}
                onDownloadFile={onDownloadFile}
                onCancelDownload={onCancelDownload}
                onOpenPreview={onOpenPreview}
                onShowAlert={onShowAlert}
              />
            ))}

            <MessageThreadBadge
              threadRepliesCount={threadRepliesCount}
              threadParticipants={threadParticipants as never}
              isReplyPreview={isReplyPreview}
              disableThreadAction={disableThreadAction}
              onOpenThread={() => onOpenThread?.(msg)}
            />

            <MessageReactionsBar
              reactions={msg.reactions}
              msgId={msg.id || ""}
              profile={profile}
              peers={peers as never}
              server={server}
              onToggleReaction={onToggleReaction}
              pickerTargetRect={pickerTargetRect}
              setPickerTargetRect={setPickerTargetRect}
            />
          </div>

          <MessageActionsHoverBar
            isReplyPreview={isReplyPreview}
            isMyMessage={isMyMessage}
            disableThreadAction={disableThreadAction}
            pickerTargetRect={pickerTargetRect}
            setPickerTargetRect={setPickerTargetRect}
            msg={msg as never}
            nickname={nickname}
            avatar={avatar}
            textContent={textContent}
            fileData={fileData}
            isStickerPayload={isStickerPayload}
            onReplyClick={onReplyClick as never}
            onForwardClick={onForwardClick as never}
            onOpenThread={onOpenThread as never}
            onOpenDeleteModal={onOpenDeleteModal as never}
          />
        </div>

        {pickerTargetRect && (
          <EmojiPickerPopover
            targetRect={pickerTargetRect}
            align="right-side"
            onSelectEmoji={(emoji) => onToggleReaction?.(msg.id, emoji)}
            onClose={() => setPickerTargetRect(null)}
          />
        )}
      </div>
    );
  },
);

ChatMessageItem.displayName = "ChatMessageItem";
export default ChatMessageItem;

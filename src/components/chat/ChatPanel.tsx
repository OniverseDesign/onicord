import {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  lazy,
  Suspense,
  type ChangeEvent,
  type ClipboardEvent,
  type ComponentProps,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useTranslation } from "react-i18next";
const DeleteMessageModal = lazy(() => import("../modals/DeleteMessageModal"));
import MaterialIcon from "../icons/MaterialIcon";
import ContextMenu from "../ui/ContextMenu";
import ConfirmDialogModal from "../modals/ConfirmDialogModal";
import { ONICORD_COMMANDS } from "../../lib/commands";
import { getSelectionCharacterOffsets, setSelectionOffsets, renderHTMLForInput, applyMarkdownFormat, extractTextFromInput, tryBuildMarkdownLinkFromPaste } from "../../lib/inputFormatter";
import { checkPermission, canSpeakInChannel } from "../../lib/permissionsHelper";
import { evaluateMessage } from "../../lib/automod/automodEngine";
import { copyTextToClipboard, readTextFromClipboard } from "../../lib/clipboard";
const ForwardMessageModal = lazy(() => import("../modals/ForwardMessageModal"));

const MediaPreviewModal = lazy(() => import("../modals/MediaPreviewModal"));
import { notificationManager } from "../../lib/notificationManager";
import { soundEngine } from "../../lib/soundEngine";
import { triggerServerFlameInteraction } from "../../lib/flameService";
import { getMediaUrl } from "../../lib/media";
import {
  extractImageAttachmentsFromMessage,
  resolveMessageImageLocalPath,
  applyServerProfileImageFromUrl,
} from "../../lib/profileUtils";

import { useChatMessages, normalizeChatMessage } from "../../hooks/useChatMessages";
import { useChatScroll } from "../../hooks/useChatScroll";
import ChatDropZone from "./subcomponents/ChatDropZone";
import ChatMessageList from "./subcomponents/ChatMessageList";
import ChatInputArea from "./subcomponents/ChatInputArea";
import { extractFirstPreviewableUrl } from "./subcomponents/ComposerLinkPreview";
import { useVoiceChannelInfo } from "../../context/VoiceContext";
import { useChatComposer } from "./composer/useChatComposer";
import { useQuickSuggestions } from "./composer/useQuickSuggestions";
import { buildInputContextMenuItems } from "../../lib/inputContextMenu";
import { replaceShortcodesInText } from "../../lib/emojiData";
import { useAiCopilotStore } from "../../stores/useAiCopilotStore";
import {
  getChannelLastRead,
  getStoredChannelUnreadCount,
  setChannelLastRead,
  computeFirstUnreadIndex,
} from "../../lib/unreadDividerUtils";
import { formatBytes } from "../../lib/media";

type ContextMenuEntry = ComponentProps<typeof ContextMenu>["items"][number];

interface ChannelLike {
  id: string;
  type?: string;
  name?: string;
  nsfw?: boolean;
  [key: string]: unknown;
}

interface AutomodSettingsLike {
  enabled?: boolean;
  [key: string]: unknown;
}

interface ServerLike {
  id?: string;
  code?: string;
  roomCode?: string;
  roomSecret?: string;
  name?: string;
  channels?: ChannelLike[];
  userRoles?: Record<string, string | string[]>;
  automodSettings?: AutomodSettingsLike | null;
  allowExecutableFiles?: boolean;
  enforceV2Encryption?: boolean;
  [key: string]: unknown;
}

interface ProfileLike {
  id?: string;
  nickname?: string;
  name?: string;
  avatar?: string | null;
  [key: string]: unknown;
}

interface PeerLike {
  id?: string;
  userId?: string;
  peerId?: string;
  nickname?: string;
  online?: boolean;
  protocolVersion?: number;
  [key: string]: unknown;
}

interface ChatMessageUser {
  nickname?: string;
  avatar?: string | null;
}

interface ChatMessageLike {
  id?: string;
  clientTempId?: string;
  authorId?: string;
  userId?: string;
  senderId?: string;
  senderName?: string;
  sender?: string;
  authorNickname?: string;
  authorAvatar?: string | null;
  avatar?: string | null;
  complementName?: string;
  isComplement?: boolean;
  text?: string;
  rawText?: string;
  content?: string;
  title?: string;
  tags?: string[];
  timestamp?: number;
  system?: boolean;
  edited?: boolean;
  threadParentId?: string | null;
  reactions?: Record<string, string[]>;
  user?: ChatMessageUser;
  [key: string]: unknown;
}

interface PendingFileEntry {
  id?: string;
  name?: string;
  size?: number;
  type?: string;
  path?: string | null;
  thumbnail?: string | null;
  fileObj?: File;
  previewUrl?: string | null;
  isNsfw?: boolean;
  isSpoiler?: boolean;
  [key: string]: unknown;
}

interface UnreadAnchorState {
  lastReadTimestamp: number;
  lastReadMessageId: string | null;
  unreadCount: number;
}

interface PreviewFileItem {
  localPath?: string;
  name?: string;
  size?: number;
  type?: string;
  initialTime?: number;
  [key: string]: unknown;
}

interface PreviewMediaState {
  isOpen: boolean;
  localPath?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  isImage?: boolean;
  isVideo?: boolean;
  initialTime?: number;
  filesList?: PreviewFileItem[];
  currentIndex?: number;
}

interface AlertModalState {
  isOpen: boolean;
  title: string;
  msg: string;
}

interface ExecSecurityModalState {
  isOpen: boolean;
  mode: "blocked" | "confirm";
  file: File | null;
  onConfirm: (() => void) | null;
}

interface MessageDeleteState {
  msg: ChatMessageLike;
  nickname?: string;
  avatar?: string | null;
}

interface ChatContextMenuState {
  type: "message" | "input" | "quick-suggestion" | string;
  x: number;
  y: number;
  title?: string;
  data?: unknown;
}

interface DmSecurityState {
  status?: string;
  supportsDmE2ee?: boolean;
  [key: string]: unknown;
}

interface ChatPanelProps {
  roomCode: string;
  channelId: string;
  channelName?: string;
  profile?: ProfileLike | null;
  peers?: PeerLike[];
  server?: ServerLike | null;
  onProfileChange?: (updated: unknown) => void;
  searchQuery?: string;
  tagFilter?: string | null;
  onSelectTag?: (tag: string | null) => void;
  onOpenThread?: (msg: ChatMessageLike) => void;
  onMessagesUpdate?: (messages: ChatMessageLike[]) => void;
  onPinnedChange?: (payload: { pinnedMessages: ChatMessageLike[]; unpin: (msgId: string) => void }) => void;
  onSelectChannel?: (channelId: string) => void;
  onToggleReactionReady?: (fn: (messageId: string, emoji: string, targetChannelId?: string) => void) => void;
  isForum?: boolean;
}

export default function ChatPanel({
  roomCode,
  channelId,
  channelName,
  profile,
  peers = [],
  server,
  onProfileChange,
  searchQuery = "",
  tagFilter = null,
  onSelectTag = () => {},
  onOpenThread,
  onMessagesUpdate,
  onPinnedChange,
  onSelectChannel,
  onToggleReactionReady,
  isForum: isForumProp,
}: ChatPanelProps) {
  const { t } = useTranslation();
  const tCompat = useCallback(
    (key: string, defaultValue?: string): string =>
      defaultValue !== undefined ? t(key, { defaultValue }) : t(key),
    [t],
  );
  const { inVoice } = useVoiceChannelInfo();
  const {
    input,
    setInput,
    selection,
    setSelection,
    isInputFocused,
    setIsInputFocused,
    showCommandsPopup,
    setShowCommandsPopup,
    showMentionsPopup,
    setShowMentionsPopup,
    emojiQuery,
    setEmojiQuery,
    stickersTargetRect,
    setStickersTargetRect,
    emojisTargetRect,
    setEmojisTargetRect,
    tyrannyInputRef,
    handleInputSelection,
    processComposerInput,
    handleSelectEmoji,
    applyFormatting,
  } = useChatComposer({ profile, peers });

  const [postTitle, setPostTitle] = useState("");

  const currentChannel = useMemo(
    () => server?.channels?.find((c) => c.id === channelId),
    [server?.channels, channelId],
  );
  const isForum = isForumProp !== undefined ? isForumProp : currentChannel?.type === "forum";

  const [visibleCount, setVisibleCount] = useState(40);
  const [unreadAnchor, setUnreadAnchor] = useState<UnreadAnchorState | null>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const messagesCountRef = useRef(0);
  const virtualizerRef = useRef<null>(null);
  const prevStreamLengthRef = useRef(0);

  useEffect(() => {
    setPostTitle("");
    prevStreamLengthRef.current = 0;
    const lastRead = getChannelLastRead(roomCode, channelId);
    const unreadCount = getStoredChannelUnreadCount(roomCode, channelId);
    if (lastRead || unreadCount > 0) {
      setUnreadAnchor({
        lastReadTimestamp: lastRead?.timestamp || 0,
        lastReadMessageId: lastRead?.messageId || null,
        unreadCount,
      });
    } else {
      setUnreadAnchor(null);
    }
    if (messagesCountRef.current !== undefined) {
      messagesCountRef.current = 0;
    }
    if (chatContainerRef.current) {
      if (isForum) {
        chatContainerRef.current.scrollTop = 0;
      } else {
        chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
      }
    }
  }, [roomCode, channelId, isForum]);

  // Hook for P2P messages and real-time synchronization
  const {
    messages,
    setMessages,
    loading,
    fileProgress,
    setFileProgress,
    pinnedMsgIds,
    setPinnedMsgIds,
    typingUsers,
    isNudging,
    mainStreamMessages,
  } = useChatMessages({
    roomCode,
    channelId,
    profile,
    server,
    searchQuery,
    onMessagesUpdate,
    messagesCountRef,
    setVisibleCount,
    bottomRef,
    chatContainerRef,
  });

  // Filter messages by tag in forum channels
  const filteredForumMessages = useMemo(() => {
    if (!tagFilter || !isForum) return mainStreamMessages;
    const cleanFilter = tagFilter.toLowerCase().trim();
    return mainStreamMessages.filter((msg) => {
      if (!msg) return false;
      if (
        Array.isArray(msg.tags) &&
        msg.tags.some((t) => String(t).toLowerCase() === cleanFilter)
      ) {
        return true;
      }
      const textToScan = `${msg.title || ""} ${msg.text || ""} ${msg.rawText || ""}`.toLowerCase();
      return textToScan.includes(`#${cleanFilter}`);
    });
  }, [mainStreamMessages, tagFilter, isForum]);

  // Hook for scrolling logic with incremental reverse pagination
  const {
    isScrollingUpLoading,
    showScrollBottom,
    scrollToBottom,
    scrollToTop,
    handleChatScroll,
    isAtBottomRef,
  } = useChatScroll({
    messages: isForum && tagFilter ? filteredForumMessages : mainStreamMessages,
    loading,
    visibleCount,
    setVisibleCount,
    chatContainerRef,
    bottomRef,
    messagesCountRef,
    virtualizerRef,
    isForum,
  });

  // Virtualized window: only render visible messages to prevent DOM saturation with large histories
  const visibleMainStreamMessages = useMemo(() => {
    const source = isForum && tagFilter ? filteredForumMessages : mainStreamMessages;
    if (isForum) {
      // In forum channels, newest posts appear at the top (sorted newest first)
      const sortedNewestFirst = [...source].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      if (searchQuery?.trim() || tagFilter || !visibleCount || sortedNewestFirst.length <= visibleCount) {
        return sortedNewestFirst;
      }
      return sortedNewestFirst.slice(0, visibleCount);
    }

    if (searchQuery?.trim() || tagFilter || !visibleCount || source.length <= visibleCount) {
      return source;
    }
    return source.slice(-visibleCount);
  }, [mainStreamMessages, filteredForumMessages, visibleCount, searchQuery, tagFilter, isForum]);

  // Persist last-read watermark and detect new incoming messages while scrolled up
  useEffect(() => {
    if (loading || isForum || !roomCode || !channelId) return;
    const len = mainStreamMessages.length;
    if (len === 0) {
      prevStreamLengthRef.current = 0;
      return;
    }
    const latestMsg = mainStreamMessages[len - 1];
    const prevLen = prevStreamLengthRef.current;

    if (prevLen > 0 && len > prevLen && !isAtBottomRef.current) {
      const prevLatest = mainStreamMessages[prevLen - 1];
      const hasNewOtherMsg = mainStreamMessages
        .slice(prevLen)
        .some((m) => m && m.authorId !== "self" && m.authorId !== profile?.id);
      if (hasNewOtherMsg) {
        setUnreadAnchor((prev) =>
          prev || {
            lastReadTimestamp: Number(prevLatest?.timestamp) || 0,
            lastReadMessageId: prevLatest?.id || prevLatest?.clientTempId || null,
            unreadCount: len - prevLen,
          }
        );
      }
    } else if (isAtBottomRef.current && latestMsg) {
      setChannelLastRead(roomCode, channelId, {
        timestamp: latestMsg.timestamp,
        messageId: latestMsg.id || latestMsg.clientTempId || null,
      });
    }

    prevStreamLengthRef.current = len;
  }, [loading, isForum, roomCode, channelId, mainStreamMessages, profile?.id, isAtBottomRef, showScrollBottom]);

  // Update persisted watermark when scrolling to bottom or pressing Escape to clear divider
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && unreadAnchor && roomCode && channelId) {
        const latestMsg = mainStreamMessages[mainStreamMessages.length - 1];
        if (latestMsg) {
          setChannelLastRead(roomCode, channelId, {
            timestamp: latestMsg.timestamp,
            messageId: latestMsg.id || latestMsg.clientTempId || null,
          });
        }
        setUnreadAnchor(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [unreadAnchor, roomCode, channelId, mainStreamMessages]);

  const firstUnreadIndex = useMemo(() => {
    if (isForum || !unreadAnchor) return -1;
    return computeFirstUnreadIndex(visibleMainStreamMessages, {
      ...unreadAnchor,
      currentUserId: profile?.id,
    });
  }, [isForum, unreadAnchor, visibleMainStreamMessages, profile?.id]);

  const [previewMedia, setPreviewMedia] = useState<PreviewMediaState>({
    isOpen: false,
    localPath: null,
    fileName: "",
    fileSize: 0,
    isImage: false,
    isVideo: false,
  });

  const handleOpenPreview = useCallback((data: Partial<PreviewMediaState>) => {
    setPreviewMedia({ isOpen: true, ...data });
  }, []);

  const handleShowAlert = useCallback((title: string, msg: string) => {
    setAlertModal({ isOpen: true, title, msg });
  }, []);

  const [alertModal, setAlertModal] = useState<AlertModalState>({
    isOpen: false,
    title: "",
    msg: "",
  });

  const [execSecurityModal, setExecSecurityModal] = useState<ExecSecurityModalState>({
    isOpen: false,
    mode: "blocked",
    file: null,
    onConfirm: null,
  });

  const {
    visibleSuggestions,
    pinSuggestion,
    unpinSuggestion,
    dismissSuggestion,
  } = useQuickSuggestions({
    roomCode,
    channelId,
    messages,
    profile,
    peers,
    isInputFocused,
    input,
  });

  const [sending, setSending] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isEphemeralMode, setIsEphemeralMode] = useState(false);
  const [dismissedLinkUrl, setDismissedLinkUrl] = useState<string | null>(null);
  const detectedLinkUrl = useMemo(() => extractFirstPreviewableUrl(input), [input]);
  const isLinkPreviewDismissed = Boolean(detectedLinkUrl && dismissedLinkUrl === detectedLinkUrl);

  useEffect(() => {
    if (!detectedLinkUrl || (dismissedLinkUrl && dismissedLinkUrl !== detectedLinkUrl)) {
      setDismissedLinkUrl(null);
    }
  }, [detectedLinkUrl, dismissedLinkUrl]);
  const [pendingFiles, setPendingFiles] = useState<PendingFileEntry[]>([]);
  const pendingFile = pendingFiles[0] || null;
  const previewUrl = pendingFiles[0]?.previewUrl || null;
  const setPendingFile = useCallback((file: PendingFileEntry | null) => {
    if (!file) {
      setPendingFiles((prev) => {
        prev.forEach((pf) => {
          if (pf.previewUrl) URL.revokeObjectURL(pf.previewUrl);
        });
        return [];
      });
    } else {
      setPendingFiles([file]);
    }
  }, []);
  const setPreviewUrl = useCallback(() => {}, []);

  const removePendingFile = useCallback((indexToRemove: number) => {
    setPendingFiles((prev) => {
      const target = prev[indexToRemove];
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((_, idx) => idx !== indexToRemove);
    });
  }, []);

  const clearPendingFiles = useCallback(() => {
    setPendingFiles((prev) => {
      prev.forEach((pf) => {
        if (pf.previewUrl) URL.revokeObjectURL(pf.previewUrl);
      });
      return [];
    });
  }, []);

  const togglePendingFileNsfw = useCallback((index: number) => {
    if (!currentChannel?.nsfw) {
      setAlertModal({
        isOpen: true,
        title: t("chat.nsfwNotAllowedTitle", "Contenido NSFW no permitido"),
        msg: t(
          "chat.nsfwNotAllowedInChannel",
          "Este canal no tiene permitido el envío de contenido NSFW. Actívalo en Ajustes del Servidor > Canales o desmarca la opción NSFW.",
        ),
      });
      return;
    }
    setPendingFiles((prev) =>
      prev.map((pf, idx) => (idx === index ? { ...pf, isNsfw: !pf.isNsfw } : pf)),
    );
  }, [currentChannel?.nsfw, t]);

  const togglePendingFileSpoiler = useCallback((index: number) => {
    setPendingFiles((prev) =>
      prev.map((pf, idx) => (idx === index ? { ...pf, isSpoiler: !pf.isSpoiler } : pf)),
    );
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [messageToDelete, setMessageToDelete] = useState<MessageDeleteState | null>(null);
  const [replyTarget, setReplyTarget] = useState<ChatMessageLike | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessageLike | null>(null);
  const [editInputText, setEditInputText] = useState("");
  const [forwardModalMsg, setForwardModalMsg] = useState<ChatMessageLike | null>(null);
  const [contextMenu, setContextMenu] = useState<ChatContextMenuState | null>(null);

  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const stickerButtonRef = useRef<HTMLButtonElement>(null);
  const focusTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSentTypingRef = useRef(0);

  useEffect(() => {
    if ((visibleSuggestions.length > 0 || replyTarget) && isAtBottomRef.current) {
      const timer = setTimeout(() => {
        scrollToBottom("smooth");
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [visibleSuggestions.length, replyTarget, scrollToBottom, isAtBottomRef]);

  const handleInputChange = (e: FormEvent<HTMLElement>) => {
    const rawVal = extractTextFromInput(e.currentTarget);
    const val = processComposerInput(rawVal);

    const partes = val.split(" ");
    const ultimaPalabra = partes[partes.length - 1] || "";

    if (ultimaPalabra.startsWith("@")) {
      setShowMentionsPopup(true);
      setShowCommandsPopup(false);
    } else if (val.startsWith("/")) {
      setShowCommandsPopup(true);
      setShowMentionsPopup(false);
    } else {
      setShowMentionsPopup(false);
      setShowCommandsPopup(false);
    }

    if (!val.trim()) return;

    const now = Date.now();
    if (now - lastSentTypingRef.current > 3000) {
      lastSentTypingRef.current = now;
      window.electronAPI?.sendTyping?.(channelId);
    }
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend(e);
      return;
    }

    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (key === "b") {
        e.preventDefault();
        applyFormatting("**", "**");
      } else if (key === "i") {
        e.preventDefault();
        applyFormatting("*", "*");
      } else if (key === "s" && e.shiftKey) {
        e.preventDefault();
        applyFormatting("~~", "~~");
      } else if (key === "e") {
        e.preventDefault();
        applyFormatting("`", "`");
      }
    }
  };

  const handleSend = async (e?: { preventDefault?: () => void }) => {
    e?.preventDefault?.();
    let text = input.trim();

    if (text.startsWith("/")) {
      const partes = text.split(" ");
      const comandoIdentificado = partes[0].toLowerCase();
      const argumentos = partes.slice(1);

      const comandoObjeto = ONICORD_COMMANDS[comandoIdentificado];

      if (comandoObjeto) {
        try {
          comandoObjeto.execute(argumentos, {
            setMessages: setMessages as never,
            injectSystemMessage: (txt: string) => {
              setMessages((prev) => [
                ...prev,
                {
                  id: `sys-${crypto.randomUUID().slice(0, 8)}`,
                  system: true,
                  text: txt,
                  timestamp: Date.now(),
                  authorId: "onicord-bot",
                  user: {
                    nickname: "Onicord",
                    avatar: "bot-star",
                  },
                },
              ]);
            },
            resetInputState: () => {
              setPendingFile(null);
              setReplyTarget(null);
            },
            sendP2PMessage: async (payloadRendicion: string) => {
              if (window.electronAPI?.sendChatMessage) {
                await window.electronAPI.sendChatMessage(
                  roomCode,
                  channelId,
                  payloadRendicion,
                );
                triggerServerFlameInteraction(profile, server, onProfileChange);
              }
            },
            fullInput: text,
          } as never);
        } catch (err) {
          console.error("Error al ejecutar comando interno:", err);
        } finally {
          setInput("");
          setReplyTarget(null);
          setEmojiQuery(null);
          focusTimeoutRef.current = setTimeout(() => {
            tyrannyInputRef.current?.focus();
          }, 50);
        }
        return;
      } else {
        if (window.electronAPI?.sendPluginCommand) {
          window.electronAPI.sendPluginCommand(roomCode, channelId, text);
          triggerServerFlameInteraction(profile, server, onProfileChange);
          setInput("");
          setReplyTarget(null);
          setEmojiQuery(null);
          return;
        }
      }
    }

    text = replaceShortcodesInText(text);

    const trimmedTitle = postTitle.trim();
    if ((!text && pendingFiles.length === 0 && !trimmedTitle) || sending) return;

    if (pendingFiles.some((pf) => pf.isNsfw) && !currentChannel?.nsfw) {
      setAlertModal({
        isOpen: true,
        title: t("chat.nsfwNotAllowedTitle", "Contenido NSFW no permitido"),
        msg: t(
          "chat.nsfwNotAllowedInChannel",
          "Este canal no tiene permitido el envío de contenido NSFW. Actívalo en Ajustes del Servidor > Canales o desmarca la opción NSFW.",
        ),
      });
      return;
    }

    if (text && server?.automodSettings?.enabled) {
      const selfId = profile?.id || null;
      const rawRoles = selfId ? server?.userRoles?.[selfId] : null;
      const selfRoleIds = rawRoles ? (Array.isArray(rawRoles) ? rawRoles : [rawRoles]) : [];
      const isSelfAdmin = selfId ? checkPermission(server, selfId, "admin") : false;
      const recentForSpam = (mainStreamMessages || []).slice(-15).map((m) => ({
        authorId: String(m.userId || m.senderId || "") || undefined,
        text: String(m.text || m.content || ""),
        timestamp: Number(m.timestamp) || 0,
      }));
      const automodEval = evaluateMessage({
        text,
        authorId: selfId,
        authorRoleIds: selfRoleIds,
        isAuthorAdmin: isSelfAdmin,
        channelId,
        automodSettings: server.automodSettings,
        recentMessages: recentForSpam,
      });
      const automodReason = automodEval.matched
        ? (automodEval.reasonKey ? t(automodEval.reasonKey, automodEval.reasonParams) : automodEval.reason)
        : "";
      if (automodEval.matched && automodEval.action === "delete") {
        setAlertModal({
          isOpen: true,
          title: t("chat.automodBlockedTitle", "Mensaje bloqueado por AutoMod"),
          msg: automodReason || t("chat.automodBlockedDesc", "Tu mensaje infringe las reglas de AutoMod del servidor."),
        });
        return;
      }
      if (automodEval.matched && automodEval.action === "warn") {
        setAlertModal({
          isOpen: true,
          title: t("chat.automodWarnTitle", "Advertencia de AutoMod"),
          msg: automodReason || t("chat.automodWarnDesc", "Tu mensaje disparó una advertencia de AutoMod."),
        });
      }
    }

    setSending(true);
    setInput("");
    setEmojiQuery(null);
    if (isForum) setPostTitle("");
    if (unreadAnchor && roomCode && channelId) {
      const latestMsg = mainStreamMessages[mainStreamMessages.length - 1];
      setChannelLastRead(roomCode, channelId, {
        timestamp: Math.max(Date.now(), Number(latestMsg?.timestamp) || 0),
        messageId: latestMsg?.id || latestMsg?.clientTempId || null,
      });
      setUnreadAnchor(null);
    }

    try {
      let replyData = null;
      if (replyTarget) {
        let cleanReplyText = replyTarget.text || "";
        if (typeof cleanReplyText === "string" && cleanReplyText.trim().startsWith("{")) {
          try {
            const parsed = JSON.parse(cleanReplyText);
            if (parsed && parsed.body !== undefined) {
              cleanReplyText = parsed.body;
            }
          } catch (e) {}
        }
        if (cleanReplyText.length > 200) {
          cleanReplyText = cleanReplyText.substring(0, 200) + "...";
        }
        const avatar = replyTarget.authorAvatar || replyTarget.avatar;
        const safeAvatar = (avatar && typeof avatar === "string" && avatar.startsWith("data:")) ? null : avatar;

        replyData = {
          id: replyTarget.id,
          authorId: replyTarget.authorId,
          text: cleanReplyText,
          authorNickname: replyTarget.authorNickname,
          authorAvatar: safeAvatar,
          isComplement: replyTarget.isComplement,
          complementName: replyTarget.complementName,
        };
      }

      // Extract hashtags from title and body
      const allText = `${trimmedTitle} ${text}`;
      const matches = allText.matchAll(/#([a-zA-Z0-9_\u00C0-\u017F]+)/g);
      const extractedTags = Array.from(new Set(Array.from(matches, (m) => m[1].toLowerCase())));
      const currentLinkUrl = extractFirstPreviewableUrl(text);
      const shouldSuppressEmbeds = Boolean(currentLinkUrl && dismissedLinkUrl === currentLinkUrl);
      const embedSuppressMeta = shouldSuppressEmbeds ? { suppressEmbeds: true } : null;
      if (shouldSuppressEmbeds) {
        setDismissedLinkUrl(null);
      }

      if (pendingFiles.length > 0) {
        const userText = text ? `${text} ` : "";
        const processedAttachments = [];

        for (const pf of pendingFiles) {
          let finalFileId = pf.id;
          let pfName = pf.name;
          let pfSize = pf.size;
          let pfThumb = pf.thumbnail || null;

          if (!finalFileId) {
            let meta: { id?: string; name?: string; size?: number; thumbnail?: string | null } | null | undefined;
            if (pf.path && window.electronAPI?.processDroppedMeta) {
              meta = (await window.electronAPI.processDroppedMeta(
                roomCode,
                pf.path,
                channelId,
              )) as { id?: string; name?: string; size?: number; thumbnail?: string | null } | null | undefined;
            } else if (
              pf.fileObj &&
              window.electronAPI?.uploadClipboardImage
            ) {
              const arrayBuffer = await pf.fileObj.arrayBuffer();
              meta = (await window.electronAPI.uploadClipboardImage(
                roomCode,
                arrayBuffer,
                channelId,
              )) as { id?: string; name?: string; size?: number; thumbnail?: string | null } | null | undefined;
            }

            if (meta) {
              finalFileId = meta.id;
              pfName = meta.name;
              pfSize = meta.size;
              if (meta.thumbnail) pfThumb = meta.thumbnail;
            }
          }

          if (finalFileId) {
            processedAttachments.push({
              id: finalFileId,
              name: pfName,
              size: pfSize,
              ...(pfThumb ? { thumbnail: pfThumb } : {}),
              ...(pf.isNsfw ? { isNsfw: true } : {}),
              ...(pf.isSpoiler ? { isSpoiler: true } : {}),
            });
          }
        }

        if (processedAttachments.length > 0) {
          const attachmentsPayload = processedAttachments
            .map((att) => `[FILE_ATTACHMENT]:${JSON.stringify(att)}`)
            .join("");
          const fileContent = `${userText}${attachmentsPayload}`;
          const ephemeralMeta = isEphemeralMode
            ? { isEphemeral: true, expiresAt: Date.now() + 60000 }
            : null;

          let payloadMensaje;
          if (isForum || trimmedTitle || extractedTags.length > 0) {
            payloadMensaje = JSON.stringify({
              title: trimmedTitle || undefined,
              body: fileContent,
              tags: extractedTags.length > 0 ? extractedTags : undefined,
              replyTo: replyData || undefined,
              ...(ephemeralMeta || {}),
              ...(embedSuppressMeta || {}),
            });
          } else {
            payloadMensaje =
              replyData || ephemeralMeta || embedSuppressMeta
                ? JSON.stringify({
                    body: fileContent,
                    ...(replyData ? { replyTo: replyData } : {}),
                    ...(ephemeralMeta || {}),
                    ...(embedSuppressMeta || {}),
                  })
                : fileContent;
          }

          await window.electronAPI?.sendChatMessage?.(
            roomCode,
            channelId,
            payloadMensaje,
            embedSuppressMeta as never,
          );
        }

        clearPendingFiles();
      } else {
        const ephemeralMeta = isEphemeralMode
          ? { isEphemeral: true, expiresAt: Date.now() + 60000 }
          : null;
        let payloadMensaje;
        if (isForum || trimmedTitle || extractedTags.length > 0) {
          payloadMensaje = JSON.stringify({
            title: trimmedTitle || undefined,
            body: text,
            tags: extractedTags.length > 0 ? extractedTags : undefined,
            replyTo: replyData || undefined,
            ...(ephemeralMeta || {}),
            ...(embedSuppressMeta || {}),
          });
        } else {
          payloadMensaje =
            replyData || ephemeralMeta || embedSuppressMeta
              ? JSON.stringify({
                  body: text,
                  ...(replyData ? { replyTo: replyData } : {}),
                  ...(ephemeralMeta || {}),
                  ...(embedSuppressMeta || {}),
                })
              : text;
        }

        const optimisticMsg = normalizeChatMessage({
          id: `opt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          roomCode,
          channelId,
          authorId: profile?.id || "self",
          authorNickname: profile?.nickname || "Yo",
          authorAvatar: profile?.avatar || null,
          title: trimmedTitle || undefined,
          tags: extractedTags.length > 0 ? extractedTags : undefined,
          text: payloadMensaje,
          rawText: payloadMensaje,
          replyTo: replyData,
          timestamp: Date.now(),
          isOptimistic: true,
          ...(ephemeralMeta || {}),
          ...(embedSuppressMeta || {}),
        });

        setMessages((prev) => [...prev, optimisticMsg as never]);
        setVisibleCount?.((v) => v + 1);
        requestAnimationFrame(() => {
          if (isForum) {
            scrollToTop("smooth");
          } else {
            scrollToBottom("smooth");
          }
        });

        await window.electronAPI?.sendChatMessage?.(
          roomCode,
          channelId,
          payloadMensaje,
          embedSuppressMeta as never,
        );
      }

      soundEngine.playCue("send");

      triggerServerFlameInteraction(profile, server, onProfileChange);
    } catch (err) {
      console.error("Error al enviar mensaje:", err);
      if (String(err instanceof Error ? err.message : err || "").includes("DM_PEER_KEY_REQUIRED")) {
        handleShowAlert(
          t("security.statusUnavailableTitle", "Clave aún no disponible"),
          t(
            "security.dmKeyRequiredBanner",
            "Debes coincidir en línea al menos una vez con este contacto para establecer cifrado E2EE par-a-par antes de enviar DMs."
          )
        );
      }
    } finally {
      setSending(false);
      setReplyTarget(null);
      focusTimeoutRef.current = setTimeout(() => {
        tyrannyInputRef.current?.focus();
      }, 50);
    }
  };

  useEffect(() => {
    const handleAgentDraft = (e: Event) => {
      const detail = (e as CustomEvent<{
        roomCode?: string;
        channelId?: string;
        text?: string;
        tags?: string[];
        mode?: string;
        title?: string;
        replyToMessageId?: string;
      } | undefined>).detail;
      if (!detail) return;
      if (detail.roomCode && roomCode && String(detail.roomCode) !== String(roomCode)) return;
      if (detail.channelId && detail.channelId !== channelId) return;

      const draftText = typeof detail.text === "string" ? detail.text : "";
      const tagsSuffix =
        isForum && Array.isArray(detail.tags) && detail.tags.length > 0
          ? detail.tags
              .map((tg) => `#${String(tg).replace(/^#+/, "").trim()}`)
              .filter(Boolean)
              .filter((hash) => !draftText.toLowerCase().includes(hash.toLowerCase()))
              .join(" ")
          : "";

      const fullDraft = tagsSuffix ? `${draftText}${draftText ? " " : ""}${tagsSuffix}` : draftText;

      if (detail.mode === "append") {
        setInput((prev) => {
          const base = String(prev || "");
          if (!base) return fullDraft;
          return `${base}${base.endsWith("\n") || base.endsWith(" ") ? "" : "\n"}${fullDraft}`;
        });
      } else {
        setInput(fullDraft);
      }

      if (isForum && typeof detail.title === "string") {
        setPostTitle(detail.title);
      }

      if (detail.replyToMessageId) {
        const targetMsg = (messages || []).find((m) => m && m.id === detail.replyToMessageId);
        if (targetMsg) {
          setReplyTarget(targetMsg);
        }
      }

      setTimeout(() => {
        tyrannyInputRef.current?.focus();
      }, 20);
    };

    const handleAgentDeleted = (e: Event) => {
      const detail = (e as CustomEvent<{
        roomCode?: string;
        channelId?: string;
        messageId?: string;
      } | undefined>).detail;
      if (!detail || !detail.messageId) return;
      if (detail.roomCode && roomCode && String(detail.roomCode) !== String(roomCode)) return;
      if (detail.channelId && detail.channelId !== channelId) return;
      setMessages((prev) => prev.filter((m) => m && m.id !== detail.messageId));
    };

    const handleAgentSendDraft = async (e: Event) => {
      const detail = (e as CustomEvent<{
        roomCode?: string;
        channelId?: string;
        resolve?: (res: unknown) => void;
      } | undefined>).detail;
      if (!detail) return;
      if (detail.roomCode && roomCode && String(detail.roomCode) !== String(roomCode)) return;
      if (detail.channelId && detail.channelId !== channelId) return;

      const hasContent = Boolean(input.trim() || postTitle.trim() || pendingFiles.length > 0);
      if (!hasContent) {
        detail.resolve?.({
          ok: false,
          error: "The channel input is empty; there is no draft to send.",
        });
        return;
      }

      try {
        await handleSend({ preventDefault: () => {} });
        detail.resolve?.({ ok: true, sent: true, channelId });
      } catch (err) {
        detail.resolve?.({
          ok: false,
          error: err instanceof Error ? err.message : "Failed to send drafted message.",
        });
      }
    };

    const handleAgentGetDraft = (e: Event) => {
      const detail = (e as CustomEvent<{
        roomCode?: string;
        channelId?: string;
        resolve?: (res: unknown) => void;
      } | undefined>).detail;
      if (!detail) return;
      if (detail.roomCode && roomCode && String(detail.roomCode) !== String(roomCode)) return;
      if (detail.channelId && detail.channelId !== channelId) return;

      const isEmpty = !(
        input.trim() ||
        postTitle.trim() ||
        pendingFiles.length > 0 ||
        replyTarget
      );

      detail.resolve?.({
        ok: true,
        channelId,
        isForum,
        isEmpty,
        text: input,
        title: isForum ? postTitle : undefined,
        replyTo: replyTarget
          ? {
              id: replyTarget.id,
              senderName: replyTarget.senderName || replyTarget.sender || undefined,
              text: String(replyTarget.text || "").slice(0, 120),
            }
          : null,
        pendingAttachmentsCount: pendingFiles.length,
      });
    };

    const handleAgentClearDraft = (e: Event) => {
      const detail = (e as CustomEvent<{
        roomCode?: string;
        channelId?: string;
        resolve?: (res: unknown) => void;
      } | undefined>).detail;
      if (!detail) return;
      if (detail.roomCode && roomCode && String(detail.roomCode) !== String(roomCode)) return;
      if (detail.channelId && detail.channelId !== channelId) return;

      const hadContent = Boolean(
        input.trim() || postTitle.trim() || pendingFiles.length > 0 || replyTarget
      );

      setInput("");
      if (isForum) {
        setPostTitle("");
      }
      setReplyTarget(null);
      clearPendingFiles();

      detail.resolve?.({
        ok: true,
        cleared: true,
        alreadyEmpty: !hadContent,
        channelId,
      });
    };

    window.addEventListener("onicord:agent-draft-input", handleAgentDraft);
    window.addEventListener("onicord:agent-deleted-message", handleAgentDeleted);
    window.addEventListener("onicord:agent-send-draft", handleAgentSendDraft);
    window.addEventListener("onicord:agent-get-draft", handleAgentGetDraft);
    window.addEventListener("onicord:agent-clear-draft", handleAgentClearDraft);
    return () => {
      window.removeEventListener("onicord:agent-draft-input", handleAgentDraft);
      window.removeEventListener("onicord:agent-deleted-message", handleAgentDeleted);
      window.removeEventListener("onicord:agent-send-draft", handleAgentSendDraft);
      window.removeEventListener("onicord:agent-get-draft", handleAgentGetDraft);
      window.removeEventListener("onicord:agent-clear-draft", handleAgentClearDraft);
    };
  }, [roomCode, channelId, isForum, messages, input, postTitle, pendingFiles, replyTarget, handleSend, setInput, setPostTitle, setReplyTarget, clearPendingFiles, setMessages, tyrannyInputRef]);

  const processSingleFile = async (file: File & { path?: string }): Promise<PendingFileEntry> => {
    let preview = null;
    if (file.type?.startsWith("image/") || file.type?.startsWith("video/")) {
      preview = URL.createObjectURL(file);
    }

    const realPath =
      file.path ||
      (window.electronAPI?.getNativePath
        ? await window.electronAPI.getNativePath(file)
        : null);

    return {
      path: realPath,
      name: file.name,
      size: file.size,
      type: file.type,
      fileObj: file,
      previewUrl: preview,
      isNsfw: false,
      isSpoiler: false,
    };
  };

  const handleFilesSelection = async (fileList: FileList | File[]) => {
    if (!fileList || fileList.length === 0) return;
    const filesArray = Array.from(fileList);

    const executableBlacklist = [
      ".exe", ".bat", ".cmd", ".ps1", ".vbs", ".js", ".cjs", ".mjs", ".sh", ".lnk", ".html"
    ];

    const safeFiles: PendingFileEntry[] = [];
    for (const file of filesArray) {
      const fileExt = "." + (file.name?.split(".").pop()?.toLowerCase() || "");
      const isExecutable = executableBlacklist.includes(fileExt);

      if (isExecutable) {
        const allowExec = server?.allowExecutableFiles ?? false;
        if (!allowExec) {
          setExecSecurityModal({
            isOpen: true,
            mode: "blocked",
            file,
            onConfirm: null,
          });
          continue;
        }
      }
      const processed = await processSingleFile(file);
      if (processed) safeFiles.push(processed);
    }

    if (safeFiles.length > 0) {
      setPendingFiles((prev) => [...prev, ...safeFiles]);
    }
  };

  const handleFileSelection = async (file: File | null | undefined) => {
    if (file) await handleFilesSelection([file]);
  };

  const handleDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    const hasFiles = Array.from(e.dataTransfer.types || []).includes("Files");
    if (!hasFiles) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: ReactDragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: ReactDragEvent<HTMLDivElement>) => {
    const hasFiles = Array.from(e.dataTransfer.types || []).includes("Files");
    if (!hasFiles) return;

    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = e.dataTransfer.files;
    if (!files || files.length === 0) return;

    soundEngine.playCue("drop");

    await handleFilesSelection(files);

    setTimeout(() => {
      tyrannyInputRef.current?.focus();
    }, 50);
  };

  const handlePaste = async (e: ClipboardEvent<HTMLDivElement>) => {
    const clipboardItems = e.clipboardData?.items;
    if (!clipboardItems) return;

    const filesToUpload: File[] = [];
    for (const item of Array.from(clipboardItems)) {
      if (item.type.indexOf("image") !== -1) {
        const fileBlob = item.getAsFile();
        if (fileBlob) filesToUpload.push(fileBlob);
      }
    }

    if (filesToUpload.length > 0) {
      e.preventDefault();
      await handleFilesSelection(filesToUpload);
    } else {
      e.preventDefault();
      const text = e.clipboardData.getData("text/plain");
      const el = tyrannyInputRef.current;
      const anchorNode = window.getSelection()?.anchorNode;
      if (el && anchorNode && el.contains(anchorNode)) {
        const { start, end } = getSelectionCharacterOffsets(el);
        const rawText = extractTextFromInput(el);
        const linked = tryBuildMarkdownLinkFromPaste(rawText, start, end, text);
        if (linked) {
          setInput(linked.newText);
          requestAnimationFrame(() => {
            if (tyrannyInputRef.current) {
              setSelectionOffsets(tyrannyInputRef.current, linked.caretPos, linked.caretPos);
            }
          });
          return;
        }
      }
      document.execCommand("insertText", false, text);
    }
  };

  const handleAttachFileClick = () => {
    if ((window as { __ONICORD_DEMO__?: unknown }).__ONICORD_DEMO__) return;
    fileInputRef.current?.click();
  };

  const handleFileInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      await handleFilesSelection(files);
      setTimeout(() => {
        tyrannyInputRef.current?.focus();
      }, 50);
    }
    e.target.value = "";
  };

  const handleDownloadFile = async (fileId: string, name: string, size: number) => {
    if (!window.electronAPI?.downloadFile) return;
    try {
      setFileProgress((prev) => ({
        ...prev,
        [fileId]: { progress: 0, done: false, error: undefined },
      }));
      await (window.electronAPI.downloadFile as (r: string, id: string, n: string, s: number) => Promise<unknown>)(roomCode, fileId, name, size);
    } catch (err) {
      setFileProgress((prev) => ({
        ...prev,
        [fileId]: { progress: 0, error: err instanceof Error ? err.message : String(err), done: false },
      }));
    }
  };

  const handleCancelDownload = useCallback((fileId: string) => {
    if (window.electronAPI?.cancelDownload) {
      window.electronAPI.cancelDownload(fileId);
    }
    setFileProgress((prev) => {
      const next = { ...prev };
      delete next[fileId];
      return next;
    });
  }, [setFileProgress]);

  const handleMessageContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLElement>, msg: ChatMessageLike, nickname?: string, avatar?: string | null, isMyMessage?: boolean) => {
      const esUnSticker = msg.text?.startsWith('{"type":"sticker"');

      const linkNode = e.target instanceof Element ? e.target.closest("a") : null;
      let clickedUrl: string | null = linkNode ? linkNode.href : null;

      if (!clickedUrl && msg.text && !esUnSticker) {
        const urlRegex = /(https?:\/\/[^\s]+)/;
        const match = msg.text.match(urlRegex);
        if (match) {
          clickedUrl = match[0];
        }
      }

      setContextMenu({
        type: "message",
        x: e.clientX,
        y: e.clientY,
        title: esUnSticker ? "Sticker Options" : `Message from ${nickname}`,
        data: { msg, isMyMessage, nickname, avatar, esUnSticker, clickedUrl }, 
      });
    },
    [],
  );

  const handleOpenDeleteModal = useCallback(
    (e: ReactMouseEvent<HTMLElement>, msg: ChatMessageLike, nickname?: string, avatar?: string | null) => {
      if (e.shiftKey) {
        if (msg.id) window.electronAPI?.deleteChatMessage?.(roomCode, channelId, msg.id);
        setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      } else {
        setMessageToDelete({ msg, nickname, avatar });
      }
    },
    [roomCode, channelId, setMessages],
  );

  const handleToggleReaction = useCallback(
    (messageId: string, emoji: string, targetChannelId: string = channelId) => {
      const myId = profile?.id || "self";
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== messageId) return msg;
          const currentReactions = msg.reactions ? { ...msg.reactions } : {};
          const userList = currentReactions[emoji] ? [...currentReactions[emoji]] : [];
          const idx = userList.indexOf(myId);
          if (idx >= 0) {
            userList.splice(idx, 1);
          } else {
            userList.push(myId);
          }
          if (userList.length === 0) {
            delete currentReactions[emoji];
          } else {
            currentReactions[emoji] = userList;
          }
          return { ...msg, reactions: currentReactions };
        })
      );

      soundEngine.playCue("reaction");

      if (window.electronAPI?.sendChatMessage) {
        window.electronAPI.sendChatMessage(
          roomCode,
          targetChannelId || channelId,
          `[REACTION_ACTION]:${JSON.stringify({ messageId, emoji, userId: myId })}`
        );
        triggerServerFlameInteraction(profile, server, onProfileChange);
      }
    },
    [profile, server, onProfileChange, roomCode, channelId, setMessages],
  );

  useEffect(() => {
    onToggleReactionReady?.(handleToggleReaction);
  }, [onToggleReactionReady, handleToggleReaction]);

  const handlePluginAction = useCallback(
    (msgId: string, pluginId: string, action: string, data: { pollId?: string; optionId?: string } | null | undefined) => {
      if (!msgId || !pluginId || !action || !data) return;

      const currentUserId = profile?.id || "self";
      const currentUserName = profile?.nickname || profile?.name || "Usuario";
      const currentUserAvatar = profile?.avatar || null;
      const safeAvatar =
        currentUserAvatar &&
        typeof currentUserAvatar === "string" &&
        currentUserAvatar.startsWith("data:")
          ? null
          : currentUserAvatar;

      const voterObj = {
        id: currentUserId,
        name: currentUserName,
        avatar: safeAvatar,
      };

      let flameTriggered = false;
      setMessages((prevMsgs) => {
        return prevMsgs.map((m) => {
          if (m.id !== msgId) return m;
          if (!m.text || !m.text.startsWith("[PLUGIN_EMBED]:")) return m;

          try {
            const jsonStr = m.text.substring("[PLUGIN_EMBED]:".length);
            const embedPayload = JSON.parse(jsonStr);

            if (embedPayload.type === "poll" && embedPayload.data) {
              const { pollId, optionId } = data;
              if (embedPayload.data.pollId !== pollId) return m;

              embedPayload.data.options = (embedPayload.data.options as Array<{ id?: string; voters?: Array<{ id?: string }> }>).map((opt) => {
                const filteredVoters = (opt.voters || []).filter(
                  (v) =>
                    v.id !== currentUserId &&
                    v.id !== profile?.id &&
                    v.id !== "self"
                );

                if (opt.id === optionId) {
                  filteredVoters.push(voterObj);
                }

                return { ...opt, voters: filteredVoters };
              });

              const updatedText = `[PLUGIN_EMBED]:${JSON.stringify(embedPayload)}`;

              if (window.electronAPI?.sendChatMessage) {
                const actionPayload = JSON.stringify({
                  pluginId,
                  action,
                  targetId: pollId,
                  data: { pollId, optionId, voter: voterObj },
                });
                window.electronAPI.sendChatMessage(
                  roomCode,
                  channelId,
                  `[PLUGIN_ACTION]:${actionPayload}`
                );
                if (!flameTriggered) {
                  flameTriggered = true;
                  queueMicrotask(() => {
                    triggerServerFlameInteraction(profile, server, onProfileChange);
                  });
                }
              }

              return { ...m, text: updatedText };
            }

            return m;
          } catch (err) {
            console.error("Error al ejecutar acción de plugin:", err);
            return m;
          }
        });
      });
    },
    [profile, server, onProfileChange, roomCode, channelId, setMessages]
  );

  const handleSaveEditMessage = useCallback(
    async (msgId: string, newText: string) => {
      if (!newText.trim() || !window.electronAPI?.sendChatMessage) return;
      try {
        const payload = `[EDIT_MESSAGE]:${JSON.stringify({ messageId: msgId, newText: newText.trim() })}`;
        await window.electronAPI.sendChatMessage(roomCode, channelId, payload);
        setMessages((prev) =>
          prev.map((m) => (m.id === msgId ? { ...m, text: newText.trim(), edited: true } : m))
        );
        setEditingMsg(null);
        setEditInputText("");
      } catch (err) {
        console.error("Error saving message edit:", err);
      }
    },
    [roomCode, channelId, setMessages]
  );

  const handleForwardMessageConfirm = useCallback(
    async (originalMsg: ChatMessageLike, targetChannelId: string) => {
      if (!originalMsg || !targetChannelId || !window.electronAPI?.sendChatMessage) return;
      try {
        let cleanText = originalMsg.text || "";
        let authorNickname = originalMsg.authorNickname || originalMsg.user?.nickname || "Usuario";
        let originChannelName = channelName || "general";
        let originChannelId = channelId || "general";
        let originalMessageId = originalMsg.id;

        if (typeof cleanText === "string" && cleanText.startsWith("[FORWARD_MESSAGE]:")) {
          try {
            const parsed = JSON.parse(cleanText.replace("[FORWARD_MESSAGE]:", ""));
            if (parsed && parsed.text !== undefined) {
              cleanText = parsed.text;
              if (parsed.authorNickname) authorNickname = parsed.authorNickname;
              if (parsed.originChannelName) originChannelName = parsed.originChannelName;
              if (parsed.originChannelId) originChannelId = parsed.originChannelId;
              if (parsed.originalMessageId) originalMessageId = parsed.originalMessageId;
            }
          } catch {}
        }

        const forwardedText = `[FORWARD_MESSAGE]:${JSON.stringify({
          authorNickname,
          originChannelName,
          originChannelId,
          originalMessageId,
          text: cleanText,
        })}`;
        await window.electronAPI.sendChatMessage(roomCode, targetChannelId, forwardedText);
        triggerServerFlameInteraction(profile, server, onProfileChange);
        notificationManager.showToast("Mensaje Reenviado", "El mensaje ha sido reenviado con éxito", "info");
      } catch (err) {
        console.error("Error forwarding message:", err);
      }
    },
    [roomCode, channelId, channelName, profile, server, onProfileChange]
  );

  const handleJumpToMessage = useCallback(
    (targetChannelId: string | null | undefined, targetMsgId: string) => {
      if (!targetMsgId) return;

      const performScroll = () => {
        const el = document.getElementById(`msg-${targetMsgId}`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("onicord-highlight-flash");
          setTimeout(() => {
            el.classList.remove("onicord-highlight-flash");
          }, 2000);
        }
      };

      if (targetChannelId && targetChannelId !== channelId) {
        onSelectChannel?.(targetChannelId);
        setTimeout(performScroll, 250);
      } else {
        const fullIdx = mainStreamMessages.findIndex(
          (m) => (m.id && m.id === targetMsgId) || (m.clientTempId && m.clientTempId === targetMsgId)
        );
        if (fullIdx !== -1) {
          const needed = isForum
            ? fullIdx + 10
            : mainStreamMessages.length - fullIdx + 10;
          if (needed > visibleCount) {
            setVisibleCount(needed);
            setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent("onicord:jump-to-message", {
                  detail: { messageId: targetMsgId },
                })
              );
            }, 100);
            return;
          }
        }
        performScroll();
      }
    },
    [channelId, onSelectChannel, mainStreamMessages, visibleCount, isForum]
  );

  const handleTogglePinMessage = useCallback(
    (msgId: string) => {
      setPinnedMsgIds((prev) => {
        const isPinned = prev.includes(msgId);
        const next = isPinned ? prev.filter((id) => id !== msgId) : [...prev, msgId];
        if (window.electronAPI?.sendChatMessage) {
          window.electronAPI.sendChatMessage(
            roomCode,
            channelId,
            `[PIN_ACTION]:${JSON.stringify({ messageId: msgId, isPinned: !isPinned })}`
          );
        }
        return next;
      });
    },
    [roomCode, channelId, setPinnedMsgIds]
  );

  useEffect(() => {
    if (!onPinnedChange) return;
    onPinnedChange({
      pinnedMessages: messages.filter((m) => pinnedMsgIds.includes(m.id)),
      unpin: handleTogglePinMessage,
    });
  }, [messages, pinnedMsgIds, handleTogglePinMessage, onPinnedChange]);

  const hasSendMessages =
    checkPermission(server, profile?.id || "", "send_messages") &&
    canSpeakInChannel(server, currentChannel, profile?.id || "");

  const isDmChannel = Boolean(channelId && String(channelId).startsWith("dm_"));
  const dmRecipientId = useMemo(() => {
    if (!isDmChannel) return null;
    const raw = String(channelId).slice(3);
    const myId = profile?.id;
    if (myId && raw.includes(myId)) {
      if (raw.startsWith(`${myId}_`)) return raw.slice(myId.length + 1);
      if (raw.endsWith(`_${myId}`)) return raw.slice(0, raw.length - myId.length - 1);
    }
    const parts = String(channelId).split("_");
    if (parts.length >= 3) {
      return parts[1] === myId ? parts[2] : parts[1];
    }
    return null;
  }, [isDmChannel, channelId, profile?.id]);

  const [dmSecurity, setDmSecurity] = useState<DmSecurityState | null>(null);
  useEffect(() => {
    let active = true;
    if (!isDmChannel || !dmRecipientId || !window.electronAPI?.getPeerVerification) {
      setDmSecurity(null);
      return;
    }
    window.electronAPI
      .getPeerVerification({ userId: dmRecipientId })
      .then((res: unknown) => {
        if (active) setDmSecurity((res as DmSecurityState | null) || null);
      })
      .catch(() => {
        if (active) setDmSecurity(null);
      });
    return () => {
      active = false;
    };
  }, [isDmChannel, dmRecipientId, peers]);

  const isDmBlockedByMissingKey = Boolean(isDmChannel && dmSecurity?.status === "unavailable");
  const isDmLegacyPeer = Boolean(isDmChannel && dmSecurity?.supportsDmE2ee === false);
  const isRoomLegacyCompat = Boolean(
    !isDmChannel && server?.roomSecret && !server?.enforceV2Encryption && Array.isArray(peers) && peers.some((p) => p.online && p.protocolVersion && p.protocolVersion < 2)
  );
  const effectiveHasSendMessages = hasSendMessages && !isDmBlockedByMissingKey;

  return (
    <div
      className={`flex h-full max-h-full min-h-0 flex-1 flex-col bg-onicord-base text-onicord-text relative ${
        isNudging ? "onicord-nudge-active" : ""
      }`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <ChatDropZone isDragging={isDragging} />

      <ChatMessageList
        mainStreamMessages={visibleMainStreamMessages}
        messages={messages}
        firstUnreadIndex={firstUnreadIndex}
        loading={loading}
        isForum={isForum}
        channelId={channelId}
        channelName={channelName}
        roomCode={roomCode}
        profile={profile}
        peers={peers}
        server={server}
        fileProgress={fileProgress}
        chatContainerRef={chatContainerRef}
        bottomRef={bottomRef}
        virtualizerRef={virtualizerRef}
        handleChatScroll={handleChatScroll}
        isScrollingUpLoading={isScrollingUpLoading}
        showScrollBottom={showScrollBottom}
        onScrollToBottom={isForum ? scrollToTop : scrollToBottom}
        onDownloadFile={handleDownloadFile as never}
        onCancelDownload={handleCancelDownload as never}
        onOpenDeleteModal={handleOpenDeleteModal as never}
        onContextMenu={handleMessageContextMenu as never}
        onShowAlert={handleShowAlert as never}
        onOpenPreview={handleOpenPreview as never}
        onToggleReaction={handleToggleReaction as never}
        onForwardClick={(msgToForward) => setForwardModalMsg(msgToForward as ChatMessageLike)}
        onOpenThread={(msgForThread) => onOpenThread?.(msgForThread as ChatMessageLike)}
        onJumpToMessage={handleJumpToMessage as never}
        onPluginAction={handlePluginAction as never}
        onReplyClick={(target) => {
          soundEngine.playCue("press");
          setReplyTarget(target as ChatMessageLike);
          tyrannyInputRef.current?.focus();
        }}
        onSelectTag={onSelectTag}
        searchQuery={searchQuery}
      />

      {isDmBlockedByMissingKey && (
        <div className="mx-4 mb-2 px-3 py-2 rounded-onicord-inner bg-onicord-surface border border-onicord-border text-xs text-onicord-subtext flex items-center gap-2">
          <MaterialIcon name="lock_clock" size={16} className="text-onicord-accent shrink-0" />
          <span>
            {t(
              "security.dmKeyRequiredBanner",
              "Debes coincidir en línea al menos una vez con este contacto para establecer cifrado E2EE par-a-par antes de enviar DMs."
            )}
          </span>
        </div>
      )}

      {!isDmBlockedByMissingKey && isDmLegacyPeer && (
        <div className="mx-4 mb-2 px-3 py-2 rounded-onicord-inner bg-onicord-warning/10 border border-onicord-warning/30 text-xs text-onicord-text flex items-center gap-2">
          <MaterialIcon name="warning_amber" size={16} className="text-onicord-warning shrink-0" />
          <span>
            {t(
              "security.dmLegacyPeerBanner",
              "Este contacto usa una versión anterior de Onicord. Debe actualizar la app para leer mensajes privados E2EE nuevos (el historial previo sigue disponible)."
            )}
          </span>
        </div>
      )}

      {isRoomLegacyCompat && (
        <div className="mx-4 mb-2 px-3 py-1.5 rounded-onicord-inner bg-onicord-surface/80 border border-onicord-border text-xs text-onicord-muted flex items-center gap-2">
          <MaterialIcon name="sync_lock" size={15} className="text-onicord-accent shrink-0" />
          <span>
            {t(
              "security.roomCompatBanner",
              "Sala en modo compatible: hay usuarios con una versión anterior conectados; se activará el cifrado de sala v2 automáticamente cuando todos actualicen."
            )}
          </span>
        </div>
      )}

      <ChatInputArea
        channel={{
          channelName,
          hasSendMessages: effectiveHasSendMessages,
          isForum,
          postTitle,
          setPostTitle,
          channelAllowsNsfw: Boolean(currentChannel?.nsfw),
          isEphemeralMode,
          onToggleEphemeralMode: () => setIsEphemeralMode((v) => !v),
        }}
        composer={{
          input,
          setInput,
          pendingFile,
          setPendingFile,
          pendingFiles,
          onRemovePendingFile: removePendingFile,
          onClearPendingFiles: clearPendingFiles,
          onTogglePendingFileNsfw: togglePendingFileNsfw,
          onTogglePendingFileSpoiler: togglePendingFileSpoiler,
          previewUrl,
          setPreviewUrl,
          replyTarget,
          setReplyTarget,
          typingUsers: typingUsers as never,
          visibleSuggestions: visibleSuggestions as never,
          selection,
          isInputFocused,
          setIsInputFocused,
          applyFormatting: applyFormatting as never,
          detectedLinkUrl,
          isLinkPreviewDismissed,
          onDismissLinkPreview: (url) => setDismissedLinkUrl(url),
        }}
        popovers={{
          showCommandsPopup,
          setShowCommandsPopup,
          showMentionsPopup,
          setShowMentionsPopup,
          emojiQuery: emojiQuery as never,
          setEmojiQuery: setEmojiQuery as never,
          emojisTargetRect,
          setEmojisTargetRect,
          stickersTargetRect,
          setStickersTargetRect,
        }}
        context={{ profile, peers, server }}
        refs={{ tyrannyInputRef, fileInputRef, emojiButtonRef, stickerButtonRef }}
        handlers={{
          handleSend,
          handleInputChange: handleInputChange as never,
          handleKeyDown,
          handlePaste,
          handleInputSelection,
          handleFileInputChange: handleFileInputChange as never,
          handleAttachFileClick,
          handleSelectEmoji,
          onSelectSticker: ((stk: { id?: string; name?: string; ext?: string }) => {
            if (window.electronAPI?.sendChatMessage) {
              const payloadSticker = JSON.stringify({
                type: "sticker",
                stickerId: stk.id,
                stickerName: stk.name,
                ext: stk.ext,
                ...(isEphemeralMode
                  ? { isEphemeral: true, expiresAt: Date.now() + 60000 }
                  : {}),
              });

              window.electronAPI.sendChatMessage(
                roomCode,
                channelId,
                payloadSticker,
              );

              triggerServerFlameInteraction(profile, server, onProfileChange);
            }
            setStickersTargetRect(null);
          }) as never,
          onSharePackDirect: (async (packInfo: { fileId?: string; name?: string; size?: number }) => {
            const basePack = `[FILE_ATTACHMENT]:${JSON.stringify({
              id: packInfo.fileId,
              name: packInfo.name,
              size: packInfo.size,
            })}`;
            const payloadFilePack = isEphemeralMode
              ? JSON.stringify({
                  body: basePack,
                  isEphemeral: true,
                  expiresAt: Date.now() + 60000,
                })
              : basePack;

            if (window.electronAPI?.sendChatMessage) {
              await window.electronAPI.sendChatMessage(
                roomCode,
                channelId,
                payloadFilePack,
              );

              triggerServerFlameInteraction(profile, server, onProfileChange);
            }
            setStickersTargetRect(null);
          }) as never,
          setContextMenu: setContextMenu as never,
        }}
      />

      {messageToDelete && (
        <Suspense fallback={null}>
          <DeleteMessageModal
            message={messageToDelete.msg}
            authorName={messageToDelete.nickname}
            authorAvatar={messageToDelete.avatar}
            profile={profile}
            peers={peers}
            server={server}
            onClose={() => setMessageToDelete(null)}
            onConfirm={async () => {
              try {
                await window.electronAPI?.deleteChatMessage?.(
                  roomCode,
                  channelId,
                  messageToDelete.msg.id,
                );
                setMessages((prev) =>
                  prev.filter((m) => m.id !== messageToDelete.msg.id),
                );
                setMessageToDelete(null);
              } catch (err) {
                console.error(err);
              }
            }}
          />
        </Suspense>
      )}

      {forwardModalMsg && (
        <Suspense fallback={null}>
          <ForwardMessageModal
            message={forwardModalMsg}
            server={server}
            currentChannelId={channelId}
            onForward={handleForwardMessageConfirm}
            onClose={() => setForwardModalMsg(null)}
          />
        </Suspense>
      )}

      {editingMsg && (
        <div
          className="onicord-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setEditingMsg(null)}
        >
          <div
            className="onicord-modal-card w-full max-w-md space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="onicord-modal-title flex items-center gap-2">
              <MaterialIcon name="edit" size={18} className="text-onicord-accent" />
              <span>{t("chat.editMessageTitle", "Editar Mensaje")}</span>
            </h3>
            <textarea
              value={editInputText}
              onChange={(e) => setEditInputText(e.target.value)}
              placeholder={t("chat.editMessagePlaceholder", "Escribe tu mensaje...")}
              className="w-full bg-onicord-base border border-onicord-island rounded-lg p-3 text-sm text-onicord-text focus:outline-none focus:border-onicord-accent min-h-[100px] resize-none"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingMsg(null)}
                className="onicord-btn-secondary px-4 py-2 text-sm"
              >
                {t("common.cancel", "Cancelar")}
              </button>
              <button
                type="button"
                onClick={() => editingMsg.id && handleSaveEditMessage(editingMsg.id, editInputText)}
                className="onicord-btn-primary px-5 py-2 text-sm"
              >
                {t("common.save", "Guardar")}
              </button>
            </div>
          </div>
        </div>
      )}

      {contextMenu &&
        (() => {
          const menuItems: ContextMenuEntry[] = [];

          if (contextMenu.type === "message" && contextMenu.data) {
            const {
              msg,
              isMyMessage,
              nickname,
              avatar,
              esUnSticker,
              clickedUrl,
            } = contextMenu.data as {
              msg: ChatMessageLike;
              isMyMessage?: boolean;
              nickname?: string;
              avatar?: string | null;
              esUnSticker?: boolean;
              clickedUrl?: string | null;
            };

            if (esUnSticker) {
              try {
                let parsedStk = JSON.parse(msg.text || "");
                if (parsedStk && typeof parsedStk === "object" && parsedStk.body) {
                  if (typeof parsedStk.body === "string") {
                    try { parsedStk = JSON.parse(parsedStk.body); } catch (_) {}
                  } else if (typeof parsedStk.body === "object") {
                    parsedStk = parsedStk.body;
                  }
                }
                menuItems.push({
                  label: "Save Sticker",
                  icon: <MaterialIcon name="bookmark" size="base" />,
                  onClick: async () => {
                    if (!window.electronAPI) return;
                    const yaExiste = await window.electronAPI.getStickerPath(
                      parsedStk.stickerId,
                    );
                    if (yaExiste) {
                      setAlertModal({
                        isOpen: true,
                        title: "Sticker ya guardado",
                        msg: `El sticker "${parsedStk.stickerName || parsedStk.stickerId}" ya se encuentra en tu colección.`,
                      });
                      return;
                    }

                    if (parsedStk.fallbackBase64) {
                      await window.electronAPI.saveStickerLocal({
                        id: parsedStk.stickerId,
                        ext: parsedStk.ext,
                        base64Data: parsedStk.fallbackBase64,
                      });
                      setAlertModal({
                        isOpen: true,
                        title: "Sticker Guardado",
                        msg: `Sticker "${parsedStk.stickerName || parsedStk.stickerId}" guardado en tu colección.`,
                      });
                    } else {
                      setAlertModal({
                        isOpen: true,
                        title: "Sticker P2P",
                        msg: `El sticker "${parsedStk.stickerName || parsedStk.stickerId}" se sincroniza automáticamente vía P2P.`,
                      });
                    }
                  },
                });
                menuItems.push("SEPARATOR");
              } catch (e) {
                console.error(
                  "Error parsing sticker data in context menu:",
                  e,
                );
              }
            }

            const serverScopeKey = String(server?.roomCode || server?.code || roomCode || server?.id || "")
              .trim()
              .toUpperCase();
            const singleImageAttachments = !esUnSticker && serverScopeKey
              ? extractImageAttachmentsFromMessage(msg)
              : [];

            if (singleImageAttachments.length === 1) {
              const targetImage = singleImageAttachments[0];
              const handleSetFromChatImage = async (field: "avatar" | "banner") => {
                try {
                  const diskPath = await resolveMessageImageLocalPath({
                    imageAtt: targetImage,
                    msg: msg as never,
                    isMyMessage,
                    fileProgress,
                  });
                  if (!diskPath) {
                    notificationManager.showToast(
                      t("mediaPreview.imageNotDownloaded", "Descarga la imagen primero para usarla en tu perfil."),
                      "",
                      "warning"
                    );
                    return;
                  }
                  const saved = await applyServerProfileImageFromUrl({
                    mediaUrl: getMediaUrl(diskPath),
                    fileName: targetImage.name || "",
                    server,
                    roomCode,
                    field,
                    currentProfile: profile as never,
                  });
                  soundEngine.playCue("success");
                  onProfileChange?.(saved);
                  notificationManager.showToast(
                    field === "avatar"
                      ? t("mediaPreview.serverAvatarUpdated", "Imagen de perfil del servidor actualizada")
                      : t("mediaPreview.serverBannerUpdated", "Banner del servidor actualizado"),
                    server?.name || serverScopeKey,
                    "success"
                  );
                } catch (err) {
                  const eMsg = err instanceof Error ? err.message : "";
                  let errMsg = t("mediaPreview.updateServerProfileError", "No se pudo actualizar el perfil del servidor.");
                  if (eMsg === "IMAGE_TOO_LARGE") {
                    errMsg = t("mediaPreview.imageTooLarge", "La imagen no debe superar los 8 MB.");
                  } else if (eMsg === "UNSUPPORTED_IMAGE") {
                    errMsg = t("mediaPreview.unsupportedImage", "Formato de imagen no soportado.");
                  }
                  notificationManager.showToast(errMsg, "", "error");
                }
              };

              menuItems.push({
                label: t("mediaPreview.setAsMenuLabel", "Establecer como"),
                submenuTitle: t("mediaPreview.serverProfileContextTitle", "Establecer como"),
                submenu: [
                  {
                    label: t("mediaPreview.setAsServerAvatar", "Imagen de perfil"),
                    icon: <MaterialIcon name="account_circle" size="sm" />,
                    onClick: () => handleSetFromChatImage("avatar"),
                  },
                  {
                    label: t("mediaPreview.setAsServerBanner", "Banner"),
                    icon: <MaterialIcon name="panorama" size="sm" />,
                    onClick: () => handleSetFromChatImage("banner"),
                  },
                ],
              });
              menuItems.push("SEPARATOR");
            }

            if (clickedUrl && !esUnSticker) {
              const isPlayable =
                Boolean(inVoice) &&
                /youtube\.com|youtu\.be|soundcloud\.com/i.test(clickedUrl);

              if (isPlayable) {
                menuItems.push({
                  label: t("contextMenu.playInRoom"),
                  icon: <MaterialIcon name="play_arrow" size="lg" />,
                  onClick: () => {
                    window.dispatchEvent(
                      new CustomEvent("onicord:broadcast-music", {
                        detail: `PLAY_NOW:${clickedUrl}`,
                      }),
                    );
                  },
                });

                if (/youtube\.com|youtu\.be/i.test(clickedUrl)) {
                  menuItems.push({
                    label: t("contextMenu.startWatchParty"),
                    icon: <MaterialIcon name="smart_display" size={18} />,
                    onClick: () => {
                      window.dispatchEvent(
                        new CustomEvent("onicord:start-watch-party", {
                          detail: { url: clickedUrl },
                        }),
                      );
                    },
                  });
                }

                menuItems.push({
                  label: t("contextMenu.addToQueue"),
                  icon: <MaterialIcon name="playlist_add" size="lg" />,
                  onClick: () => {
                    window.dispatchEvent(
                      new CustomEvent("onicord:broadcast-music", {
                        detail: `QUEUE_ADD:${clickedUrl}`,
                      }),
                    );
                  },
                });
                menuItems.push("SEPARATOR");
              }

              menuItems.push({
                label: "Copiar enlace",
                icon: <MaterialIcon name="file_copy" size="base" />,
                onClick: async () => {
                  await copyTextToClipboard(clickedUrl);
                },
              });
              menuItems.push("SEPARATOR");
            }

            menuItems.push({
              label: t("chat.reply", "Responder"),
              icon: <MaterialIcon name="reply" size="lg" />,
              onClick: () => {
                soundEngine.playCue("press");
                const textParaCita = esUnSticker
                  ? "[Sticker]"
                  : msg.text?.includes("[FILE_ATTACHMENT]:")
                    ? msg.text.split("[FILE_ATTACHMENT]:")[0].trim()
                    : msg.text;

                setReplyTarget({
                  id: msg.id,
                  authorId: msg.authorId,
                  text: textParaCita || "Archivo adjunto",
                });
                tyrannyInputRef.current?.focus();
              },
            });

            if (!msg.threadParentId) {
              menuItems.push({
                label: t("chat.replyInThread", "Responder en hilo"),
                icon: <MaterialIcon name="forum" size={16} />,
                onClick: () => {
                  onOpenThread?.(msg);
                },
              });
            }

              menuItems.push({
                label: t("chat.forwardMessage", "Reenviar mensaje"),
                icon: <MaterialIcon name="shortcut" size={16} />,
                onClick: () => {
                  setForwardModalMsg(msg);
                },
              });

              if (useAiCopilotStore.getState().config?.enabled) {
                menuItems.push({
                  label: t("aiCopilot.askCopilot", "Preguntar a Onicord Agent"),
                  icon: <MaterialIcon name="auto_awesome" size={16} />,
                  onClick: () => {
                    useAiCopilotStore
                      .getState()
                      .attachMessageAndOpen(`${roomCode}:${channelId}`, msg, channelId);
                  },
                });
              }

            const isPinned = Boolean(msg.id && pinnedMsgIds.includes(msg.id));
            menuItems.push({
              label: isPinned ? t("chat.unpinMessage", "Desfijar mensaje") : t("chat.pinMessage", "Fijar mensaje"),
              icon: <MaterialIcon name="push_pin" size={16} />,
              onClick: () => {
                if (msg.id) handleTogglePinMessage(msg.id);
              },
            });

            menuItems.push("SEPARATOR");

            if (!esUnSticker) {
              menuItems.push({
                label: "Copiar texto",
                icon: <MaterialIcon name="file_copy" size="base" />,
                onClick: async () => {
                  const selText = window.getSelection()?.toString();
                  if (selText && selText.trim().length > 0) {
                    await copyTextToClipboard(selText);
                  } else {
                    const cleanText = msg.text?.includes("[FILE_ATTACHMENT]:")
                      ? msg.text.split("[FILE_ATTACHMENT]:")[0].trim()
                      : msg.text;
                    if (cleanText)
                      await copyTextToClipboard(cleanText);
                  }
                },
              });

              if (isMyMessage) {
                menuItems.push("SEPARATOR");
                menuItems.push({
                  label: t("chat.editMessage", "Editar mensaje"),
                  icon: <MaterialIcon name="edit" size={16} />,
                  onClick: () => {
                    setEditingMsg(msg);
                    setEditInputText(
                      msg.text?.includes("[FILE_ATTACHMENT]:")
                        ? msg.text.split("[FILE_ATTACHMENT]:")[0].trim()
                        : msg.text || ""
                    );
                  },
                });

                menuItems.push({
                  label: t("contextMenu.deleteMessage"),
                  icon: <MaterialIcon name="delete" size="lg" />,
                  variant: "danger",
                  onClick: () => {
                    setMessageToDelete({ msg, nickname, avatar });
                  },
                });
              }
            }
          }

          if (contextMenu.type === "input") {
            menuItems.push(
              ...buildInputContextMenuItems({
                t: tCompat,
                data: contextMenu.data as never,
                input,
                setInput,
                inputRef: tyrannyInputRef,
              }),
            );
          }

          if (contextMenu.type === "quick-suggestion" && contextMenu.data) {
            const item = contextMenu.data as { kind?: string; isPinned?: boolean; normKey: string; [key: string]: unknown };
            if (item.kind === "phrase") {
              menuItems.push({
                label: item.isPinned
                  ? t("chat.unpinSuggestion", "Desfijar sugerencia")
                  : t("chat.pinSuggestion", "Fijar sugerencia"),
                icon: (
                  <MaterialIcon
                    name={item.isPinned ? "keep_off" : "push_pin"}
                    size="base"
                  />
                ),
                onClick: () => {
                  if (item.isPinned) unpinSuggestion(item.normKey);
                  else pinSuggestion(item as never);
                },
              });
            }
            menuItems.push({
              label: t("chat.hideSuggestion", "Ocultar esta sugerencia"),
              icon: <MaterialIcon name="visibility_off" size="base" />,
              variant: "danger",
              onClick: () => {
                dismissSuggestion(item.normKey);
              },
            });
          }

          return (
            <ContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              title={contextMenu.title}
              items={menuItems}
              onClose={() => setContextMenu(null)}
            />
          );
        })()}

      <ConfirmDialogModal
        isOpen={alertModal.isOpen}
        title={alertModal.title}
        message={alertModal.msg}
        confirmLabel="Entendido"
        type="alert"
        onConfirm={() => setAlertModal({ isOpen: false, title: "", msg: "" })}
      />

      {execSecurityModal.isOpen && (
        <ConfirmDialogModal
          isOpen={execSecurityModal.isOpen}
          title={
            execSecurityModal.mode === "blocked"
              ? t("chat.fileRestrictedTitle", "Tipo de archivo restringido")
              : t("chat.execSendTitle", "Advertencia de Seguridad")
          }
          message={
            execSecurityModal.mode === "blocked"
              ? t("chat.fileRestrictedMsg", "Este servidor tiene deshabilitado el envío de archivos ejecutables y scripts (.exe, .bat, .js) por políticas de seguridad.")
              : t("chat.execSendMsg", "Estás a punto de adjuntar un archivo ejecutable ({{name}}). Los archivos de este tipo pueden contener código ejecutable.", { name: execSecurityModal.file?.name })
          }
          warningMessage={
            execSecurityModal.mode === "confirm"
              ? t("chat.execSendWarning", "Asegúrate de confiar en los miembros de este servidor antes de enviar un archivo ejecutable.")
              : undefined
          }
          confirmLabel={
            execSecurityModal.mode === "blocked"
              ? t("common.ok", "Entendido")
              : t("chat.sendAnyway", "Enviar de todos modos")
          }
          cancelLabel={t("common.cancel", "Cancelar")}
          type={execSecurityModal.mode === "blocked" ? "alert" : "confirm"}
          onConfirm={() => {
            const action = execSecurityModal.onConfirm;
            setExecSecurityModal({ isOpen: false, mode: "blocked", file: null, onConfirm: null });
            action?.();
          }}
          onCancel={() =>
            setExecSecurityModal({ isOpen: false, mode: "blocked", file: null, onConfirm: null })
          }
        />
      )}

      {previewMedia.isOpen && (
        <Suspense fallback={null}>
          <MediaPreviewModal
            isOpen={previewMedia.isOpen}
            onClose={() => setPreviewMedia({ ...previewMedia, isOpen: false })}
            localPath={previewMedia.localPath}
            fileName={previewMedia.fileName}
            fileSize={previewMedia.fileSize}
            isImage={previewMedia.isImage}
            isVideo={previewMedia.isVideo}
            initialTime={previewMedia.initialTime}
            formatBytes={formatBytes}
            filesList={previewMedia.filesList || []}
            currentIndex={previewMedia.currentIndex || 0}
            server={server}
            roomCode={roomCode}
            profile={profile}
            onProfileChange={onProfileChange}
            onNavigate={(newIdx) => {
              setPreviewMedia((prev) => {
                const nextItem = prev.filesList?.[newIdx];
                return {
                  ...prev,
                  currentIndex: newIdx,
                  localPath: nextItem?.localPath || prev.localPath,
                  fileName: nextItem?.name || prev.fileName,
                  fileSize: nextItem?.size || prev.fileSize,
                };
              });
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

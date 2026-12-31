import { useState, useRef, useEffect, useCallback, useMemo, lazy, Suspense, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../../icons/MaterialIcon";
import ChatMessageItem from "../ChatMessageItem";
import ForumPostCard from "./ForumPostCard";
import { ThreadLoadingSkeleton } from "./ChatLoadingSkeleton";
import { useAnimatedMount } from "../../../hooks/useAnimatedMount";
import ChatInputArea from "./ChatInputArea";
import ContextMenu, { type ContextMenuEntry } from "../../ui/ContextMenu";
const DeleteMessageModal = lazy(() => import("../../modals/DeleteMessageModal"));
const ForwardMessageModal = lazy(() => import("../../modals/ForwardMessageModal"));
import ConfirmDialogModal from "../../modals/ConfirmDialogModal";
import { formatBytes } from "./MessageMediaAttachment";

const MediaPreviewModal = lazy(() => import("../../modals/MediaPreviewModal"));
import { ONICORD_COMMANDS } from "../../../lib/commands";
import { copyTextToClipboard } from "../../../lib/clipboard";
import {
  getSelectionCharacterOffsets,
  setSelectionOffsets,
  extractTextFromInput,
  tryBuildMarkdownLinkFromPaste,
} from "../../../lib/inputFormatter";
import { soundEngine } from "../../../lib/soundEngine";
import { triggerServerFlameInteraction } from "../../../lib/flameService";
import { notificationManager } from "../../../lib/notificationManager";
import { getMediaUrl } from "../../../lib/media";
import {
  extractImageAttachmentsFromMessage,
  resolveMessageImageLocalPath,
  applyServerProfileImageFromUrl,
} from "../../../lib/profileUtils";
import { normalizeChatMessage } from "../../../hooks/useChatMessages";
import { useChatComposer } from "../composer/useChatComposer";
import { useQuickSuggestions } from "../composer/useQuickSuggestions";
import { buildInputContextMenuItems } from "../../../lib/inputContextMenu";
import { replaceShortcodesInText } from "../../../lib/emojiData";

interface ThreadMessageLike {
  id: string;
  authorId?: string;
  authorName?: string;
  authorNickname?: string;
  authorAvatar?: string | null;
  avatar?: string | null;
  author?: string;
  channelId?: string;
  channelName?: string;
  title?: string;
  text?: string;
  fileName?: string;
  filePath?: string;
  tags?: string[];
  isComplement?: boolean;
  complementName?: string;
  user?: { nickname?: string; avatar?: string | null };
  [key: string]: unknown;
}

interface ThreadRoleItem {
  id: string;
  color?: string;
  [key: string]: unknown;
}

interface ThreadServerLike {
  id?: string;
  roomCode?: string;
  code?: string;
  name?: string;
  channels?: Array<{ id: string; type?: string; [key: string]: unknown }>;
  roles?: ThreadRoleItem[];
  userRoles?: Record<string, string | string[]>;
  [key: string]: unknown;
}

interface ThreadPreviewMediaState {
  isOpen: boolean;
  localPath: string | null;
  fileName: string | null;
  fileSize: number | null;
  isImage: boolean;
  isVideo: boolean;
  initialTime: number;
  filesList: Array<{ localPath?: string; name?: string; size?: number; [key: string]: unknown }>;
  currentIndex: number;
}

interface ThreadContextMenuState {
  type: string;
  x: number;
  y: number;
  title?: string;
  data?: Record<string, unknown>;
}

interface ThreadSidePanelProps {
  parentMessage: ThreadMessageLike | null | undefined;
  messages?: ThreadMessageLike[];
  currentUserId?: string;
  profile?: { id?: string; [key: string]: unknown } | null;
  peers?: unknown[];
  server?: ThreadServerLike | null;
  searchQuery?: string;
  onClose: () => void;
  onSendThreadReply?: (parentId: string, text: string, replyTo?: unknown) => Promise<void> | void;
  onToggleReaction?: (messageId: string, emoji: string) => void;
  isForum?: boolean;
  loading?: boolean;
}

export default function ThreadSidePanel({
  parentMessage,
  messages = [],
  currentUserId: _currentUserId,
  profile,
  peers = [],
  server,
  searchQuery = "",
  onClose,
  onSendThreadReply,
  onToggleReaction,
  isForum: isForumProp,
  loading = false,
}: ThreadSidePanelProps) {
  const { t } = useTranslation();
  const tCompat = (key: string, defaultValue?: string): string =>
    defaultValue !== undefined ? t(key, { defaultValue }) : t(key);
  const {
    input,
    setInput,
    selection,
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
  } = useChatComposer({ profile: profile as never, peers: peers as never });

  const [replyTarget, setReplyTarget] = useState<ThreadMessageLike | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isEphemeralMode, setIsEphemeralMode] = useState<boolean>(false);

  // Context menu and message action states
  const [contextMenu, setContextMenu] = useState<ThreadContextMenuState | null>(null);
  const [messageToDelete, setMessageToDelete] = useState<{
    msg: ThreadMessageLike;
    nickname?: string;
    avatar?: string | null;
  } | null>(null);
  const [forwardModalMsg, setForwardModalMsg] = useState<ThreadMessageLike | null>(null);
  const [editingMsg, setEditingMsg] = useState<ThreadMessageLike | null>(null);
  const [editInputText, setEditInputText] = useState<string>("");
  const [alertModal, setAlertModal] = useState<{ isOpen: boolean; title: string; msg: string }>({
    isOpen: false,
    title: "",
    msg: "",
  });
  const [previewMedia, setPreviewMedia] = useState<ThreadPreviewMediaState>({
    isOpen: false,
    localPath: null,
    fileName: null,
    fileSize: null,
    isImage: false,
    isVideo: false,
    initialTime: 0,
    filesList: [],
    currentIndex: 0,
  });

  const handleOpenPreview = useCallback((data: Partial<ThreadPreviewMediaState>) => {
    setPreviewMedia((prev) => ({ ...prev, ...data, isOpen: true }));
  }, []);

  const endRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stickersBtnRef = useRef<HTMLButtonElement | null>(null);
  const emojisBtnRef = useRef<HTMLButtonElement | null>(null);

  // Filter thread replies linked to this parentMessage
  const threadReplies = useMemo(() => {
    if (!parentMessage?.id || !Array.isArray(messages)) return [];
    const list = messages.filter((m) => {
      if (!m) return false;
      const norm = normalizeChatMessage(m);
      if (norm.isNudge) return false;
      return norm.threadParentId === parentMessage.id;
    });

    if (!searchQuery) return list;
    const query = searchQuery.toLowerCase().trim();
    return list.filter((msg) => {
      if (!msg) return false;
      const norm = normalizeChatMessage(msg);
      const textMatches = String(norm.text || "").toLowerCase().includes(query);
      const authorMatches = msg.authorName?.toLowerCase().includes(query);
      const fileMatches =
        msg.fileName?.toLowerCase().includes(query) ||
        msg.filePath?.toLowerCase().includes(query);
      return textMatches || authorMatches || fileMatches;
    });
  }, [messages, parentMessage?.id, searchQuery]);

  // Compute reactive root message from messages history so reactions update live
  const activeRootMessage = useMemo(() => {
    return messages.find((m) => m.id === parentMessage?.id) || parentMessage;
  }, [messages, parentMessage]);

  const { shouldRender: showThreadSkeleton, isAnimatingOut: isThreadSkeletonFadingOut } = useAnimatedMount(
    Boolean(loading || !activeRootMessage),
    200
  );

  const parentChannel = useMemo(() => {
    return server?.channels?.find((c) => c.id === parentMessage?.channelId);
  }, [server?.channels, parentMessage?.channelId]);

  const isForumThread = useMemo(() => {
    if (isForumProp !== undefined) return Boolean(isForumProp);
    if (parentChannel?.type === "forum") return true;
    if (activeRootMessage?.title) return true;
    if (Array.isArray(activeRootMessage?.tags) && activeRootMessage.tags.length > 0) return true;
    return false;
  }, [isForumProp, parentChannel, activeRootMessage]);

  // Compute pinned message IDs dynamically from full messages history
  const pinnedMsgIds = useMemo(() => {
    const ids = new Set();
    messages.forEach((m) => {
      if (m.text && m.text.startsWith("[PIN_ACTION]:")) {
        try {
          const payloadStr = m.text.replace("[PIN_ACTION]:", "");
          const { messageId, isPinned } = JSON.parse(payloadStr);
          if (isPinned) ids.add(messageId);
          else ids.delete(messageId);
        } catch {}
      }
    });
    return Array.from(ids);
  }, [messages]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [threadReplies.length, replyTarget]);

  useEffect(() => {
    setReplyTarget(null);
  }, [parentMessage?.id]);

  const handleSend = (e?: FormEvent) => {
    if (e) e.preventDefault();
    let text = input.trim();
    if (!text || !parentMessage) return;

    if (text.startsWith("/")) {
      const partes = text.split(" ");
      const comandoIdentificado = partes[0].toLowerCase();
      const argumentos = partes.slice(1);
      const comandoObjeto = ONICORD_COMMANDS[comandoIdentificado];
      const targetChannelId = parentMessage.channelId || "general";

      if (comandoObjeto) {
        try {
          comandoObjeto.execute(argumentos, {
            setMessages: () => {},
            injectSystemMessage: (txt: string) => {
              setAlertModal({
                isOpen: true,
                title: "Onicord",
                msg: txt,
              });
            },
            sendP2PMessage: async (payloadRendicion: string) => {
              if (onSendThreadReply) {
                await onSendThreadReply(parentMessage.id, payloadRendicion, null);
              } else if (window.electronAPI?.sendChatMessage && server?.roomCode) {
                await window.electronAPI.sendChatMessage(
                  server.roomCode,
                  targetChannelId,
                  JSON.stringify({
                    body: payloadRendicion,
                    threadParentId: parentMessage.id,
                  }),
                );
                triggerServerFlameInteraction(profile, server);
              }
            },
            fullInput: text,
          } as never);
        } catch (err) {
          console.error("Error al ejecutar comando interno en hilo:", err);
        } finally {
          setInput("");
          setReplyTarget(null);
          setShowCommandsPopup(false);
          setShowMentionsPopup(false);
          setEmojiQuery(null);
          if (tyrannyInputRef.current) {
            tyrannyInputRef.current.innerText = "";
          }
        }
        return;
      } else if (window.electronAPI?.sendPluginCommand || window.electronAPI?.execPluginCommand) {
        if (window.electronAPI?.sendPluginCommand) {
          window.electronAPI.sendPluginCommand(server?.roomCode, targetChannelId, text);
        } else {
          window.electronAPI.execPluginCommand(server?.roomCode, targetChannelId, text);
        }
        triggerServerFlameInteraction(profile, server);
        setInput("");
        setReplyTarget(null);
        setShowCommandsPopup(false);
        setShowMentionsPopup(false);
        setEmojiQuery(null);
        if (tyrannyInputRef.current) {
          tyrannyInputRef.current.innerText = "";
        }
        return;
      }
    }

    text = replaceShortcodesInText(text);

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

    const outgoingText = isEphemeralMode
      ? JSON.stringify({
          body: text,
          replyTo: replyData || undefined,
          isEphemeral: true,
          expiresAt: Date.now() + 60000,
        })
      : text;

    onSendThreadReply?.(parentMessage.id, outgoingText, replyData);
    soundEngine.playCue("send");
    setInput("");
    setReplyTarget(null);
    setShowCommandsPopup(false);
    setShowMentionsPopup(false);
    setEmojiQuery(null);
    if (tyrannyInputRef.current) {
      tyrannyInputRef.current.innerText = "";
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

  const handleInputChange = (e: FormEvent<HTMLElement>) => {
    const rawVal = extractTextFromInput(e.currentTarget);
    processComposerInput(rawVal);
  };

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const text = e.clipboardData?.getData("text") || "";
    if (text) {
      const el = tyrannyInputRef.current;
      const anchor = window.getSelection()?.anchorNode;
      if (el && anchor && el.contains(anchor)) {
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

  const handleSendSticker = (stickerObj: { id?: string; name?: string; ext?: string; fallbackBase64?: string }) => {
    if (!parentMessage) return;
    const baseSticker = JSON.stringify({
      type: "sticker",
      stickerId: stickerObj.id,
      stickerName: stickerObj.name,
      ext: stickerObj.ext,
      fallbackBase64: stickerObj.fallbackBase64,
      threadParentId: parentMessage.id,
    });
    const stickerPayload = isEphemeralMode
      ? JSON.stringify({
          body: baseSticker,
          threadParentId: parentMessage.id,
          isEphemeral: true,
          expiresAt: Date.now() + 60000,
        })
      : baseSticker;
    onSendThreadReply?.(parentMessage.id, stickerPayload);
    setStickersTargetRect(null);
  };

  const uploadAndSendThreadFiles = async (fileList: FileList | Array<File & { path?: string }>) => {
    if (!fileList || fileList.length === 0 || !parentMessage || !server?.roomCode) return;
    const processedAttachments: Array<{ id: string; name?: string; size?: number; thumbnail?: string }> = [];

    for (const file of Array.from(fileList) as Array<File & { path?: string }>) {
      try {
        const realPath =
          file.path ||
          (window.electronAPI?.getNativePath
            ? await window.electronAPI.getNativePath(file)
            : null);

        type UploadedThreadMeta = { id?: string; name?: string; size?: number; thumbnail?: string };
        let meta: UploadedThreadMeta | null = null;
        const threadChannelId = parentMessage?.channelId || null;
        if (realPath && window.electronAPI?.processDroppedMeta) {
          meta = (await window.electronAPI.processDroppedMeta(server.roomCode, realPath, threadChannelId)) as UploadedThreadMeta | null;
        } else if (file.arrayBuffer && window.electronAPI?.uploadClipboardImage) {
          const arrayBuffer = await file.arrayBuffer();
          meta = (await window.electronAPI.uploadClipboardImage(server.roomCode, arrayBuffer, threadChannelId)) as UploadedThreadMeta | null;
        }
        const fileMeta = meta as UploadedThreadMeta | null;
        if (fileMeta && fileMeta.id) {
          processedAttachments.push({
            id: fileMeta.id,
            name: fileMeta.name || file.name,
            size: fileMeta.size ?? file.size,
            ...(fileMeta.thumbnail ? { thumbnail: fileMeta.thumbnail } : {}),
          });
        }
      } catch (err) {
        console.error("Error uploading file in thread:", err);
      }
    }

    if (processedAttachments.length > 0) {
      const attachmentsPayload = processedAttachments
        .map((att) => `[FILE_ATTACHMENT]:${JSON.stringify(att)}`)
        .join("");
      const ephemeralMeta = isEphemeralMode
        ? { isEphemeral: true, expiresAt: Date.now() + 60000 }
        : null;

      if (onSendThreadReply) {
        const finalPayload = ephemeralMeta
          ? JSON.stringify({ body: attachmentsPayload, ...ephemeralMeta })
          : attachmentsPayload;
        await onSendThreadReply(parentMessage.id, finalPayload);
      } else if (window.electronAPI?.sendChatMessage) {
        await window.electronAPI.sendChatMessage(
          server.roomCode,
          parentMessage.channelId || "general",
          JSON.stringify({
            body: attachmentsPayload,
            threadParentId: parentMessage.id,
            ...(ephemeralMeta || {}),
          }),
        );
        triggerServerFlameInteraction(profile, server);
      }
      soundEngine.playCue("send");
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      await uploadAndSendThreadFiles(files);
    }
    e.target.value = "";
  };

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    const hasFiles = Array.from(e.dataTransfer.types || []).includes("Files");
    if (!hasFiles) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      soundEngine.playCue("drop");
      await uploadAndSendThreadFiles(files);
    }
  };

  const handleMessageContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLElement>, msg: ThreadMessageLike, nickname: string, avatar: string | null | undefined, isMyMessage: boolean) => {
      let esUnSticker = msg.text?.startsWith('{"type":"sticker"');
      if (msg.text?.startsWith('{') && msg.text?.includes('"threadParentId"')) {
        try {
          const parsed = JSON.parse(msg.text);
          if (parsed.body && parsed.body.startsWith('{"type":"sticker"')) {
            esUnSticker = true;
          }
        } catch(e) {}
      }
      const linkNode = (e.target as HTMLElement).closest("a");
      let clickedUrl = linkNode ? linkNode.href : null;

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
    []
  );

  const handleTogglePinMessage = useCallback(
    (msgId: string) => {
      if (window.electronAPI?.sendChatMessage && server?.roomCode && parentMessage) {
        const isPinned = pinnedMsgIds.includes(msgId);
        window.electronAPI.sendChatMessage(
          server.roomCode,
          parentMessage.channelId || "general",
          `[PIN_ACTION]:${JSON.stringify({ messageId: msgId, isPinned: !isPinned })}`
        );
      }
    },
    [pinnedMsgIds, server, parentMessage]
  );

  const handleSaveEditMessage = useCallback(
    async (msgId: string, newText: string) => {
      if (!newText.trim() || !window.electronAPI?.sendChatMessage || !server?.roomCode || !parentMessage) return;
      try {
        let finalEditPayloadText;
        if (msgId === parentMessage.id) {
          finalEditPayloadText = newText.trim();
        } else {
          finalEditPayloadText = JSON.stringify({
            body: newText.trim(),
            threadParentId: parentMessage.id,
          });
        }

        const payload = `[EDIT_MESSAGE]:${JSON.stringify({
          messageId: msgId,
          newText: finalEditPayloadText,
        })}`;

        await window.electronAPI.sendChatMessage(
          server.roomCode,
          parentMessage.channelId || "general",
          payload
        );
        setEditingMsg(null);
        setEditInputText("");
      } catch (err) {
        console.error("Error saving message edit in thread:", err);
      }
    },
    [server, parentMessage]
  );

  const handleDeleteConfirm = useCallback(async () => {
    if (!messageToDelete?.msg?.id || !server?.roomCode || !parentMessage) return;
    try {
      await window.electronAPI?.deleteChatMessage?.(
        server.roomCode,
        parentMessage.channelId || "general",
        messageToDelete.msg.id
      );
      setMessageToDelete(null);
    } catch (err) {
      console.error("Error deleting message in thread:", err);
    }
  }, [messageToDelete, server?.roomCode, parentMessage]);

  const handleForwardMessageConfirm = useCallback(
    async (originalMsg: ThreadMessageLike, targetChannelId: string) => {
      if (!originalMsg || !targetChannelId || !window.electronAPI?.sendChatMessage || !server?.roomCode) return;
      try {
        let cleanText = originalMsg.text || "";
        let authorNickname = originalMsg.authorNickname || originalMsg.user?.nickname || "Usuario";
        let originChannelName = parentMessage?.channelName || "general";
        let originChannelId = parentMessage?.channelId || "general";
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
        await window.electronAPI.sendChatMessage(server.roomCode, targetChannelId, forwardedText);
      } catch (err) {
        console.error("Error forwarding message in thread:", err);
      }
    },
    [server, parentMessage]
  );

  const handleJumpToMessage = useCallback(
    (_targetChannelId: string | null, targetMsgId: string) => {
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

      performScroll();
    },
    []
  );

  const handleToggleReaction = useCallback(
    (messageId: string | undefined, emoji: string) => {
      if (!messageId) return;
      if (onToggleReaction) {
        onToggleReaction(messageId, emoji);
        return;
      }
      const myId = profile?.id || "self";
      if (window.electronAPI?.sendChatMessage && server?.roomCode && parentMessage) {
        soundEngine.playCue("reaction");
        window.electronAPI.sendChatMessage(
          server.roomCode,
          parentMessage.channelId || "general",
          `[REACTION_ACTION]:${JSON.stringify({ messageId, emoji, userId: myId })}`
        );
        triggerServerFlameInteraction(profile, server);
      }
    },
    [onToggleReaction, profile, server, parentMessage]
  );

  const {
    visibleSuggestions,
    pinSuggestion,
    unpinSuggestion,
    dismissSuggestion,
  } = useQuickSuggestions({
    roomCode: server?.roomCode,
    channelId: parentMessage?.channelId || "general",
    messages,
    profile,
    peers: peers as never,
    isInputFocused,
    input,
  });

  const handleReplyClick = useCallback((target: ThreadMessageLike) => {
    setReplyTarget(target);
    tyrannyInputRef.current?.focus();
  }, []);

  const getNameColor = useCallback(
    (authorId: string | undefined) => {
      if (!authorId || !server || !server.roles || !server.userRoles) return null;
      const uRoles = server.userRoles[authorId];
      if (!uRoles) return null;
      const roleIds = Array.isArray(uRoles) ? uRoles : [uRoles];
      const activeRoles = roleIds
        .map((id) => server.roles?.find((r) => r.id === id))
        .filter((r): r is ThreadRoleItem => Boolean(r))
        .sort(
          (a, b) =>
            (server.roles?.findIndex((r) => r.id === a.id) ?? 0) -
            (server.roles?.findIndex((r) => r.id === b.id) ?? 0)
        );
      return activeRoles.length > 0 ? activeRoles[0].color || null : null;
    },
    [server]
  );

  if (!parentMessage) return null;

  return (
    <aside
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="w-full h-full flex flex-col overflow-hidden bg-onicord-base select-none relative"
    >
      {/* Drag overlay matching main ChatPanel */}
      {isDragging && (
        <div className="absolute inset-0 bg-onicord-accent/10 border-2 border-dashed border-onicord-accent m-2 rounded-onicord-outer-p4 flex flex-col items-center justify-center text-onicord-text pointer-events-none z-40 backdrop-blur-sm animate-fade-in">
          <div className="bg-onicord-surface p-3 rounded-full shadow-xl border border-onicord-border mb-2">
            <svg
              className="w-6 h-6 text-onicord-accent animate-bounce"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
              />
            </svg>
          </div>
          <p className="text-sm font-bold">{t("chat.dropFileHere", "Suelta el archivo aquí")}</p>
          <p className="text-xs text-onicord-muted mt-0.5">
            {t("chat.sendInThread", "Para enviar en el hilo")}
          </p>
        </div>
      )}

      {/* Thread Header Bar */}
      <div className="h-14 px-4 shrink-0 flex items-center justify-between border-b border-onicord-accent/20 bg-onicord-base select-none">
        <div className="flex items-center gap-2.5 min-w-0">
          <MaterialIcon name="forum" size={20} className="text-onicord-accent shrink-0" />
          <div className="flex flex-col min-w-0">
            <h3 className="text-sm font-bold text-onicord-text truncate leading-snug">
              {activeRootMessage?.title || t("chat.thread", "Hilo de conversación")}
            </h3>
            <span className="text-xs text-onicord-muted truncate">
              {threadReplies.length === 1
                ? t("chat.singleReplyCount", "1 respuesta")
                : t("chat.pluralReplyCount", {
                    count: threadReplies.length,
                    defaultValue: `${threadReplies.length} respuestas`,
                  })}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-onicord-hover text-onicord-muted hover:text-onicord-text transition-colors cursor-pointer"
          title={t("common.close", "Cerrar")}
        >
          <MaterialIcon name="close" size={18} />
        </button>
      </div>

      {/* Message List Area */}
      <div className="flex-1 min-h-0 relative flex flex-col w-full">
        {/* Top gradient shadow overlay */}
        <div className="absolute top-0 left-0 right-0 h-4 bg-gradient-to-b from-onicord-base via-onicord-base/70 to-transparent pointer-events-none z-20" />

        <div className="w-full h-full overflow-y-auto minimal-scrollbar py-4 space-y-2 select-text relative">
          {showThreadSkeleton && (
            <div
              className={`w-full ${
                isThreadSkeletonFadingOut
                  ? "absolute inset-0 z-10 pointer-events-none transition-opacity duration-normal opacity-0 bg-onicord-base"
                  : "min-h-full"
              }`}
            >
              <ThreadLoadingSkeleton isForum={isForumThread} isFadingOut={isThreadSkeletonFadingOut} />
            </div>
          )}

          {(!loading && activeRootMessage) && (
            <div className="animate-fade-in space-y-2">
              {/* Root Message Section Header */}
              <div>
                {!isForumThread && (
                  <div className="text-2xs uppercase tracking-wider font-bold text-onicord-accent mb-2 px-4 flex items-center gap-1">
                    <MaterialIcon name="push_pin" size={12} />
                    {t("chat.threadRootMessage", "Mensaje Principal")}
                  </div>
                )}
                {isForumThread ? (
                  <div className="px-3">
                    <ForumPostCard
                      msg={activeRootMessage}
                      allMessages={messages}
                      profile={profile}
                      peers={peers}
                      server={server}
                      nameColor={getNameColor(activeRootMessage.authorId)}
                      onOpenDeleteModal={(_e, m, nick, av) => {
                        setMessageToDelete({ msg: m as ThreadMessageLike, nickname: nick, avatar: av });
                      }}
                      onContextMenu={handleMessageContextMenu as never}
                      onToggleReaction={handleToggleReaction}
                      onForwardClick={(m) => setForwardModalMsg(m as ThreadMessageLike)}
                      onOpenPreview={handleOpenPreview as never}
                      onOpenThread={() => {
                        tyrannyInputRef.current?.focus();
                      }}
                      isInThread={true}
                    />
                  </div>
                ) : (
                  <>
                    {activeRootMessage?.title && (
                      <h2 className="text-base font-bold text-onicord-text px-4 mb-2 tracking-tight">
                        {activeRootMessage.title}
                      </h2>
                    )}
                    <ChatMessageItem
                      msg={activeRootMessage}
                      profile={profile}
                      peers={peers}
                      server={server}
                      nameColor={getNameColor(activeRootMessage.authorId)}
                      disableThreadAction={true}
                      onContextMenu={handleMessageContextMenu as never}
                      onToggleReaction={handleToggleReaction}
                      onJumpToMessage={handleJumpToMessage}
                      onOpenPreview={handleOpenPreview as never}
                      onReplyClick={handleReplyClick as never}
                    />
                  </>
                )}
              </div>

              {/* Thread Replies Divider */}
              <div className="relative flex items-center justify-center my-4 select-none">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-onicord-accent/20" />
                </div>
                <span className="relative bg-onicord-base px-3 text-2xs font-semibold text-onicord-accent/50 uppercase tracking-wider">
                  {threadReplies.length === 0
                    ? t("chat.noRepliesYet", "Aún no hay respuestas en este hilo.")
                    : t("chat.repliesSeparator", { count: threadReplies.length, defaultValue: `${threadReplies.length} respuestas` })}
                </span>
              </div>

              {/* Thread Replies List */}
              {threadReplies.map((replyMsg, idx) => (
                <ChatMessageItem
                  key={replyMsg.id || idx}
                  msg={replyMsg}
                  index={idx}
                  messages={threadReplies}
                  profile={profile}
                  peers={peers}
                  server={server}
                  nameColor={getNameColor(replyMsg.authorId)}
                  disableThreadAction={true}
                  onContextMenu={handleMessageContextMenu as never}
                  onToggleReaction={handleToggleReaction}
                  onJumpToMessage={handleJumpToMessage}
                  onOpenPreview={handleOpenPreview as never}
                  onReplyClick={handleReplyClick as never}
                />
              ))}

              <div ref={endRef} className="h-4" />
            </div>
          )}
        </div>

        {/* Bottom gradient shadow overlay */}
        <div className="absolute bottom-0 left-0 right-0 h-4 bg-gradient-to-t from-onicord-base via-onicord-base/70 to-transparent pointer-events-none z-20" />
      </div>

      <ChatInputArea
        channel={{
          channelName: parentMessage.authorName || "thread",
          placeholderOverride: t("chat.replyInThreadPlaceholder", "Responder en el hilo..."),
          hasSendMessages: true,
          isEphemeralMode,
          onToggleEphemeralMode: () => setIsEphemeralMode((v) => !v),
        }}
        composer={{
          input,
          setInput,
          pendingFile: null,
          setPendingFile: () => {},
          previewUrl: null,
          setPreviewUrl: () => {},
          replyTarget,
          setReplyTarget: setReplyTarget as never,
          typingUsers: {},
          visibleSuggestions: visibleSuggestions as never,
          selection,
          isInputFocused,
          setIsInputFocused,
          applyFormatting: applyFormatting as never,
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
        refs={{
          tyrannyInputRef,
          fileInputRef,
          emojiButtonRef: emojisBtnRef,
          stickerButtonRef: stickersBtnRef,
        }}
        handlers={{
          handleSend: handleSend as never,
          handleInputChange: handleInputChange as never,
          handleKeyDown,
          handlePaste,
          handleInputSelection,
          handleFileInputChange: handleFileChange as never,
          handleAttachFileClick: () => fileInputRef.current?.click(),
          handleSelectEmoji,
          onSelectSticker: handleSendSticker as never,
          setContextMenu: setContextMenu as never,
        }}
      />

      {/* ContextMenu popover in Thread panel */}
      {contextMenu &&
        (() => {
          const menuItems: ContextMenuEntry[] = [];
          if (contextMenu.type === "message" && contextMenu.data) {
            const { msg, isMyMessage, nickname, avatar, esUnSticker, clickedUrl } = contextMenu.data as {
              msg: ThreadMessageLike;
              isMyMessage: boolean;
              nickname?: string;
              avatar?: string | null;
              esUnSticker?: boolean;
              clickedUrl?: string | null;
            };

            const serverScopeKey = String(server?.roomCode || server?.code || server?.id || "")
              .trim()
              .toUpperCase();
            const singleImageAttachments = !esUnSticker && serverScopeKey
              ? extractImageAttachmentsFromMessage(msg)
              : [];

            if (singleImageAttachments.length === 1) {
              const targetImage = singleImageAttachments[0];
              const handleSetFromThreadImage = async (field: "avatar" | "banner") => {
                try {
                  const diskPath = await resolveMessageImageLocalPath({
                    imageAtt: targetImage,
                    msg: msg as never,
                    isMyMessage,
                  });
                  if (!diskPath) {
                    notificationManager.showToast(
                      t("mediaPreview.imageNotDownloaded", "Descarga la imagen primero para usarla en tu perfil."),
                      "",
                      "warning"
                    );
                    return;
                  }
                  await applyServerProfileImageFromUrl({
                    mediaUrl: getMediaUrl(diskPath),
                    fileName: targetImage.name || "",
                    server,
                    roomCode: server?.roomCode,
                    field,
                    currentProfile: profile as never,
                  });
                  soundEngine.playCue("success");
                  notificationManager.showToast(
                    field === "avatar"
                      ? t("mediaPreview.serverAvatarUpdated", "Imagen de perfil del servidor actualizada")
                      : t("mediaPreview.serverBannerUpdated", "Banner del servidor actualizado"),
                    server?.name || serverScopeKey,
                    "success"
                  );
                } catch (err) {
                  let errMsg = t("mediaPreview.updateServerProfileError", "No se pudo actualizar el perfil del servidor.");
                  if ((err as Error)?.message === "IMAGE_TOO_LARGE") {
                    errMsg = t("mediaPreview.imageTooLarge", "La imagen no debe superar los 8 MB.");
                  } else if ((err as Error)?.message === "UNSUPPORTED_IMAGE") {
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
                    onClick: () => handleSetFromThreadImage("avatar"),
                  },
                  {
                    label: t("mediaPreview.setAsServerBanner", "Banner"),
                    icon: <MaterialIcon name="panorama" size="sm" />,
                    onClick: () => handleSetFromThreadImage("banner"),
                  },
                ],
              });
              menuItems.push("SEPARATOR");
            }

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
                    const yaExiste = await window.electronAPI.getStickerPath(parsedStk.stickerId);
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
                console.error("Error parsing sticker data in context menu:", e);
              }
            }

            if (clickedUrl && !esUnSticker) {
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
                setReplyTarget({
                  id: msg.id,
                  authorId: msg.authorId,
                  authorNickname:
                    msg.authorNickname ||
                    msg.user?.nickname ||
                    msg.author ||
                    nickname,
                  authorAvatar:
                    msg.authorAvatar ||
                    msg.user?.avatar,
                  text: msg.text,
                  isComplement: msg.isComplement,
                  complementName: msg.complementName,
                });
                tyrannyInputRef.current?.focus();
              },
            });

            menuItems.push({
              label: t("chat.forwardMessage", "Reenviar mensaje"),
              icon: <MaterialIcon name="shortcut" size={16} />,
              onClick: () => {
                setForwardModalMsg(msg);
              },
            });

            const isPinned = pinnedMsgIds.includes(msg.id);
            menuItems.push({
              label: isPinned ? t("chat.unpinMessage", "Desfijar mensaje") : t("chat.pinMessage", "Fijar mensaje"),
              icon: <MaterialIcon name="push_pin" size={16} />,
              onClick: () => {
                handleTogglePinMessage(msg.id);
              },
            });

            menuItems.push("SEPARATOR");

            if (!esUnSticker) {
              menuItems.push({
                label: "Copiar texto",
                icon: <MaterialIcon name="file_copy" size="base" />,
                onClick: async () => {
                  const selectionText = window.getSelection()?.toString();
                  if (selectionText && selectionText.trim().length > 0) {
                    await copyTextToClipboard(selectionText);
                  } else if (msg.text) {
                    await copyTextToClipboard(msg.text);
                  }
                },
              });
            }

            if (isMyMessage) {
              if (!esUnSticker) {
                menuItems.push({
                  label: t("chat.editMessage", "Editar mensaje"),
                  icon: <MaterialIcon name="edit" size={16} />,
                  onClick: () => {
                    setEditingMsg(msg);
                    let textParaEditar = msg.text || "";
                    if (typeof textParaEditar === "string" && textParaEditar.trim().startsWith("{")) {
                      try {
                        const parsed = JSON.parse(textParaEditar);
                        if (parsed.body !== undefined) {
                          textParaEditar = parsed.body;
                        }
                      } catch {}
                    }
                    setEditInputText(textParaEditar);
                  },
                });
              }

              menuItems.push({
                label: t("chat.deleteMessage"),
                icon: <MaterialIcon name="delete" size="lg" />,
                variant: "danger",
                onClick: () => {
                  setMessageToDelete({ msg, nickname, avatar });
                },
              });
            }
          }

          if (contextMenu.type === "input") {
            menuItems.push(
              ...buildInputContextMenuItems({
                t: tCompat,
                data: contextMenu.data,
                input,
                setInput,
                inputRef: tyrannyInputRef,
              }),
            );
          }

          if (contextMenu.type === "quick-suggestion" && contextMenu.data) {
            const item = contextMenu.data as { kind?: string; isPinned?: boolean; normKey?: string };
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

      {/* Modals for Message Actions */}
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
            onConfirm={handleDeleteConfirm}
          />
        </Suspense>
      )}

      {forwardModalMsg && (
        <Suspense fallback={null}>
          <ForwardMessageModal
            message={forwardModalMsg}
            server={server}
            currentChannelId={parentMessage.channelId || "general"}
            onForward={handleForwardMessageConfirm as never}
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
                onClick={() => handleSaveEditMessage(editingMsg.id, editInputText)}
                className="onicord-btn-primary px-5 py-2 text-sm"
              >
                {t("common.save", "Guardar")}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialogModal
        isOpen={alertModal.isOpen}
        title={alertModal.title}
        message={alertModal.msg}
        confirmLabel="Entendido"
        type="alert"
        onConfirm={() => setAlertModal({ isOpen: false, title: "", msg: "" })}
      />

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
            {...({
              filesList: previewMedia.filesList || [],
              currentIndex: previewMedia.currentIndex || 0,
              server,
              roomCode: server?.roomCode,
              profile,
              onNavigate: (newIdx: number) => {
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
              },
            } as Record<string, unknown>)}
          />
        </Suspense>
      )}
    </aside>
  );
}

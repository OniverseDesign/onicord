import {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  lazy,
  Suspense,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import ChatPanel from "../chat/ChatPanel";
import RoomHeader from "./room/RoomHeader";
import RoomRightSidebar from "./room/RoomRightSidebar";
import RoomOverlays from "./room/RoomOverlays";
import { buildSanitizedMembersList } from "./room/roomMemberHelpers";
import { useGlobalVoice } from "../../context/VoiceContext";
import PluginBannerNotice from "../plugins/PluginBannerNotice";
import MaterialIcon from "../icons/MaterialIcon";
const ThreadSidePanel = lazy(
  () => import("../chat/subcomponents/ThreadSidePanel"),
);
const PinnedMessagesSidePanel = lazy(
  () => import("../chat/subcomponents/PinnedMessagesSidePanel"),
);
const AiCopilotSidePanel = lazy(
  () => import("../chat/subcomponents/AiCopilotSidePanel"),
);
import { useAiCopilotStore } from "../../stores/useAiCopilotStore";
import { createAiCopilotRoomContext } from "../../lib/aiCopilotRoomBridge";
import ForumTagsBar from "../chat/subcomponents/ForumTagsBar";
import { notificationManager } from "../../lib/notificationManager";
import type { FlameDataInput } from "../../lib/flameService";
import type { ThreadMessageLike as PanelThreadMessage } from "../chat/subcomponents/ThreadSidePanel";
import type { AppChatMessage, ChatReplyRef, ServerProfileOverride } from "../../types/domain";
import {
  evaluateServerFlame,
  triggerServerFlameInteraction,
} from "../../lib/flameService";
import {
  checkPermission,
  hasChannelAccess,
  canSpeakInChannel,
} from "../../lib/permissionsHelper";
import { buildPeerLookup, getEffectiveProfile } from "../../lib/profileUtils";

import { useRoomResizers } from "../../hooks/useRoomResizers";
import ChannelsSidebar, { type MusicStateLike } from "../navigation/ChannelsSidebar";
const RoomStreamStage = lazy(() => import("../voice/RoomStreamStage"));
const AddonStageHost = lazy(() => import("../voice/AddonStageHost"));
const WatchPartyStage = lazy(() => import("../voice/WatchPartyStage"));
const RemotePlayStage = lazy(() => import("../voice/RemotePlayStage"));
const WhiteboardStage = lazy(() => import("../whiteboard/WhiteboardStage"));
import { useWhiteboardBackgroundSync } from "../whiteboard/useWhiteboardBackgroundSync";
import { useWatchParty } from "../../context/WatchPartyContext";
import { soundEngine } from "../../lib/soundEngine";
import { normalizeChatMessage } from "../../hooks/useChatMessages";
import { useAnimatedMount } from "../../hooks/useAnimatedMount";
import { cn } from "../../lib/cn";
import {
  WebcamStreamCompositor,
  acquireWebcamStream,
  type PipPosition,
} from "../../lib/voice/webcamCompositor";

interface ChannelItem {
  id: string;
  type?: string;
  name?: string;
  [key: string]: unknown;
}

interface RoleItem {
  id: string;
  name?: string;
  color?: string;
  [key: string]: unknown;
}

interface MemberItem {
  id?: string;
  userId?: string;
  peerId?: string | null;
  nickname?: string | null;
  globalNickname?: string | null;
  avatar?: string | null;
  banner?: string | null;
  customLink?: string | null;
  profileColor?: string | null;
  customStatus?: string | null;
  status?: string;
  online?: boolean;
  isSelf?: boolean;
  isSpeaking?: boolean;
  isStreaming?: boolean;
  channelId?: string | null;
  roomCode?: string | null;
  joinedAt?: number | null;
  flame?: FlameDataInput | null;
  activity?: { name?: string | null; cover?: string | null; [key: string]: unknown } | null;
  verificationStatus?: string | null;
  serverProfiles?: Record<string, ServerProfileOverride | undefined>;
  [key: string]: unknown;
}

interface ServerLike {
  id?: string;
  roomCode?: string;
  name?: string;
  isDm?: boolean;
  lastChannelId?: string | null;
  channels?: ChannelItem[];
  roles?: RoleItem[];
  userRoles?: Record<string, string | string[]>;
  savedMembers?: Record<string, MemberItem>;
  plugins?: Array<string | { id?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

interface ProfileLike {
  id?: string;
  nickname?: string;
  username?: string;
  avatar?: string | null;
  banner?: string | null;
  customLink?: string;
  profileColor?: string;
  customStatus?: string;
  showRichPresence?: boolean;
  flame?: FlameDataInput;
  audio?: { videoDeviceId?: string; [key: string]: unknown };
  [key: string]: unknown;
}

interface ActiveGameState {
  name?: string | null;
  startTime?: number | null;
  cover?: string | null;
  type?: string;
  source?: string;
  [key: string]: unknown;
}

interface AddonStageDef {
  pluginId?: string;
  pluginName?: string;
  title?: string;
  details?: string;
  url?: string;
  streamUrl?: string;
  htmlContent?: string;
  icon?: string;
  type?: string;
  roomCode?: string | null;
  userNick?: string;
  authorName?: string;
  cover?: string | null;
  logo?: string | null;
  banner?: string | null;
  infoHash?: string | null;
  fileIdx?: number;
  trackers?: unknown[];
  subtitles?: unknown[];
  duration?: number;
  isFloating?: boolean;
  isChannel?: boolean;
  shareCapture?: { queryParam?: string; [key: string]: unknown };
  activity?: { name?: string; cover?: string | null; [key: string]: unknown };
  [key: string]: unknown;
}

type ThreadMessageLike = AppChatMessage;

interface PinnedDataState {
  pinnedMessages: AppChatMessage[];
  unpin: ((id: string) => void) | null;
}

interface UserPopoutState {
  x: number;
  y: number;
  member: MemberItem;
  isClosing?: boolean;
}

interface RoomContextMenuState {
  type: "channel" | "member" | string;
  x: number;
  y: number;
  title?: string;
  channel?: ChannelItem;
  targetUser?: MemberItem;
}

interface ModerationConfirmState {
  type: "kick" | "ban";
  targetId: string;
  nickname: string;
}

interface MultiStreamEntry {
  id: string;
  peerId: string;
  stream: MediaStream | null;
  authorName?: string;
  avatar?: string | null;
  isLocal: boolean;
}

export interface RoomViewProps {
  profile?: ProfileLike | null;
  server: ServerLike;
  servers?: ServerLike[];
  onLeave?: () => void;
  onSwitchServer?: (targetId: string) => void;
  onRefreshServers?: () => unknown;
  onServerUpdated?: (updated: ServerLike) => void;
  onProfileChange?: (updated: unknown) => void;
  musicState?: MusicStateLike | null;
  onOpenAppSettings?: (section?: string, context?: { serverId?: string | null }) => void;
  getChannelUnreadCount?: (roomCode: string | undefined, channelId: string) => number;
  markChannelAsRead?: (roomCode: string | undefined, channelId: string) => void;
  onChannelChange?: (channelId: string | null) => void;
}

export default function RoomView({
  profile,
  server,
  servers = [],
  onLeave,
  onSwitchServer,
  onRefreshServers,
  onServerUpdated,
  onProfileChange,
  musicState,
  onOpenAppSettings,
  getChannelUnreadCount,
  markChannelAsRead,
  onChannelChange,
}: RoomViewProps) {
  const { t } = useTranslation();
  const [peers, setPeers] = useState<MemberItem[]>([]);
  const peersLookup = useMemo(() => buildPeerLookup(peers), [peers]);
  const [showSettings, setShowSettings] = useState(false);
  const [contextMenu, setContextMenu] = useState<RoomContextMenuState | null>(null);
  const [moderationConfirm, setModerationConfirm] = useState<ModerationConfirmState | null>(null);
  const [securityModalPeer, setSecurityModalPeer] = useState<MemberItem | null>(null);
  const [textChannelId, setTextChannelId] = useState<string>(() => {
    const ch = server.channels?.find(
      (c) =>
        c.id === server.lastChannelId &&
        (c.type === "text" || c.type === "forum" || c.type === "whiteboard"),
    );
    return (
      ch?.id ??
      server.channels?.find(
        (c) =>
          c.type === "text" || c.type === "forum" || c.type === "whiteboard",
      )?.id ??
      "general"
    );
  });

  const [searchQuery, setSearchQuery] = useState("");
  const [inputValue, setInputValue] = useState("");
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Debounce input value to search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery(inputValue);
    }, 200);
    return () => clearTimeout(timer);
  }, [inputValue]);

  // Focus search input on onicord:focus-search custom event
  useEffect(() => {
    const handleFocusSearch = () => {
      if (searchInputRef.current) {
        searchInputRef.current.focus();
        searchInputRef.current.select?.();
      }
    };
    window.addEventListener("onicord:focus-search", handleFocusSearch);
    return () =>
      window.removeEventListener("onicord:focus-search", handleFocusSearch);
  }, []);

  const [activeDmUser, setActiveDmUser] = useState<MemberItem | null>(null);
  const [activeThreadMessage, setActiveThreadMessage] = useState<ThreadMessageLike | null>(null);
  const activeThreadRef = useRef<ThreadMessageLike | null>(null);
  if (activeThreadMessage) {
    activeThreadRef.current = activeThreadMessage;
  }
  const displayedThreadMsg = activeThreadMessage || activeThreadRef.current;

  const aiConfig = useAiCopilotStore((s) => s.config);
  const isAiCopilotLoaded = useAiCopilotStore((s) => s.isConfigLoaded);
  const loadAiConfig = useAiCopilotStore((s) => s.loadConfig);
  const isAiCopilotOpen = useAiCopilotStore((s) => s.isOpen);
  const setAiCopilotOpen = useAiCopilotStore((s) => s.setOpen);

  useEffect(() => {
    if (!isAiCopilotLoaded) {
      loadAiConfig();
    }
  }, [isAiCopilotLoaded, loadAiConfig]);

  const isCopilotActiveInRoom = Boolean(isAiCopilotOpen && aiConfig?.enabled);

  const [showPinnedPanel, setShowPinnedPanel] = useState(false);
  const [pinnedData, setPinnedData] = useState<PinnedDataState>({ pinnedMessages: [], unpin: null });
  const handlePinnedChange = useCallback((data: PinnedDataState) => setPinnedData(data), []);
  const aiCopilotOpenRef = useRef(false);
  aiCopilotOpenRef.current = isAiCopilotOpen;
  useEffect(() => {
    const toggle = () => {
      soundEngine.playNav("open");
      setShowPinnedPanel((prev) => {
        if (!prev) {
          setActiveThreadMessage(null);
          if (aiCopilotOpenRef.current) setAiCopilotOpen(false);
        }
        return !prev;
      });
    };
    window.addEventListener("onicord:open-pinned-modal", toggle);
    window.addEventListener("onicord:open-pinned", toggle);
    return () => {
      window.removeEventListener("onicord:open-pinned-modal", toggle);
      window.removeEventListener("onicord:open-pinned", toggle);
    };
  }, [setAiCopilotOpen]);

  const activeSidePanel = activeThreadMessage
    ? "thread"
    : showPinnedPanel
      ? "pinned"
      : isCopilotActiveInRoom
        ? "copilot"
        : null;
  const lastSidePanelRef = useRef<string | null>(null);
  if (activeSidePanel) {
    lastSidePanelRef.current = activeSidePanel;
  }
  const {
    shouldRender: shouldRenderSidePanel,
    isAnimatingOut: isSidePanelClosing,
  } = useAnimatedMount(Boolean(activeSidePanel), 160);
  const displayedSidePanel = activeSidePanel || lastSidePanelRef.current;
  const canRenderSidePanel =
    shouldRenderSidePanel &&
    Boolean(displayedSidePanel) &&
    (displayedSidePanel !== "thread" || Boolean(displayedThreadMsg));

  const roomMessagesRef = useRef<AppChatMessage[]>([]);
  const [threadMessages, setThreadMessages] = useState<AppChatMessage[]>([]);
  const toggleReactionRef = useRef<((messageId: string, emoji: string, targetChannelId?: string) => void) | null>(null);
  const centralContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!shouldRenderSidePanel) {
      lastSidePanelRef.current = null;
    }
    if (!shouldRenderSidePanel || (displayedSidePanel !== "thread" && !activeThreadMessage)) {
      activeThreadRef.current = null;
      setThreadMessages([]);
    }
  }, [shouldRenderSidePanel, displayedSidePanel, activeThreadMessage]);

  useEffect(() => {
    if (centralContainerRef.current) {
      centralContainerRef.current.scrollLeft = 0;
    }
  }, [shouldRenderSidePanel]);

  const [channelMessages, setChannelMessages] = useState<AppChatMessage[]>([]);
  const [selectedTagFilter, setSelectedTagFilter] = useState<string | null>(null);
  const isForumChannelRef = useRef(false);

  useEffect(() => {
    setSelectedTagFilter(null);
    setChannelMessages([]);
  }, [textChannelId]);

  const handleMessagesUpdate = useCallback((msgs: AppChatMessage[]) => {
    roomMessagesRef.current = msgs;
    if (isForumChannelRef.current) {
      setChannelMessages(msgs);
    }
    if (activeThreadRef.current) {
      setThreadMessages(msgs);
    }
  }, []);

  const handleToggleReactionFromAnywhere = useCallback(
    (messageId: string, emoji: string, targetChannelId?: string) => {
      if (toggleReactionRef.current) {
        toggleReactionRef.current(messageId, emoji, targetChannelId);
      }
    },
    [],
  );

  const handleOpenThread = useCallback(
    (msg: ThreadMessageLike) => {
      soundEngine.playNav("open");
      setAiCopilotOpen(false);
      setShowPinnedPanel(false);
      activeThreadRef.current = msg;
      setThreadMessages(roomMessagesRef.current);
      setActiveThreadMessage(msg);
    },
    [setAiCopilotOpen],
  );

  const handleToggleAiCopilot = useCallback(() => {
    soundEngine.playNav(isAiCopilotOpen ? "close" : "open");
    if (!isAiCopilotOpen) {
      setActiveThreadMessage(null);
      setShowPinnedPanel(false);
    }
    setAiCopilotOpen(!isAiCopilotOpen);
  }, [isAiCopilotOpen, setAiCopilotOpen]);

  const watchParty = useWatchParty();
  const hasActiveWatchParty = Boolean(
    watchParty?.session?.videoId &&
    watchParty?.hasJoined &&
    watchParty?.session?.type !== "cinema",
  );
  const isWatchPartyFloating = Boolean(watchParty?.isFloating);
  const isWatchPartyFullscreen = Boolean(watchParty?.isFullscreen);
  const setWatchPartyFullscreen = watchParty?.setIsFullscreen;

  const [activeAddonStage, setActiveAddonStage] = useState<AddonStageDef | null>(null);
  const [isStageFloating, setIsStageFloating] = useState(false);
  const [isStageFullscreen, setIsStageFullscreen] = useState(false);

  const activeAddonStageRef = useRef<AddonStageDef | null>(activeAddonStage);
  activeAddonStageRef.current = activeAddonStage;

  const handleCloseStage = useCallback((fromIpc = false) => {
    soundEngine.playNav("close");
    setActiveAddonStage(null);
    setIsStageFloating(false);
    setIsStageFullscreen(false);
    window.electronAPI?.setFullscreen?.(false);
    setActiveGame((prev) =>
      prev?.source?.startsWith("addon:")
        ? { name: null, cover: null, type: "game", startTime: null }
        : prev,
    );
    if (!fromIpc) {
      (window.electronAPI?.closeStageView as unknown as (() => void) | undefined)?.();
    }
  }, []);

  const handleOpenStage = useCallback(
    (stageDef: AddonStageDef | null | undefined, fromIpc = false) => {
      if (!stageDef) return;
      const userNick = profile?.nickname || profile?.username || "Jugador";
      (window as { _onicordUserNick?: string })._onicordUserNick = userNick;
      const enrichedStageDef = {
        ...stageDef,
        userNick: stageDef.userNick || userNick,
        authorName: stageDef.authorName || userNick,
      };

      const currentStage = activeAddonStageRef.current;
      if (currentStage && currentStage.pluginId === enrichedStageDef.pluginId) {
        // If opening a game stage with a different URL, load the new stage
        const isDifferentTarget =
          (enrichedStageDef.url && enrichedStageDef.url !== currentStage.url) ||
          (enrichedStageDef.activity?.name &&
            enrichedStageDef.activity.name !== currentStage.activity?.name);
        if (!isDifferentTarget) {
          // Only toggle PiP without reloading if targeting exact same stage
          setIsStageFloating((prevFloating) => !prevFloating);
          return;
        }
      }

      soundEngine.playNav("open");
      setActiveAddonStage(enrichedStageDef);
      setIsStageFloating(Boolean(enrichedStageDef.isFloating));

      if (enrichedStageDef.isChannel) {
        watchParty?.joinWatchParty?.();
      }

      // If triggered by a local DOM event (such as chat invite click), sync with Electron
      if (!fromIpc) {
        window.electronAPI?.openStageView?.(enrichedStageDef);
      }
    },
    [profile?.nickname, profile?.username],
  );

  useEffect(() => {
    const unsubOpen = window.electronAPI?.onOpenStageView?.((raw: unknown) =>
      handleOpenStage(raw as AddonStageDef, true),
    );
    const unsubClose = window.electronAPI?.onCloseStageView?.(() =>
      handleCloseStage(true),
    );

    const onCustomOpen = (e: Event) =>
      handleOpenStage((e as CustomEvent<AddonStageDef>).detail, false);
    const onCustomClose = () => handleCloseStage(false);

    window.addEventListener("onicord:open-stage", onCustomOpen);
    window.addEventListener("onicord:close-stage", onCustomClose);

    return () => {
      unsubOpen?.();
      unsubClose?.();
      window.removeEventListener("onicord:open-stage", onCustomOpen);
      window.removeEventListener("onicord:close-stage", onCustomClose);
    };
  }, [handleOpenStage, handleCloseStage]);

  useEffect(() => {
    if (!textChannelId?.startsWith("dm_")) {
      setActiveDmUser(null);
    }
    setActiveThreadMessage(null);
    setShowPinnedPanel(false);
  }, [server.roomCode, textChannelId]);

  const handleSendThreadReply = useCallback(
    async (parentMsgId: string, replyText: string, replyData: ChatReplyRef | null = null) => {
      if (
        !parentMsgId ||
        !replyText.trim() ||
        !window.electronAPI?.sendChatMessage ||
        !server.roomCode
      )
        return;
      try {
        let payloadObj: Record<string, unknown>;
        if (replyText.trim().startsWith("{")) {
          try {
            const parsed = JSON.parse(replyText.trim());
            payloadObj = {
              ...parsed,
              threadParentId: parentMsgId,
            };
          } catch {
            payloadObj = {
              body: replyText.trim(),
              threadParentId: parentMsgId,
            };
          }
        } else {
          payloadObj = {
            body: replyText.trim(),
            threadParentId: parentMsgId,
          };
        }

        if (replyData) {
          payloadObj.replyTo = replyData;
        }

        const threadPayload = JSON.stringify(payloadObj);

        const optimisticReply = normalizeChatMessage({
          id: `opt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          roomCode: server.roomCode,
          channelId: textChannelId,
          authorId: profile?.id || "self",
          authorNickname: profile?.nickname || "Yo",
          authorAvatar: profile?.avatar || null,
          text: threadPayload,
          rawText: threadPayload,
          replyTo: replyData,
          timestamp: Date.now(),
          threadParentId: parentMsgId,
          isOptimistic: true,
        });
        roomMessagesRef.current = [...roomMessagesRef.current, optimisticReply];
        setThreadMessages((prev) => [...prev, optimisticReply]);

        await window.electronAPI.sendChatMessage(
          server.roomCode,
          textChannelId,
          threadPayload,
        );
        triggerServerFlameInteraction(profile, server, onProfileChange);
      } catch (err) {
        console.error("Error sending thread reply:", err);
      }
    },
    [server, textChannelId, profile, onProfileChange],
  );

  useEffect(() => {
    onChannelChange?.(textChannelId);
    setInputValue("");
    setSearchQuery("");
    return () => onChannelChange?.(null);
  }, [textChannelId, onChannelChange]);

  const [userPopout, setUserPopout] = useState<UserPopoutState | null>(null);
  const closingPopoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (closingPopoutTimerRef.current) {
        clearTimeout(closingPopoutTimerRef.current);
      }
    };
  }, []);

  const handleCloseUserPopout = useCallback(() => {
    if (closingPopoutTimerRef.current) {
      clearTimeout(closingPopoutTimerRef.current);
    }
    setUserPopout(null);
  }, []);

  const handleUserClick = useCallback((e: ReactMouseEvent<HTMLElement> | null, member: MemberItem) => {
    const clientX = e?.clientX ?? Math.round(window.innerWidth / 2);
    const clientY = e?.clientY ?? Math.round(window.innerHeight / 3);
    e?.stopPropagation?.();
    const getMemberId = (m: MemberItem | null | undefined) => (m ? m.id || m.userId || m.peerId : null);
    const clickedId = getMemberId(member);

    setUserPopout((prev) => {
      const prevId = getMemberId(prev?.member);
      // If menu is open for this user and not animating out, trigger exit animation
      if (prev && prevId === clickedId && !prev.isClosing) {
        if (closingPopoutTimerRef.current)
          clearTimeout(closingPopoutTimerRef.current);
        closingPopoutTimerRef.current = setTimeout(() => {
          setUserPopout(null);
        }, 110);
        return { ...prev, isClosing: true };
      }
      // If menu was closing or targeting a different user, open fresh popout
      if (closingPopoutTimerRef.current)
        clearTimeout(closingPopoutTimerRef.current);
      return { x: clientX, y: clientY, member, isClosing: false };
    });
  }, []);

  const [activeGame, setActiveGame] = useState<ActiveGameState>({
    name: null,
    startTime: null,
    cover: null,
  });

  const [cachedActiveGame, setCachedActiveGame] = useState<ActiveGameState>(activeGame);
  useEffect(() => {
    if (activeGame?.name) {
      setCachedActiveGame(activeGame);
    }
  }, [activeGame]);
  const hasActiveGame = Boolean(activeGame && activeGame.name);
  const displayGame = activeGame?.name ? activeGame : cachedActiveGame;

  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(
        `onicord_collapsed_cats_${server.roomCode}`,
      );
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleCategory = (catId: string) => {
    setCollapsedCategories((prev) => {
      const willBeCollapsed = !prev[catId];
      soundEngine.playNav(willBeCollapsed ? "collapse" : "expand");
      const next = { ...prev, [catId]: willBeCollapsed };
      localStorage.setItem(
        `onicord_collapsed_cats_${server.roomCode}`,
        JSON.stringify(next),
      );
      return next;
    });
  };

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    if (api.getCurrentGame) {
      api.getCurrentGame().then((state) => {
        if (state) setActiveGame(state as ActiveGameState);
      });
    }

    const unsub = api.onGameActivityChanged((gameData) => {
      setActiveGame((gameData as ActiveGameState | null) || { name: null, startTime: null, cover: null });
    });

    return () => unsub?.();
  }, []);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  useEffect(() => {
    localStreamRef.current = localStream;
  }, [localStream]);
  const streamCompositorRef = useRef<WebcamStreamCompositor | null>(null);
  const rawScreenStreamRef = useRef<MediaStream | null>(null);
  const localStreamSettingsRef = useRef({
    resolution: "720",
    gameMode: false,
    webcamDeviceId: "",
  });
  const [localStreamMode, setLocalStreamMode] = useState("screen");
  const [isLocalWebcamActive, setIsLocalWebcamActive] = useState(false);
  const [webcamPosition, setWebcamPosition] = useState<PipPosition>(() => {
    return (
      (localStorage.getItem("onicord_stream_webcam_position") as PipPosition | null) || "bottom-right"
    );
  });
  const [webcamMirror, setWebcamMirror] = useState(() => {
    return localStorage.getItem("onicord_stream_webcam_mirror") !== "false";
  });
  const [isWebcamBusy, setIsWebcamBusy] = useState(false);

  const [isStreamFloating, setIsStreamFloating] = useState(false);
  const [isStreamFullscreen, setIsStreamFullscreen] = useState(false);
  const [activeStreamUserId, setActiveStreamUserId] = useState<string | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [isMultiStreamMode, setIsMultiStreamMode] = useState(false);
  const [activeMultiAudioPeerId, setActiveMultiAudioPeerId] = useState<string | null>(null);
  const [remoteStreamsMap, setRemoteStreamsMap] = useState<Record<string, MediaStream>>({});
  const activeStreamUserIdRef = useRef<string | null>(null);
  const pendingMultiChannelRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (streamCompositorRef.current) {
        streamCompositorRef.current.destroy();
        streamCompositorRef.current = null;
      }
      if (rawScreenStreamRef.current) {
        rawScreenStreamRef.current.getTracks().forEach((tr) => {
          try {
            tr.enabled = false;
            tr.stop();
          } catch {}
        });
        rawScreenStreamRef.current = null;
      }
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((tr) => {
          try {
            tr.enabled = false;
            tr.stop();
          } catch {}
        });
      }
    };
  }, []);

  useEffect(() => {
    if (!isStreamFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsStreamFullscreen(false);
        window.electronAPI?.setFullscreen?.(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isStreamFullscreen]);

  const isAnyStageFullscreen =
    isStreamFullscreen || isStageFullscreen || isWatchPartyFullscreen;
  const prevAnyStageFullscreenRef = useRef(false);

  useEffect(() => {
    if (prevAnyStageFullscreenRef.current === isAnyStageFullscreen) return;
    prevAnyStageFullscreenRef.current = isAnyStageFullscreen;
    window.dispatchEvent(
      new CustomEvent("onicord:stage-fullscreen-change", {
        detail: { isFullscreen: isAnyStageFullscreen },
      }),
    );
  }, [isAnyStageFullscreen]);

  useEffect(() => {
    return () => {
      if (prevAnyStageFullscreenRef.current) {
        window.dispatchEvent(
          new CustomEvent("onicord:stage-fullscreen-change", {
            detail: { isFullscreen: false },
          }),
        );
        window.electronAPI?.setFullscreen?.(false);
      }
    };
  }, []);

  useEffect(() => {
    if (!isAnyStageFullscreen || !window.electronAPI?.onFullscreenChange)
      return;
    return window.electronAPI.onFullscreenChange((isOsFullscreen) => {
      if (!isOsFullscreen) {
        setIsStreamFullscreen(false);
        setIsStageFullscreen(false);
        setWatchPartyFullscreen?.(false);
      }
    });
  }, [isAnyStageFullscreen, setWatchPartyFullscreen]);

  useEffect(() => {
    const handleVideoUpdate = (e: Event) => {
      const { peerId, stream } = (e as CustomEvent<{ peerId?: string; stream?: MediaStream | null } | undefined>).detail || {};
      if (!peerId) return;
      if (stream && peerId === activeStreamUserIdRef.current) {
        setRemoteStream(stream);
      }
      setRemoteStreamsMap((prev) => {
        if (!stream) {
          if (!(peerId in prev)) return prev;
          const next = { ...prev };
          delete next[peerId];
          return next;
        }
        if (prev[peerId] === stream) return prev;
        return { ...prev, [peerId]: stream };
      });
    };
    window.addEventListener("peer-video-update", handleVideoUpdate);
    return () =>
      window.removeEventListener("peer-video-update", handleVideoUpdate);
  }, []);

  const [speakingPeers, setSpeakingPeers] = useState<Set<string>>(() => new Set());

  // Panel resizers hook
  const {
    leftWidth,
    rightWidth,
    threadWidth,
    startResizeLeft,
    startResizeRight,
    startResizeThread,
  } = useRoomResizers({
    activeThreadMessage,
    setActiveThreadMessage,
  });

  const isCategoryNode = (c: ChannelItem) =>
    c.type === "category" || String(c.id).startsWith("cat-");

  const textChannels =
    server.channels?.filter(
      (c) =>
        (c.type === "text" ||
          c.type === "forum" ||
          c.type === "whiteboard" ||
          !c.type) &&
        !isCategoryNode(c) &&
        hasChannelAccess(server, c, profile?.id || ""),
    ) ?? [];

  const activeTextChannel =
    textChannels.find((c) => c.id === textChannelId) ?? textChannels[0];
  isForumChannelRef.current = activeTextChannel?.type === "forum";

  useWhiteboardBackgroundSync(
    server?.roomCode,
    profile?.id || "self",
    activeTextChannel?.type === "whiteboard" && !server?.isDm
      ? activeTextChannel.id
      : null,
    server?.channels,
  );
  const globalVoice = useGlobalVoice();
  const isCurrentServerVoice =
    (globalVoice.currentVoiceServerId &&
      globalVoice.currentVoiceServerId === server.id) ||
    (globalVoice.currentVoiceRoomCode &&
      globalVoice.currentVoiceRoomCode === server.roomCode);
  const selectedVoiceChannelId = isCurrentServerVoice
    ? globalVoice.currentVoiceChannelId
    : null;

  const activeVoiceChannel = useMemo(() => {
    if (!globalVoice.currentVoiceChannelId) return null;
    const channelsToSearch =
      globalVoice.currentVoiceServer?.channels || server.channels || [];
    return (
      channelsToSearch.find(
        (c) => c.id === globalVoice.currentVoiceChannelId,
      ) || null
    );
  }, [
    globalVoice.currentVoiceChannelId,
    globalVoice.currentVoiceServer?.channels,
    server.channels,
  ]);

  const resolvedVoiceChannelName = useMemo(() => {
    if (!activeVoiceChannel) {
      return globalVoice.currentVoiceChannelId || "";
    }
    if (
      activeVoiceChannel.name === "Voice Lounge" ||
      activeVoiceChannel.name === "voice-lounge"
    ) {
      return t(
        "serverSettings.channels.defaultVoiceChannelName",
        "Voice Lounge",
      );
    }
    return String(activeVoiceChannel.name || "");
  }, [activeVoiceChannel, globalVoice.currentVoiceChannelId, t]);

  const voice = globalVoice;
  const { localPeerId } = voice;

  useEffect(() => {
    if (voice.error) {
      notificationManager.showToast(
        t("voice.errorTitle", "Error de Voz"),
        voice.error,
        "danger",
      );
    }
  }, [voice.error, t]);

  useEffect(() => {
    const handleSpeakingChange = (e: Event) => {
      const { peerId, isSpeaking } = (e as CustomEvent<{ peerId: string; isSpeaking?: boolean }>).detail;
      setSpeakingPeers((prev) => {
        const has = prev.has(peerId);
        if (Boolean(isSpeaking) === has) return prev;
        const next = new Set(prev);
        if (isSpeaking) {
          next.add(peerId);
        } else {
          next.delete(peerId);
        }
        return next;
      });
    };

    window.addEventListener("peer-speaking-change", handleSpeakingChange);
    return () => {
      window.removeEventListener("peer-speaking-change", handleSpeakingChange);
    };
  }, []);

  const getHighestRoleForUser = useCallback(
    (uid: string | undefined) => {
      if (!uid) return null;
      const roles = server.roles || [];
      const userRoles = server.userRoles || {};
      const uRoles = Array.isArray(userRoles[uid])
        ? userRoles[uid]
        : userRoles[uid]
          ? [userRoles[uid]]
          : [];
      if (uRoles.length === 0) return null;
      const activeRoles = uRoles
        .map((id) => roles.find((r) => String(r.id) === String(id)))
        .filter((r): r is RoleItem => Boolean(r));
      activeRoles.sort(
        (a, b) =>
          roles.findIndex((r) => String(r.id) === String(a.id)) -
          roles.findIndex((r) => String(r.id) === String(b.id)),
      );
      return activeRoles[0] || null;
    },
    [server.roles, server.userRoles],
  );

  const serverKey = server?.roomCode || server?.id;
  const localEffective = useMemo(() => {
    return getEffectiveProfile(profile, serverKey, servers) || profile;
  }, [profile, serverKey, servers]);

  const sanitizedMembersList = useMemo(
    () =>
      buildSanitizedMembersList({
        profile,
        localEffective,
        peers,
        server,
        activeGame,
        getHighestRoleForUser,
        youLabel: t("common.you"),
      }),
    [
      profile,
      localEffective,
      peers,
      activeGame,
      server,
      getHighestRoleForUser,
      t,
    ],
  );

  const resolvedDmUser = useMemo(() => {
    if (!textChannelId || !textChannelId.startsWith("dm_")) return null;

    const raw = textChannelId.slice(3);
    const myId = profile?.id;
    let otherUserId = null;

    if (myId && raw.includes(myId)) {
      if (raw.startsWith(myId + "_")) {
        otherUserId = raw.slice(myId.length + 1);
      } else if (raw.endsWith("_" + myId)) {
        otherUserId = raw.slice(0, raw.length - myId.length - 1);
      }
    }

    if (!otherUserId) {
      const parts = raw.split("_");
      otherUserId = parts.find((id) => id !== myId) || parts[0];
    }

    if (
      activeDmUser &&
      (activeDmUser.id === otherUserId ||
        activeDmUser.userId === otherUserId ||
        activeDmUser.peerId === otherUserId)
    ) {
      return activeDmUser;
    }

    if (!otherUserId) return null;

    if (Array.isArray(peers)) {
      const foundInPeers = peers.find(
        (p) =>
          p.id === otherUserId ||
          p.userId === otherUserId ||
          p.peerId === otherUserId,
      );
      if (foundInPeers) return foundInPeers;
    }

    if (Array.isArray(sanitizedMembersList)) {
      const foundInMembers = sanitizedMembersList.find(
        (m) =>
          m.id === otherUserId ||
          m.userId === otherUserId ||
          m.peerId === otherUserId,
      );
      if (foundInMembers) return foundInMembers;
    }

    if (server?.savedMembers && server.savedMembers[otherUserId]) {
      return server.savedMembers[otherUserId];
    }

    return { id: otherUserId, nickname: "Usuario" };
  }, [
    textChannelId,
    activeDmUser,
    profile?.id,
    peers,
    server?.savedMembers,
    sanitizedMembersList,
  ]);

  const voiceMembersDisplay = useMemo(() => {
    const serverChannelIds = new Set((server.channels || []).map((c) => c.id));
    const activeFollowChannelId =
      isCurrentServerVoice &&
      typeof globalVoice.currentVoiceChannelId === "string" &&
      globalVoice.currentVoiceChannelId.startsWith("follow:")
        ? globalVoice.currentVoiceChannelId
        : null;
    const serverRoomCode = String(server?.roomCode || server?.id || "")
      .trim()
      .toUpperCase();

    return (voice.members || [])
      .filter((m) => {
        const isAllowedChannel =
          Boolean(m.channelId && serverChannelIds.has(m.channelId)) ||
          Boolean(activeFollowChannelId && m.channelId === activeFollowChannelId);
        if (m.isSelf) {
          return isCurrentServerVoice && isAllowedChannel;
        }
        if (!isAllowedChannel) return false;
        if (m.roomCode && serverRoomCode) {
          return String(m.roomCode).trim().toUpperCase() === serverRoomCode;
        }
        return true;
      })
      .map((m): MemberItem => {
        if (m.isSelf) {
          const amISpeaking =
            Boolean(localPeerId && speakingPeers.has(localPeerId)) ||
            Boolean(profile?.id && speakingPeers.has(profile.id)) ||
            Boolean(m.isSpeaking);
          return {
            ...m,
            id: profile?.id,
            nickname:
              localEffective?.nickname ?? profile?.nickname ?? m.nickname,
            avatar: localEffective?.avatar ?? profile?.avatar ?? m.avatar,
            banner:
              (localEffective?.banner ?? profile?.banner ?? m.banner ?? null) as string | null,
            isSpeaking: amISpeaking,
            isStreaming: Boolean(voice.isStreaming),
            customLink: localEffective?.customLink ?? profile?.customLink,
            profileColor: localEffective?.profileColor ?? profile?.profileColor,
            customStatus: localEffective?.customStatus ?? profile?.customStatus,
            globalNickname: profile?.nickname || null,
            flame: profile?.flame,
            activity:
              profile?.showRichPresence !== false && activeGame?.name
                ? activeGame
                : null,
            role: getHighestRoleForUser(profile?.id),
          } as MemberItem;
        }

        const remoteUserId = m.id || m.userId;
        const peerProfile = (
          (m.peerId && peersLookup.get(String(m.peerId))) ||
          (remoteUserId && peersLookup.get(String(remoteUserId))) ||
          (m.id && peersLookup.get(String(m.id))) ||
          null
        ) as MemberItem | null;
        const finalUserId = peerProfile?.id || remoteUserId || m.peerId;
        const isPeerSpeaking =
          Boolean(m.isSpeaking) ||
          Boolean(m.peerId && speakingPeers.has(String(m.peerId))) ||
          Boolean(finalUserId && speakingPeers.has(String(finalUserId)));
        const savedInfo = finalUserId ? server?.savedMembers?.[String(finalUserId)] : undefined;
        const serverScopeKey = server?.roomCode
          ? String(server.roomCode).trim().toUpperCase()
          : null;
        const peerServerOverride = (
          serverScopeKey && peerProfile?.serverProfiles
            ? peerProfile.serverProfiles[serverScopeKey] ||
              (server?.roomCode ? peerProfile.serverProfiles[server.roomCode] : undefined) ||
              (server?.id ? peerProfile.serverProfiles[server.id] : undefined)
            : null
        ) as MemberItem | null;

        const effNickname =
          savedInfo?.nickname ||
          peerServerOverride?.nickname ||
          m.nickname ||
          peerProfile?.nickname ||
          "User";
        const effAvatar =
          savedInfo?.avatar !== undefined
            ? savedInfo.avatar
            : peerServerOverride?.avatar !== undefined &&
                peerServerOverride?.avatar !== null &&
                peerServerOverride?.avatar !== ""
              ? peerServerOverride.avatar
              : (m.avatar ?? peerProfile?.avatar ?? null);
        const effBanner =
          savedInfo?.banner !== undefined
            ? savedInfo.banner
            : peerServerOverride?.banner !== undefined &&
                peerServerOverride?.banner !== null &&
                peerServerOverride?.banner !== ""
              ? peerServerOverride.banner
              : (m.banner ?? peerProfile?.banner ?? null);
        const effLink =
          savedInfo?.customLink !== undefined
            ? savedInfo.customLink
            : peerServerOverride?.customLink !== undefined
              ? peerServerOverride.customLink
              : peerProfile?.customLink || "";
        const effColor =
          savedInfo?.profileColor ||
          peerServerOverride?.profileColor ||
          peerProfile?.profileColor ||
          "";
        const effStatus =
          savedInfo?.customStatus !== undefined
            ? savedInfo.customStatus
            : peerServerOverride?.customStatus !== undefined
              ? peerServerOverride.customStatus
              : peerProfile?.customStatus || "";
        const effGlobal =
          savedInfo?.globalNickname ||
          peerServerOverride?.globalNickname ||
          peerProfile?.nickname ||
          null;

        return {
          ...m,
          id: finalUserId ? String(finalUserId) : undefined,
          peerId: m.peerId,
          nickname: effNickname,
          avatar: effAvatar,
          banner: effBanner as string | null,
          isSpeaking: isPeerSpeaking,
          isStreaming: Boolean(m.isStreaming),
          activity:
            peerProfile?.showRichPresence !== false
              ? peerProfile?.activity || null
              : null,
          customLink: effLink,
          profileColor: effColor,
          customStatus: effStatus,
          globalNickname: effGlobal,
          flame: peerProfile?.flame || m.flame || null,
          role: getHighestRoleForUser(finalUserId ? String(finalUserId) : undefined),
        };
      });
  }, [
    voice.members,
    peersLookup,
    profile,
    localPeerId,
    speakingPeers,
    voice.isStreaming,
    activeGame,
    server.channels,
    isCurrentServerVoice,
    globalVoice.currentVoiceChannelId,
    getHighestRoleForUser,
  ]);

  useEffect(() => {
    if (activeStreamUserId) {
      const activeMember = voiceMembersDisplay.find(
        (m) => m.peerId === activeStreamUserId || m.id === activeStreamUserId,
      );
      if (!activeMember || !activeMember.isStreaming) {
        setActiveStreamUserId(null);
        activeStreamUserIdRef.current = null;
        setRemoteStream(null);
        setIsStreamFloating(false);
      }
    }
  }, [activeStreamUserId, voiceMembersDisplay]);

  const streamingMembersInCurrentChannel = useMemo(() => {
    if (!selectedVoiceChannelId) return [];
    return voiceMembersDisplay.filter(
      (m) => m.channelId === selectedVoiceChannelId && m.isStreaming,
    );
  }, [voiceMembersDisplay, selectedVoiceChannelId]);

  useEffect(() => {
    if (!selectedVoiceChannelId) {
      setRemoteStreamsMap((prev) => (Object.keys(prev).length > 0 ? {} : prev));
      return;
    }
    const activePeerIds = new Set(
      streamingMembersInCurrentChannel
        .filter((m) => !m.isSelf && m.peerId)
        .map((m) => String(m.peerId)),
    );
    setRemoteStreamsMap((prev) => {
      let changed = false;
      const next: Record<string, MediaStream> = {};
      for (const [pid, st] of Object.entries(prev)) {
        if (activePeerIds.has(pid) && st) {
          next[pid] = st;
        } else {
          changed = true;
        }
      }
      for (const pid of activePeerIds) {
        if (!next[pid]) {
          const live = voice.getRemoteStream?.(pid);
          if (live) {
            next[pid] = live;
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [streamingMembersInCurrentChannel, selectedVoiceChannelId, voice]);

  const multiStreamEntries = useMemo<MultiStreamEntry[]>(() => {
    if (!isMultiStreamMode || !selectedVoiceChannelId) return [];
    return streamingMembersInCurrentChannel
      .map((m): MultiStreamEntry | null => {
        const entryId = String(m.peerId || (m.isSelf ? localPeerId || "self" : m.id));
        const streamObj = m.isSelf
          ? localStream
          : (m.peerId ? remoteStreamsMap[m.peerId] || voice.getRemoteStream?.(m.peerId) : null) ||
            null;
        if (m.isSelf && !streamObj) return null;
        return {
          id: entryId,
          peerId: entryId,
          stream: streamObj,
          authorName:
            (m.isSelf
              ? (localEffective?.nickname ?? profile?.nickname ?? t("common.you"))
              : m.nickname) || undefined,
          avatar: m.avatar,
          isLocal: Boolean(m.isSelf),
        };
      })
      .filter((e): e is MultiStreamEntry => Boolean(e));
  }, [
    isMultiStreamMode,
    selectedVoiceChannelId,
    streamingMembersInCurrentChannel,
    localPeerId,
    localStream,
    remoteStreamsMap,
    voice,
    localEffective?.nickname,
    profile?.nickname,
    t,
  ]);

  useEffect(() => {
    if (!isMultiStreamMode) return;
    if (streamingMembersInCurrentChannel.length === 0) {
      setIsMultiStreamMode(false);
      setActiveMultiAudioPeerId(null);
      setIsStreamFloating(false);
      setIsStreamFullscreen(false);
      window.electronAPI?.setFullscreen?.(false);
      return;
    }
    const stillValid = multiStreamEntries.some(
      (e) => e.id === activeMultiAudioPeerId,
    );
    if (!stillValid) {
      const firstRemote = multiStreamEntries.find((e) => !e.isLocal);
      const fallback = firstRemote || multiStreamEntries[0] || null;
      setActiveMultiAudioPeerId(fallback ? fallback.id : null);
    }
  }, [
    isMultiStreamMode,
    streamingMembersInCurrentChannel.length,
    multiStreamEntries,
    activeMultiAudioPeerId,
  ]);

  const serverFlame = useMemo(() => {
    return evaluateServerFlame(server || {}, sanitizedMembersList);
  }, [server, sanitizedMembersList]);

  const voiceStartTimesRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const currentStartTimes = voiceStartTimesRef.current;
    const activeChannelsMap = new Map<string, MemberItem[]>();

    (voiceMembersDisplay || []).forEach((m) => {
      if (m.channelId) {
        const existing = activeChannelsMap.get(m.channelId) || [];
        existing.push(m);
        activeChannelsMap.set(m.channelId, existing);
      }
    });

    activeChannelsMap.forEach((membersInCh, channelId) => {
      const timestamps = membersInCh
        .map((m) => m.joinedAt)
        .filter((ts): ts is number => typeof ts === "number" && ts > 0);

      if (timestamps.length > 0) {
        currentStartTimes[channelId] = Math.min(...timestamps);
      } else if (!currentStartTimes[channelId]) {
        currentStartTimes[channelId] = Date.now();
      }
    });

    Object.keys(currentStartTimes).forEach((channelId) => {
      if (!activeChannelsMap.has(channelId)) {
        delete currentStartTimes[channelId];
      }
    });
  }, [voiceMembersDisplay]);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    let isMounted = true;
    setPeers([]);

    const targetRoomUpper = String(server?.roomCode || "")
      .trim()
      .toUpperCase();
    const normalizePeerPresence = (peerObj: MemberItem): MemberItem => {
      const status =
        peerObj.status || (peerObj.online === false ? "offline" : "online");
      return {
        ...peerObj,
        id: peerObj.id || peerObj.peerId || peerObj.userId,
        status,
        online:
          status !== "invisible" &&
          status !== "offline" &&
          peerObj.online !== false,
      };
    };

    const syncPeersFromMain = () => {
      if (!api.getRoomState) return;
      (api.getRoomState as unknown as (room?: string | null) => Promise<{ roomCode?: string; peers?: MemberItem[] } | null>)(targetRoomUpper || null)
        .then((state) => {
          if (!isMounted) return;
          const stateRoom = state?.roomCode
            ? String(state.roomCode).trim().toUpperCase()
            : null;
          if (targetRoomUpper && stateRoom && stateRoom !== targetRoomUpper)
            return;
          if (Array.isArray(state?.peers)) {
            setPeers(state.peers.map((p) => normalizePeerPresence(p as MemberItem)));
          }
        })
        .catch(() => {});
    };

    syncPeersFromMain();
    const syncInterval = setInterval(syncPeersFromMain, 5000);
    const handleWindowFocus = () => syncPeersFromMain();
    window.addEventListener("focus", handleWindowFocus);

    const unsubRoomJoined = api.onRoomJoined?.((data) => {
      const joinedCode = data?.code
        ? String(data.code).trim().toUpperCase()
        : null;
      if (!targetRoomUpper || !joinedCode || joinedCode === targetRoomUpper) {
        syncPeersFromMain();
      }
    });

    const unsubRoomCreated = api.onRoomCreated?.((data) => {
      const createdCode = data?.code
        ? String(data.code).trim().toUpperCase()
        : null;
      if (!targetRoomUpper || !createdCode || createdCode === targetRoomUpper) {
        syncPeersFromMain();
      }
    });

    const unsubPeerUpdated = window.electronAPI?.on?.(
      "peer:updated",
      (rawPeer: unknown) => {
        const updatedPeer = rawPeer as MemberItem | null | undefined;
        if (!updatedPeer) return;
        setPeers((prev) => {
          let found = false;
          const updated = prev.map((p) => {
            const isMatch =
              p.id === updatedPeer.id ||
              (p.peerId && p.peerId === updatedPeer.peerId) ||
              (p.userId && p.userId === updatedPeer.userId) ||
              p.id === updatedPeer.peerId ||
              p.peerId === updatedPeer.id;

            if (isMatch) {
              found = true;
              const nextStatus = updatedPeer.status || p.status || "online";
              const nextOnline = updatedPeer.status
                ? nextStatus !== "invisible" && nextStatus !== "offline"
                : (updatedPeer.online ?? true);
              return {
                ...p,
                ...updatedPeer,
                activity: updatedPeer.activity !== undefined ? updatedPeer.activity : p.activity,
                status: nextStatus,
                online: nextOnline,
              };
            }
            return p;
          });

          if (
            !found &&
            (updatedPeer.userId || updatedPeer.id) &&
            (updatedPeer.online !== false || updatedPeer.peerId)
          ) {
            const nextStatus =
              updatedPeer.status ||
              (updatedPeer.online === false ? "offline" : "online");
            updated.push({
              ...updatedPeer,
              id: updatedPeer.userId || updatedPeer.id || updatedPeer.peerId || undefined,
              status: nextStatus,
              online:
                nextStatus !== "invisible" &&
                nextStatus !== "offline" &&
                updatedPeer.online !== false,
            });
          }

          const uniqueMap = new Map<string, MemberItem>();
          updated.forEach((p) => {
            const uid = p.userId || p.id || p.peerId;
            if (!uid) return;
            if (uniqueMap.has(uid)) {
              uniqueMap.set(uid, { ...uniqueMap.get(uid), ...p });
            } else {
              uniqueMap.set(uid, p);
            }
          });
          return Array.from(uniqueMap.values());
        });
      },
    );

    const unsubJoin = api.onPeerJoined((rawPeer: unknown) => {
      const peer = rawPeer as MemberItem | null | undefined;
      if (
        !peer ||
        (!peer.userId &&
          (peer.nickname === "Conectando…" ||
            peer.nickname === "Conectando..."))
      ) {
        return;
      }
      setPeers((prev) => {
        const uid = peer.userId || peer.id || peer.peerId || undefined;
        const peerStatus =
          peer.status || (peer.online === false ? "offline" : "online");
        const peerOnline =
          peerStatus !== "invisible" &&
          peerStatus !== "offline" &&
          peer.online !== false;
        const index = prev.findIndex(
          (p) =>
            (peer.userId &&
              (p.userId === peer.userId || p.id === peer.userId)) ||
            p.id === uid ||
            (p.peerId && p.peerId === uid) ||
            (p.userId && p.userId === uid),
        );
        if (index >= 0) {
          const next = [...prev];
          next[index] = {
            ...next[index],
            ...peer,
            activity: peer.activity?.name ? peer.activity : (next[index].activity || peer.activity || null),
            id: uid,
            status: peerStatus,
            online: peerOnline,
          };
          return next;
        }
        return [
          ...prev,
          { ...peer, id: uid, status: peerStatus, online: peerOnline },
        ];
      });
    });

    const unsubMemberFirstJoined = api.onMemberFirstJoined?.((rawMember: unknown) => {
      const member = rawMember as MemberItem | null | undefined;
      const uid = member?.id || member?.userId;
      if (
        uid &&
        profile?.id &&
        uid !== profile.id &&
        member?.roomCode === server?.roomCode
      ) {
        const nick = member.nickname || "Un usuario";
        notificationManager.showToast(
          t("server.newMemberJoined", "Nuevo Miembro"),
          t("server.memberJoinedText", {
            name: nick,
            defaultValue: `${nick} se ha unido al servidor.`,
          }),
          "info",
          7500,
          null,
          member.avatar || null,
          nick,
        );
      }
    });

    const unsubLeave = api.onPeerLeft((rawPeerData: unknown) => {
      const peerData = rawPeerData as string | MemberItem | null | undefined;
      if (
        typeof peerData === "object" &&
        peerData?.roomCode &&
        server?.roomCode &&
        String(peerData.roomCode).trim().toUpperCase() !==
          String(server.roomCode).trim().toUpperCase()
      ) {
        return;
      }
      const leftPeerId =
        typeof peerData === "string"
          ? peerData
          : peerData?.peerId || peerData?.id;
      if (!leftPeerId) return;
      setPeers((prev) =>
        prev.filter(
          (p) =>
            p.id !== leftPeerId &&
            p.peerId !== leftPeerId &&
            p.userId !== leftPeerId &&
            p.userId !== null &&
            p.nickname !== "Conectando…" &&
            p.nickname !== "Conectando...",
        ),
      );
    });

    const unsubActivity = window.electronAPI?.on?.(
      "peer:activity",
      (raw: unknown) => {
        const { peerId, userId, activity } = (raw || {}) as { peerId?: string; userId?: string; activity?: ActiveGameState | null };
        setPeers((prev) =>
          prev.map((p) => {
            const isMatch =
              (userId && (p.id === userId || p.userId === userId)) ||
              (peerId && (p.id === peerId || p.peerId === peerId));
            if (isMatch) {
              return { ...p, activity };
            }
            return p;
          }),
        );
      },
    );

    const unsubKeyChanged = api.onPeerKeyChanged?.((rawInfo: unknown) => {
      const info = rawInfo as MemberItem | null | undefined;
      if (!info?.userId) return;
      setPeers((prev) =>
        prev.map((p) =>
          p.userId === info.userId ||
          p.id === info.userId ||
          p.peerId === info.peerId
            ? { ...p, verificationStatus: "key_changed" }
            : p,
        ),
      );
      notificationManager.showToast(
        t("security.keyChangedToastTitle", "Clave de seguridad cambiada"),
        t("security.keyChangedToastDesc", {
          name: info.nickname || "Usuario",
          defaultValue: `La clave criptográfica de ${info.nickname || "Usuario"} cambió. Vuelve a verificar su Safety Number.`,
        }),
        "warning",
        9000,
      );
    });

    return () => {
      isMounted = false;
      clearInterval(syncInterval);
      window.removeEventListener("focus", handleWindowFocus);
      unsubRoomJoined?.();
      unsubRoomCreated?.();
      unsubPeerUpdated?.();
      unsubJoin?.();
      unsubMemberFirstJoined?.();
      unsubLeave?.();
      unsubActivity?.();
      unsubKeyChanged?.();
    };
  }, [server.roomCode]);

  const selectTextChannel = async (channelId: string) => {
    if (channelId !== textChannelId) {
      soundEngine.playNav("select");
    }
    if (!channelId?.startsWith("dm_")) {
      setActiveDmUser(null);
    } else {
      const raw = channelId.slice(3);
      const myId = profile?.id;
      let otherUserId = null;
      if (myId && raw.includes(myId)) {
        if (raw.startsWith(myId + "_"))
          otherUserId = raw.slice(myId.length + 1);
        else if (raw.endsWith("_" + myId))
          otherUserId = raw.slice(0, raw.length - myId.length - 1);
      }
      if (!otherUserId) {
        otherUserId =
          raw.split("_").find((id) => id !== myId) || raw.split("_")[0];
      }
      const found =
        (Array.isArray(sanitizedMembersList)
          ? sanitizedMembersList.find(
              (m) =>
                m.id === otherUserId ||
                m.userId === otherUserId ||
                m.peerId === otherUserId,
            )
          : null) ||
        (Array.isArray(peers)
          ? peers.find(
              (p) =>
                p.id === otherUserId ||
                p.userId === otherUserId ||
                p.peerId === otherUserId,
            )
          : null) ||
        server?.savedMembers?.[otherUserId] ||
        null;
      if (found) {
        setActiveDmUser(found as MemberItem);
      }
    }
    setTextChannelId(channelId);
    markChannelAsRead?.(server.roomCode, channelId);
    if (localStream) {
      setIsStreamFloating(true);
    }
    if (activeAddonStage) {
      setIsStageFloating(true);
    }
    if (server.id) {
      await window.electronAPI?.setServerChannel?.(server.id, channelId);
    }
  };

  useEffect(() => {
    const handleSelectChannel = (e: Event) => {
      const detail = (e as CustomEvent<string | { channelId?: string; roomCode?: string } | undefined>).detail;
      const targetChannelId = typeof detail === "object" && detail !== null ? detail.channelId : detail;
      const targetRoom = typeof detail === "object" && detail !== null ? detail.roomCode : undefined;
      if (
        targetRoom &&
        server?.roomCode &&
        String(targetRoom).toUpperCase() !==
          String(server.roomCode).toUpperCase()
      ) {
        return;
      }
      if (targetChannelId && typeof targetChannelId === "string") {
        selectTextChannel(targetChannelId);
      }
    };

    window.addEventListener("onicord:select-channel", handleSelectChannel);
    return () =>
      window.removeEventListener("onicord:select-channel", handleSelectChannel);
  }, [selectTextChannel, server?.roomCode]);

  const prevVoiceChannelRef = useRef(selectedVoiceChannelId);
  useEffect(() => {
    if (prevVoiceChannelRef.current !== selectedVoiceChannelId) {
      const wasInVoice = Boolean(prevVoiceChannelRef.current);
      prevVoiceChannelRef.current = selectedVoiceChannelId;
      if (localStream || remoteStream) {
        handleStopScreenShare();
        setRemoteStream(null);
        setActiveStreamUserId(null);
        activeStreamUserIdRef.current = null;
      }
      if (
        pendingMultiChannelRef.current &&
        pendingMultiChannelRef.current === selectedVoiceChannelId
      ) {
        pendingMultiChannelRef.current = null;
      } else {
        setIsMultiStreamMode(false);
        setActiveMultiAudioPeerId(null);
        setRemoteStreamsMap({});
      }
      // If user leaves voice chat, automatically dismiss active addon stage
      if (
        wasInVoice &&
        !selectedVoiceChannelId &&
        activeAddonStageRef.current
      ) {
        handleCloseStage(false);
      }
    }
  }, [selectedVoiceChannelId, handleCloseStage]);

  const selectVoiceChannel = async (channelId: string | null) => {
    if (channelId && channelId === selectedVoiceChannelId) {
      return;
    }
    if (channelId) {
      const canConnect = checkPermission(server, profile?.id || "", "connect_voice");
      if (!canConnect) {
        console.warn("[RoomView] Permiso connect_voice denegado.");
        return;
      }
    }
    if (localStream || remoteStream || isMultiStreamMode) {
      await handleStopScreenShare();
      setRemoteStream(null);
      setActiveStreamUserId(null);
      activeStreamUserIdRef.current = null;
      if (
        !pendingMultiChannelRef.current ||
        pendingMultiChannelRef.current !== channelId
      ) {
        setIsMultiStreamMode(false);
        setActiveMultiAudioPeerId(null);
      }
    }
    if (channelId) {
      globalVoice.joinVoiceChannel?.(server, channelId);
    } else {
      if (activeAddonStageRef.current) {
        handleCloseStage(false);
      }
      globalVoice.leaveVoiceChannel?.();
    }
  };

  const handleOpenMultiStream = useCallback(
    async (targetChannelId?: string | null) => {
      const targetId = targetChannelId || selectedVoiceChannelId;
      if (!targetId) return;
      if (selectedVoiceChannelId !== targetId) {
        const canConnect = checkPermission(
          server,
          profile?.id || "",
          "connect_voice",
        );
        if (!canConnect) return;
        pendingMultiChannelRef.current = targetId;
        await selectVoiceChannel(targetId);
      }
      setActiveStreamUserId(null);
      activeStreamUserIdRef.current = null;
      setRemoteStream(null);
      setIsStreamFloating(false);
      setIsMultiStreamMode(true);
    },
    [selectedVoiceChannelId, server, profile?.id],
  );

  // Force voice disconnect if connect_voice permission is revoked in real time
  useEffect(() => {
    if (selectedVoiceChannelId && profile?.id && server) {
      const canConnect = checkPermission(server, profile.id, "connect_voice");
      if (!canConnect) {
        selectVoiceChannel(null);
      }
    }
  }, [server?.roles, server?.userRoles, selectedVoiceChannelId, profile?.id]);

  // Stop screen share if share_video permission is revoked in real time
  useEffect(() => {
    if (localStream && profile?.id && server) {
      const canShare = checkPermission(server, profile.id, "share_video");
      if (!canShare) {
        handleStopScreenShare();
      }
    }
  }, [server?.roles, server?.userRoles, localStream, profile?.id]);

  const handleStopScreenShare = async () => {
    voice.setIsStreaming?.(false);
    voice.setLocalVideoStream?.(null);
    await window.electronAPI?.setStreaming?.(false);

    if (streamCompositorRef.current) {
      try {
        streamCompositorRef.current.destroy();
      } catch (err) {
        console.error("Error destroying stream compositor:", err);
      }
      streamCompositorRef.current = null;
    }

    if (rawScreenStreamRef.current) {
      try {
        rawScreenStreamRef.current.getTracks().forEach((track) => {
          track.enabled = false;
          track.stop();
        });
      } catch {}
      rawScreenStreamRef.current = null;
    }

    const activeLocal = localStreamRef.current || localStream;
    if (activeLocal) {
      try {
        activeLocal.getTracks().forEach((track) => {
          track.enabled = false;
          track.stop();
        });
      } catch (err) {
        console.error("Error stopping local stream tracks:", err);
      }
      setLocalStream(null);
    }

    setIsLocalWebcamActive(false);
    setLocalStreamMode("screen");

    if (!isMultiStreamMode) {
      setIsStreamFloating(false);
      setIsStreamFullscreen(false);
      window.electronAPI?.setFullscreen?.(false);
    }
  };

  const handleStartLocalStream = useCallback(
    async (stream: MediaStream | null, streamOptions: Record<string, unknown> = {}, compositor: WebcamStreamCompositor | null = null) => {
      if (!stream) return;
      if (
        streamCompositorRef.current &&
        streamCompositorRef.current !== compositor
      ) {
        streamCompositorRef.current.destroy();
        streamCompositorRef.current = null;
      }
      if (
        rawScreenStreamRef.current &&
        rawScreenStreamRef.current !== stream &&
        rawScreenStreamRef.current !== compositor?.screenStream
      ) {
        try {
          rawScreenStreamRef.current.getTracks().forEach((tr) => {
            tr.enabled = false;
            tr.stop();
          });
        } catch {}
      }
      if (localStreamRef.current && localStreamRef.current !== stream) {
        try {
          localStreamRef.current.getTracks().forEach((tr) => {
            tr.enabled = false;
            tr.stop();
          });
        } catch {}
      }

      streamCompositorRef.current = compositor || null;
      rawScreenStreamRef.current = compositor
        ? compositor.screenStream || null
        : stream;

      const mode = streamOptions?.mode === "camera" ? "camera" : "screen";
      const camActive = Boolean(streamOptions?.includeWebcam);
      const pos = String(
        streamOptions?.webcamPosition ||
        localStorage.getItem("onicord_stream_webcam_position") ||
        "bottom-right"
      );
      const mirror =
        streamOptions?.webcamMirror !== undefined
          ? Boolean(streamOptions.webcamMirror)
          : localStorage.getItem("onicord_stream_webcam_mirror") !== "false";

      localStreamSettingsRef.current = {
        resolution: String(streamOptions?.resolution || "720"),
        gameMode: Boolean(streamOptions?.gameMode),
        webcamDeviceId: String(
          streamOptions?.webcamDeviceId ||
          profile?.audio?.videoDeviceId ||
          localStorage.getItem("onicord_preferred_webcam") ||
          ""
        ),
      };

      setLocalStreamMode(mode);
      setIsLocalWebcamActive(camActive);
      setWebcamPosition(pos as PipPosition);
      setWebcamMirror(mirror);

      await window.electronAPI?.setStreaming?.(true);
      setLocalStream(stream);
      const allowExpand =
        localStorage.getItem("onicord_dev_allow_local_stream_expand") ===
        "true";
      setIsStreamFloating(!allowExpand);
      voice.setIsStreaming?.(true);
      voice.setLocalVideoStream?.(stream, streamOptions);
    },
    [profile?.audio?.videoDeviceId, voice],
  );

  const handleToggleLocalWebcam = useCallback(async () => {
    if (isWebcamBusy || !localStreamRef.current) return;

    if (isLocalWebcamActive) {
      if (streamCompositorRef.current) {
        streamCompositorRef.current.setWebcamStream(null);
      }
      setIsLocalWebcamActive(false);
      return;
    }

    setIsWebcamBusy(true);
    try {
      const settings = localStreamSettingsRef.current;
      const camStream = await acquireWebcamStream({
        deviceId:
          settings.webcamDeviceId ||
          profile?.audio?.videoDeviceId ||
          localStorage.getItem("onicord_preferred_webcam") ||
          "",
        resolution: settings.resolution || "720",
        gameMode: Boolean(settings.gameMode),
        isPipOverlay: localStreamMode !== "camera",
      });

      if (!localStreamRef.current) {
        camStream.getTracks().forEach((tr) => tr.stop());
        return;
      }

      if (streamCompositorRef.current) {
        streamCompositorRef.current.setWebcamStream(camStream);
      } else {
        const baseScreen = rawScreenStreamRef.current || localStreamRef.current;
        const compositor = new WebcamStreamCompositor(baseScreen, camStream, {
          mode: "screen",
          position: webcamPosition,
          mirror: webcamMirror,
          gameMode: Boolean(settings.gameMode),
        });
        streamCompositorRef.current = compositor;
        rawScreenStreamRef.current = baseScreen;
        setLocalStream(compositor.outputStream);
        voice.setLocalVideoStream?.(compositor.outputStream, {
          gameMode: Boolean(settings.gameMode),
        });
      }

      setIsLocalWebcamActive(true);
    } catch (err) {
      console.error("[RoomView] Error activando webcam en vivo:", err);
      notificationManager.showToast(
        t("screenShare.webcamOverlay", "Webcam"),
        (err instanceof Error ? err.message : "") ||
          t(
            "screenShare.cameraPermissionError",
            "No se pudo acceder a la cámara web.",
          ),
        "danger",
      );
    } finally {
      setIsWebcamBusy(false);
    }
  }, [
    isWebcamBusy,
    isLocalWebcamActive,
    localStreamMode,
    profile?.audio?.videoDeviceId,
    webcamPosition,
    webcamMirror,
    voice,
    t,
  ]);

  const handleChangeWebcamPosition = useCallback((nextPos: string) => {
    const pos = nextPos as PipPosition;
    setWebcamPosition(pos);
    localStorage.setItem("onicord_stream_webcam_position", pos);
    streamCompositorRef.current?.setPosition(pos);
  }, []);

  const handleToggleWebcamMirror = useCallback(() => {
    setWebcamMirror((prev) => {
      const next = !prev;
      localStorage.setItem("onicord_stream_webcam_mirror", String(next));
      streamCompositorRef.current?.setMirror(next);
      return next;
    });
  }, []);

  const handleDisconnectVoice = async () => {
    if (activeAddonStageRef.current) {
      handleCloseStage(false);
    }
    setIsMultiStreamMode(false);
    setActiveMultiAudioPeerId(null);
    setRemoteStreamsMap({});
    await handleStopScreenShare();
    globalVoice.leaveVoiceChannel?.();
  };

  const handleSwitchServer = async (targetId: string) => {
    onSwitchServer?.(targetId);
  };

  const handleMessageUser = (target: string | MemberItem | null | undefined) => {
    soundEngine.playNav("select");
    const targetId =
      typeof target === "object" && target !== null
        ? target.id || target.userId || target.peerId
        : target;

    if (!targetId || !profile?.id) return;

    const sorted = [String(profile.id), String(targetId)].sort();
    const dmChannelId = `dm_${sorted[0]}_${sorted[1]}`;

    const targetUser =
      typeof target === "object" && target !== null && target.nickname
        ? target
        : sanitizedMembersList?.find(
            (m) =>
              m.id === targetId ||
              m.userId === targetId ||
              m.peerId === targetId,
          ) ||
          (Array.isArray(peers)
            ? peers.find(
                (p) =>
                  p.id === targetId ||
                  p.userId === targetId ||
                  p.peerId === targetId,
              )
            : null) ||
          server?.savedMembers?.[String(targetId)] ||
          null;

    if (targetUser) {
      setActiveDmUser(targetUser as MemberItem);
    }

    setTextChannelId(dmChannelId);
  };

  const handleMessageUserRef = useRef(handleMessageUser);
  handleMessageUserRef.current = handleMessageUser;

  useEffect(() => {
    const onOpenDm = (e: Event) => {
      const detail = (e as CustomEvent<{ user?: MemberItem; userId?: string; target?: string | MemberItem } | undefined>).detail;
      const target = detail?.user || detail?.userId || detail?.target;
      if (target) handleMessageUserRef.current?.(target);
    };
    window.addEventListener("onicord:open-dm", onOpenDm);
    return () => window.removeEventListener("onicord:open-dm", onOpenDm);
  }, []);

  const handleChannelContextMenu = (e: ReactMouseEvent<HTMLElement>, channel: ChannelItem) => {
    e.preventDefault();
    setContextMenu({
      type: "channel",
      x: e.clientX,
      y: e.clientY,
      title: channel.name,
      channel,
    });
  };

  const handleMemberContextMenu = (e: ReactMouseEvent<HTMLElement>, targetUser: MemberItem) => {
    e.preventDefault();
    e.stopPropagation();

    const targetIds = new Set(
      [targetUser?.id, targetUser?.userId, targetUser?.peerId].filter(Boolean),
    );
    const matchesTarget = (entry: MemberItem | null | undefined) =>
      Boolean(
        entry &&
        ((entry.id && targetIds.has(entry.id)) ||
          (entry.userId && targetIds.has(entry.userId)) ||
          (entry.peerId && targetIds.has(entry.peerId))),
      );

    const memberMatch = (Array.isArray(sanitizedMembersList)
      ? sanitizedMembersList.find((e) => matchesTarget(e as MemberItem))
      : null) as MemberItem | null;
    const voiceMatch = (Array.isArray(voiceMembersDisplay)
      ? voiceMembersDisplay.find((e) => matchesTarget(e as MemberItem))
      : null) as MemberItem | null;
    const peerMatch = (Array.isArray(peers) ? peers.find(matchesTarget) : null) as MemberItem | null;

    const enrichedUser = {
      ...(peerMatch || {}),
      ...(memberMatch || {}),
      ...(voiceMatch || {}),
      ...(targetUser || {}),
      id:
        memberMatch?.id ||
        voiceMatch?.id ||
        targetUser?.id ||
        targetUser?.userId ||
        peerMatch?.userId ||
        peerMatch?.id ||
        targetUser?.peerId,
      userId:
        memberMatch?.userId ||
        peerMatch?.userId ||
        targetUser?.userId ||
        voiceMatch?.userId ||
        memberMatch?.id ||
        targetUser?.id,
      peerId:
        voiceMatch?.peerId ||
        targetUser?.peerId ||
        peerMatch?.peerId ||
        memberMatch?.peerId ||
        null,
      nickname:
        memberMatch?.nickname ||
        voiceMatch?.nickname ||
        targetUser?.nickname ||
        peerMatch?.nickname ||
        t("common.user", "Usuario"),
      verificationStatus:
        targetUser?.verificationStatus ||
        memberMatch?.verificationStatus ||
        peerMatch?.verificationStatus,
      isSelf: Boolean(
        targetUser?.isSelf ||
        memberMatch?.isSelf ||
        voiceMatch?.isSelf ||
        (profile?.id &&
          (targetUser?.id === profile.id ||
            targetUser?.userId === profile.id ||
            memberMatch?.id === profile.id)),
      ),
    };

    setContextMenu({
      type: "member",
      x: e.clientX,
      y: e.clientY,
      title: enrichedUser.nickname || t("common.user", "Usuario"),
      targetUser: enrichedUser as MemberItem,
    });
  };

  return (
    <div className="flex-1 min-w-0 h-full flex relative flex-row gap-onicord-gap pl-[var(--gap)] box-border">
      <ChannelsSidebar
        server={server}
        profile={profile}
        effectiveProfile={localEffective}
        servers={servers}
        leftWidth={leftWidth}
        textChannelId={textChannelId}
        selectTextChannel={selectTextChannel}
        selectedVoiceChannelId={selectedVoiceChannelId}
        selectVoiceChannel={selectVoiceChannel}
        collapsedCategories={collapsedCategories}
        toggleCategory={toggleCategory}
        voiceMembersDisplay={voiceMembersDisplay}
        voiceStartTimesRef={voiceStartTimesRef}
        serverFlame={serverFlame}
        getChannelUnreadCount={getChannelUnreadCount}
        handleChannelContextMenu={handleChannelContextMenu}
        handleMemberContextMenu={handleMemberContextMenu}
        setShowSettings={setShowSettings}
        activeStreamUserIdRef={activeStreamUserIdRef}
        setActiveStreamUserId={setActiveStreamUserId}
        setRemoteStream={setRemoteStream}
        setIsStreamFloating={setIsStreamFloating}
        setIsMultiStreamMode={setIsMultiStreamMode}
        onOpenMultiStream={handleOpenMultiStream}
        voice={voice}
        musicState={musicState}
        activeGame={activeGame}
        globalVoice={globalVoice}
        resolvedVoiceChannelName={resolvedVoiceChannelName}
        handleDisconnectVoice={handleDisconnectVoice}
        onOpenAppSettings={onOpenAppSettings}
        localStream={localStream}
        setLocalStream={setLocalStream}
        onStartLocalStream={handleStartLocalStream}
        onProfileChange={onProfileChange}
        handleStopScreenShare={handleStopScreenShare}
      />

      {/* Resizer Handle Izquierda */}
      <div onPointerDown={startResizeLeft} className="onicord-resizer-handle" />

      {/* Columna Central: Header + Main Stage + Thread Panel */}
      <div
        className="flex-1 min-w-0 h-full flex flex-col relative"
        style={{ gap: "calc(var(--gap) + 3px)" }}
      >
        <RoomHeader
          resolvedDmUser={resolvedDmUser}
          activeTextChannel={activeTextChannel}
          inputValue={inputValue}
          setInputValue={setInputValue}
          setSearchQuery={setSearchQuery}
          isSearchFocused={isSearchFocused}
          setIsSearchFocused={setIsSearchFocused}
          searchInputRef={searchInputRef}
          onOpenPeerSecurity={setSecurityModalPeer}
          showAiCopilotButton={Boolean(aiConfig?.enabled)}
          isAiCopilotOpen={isCopilotActiveInRoom}
          onToggleAiCopilot={handleToggleAiCopilot}
        />

        {/* Forum Channel Hashtag Filters Bar */}
        {activeTextChannel?.type === "forum" && (
          <div className="w-full px-1">
            <ForumTagsBar
              messages={channelMessages}
              activeTag={selectedTagFilter}
              onSelectTag={(tag) =>
                setSelectedTagFilter((prev) => (prev === tag ? null : tag))
              }
            />
          </div>
        )}

        {/* Central Container: ChatPanel + StreamStage + ThreadSidePanel */}
        <div
          ref={centralContainerRef}
          className="flex-1 min-h-0 flex gap-1 overflow-x-clip overflow-y-hidden"
        >
          <div className="flex-1 min-w-0 h-full flex flex-col relative overflow-hidden bg-onicord-base rounded-onicord-outer-p4 border border-onicord-island">
            <div
              className={`flex-1 h-full min-h-0 flex flex-col ${
                ((localStream ||
                  remoteStream ||
                  (isMultiStreamMode && multiStreamEntries.length > 0)) &&
                  !isStreamFloating) ||
                (activeAddonStage && !isStageFloating) ||
                (hasActiveWatchParty && !isWatchPartyFloating)
                  ? "hidden"
                  : "flex"
              }`}
            >
              <PluginBannerNotice serverPlugins={server?.plugins} />
              {activeTextChannel?.type === "whiteboard" && !resolvedDmUser ? (
                <Suspense
                  fallback={
                    <div className="flex-1 flex items-center justify-center text-onicord-muted text-sm">
                      {t("common.loading", "Cargando...")}
                    </div>
                  }
                >
                  <WhiteboardStage
                    server={server}
                    channel={activeTextChannel}
                    profile={profile}
                    canEdit={canSpeakInChannel(
                      server,
                      activeTextChannel,
                      profile?.id || "",
                    )}
                    onFlameInteraction={() =>
                      triggerServerFlameInteraction(
                        profile,
                        server,
                        onProfileChange,
                      )
                    }
                  />
                </Suspense>
              ) : (
                <ChatPanel
                  roomCode={server.roomCode || ""}
                  channelId={textChannelId}
                  channelName={
                    resolvedDmUser
                      ? (resolvedDmUser.nickname || undefined)
                      : activeTextChannel?.name === "general" ||
                          activeTextChannel?.name === "General"
                        ? t(
                            "serverSettings.channels.defaultTextChannelName",
                            "General",
                          )
                        : activeTextChannel?.name || "General"
                  }
                  profile={profile}
                  peers={sanitizedMembersList}
                  server={server}
                  onProfileChange={onProfileChange}
                  searchQuery={searchQuery}
                  tagFilter={selectedTagFilter}
                  onSelectTag={(tag) =>
                    setSelectedTagFilter((prev) => (prev === tag ? null : tag))
                  }
                  onOpenThread={handleOpenThread}
                  onMessagesUpdate={handleMessagesUpdate}
                  onPinnedChange={handlePinnedChange}
                  onSelectChannel={selectTextChannel}
                  onToggleReactionReady={(fn) => {
                    toggleReactionRef.current = fn;
                  }}
                  isForum={activeTextChannel?.type === "forum"}
                />
              )}
            </div>

            <Suspense fallback={null}>
              <RoomStreamStage
              localStream={localStream}
              remoteStream={remoteStream}
              activeStreamUserId={activeStreamUserId}
              isStreamFloating={isStreamFloating}
              isStreamFullscreen={isStreamFullscreen}
              setIsStreamFloating={setIsStreamFloating}
              setIsStreamFullscreen={setIsStreamFullscreen}
              voiceMembersDisplay={voiceMembersDisplay}
              onStopScreenShare={handleStopScreenShare}
              localStreamMode={localStreamMode}
              isLocalWebcamActive={isLocalWebcamActive}
              isWebcamBusy={isWebcamBusy}
              webcamPosition={webcamPosition}
              webcamMirror={webcamMirror}
              onToggleLocalWebcam={handleToggleLocalWebcam}
              onChangeWebcamPosition={handleChangeWebcamPosition}
              onToggleWebcamMirror={handleToggleWebcamMirror}
              onResetRemoteStream={() => {
                setRemoteStream(null);
                setActiveStreamUserId(null);
                activeStreamUserIdRef.current = null;
              }}
              isMultiStreamMode={isMultiStreamMode}
              multiStreamEntries={multiStreamEntries}
              activeMultiAudioPeerId={activeMultiAudioPeerId}
              onSelectMultiAudioPeer={setActiveMultiAudioPeerId}
              onCloseMultiStream={() => {
                setIsMultiStreamMode(false);
                setActiveMultiAudioPeerId(null);
              }}
            />
            </Suspense>

            <Suspense fallback={null}>
              <AddonStageHost
              activeStage={activeAddonStage}
              onCloseStage={() => handleCloseStage(false)}
              isStageFloating={isStageFloating}
              isStageFullscreen={isStageFullscreen}
              setIsStageFloating={setIsStageFloating}
              setIsStageFullscreen={setIsStageFullscreen}
              onShareToChat={(customUrl: unknown, gameContext: unknown) => {
                const effectiveStage = (gameContext || activeAddonStage) as AddonStageDef | null;
                if (!effectiveStage || !window.electronAPI?.sendChatMessage || !server.roomCode)
                  return;
                const joinUrl =
                  typeof customUrl === "string" && customUrl.startsWith("http")
                    ? customUrl
                    : effectiveStage.url || "";

                const queryParam =
                  effectiveStage.shareCapture?.queryParam || "sala";
                let roomCode =
                  effectiveStage.roomCode ||
                  server?.roomCode?.slice(0, 6) ||
                  "P2P";
                try {
                  const parsed = new URL(joinUrl);
                  const cleanParam = queryParam
                    .replace("=", "")
                    .replace("?", "");
                  const roomValue =
                    (cleanParam ? parsed.searchParams.get(cleanParam) : null) ||
                    parsed.searchParams.get("sala") ||
                    parsed.searchParams.get("c") ||
                    parsed.searchParams.get("room") ||
                    parsed.searchParams.get("code");

                  if (roomValue) {
                    roomCode = roomValue;
                  } else if (parsed.search && parsed.search.length > 1) {
                    const rawSearch = parsed.search.slice(1);
                    if (!rawSearch.includes("=")) {
                      roomCode = rawSearch;
                    }
                  } else if (parsed.pathname && parsed.pathname.length > 1) {
                    const pathParts = parsed.pathname
                      .split("/")
                      .filter(Boolean);
                    const lastPart = pathParts[pathParts.length - 1];
                    if (lastPart && /^[a-zA-Z0-9]{6,12}$/.test(lastPart)) {
                      roomCode = lastPart;
                    }
                  }
                } catch (_) {}

                const isCinema =
                  effectiveStage.pluginId === "onicord-cinema" ||
                  effectiveStage.type === "movie";
                const authorName =
                  profile?.nickname || profile?.username || "Anfitrión";

                const activityData = isCinema
                  ? {
                      title: effectiveStage.title || "Cinema",
                      subtitle: `${authorName} te invita a ver una película`,
                      details: effectiveStage.details || "Película / Serie",
                      coverUrl:
                        effectiveStage.cover ||
                        effectiveStage.activity?.cover ||
                        null,
                      icon: "movie",
                      providerName: "Cinema",
                      roomCode: null,
                      voiceChannelId: selectedVoiceChannelId || null,
                      voiceChannelName: resolvedVoiceChannelName || null,
                      actionType: "stage",
                      actionPayload: {
                        pluginId: effectiveStage.pluginId || "onicord-cinema",
                        title:
                          typeof effectiveStage.title === "string"
                            ? effectiveStage.title.trim().slice(0, 100)
                            : "Cinema",
                        icon: "movie",
                        url: effectiveStage.streamUrl || effectiveStage.url,
                        streamUrl:
                          effectiveStage.streamUrl || effectiveStage.url,
                        infoHash: effectiveStage.infoHash || null,
                        fileIdx: effectiveStage.fileIdx ?? 0,
                        trackers: effectiveStage.trackers || [],
                        cover:
                          effectiveStage.cover ||
                          effectiveStage.activity?.cover ||
                          null,
                        logo: effectiveStage.logo || null,
                        banner: effectiveStage.banner || null,
                        subtitles: effectiveStage.subtitles || [],
                        duration: effectiveStage.duration || 0,
                        mediaType: "video",
                        type: "movie",
                        isChannel: true,
                        syncMode: "group",
                        isSyncHost: false,
                        activity: {
                          name: effectiveStage.title || "Película",
                          details: effectiveStage.details || "Cinema",
                          state: "Viendo con el canal",
                          cover:
                            effectiveStage.cover ||
                            effectiveStage.activity?.cover ||
                            null,
                          type: "movie",
                          isCatalog: false,
                          startTime: Date.now(),
                        },
                      },
                    }
                  : {
                      title: effectiveStage.title || "Partida Multijugador",
                      subtitle: `${authorName} te invita a jugar`,
                      details: "Juego Multijugador",
                      coverUrl: effectiveStage.cover || null,
                      icon: effectiveStage.icon || "sports_esports",
                      providerName: effectiveStage.pluginName || "Arcade",
                      roomCode: roomCode || null,
                      voiceChannelId: selectedVoiceChannelId || null,
                      voiceChannelName: resolvedVoiceChannelName || null,
                      actionType: "stage",
                      actionPayload: {
                        pluginId: effectiveStage.pluginId,
                        title:
                          typeof effectiveStage.title === "string"
                            ? effectiveStage.title.trim().slice(0, 100)
                            : "Juego Online",
                        icon:
                          typeof effectiveStage.icon === "string"
                            ? effectiveStage.icon.trim().slice(0, 50)
                            : "sports_esports",
                        url: joinUrl,
                        roomCode:
                          typeof roomCode === "string"
                            ? roomCode.trim().slice(0, 50)
                            : null,
                        shareCapture: effectiveStage.shareCapture,
                        activity: effectiveStage.activity,
                      },
                    };

                const embedPayload = {
                  pluginId:
                    effectiveStage.pluginId ||
                    (isCinema ? "onicord-cinema" : "onicord-arcade"),
                  type: "activity_invite",
                  data: activityData,
                };
                window.electronAPI.sendChatMessage(
                  server.roomCode,
                  textChannelId,
                  `[PLUGIN_EMBED]:${JSON.stringify(embedPayload)}`,
                );

                notificationManager.showToast(
                  "Invitación enviada",
                  `Se ha compartido la invitación de ${effectiveStage.title || (isCinema ? "Cinema" : "la actividad")} en el chat.`,
                  "success",
                );
              }}
            />
            </Suspense>

            <Suspense fallback={null}>
              <WatchPartyStage />
            </Suspense>

            <Suspense fallback={null}>
              <RemotePlayStage />
            </Suspense>
          </div>

          {/* Unified Right Side Panel Island (Thread / Pinned / Onicord Agent) */}
          {canRenderSidePanel && (
            <div
              onPointerDown={startResizeThread}
              className={cn(
                "onicord-resizer-handle cursor-col-resize shrink-0 z-10 transition-opacity duration-fast",
                isSidePanelClosing && "opacity-0 pointer-events-none",
              )}
            />
          )}

          {canRenderSidePanel && (
            <div
              style={{
                width: `${threadWidth}px`,
                minWidth: `${threadWidth}px`,
                maxWidth: `${threadWidth}px`,
              }}
              className={cn(
                "h-full shrink-0 flex flex-col relative overflow-hidden bg-onicord-base rounded-onicord-outer-p4 border border-onicord-island",
                isSidePanelClosing
                  ? "onicord-animate-thread-out"
                  : "onicord-animate-thread-in",
              )}
            >
              <Suspense fallback={null}>
                {displayedSidePanel === "thread" && displayedThreadMsg && (
                  <ThreadSidePanel
                    parentMessage={displayedThreadMsg as PanelThreadMessage}
                    messages={threadMessages as PanelThreadMessage[]}
                    currentUserId={profile?.id}
                    profile={profile}
                    peers={sanitizedMembersList}
                    server={server}
                    searchQuery={searchQuery}
                    isForum={activeTextChannel?.type === "forum"}
                    onClose={() => {
                      soundEngine.playNav("close");
                      setActiveThreadMessage(null);
                    }}
                    onSendThreadReply={handleSendThreadReply}
                    onToggleReaction={(msgId, emoji) =>
                      handleToggleReactionFromAnywhere(
                        msgId,
                        emoji,
                        displayedThreadMsg?.channelId || textChannelId,
                      )
                    }
                  />
                )}
                {displayedSidePanel === "pinned" && (
                  <PinnedMessagesSidePanel
                    pinnedMessages={pinnedData.pinnedMessages}
                    onUnpinMessage={(id) => pinnedData.unpin?.(id)}
                    onClose={() => {
                      soundEngine.playNav("close");
                      setShowPinnedPanel(false);
                    }}
                    profile={profile}
                    peers={sanitizedMembersList}
                    server={server}
                  />
                )}
                {displayedSidePanel === "copilot" && (
                  <AiCopilotSidePanel
                    scopeKey={`${server.roomCode}:${textChannelId}`}
                    roomContext={createAiCopilotRoomContext({
                      server,
                      textChannelId,
                      activeTextChannel,
                      resolvedDmUser,
                      profile,
                      sanitizedMembersList,
                      voiceMembersDisplay,
                      voice,
                      selectedVoiceChannelId,
                      onSelectVoiceChannel: selectVoiceChannel,
                      onSelectTextChannel: selectTextChannel,
                      onSendThreadReply: handleSendThreadReply,
                      roomMessagesRef,
                      onSendChatMessage: (text) =>
                        window.electronAPI?.sendChatMessage?.(
                          server.roomCode || "",
                          textChannelId,
                          text,
                        ),
                      onToggleReaction: (msgId, emoji) =>
                        handleToggleReactionFromAnywhere(
                          msgId,
                          emoji,
                          textChannelId,
                        ),
                      onProfileChange,
                    })}
                    onOpenSettings={() => onOpenAppSettings?.("aiCopilot")}
                  />
                )}
              </Suspense>
            </div>
          )}
        </div>
      </div>

      {/* Resizer Handle Derecha */}
      <div
        onPointerDown={startResizeRight}
        className="onicord-resizer-handle"
      />

      {/* Barra Derecha: Rich Presence + Plugins + Miembros */}
      <RoomRightSidebar
        rightWidth={rightWidth}
        hasActiveGame={hasActiveGame}
        displayGame={displayGame}
        sanitizedMembersList={sanitizedMembersList}
        voiceMembersDisplay={voiceMembersDisplay}
        voice={voice}
        handleMemberContextMenu={handleMemberContextMenu}
        handleUserClick={handleUserClick}
        profile={profile}
        server={server}
        onOpenAppSettings={onOpenAppSettings}
        getChannelUnreadCount={getChannelUnreadCount}
        handleMessageUser={handleMessageUser}
      />

      {/* Modales, Menús Contextuales y Popouts */}
      <RoomOverlays
        voice={voice}
        userPopout={userPopout}
        handleCloseUserPopout={handleCloseUserPopout}
        server={server}
        onOpenAppSettings={onOpenAppSettings}
        showSettings={showSettings}
        setShowSettings={setShowSettings}
        peers={peers}
        setPeers={setPeers}
        profile={profile}
        servers={servers}
        onServerUpdated={onServerUpdated}
        onLeave={onLeave}
        onRefreshServers={onRefreshServers}
        onProfileChange={onProfileChange}
        sanitizedMembersList={sanitizedMembersList}
        contextMenu={contextMenu}
        setContextMenu={setContextMenu}
        handleUserClick={handleUserClick}
        handleMessageUser={handleMessageUser}
        markChannelAsRead={markChannelAsRead}
        moderationConfirm={moderationConfirm}
        setModerationConfirm={setModerationConfirm}
        securityModalPeer={securityModalPeer}
        setSecurityModalPeer={setSecurityModalPeer}
      />
    </div>
  );
}

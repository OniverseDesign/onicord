import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type MutableRefObject, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import SmartAnimatedImage from "../ui/SmartAnimatedImage";
import FlameBadge from "../ui/FlameBadge";
import VoiceUserItem from "../voice/VoiceUserItem";
import { UserAvatar } from "../ui/UserListItem";
import MusicIsland from "../ui/MusicIsland";
import UserPanel from "./UserPanel";
import Tooltip from "../ui/Tooltip";
import MaterialIcon from "../icons/MaterialIcon";
import { hasChannelAccess, checkPermission } from "../../lib/permissionsHelper";
import { getEffectiveProfile } from "../../lib/profileUtils";
import { useGamingSessionStore } from "../../stores/useGamingSessionStore";
import type { WebcamStreamCompositor } from "../../lib/voice/webcamCompositor";

interface ChannelNode {
  id: string;
  name?: string;
  type?: string;
  parentId?: string | null;
  isFollowEphemeral?: boolean;
  [key: string]: unknown;
}

interface VoiceMemberDisplay {
  id?: string;
  peerId?: string | null;
  channelId?: string | null;
  nickname?: string | null;
  avatar?: string | null;
  muted?: boolean;
  deafened?: boolean;
  isSelf?: boolean;
  isSpeaking?: boolean;
  isStreaming?: boolean;
  activity?: { name?: string | null; cover?: string | null; [key: string]: unknown } | null;
  connectionType?: string;
  [key: string]: unknown;
}

interface ServerLike {
  id?: string;
  roomCode?: string;
  name?: string;
  icon?: string | null;
  banner?: string | null;
  ownerId?: string;
  creatorID?: string;
  creatorId?: string;
  disableFlameSystem?: boolean;
  afkSettings?: { channelId?: string | null };
  channels?: ChannelNode[];
  [key: string]: unknown;
}

interface ProfileLike {
  id?: string;
  nickname?: string;
  customStatus?: string;
  showRichPresence?: boolean;
  [key: string]: unknown;
}

interface AvatarFlight {
  key: string;
  member: VoiceMemberDisplay;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  delay: number;
  active: boolean;
}

export function VoiceChannelTimer({ startTime }: { startTime?: number | null }) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!startTime) return;

    const interval = setInterval(() => {
      setTick((t) => t + 1);
    }, 1000);

    return () => clearInterval(interval);
  }, [startTime]);

  if (!startTime) return null;

  const elapsed = Math.max(0, Math.floor((Date.now() - startTime) / 1000));
  const h = Math.floor(elapsed / 3600);
  const m = Math.floor((elapsed % 3600) / 60);
  const s = elapsed % 60;

  const formatted =
    h > 0
      ? `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`
      : `${m}:${s.toString().padStart(2, "0")}`;

  return (
    <span className="text-xs font-mono font-semibold text-onicord-success ml-auto shrink-0 select-none tracking-tight">
      {formatted}
    </span>
  );
}

interface ChannelButtonProps {
  active?: boolean;
  onClick?: () => void;
  icon?: ReactNode;
  label?: ReactNode;
  unreadCount?: number;
  rightContent?: ReactNode;
  onContextMenu?: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  isMuted?: boolean;
  disabled?: boolean;
  title?: string | null;
  className?: string;
}

export function ChannelButton({
  active,
  onClick,
  icon,
  label,
  unreadCount = 0,
  rightContent = null,
  onContextMenu,
  isMuted = false,
  disabled = false,
  title = null,
  className = "",
}: ChannelButtonProps) {
  const hasUnread = unreadCount > 0 && !isMuted;

  const buttonEl = (
    <button
      type="button"
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      onContextMenu={onContextMenu}
      className={`group onicord-channel-wrapper ${active ? "onicord-channel-active" : ""} ${isMuted ? "opacity-50 hover:opacity-100" : ""} ${className}`}
    >
      <span
        className={`onicord-channel-indicator ${
          active
            ? "h-5 opacity-100"
            : hasUnread
              ? "h-2 opacity-100 bg-onicord-text group-hover:h-3.5"
              : "h-0 opacity-0 group-hover:h-3.5 group-hover:opacity-100"
        }`}
      />

      <div
        className={`onicord-channel ${
          hasUnread && !active ? "text-onicord-text font-bold" : ""
        }`}
      >
        {icon}
        <span className="truncate flex-1 text-left">{label}</span>

        {/* Muted notifications icon */}
        {isMuted && (
          <MaterialIcon
            name="notifications_off"
            size={14}
            className="text-onicord-muted mr-1.5 shrink-0"
          />
        )}

        {/* Optional right-aligned content (e.g. voice call timer) */}
        {rightContent}

        {/* Unread badge */}
        {hasUnread && !active && (
          <div className="bg-onicord-danger text-onicord-on-danger text-2xs font-bold px-1.5 h-4 rounded-full flex items-center justify-center animate-scale-up">
            {unreadCount > 99 ? "99+" : unreadCount}
          </div>
        )}
      </div>
    </button>
  );

  const tooltipText = title || (typeof label === "string" ? label : undefined);
  return tooltipText ? (
    <Tooltip content={tooltipText} side="right">
      {buttonEl}
    </Tooltip>
  ) : (
    buttonEl
  );
}

const MAX_COLLAPSED_AVATARS = 5;
const CATEGORY_FLIGHT_DURATION_MS = 280;
const CATEGORY_FLIGHT_STAGGER_MS = 24;
const CATEGORY_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

interface CollapsibleCategorySectionProps {
  cat: ChannelNode;
  displayName?: string;
  isCollapsed?: boolean;
  toggleCategory: (catId: string) => void;
  catChannels: ChannelNode[];
  collapsedVoiceUsers: VoiceMemberDisplay[];
  activeVoiceChannelNames: (string | undefined)[];
  renderChannelNode: (ch: ChannelNode, hiddenVoiceAvatarKeys?: Set<string> | null) => ReactNode;
  emptyLabel: string;
}

function CollapsibleCategorySection({
  cat,
  displayName,
  isCollapsed,
  toggleCategory,
  catChannels,
  collapsedVoiceUsers,
  activeVoiceChannelNames,
  renderChannelNode,
  emptyLabel,
}: CollapsibleCategorySectionProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevCollapsedRef = useRef<boolean>(Boolean(isCollapsed));
  const pendingSourceRef = useRef<{
    rects: Record<string, { x: number; y: number }>;
    direction: "collapse" | "expand";
  } | null>(null);
  const rafRef = useRef({ outer: 0, inner: 0 });
  const timeoutRef = useRef(0);
  const [flyingAvatars, setFlyingAvatars] = useState<AvatarFlight[]>([]);

  const visibleCollapsedUsers = collapsedVoiceUsers.slice(0, MAX_COLLAPSED_AVATARS);
  const extraCollapsedUsersCount = Math.max(
    0,
    collapsedVoiceUsers.length - MAX_COLLAPSED_AVATARS,
  );
  const visibleUsersRef = useRef(visibleCollapsedUsers);
  visibleUsersRef.current = visibleCollapsedUsers;

  const flyingKeys = useMemo(
    () => new Set(flyingAvatars.map((f) => f.key)),
    [flyingAvatars],
  );

  const getUserKey = (m: VoiceMemberDisplay) => String(m.id || m.peerId || "");

  const handleToggle = () => {
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

    if (!prefersReducedMotion && visibleCollapsedUsers.length > 0 && containerRef.current) {
      const containerRect = containerRef.current.getBoundingClientRect();
      const rects: Record<string, { x: number; y: number }> = {};
      const direction: "collapse" | "expand" = isCollapsed ? "expand" : "collapse";

      visibleCollapsedUsers.forEach((m) => {
        const key = getUserKey(m);
        if (!key) return;
        const escaped = CSS.escape(key);
        const selector =
          direction === "collapse"
            ? `[data-voice-user-key="${escaped}"] [data-voice-avatar-slot="true"]`
            : `[data-collapsed-avatar-key="${escaped}"]`;
        const el = containerRef.current?.querySelector(selector);
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        rects[key] = {
          x: rect.left - containerRect.left,
          y: rect.top - containerRect.top,
        };
      });

      pendingSourceRef.current = { rects, direction };
    } else {
      pendingSourceRef.current = null;
    }

    toggleCategory(cat.id);
  };

  useLayoutEffect(() => {
    const collapsedNow = Boolean(isCollapsed);
    if (prevCollapsedRef.current === collapsedNow) return undefined;
    prevCollapsedRef.current = collapsedNow;

    if (rafRef.current.outer) cancelAnimationFrame(rafRef.current.outer);
    if (rafRef.current.inner) cancelAnimationFrame(rafRef.current.inner);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);

    const pending = pendingSourceRef.current;
    pendingSourceRef.current = null;

    if (!pending || !containerRef.current) {
      setFlyingAvatars([]);
      return undefined;
    }

    const containerRect = containerRef.current.getBoundingClientRect();

    const flights: AvatarFlight[] = [];
    visibleUsersRef.current.forEach((m, idx) => {
      const key = getUserKey(m);
      const src = pending.rects[key];
      if (!key || !src) return;
      const escaped = CSS.escape(key);
      const selector =
        pending.direction === "collapse"
          ? `[data-collapsed-avatar-key="${escaped}"]`
          : `[data-voice-user-key="${escaped}"] [data-voice-avatar-slot="true"]`;
      const el = containerRef.current?.querySelector(selector);
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const toX = rect.left - containerRect.left;
      const toY = rect.top - containerRect.top;

      flights.push({
        key,
        member: m,
        fromX: src.x,
        fromY: src.y,
        toX,
        toY,
        delay: idx * CATEGORY_FLIGHT_STAGGER_MS,
        active: false,
      });
    });

    if (flights.length === 0) {
      setFlyingAvatars([]);
      return undefined;
    }

    setFlyingAvatars(flights);

    rafRef.current.outer = requestAnimationFrame(() => {
      rafRef.current.inner = requestAnimationFrame(() => {
        setFlyingAvatars((prev) => prev.map((f) => ({ ...f, active: true })));
      });
    });

    const totalMs =
      CATEGORY_FLIGHT_DURATION_MS +
      (flights.length - 1) * CATEGORY_FLIGHT_STAGGER_MS +
      40;
    timeoutRef.current = window.setTimeout(() => {
      setFlyingAvatars([]);
    }, totalMs);

    return () => {
      if (rafRef.current.outer) cancelAnimationFrame(rafRef.current.outer);
      if (rafRef.current.inner) cancelAnimationFrame(rafRef.current.inner);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [isCollapsed]);

  const hiddenKeysArg = flyingKeys.size > 0 ? flyingKeys : null;

  return (
    <div ref={containerRef} className="relative mt-2">
      <div
        onClick={handleToggle}
        className="flex items-center px-2 cursor-pointer group text-onicord-muted hover:text-onicord-text transition-colors select-none"
      >
        <p className="onicord-category !mt-0 !mb-0 flex-1 group-hover:text-onicord-text truncate">
          {displayName ?? cat.name}
        </p>
        <span
          className={`transition-transform duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] flex items-center justify-center text-onicord-muted group-hover:text-onicord-text ${
            isCollapsed ? "rotate-0" : "rotate-90"
          }`}
        >
          <MaterialIcon name="chevron_right" size={16} />
        </span>
      </div>

      <div className="grid items-start">
        {collapsedVoiceUsers.length > 0 && (
          <div
            className={`col-start-1 row-start-1 grid transition-[grid-template-rows,opacity] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isCollapsed
                ? "z-10 grid-rows-[1fr] opacity-100 pointer-events-auto"
                : "z-0 grid-rows-[0fr] opacity-0 pointer-events-none"
            }`}
          >
            <div className="overflow-hidden">
              <Tooltip content={activeVoiceChannelNames.join(", ")} side="right">
                <button
                  type="button"
                  onClick={handleToggle}
                  className="flex w-[calc(100%-16px)] mx-2 my-0.5 items-center gap-1.5 rounded-onicord-button px-2 py-1 text-left text-onicord-muted hover:text-onicord-text hover:bg-onicord-tint/[0.04] transition-colors cursor-pointer group select-none"
                >
                  <MaterialIcon
                    name="volume_up"
                    size="lg"
                    className={`shrink-0 transition-all duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      isCollapsed
                        ? "opacity-80 scale-100 group-hover:opacity-100"
                        : "opacity-0 scale-90"
                    }`}
                  />
                  <div className="flex items-center -space-x-2.5 py-0.5 min-w-0">
                    {visibleCollapsedUsers.map((m, idx) => {
                      const userKey = getUserKey(m);
                      const isFlying = flyingKeys.has(userKey);
                      return (
                        <div
                          key={`${m.id || "self"}-${m.peerId || "local"}-${idx}`}
                          className={`relative rounded-full p-[2px] bg-onicord-base shrink-0 ${
                            m.isSpeaking ? "z-10" : ""
                          } ${isFlying ? "opacity-0" : "opacity-100"}`}
                        >
                          <div data-collapsed-avatar-key={userKey} className="h-6 w-6">
                            <UserAvatar
                              src={m.avatar}
                              name={m.nickname}
                              size="sm"
                              className="!h-6 !w-6"
                              isSpeaking={m.isSpeaking}
                              isMuted={Boolean(m.muted || m.deafened)}
                            />
                          </div>
                        </div>
                      );
                    })}
                    {extraCollapsedUsersCount > 0 && (
                      <div
                        style={{
                          transitionDelay: isCollapsed ? "120ms" : "0ms",
                        }}
                        className={`relative rounded-full p-[2px] bg-onicord-base shrink-0 transition-all duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          isCollapsed
                            ? "opacity-100 scale-100 translate-x-0"
                            : "opacity-0 scale-75 -translate-x-2"
                        }`}
                      >
                        <div className="h-6 w-6 rounded-full bg-onicord-island flex items-center justify-center text-2xs font-semibold text-onicord-subtext">
                          +{extraCollapsedUsersCount}
                        </div>
                      </div>
                    )}
                  </div>
                </button>
              </Tooltip>
            </div>
          </div>
        )}

        <div
          style={{
            transition: isCollapsed
              ? "grid-template-rows 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease-out"
              : "grid-template-rows 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms ease-out",
          }}
          className={`col-start-1 row-start-1 grid ${
            isCollapsed
              ? "z-0 grid-rows-[0fr] opacity-0 pointer-events-none"
              : "z-10 grid-rows-[1fr] opacity-100 pointer-events-auto"
          }`}
        >
          <div className="overflow-hidden">
            <div className="mt-1 space-y-[2px]">
              {catChannels.length === 0 ? (
                <p className="text-2xs text-onicord-faded italic px-6 py-1">
                  {emptyLabel}
                </p>
              ) : (
                catChannels.map((ch) => renderChannelNode(ch, hiddenKeysArg))
              )}
            </div>
          </div>
        </div>
      </div>

      {flyingAvatars.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-20 overflow-visible">
          {flyingAvatars.map((f, idx) => (
            <div
              key={f.key}
              style={{
                transform: `translate3d(${f.active ? f.toX : f.fromX}px, ${f.active ? f.toY : f.fromY}px, 0)`,
                transitionProperty: "transform",
                transitionDuration: `${CATEGORY_FLIGHT_DURATION_MS}ms`,
                transitionTimingFunction: CATEGORY_EASING,
                transitionDelay: `${f.delay}ms`,
                zIndex: f.member.isSpeaking ? 20 : idx + 1,
              }}
              className="absolute left-0 top-0 -m-[2px] rounded-full p-[2px] bg-onicord-base will-change-transform"
            >
              <UserAvatar
                src={f.member.avatar}
                name={f.member.nickname}
                size="sm"
                className="!h-6 !w-6"
                isSpeaking={f.member.isSpeaking}
                isMuted={Boolean(f.member.muted || f.member.deafened)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface MusicStateLike {
  currentTrack?: { title?: string; [key: string]: unknown } | null;
  hasJoinedMusic?: boolean | "ignored";
  activeMusicByChannel?: Record<string, { currentTrack?: { title?: string } | null }>;
  joinMusic?: () => void;
  requestAutoJoinChannel?: (channelId: string) => void;
}

interface GlobalVoiceLike {
  currentVoiceChannelId?: string | null;
  currentVoiceServerId?: string | null;
  currentVoiceServer?: ServerLike | null;
  joinVoiceChannel?: (server: ServerLike, channelId: string) => void;
  exitFollowChannel?: () => void;
  [key: string]: unknown;
}

interface ChannelsSidebarProps {
  server: ServerLike;
  profile?: ProfileLike | null;
  effectiveProfile?: ProfileLike | null;
  servers?: ServerLike[];
  leftWidth: number;
  textChannelId?: string | null;
  selectTextChannel: (channelId: string) => void;
  selectedVoiceChannelId?: string | null;
  selectVoiceChannel: (channelId: string) => void;
  collapsedCategories: Record<string, boolean>;
  toggleCategory: (catId: string) => void;
  voiceMembersDisplay?: VoiceMemberDisplay[];
  voiceStartTimesRef?: MutableRefObject<Record<string, number>>;
  serverFlame?: { serverStreak?: number; isAtRisk?: boolean } | null;
  getChannelUnreadCount?: (roomCode: string | undefined, channelId: string) => number;
  handleChannelContextMenu: (e: ReactMouseEvent<HTMLElement>, ch: ChannelNode) => void;
  handleMemberContextMenu?: (e: ReactMouseEvent<HTMLElement>, member: VoiceMemberDisplay) => void;
  setShowSettings: (show: boolean) => void;
  activeStreamUserIdRef: MutableRefObject<string | null>;
  setActiveStreamUserId: (peerId: string | null) => void;
  setRemoteStream: (stream: MediaStream | null) => void;
  setIsStreamFloating: (floating: boolean) => void;
  setIsMultiStreamMode?: (multi: boolean) => void;
  onOpenMultiStream?: (channelId: string) => void;
  voice: Record<string, unknown> & {
    inVoice?: boolean;
    muted?: boolean;
    deafened?: boolean;
    toggleMute?: () => void;
    toggleDeafen?: () => void;
    getRemoteStream?: (peerId: string) => MediaStream | null | undefined;
    setIsStreaming?: (streaming: boolean) => void;
    setLocalVideoStream?: (stream: MediaStream | null, options?: Record<string, unknown>) => void;
    networkTopology?: string;
    sfuHostId?: string | null;
    localPeerId?: string | null;
    members?: unknown[];
    managerRef?: { current: unknown } | null;
    micHardwareError?: boolean;
    micErrorMessage?: string | null;
    voiceConnectionState?: string;
    reclaimMicrophoneAccess?: (() => void) | null;
    forceVoiceReconnect?: (() => void) | null;
  };
  musicState?: MusicStateLike | null;
  activeGame?: unknown;
  globalVoice: GlobalVoiceLike;
  resolvedVoiceChannelName?: string | null;
  handleDisconnectVoice?: () => void;
  onOpenAppSettings?: () => void;
  localStream?: MediaStream | null;
  setLocalStream: (stream: MediaStream | null) => void;
  onStartLocalStream?: (stream: MediaStream | null, streamOptions?: Record<string, unknown>, compositor?: WebcamStreamCompositor | null) => Promise<void> | void;
  onProfileChange?: (profile: unknown) => void;
  handleStopScreenShare: () => void;
}

export default function ChannelsSidebar({
  server,
  profile,
  effectiveProfile: propEffectiveProfile = null,
  servers = [],
  leftWidth,
  textChannelId,
  selectTextChannel,
  selectedVoiceChannelId,
  selectVoiceChannel,
  collapsedCategories,
  toggleCategory,
  voiceMembersDisplay = [],
  voiceStartTimesRef,
  serverFlame,
  getChannelUnreadCount,
  handleChannelContextMenu,
  handleMemberContextMenu,
  setShowSettings,
  activeStreamUserIdRef,
  setActiveStreamUserId,
  setRemoteStream,
  setIsStreamFloating,
  setIsMultiStreamMode,
  onOpenMultiStream,
  voice,
  musicState,
  activeGame,
  globalVoice,
  resolvedVoiceChannelName,
  handleDisconnectVoice,
  onOpenAppSettings,
  localStream: _localStream,
  setLocalStream,
  onStartLocalStream,
  onProfileChange,
  handleStopScreenShare: _handleStopScreenShare,
}: ChannelsSidebarProps) {
  const { t } = useTranslation();
  const activeGamingSessions = useGamingSessionStore((s) => s.activeChannelSessions);
  const lastJoinedVoiceChannelRef = useRef<string | null>(null);
  useEffect(() => {
    const chId = globalVoice?.currentVoiceChannelId || null;
    useGamingSessionStore.getState().setCurrentVoiceChannelId(chId);
    if (chId && chId !== lastJoinedVoiceChannelRef.current) {
      useGamingSessionStore.getState().notifyVoiceChannelJoined(chId);
    }
    lastJoinedVoiceChannelRef.current = chId;
  }, [globalVoice?.currentVoiceChannelId]);
  const [, setMuteToggleTick] = useState<number>(0);
  const [dragTargetChannelId, setDragTargetChannelId] = useState<string | null>(null);

  const isServerOwner = Boolean(
    profile?.id &&
    (server?.ownerId === profile.id ||
      server?.creatorID === profile.id ||
      server?.creatorId === profile.id)
  );
  const canMoveMembers =
    isServerOwner ||
    checkPermission(server, profile?.id ?? "", "admin") ||
    checkPermission(server, profile?.id ?? "", "move_members");

  const effectiveProfile = useMemo(() => {
    if (propEffectiveProfile) return propEffectiveProfile;
    const serverKey = server?.roomCode || server?.id;
    return getEffectiveProfile(profile, serverKey, servers) || profile;
  }, [propEffectiveProfile, profile, server, servers]);

  useEffect(() => {
    const handleMuteChange = () => setMuteToggleTick((t) => t + 1);
    window.addEventListener("onicord:channel-mute-changed", handleMuteChange);
    return () => window.removeEventListener("onicord:channel-mute-changed", handleMuteChange);
  }, []);

  const isCategoryNode = (c: ChannelNode) =>
    c.type === "category" || String(c.id).startsWith("cat-");

  const categories = server.channels?.filter(isCategoryNode) || [];
  const orphanChannels =
    server.channels?.filter(
      (c) =>
        !isCategoryNode(c) &&
        !c.parentId &&
        hasChannelAccess(server, c, profile?.id ?? ""),
    ) ?? [];

  const getLocalizedChannelName = (chNode: ChannelNode) => {
    if (chNode.id === "cat-text" && chNode.name === "Text Channels") {
      return t("serverSettings.channels.textChannels", "Text Channels");
    }
    if (chNode.id === "cat-voice" && chNode.name === "Voice Channels") {
      return t("serverSettings.channels.voiceChannels", "Voice Channels");
    }
    if (chNode.name === "general" || chNode.name === "General") {
      return t("serverSettings.channels.defaultTextChannelName", "General");
    }
    if (chNode.name === "Voice Lounge") {
      return t("serverSettings.channels.defaultVoiceChannelName", "Voice Lounge");
    }
    return chNode.name;
  };

  const renderChannelNode = (ch: ChannelNode, hiddenVoiceAvatarKeys: Set<string> | null = null) => {
    const isChMuted = localStorage.getItem(`channel_notif_mode_${ch.id}`) === "nothing";

    if (ch.type === "text" || ch.type === "forum" || ch.type === "whiteboard") {
      return (
        <ChannelButton
          key={ch.id}
          active={textChannelId === ch.id}
          onClick={() => selectTextChannel(ch.id)}
          onContextMenu={(e) => handleChannelContextMenu(e, ch)}
          isMuted={isChMuted}
          icon={
            ch.type === "forum" ? (
              <MaterialIcon name="forum" size="lg" />
            ) : ch.type === "whiteboard" ? (
              <MaterialIcon name="draw" size="lg" />
            ) : (
              <MaterialIcon name="tag" size="lg" />
            )
          }
          label={getLocalizedChannelName(ch)}
          unreadCount={getChannelUnreadCount?.(server.roomCode, ch.id)}
        />
      );
    }
    if (ch.type === "voice") {
      const usersInChannel = voiceMembersDisplay.filter((m) => m.channelId === ch.id);
      const streamingMembersInChannel = usersInChannel.filter((m) => m.isStreaming);
      const isConnectedToThisChannel = globalVoice.currentVoiceChannelId === ch.id;
      const channelMusic = usersInChannel.length > 0 ? musicState?.activeMusicByChannel?.[ch.id] : null;
      const activeChannelTrack =
        (isConnectedToThisChannel ? musicState?.currentTrack : null) || channelMusic?.currentTrack || null;
      const hasActiveMusicInChannel = Boolean(activeChannelTrack);
      const hasJoinedChannelMusic = isConnectedToThisChannel && musicState?.hasJoinedMusic === true;
      const gamingChannelState = activeGamingSessions?.[ch.id] || null;
      const hasActiveLanInChannel = Boolean(gamingChannelState?.lan?.active);
      const hasActiveRemotePlayInChannel = Boolean(gamingChannelState?.remotePlay?.active);
      const hasActiveGamingInChannel = hasActiveLanInChannel || hasActiveRemotePlayInChannel;
      const voiceStartTime = voiceStartTimesRef?.current?.[ch.id];
      const canConnectVoice = checkPermission(server, profile?.id ?? "", "connect_voice");
      const isAfkChannel = server?.afkSettings?.channelId === ch.id;
      const isFollowEphemeral = Boolean(ch.isFollowEphemeral);

      const handleMusicBadgeActivate = (e: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => {
        e.stopPropagation();
        e.preventDefault();
        if (isConnectedToThisChannel) {
          if (!hasJoinedChannelMusic) {
            musicState?.joinMusic?.();
          }
          return;
        }
        if (!canConnectVoice) return;
        musicState?.requestAutoJoinChannel?.(ch.id);
        globalVoice.joinVoiceChannel?.(server, ch.id);
      };

      const handleGamingBadgeActivate = (e: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => {
        e.stopPropagation();
        e.preventDefault();
        const store = useGamingSessionStore.getState();
        if (!isConnectedToThisChannel) {
          if (!canConnectVoice) return;
          globalVoice.joinVoiceChannel?.(server, ch.id);
        }
        if (hasActiveRemotePlayInChannel) {
          if (store.remotePlayStatus.active) {
            store.openStage();
          } else if (gamingChannelState?.remotePlayOffer) {
            store.joinRemotePlaySession({ offer: gamingChannelState.remotePlayOffer });
          } else {
            store.openStage();
          }
        } else if (hasActiveLanInChannel && !store.lanStatus.active && gamingChannelState?.lanOffer) {
          store.joinLanSession({ offer: gamingChannelState.lanOffer });
        }
      };

      return (
        <div
          key={ch.id}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("application/onicord-voice-user") && canMoveMembers) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dragTargetChannelId !== ch.id) setDragTargetChannelId(ch.id);
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragTargetChannelId((curr) => (curr === ch.id ? null : curr));
            }
          }}
          onDrop={async (e) => {
            e.preventDefault();
            setDragTargetChannelId(null);
            if (!canMoveMembers) return;
            const raw = e.dataTransfer.getData("application/onicord-voice-user");
            if (!raw) return;
            try {
              const data = JSON.parse(raw);
              const { userId, peerId, channelId: fromChannelId, isSelf } = data;
              if (fromChannelId === ch.id) return;

              if (isSelf) {
                selectVoiceChannel(ch.id);
              } else if (window.electronAPI?.moveVoiceMember) {
                await window.electronAPI.moveVoiceMember(
                  server.roomCode || server.id,
                  userId,
                  peerId,
                  ch.id
                );
              }
            } catch (err) {
              console.error("[ChannelsSidebar] Drag drop voice member error:", err);
            }
          }}
          className={`transition-all rounded-xl ${
            dragTargetChannelId === ch.id ? "bg-onicord-accent/20 ring-2 ring-onicord-accent/60" : ""
          }`}
        >
          <ChannelButton
            active={selectedVoiceChannelId === ch.id}
            disabled={!canConnectVoice}
            title={!canConnectVoice ? t("voice.noConnectPermission", "Sin permisos para conectar a voz en este servidor") : undefined}
            className={!canConnectVoice ? "opacity-50 !cursor-not-allowed" : ""}
            onClick={() => {
              if (!canConnectVoice) return;
              if (selectedVoiceChannelId !== ch.id) {
                selectVoiceChannel(ch.id);
              }
            }}
            onContextMenu={(e) => {
              if (!isFollowEphemeral) handleChannelContextMenu(e, ch);
            }}
            isMuted={isChMuted}
            icon={
              isFollowEphemeral ? (
                <MaterialIcon name="lock" size="lg" className="shrink-0" />
              ) : !canConnectVoice ? (
                <MaterialIcon name="lock" size="lg" className="text-onicord-muted opacity-70 shrink-0" />
              ) : isAfkChannel ? (
                <MaterialIcon name="bedtime" size="lg" className="shrink-0" />
              ) : (
                <MaterialIcon name="volume_up" size="lg" />
              )
            }
            label={isFollowEphemeral ? ch.name : getLocalizedChannelName(ch)}
            rightContent={
              <div className="flex items-center gap-1.5 ml-auto shrink-0">
                {isFollowEphemeral && (
                  <Tooltip
                    content={t("voice.followExitTooltip", "Salir y volver al canal anterior")}
                    side="top"
                  >
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        globalVoice.exitFollowChannel?.();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.stopPropagation();
                          e.preventDefault();
                          globalVoice.exitFollowChannel?.();
                        }
                      }}
                      className="onicord-live-badge-interactive !animate-none cursor-pointer"
                    >
                      <MaterialIcon name="logout" size="base" />
                    </span>
                  </Tooltip>
                )}
                {hasActiveMusicInChannel && (
                  <Tooltip
                    content={
                      hasJoinedChannelMusic
                        ? t("music.listeningInChannel", {
                            title: activeChannelTrack?.title || "",
                            defaultValue: `Escuchando: ${activeChannelTrack?.title || "Música"}`,
                          })
                        : t("music.joinIndicatorTooltip", "Unirse a la reproducción de música")
                    }
                    side="top"
                  >
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={handleMusicBadgeActivate}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          handleMusicBadgeActivate(e);
                        }
                      }}
                      className={
                        hasJoinedChannelMusic
                          ? "onicord-badge bg-onicord-accent/20 text-onicord-accent"
                          : "onicord-live-badge-interactive cursor-pointer"
                      }
                    >
                      <MaterialIcon name="music_note" size="base" />
                    </span>
                  </Tooltip>
                )}
                {hasActiveGamingInChannel && (
                  <Tooltip
                    content={
                      hasActiveRemotePlayInChannel
                        ? t("remotePlay.joinIndicatorTooltip", "Unirse a la sesión de Remote Play")
                        : t("lan.joinIndicatorTooltip", "Unirse a la sesión LAN")
                    }
                    side="top"
                  >
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={handleGamingBadgeActivate}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          handleGamingBadgeActivate(e);
                        }
                      }}
                      className={
                        isConnectedToThisChannel
                          ? "onicord-badge bg-onicord-accent/20 text-onicord-accent cursor-pointer"
                          : "onicord-live-badge-interactive cursor-pointer"
                      }
                    >
                      <MaterialIcon
                        name={hasActiveRemotePlayInChannel ? "sports_esports" : "lan"}
                        size="base"
                      />
                    </span>
                  </Tooltip>
                )}
                {streamingMembersInChannel.length > 1 && (
                  <Tooltip
                    content={t("voice.watchAllStreams", {
                      count: streamingMembersInChannel.length,
                      defaultValue: `Ver todas las transmisiones en pantalla dividida (${streamingMembersInChannel.length})`,
                    })}
                    side="top"
                  >
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        onOpenMultiStream?.(ch.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.stopPropagation();
                          e.preventDefault();
                          onOpenMultiStream?.(ch.id);
                        }
                      }}
                      className="onicord-live-badge-interactive cursor-pointer"
                    >
                      <MaterialIcon name="videocam" size="base" />
                    </span>
                  </Tooltip>
                )}
                <VoiceChannelTimer startTime={voiceStartTime} />
              </div>
            }
          />
          {usersInChannel.length > 0 && (
            <ul className="my-1 pl-6 pr-2 space-y-0.5">
              {usersInChannel.map((m) => (
                <VoiceUserItem
                  key={`${m.id || "self"}-${m.peerId || "local"}`}
                  userId={m.id}
                  peerId={m.peerId ?? undefined}
                  channelId={ch.id}
                  nickname={m.nickname ?? undefined}
                  avatar={m.avatar}
                  muted={m.muted}
                  deafened={m.deafened}
                  isSelf={m.isSelf}
                  isSpeaking={m.isSpeaking}
                  isStreaming={m.isStreaming}
                  activity={m.activity as Parameters<typeof VoiceUserItem>[0]["activity"]}
                  connectionType={m.connectionType}
                  draggable={canMoveMembers}
                  hideAvatar={Boolean(
                    hiddenVoiceAvatarKeys &&
                      typeof hiddenVoiceAvatarKeys.has === "function" &&
                      hiddenVoiceAvatarKeys.has(String(m.id || m.peerId || "")),
                  )}
                  onContextMenu={(e) => handleMemberContextMenu?.(e, m)}
                  onJoinStream={async (targetPeerId) => {
                    setIsMultiStreamMode?.(false);
                    activeStreamUserIdRef.current = targetPeerId ?? null;
                    setActiveStreamUserId(targetPeerId ?? null);
                    setRemoteStream(null);
                    setIsStreamFloating(false);
                    const stream = targetPeerId ? voice.getRemoteStream?.(targetPeerId) : null;
                    if (stream) setRemoteStream(stream);
                  }}
                />
              ))}
            </ul>
          )}
        </div>
      );
    }
    return null;
  };

  return (
    <div
      style={{
        width: `${leftWidth}px`,
        minWidth: `${leftWidth}px`,
        maxWidth: `${leftWidth}px`,
        gap: "calc(var(--gap) + 3px)",
      }}
      className="h-full flex-shrink-0 flex flex-col"
    >
      <aside className="w-full flex-1 flex flex-col bg-onicord-base rounded-onicord-outer-p4 border border-onicord-island overflow-hidden">
        {(() => {
          const hasBannerInner = Boolean(server?.banner);

          /* Shared server header content */
          const inner = hasBannerInner ? (
            <>
              {/* Server banner */}
              <div className="px-2.5 pt-2.5 pb-0">
                <div className="w-full h-[100px] rounded-xl overflow-hidden relative">
                  <SmartAnimatedImage
                    src={server.banner || undefined}
                    alt=""
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent pointer-events-none" />
                </div>
              </div>
              {/* Large avatar overlapping the bottom edge of the banner */}
              <div className="px-5 -mt-7 relative z-10">
                <div className="w-16 h-16 rounded-full border-[4px] border-onicord-base flex items-center justify-center bg-onicord-surface relative">
                  <div
                    className="absolute inset-0 rounded-full overflow-hidden"
                    style={{ isolation: "isolate" }}
                  >
                    {server?.icon ? (
                      <SmartAnimatedImage
                        src={server.icon}
                        alt=""
                        className="w-full h-full object-cover"
                        isAvatar
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-onicord-surface text-onicord-text font-bold text-base">
                        {(server?.name || "??").slice(0, 2).toUpperCase()}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              {/* Server Name and Flame Badge row */}
              <div className="flex items-center justify-between px-5 pt-2 pb-3">
                <h2 className="truncate text-left text-base font-semibold text-onicord-text">
                  {server?.name || t("roomView.loadingServer")}
                </h2>
                {!server?.disableFlameSystem && (
                  <FlameBadge
                    days={serverFlame?.serverStreak || 0}
                    size="sm"
                    isServer={true}
                    title={
                      serverFlame?.isAtRisk
                        ? t("roomView.flameRiskToday")
                        : `${t("flame.serverFlame")} (${t("flame.days", { count: serverFlame?.serverStreak || 0 })})`
                    }
                    className={
                      serverFlame?.isAtRisk
                        ? "animate-pulse ring-1 ring-onicord-danger/50"
                        : ""
                    }
                  />
                )}
              </div>
            </>
          ) : (
            /* Sin banner: cabecera horizontal compacta */
            <>
              {server?.icon ? (
                <div className="h-6 w-6 rounded-full overflow-hidden shrink-0">
                  <SmartAnimatedImage
                    src={server.icon}
                    alt=""
                    className="h-full w-full object-cover"
                    isAvatar
                  />
                </div>
              ) : (
                <div className="onicord-server-icon-fallback">
                  {(server?.name || "??").slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1 flex items-center justify-between gap-1.5">
                <h2 className="truncate text-left text-base font-semibold text-onicord-text">
                  {server?.name || t("roomView.loadingServer")}
                </h2>
                {!server?.disableFlameSystem && (
                  <FlameBadge
                    days={serverFlame?.serverStreak || 0}
                    size="sm"
                    isServer={true}
                    title={
                      serverFlame?.isAtRisk
                        ? t("roomView.flameRiskToday")
                        : `${t("flame.serverFlame")} (${t("flame.days", { count: serverFlame?.serverStreak || 0 })})`
                    }
                    className={
                      serverFlame?.isAtRisk
                        ? "animate-pulse ring-1 ring-onicord-danger/50"
                        : ""
                    }
                  />
                )}
              </div>
            </>
          );

          /* Clickable server settings trigger */
          return (
            <Tooltip content={t("roomView.serverSettings")} side="bottom">
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                className={
                  hasBannerInner
                    ? "cursor-pointer w-full text-left"
                    : "onicord-server-header-btn cursor-pointer transition-colors"
                }
              >
                {inner}
              </button>
            </Tooltip>
          );
        })()}

        <div className="flex-1 overflow-y-auto">
          {(() => {
            const isActiveFollowHere =
              Boolean(voice.inVoice) &&
              typeof globalVoice.currentVoiceChannelId === "string" &&
              globalVoice.currentVoiceChannelId.startsWith("follow:") &&
              globalVoice.currentVoiceServerId === server.id;
            const followChannelNode: ChannelNode | null = isActiveFollowHere && globalVoice.currentVoiceChannelId
              ? {
                  id: globalVoice.currentVoiceChannelId,
                  name: t("voice.followChannelName", "Esquina privada"),
                  type: "voice",
                  isFollowEphemeral: true,
                }
              : null;

            return (
              <>
                {categories.map((cat) => {
                  const isCollapsed = collapsedCategories[cat.id];
                  const catChannels = (server.channels || []).filter(
                    (c) =>
                      String(c.parentId) === String(cat.id) &&
                      hasChannelAccess(server, c, profile?.id ?? ""),
                  );
                  const catVoiceChannels = catChannels.filter((c) => c.type === "voice");
                  const catVoiceChannelIds = new Set(catVoiceChannels.map((c) => c.id));
                  const collapsedVoiceUsersRaw =
                    catVoiceChannelIds.size > 0
                      ? voiceMembersDisplay.filter((m) => Boolean(m.channelId && catVoiceChannelIds.has(m.channelId)))
                      : [];
                  const seenVoiceUserKeys = new Set();
                  const collapsedVoiceUsers = collapsedVoiceUsersRaw.filter((m) => {
                    const key = m.id || m.peerId;
                    if (!key || seenVoiceUserKeys.has(key)) return false;
                    seenVoiceUserKeys.add(key);
                    return true;
                  });
                  const activeVoiceChannelIds = new Set(
                    collapsedVoiceUsersRaw.map((m) => m.channelId),
                  );
                  const activeVoiceChannelNames = catVoiceChannels
                    .filter((c) => activeVoiceChannelIds.has(c.id))
                    .map((c) => (c.isFollowEphemeral ? c.name : getLocalizedChannelName(c)));

                  return (
                    <CollapsibleCategorySection
                      key={cat.id}
                      cat={cat}
                      displayName={getLocalizedChannelName(cat)}
                      isCollapsed={isCollapsed}
                      toggleCategory={toggleCategory}
                      catChannels={catChannels}
                      collapsedVoiceUsers={collapsedVoiceUsers}
                      activeVoiceChannelNames={activeVoiceChannelNames}
                      renderChannelNode={renderChannelNode}
                      emptyLabel={t("common.offline")}
                    />
                  );
                })}
                {(orphanChannels.length > 0 || followChannelNode) && (
                  <div className="mt-2">
                    {orphanChannels.map((ch) => renderChannelNode(ch))}
                    {followChannelNode && renderChannelNode(followChannelNode)}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </aside>

      <MusicIsland musicState={musicState} />

      <UserPanel
        profile={profile}
        effectiveProfile={effectiveProfile}
        activeGame={profile?.showRichPresence !== false ? (activeGame as Parameters<typeof UserPanel>[0]["activeGame"]) : null}
        canShareVideo={checkPermission(server, profile?.id ?? "", "share_video")}
        inVoice={Boolean(voice.inVoice && globalVoice.currentVoiceServerId)}
        muted={voice.muted}
        deafened={voice.deafened}
        voiceServerName={globalVoice.currentVoiceServer?.name || server.name}
        voiceChannelName={
          typeof globalVoice.currentVoiceChannelId === "string" &&
          globalVoice.currentVoiceChannelId.startsWith("follow:")
            ? t("voice.followChannelName", "Esquina privada")
            : resolvedVoiceChannelName || undefined
        }
        onToggleMute={voice.toggleMute}
        onToggleDeafen={voice.toggleDeafen}
        onDisconnect={handleDisconnectVoice}
        onOpenAppSettings={onOpenAppSettings}
        onOpenServerSettings={() => setShowSettings(true)}
        customStatus={effectiveProfile?.customStatus ?? profile?.customStatus}
        networkTopology={voice.networkTopology}
        sfuHostId={voice.sfuHostId}
        localPeerId={voice.localPeerId}
        voiceMembers={voice.members}
        managerRef={voice.managerRef as Parameters<typeof UserPanel>[0]["managerRef"]}
        micHardwareError={voice.micHardwareError}
        micErrorMessage={voice.micErrorMessage}
        voiceConnectionState={voice.voiceConnectionState}
        onRetryMicrophone={voice.reclaimMicrophoneAccess}
        onReconnectVoice={voice.forceVoiceReconnect}
        onProfileChange={onProfileChange}
        onStreamStarted={async (stream, streamOptions = {}, compositor = null) => {
          if (onStartLocalStream) {
            await onStartLocalStream(stream, streamOptions, compositor);
            return;
          }
          await window.electronAPI?.setStreaming?.(true);
          setLocalStream(stream);
          const allowExpand =
            localStorage.getItem(
              "onicord_dev_allow_local_stream_expand",
            ) === "true";
          setIsStreamFloating(!allowExpand);
          voice.setIsStreaming?.(true);
          voice.setLocalVideoStream?.(stream, streamOptions);
        }}
      />
    </div>
  );
}

import { useState, type ElementType, type MouseEventHandler, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import FlameBadge from "./FlameBadge";
import { evaluateUserFlame } from "../../lib/flameService";
import MaterialIcon from "../icons/MaterialIcon";
import SmartAnimatedImage from "./SmartAnimatedImage";
import Tooltip from "./Tooltip";
import { cn } from "../../lib/cn";

const SIZES = {
  sm: "h-6 w-6 text-2xs",
  md: "h-8 w-8 text-xs",
} as const;

export type UserAvatarSize = keyof typeof SIZES;

export interface UserAvatarProps {
  src?: string | null;
  name?: string | null;
  size?: UserAvatarSize;
  className?: string;
  isSpeaking?: boolean;
  isMuted?: boolean;
}

export function UserAvatar({
  src,
  name,
  size = "md",
  className = "",
  isSpeaking = false,
  isMuted = false,
}: UserAvatarProps) {
  const initial = (name || "?").charAt(0).toUpperCase();
  const dim = SIZES[size] || SIZES.md;

  let borderColor = "transparent";

  if (isMuted) {
    borderColor = "rgb(var(--onicord-danger))";
  } else if (isSpeaking) {
    borderColor = "rgb(var(--onicord-success))";
  }

  return (
    <div
      style={{
        boxShadow:
          borderColor !== "transparent" ? `0 0 0 2px ${borderColor}` : "none",
        transition: "box-shadow 0.12s ease",
      }}
      className={cn(
        "shrink-0 overflow-hidden rounded-full",
        !src && "bg-onicord-accent",
        dim,
        className
      )}
    >
      {src ? (
        <SmartAnimatedImage
          src={src}
          alt=""
          className="h-full w-full object-cover rounded-full"
          isAvatar={true}
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center font-semibold text-onicord-on-accent">
          {initial}
        </span>
      )}
    </div>
  );
}

export interface UserAvatarWithStatusProps {
  src?: string | null;
  name?: string | null;
  size?: UserAvatarSize;
  isSpeaking?: boolean;
  status?: string;
  className?: string;
}

export function UserAvatarWithStatus({
  src,
  name,
  size = "md",
  isSpeaking = false,
  status = "online",
  className = "",
}: UserAvatarWithStatusProps) {
  const dot = (() => {
    switch (status) {
      case "offline":
      case "invisible":
        return "bg-onicord-status-offline";
      case "idle":
        return "bg-onicord-status-idle";
      case "dnd":
      case "muted":
      case "deafened":
        return "bg-onicord-status-dnd";
      case "streamer":
      case "streaming":
        return "bg-onicord-status-streaming";
      case "online":
      case "voice":
      default:
        return "bg-onicord-status-online";
    }
  })();

  return (
    <div className={cn("relative inline-flex shrink-0", className)}>
      <UserAvatar
        src={src}
        name={name}
        size={size}
        isSpeaking={isSpeaking}
        isMuted={status === "muted" || status === "deafened"}
      />
      <span
        className={cn(
          "absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-[3px] border-onicord-surface",
          dot
        )}
      />
    </div>
  );
}

export interface UserActivityLike {
  name?: string;
  type?: string;
  source?: string;
  isCatalog?: boolean;
}

export interface UserListItemProps {
  nickname?: string | null;
  avatar?: string | null;
  banner?: string | null;
  status?: string;
  isSpeaking?: boolean;
  isSelf?: boolean;
  activity?: UserActivityLike | null;
  customStatus?: string | null;
  voiceChannelName?: string | null;
  avatarSize?: UserAvatarSize;
  showStatusDot?: boolean;
  rightSlot?: ReactNode;
  onContextMenu?: MouseEventHandler<HTMLElement>;
  title?: string;
  className?: string;
  as?: ElementType;
  fallbackSubtitle?: ReactNode;
  onClick?: MouseEventHandler<HTMLElement>;
  nameColor?: string | null;
  flame?: Record<string, unknown> | null;
  showFlame?: boolean;
  isOwner?: boolean;
  isRelayNode?: boolean;
  serverId?: string;
  prioritizeActivity?: boolean;
  hideAvatar?: boolean;
}

export default function UserListItem({
  nickname,
  avatar,
  banner = null,
  status = "online", // 'online' | 'offline' | 'voice' | 'muted' | 'deafened' | 'streamer'
  isSpeaking = false,
  isSelf = false,
  activity = null,
  customStatus = null,
  voiceChannelName = null,
  avatarSize = "md",
  showStatusDot = true,
  rightSlot = null,
  onContextMenu,
  title,
  className = "",
  as: Component = "li",
  fallbackSubtitle = null,
  onClick = undefined,
  nameColor = null,
  flame = null,
  showFlame = true,
  isOwner = false,
  isRelayNode = false,
  serverId = "",
  prioritizeActivity = false,
  hideAvatar = false,
}: UserListItemProps) {
  const { t } = useTranslation();
  const [isRowHovered, setIsRowHovered] = useState(false);
  const name = nickname || t("common.user");
  const isOffline = status === "offline" || status === "invisible";
  const showBanner = Boolean(banner && !isOffline);
  const evaluatedFlame = evaluateUserFlame(flame || {}, serverId);

  let subtitle = null;

  if (customStatus && !(prioritizeActivity && activity?.name)) {
    subtitle = (
      <span className="text-onicord-muted truncate block">
        {customStatus}
      </span>
    );
  } else if (voiceChannelName) {
    subtitle = (
      <span className="text-onicord-accent">🎙️ {voiceChannelName}</span>
    );
  } else if ((status === "streamer" || status === "streaming") && showStatusDot) {
    subtitle = (
      <span className="text-onicord-accent font-medium">{t("settings.general.streamerMode", "Modo Streamer")}</span>
    );
  } else if (activity?.name) {
    const isApp = activity.type === "app";
    const isMusic = activity.type === "music";
    const isClient = activity.type === "client";
    const isMovie =
      activity.type === "movie" ||
      activity.type === "cinema" ||
      activity.name === "Cinema" ||
      activity.source === "addon:onicord-cinema";

    const prefix = isMusic
      ? t("userPanel.listeningTo", "Escuchando a")
      : isMovie
        ? (activity.isCatalog ? t("userPanel.exploring", "Explorando") : t("userPanel.watching", "Viendo"))
        : isApp
          ? t("userPanel.using", "Usando")
          : isClient
            ? t("userPopout.inMenus", "En los menús")
            : t("userPanel.playing", "Jugando a");

    subtitle = (
      <span className="text-onicord-muted group-hover:text-onicord-subtext transition-colors duration-fast truncate block">
        {isClient ? (
          <strong className="font-semibold text-onicord-subtext">{prefix}</strong>
        ) : (
          <>
            {prefix}{" "}
            <strong className="font-semibold text-onicord-subtext">
              {activity.name}
            </strong>
          </>
        )}
      </span>
    );
  } else if (status === "voice" && showStatusDot) {
    subtitle = (
      <span className="text-onicord-accent">{t("voice.connectedToVoice")}</span>
    );
  } else if (fallbackSubtitle) {
    subtitle = <span className="text-onicord-muted">{fallbackSubtitle}</span>;
  }

  const textColor =
    isSpeaking && !isOffline
      ? "text-onicord-subtext"
      : isSelf
        ? "text-onicord-subtext"
        : isOffline
          ? "text-onicord-muted"
          : "text-onicord-muted group-hover:text-onicord-subtext";

  const textSize = avatarSize === "sm" ? "text-sm" : "text-base";
  const subTextSize = avatarSize === "sm" ? "text-2xs tracking-normal" : "text-micro";

  return (
    <Component
      data-user-popout-trigger={onClick ? "true" : undefined}
      className={cn(
        "onicord-list-row-interactive group flex items-center py-1",
        showBanner && "relative overflow-hidden",
        isOffline && "opacity-40 hover:opacity-100",
        className
      )}
      onMouseEnter={showBanner ? () => setIsRowHovered(true) : undefined}
      onMouseLeave={showBanner ? () => setIsRowHovered(false) : undefined}
      onContextMenu={onContextMenu}
      onClick={onClick}
      title={title}
    >
      {showBanner && (
        <div
          aria-hidden="true"
          className="absolute inset-0 rounded-[inherit] overflow-hidden pointer-events-none z-0 opacity-80 group-hover:opacity-100 transition-opacity duration-normal"
          style={{
            maskImage:
              "linear-gradient(to left, rgb(0 0 0 / 0.88) 0%, rgb(0 0 0 / 0.55) 24%, rgb(0 0 0 / 0.16) 44%, rgb(0 0 0 / 0) 60%)",
            WebkitMaskImage:
              "linear-gradient(to left, rgb(0 0 0 / 0.88) 0%, rgb(0 0 0 / 0.55) 24%, rgb(0 0 0 / 0.16) 44%, rgb(0 0 0 / 0) 60%)",
          }}
        >
          <SmartAnimatedImage
            src={banner ?? undefined}
            alt=""
            className="w-full h-full object-cover"
            animateOnHoverOnly={true}
            externalHovered={isRowHovered}
          />
        </div>
      )}
      <div className="relative z-10 flex min-w-0 flex-1 items-center gap-[10px]">
        {}
        <div
          data-voice-avatar-slot="true"
          className={cn(
            "relative flex shrink-0 items-center justify-center",
            avatarSize === "sm" ? "h-6 w-6" : "h-8 w-8",
            hideAvatar && "opacity-0",
          )}
        >
          {showStatusDot ? (
            <UserAvatarWithStatus
              src={avatar}
              name={name}
              size={avatarSize}
              status={status}
              isSpeaking={isSpeaking}
            />
          ) : (
            <UserAvatar
              src={avatar}
              name={name}
              size={avatarSize}
              className={avatarSize === "sm" ? "!h-6 !w-6" : ""}
              isSpeaking={isSpeaking}
              isMuted={status === "muted" || status === "deafened"}
            />
          )}
        </div>

        {}
        <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
          <div className="flex flex-col min-w-0 justify-center">
            <span
              className={`truncate font-medium leading-tight transition-colors duration-instant ${textColor} ${textSize} flex items-center gap-1`}
              style={nameColor && !isOffline ? { color: nameColor } : undefined}
            >
              <span className="truncate">{name}</span>
              {isOwner && (
                <Tooltip content={t("common.owner", "Propietario del Servidor")} side="top">
                  <span className="inline-flex items-center shrink-0 cursor-help">
                    <MaterialIcon
                      name="crown"
                      size={15}
                      fill={true}
                      weight={400}
                      className="text-[#FFD700] shrink-0"
                    />
                  </span>
                </Tooltip>
              )}
              {isRelayNode && (
                <Tooltip content={t("common.archiveNode", "Nodo de archivo 24/7")} side="top">
                  <span className="inline-flex items-center shrink-0 cursor-help">
                    <MaterialIcon
                      name="dns"
                      size={14}
                      className="text-onicord-info shrink-0"
                    />
                  </span>
                </Tooltip>
              )}
            </span>

            {subtitle && (
              <span
                className={`truncate font-medium leading-tight mt-[1px] ${subTextSize}`}
              >
                {subtitle}
              </span>
            )}
          </div>
          {showFlame && status !== "voice" && (
            <div className="shrink-0 flex items-center">
              <FlameBadge days={evaluatedFlame.currentStreak || 0} size="sm" />
            </div>
          )}
        </div>
      </div>
      {rightSlot ? <div className="relative z-10 flex items-center shrink-0">{rightSlot}</div> : null}
    </Component>
  );
}

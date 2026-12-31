import React, { useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import RichPresenceCard from "../../ui/RichPresenceCard";
import MembersSidebar from "../../navigation/MembersSidebar";
import PluginIsland from "../../plugins/PluginIsland";
import ContextMenu, { type ContextMenuActionItem } from "../../ui/ContextMenu";
import Tooltip from "../../ui/Tooltip";
import MaterialIcon from "../../icons/MaterialIcon";
import type { AppMember } from "../../../types/domain";
import { useGamingSessionStore } from "../../../stores/useGamingSessionStore";
import { copyTextToClipboard } from "../../../lib/clipboard";
import { notificationManager } from "../../../lib/notificationManager";
import { soundEngine } from "../../../lib/soundEngine";

interface DisplayGameInfo {
  name?: string | null;
  cover?: string | null;
  smallCover?: string | null;
  startTime?: number | null;
  type?: string;
  state?: string | null;
  details?: string | null;
  source?: string | null;
  isCatalog?: boolean;
  party?: { size?: [number, number]; [key: string]: unknown } | null;
  multiplayer?: {
    defaultPorts?: number[];
    maxLocalPlayers?: number;
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
}

interface RightSidebarServer {
  id?: string;
  roomCode?: string;
  disableFlameSystem?: boolean;
  ownerId?: string | null;
  [key: string]: unknown;
}

interface RightSidebarVoiceMember {
  isSelf?: boolean;
  channelId?: string | null;
  [key: string]: unknown;
}

export interface RoomRightSidebarProps {
  rightWidth: number;
  hasActiveGame?: boolean;
  displayGame?: DisplayGameInfo | null;
  sanitizedMembersList?: unknown[];
  voiceMembersDisplay?: RightSidebarVoiceMember[];
  voice?: unknown;
  handleMemberContextMenu?: (e: MouseEvent<HTMLElement>, member: AppMember) => void;
  handleUserClick?: (e: MouseEvent<HTMLElement>, member: AppMember) => void;
  profile?: Record<string, unknown> | null;
  server: RightSidebarServer;
  onOpenAppSettings?: (tab?: string, extra?: Record<string, unknown>) => void;
  getChannelUnreadCount?: (roomCode: string | undefined, channelId: string) => number;
  handleMessageUser?: (target: string | AppMember | null | undefined) => void;
}

export default function RoomRightSidebar({
  rightWidth,
  hasActiveGame,
  displayGame,
  sanitizedMembersList,
  voiceMembersDisplay,
  voice,
  handleMemberContextMenu,
  handleUserClick,
  profile,
  server,
  onOpenAppSettings,
  getChannelUnreadCount,
  handleMessageUser,
}: RoomRightSidebarProps) {
  const { t } = useTranslation();
  const [activityMenu, setActivityMenu] = useState<{ x: number; y: number } | null>(null);
  const [isInstallingDriver, setIsInstallingDriver] = useState(false);

  const lanStatus = useGamingSessionStore((s) => s.lanStatus);
  const remotePlayStatus = useGamingSessionStore((s) => s.remotePlayStatus);
  const startLanHost = useGamingSessionStore((s) => s.startLanHost);
  const leaveLanSession = useGamingSessionStore((s) => s.leaveLanSession);
  const startRemotePlayHost = useGamingSessionStore((s) => s.startRemotePlayHost);
  const leaveRemotePlaySession = useGamingSessionStore((s) => s.leaveRemotePlaySession);
  const setGlobalPermissions = useGamingSessionStore((s) => s.setGlobalPermissions);
  const revokeAllInput = useGamingSessionStore((s) => s.revokeAllInput);
  const openStage = useGamingSessionStore((s) => s.openStage);

  const handleInstallDriver = async () => {
    if (isInstallingDriver || !window.electronAPI?.remotePlayInstallDriver) return;
    setIsInstallingDriver(true);
    try {
      const res = (await window.electronAPI.remotePlayInstallDriver()) as {
        installed?: boolean;
        error?: string;
      } | null;
      if (res?.installed) {
        notificationManager.showToast(
          t("remotePlay.driverInstallSuccess", "ViGEmBus instalado correctamente"),
          "",
          "success"
        );
      } else {
        notificationManager.showToast(
          t("remotePlay.driverInstallError", "No se pudo instalar ViGEmBus"),
          res?.error || "",
          "danger"
        );
      }
    } catch (err: unknown) {
      notificationManager.showToast(
        t("remotePlay.driverInstallError", "No se pudo instalar ViGEmBus"),
        err instanceof Error ? err.message : "",
        "danger"
      );
    } finally {
      setIsInstallingDriver(false);
    }
  };

  const selfVoice = (voiceMembersDisplay || []).find((vm) => vm?.isSelf);
  const selfVoiceChannelId = selfVoice?.channelId || null;
  const inVoice = Boolean(selfVoiceChannelId);

  const handleActivityContextMenu = (e: MouseEvent<HTMLElement>) => {
    if (!displayGame?.name) return;
    e.preventDefault();
    e.stopPropagation();
    setActivityMenu({ x: e.clientX, y: e.clientY });
  };

  const globalPermissions = remotePlayStatus.globalPermissions || {
    gamepad: false,
    mouse: false,
    keyboard: false,
  };

  return (
    <div
      style={{
        width: `${rightWidth}px`,
        minWidth: `${rightWidth}px`,
        maxWidth: `${rightWidth}px`,
        gap: "calc(var(--gap) + 3px)",
      }}
      className="h-full shrink-0 flex-shrink-0 flex flex-col"
    >
      {/* Draggable Rich Presence island */}
      <div
        className={`w-full overflow-hidden transition-all duration-relaxed ease-in-out shrink-0 flex flex-col ${
          hasActiveGame
            ? "max-h-48 opacity-100 scale-100 pointer-events-auto"
            : "max-h-0 opacity-0 scale-95 pointer-events-none -mb-[calc(var(--gap)+3px)]"
        }`}
      >
        {displayGame && displayGame.name && (
          <RichPresenceCard
            gameName={displayGame.name}
            cover={displayGame.cover}
            smallCover={displayGame.smallCover}
            startTime={displayGame.startTime}
            type={displayGame.type || "game"}
            state={displayGame.state}
            party={displayGame.party as unknown as Parameters<typeof RichPresenceCard>[0]["party"]}
            onContextMenu={handleActivityContextMenu}
            details={
              remotePlayStatus.active
                ? t("remotePlay.activeDescription", {
                    count: remotePlayStatus.playerCount || 1,
                    defaultValue: `Remote Play - ${remotePlayStatus.playerCount || 1} jugadores`,
                  })
                : lanStatus.active
                  ? t("lan.activeDescription", {
                      count: lanStatus.playerCount || 1,
                      defaultValue: `LAN - ${lanStatus.playerCount || 1} jugadores`,
                    })
                  : displayGame.details ||
                  (displayGame.type === "music"
                    ? t("richPresence.listeningMusic", "Escuchando música")
                    : displayGame.type === "movie" || displayGame.type === "cinema" || displayGame.name === "Cinema" || displayGame.source === "addon:onicord-cinema"
                      ? (displayGame.isCatalog
                          ? t("richPresence.browsingCatalog", "Explorando catálogo")
                          : t("richPresence.watchingNow", "Viendo ahora"))
                      : displayGame.type === "app"
                        ? t("gamesTab.usingNow", "Usando ahora")
                        : displayGame.type === "client"
                          ? t("userPopout.inMenus", "En los menús")
                          : t("richPresence.playingGame", "Jugando"))
            }
          />
        )}
      </div>

      {/* Dedicated Remote Play control island (between Activity and Members) */}
      {remotePlayStatus.active && (
        <div className="shrink-0 rounded-onicord-outer-p4 bg-onicord-base border border-onicord-border-strong p-2 flex items-center gap-1.5">
          {remotePlayStatus.isHost ? (
            <>
              <Tooltip
                content={t("remotePlay.toggleGamepadTooltip", "Habilitar / revocar mando virtual")}
                side="top"
              >
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playNav("select");
                    setGlobalPermissions({ gamepad: !globalPermissions.gamepad });
                  }}
                  aria-label={t("remotePlay.toggleGamepadTooltip", "Habilitar / revocar mando virtual")}
                  className={`flex-1 h-10 rounded-xl flex items-center justify-center border cursor-pointer transition-colors duration-fast active:scale-95 ${
                    globalPermissions.gamepad
                      ? "bg-onicord-accent/20 text-onicord-accent border-onicord-accent/40"
                      : "bg-onicord-surface/60 text-onicord-muted border-onicord-border hover:text-onicord-text hover:bg-onicord-surface"
                  }`}
                >
                  <MaterialIcon name="sports_esports" size={18} />
                </button>
              </Tooltip>

              <Tooltip
                content={t("remotePlay.toggleMouseTooltip", "Habilitar / revocar mouse")}
                side="top"
              >
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playNav("select");
                    setGlobalPermissions({ mouse: !globalPermissions.mouse });
                  }}
                  aria-label={t("remotePlay.toggleMouseTooltip", "Habilitar / revocar mouse")}
                  className={`flex-1 h-10 rounded-xl flex items-center justify-center border cursor-pointer transition-colors duration-fast active:scale-95 ${
                    globalPermissions.mouse
                      ? "bg-onicord-warning/20 text-onicord-warning border-onicord-warning/40"
                      : "bg-onicord-surface/60 text-onicord-muted border-onicord-border hover:text-onicord-text hover:bg-onicord-surface"
                  }`}
                >
                  <MaterialIcon name="mouse" size={18} />
                </button>
              </Tooltip>

              <Tooltip
                content={t("remotePlay.toggleKeyboardOnlyTooltip", "Habilitar / revocar teclado")}
                side="top"
              >
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playNav("select");
                    setGlobalPermissions({ keyboard: !globalPermissions.keyboard });
                  }}
                  aria-label={t("remotePlay.toggleKeyboardOnlyTooltip", "Habilitar / revocar teclado")}
                  className={`flex-1 h-10 rounded-xl flex items-center justify-center border cursor-pointer transition-colors duration-fast active:scale-95 ${
                    globalPermissions.keyboard
                      ? "bg-onicord-info/20 text-onicord-info border-onicord-info/40"
                      : "bg-onicord-surface/60 text-onicord-muted border-onicord-border hover:text-onicord-text hover:bg-onicord-surface"
                  }`}
                >
                  <MaterialIcon name="keyboard" size={18} />
                </button>
              </Tooltip>

              <Tooltip
                content={t("remotePlay.revokeAllTooltip", "Revocar todo el input remoto")}
                side="top"
              >
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playCue("error");
                    revokeAllInput();
                  }}
                  aria-label={t("remotePlay.revokeAllTooltip", "Revocar todo el input remoto")}
                  className="flex-1 h-10 rounded-xl flex items-center justify-center bg-onicord-danger/15 text-onicord-danger border border-onicord-danger/30 hover:bg-onicord-danger/25 cursor-pointer transition-colors duration-fast active:scale-95"
                >
                  <MaterialIcon name="block" size={18} />
                </button>
              </Tooltip>

              {(remotePlayStatus.driver as { requiresInstall?: boolean } | null | undefined)?.requiresInstall && (
                <Tooltip
                  content={t("remotePlay.installDriverAutoTooltip", "Instalar ViGEmBus automáticamente")}
                  side="top"
                >
                  <button
                    type="button"
                    disabled={isInstallingDriver}
                    onClick={handleInstallDriver}
                    aria-label={t("remotePlay.installDriverAutoTooltip", "Instalar ViGEmBus automáticamente")}
                    className="flex-1 h-10 rounded-xl flex items-center justify-center bg-onicord-warning/15 text-onicord-warning border border-onicord-warning/30 hover:bg-onicord-warning/25 cursor-pointer transition-colors duration-fast active:scale-95 disabled:opacity-50"
                  >
                    <MaterialIcon
                      name={isInstallingDriver ? "progress_activity" : "download"}
                      size={18}
                      className={isInstallingDriver ? "animate-spin" : ""}
                    />
                  </button>
                </Tooltip>
              )}

              <Tooltip
                content={t("remotePlay.endSessionTooltip", "Finalizar sesión de Remote Play")}
                side="top"
              >
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playNav("select");
                    leaveRemotePlaySession("manual");
                  }}
                  aria-label={t("remotePlay.endSessionTooltip", "Finalizar sesión de Remote Play")}
                  className="flex-1 h-10 rounded-xl flex items-center justify-center bg-onicord-danger/15 text-onicord-danger border border-onicord-danger/30 hover:bg-onicord-danger/25 cursor-pointer transition-colors duration-fast active:scale-95"
                >
                  <MaterialIcon name="call_end" size={18} />
                </button>
              </Tooltip>
            </>
          ) : (
            <>
              <Tooltip
                content={t("remotePlay.openStage", "Abrir Stage de Remote Play")}
                side="top"
              >
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playNav("select");
                    openStage();
                  }}
                  aria-label={t("remotePlay.openStage", "Abrir Stage de Remote Play")}
                  className="flex-1 h-10 rounded-xl flex items-center justify-center bg-onicord-accent/15 text-onicord-accent border border-onicord-accent/30 hover:bg-onicord-accent/25 cursor-pointer transition-colors duration-fast active:scale-95"
                >
                  <MaterialIcon name="open_in_full" size={18} />
                </button>
              </Tooltip>
              <Tooltip
                content={t("remotePlay.leaveStageTooltip", "Salir del Stage de Remote Play")}
                side="top"
              >
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playNav("select");
                    leaveRemotePlaySession("manual");
                  }}
                  aria-label={t("remotePlay.leaveStageTooltip", "Salir del Stage de Remote Play")}
                  className="flex-1 h-10 rounded-xl flex items-center justify-center bg-onicord-danger/15 text-onicord-danger border border-onicord-danger/30 hover:bg-onicord-danger/25 cursor-pointer transition-colors duration-fast active:scale-95"
                >
                  <MaterialIcon name="call_end" size={18} />
                </button>
              </Tooltip>
            </>
          )}
        </div>
      )}

      <MembersSidebar
        members={sanitizedMembersList as Parameters<typeof MembersSidebar>[0]["members"]}
        voiceMembers={voiceMembersDisplay as Parameters<typeof MembersSidebar>[0]["voiceMembers"]}
        onMemberContextMenu={handleMemberContextMenu as Parameters<typeof MembersSidebar>[0]["onMemberContextMenu"]}
        onUserClick={handleUserClick as Parameters<typeof MembersSidebar>[0]["onUserClick"]}
        profile={profile}
        roomCode={server.roomCode}
        serverId={server.roomCode || server.id}
        getChannelUnreadCount={getChannelUnreadCount}
        onMessageUser={handleMessageUser as Parameters<typeof MembersSidebar>[0]["onMessageUser"]}
        disableFlameSystem={server?.disableFlameSystem}
        ownerId={server?.ownerId}
        server={server as Parameters<typeof MembersSidebar>[0]["server"]}
      />

      <PluginIsland
        roomCode={server?.roomCode}
        profile={profile}
        server={server}
        voice={voice as Record<string, unknown> | null | undefined}
      />

      {activityMenu && displayGame?.name && (
        <ContextMenu
          x={activityMenu.x}
          y={activityMenu.y}
          title={displayGame.name}
          onClose={() => setActivityMenu(null)}
          items={[
            {
              label: lanStatus.active
                ? t("lan.disconnect", "Desconectar LAN")
                : t("lan.startVirtual", "Iniciar LAN Virtual"),
              icon: <MaterialIcon name={lanStatus.active ? "link_off" : "lan"} size={16} />,
              variant: lanStatus.active ? "danger" : "default",
              onClick: () => {
                if (lanStatus.active) {
                  leaveLanSession("manual");
                } else if (!inVoice) {
                  notificationManager.showToast(
                    t("gaming.voiceRequiredTitle", "Únete a un canal de voz"),
                    t("gaming.voiceRequiredMessage", "Entra a un canal de voz primero para iniciar LAN Virtual o Remote Play."),
                    "warning"
                  );
                } else {
                  startLanHost({
                    roomCode: server?.roomCode,
                    voiceChannelId: selfVoiceChannelId,
                    gameName: displayGame.name,
                    defaultPorts: displayGame?.multiplayer?.defaultPorts || [],
                  });
                }
              },
            },
            ...(lanStatus.active && lanStatus.virtualIp
              ? [
                  {
                    label: t("lan.copyIp", "Copiar IP virtual"),
                    icon: <MaterialIcon name="content_copy" size={16} />,
                    onClick: () => copyTextToClipboard(lanStatus.virtualIp),
                  },
                ]
              : []),
            ...(!remotePlayStatus.active || !remotePlayStatus.isHost
              ? [
                  {
                    label: remotePlayStatus.active
                      ? t("remotePlay.openStage", "Abrir Stage de Remote Play")
                      : t("remotePlay.shareAction", "Compartir en Remote Play"),
                    icon: <MaterialIcon name="sports_esports" size={16} />,
                    onClick: () => {
                      if (remotePlayStatus.active) {
                        openStage();
                      } else if (!inVoice) {
                        notificationManager.showToast(
                          t("gaming.voiceRequiredTitle", "Únete a un canal de voz"),
                          t("gaming.voiceRequiredMessage", "Entra a un canal de voz primero para iniciar LAN Virtual o Remote Play."),
                          "warning"
                        );
                      } else {
                        startRemotePlayHost({
                          roomCode: server?.roomCode,
                          voiceChannelId: selfVoiceChannelId,
                          gameName: displayGame.name,
                          maxLocalPlayers: displayGame?.multiplayer?.maxLocalPlayers || 4,
                        });
                      }
                    },
                  },
                ]
              : []),
            ...(remotePlayStatus.active
              ? [
                  {
                    label: t("remotePlay.endSession", "Finalizar Remote Play"),
                    icon: <MaterialIcon name="call_end" size={16} />,
                    variant: "danger",
                    onClick: () => leaveRemotePlaySession("manual"),
                  },
                ]
              : []),
            {
              label: t("gaming.configureCompatibility", "Configurar compatibilidad del juego"),
              icon: <MaterialIcon name="tune" size={16} />,
              onClick: () => onOpenAppSettings?.("games"),
            },
          ]}
        />
      )}

    </div>
  );
}

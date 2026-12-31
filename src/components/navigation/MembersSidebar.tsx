import { useMemo, useState, type MouseEvent } from "react";
import UserListItem from "../ui/UserListItem";
import Tooltip from "../ui/Tooltip";
import ContextMenu, { type ContextMenuActionItem } from "../ui/ContextMenu";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import {
  groupMembersByActivity,
  type ActivityGroup,
  type ActivityMemberLike,
} from "../../lib/memberActivityGrouping";
import { useGamingSessionStore } from "../../stores/useGamingSessionStore";
import { copyTextToClipboard } from "../../lib/clipboard";
import { soundEngine } from "../../lib/soundEngine";

const ACTIVITY_TYPE_ICON: Record<string, string> = {
  game: "sports_esports",
  movie: "movie",
  music: "music_note",
  app: "apps",
};

interface SidebarRole {
  id: string | number;
  name?: string;
  color?: string;
  [key: string]: unknown;
}

interface SidebarServer {
  groupByRoles?: boolean;
  roles?: SidebarRole[];
  [key: string]: unknown;
}

interface SidebarProfile {
  id?: string;
  [key: string]: unknown;
}

interface SidebarMember extends ActivityMemberLike {
  nickname?: string;
  avatar?: string | null;
  banner?: string | null;
  status?: string;
  isSelf?: boolean;
  isSpeaking?: boolean;
  customStatus?: string | null;
  channelName?: string | null;
  role?: { id?: string | number; color?: string; [key: string]: unknown } | null;
  flame?: Record<string, unknown> | null;
  online?: boolean;
}

interface MembersSidebarProps {
  members?: SidebarMember[];
  voiceMembers?: SidebarMember[];
  onMemberContextMenu?: (e: MouseEvent<HTMLElement>, member: SidebarMember) => void;
  onUserClick?: (e: MouseEvent<HTMLElement>, member: SidebarMember) => void;
  profile?: SidebarProfile | null;
  roomCode?: string;
  serverId?: string;
  getChannelUnreadCount?: (roomCode: string | undefined, channelId: string) => number;
  onMessageUser?: (member: SidebarMember) => void;
  disableFlameSystem?: boolean;
  ownerId?: string | null;
  server?: SidebarServer | null;
}

export default function MembersSidebar({
  members,
  voiceMembers,
  onMemberContextMenu,
  onUserClick, 
  profile,
  roomCode,
  serverId = "",
  getChannelUnreadCount,
  onMessageUser,
  disableFlameSystem = false,
  ownerId = null,
  server = null,
}: MembersSidebarProps) {
  const { t } = useTranslation();
  const [groupMenu, setGroupMenu] = useState<{
    x: number;
    y: number;
    group: ActivityGroup;
  } | null>(null);
  const lanStatus = useGamingSessionStore((s) => s.lanStatus);
  const remotePlayStatus = useGamingSessionStore((s) => s.remotePlayStatus);
  const lanBusy = useGamingSessionStore((s) => s.lanBusy);
  const remotePlayBusy = useGamingSessionStore((s) => s.remotePlayBusy);
  const startLanHost = useGamingSessionStore((s) => s.startLanHost);
  const leaveLanSession = useGamingSessionStore((s) => s.leaveLanSession);
  const startRemotePlayHost = useGamingSessionStore((s) => s.startRemotePlayHost);
  const leaveRemotePlaySession = useGamingSessionStore((s) => s.leaveRemotePlaySession);
  const openStage = useGamingSessionStore((s) => s.openStage);
  const { inVoice, offline, activityGroups, justOnline } = useMemo(
    () => groupMembersByActivity({ members, voiceMembers }),
    [members, voiceMembers],
  );

  const groupedByRoles = useMemo(() => {
    if (!server?.groupByRoles || !server?.roles || server.roles.length === 0) {
      return null;
    }

    const roleMap = new Map<string, { role: SidebarRole; members: SidebarMember[] }>();
    server.roles.forEach((role) => {
      roleMap.set(String(role.id), { role, members: [] });
    });

    const remaining: SidebarMember[] = [];
    justOnline.forEach((u) => {
      const m = u as SidebarMember;
      const roleId = m.role ? String(m.role.id) : null;
      if (roleId && roleMap.has(roleId)) {
        roleMap.get(roleId)?.members.push(m);
      } else {
        remaining.push(m);
      }
    });

    const groups: Array<{ role: SidebarRole; members: SidebarMember[] }> = [];
    server.roles.forEach((role) => {
      const entry = roleMap.get(String(role.id));
      if (entry && entry.members.length > 0) {
        groups.push(entry);
      }
    });

    return {
      groups,
      remainingOnline: remaining,
    };
  }, [justOnline, server?.groupByRoles, server?.roles]);

  const renderUserList = (
    list: SidebarMember[],
    keyPrefix: string,
    { prioritizeActivity = false }: { prioritizeActivity?: boolean } = {}
  ) => {
    return list.map((m) => (
      <UserListItem
        key={`${keyPrefix}-${m.id || m.userId || m.peerId}`}
        nickname={m.nickname}
        avatar={m.avatar}
        banner={m.banner}
        status={m.status || "online"}
        isSelf={m.isSelf}
        activity={m.activity}
        customStatus={m.customStatus}
        prioritizeActivity={prioritizeActivity}
        avatarSize="md"
        showStatusDot={true}
        className="py-2 min-h-[48px]"
        onContextMenu={(e) => handleContextMenu(e, m)}
        onClick={(e) => handleClick(e, m)}
        nameColor={m.role?.color}
        flame={m.flame}
        showFlame={!disableFlameSystem}
        rightSlot={renderMessageButton(m)}
        isOwner={(m.id || m.userId || m.peerId) === ownerId}
        serverId={serverId || roomCode}
      />
    ));
  };

  const handleContextMenu = (e: MouseEvent<HTMLElement>, member: SidebarMember) => {
    e.preventDefault();
    if (onMemberContextMenu) {
      onMemberContextMenu(e, member);
    }
  };

  const handleClick = (e: MouseEvent<HTMLElement>, member: SidebarMember) => {
    e.preventDefault();
    if (onUserClick) {
      onUserClick(e, member);
    }
  };

  const renderMessageButton = (member: SidebarMember) => {
    const memberId = member.id || member.userId;
    if (member.isSelf || memberId === profile?.id) return null;
    const dmChannelId = "dm_" + [profile?.id, memberId].sort().join("_");
    const unreadCount = getChannelUnreadCount?.(roomCode, dmChannelId) || 0;

    const isAlwaysVisible = unreadCount > 0;
    const hasVisibleBanner =
      Boolean(member.banner) &&
      member.online !== false &&
      member.status !== "offline";

    return (
      <div
        className={`shrink-0 flex items-center justify-center transition-all duration-normal ease-out ${
          isAlwaysVisible
            ? "w-7 opacity-100 ml-1 scale-100 pointer-events-auto"
            : "w-0 opacity-0 ml-0 scale-75 overflow-hidden pointer-events-none group-hover:w-7 group-hover:opacity-100 group-hover:ml-1 group-hover:scale-100 group-hover:pointer-events-auto focus-within:w-7 focus-within:opacity-100 focus-within:ml-1 focus-within:scale-100 focus-within:pointer-events-auto"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <Tooltip content={t("sidebar.privateMessage")} side="left">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMessageUser?.(member);
            }}
            className={`h-7 w-7 min-w-[28px] flex items-center justify-center relative rounded-onicord-button text-onicord-text transition-colors duration-fast cursor-pointer shrink-0 ${
              hasVisibleBanner
                ? "bg-onicord-base/75 hover:bg-onicord-base/95 backdrop-blur-sm"
                : "hover:bg-onicord-hover"
            }`}
          >
            <MaterialIcon name="chat" size={16} />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 bg-onicord-danger text-onicord-on-danger text-2xs font-bold px-1 rounded-full min-w-[12px] h-3.5 flex items-center justify-center animate-scale-up shadow-sm">
                {unreadCount}
              </span>
            )}
          </button>
        </Tooltip>
      </div>
    );
  };

  return (
    <aside className="flex-1 overflow-hidden bg-onicord-base rounded-onicord-outer-p4 border border-onicord-island flex flex-col">
      <div className="flex-1 overflow-y-auto py-3 select-none">
        {}
        {inVoice.length > 0 && (
          <section className="mb-4 px-2">
            <h3 className="onicord-sidebar-header text-onicord-accent">
              {t("sidebar.voiceChannel")} — {inVoice.length}
            </h3>
            <ul className="space-y-1">
              {inVoice.map((rawM) => {
                const m = rawM as SidebarMember;
                return (
                <UserListItem
                  key={`voice-${m.peerId}`}
                  nickname={m.nickname}
                  avatar={m.avatar}
                  banner={m.banner}
                  status="voice"
                  isSelf={m.isSelf}
                  isSpeaking={m.isSpeaking}
                  activity={m.activity}
                  customStatus={m.customStatus} 
                  voiceChannelName={m.channelName}
                  avatarSize="md"
                  showStatusDot={true}
                  className="py-2 min-h-[48px]"
                  onContextMenu={(e) => handleContextMenu(e, m)}
                  onClick={(e) => handleClick(e, m)}
                  nameColor={m.role?.color}
                  flame={m.flame}
                  showFlame={false}
                  rightSlot={renderMessageButton(m)}
                  isOwner={(m.id || m.userId || m.peerId) === ownerId}
                  serverId={serverId || roomCode}
                />
                );
              })}
            </ul>
          </section>
        )}

        {activityGroups.map((group) => {
          const isLanActiveForGroup =
            lanStatus.active && lanStatus.voiceChannelId === group.channelId;
          const isRemotePlayActiveForGroup =
            remotePlayStatus.active && remotePlayStatus.voiceChannelId === group.channelId;
          const handleGroupContextMenu = (e: MouseEvent<HTMLDivElement>) => {
            e.preventDefault();
            e.stopPropagation();
            setGroupMenu({ x: e.clientX, y: e.clientY, group });
          };
          return (
            <section key={`activity-${group.key}`} className="mb-4 px-2">
              <div
                onContextMenu={handleGroupContextMenu}
                className="mb-2 px-2 flex items-center justify-between gap-2 min-w-0"
              >
                <h3 className="onicord-sidebar-header !mb-0 !px-0 text-onicord-accent flex items-center gap-1.5 min-w-0 flex-1 leading-none">
                  <MaterialIcon
                    name={ACTIVITY_TYPE_ICON[group.type] || "sports_esports"}
                    size={13}
                    className="shrink-0"
                  />
                  <span className="truncate">{group.displayName}</span>
                  <span className="shrink-0">— {group.members.length}</span>
                </h3>
                <div className="flex items-center gap-1 shrink-0">
                  {(group.supportsLan || isLanActiveForGroup) && (
                    <Tooltip
                      content={
                        lanBusy
                          ? t("lan.startingSession", "Conectando LAN...")
                          : isLanActiveForGroup
                            ? t("lan.activeBadge", {
                                count: lanStatus.playerCount || group.members.length,
                                defaultValue: `LAN · ${lanStatus.playerCount || group.members.length} jugadores`,
                              })
                            : t("lan.connectAction", "Conectar LAN")
                      }
                      side="top"
                    >
                      <button
                        type="button"
                        disabled={lanBusy}
                        aria-label={
                          lanBusy
                            ? t("lan.startingSession", "Conectando LAN...")
                            : isLanActiveForGroup
                              ? t("lan.activeBadge", {
                                  count: lanStatus.playerCount || group.members.length,
                                  defaultValue: `LAN · ${lanStatus.playerCount || group.members.length} jugadores`,
                                })
                              : t("lan.connectAction", "Conectar LAN")
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          soundEngine.playNav("select");
                          if (isLanActiveForGroup) {
                            leaveLanSession("manual");
                          } else {
                            startLanHost({
                              roomCode,
                              voiceChannelId: group.channelId,
                              gameName: group.displayName,
                              defaultPorts: group.multiplayer?.defaultPorts || [],
                            });
                          }
                        }}
                        className={`h-6 w-6 rounded-full inline-flex items-center justify-center shrink-0 transition-all duration-fast active:scale-95 ${
                          lanBusy
                            ? "bg-onicord-accent/20 text-onicord-accent border border-onicord-accent/30 cursor-wait"
                            : isLanActiveForGroup
                              ? "bg-onicord-success/20 text-onicord-success hover:bg-onicord-success/30 cursor-pointer"
                              : "bg-onicord-accent/15 text-onicord-accent hover:bg-onicord-accent hover:text-onicord-on-accent cursor-pointer"
                        }`}
                      >
                        <MaterialIcon
                          name={lanBusy ? "progress_activity" : "lan"}
                          size={14}
                          className={lanBusy ? "animate-spin" : ""}
                        />
                      </button>
                    </Tooltip>
                  )}
                  {(group.supportsRemotePlay || isRemotePlayActiveForGroup) && (
                    <Tooltip
                      content={
                        remotePlayBusy
                          ? t("remotePlay.startingSession", "Iniciando sesión de Remote Play...")
                          : isRemotePlayActiveForGroup
                            ? t("remotePlay.openStage", "Abrir Stage de Remote Play")
                            : t("remotePlay.shareAction", "Compartir en Remote Play")
                      }
                      side="top"
                    >
                      <button
                        type="button"
                        disabled={remotePlayBusy}
                        aria-label={
                          remotePlayBusy
                            ? t("remotePlay.startingSession", "Iniciando sesión de Remote Play...")
                            : isRemotePlayActiveForGroup
                              ? t("remotePlay.openStage", "Abrir Stage de Remote Play")
                              : t("remotePlay.shareAction", "Compartir en Remote Play")
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          soundEngine.playNav("select");
                          if (isRemotePlayActiveForGroup) {
                            openStage();
                          } else {
                            startRemotePlayHost({
                              roomCode,
                              voiceChannelId: group.channelId,
                              gameName: group.displayName,
                              maxLocalPlayers: group.multiplayer?.maxLocalPlayers || 4,
                            });
                          }
                        }}
                        className={`h-6 w-6 rounded-full inline-flex items-center justify-center shrink-0 transition-all duration-fast active:scale-95 ${
                          remotePlayBusy
                            ? "bg-onicord-accent/20 text-onicord-accent border border-onicord-accent/30 cursor-wait"
                            : isRemotePlayActiveForGroup
                              ? "bg-onicord-success/20 text-onicord-success hover:bg-onicord-success/30 cursor-pointer"
                              : "bg-onicord-accent/15 text-onicord-accent hover:bg-onicord-accent hover:text-onicord-on-accent cursor-pointer"
                        }`}
                      >
                        <MaterialIcon
                          name={remotePlayBusy ? "progress_activity" : "cast"}
                          size={14}
                          className={remotePlayBusy ? "animate-spin" : ""}
                        />
                      </button>
                    </Tooltip>
                  )}
                </div>
              </div>
              <ul className="space-y-1">
                {renderUserList(group.members as SidebarMember[], `activity-${group.key}`, {
                  prioritizeActivity: true,
                })}
              </ul>
            </section>
          );
        })}

        {groupedByRoles ? (
          <>
            {groupedByRoles.groups.map((g) => (
              <section key={`role-group-${g.role.id}`} className="mb-4 px-2">
                <h3 className="onicord-sidebar-header font-bold" style={{ color: g.role.color }}>
                  {g.role.name} — {g.members.length}
                </h3>
                <ul className="space-y-1">
                  {renderUserList(g.members, `online-role-${g.role.id}`)}
                </ul>
              </section>
            ))}

            {groupedByRoles.remainingOnline.length > 0 && (
              <section className="mb-4 px-2">
                <h3 className="onicord-sidebar-header text-onicord-muted">
                  {t("sidebar.available")} — {groupedByRoles.remainingOnline.length}
                </h3>
                <ul className="space-y-1">
                  {renderUserList(groupedByRoles.remainingOnline, "online-norole")}
                </ul>
              </section>
            )}
          </>
        ) : justOnline.length > 0 ? (
          <section className="mb-4 px-2">
            <h3 className="onicord-sidebar-header text-onicord-muted">
              {t("sidebar.available")} — {justOnline.length}
            </h3>
            <ul className="space-y-1">
              {renderUserList(justOnline, "online")}
            </ul>
          </section>
        ) : null}

        {}
        {offline.length > 0 && (
          <section className="mb-4 px-2">
            <h3 className="onicord-sidebar-header text-onicord-faded">
              {t("sidebar.offline")} — {offline.length}
            </h3>
            <ul className="space-y-1">
              {offline.map((rawM) => {
                const m = rawM as SidebarMember;
                return (
                <UserListItem
                  key={`offline-${m.id || m.userId || m.peerId}`}
                  nickname={m.nickname}
                  avatar={m.avatar}
                  status="offline"
                  isSelf={m.isSelf}
                  customStatus={m.customStatus} 
                  avatarSize="md"
                  showStatusDot={true}
                  className="py-2 min-h-[48px]"
                  onContextMenu={(e) => handleContextMenu(e, m)}
                  onClick={(e) => handleClick(e, m)}
                  nameColor={m.role?.color}
                  flame={m.flame}
                  showFlame={!disableFlameSystem}
                  rightSlot={renderMessageButton(m)}
                  isOwner={(m.id || m.userId || m.peerId) === ownerId}
                  serverId={serverId || roomCode}
                />
                );
              })}
            </ul>
          </section>
        )}
      </div>
      {groupMenu && (() => {
        const g = groupMenu.group;
        const isLanForGroup = lanStatus.active && lanStatus.voiceChannelId === g.channelId;
        const isRpForGroup = remotePlayStatus.active && remotePlayStatus.voiceChannelId === g.channelId;
        const items: ContextMenuActionItem[] = [];
        if (!isLanForGroup) {
          items.push({
            label: lanBusy
              ? t("lan.startingSession", "Conectando LAN...")
              : t("lan.createForGroup", "Crear red LAN para este grupo"),
            icon: (
              <MaterialIcon
                name={lanBusy ? "progress_activity" : "lan"}
                size={16}
                className={lanBusy ? "animate-spin" : ""}
              />
            ),
            disabled: lanBusy,
            onClick: () =>
              startLanHost({
                roomCode,
                voiceChannelId: g.channelId,
                gameName: g.displayName,
                defaultPorts: g.multiplayer?.defaultPorts || [],
              }),
          });
        } else {
          if (lanStatus.virtualIp) {
            items.push({
              label: t("lan.copyIp", "Copiar IP virtual"),
              icon: <MaterialIcon name="content_copy" size={16} />,
              onClick: () => copyTextToClipboard(lanStatus.virtualIp),
            });
          }
          items.push({
            label: t("lan.disconnect", "Desconectar LAN"),
            icon: <MaterialIcon name="link_off" size={16} />,
            variant: "danger",
            onClick: () => leaveLanSession("manual"),
          });
        }
        items.push({
          label: remotePlayBusy
            ? t("remotePlay.startingSession", "Iniciando sesión de Remote Play...")
            : isRpForGroup
              ? t("remotePlay.openStage", "Abrir Stage de Remote Play")
              : t("remotePlay.shareAction", "Compartir en Remote Play"),
          icon: (
            <MaterialIcon
              name={remotePlayBusy ? "progress_activity" : "cast"}
              size={16}
              className={remotePlayBusy ? "animate-spin" : ""}
            />
          ),
          disabled: remotePlayBusy,
          onClick: () => {
            if (isRpForGroup) {
              openStage();
            } else {
              startRemotePlayHost({
                roomCode,
                voiceChannelId: g.channelId,
                gameName: g.displayName,
                maxLocalPlayers: g.multiplayer?.maxLocalPlayers || 4,
              });
            }
          },
        });
        if (isRpForGroup) {
          items.push({
            label: t("remotePlay.endSession", "Finalizar Remote Play"),
            icon: <MaterialIcon name="call_end" size={16} />,
            variant: "danger",
            onClick: () => leaveRemotePlaySession("manual"),
          });
        }
        return (
          <ContextMenu
            x={groupMenu.x}
            y={groupMenu.y}
            title={g.displayName}
            onClose={() => setGroupMenu(null)}
            items={items}
          />
        );
      })()}
    </aside>
  );
}

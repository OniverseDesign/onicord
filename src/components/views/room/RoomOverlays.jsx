import React, { Suspense, lazy } from "react";
import { useTranslation } from "react-i18next";
import InlineUserVolumeControl from "../../voice/InlineUserVolumeControl";
import UserProfilePopout from "../../ui/UserProfilePopout";
import ContextMenu from "../../ui/ContextMenu";
import ConfirmDialogModal from "../../modals/ConfirmDialogModal";
import MaterialIcon from "../../icons/MaterialIcon";
import { checkPermission } from "../../../lib/permissionsHelper";
import { soundEngine } from "../../../lib/soundEngine";

const ServerSettingsModal = lazy(() => import("../../modals/ServerSettingsModal"));
const PeerSecurityModal = lazy(() => import("../../modals/PeerSecurityModal"));

export default function RoomOverlays({
  voice,
  userPopout,
  handleCloseUserPopout,
  server,
  onOpenAppSettings,
  showSettings,
  setShowSettings,
  peers,
  setPeers,
  profile,
  servers,
  onServerUpdated,
  onLeave,
  onRefreshServers,
  onProfileChange,
  sanitizedMembersList,
  contextMenu,
  setContextMenu,
  handleUserClick,
  handleMessageUser,
  markChannelAsRead,
  moderationConfirm,
  setModerationConfirm,
  securityModalPeer,
  setSecurityModalPeer,
}) {
  const { t } = useTranslation();
  const currentVoiceChannelId = voice?.currentVoiceChannelId || voice?.channelId || voice?.voiceChannelId || voice?.activeChannelId || null;

  return (
    <>
      {/* 1. User Profile Popout */}
      {userPopout && (
        <UserProfilePopout
          key={
            userPopout.member.id ||
            userPopout.member.userId ||
            userPopout.member.peerId
          }
          x={userPopout.x}
          y={userPopout.y}
          member={userPopout.member}
          isClosing={userPopout.isClosing}
          onClose={handleCloseUserPopout}
          disableFlameSystem={server?.disableFlameSystem}
          serverId={server.roomCode || server.id}
          onEditProfile={() => {
            onOpenAppSettings?.("profile", { serverId: server.roomCode || server.id });
          }}
          onOpenSecurity={(m) => setSecurityModalPeer?.(m)}
          userRolesList={(() => {
            const mId =
              userPopout.member.id ||
              userPopout.member.userId ||
              userPopout.member.peerId;

            const list = (() => {
              if (!server?.roles || !server?.userRoles) return [];
              const uRoles = server.userRoles[mId];
              if (!uRoles) return [];

              const roleIds = Array.isArray(uRoles) ? uRoles : [uRoles];
              return roleIds
                .map((id) => server.roles.find((r) => r.id === id))
                .filter(Boolean)
                .sort(
                  (a, b) =>
                    server.roles.findIndex((r) => r.id === a.id) -
                    server.roles.findIndex((r) => r.id === b.id),
                );
            })();

            if (server?.ownerId && mId === server.ownerId) {
              list.unshift({ id: "owner", name: "crown", color: "#FFD700" });
            }
            return list;
          })()}
        />
      )}

      {/* 3. Server Settings Modal */}
      {showSettings && (
        <Suspense fallback={null}>
          <ServerSettingsModal
            server={server}
            peers={peers}
            profile={profile}
            servers={servers}
            onClose={() => setShowSettings(false)}
            onSave={onServerUpdated}
            onSaved={onServerUpdated}
            onLeave={onLeave}
            onRefreshServers={onRefreshServers}
            onProfileChange={onProfileChange}
            sanitizedMembersList={sanitizedMembersList}
          />
        </Suspense>
      )}

      {/* 3. Context Menu */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          title={contextMenu.title}
          className={contextMenu.type === "member" ? "w-60" : undefined}
          onClose={() => setContextMenu(null)}
          items={(() => {
            if (contextMenu.type === "member") {
              const { targetUser } = contextMenu;
              const targetId = targetUser.id || targetUser.userId || targetUser.peerId;
              const isSelf = Boolean(
                targetUser.isSelf || (profile?.id && targetId === profile.id)
              );
              const volumeKey = targetUser.peerId || targetId;
              const ownerId = server?.ownerId;
              const isLocalOwner = Boolean(server?.isOwner || (ownerId && ownerId === profile?.id));
              const isLocalAdmin = isLocalOwner || checkPermission(server, profile?.id, "admin");
              const targetIsOwner = Boolean(ownerId && targetId === ownerId);
              const targetIsAdmin = checkPermission(server, targetId, "admin");
              const canModerate = !isSelf && !targetIsOwner && (isLocalOwner || (isLocalAdmin && !targetIsAdmin));

              const menuItems = [];

              if (!isSelf && volumeKey) {
                menuItems.push(
                  {
                    type: "custom",
                    key: `volume-${volumeKey}`,
                    render: () => (
                      <InlineUserVolumeControl
                        key={volumeKey}
                        volume={voice.getPeerVolume?.(volumeKey) ?? 100}
                        onVolumeChange={(v) => voice.setPeerVolume?.(volumeKey, v)}
                      />
                    ),
                  },
                  "SEPARATOR"
                );
              }

              menuItems.push({
                label: t("contextMenu.viewProfile", "Ver perfil"),
                icon: <MaterialIcon name="person" size={16} />,
                onClick: () => {
                  handleUserClick(null, targetUser);
                  setContextMenu(null);
                },
              });

              if (!isSelf) {
                const targetVoiceChannel =
                  targetUser.channelId ||
                  (voice?.members || []).find(
                    (m) =>
                      !m.isSelf &&
                      ((m.peerId && m.peerId === targetUser.peerId) ||
                        (m.userId && m.userId === targetUser.userId) ||
                        (m.id && m.id === targetId))
                  )?.channelId ||
                  null;
                const canFollow =
                  Boolean(currentVoiceChannelId) &&
                  Boolean(targetVoiceChannel) &&
                  (targetVoiceChannel === currentVoiceChannelId ||
                    String(currentVoiceChannelId).startsWith("follow:")) &&
                  targetVoiceChannel !== (String(currentVoiceChannelId).startsWith("follow:") ? currentVoiceChannelId : null);

                if (canFollow) {
                  menuItems.push({
                    label: t("contextMenu.followMe", "Sígueme"),
                    icon: <MaterialIcon name="directions_walk" size={16} />,
                    onClick: () => {
                      voice?.sendFollowInvite?.(targetUser.peerId || targetId, targetUser.nickname);
                      setContextMenu(null);
                    },
                  });
                }

                menuItems.push({
                  label: t("contextMenu.sendDirectMessage", "Mensaje directo"),
                  icon: <MaterialIcon name="chat" size={16} />,
                  onClick: () => {
                    handleMessageUser(targetUser);
                    setContextMenu(null);
                  },
                });
                menuItems.push({
                  label: t("security.verifyIdentity", "Verificar seguridad"),
                  icon: (
                    <MaterialIcon
                      name={
                        targetUser.verificationStatus === "verified"
                          ? "verified_user"
                          : targetUser.verificationStatus === "key_changed"
                            ? "gpp_maybe"
                            : "shield"
                      }
                      size={16}
                    />
                  ),
                  onClick: () => {
                    setSecurityModalPeer?.(targetUser);
                    setContextMenu(null);
                  },
                });
              }

              if (canModerate) {
                menuItems.push(
                  "SEPARATOR",
                  {
                    label: t("settings.members.kickButton", "Expulsar miembro"),
                    icon: <MaterialIcon name="person_remove" size={16} />,
                    variant: "danger",
                    onClick: () => {
                      setContextMenu(null);
                      setModerationConfirm({
                        type: "kick",
                        targetId,
                        nickname: targetUser.nickname || "este usuario",
                      });
                    },
                  },
                  {
                    label: t("settings.members.banButton", "Banear miembro"),
                    icon: <MaterialIcon name="block" size={16} />,
                    variant: "danger",
                    onClick: () => {
                      setContextMenu(null);
                      setModerationConfirm({
                        type: "ban",
                        targetId,
                        nickname: targetUser.nickname || "este usuario",
                      });
                    },
                  }
                );
              }

              return menuItems;
            }
            if (contextMenu.type === "channel") {
              const { channel } = contextMenu;
              const isChMuted = localStorage.getItem(`channel_notif_mode_${channel.id}`) === "nothing";
              return [
                {
                  label: t("contextMenu.markAsRead", "Marcar como leído"),
                  icon: <MaterialIcon name="done_all" size={16} />,
                  onClick: () => {
                    markChannelAsRead?.(server?.roomCode, channel.id);
                    setContextMenu(null);
                  },
                },
                {
                  label: isChMuted
                    ? t("contextMenu.unmuteChannel", "Desilenciar canal")
                    : t("contextMenu.muteChannel", "Silenciar canal"),
                  icon: <MaterialIcon name={isChMuted ? "notifications" : "notifications_off"} size={16} />,
                  onClick: () => {
                    if (isChMuted) {
                      localStorage.removeItem(`channel_notif_mode_${channel.id}`);
                    } else {
                      localStorage.setItem(`channel_notif_mode_${channel.id}`, "nothing");
                    }
                    window.dispatchEvent(new CustomEvent("onicord:channel-mute-changed", { detail: { channelId: channel.id } }));
                    setContextMenu(null);
                  },
                },
              ];
            }
            return [];
          })()}
        />
      )}

      {/* 5. Moderation Confirmation Modal */}
      {moderationConfirm && (
        <ConfirmDialogModal
          isOpen={Boolean(moderationConfirm)}
          title={
            moderationConfirm.type === "ban"
              ? t("settings.members.banTitle", "Banear miembro")
              : t("settings.members.kickTitle", "Expulsar miembro")
          }
          message={
            moderationConfirm.type === "ban"
              ? t("settings.members.confirmBan", { name: moderationConfirm.nickname, defaultValue: `¿Estás seguro de que deseas banear a ${moderationConfirm.nickname}?` })
              : t("settings.members.confirmKick", { name: moderationConfirm.nickname, defaultValue: `¿Estás seguro de que deseas expulsar a ${moderationConfirm.nickname}?` })
          }
          warningMessage={
            moderationConfirm.type === "ban"
              ? t("settings.members.banWarning", "El usuario no podrá volver a unirse hasta que sea desbaneado.")
              : t("settings.members.kickWarning", "El usuario será desconectado inmediatamente del servidor.")
          }
          confirmLabel={moderationConfirm.type === "ban" ? "Banear" : "Expulsar"}
          cancelLabel="Cancelar"
          type="danger"
          onConfirm={async () => {
            const { type, targetId } = moderationConfirm;
            setModerationConfirm(null);
            if (!server?.id || !targetId) return;
            setPeers((prev) =>
              prev.filter((p) => p.id !== targetId && p.userId !== targetId && p.peerId !== targetId)
            );
            try {
              if (type === "kick") {
                const currentKicked = { ...(server.kickedUsers || {}) };
                currentKicked[targetId] = Date.now();
                const updated = await window.electronAPI.updateServerSettings(server.id, {
                  kickedUsers: currentKicked,
                });
                if (updated) onServerUpdated?.(updated);
                soundEngine.playCue("disconnect");
              } else if (type === "ban") {
                const currentBanned = Array.from(new Set([...(server.bannedUsers || []), targetId]));
                const updated = await window.electronAPI.updateServerSettings(server.id, {
                  bannedUsers: currentBanned,
                });
                if (updated) onServerUpdated?.(updated);
                soundEngine.playCue("disconnect");
              }
            } catch (err) {
              console.error(`[Moderation Error (${type})]:`, err);
            }
          }}
          onCancel={() => setModerationConfirm(null)}
        />
      )}

      {/* 6. Peer Security / Safety Number Modal */}
      {securityModalPeer && (
        <Suspense fallback={null}>
          <PeerSecurityModal
            member={securityModalPeer}
            onClose={() => setSecurityModalPeer?.(null)}
            onVerificationChanged={(updated) => {
              if (!updated?.userId) return;
              setPeers?.((prev) =>
                prev.map((p) =>
                  (p.userId === updated.userId || p.id === updated.userId || p.peerId === updated.peerId)
                    ? { ...p, verificationStatus: updated.status }
                    : p
                )
              );
              setSecurityModalPeer((prev) =>
                prev ? { ...prev, verificationStatus: updated.status } : prev
              );
            }}
          />
        </Suspense>
      )}
    </>
  );
}

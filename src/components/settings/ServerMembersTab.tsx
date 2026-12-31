import React, { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ModalInput } from "../ui/ModalShell";
import { checkPermission } from "../../lib/permissionsHelper";
import MaterialIcon from "../icons/MaterialIcon";
import ConfirmDialogModal from "../modals/ConfirmDialogModal";
import Tooltip from "../ui/Tooltip";

interface RolePermissionSet {
  admin?: boolean;
  [key: string]: unknown;
}

interface RoleItem {
  id: string;
  name?: string;
  color?: string;
  permissions?: RolePermissionSet;
  [key: string]: unknown;
}

interface MemberItem {
  id: string;
  nickname?: string;
  avatar?: string | null;
  joinedAt?: number | null;
  [key: string]: unknown;
}

interface SavedMemberMeta {
  nickname?: string | null;
  avatar?: string | null;
  [key: string]: unknown;
}

interface ServerLike {
  id?: string;
  ownerId?: string;
  savedMembers?: Record<string, SavedMemberMeta> | unknown[];
  [key: string]: unknown;
}

interface ProfileLike {
  id?: string;
  [key: string]: unknown;
}

interface ModerationConfirmState {
  type: "kick" | "ban";
  userId: string;
  nickname: string;
}

interface ServerMembersTabProps {
  server: ServerLike;
  roles?: RoleItem[];
  todosLosMiembros?: MemberItem[];
  userRoles?: Record<string, string | string[]>;
  handleAssignRole: (userId: string, roleId: string) => void;
  handleRemoveUserRole: (userId: string, roleId: string) => void;
  profile?: ProfileLike | null;
  bannedUsers?: string[];
  setBannedUsers: (next: string[]) => void;
  kickedUsers?: Record<string, number>;
  setKickedUsers: (next: Record<string, number>) => void;
  onUpdateServer?: (updated: ServerLike) => void;
}

function hexToRgba(hex: string | undefined, alpha = 0.25): string {
  if (!hex) return `rgb(var(--onicord-tint-rgb) / ${alpha})`;
  if (hex.startsWith("rgba") || hex.startsWith("rgb")) return hex;
  let c = hex.replace("#", "");
  if (c.length === 3) {
    c = c.split("").map((x) => x + x).join("");
  }
  const num = parseInt(c, 16);
  if (isNaN(num)) return `rgb(var(--onicord-tint-rgb) / ${alpha})`;
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
}

export default function ServerMembersTab({
  server,
  roles = [],
  todosLosMiembros = [],
  userRoles = {},
  handleAssignRole,
  handleRemoveUserRole,
  profile,
  bannedUsers = [],
  setBannedUsers,
  kickedUsers = {},
  setKickedUsers,
  onUpdateServer,
}: ServerMembersTabProps) {
  const { t } = useTranslation();
  const [activeMemberMenuId, setActiveMemberMenuId] = useState<string | null>(null);
  const [filtroText, setFiltroText] = useState<string>("");
  const [moderationConfirm, setModerationConfirm] = useState<ModerationConfirmState | null>(null);
  const [sessionKickedAt, setSessionKickedAt] = useState<Record<string, number>>({});
  const [bannedMetaCache, setBannedMetaCache] = useState<Record<string, SavedMemberMeta>>({});
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeMemberMenuId === null) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setActiveMemberMenuId(null);
      }
    };
    const timer = setTimeout(() => {
      document.addEventListener("mousedown", handleClickOutside);
    }, 50);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [activeMemberMenuId]);

  const ownerId = server?.ownerId;
  const isLocalOwner = ownerId === profile?.id;
  const isLocalAdmin = checkPermission(server, profile?.id ?? "", "admin");

  const canModerate = (targetId: string | undefined): boolean => {
    if (!targetId || targetId === profile?.id) return false;
    if (targetId === ownerId) return false;
    const targetIsAdmin = checkPermission(server, targetId, "admin");
    if (targetIsAdmin) {
      return isLocalOwner;
    }
    return isLocalAdmin;
  };

  const canEditRoles = (targetId: string | undefined): boolean => {
    if (!targetId) return false;
    if (isLocalOwner) return true;
    if (targetId === ownerId) return false;
    const targetIsAdmin = checkPermission(server, targetId, "admin");
    if (targetIsAdmin) {
      return isLocalOwner;
    }
    return isLocalAdmin;
  };

  const canAssignRole = (role: RoleItem): boolean => {
    if (isLocalOwner) return true;
    return !role.permissions?.admin;
  };

  const handleKick = (userId: string, nickname?: string) => {
    if (!canModerate(userId)) return;
    setModerationConfirm({
      type: "kick",
      userId,
      nickname: nickname || "este usuario",
    });
  };

  const handleBan = (userId: string, nickname?: string) => {
    if (!canModerate(userId)) return;
    setModerationConfirm({
      type: "ban",
      userId,
      nickname: nickname || "este usuario",
    });
  };

  const handleUnban = async (userId: string) => {
    const nextBanned = (bannedUsers || []).filter((id) => id !== userId);
    setBannedUsers(nextBanned);
    if (server?.id && window.electronAPI?.updateServerSettings) {
      try {
        const updated = await window.electronAPI.updateServerSettings(server.id, {
          bannedUsers: nextBanned,
        });
        if (updated) onUpdateServer?.(updated as unknown as ServerLike);
      } catch (err) {
        console.error("[ServerMembersTab] Error unbanning member:", err);
      }
    }
  };

  const activeMembersFiltered = Array.from(
    new Map(
      todosLosMiembros
        .filter((m) => {
          if (!m || !m.id) return false;
          if (bannedUsers.includes(m.id)) return false;
          const localKickTs = sessionKickedAt[m.id];
          if (localKickTs && (!m.joinedAt || localKickTs > m.joinedAt)) return false;
          if (filtroText.trim()) {
            const nick = (m.nickname || "").toLowerCase();
            return nick.includes(filtroText.toLowerCase().trim());
          }
          return true;
        })
        .map((m) => [m.id, m])
    ).values()
  );

  return (
    <div className="onicord-settings-container">
      {/* Members list and filter */}
      <div className="onicord-settings-card">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="onicord-settings-section-title !mb-0">
            <span>{t("serverSettings.tabs.members", "Miembros del Servidor")} ({activeMembersFiltered.length})</span>
          </h3>

          <div className="w-full sm:w-[220px]">
            <ModalInput
              value={filtroText}
              onChange={(e) => setFiltroText(e.target.value)}
              placeholder={t("serverSettings.members.searchPlaceholder", "Buscar miembro...")}
              className="h-10 text-xs px-3"
            />
          </div>
        </div>

        <div className="space-y-2 pt-2">
          {activeMembersFiltered.map((m) => {
            const isOwner = m.id === ownerId;
            const isSelf = m.id === profile?.id;
            const userRoleIds = userRoles[m.id] || [];
            const userAssignedRoles = roles.filter((r) => userRoleIds.includes(r.id));
            const isAllowedToModerate = canModerate(m.id);
            const isAllowedToEditRoles = canEditRoles(m.id);

            return (
              <div
                key={m.id}
                className="flex items-center justify-between p-3 rounded-xl bg-onicord-base/40 border border-onicord-border hover:border-onicord-border-strong transition-colors gap-3"
              >
                {/* Info del Miembro */}
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative w-9 h-9 rounded-full bg-onicord-accent overflow-hidden flex items-center justify-center shrink-0 border border-onicord-border-strong shadow-sm">
                    {m.avatar ? (
                      <img src={m.avatar} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-onicord-text font-bold text-xs">
                        {(m.nickname || "U").charAt(0).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-bold text-onicord-text truncate">
                        {m.nickname || t("common.user", "Usuario")}
                      </span>
                      {isSelf && (
                        <span className="text-2xs font-bold px-1.5 py-0.5 rounded bg-onicord-accent/20 text-onicord-accent uppercase">
                          {t("common.you", "Tú")}
                        </span>
                      )}
                      {isOwner && (
                        <Tooltip content={t("common.owner", "Propietario del Servidor")} side="top">
                          <span className="inline-flex items-center shrink-0 cursor-help">
                            <MaterialIcon
                              name="crown"
                              size={15}
                              fill={true}
                              className="text-[#FFD700] shrink-0"
                            />
                          </span>
                        </Tooltip>
                      )}
                    </div>
                  </div>
                </div>

                {/* Roles e Insignias */}
                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex flex-wrap items-center gap-1.5 max-w-[220px] justify-end">
                    {isOwner && (
                      <Tooltip content={t("common.owner", "Propietario del Servidor")} side="top">
                        <div className="flex items-center justify-center w-6 h-6 rounded-full border border-onicord-warning/30 bg-onicord-warning/10 shrink-0 cursor-help">
                          <MaterialIcon name="crown" size={13} fill={true} className="text-[#FFD700]" />
                        </div>
                      </Tooltip>
                    )}
                    {userAssignedRoles.map((r) => (
                      <div
                        key={r.id}
                        onClick={() => {
                          if (isAllowedToEditRoles) handleRemoveUserRole(m.id, r.id);
                        }}
                        className={`relative flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-transparent transition-all ${
                          isAllowedToEditRoles
                            ? "cursor-pointer hover:!bg-onicord-danger hover:!border-onicord-danger group/badge"
                            : ""
                        }`}
                        style={{
                          backgroundColor: hexToRgba(r.color, 0.25),
                          borderColor: hexToRgba(r.color, 0.4),
                        }}
                        title={isAllowedToEditRoles ? t("settings.members.removeRoleHint", "Haz clic para quitar rol") : ""}
                      >
                        {/* Contenido por defecto (visible sin hover) */}
                        <div className="flex items-center gap-1.5 transition-opacity duration-fast group-hover/badge:opacity-0">
                          <div
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: r.color }}
                          />
                          <span className="text-xs font-semibold text-onicord-text">
                            {r.name}
                          </span>
                        </div>

                        {/* Trash icon on hover */}
                        {isAllowedToEditRoles && (
                          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/badge:opacity-100 transition-opacity duration-fast text-onicord-text">
                            <MaterialIcon name="delete" size="sm" />
                          </div>
                        )}
                      </div>
                    ))}

                    {/* Add Role Button */}
                    {roles.length > 0 && isAllowedToEditRoles && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMemberMenuId(activeMemberMenuId === m.id ? null : m.id);
                          }}
                          className="w-7 h-7 flex items-center justify-center rounded-lg bg-onicord-surface hover:bg-onicord-accent hover:text-onicord-on-accent text-onicord-muted transition-colors cursor-pointer"
                          title={t("serverSettings.roles.title", "Asignar rol")}
                        >
                          <MaterialIcon name="add" size="sm" />
                        </button>

                        {/* Desplegable de Roles */}
                        {activeMemberMenuId === m.id && (
                          <div
                            ref={menuRef}
                            className="onicord-floating-menu w-52 right-0 top-8 z-modal-controls shadow-2xl p-2 space-y-1 text-left bg-onicord-base border border-onicord-border-strong rounded-xl"
                          >
                            <p className="text-2xs font-bold uppercase tracking-wider text-onicord-muted px-2 py-1 border-b border-onicord-border">
                              {t("serverSettings.members.assignRoleTitle", "Asignar Rol al Miembro")}
                            </p>
                            <div className="max-h-[160px] overflow-y-auto minimal-scrollbar space-y-1 pt-1">
                              {roles.map((r) => {
                                const hasRole = userRoleIds.includes(r.id);
                                const isEligible = canAssignRole(r);
                                return (
                                  <button
                                    key={r.id}
                                    type="button"
                                    disabled={!isEligible}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (hasRole) {
                                        handleRemoveUserRole(m.id, r.id);
                                      } else {
                                        handleAssignRole(m.id, r.id);
                                      }
                                    }}
                                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-all ${
                                      isEligible
                                        ? "hover:bg-onicord-hover cursor-pointer"
                                        : "opacity-40 cursor-not-allowed"
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: r.color }} />
                                      <span className="font-semibold truncate" style={{ color: r.color }}>
                                        {r.name}
                                      </span>
                                    </div>
                                    {hasRole && <MaterialIcon name="check" size={14} className="text-onicord-accent" />}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Moderation Actions (Kick / Ban) */}
                  {isAllowedToModerate && (
                    <div className="flex items-center gap-1 pl-2 border-l border-onicord-border-strong shrink-0">
                      <button
                        type="button"
                        onClick={() => handleKick(m.id, m.nickname)}
                        className="w-7 h-7 flex items-center justify-center rounded-lg bg-onicord-surface hover:bg-onicord-warning/20 hover:text-onicord-warning text-onicord-muted transition-colors cursor-pointer"
                        title={t("settings.members.kickButton", "Expulsar miembro")}
                      >
                        <MaterialIcon name="sports_martial_arts" size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBan(m.id, m.nickname)}
                        className="w-7 h-7 flex items-center justify-center rounded-lg bg-onicord-surface hover:bg-onicord-danger/20 hover:text-onicord-danger text-onicord-muted transition-colors cursor-pointer"
                        title={t("settings.members.banButton", "Banear miembro")}
                      >
                        <MaterialIcon name="gavel" size={16} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {activeMembersFiltered.length === 0 && (
            <p className="text-xs text-onicord-muted italic py-6 text-center">
              {t("settings.members.noMembersFound", "No se encontraron miembros.")}
            </p>
          )}
        </div>
      </div>

      {/* Banned members list */}
      {bannedUsers.length > 0 && (
        <div className="onicord-settings-card border-onicord-danger/20 bg-onicord-danger/[0.03]">
          <h3 className="onicord-settings-section-title text-onicord-danger">
            <span>{t("settings.members.bannedTitle", "Miembros Baneados")} ({bannedUsers.length})</span>
          </h3>

          <div className="space-y-2 pt-1">
            {bannedUsers.map((bannedId) => {
              const savedMember =
                (server.savedMembers && !Array.isArray(server.savedMembers)
                  ? server.savedMembers[bannedId]
                  : undefined) || bannedMetaCache[bannedId];
              const nickname = savedMember?.nickname || bannedId;
              const avatar = savedMember?.avatar;

              return (
                <div
                  key={bannedId}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-onicord-base/40 border border-onicord-danger/20"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-onicord-danger/20 overflow-hidden flex items-center justify-center shrink-0 border border-onicord-danger/30">
                      {avatar ? (
                        <img src={avatar} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-onicord-danger font-bold text-xs">
                          {nickname.charAt(0).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-bold text-onicord-text">{nickname}</p>
                      <p className="text-2xs text-onicord-muted font-mono">ID: {bannedId}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleUnban(bannedId)}
                    className="px-3 py-1 text-xs font-bold rounded-lg bg-onicord-surface hover:bg-onicord-hover text-onicord-text transition-colors cursor-pointer"
                  >
                    {t("settings.members.unbanButton", "Desbanear")}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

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
            const { type, userId, nickname } = moderationConfirm;
            setModerationConfirm(null);
            if (!userId) return;

            if (type === "kick") {
              const kickTs = Date.now();
              const nextKicked = {
                ...(kickedUsers || {}),
                [userId]: kickTs,
              };
              setSessionKickedAt((prev) => ({ ...prev, [userId]: kickTs }));
              setKickedUsers(nextKicked);
              if (server?.id && window.electronAPI?.updateServerSettings) {
                try {
                  const updated = await window.electronAPI.updateServerSettings(server.id, {
                    kickedUsers: nextKicked,
                  });
                  if (updated) onUpdateServer?.(updated as unknown as ServerLike);
                } catch (err) {
                  console.error("[ServerMembersTab] Error kicking member:", err);
                }
              }
            } else if (type === "ban") {
              const targetObj =
                todosLosMiembros.find((m) => m.id === userId) ||
                (server?.savedMembers && !Array.isArray(server.savedMembers)
                  ? server.savedMembers[userId]
                  : undefined);
              setBannedMetaCache((prev) => ({
                ...prev,
                [userId]: {
                  nickname: targetObj?.nickname || nickname || userId,
                  avatar: targetObj?.avatar || null,
                },
              }));
              const nextBanned = Array.from(new Set([...(bannedUsers || []), userId]));
              setBannedUsers(nextBanned);
              if (server?.id && window.electronAPI?.updateServerSettings) {
                try {
                  const updated = await window.electronAPI.updateServerSettings(server.id, {
                    bannedUsers: nextBanned,
                  });
                  if (updated) onUpdateServer?.(updated as unknown as ServerLike);
                } catch (err) {
                  console.error("[ServerMembersTab] Error banning member:", err);
                }
              }
            }
          }}
          onCancel={() => setModerationConfirm(null)}
        />
      )}
    </div>
  );
}

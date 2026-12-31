import React, {
  useState,
  useEffect,
  useRef,
  type DragEvent,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import { ModalInput, ModalButton } from "../ui/ModalShell";
import MaterialIcon from "../icons/MaterialIcon";
import Select from "../ui/Select";
import Tooltip from "../ui/Tooltip";
import ColorPickerPopout, { rgbStringToHex } from "../ui/ColorPickerPopout";
import { APP_COLORS } from "../../lib/colors";

const ROLE_COLOR_PRESETS = Object.values(APP_COLORS)
  .filter((c) => !c.isStructure)
  .map((c) => ({
    hex: rgbStringToHex(c.rawRgb),
    name: c.name,
  }));

export interface ServerRoleItem {
  id: string;
  name?: string;
  color?: string;
  permissions?: Record<string, boolean>;
  [key: string]: unknown;
}

export interface DefaultRoleSettings {
  enabled: boolean;
  roleId: string | null;
}

export interface ServerRolesTabProps {
  nuevoRoleName: string;
  setNuevoRoleName: (val: string) => void;
  handleAddRole: () => void;
  roles: ServerRoleItem[];
  handleRoleDragStart: (e: DragEvent<HTMLLIElement>, type: string, id: string) => void;
  handleDragOver: (e: DragEvent<HTMLElement>) => void;
  handleRoleDrop: (e: DragEvent<HTMLElement>, targetId: string | null) => void;
  handleUpdateRole: (id: string, field: string, value: unknown) => void;
  handleRemoveRole: (id: string) => void;
  todosLosMiembros?: unknown[];
  userRoles?: Record<string, string | string[]>;
  handleAssignRole?: (userId: string, roleId: string) => void;
  handleRemoveUserRole?: (userId: string, roleId: string) => void;
  profile?: { id?: string; [key: string]: unknown } | null;
  ownerId?: string | null;
  hasAdmin?: boolean;
  defaultRoleSettings?: DefaultRoleSettings;
  setDefaultRoleSettings?: Dispatch<SetStateAction<DefaultRoleSettings>>;
}

export default function ServerRolesTab({
  nuevoRoleName,
  setNuevoRoleName,
  handleAddRole,
  roles,
  handleRoleDragStart,
  handleDragOver,
  handleRoleDrop,
  handleUpdateRole,
  handleRemoveRole,
  todosLosMiembros,
  userRoles,
  handleAssignRole,
  handleRemoveUserRole,
  profile,
  ownerId = null,
  hasAdmin = false,
  defaultRoleSettings = { enabled: false, roleId: null },
  setDefaultRoleSettings,
}: ServerRolesTabProps) {
  const { t } = useTranslation();
  const [activeMemberMenuId, setActiveMemberMenuId] = useState<string | null>(null);
  const [expandedRoleId, setExpandedRoleId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeMemberMenuId === null) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current && target && !menuRef.current.contains(target)) {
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

  return (
    <div className="onicord-settings-container">
      {/* Create server role card */}
      <div className="onicord-settings-card">
        <h3 className="onicord-settings-section-title">
          <span>
            {t(
              "serverSettings.roles.createRoleLabel",
              "Crear Nuevo Rol de Servidor",
            )}
          </span>
        </h3>

        <div className="flex gap-2 pt-1">
          <ModalInput
            value={nuevoRoleName}
            onChange={(e) => setNuevoRoleName(e.target.value)}
            placeholder={t(
              "settings.roles.placeholder",
              "Ej. Moderador, VIP, Miembro...",
            )}
            className="flex-1 h-9 text-xs"
          />
          <ModalButton
            variant="primary"
            onClick={handleAddRole}
            disabled={!nuevoRoleName.trim()}
            className="shrink-0 h-9 px-4 text-xs font-bold"
          >
            {t("common.add", "Añadir Rol")}
          </ModalButton>
        </div>
      </div>

      {/* Role hierarchy and permissions list */}
      <div className="onicord-settings-card">
        <h3 className="onicord-settings-section-title">
          <span>
            {t("serverSettings.roles.rolesCount", {
              count: roles.length + (ownerId ? 1 : 0),
            })}
          </span>
        </h3>

        <ul
          className="space-y-2.5 pt-1"
          onDragOver={handleDragOver}
          onDrop={(e) => handleRoleDrop(e, null)}
        >
          {roles.map((role) => (
            <li
              key={role.id}
              draggable
              onDragStart={(e) => handleRoleDragStart(e, "role", role.id)}
              onDragOver={handleDragOver}
              onDrop={(e) => handleRoleDrop(e, role.id)}
              className="flex flex-col bg-onicord-base/40 border border-onicord-border p-3 rounded-2xl cursor-grab active:cursor-grabbing hover:border-onicord-border-strong transition-colors group"
            >
              <div className="flex gap-3 items-center w-full">
                <div className="text-onicord-muted opacity-40 group-hover:opacity-80 px-1 py-1 select-none flex flex-col gap-[3px] shrink-0">
                  <div className="w-1 h-1 bg-current rounded-full" />
                  <div className="w-1 h-1 bg-current rounded-full" />
                  <div className="w-1 h-1 bg-current rounded-full" />
                </div>

                <ColorPickerPopout
                  value={role.color || "#cba6f7"}
                  onChange={(hex) => handleUpdateRole(role.id, "color", hex)}
                  presets={ROLE_COLOR_PRESETS}
                  side="bottom"
                  align="start"
                  stopDragPropagation
                >
                  <Tooltip
                    content={t(
                      "serverSettings.roles.roleColorTitle",
                      "Color del rol",
                    )}
                    side="top"
                  >
                    <button
                      type="button"
                      className="w-7 h-7 rounded-full border border-onicord-border-strong hover:border-onicord-tint/45 hover:scale-105 active:scale-95 transition-all cursor-pointer shrink-0 shadow-sm"
                      style={{ backgroundColor: role.color || "#cba6f7" }}
                      aria-label={t(
                        "serverSettings.roles.roleColorTitle",
                        "Color del rol",
                      )}
                    />
                  </Tooltip>
                </ColorPickerPopout>

                <ModalInput
                  value={role.name}
                  onChange={(e) =>
                    handleUpdateRole(role.id, "name", e.target.value)
                  }
                  onMouseDown={(e) => e.stopPropagation()}
                  placeholder={t("settings.roles.roleNamePlaceholder", "Nombre del rol")}
                  className="max-w-[160px] py-1 text-xs bg-transparent border-none shadow-none focus:ring-0 font-bold cursor-text"
                  style={{ color: role.color }}
                />

                <div className="flex-1" />

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedRoleId(
                      expandedRoleId === role.id ? null : role.id,
                    );
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className={`w-8 h-8 flex items-center justify-center rounded-xl transition-colors shrink-0 cursor-pointer ${
                    expandedRoleId === role.id
                      ? "bg-onicord-accent/20 text-onicord-accent"
                      : "hover:bg-onicord-hover text-onicord-muted"
                  }`}
                  title={t("settings.roles.permissions", "Permisos del Rol")}
                >
                  <MaterialIcon name="shield" size={16} />
                </button>

                <button
                  type="button"
                  onClick={() => handleRemoveRole(role.id)}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="w-8 h-8 flex items-center justify-center rounded-xl hover:bg-onicord-danger/20 text-onicord-muted hover:text-onicord-danger transition-colors shrink-0 cursor-pointer"
                  title={t("common.delete", "Eliminar rol")}
                >
                  <MaterialIcon name="delete" size="base" />
                </button>
              </div>

              {/* Role permissions breakdown */}
              {expandedRoleId === role.id && (
                <div
                  onMouseDown={(e) => e.stopPropagation()}
                  className="w-full mt-3 p-4 bg-onicord-surface/80 border border-onicord-border rounded-xl animate-fade-in cursor-default space-y-3"
                >
                  <p className="font-bold text-onicord-accent uppercase tracking-wider text-2xs select-none text-left flex items-center gap-1.5">
                    <MaterialIcon name="lock_person" size={14} />
                    <span>
                      {t(
                        "settings.roles.permissionsTitle",
                        "Matriz de Permisos del Rol",
                      )}
                    </span>
                  </p>
                  <div className="space-y-2">
                    {[
                      {
                        key: "admin",
                        label: t("settings.roles.admin", "Administrador"),
                        desc: t(
                          "settings.roles.adminDesc",
                          "Acceso total y edición de ajustes.",
                        ),
                      },
                      {
                        key: "send_messages",
                        label: t(
                          "settings.roles.sendMessages",
                          "Enviar mensajes",
                        ),
                        desc: t(
                          "settings.roles.sendMessagesDesc",
                          "Permite escribir en canales de texto.",
                        ),
                      },
                      {
                        key: "connect_voice",
                        label: t(
                          "settings.roles.connectVoice",
                          "Conectar a voz",
                        ),
                        desc: t(
                          "settings.roles.connectVoiceDesc",
                          "Permite hablar en salas de voz.",
                        ),
                      },
                      {
                        key: "share_video",
                        label: t(
                          "settings.roles.shareVideo",
                          "Compartir vídeo",
                        ),
                        desc: t(
                          "settings.roles.shareVideoDesc",
                          "Permite transmitir pantalla o cámara.",
                        ),
                      },
                      {
                        key: "manage_music",
                        label: t(
                          "settings.roles.manageMusic",
                          "Controlar música",
                        ),
                        desc: t(
                          "settings.roles.manageMusicDesc",
                          "Permite pausar, saltar pistas y gestionar la cola de música en canales de voz.",
                        ),
                      },
                      {
                        key: "move_members",
                        label: t(
                          "settings.roles.moveMembers",
                          "Mover miembros",
                        ),
                        desc: t(
                          "settings.roles.moveMembersDesc",
                          "Permite mover a otros usuarios entre canales de voz arrastrándolos.",
                        ),
                      },
                      {
                        key: "view_advanced_settings",
                        label: t(
                          "settings.roles.viewAdvancedSettings",
                          "Ver ajustes avanzados",
                        ),
                        desc: t(
                          "settings.roles.viewAdvancedSettingsDesc",
                          "Ver y editar canales, roles, complementos, descubrimiento y red del servidor.",
                        ),
                      },
                    ].map((perm) => {
                      const val =
                        role.permissions?.[perm.key] ??
                        (perm.key !== "admin" &&
                          perm.key !== "view_advanced_settings");
                      return (
                        <div key={perm.key} className="onicord-settings-row">
                          <div className="min-w-0 pr-4 text-left">
                            <p className="onicord-settings-row-title">
                              {perm.label}
                            </p>
                            <p className="onicord-settings-row-desc">
                              {perm.desc}
                            </p>
                          </div>
                          <label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
                            <input
                              type="checkbox"
                              checked={val}
                              onChange={(e) => {
                                const nextPerms = {
                                  ...(role.permissions || {}),
                                  [perm.key]: e.target.checked,
                                };
                                handleUpdateRole(
                                  role.id,
                                  "permissions",
                                  nextPerms,
                                );
                              }}
                              className="sr-only peer"
                            />
                            <div className="onicord-toggle-slider" />
                          </label>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </li>
          ))}

          {roles.length === 0 && (
            <p className="text-xs text-onicord-muted italic py-6 text-center">
              {t(
                "serverSettings.roles.noRoles",
                "No hay roles personalizados aún. Crea el primero arriba.",
              )}
            </p>
          )}
        </ul>
      </div>

      {/* Default Role on Join Card */}
      {(hasAdmin || (ownerId && profile?.id === ownerId)) && (
        <div className="onicord-settings-card">
          <div className="onicord-settings-row !border-b-0 !p-0">
            <div className="min-w-0 pr-4 text-left">
              <p className="onicord-settings-row-title flex items-center gap-2">
                <span>
                  {t(
                    "serverSettings.roles.defaultRoleTitle",
                    "Asignar Rol Automático a Nuevos Miembros",
                  )}
                </span>
              </p>
              <p className="onicord-settings-row-desc">
                {t(
                  "serverSettings.roles.defaultRoleDesc",
                  "Otorga automáticamente un rol predeterminado cuando un usuario entra al servidor por primera vez.",
                )}
              </p>
            </div>

            <label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
              <input
                type="checkbox"
                checked={Boolean(defaultRoleSettings?.enabled)}
                onChange={(e) =>
                  setDefaultRoleSettings?.((prev) => ({
                    ...(prev || {}),
                    enabled: e.target.checked,
                  }))
                }
                className="sr-only peer"
              />
              <div className="onicord-toggle-slider" />
            </label>
          </div>

          {defaultRoleSettings?.enabled && (
            <div className="mt-3 pt-3 border-t border-onicord-border flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-in">
              <label className="text-xs font-semibold text-onicord-text">
                {t(
                  "serverSettings.roles.chooseDefaultRole",
                  "Seleccionar Rol por Defecto:",
                )}
              </label>

              <Select
                value={defaultRoleSettings?.roleId || ""}
                onChange={(e) =>
                  setDefaultRoleSettings?.((prev) => ({
                    ...(prev || {}),
                    roleId: String(e.target.value || "") || null,
                  }))
                }
                className="min-w-[220px]"
                align="right"
                placeholder={t(
                  "serverSettings.roles.noRoleSelected",
                  "-- Seleccionar un rol --",
                )}
                options={[
                  {
                    value: "",
                    label: t(
                      "serverSettings.roles.noRoleSelected",
                      "-- Seleccionar un rol --",
                    ),
                  },
                  ...roles.map((r) => ({
                    value: r.id,
                    label: r.name,
                    icon: r.color ? (
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: r.color }}
                      />
                    ) : null,
                  })),
                ]}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

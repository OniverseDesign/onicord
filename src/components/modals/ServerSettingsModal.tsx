import { useState, useMemo, useEffect, lazy, Suspense, type DragEvent as ReactDragEvent } from "react";
import { useTranslation } from "react-i18next";
import { checkPermission } from "../../lib/permissionsHelper";
import { copyTextToClipboard } from "../../lib/clipboard";
import { getWebInviteUrl } from "../../lib/inviteUtils";
import { getEffectiveProfile } from "../../lib/profileUtils";
import ModalShell, {
  ModalButton,
} from "../ui/ModalShell";
import SegmentedControl from "../ui/SegmentedControl";
import type { WelcomeSettings } from "../settings/ServerOverviewTab";
import type { AfkSettings } from "../settings/ServerChannelsTab";
import type { DefaultRoleSettings } from "../settings/ServerRolesTab";
import type { AutomodConfig } from "../settings/ServerAutomodTab";
import type { DiscoverConfig } from "../settings/ServerDiscoverTab";
import type { PluginItem } from "../settings/ServerPluginsTab";
import type { IceServerEntry } from "../settings/ServerNetworkTab";

const ServerOverviewTab = lazy(() => import("../settings/ServerOverviewTab"));
const ServerChannelsTab = lazy(() => import("../settings/ServerChannelsTab"));
const ServerRolesTab = lazy(() => import("../settings/ServerRolesTab"));
const ServerMembersTab = lazy(() => import("../settings/ServerMembersTab"));
const ServerInviteTab = lazy(() => import("../settings/ServerInviteTab"));
const ServerStorageTab = lazy(() => import("../settings/ServerStorageTab"));
const ServerNetworkTab = lazy(() => import("../settings/ServerNetworkTab"));
const ServerAuditTab = lazy(() => import("../settings/ServerAuditTab"));
const ServerAutomodTab = lazy(() => import("../settings/ServerAutomodTab"));
const ServerPluginsTab = lazy(() => import("../settings/ServerPluginsTab"));
const ServerWebhooksTab = lazy(() => import("../settings/ServerWebhooksTab"));
const ServerDiscoverTab = lazy(() => import("../settings/ServerDiscoverTab"));

interface ChannelItem {
  id: string;
  type: string;
  name: string;
  parentId?: string | null;
  nsfw?: boolean;
  isPrivate?: boolean;
  allowedRoles?: string[];
  hasSpeakRestrictions?: boolean;
  disallowedSpeakRoles?: string[];
  [key: string]: unknown;
}

interface RoleItem {
  id: string;
  name?: string;
  color?: string;
  position?: number;
  permissions?: Record<string, boolean>;
  [key: string]: unknown;
}

interface MemberInputItem {
  id?: string;
  userId?: string;
  peerId?: string | null;
  name?: string;
  nickname?: string | null;
  avatar?: string | null;
  customStatus?: string | null;
  joinedAt?: number | null;
  [key: string]: unknown;
}

interface MemberItem extends MemberInputItem {
  id: string;
  nickname?: string;
}

interface ActiveInviteInfo {
  revoked?: boolean;
  inviteSecret?: string;
  expiresAt?: number | string | null;
  [key: string]: unknown;
}

interface ServerLike {
  id?: string;
  roomCode?: string;
  roomSecret?: string;
  name?: string;
  icon?: string | null;
  banner?: string | null;
  ownerId?: string;
  isOwner?: boolean;
  channels?: ChannelItem[];
  disableFlameSystem?: boolean;
  groupByRoles?: boolean;
  allowExecutableFiles?: boolean;
  roles?: RoleItem[];
  userRoles?: Record<string, string | string[]>;
  iceServers?: IceServerEntry[];
  directConnectionEnabled?: boolean;
  directIP?: string;
  directPort?: number | string;
  bannedUsers?: string[];
  kickedUsers?: Record<string, number>;
  plugins?: PluginItem[];
  discoverConfig?: DiscoverConfig;
  defaultRoleSettings?: DefaultRoleSettings;
  welcomeSettings?: WelcomeSettings;
  afkSettings?: AfkSettings;
  automodSettings?: Partial<AutomodConfig> | null;
  activeInvite?: ActiveInviteInfo;
  savedMembers?: MemberInputItem[] | Record<string, MemberInputItem>;
  [key: string]: unknown;
}

interface ProfileLike {
  id?: string;
  nickname?: string;
  avatar?: string | null;
  [key: string]: unknown;
}

export interface ServerSettingsModalProps {
  server: ServerLike | null | undefined;
  peers?: MemberInputItem[];
  profile?: ProfileLike | null;
  onClose: () => void;
  onSaved?: (updated: ServerLike & { id: string }) => unknown;
  onSave?: (updated: ServerLike & { id: string }) => unknown;
  sanitizedMembersList?: MemberInputItem[];
  servers?: ServerLike[];
  onLeave?: () => void;
  onRefreshServers?: () => unknown;
  onProfileChange?: (updated: unknown) => void;
}

const DEFAULT_DISCOVER_CONFIG: DiscoverConfig = {
  enabled: false,
  accessMode: "public",
  category: "General",
  description: "",
  tags: [],
  pendingRequests: [],
};

const DEFAULT_ROLE_SETTINGS: DefaultRoleSettings = { enabled: false, roleId: null };
const DEFAULT_WELCOME_SETTINGS: WelcomeSettings = { enabled: false, channelId: null, template: "" };
const DEFAULT_AFK_SETTINGS: AfkSettings = { channelId: null, timeout: 300 };
const DEFAULT_AUTOMOD_SETTINGS: Partial<AutomodConfig> | null = null;

function slugId(prefix: string, name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  return `${prefix}-${base || "nuevo"}-${Date.now().toString(36).slice(-4)}`;
}

export default function ServerSettingsModal({
  server,
  peers = [],
  profile,
  onClose,
  onSaved,
  onSave,
  sanitizedMembersList = [],
}: ServerSettingsModalProps) {
  const { t } = useTranslation();

  const serverWithCopy = useMemo<ServerLike | null>(() => {
    if (!server || !serverWithCopy) return null;
    const copy: ServerLike = { ...server };
    if (!copy.ownerId && copy.isOwner && profile?.id) {
      copy.ownerId = profile.id;
    }
    return copy;
  }, [server, profile?.id]);

  const hasAdvanced = checkPermission(serverWithCopy, profile?.id || "", "view_advanced_settings");
  const hasAdmin = checkPermission(serverWithCopy, profile?.id || "", "admin");

  const SECTIONS = useMemo(
    () => {
      const groupServer = t("serverSettings.groups.server", "Servidor");
      const groupCommunity = t("serverSettings.groups.community", "Comunidad");
      const groupAdvanced = t("serverSettings.groups.advanced", "Avanzado");

      const base = [
        {
          id: "overview",
          group: groupServer,
          label: t("serverSettings.tabs.overview"),
          icon: "settings",
          keywords: ["general", "servidor", "nombre", "icono", "banner", "eliminar"],
          features: [
            { id: "serverName", label: t("serverSettings.overview.serverName", "Nombre del Servidor"), keywords: ["nombre", "servidor", "titulo", "cambiar nombre"] },
            { id: "serverIcon", label: t("serverSettings.overview.serverIcon", "Icono del Servidor"), keywords: ["icono", "avatar", "imagen", "foto", "logo"] },
            { id: "serverBanner", label: t("serverSettings.overview.serverBanner", "Banner del Servidor"), keywords: ["banner", "fondo", "cabecera", "imagen"] },
            { id: "deleteServer", label: t("serverSettings.overview.deleteServer", "Eliminar Servidor definitivamente"), keywords: ["eliminar", "borrar", "destruir", "servidor"] },
          ],
        },
      ];

      if (hasAdvanced) {
        base.push({
          id: "channels",
          group: groupServer,
          label: t("serverSettings.tabs.channels"),
          icon: "tag",
          keywords: ["canales", "texto", "voz", "categorias", "chat"],
          features: [
            { id: "textChannels", label: t("serverSettings.channels.text", "Canales de texto"), keywords: ["texto", "chat", "mensajes", "crear canal"] },
            { id: "voiceChannels", label: t("serverSettings.channels.voice", "Canales de voz"), keywords: ["voz", "llamada", "lounges", "audio", "hablar"] },
            { id: "categories", label: t("serverSettings.channels.categories", "Categorías de canales"), keywords: ["categoria", "organizar", "reordenar", "grupos"] },
          ],
        });
      }

      if (hasAdvanced || hasAdmin) {
        const mrFeatures = [];
        if (hasAdmin) {
          mrFeatures.push(
            { id: "memberList", label: t("serverSettings.members.list", "Miembros sincronizados P2P"), keywords: ["miembros", "usuarios", "amigos", "personas", "lista"] },
            { id: "memberKickBan", label: t("serverSettings.members.kickBan", "Expulsar o banear miembros"), keywords: ["kick", "ban", "expulsar", "bloquear", "echar"] }
          );
        }
        if (hasAdvanced) {
          mrFeatures.push(
            { id: "roleList", label: t("serverSettings.roles.list", "Roles y jerarquía"), keywords: ["roles", "rangos", "jerarquia", "admin", "moderador"] },
            { id: "rolePermissions", label: t("serverSettings.roles.permissions", "Permisos de roles"), keywords: ["permisos", "privilegios", "seguridad", "expulsar"] }
          );
        }
        base.push({
          id: "membersAndRoles",
          group: groupCommunity,
          label:
            hasAdmin && hasAdvanced
              ? t("serverSettings.tabs.membersAndRoles", "Miembros y Roles")
              : hasAdmin
                ? t("serverSettings.tabs.members", "Miembros")
                : t("serverSettings.tabs.roles", "Roles"),
          icon: "group",
          keywords: ["miembros", "usuarios", "personas", "lista", "kick", "ban", "roles", "permisos", "rangos", "moderacion", "seguridad"],
          features: mrFeatures,
        });
      }

      if (hasAdmin) {
        base.push({
          id: "moderation",
          group: groupCommunity,
          label: t("serverSettings.tabs.moderation", "Moderación"),
          icon: "gavel",
          keywords: ["automod", "moderacion", "censura", "spam", "palabras", "filtro", "auditoria", "historial", "seguridad", "log", "registro"],
          features: [
            { id: "automodConfig", label: t("serverSettings.automod.title", "AutoMod"), keywords: ["automod", "censura", "spam", "palabras", "enlaces"] },
            { id: "auditLog", label: t("serverSettings.audit.log", "Registro de auditoría del servidor"), keywords: ["auditoria", "historial", "cambios", "seguridad", "log"] },
          ],
        });
      }

      const invFeatures = [
        { id: "roomCode", label: t("serverSettings.invite.roomCode", "Código de sala P2P (roomCode)"), keywords: ["codigo", "roomcode", "clave", "enlace"] },
        { id: "webInvite", label: t("serverSettings.invite.webInvite", "Enlace de invitación web"), keywords: ["invitacion", "link", "url", "unirse", "compartir"] },
      ];
      if (hasAdvanced) {
        invFeatures.push({
          id: "discoverSettings",
          label: "Publicar en Onicord Discover",
          keywords: ["discover", "publico", "explorar"],
        });
      }
      base.push({
        id: "invitesAndDiscover",
        group: groupCommunity,
        label: hasAdvanced
          ? t("serverSettings.tabs.invitesAndDiscover", "Acceso")
          : t("serverSettings.tabs.invites"),
        icon: "link",
        keywords: hasAdvanced
          ? ["invitaciones", "enlace", "link", "roomcode", "codigo", "descubrir", "discover", "comunidad", "publico", "aprobacion"]
          : ["invitaciones", "enlace", "link", "roomcode", "codigo"],
        features: invFeatures,
      });

      if (hasAdvanced) {
        base.push({
          id: "integrations",
          group: groupAdvanced,
          label: t("serverSettings.tabs.integrations", "Integraciones"),
          icon: "extension",
          keywords: ["complementos", "addons", "plugins", "juegos", "arcade", "isla", "webhooks", "api", "bots", "notificaciones", "discord", "http", "rss"],
          features: [
            { id: "serverPlugins", label: t("serverSettings.plugins.title", "Complementos activos en el servidor"), keywords: ["addons", "complementos", "servidor", "juegos", "arcade", "isla"] },
            { id: "incomingWebhooks", label: t("serverSettings.webhooks.incomingFeature", "Webhooks entrantes (API / Discord)"), keywords: ["webhook", "entrante", "api", "bot", "discord", "curl", "notificaciones"] },
            { id: "outgoingWebhooks", label: t("serverSettings.webhooks.outgoingFeature", "Webhooks salientes (Polling de feeds/APIs)"), keywords: ["saliente", "polling", "rss", "feed", "intervalo"] },
          ],
        });
      }

      const sysFeatures = [];
      if (hasAdvanced) {
        sysFeatures.push(
          { id: "p2pStatus", label: t("serverSettings.network.p2p", "Estado de red Hyperswarm DHT"), keywords: ["red", "p2p", "enjambre", "swarm", "dht", "peers", "conexiones"] },
          { id: "webrtcStats", label: t("serverSettings.network.webrtc", "Diagnóstico de canales WebRTC"), keywords: ["webrtc", "latencia", "ping", "paquetes"] }
        );
      }
      sysFeatures.push(
        { id: "storageStats", label: t("serverSettings.storage.stats", "Espacio en disco y mensajes"), keywords: ["almacenamiento", "disco", "archivos", "mensajes", "peso"] },
        { id: "clearStorage", label: t("serverSettings.storage.clear", "Limpiar caché de archivos locales"), keywords: ["limpiar", "borrar", "purgar", "optimizar"] }
      );
      base.push({
        id: "systemAndNetwork",
        group: groupAdvanced,
        label: hasAdvanced
          ? t("serverSettings.tabs.systemAndNetwork", "Sistema y Red")
          : t("serverSettings.tabs.storage", "Almacenamiento"),
        icon: hasAdvanced ? "dns" : "folder",
        keywords: hasAdvanced
          ? ["red", "p2p", "hyperswarm", "dht", "webrtc", "peers", "almacenamiento", "disco", "archivos", "mensajes", "peso", "limpiar"]
          : ["almacenamiento", "disco", "archivos", "mensajes", "peso", "limpiar"],
        features: sysFeatures,
      });

      return base;
    },
    [t, hasAdvanced, hasAdmin]
  );
  const [section, setSection] = useState("overview");
  const [membersRolesSubTab, setMembersRolesSubTab] = useState(() => (hasAdmin ? "members" : "roles"));
  const [moderationSubTab, setModerationSubTab] = useState("automod");
  const [invitesSubTab, setInvitesSubTab] = useState("invite");
  const [integrationsSubTab, setIntegrationsSubTab] = useState("plugins");
  const [systemSubTab, setSystemSubTab] = useState(() => (hasAdvanced ? "network" : "storage"));

  const handleSectionChange = (nextSection: string, featureId: string | null = null) => {
    setSection(nextSection);
    if (featureId === "memberList" || featureId === "memberKickBan") {
      setMembersRolesSubTab("members");
    } else if (featureId === "roleList" || featureId === "rolePermissions") {
      setMembersRolesSubTab("roles");
    } else if (featureId === "automodConfig") {
      setModerationSubTab("automod");
    } else if (featureId === "auditLog") {
      setModerationSubTab("audit");
    } else if (featureId === "roomCode" || featureId === "webInvite") {
      setInvitesSubTab("invite");
    } else if (featureId === "discoverSettings") {
      setInvitesSubTab("discover");
    } else if (featureId === "serverPlugins") {
      setIntegrationsSubTab("plugins");
    } else if (featureId === "incomingWebhooks" || featureId === "outgoingWebhooks") {
      setIntegrationsSubTab("webhooks");
    } else if (featureId === "p2pStatus" || featureId === "webrtcStats") {
      setSystemSubTab("network");
    } else if (featureId === "storageStats" || featureId === "clearStorage") {
      setSystemSubTab("storage");
    }
  };
  const [name, setName] = useState(server?.name ?? "");
  const [icon, setIcon] = useState(server?.icon ?? null);
  const [banner, setBanner] = useState(server?.banner ?? null);
  const [channels, setChannels] = useState(
    () => server?.channels?.map((c) => ({ ...c })) ?? [],
  );
  const [disableFlameSystem, setDisableFlameSystem] = useState(
    server?.disableFlameSystem ?? false,
  );
  const [groupByRoles, setGroupByRoles] = useState(
    server?.groupByRoles ?? false,
  );
  const [allowExecutableFiles, setAllowExecutableFiles] = useState(
    server?.allowExecutableFiles ?? false,
  );

  const [roles, setRoles] = useState(server?.roles ?? []);
  const [userRoles, setUserRoles] = useState(server?.userRoles ?? {});
  const [nuevoRoleName, setNuevoRoleName] = useState("");
  const [iceServers, setIceServers] = useState(server?.iceServers ?? []);
  const [directConnectionEnabled, setDirectConnectionEnabled] = useState(server?.directConnectionEnabled ?? false);
  const [directIP, setDirectIP] = useState(server?.directIP ?? "");
  const [directPort, setDirectPort] = useState(server?.directPort ?? 7777);
  const [bannedUsers, setBannedUsers] = useState(server?.bannedUsers ?? []);
  const [kickedUsers, setKickedUsers] = useState(server?.kickedUsers ?? {});
  const [serverPlugins, setServerPlugins] = useState(server?.plugins ?? []);
  const [discoverConfig, setDiscoverConfig] = useState(
    server?.discoverConfig ?? DEFAULT_DISCOVER_CONFIG
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [defaultRoleSettings, setDefaultRoleSettings] = useState<DefaultRoleSettings>(
    server?.defaultRoleSettings ?? DEFAULT_ROLE_SETTINGS
  );
  const [welcomeSettings, setWelcomeSettings] = useState<WelcomeSettings>(
    server?.welcomeSettings ?? DEFAULT_WELCOME_SETTINGS
  );
  const [afkSettings, setAfkSettings] = useState<AfkSettings>(
    server?.afkSettings ?? DEFAULT_AFK_SETTINGS
  );
  const [automodSettings, setAutomodSettings] = useState<Partial<AutomodConfig> | null>(
    server?.automodSettings ?? DEFAULT_AUTOMOD_SETTINGS
  );

  useEffect(() => {
    if (server) {
      setName(server.name || "");
      setIcon(server.icon ?? null);
      setBanner(server.banner ?? null);
      setChannels(server.channels?.map((c) => ({ ...c })) ?? []);
      setDisableFlameSystem(Boolean(server.disableFlameSystem));
      setGroupByRoles(Boolean(server.groupByRoles));
      setAllowExecutableFiles(Boolean(server.allowExecutableFiles));
      setRoles(server.roles ?? []);
      setUserRoles(server.userRoles ?? {});
      setIceServers(server.iceServers ?? []);
      setDirectConnectionEnabled(Boolean(server.directConnectionEnabled));
      setDirectIP(server.directIP ?? "");
      setDirectPort(server.directPort ?? 7777);
      setBannedUsers(server.bannedUsers ?? []);
      setKickedUsers(server.kickedUsers ?? {});
      setServerPlugins(server.plugins ?? []);
      setDefaultRoleSettings(server.defaultRoleSettings ?? DEFAULT_ROLE_SETTINGS);
      setWelcomeSettings(server.welcomeSettings ?? DEFAULT_WELCOME_SETTINGS);
      setAfkSettings(server.afkSettings ?? DEFAULT_AFK_SETTINGS);
      setAutomodSettings(server.automodSettings ?? DEFAULT_AUTOMOD_SETTINGS);
      setDiscoverConfig(server.discoverConfig ?? DEFAULT_DISCOVER_CONFIG);
    }
  }, [server?.id]);

  // Keep live moderation & pending knock state synced without overwriting unsaved form edits
  useEffect(() => {
    if (!server) return;
    if (Array.isArray(server.bannedUsers)) {
      setBannedUsers(server.bannedUsers);
    }
    if (server.kickedUsers && typeof server.kickedUsers === "object") {
      setKickedUsers(server.kickedUsers);
    }
    if (server.discoverConfig?.pendingRequests) {
      const pendingRequests = server.discoverConfig.pendingRequests;
      setDiscoverConfig((prev) =>
        prev ? { ...prev, pendingRequests } : prev
      );
    }
  }, [server?.bannedUsers, server?.kickedUsers, server?.discoverConfig?.pendingRequests]);

  useEffect(() => {
    if (!SECTIONS.some((s) => s.id === section)) {
      setSection("overview");
    }
  }, [SECTIONS, section]);

  useEffect(() => {
    if (!hasAdmin && membersRolesSubTab === "members") setMembersRolesSubTab("roles");
    if (!hasAdvanced && membersRolesSubTab === "roles") setMembersRolesSubTab("members");
    if (!hasAdvanced && invitesSubTab === "discover") setInvitesSubTab("invite");
    if (!hasAdvanced && systemSubTab === "network") setSystemSubTab("storage");
  }, [hasAdmin, hasAdvanced, membersRolesSubTab, invitesSubTab, systemSubTab]);

  const updateChannelById = (id: string, field: string, value: unknown) => {
    setChannels((prev) =>
      prev.map((c) => (c.id === id ? { ...c, [field]: value } : c)),
    );
  };

  const addChannel = (type: string, parentId: string | null = null) => {
    const isAfkType = type === "afk";
    const effectiveType = isAfkType ? "voice" : type;
    const defaultName =
      type === "category"
        ? t("serverSettings.channels.defaultCategoryName", "Category")
        : type === "text"
          ? t("serverSettings.channels.defaultTextChannelName", "General")
          : type === "forum"
            ? t("serverSettings.channels.defaultForumChannelName", "Foro")
            : type === "whiteboard"
              ? t("serverSettings.channels.defaultWhiteboardChannelName", "Pizarra")
              : isAfkType
                ? t("serverSettings.channels.defaultAfkChannelName", "AFK")
                : t("serverSettings.channels.defaultVoiceChannelName", "Voice Lounge");

    const newId = slugId(
      type === "category"
        ? "cat"
        : type === "text"
          ? "ch"
          : type === "forum"
            ? "forum"
            : type === "whiteboard"
              ? "board"
              : "voice",
      defaultName,
    );

    setChannels((prev) => [
      ...prev,
      {
        id: newId,
        type: effectiveType,
        name: defaultName,
        nsfw: false,
        isPrivate: false,
        allowedRoles: [],
        hasSpeakRestrictions: false,
        disallowedSpeakRoles: [],
        ...(parentId ? { parentId } : {}),
      },
    ]);

    if (isAfkType) {
      setAfkSettings((prev) => ({
        ...(prev || {}),
        channelId: newId,
        timeout: prev?.timeout || 300,
      }));
    }
  };

  const removeChannelById = (id: string) => {
    if (afkSettings?.channelId === id) {
      setAfkSettings((prev) => ({ ...prev, channelId: null }));
    }
    setChannels((prev) => {
      const toRemove = prev.find((c) => c.id === id);
      const next =
        toRemove?.type === "category" || String(id).startsWith("cat-")
          ? prev.filter((c) => c.id !== id && c.parentId !== id)
          : prev.filter((c) => c.id !== id);

      const isCatNode = (c: ChannelItem) =>
        c.type === "category" || String(c.id).startsWith("cat-");
      if (next.filter((c) => !isCatNode(c)).length < 1) {
        setError("At least one channel must remain");
        return prev;
      }
      setError(null);
      return next;
    });
  };

  const handleDragStart = (e: ReactDragEvent<HTMLElement>, type: string, id: string) => {
    e.dataTransfer.setData("dragType", type);
    e.dataTransfer.setData("dragId", id);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e: ReactDragEvent<HTMLElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const handleDropChannel = (e: ReactDragEvent<HTMLElement>, targetCatId: string | null, targetChannelId: string | null = null) => {
    e.preventDefault();
    e.stopPropagation();
    const type = e.dataTransfer.getData("dragType");
    const dragId = e.dataTransfer.getData("dragId");

    if (type !== "channel" || !dragId || dragId === targetChannelId) return;

    setChannels((prev) => {
      const copy = prev.map((c) => ({ ...c }));
      const dragIdx = copy.findIndex((c) => c.id === dragId);
      if (dragIdx === -1) return prev;

      const draggedItem = copy[dragIdx];
      draggedItem.parentId = targetCatId || null;

      copy.splice(dragIdx, 1);

      if (targetChannelId) {
        const dropIdx = copy.findIndex((c) => c.id === targetChannelId);
        if (dropIdx !== -1) {
          copy.splice(dropIdx, 0, draggedItem);
          return copy;
        }
      }
      copy.push(draggedItem);
      return copy;
    });
  };

  const handleDropCategory = (e: ReactDragEvent<HTMLElement>, targetCatId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const type = e.dataTransfer.getData("dragType");
    const dragId = e.dataTransfer.getData("dragId");

    if (type === "channel") {
      return handleDropChannel(e, targetCatId, null);
    }

    if (type !== "category" || !dragId || dragId === targetCatId) return;

    setChannels((prev) => {
      const copy = prev.map((c) => ({ ...c }));
      const dragIdx = copy.findIndex((c) => c.id === dragId);
      const dropIdx = copy.findIndex((c) => c.id === targetCatId);
      if (dragIdx === -1 || dropIdx === -1) return prev;

      const draggedItem = copy.splice(dragIdx, 1)[0];
      copy.splice(dropIdx, 0, draggedItem);
      return copy;
    });
  };

  const handleRoleDragStart = (e: ReactDragEvent<HTMLElement>, type: string, roleId: string) => {
    e.dataTransfer.setData("dragType", type);
    e.dataTransfer.setData("dragId", roleId);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleRoleDrop = (e: ReactDragEvent<HTMLElement>, targetRoleId: string | null = null) => {
    e.preventDefault();
    e.stopPropagation();
    const type = e.dataTransfer.getData("dragType");
    const dragId = e.dataTransfer.getData("dragId");

    if (type !== "role" || !dragId || dragId === targetRoleId) return;

    setRoles((prev) => {
      const copy = [...prev];
      const dragIdx = copy.findIndex((r) => r.id === dragId);
      if (dragIdx === -1) return prev;

      const draggedItem = copy[dragIdx];
      copy.splice(dragIdx, 1);

      if (targetRoleId) {
        const dropIdx = copy.findIndex((r) => r.id === targetRoleId);
        if (dropIdx !== -1) {
          copy.splice(dropIdx, 0, draggedItem);
          return copy;
        }
      }
      copy.push(draggedItem);
      return copy;
    });
  };

  const handleAddRole = () => {
    if (!nuevoRoleName.trim()) return;
    const id = `role-${crypto.randomUUID().slice(0, 8)}`;
    setRoles([
      ...roles,
      {
        id,
        name: nuevoRoleName.trim(),
        color: "#ca9ee6",
        permissions: {
          admin: false,
          send_messages: true,
          connect_voice: true,
          share_video: true,
          move_members: false,
          view_advanced_settings: false,
        },
      },
    ]);
    setNuevoRoleName("");
  };

  const handleUpdateRole = (id: string, field: string, value: unknown) => {
    setRoles(roles.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const handleRemoveRole = (id: string) => {
    setRoles(roles.filter((r) => r.id !== id));
    const copiaUserRoles: Record<string, string | string[]> = { ...userRoles };
    Object.keys(copiaUserRoles).forEach((uid) => {
      const entry = copiaUserRoles[uid];
      if (Array.isArray(entry)) {
        const nextEntry = entry.filter((rId) => rId !== id);
        if (nextEntry.length === 0) delete copiaUserRoles[uid];
        else copiaUserRoles[uid] = nextEntry;
      } else if (entry === id) {
        delete copiaUserRoles[uid];
      }
    });
    setUserRoles(copiaUserRoles);
  };

  const handleAssignRole = (userId: string, roleId: string) => {
    if (!roleId) return;
    setUserRoles((prev) => {
      const next: Record<string, string | string[]> = { ...prev };
      const existing = next[userId];
      const currentRoles = Array.isArray(existing)
        ? existing
        : existing
          ? [existing]
          : [];

      if (!currentRoles.includes(roleId)) {
        next[userId] = [...currentRoles, roleId];
      }
      return next;
    });
  };

  const handleRemoveUserRole = (userId: string, roleId: string) => {
    setUserRoles((prev) => {
      const next: Record<string, string | string[]> = { ...prev };
      const existing = next[userId];
      const currentRoles = Array.isArray(existing)
        ? existing
        : existing
          ? [existing]
          : [];

      const filtered = currentRoles.filter((id) => id !== roleId);
      if (filtered.length === 0) {
        delete next[userId];
      } else {
        next[userId] = filtered;
      }
      return next;
    });
  };

  const copyCode = async () => {
    if (!server) return;
    const activeInv = server?.activeInvite;
    const isActiveManaged = Boolean(
      activeInv &&
      !activeInv.revoked &&
      activeInv.inviteSecret &&
      (!activeInv.expiresAt || Date.now() < Number(activeInv.expiresAt))
    );
    const targetUrl = isActiveManaged && activeInv?.inviteSecret
      ? getWebInviteUrl(server.roomCode || "", server.name || "", activeInv.inviteSecret, { isManagedInvite: true })
      : getWebInviteUrl(server.roomCode || "", server.name || "", server.roomSecret);
    await copyTextToClipboard(targetUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleSave = async () => {
    if (!serverWithCopy?.id || !window.electronAPI?.updateServerSettings) return;
    if (!name.trim()) {
      setError("Name is required");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await window.electronAPI.updateServerSettings(serverWithCopy.id, {
        name: name.trim(),
        icon,
        banner,
        roles: roles.map((r, idx) => ({ ...r, position: idx })),
        userRoles,
        disableFlameSystem,
        groupByRoles,
        allowExecutableFiles,
        iceServers,
        directConnectionEnabled,
        directIP,
        directPort: Number(directPort) || 7777,
        bannedUsers,
        kickedUsers,
        plugins: serverPlugins,
        discoverConfig,
        defaultRoleSettings,
        welcomeSettings,
        afkSettings,
        automodSettings,
        ownerId: serverWithCopy.ownerId,
        channels: channels.map((c) => {
          const isCat =
            c.type === "category" || String(c.id).startsWith("cat-");
          return {
            id: c.id,
            type: isCat ? "category" : c.type,
            name:
              c.name.trim() ||
              (isCat
                ? "Category"
                : c.type === "text"
                  ? "general"
                  : c.type === "forum"
                    ? "foro"
                    : c.type === "whiteboard"
                      ? "pizarra"
                      : "voice"),
            parentId: c.parentId || null,
            isPrivate: Boolean(c.isPrivate),
            allowedRoles: Array.isArray(c.allowedRoles) ? c.allowedRoles : [],
            hasSpeakRestrictions: Boolean(c.hasSpeakRestrictions),
            disallowedSpeakRoles: Array.isArray(c.disallowedSpeakRoles) ? c.disallowedSpeakRoles : [],
            nsfw: Boolean(c.nsfw),
          };
        }),
      });
      const notifySave = onSaved || onSave;
      notifySave?.(updated as unknown as ServerLike & { id: string });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const hasUnsavedChanges = useMemo(() => {
    if (!server) return false;
    if (name !== (server.name || "")) return true;
    if ((icon ?? null) !== (server.icon ?? null)) return true;
    if ((banner ?? null) !== (server.banner ?? null)) return true;
    if (Boolean(disableFlameSystem) !== Boolean(server.disableFlameSystem)) return true;
    if (Boolean(groupByRoles) !== Boolean(server.groupByRoles)) return true;
    if (Boolean(allowExecutableFiles) !== Boolean(server.allowExecutableFiles)) return true;
    if (Boolean(directConnectionEnabled) !== Boolean(server.directConnectionEnabled)) return true;
    if ((directIP ?? "") !== (server.directIP ?? "")) return true;
    if (Number(directPort || 7777) !== Number(server.directPort || 7777)) return true;
    if (JSON.stringify(channels) !== JSON.stringify(server.channels ?? [])) return true;
    if (JSON.stringify(roles) !== JSON.stringify(server.roles ?? [])) return true;
    if (JSON.stringify(userRoles) !== JSON.stringify(server.userRoles ?? {})) return true;
    if (JSON.stringify(iceServers) !== JSON.stringify(server.iceServers ?? [])) return true;
    if (JSON.stringify(bannedUsers) !== JSON.stringify(server.bannedUsers ?? [])) return true;
    if (JSON.stringify(kickedUsers) !== JSON.stringify(server.kickedUsers ?? {})) return true;
    if (JSON.stringify(serverPlugins) !== JSON.stringify(server.plugins ?? [])) return true;
    if (JSON.stringify(discoverConfig) !== JSON.stringify(server.discoverConfig ?? DEFAULT_DISCOVER_CONFIG)) return true;
    if (JSON.stringify(defaultRoleSettings) !== JSON.stringify(server.defaultRoleSettings ?? DEFAULT_ROLE_SETTINGS)) return true;
    if (JSON.stringify(welcomeSettings) !== JSON.stringify(server.welcomeSettings ?? DEFAULT_WELCOME_SETTINGS)) return true;
    if (JSON.stringify(afkSettings) !== JSON.stringify(server.afkSettings ?? DEFAULT_AFK_SETTINGS)) return true;
    if (JSON.stringify(automodSettings) !== JSON.stringify(server.automodSettings ?? DEFAULT_AUTOMOD_SETTINGS)) return true;
    return false;
  }, [
    server,
    name,
    icon,
    banner,
    disableFlameSystem,
    groupByRoles,
    allowExecutableFiles,
    directConnectionEnabled,
    directIP,
    directPort,
    channels,
    roles,
    userRoles,
    iceServers,
    bannedUsers,
    kickedUsers,
    serverPlugins,
    discoverConfig,
    defaultRoleSettings,
    welcomeSettings,
    afkSettings,
    automodSettings,
  ]);

  const renderFooter = () => {
    if (!hasAdvanced || !hasUnsavedChanges) return null;
    return (
      <>
        <ModalButton key="btn-cancel" variant="secondary" onClick={onClose} disabled={busy}>
          {t("common.cancel")}
        </ModalButton>
        <ModalButton key="btn-save" variant="primary" disabled={busy} onClick={handleSave}>
          {busy ? t("common.saving") : t("common.save")}
        </ModalButton>
      </>
    );
  };

  const todosLosMiembros = useMemo(() => {
    const memberMap = new Map<string, MemberItem>();

    // 1. Incorporate persisted historical members so offline users remain visible
    const saved = server?.savedMembers || serverWithCopy?.savedMembers;
    const savedRecord =
      !Array.isArray(saved) && typeof saved === "object" && saved !== null
        ? (saved as Record<string, MemberItem>)
        : null;
    const savedList: MemberInputItem[] = Array.isArray(saved)
      ? saved
      : savedRecord
      ? Object.values(savedRecord)
      : [];

    for (const m of savedList) {
      const id = m?.id || m?.userId;
      if (!id) continue;
      memberMap.set(id, {
        id,
        nickname: m.nickname || m.name || "Usuario",
        avatar: m.avatar || null,
        customStatus: m.customStatus || null,
        joinedAt: m.joinedAt || null,
      });
    }

    // 2. Integrate sanitized members list from RoomView if provided
    for (const m of sanitizedMembersList || []) {
      const id = m?.id || m?.userId || m?.peerId;
      if (!id) continue;
      const prev: Partial<MemberItem> = memberMap.get(id) || {};
      memberMap.set(id, {
        ...prev,
        ...m,
        id,
        nickname: m.nickname || prev.nickname || "Usuario",
        avatar: m.avatar || prev.avatar || null,
      });
    }

    // 3. Integrate real-time connected peers
    for (const p of peers || []) {
      const id = p?.userId || p?.id || p?.peerId;
      if (!id) continue;
      const prev: Partial<MemberItem> = memberMap.get(id) || {};
      const savedInfo =
        (p.userId && savedRecord?.[p.userId]) ||
        savedRecord?.[id];
      memberMap.set(id, {
        ...prev,
        ...p,
        id,
        nickname: savedInfo?.nickname || prev.nickname || p.nickname || "Usuario",
        avatar: savedInfo?.avatar !== undefined ? savedInfo.avatar : (prev.avatar || p.avatar || null),
      });
    }

    // 4. Integrate local user profile
    if (profile?.id) {
      const effective = getEffectiveProfile(profile, server?.roomCode || server?.id) as {
        nickname?: string;
        avatar?: string | null;
      } | null;
      const prev: Partial<MemberItem> = memberMap.get(profile.id) || {};
      memberMap.set(profile.id, {
        ...prev,
        id: profile.id,
        nickname: effective?.nickname || profile.nickname || prev.nickname || t("common.you", "Tú"),
        avatar: effective?.avatar ?? profile.avatar ?? prev.avatar ?? null,
      });
    }

    // 5. Ensure room owner presence if configured
    const ownerId = serverWithCopy?.ownerId || server?.ownerId;
    if (ownerId && !memberMap.has(ownerId)) {
      memberMap.set(ownerId, {
        id: ownerId,
        nickname: "Propietario",
        avatar: null,
      });
    }

    return Array.from(memberMap.values());
  }, [
    server?.savedMembers,
    serverWithCopy?.savedMembers,
    serverWithCopy?.ownerId,
    server?.ownerId,
    sanitizedMembersList,
    peers,
    profile,
    t,
  ]);

  if (!server || !serverWithCopy) return null;

  return (
    <ModalShell
      title={t("serverSettings.title", "Server")}
      subtitle={server.name}
      sections={SECTIONS}
      activeSection={section}
      onSectionChange={handleSectionChange}
      onClose={onClose}
      footer={renderFooter()}
    >
      <Suspense
        fallback={
          <div className="space-y-4 py-2">
            <div className="h-24 rounded-onicord-inner onicord-skeleton-breath" />
            <div className="h-36 rounded-onicord-inner onicord-skeleton-breath onicord-skeleton-stagger-2" />
          </div>
        }
      >
      {section === "overview" && (
        <ServerOverviewTab
          name={name}
          setName={setName}
          icon={icon}
          setIcon={setIcon}
          banner={banner}
          setBanner={setBanner}
          setError={setError}
          disableFlameSystem={disableFlameSystem}
          setDisableFlameSystem={setDisableFlameSystem}
          groupByRoles={groupByRoles}
          setGroupByRoles={setGroupByRoles}
          allowExecutableFiles={allowExecutableFiles}
          setAllowExecutableFiles={setAllowExecutableFiles}
          readOnly={!hasAdvanced}
          channels={channels}
          server={server}
          welcomeSettings={welcomeSettings}
          setWelcomeSettings={setWelcomeSettings}
          afkSettings={afkSettings}
        />
      )}

      {section === "channels" && (
        <ServerChannelsTab
          channels={channels}
          roles={roles}
          updateChannelById={updateChannelById}
          removeChannelById={removeChannelById}
          addChannel={addChannel}
          handleDragStart={handleDragStart}
          handleDragOver={handleDragOver}
          handleDropChannel={handleDropChannel}
          handleDropCategory={handleDropCategory}
          afkSettings={afkSettings}
          setAfkSettings={setAfkSettings}
          readOnly={!hasAdvanced}
        />
      )}

      {section === "membersAndRoles" && (hasAdmin || hasAdvanced) && (
        <div className="space-y-4">
          {hasAdmin && hasAdvanced && (
            <div className="onicord-settings-row flex-col items-stretch gap-2.5">
              <SegmentedControl
                role="tablist"
                playSound
                value={membersRolesSubTab}
                onChange={(val) => {
                  if (val !== undefined) setMembersRolesSubTab(String(val));
                }}
                options={[
                  { value: "members", label: t("serverSettings.tabs.members", "Miembros") },
                  { value: "roles", label: t("serverSettings.tabs.roles", "Roles") },
                ]}
              />
            </div>
          )}
          {(!hasAdvanced || (hasAdmin && membersRolesSubTab === "members")) ? (
            <ServerMembersTab
              server={serverWithCopy}
              roles={roles}
              todosLosMiembros={todosLosMiembros}
              userRoles={userRoles}
              handleAssignRole={handleAssignRole}
              handleRemoveUserRole={handleRemoveUserRole}
              profile={profile}
              bannedUsers={bannedUsers}
              setBannedUsers={setBannedUsers}
              kickedUsers={kickedUsers}
              setKickedUsers={setKickedUsers}
              onUpdateServer={(updated) => (onSave || onSaved)?.(updated as ServerLike & { id: string })}
            />
          ) : (
            <ServerRolesTab
              nuevoRoleName={nuevoRoleName}
              setNuevoRoleName={setNuevoRoleName}
              handleAddRole={handleAddRole}
              roles={roles}
              handleRoleDragStart={handleRoleDragStart}
              handleDragOver={handleDragOver}
              handleRoleDrop={handleRoleDrop}
              handleUpdateRole={handleUpdateRole}
              handleRemoveRole={handleRemoveRole}
              todosLosMiembros={todosLosMiembros}
              userRoles={userRoles}
              handleAssignRole={handleAssignRole}
              handleRemoveUserRole={handleRemoveUserRole}
              profile={profile}
              ownerId={serverWithCopy?.ownerId}
              hasAdmin={hasAdmin}
              defaultRoleSettings={defaultRoleSettings}
              setDefaultRoleSettings={setDefaultRoleSettings}
            />
          )}
        </div>
      )}

      {section === "moderation" && hasAdmin && (
        <div className="space-y-4">
          <div className="onicord-settings-row flex-col items-stretch gap-2.5">
            <SegmentedControl
              role="tablist"
              playSound
              value={moderationSubTab}
              onChange={(val) => {
                if (val !== undefined) setModerationSubTab(String(val));
              }}
              options={[
                { value: "automod", label: t("serverSettings.tabs.automod", "AutoMod") },
                { value: "audit", label: t("serverSettings.tabs.audit", "Auditoría") },
              ]}
            />
          </div>
          {moderationSubTab === "automod" ? (
            <ServerAutomodTab
              automodSettings={automodSettings}
              setAutomodSettings={setAutomodSettings as React.Dispatch<React.SetStateAction<AutomodConfig>>}
              roles={roles}
              channels={channels}
            />
          ) : (
            <ServerAuditTab
              server={serverWithCopy}
              profile={profile}
            />
          )}
        </div>
      )}

      {section === "invitesAndDiscover" && (
        <div className="space-y-4">
          {hasAdvanced && (
            <div className="onicord-settings-row flex-col items-stretch gap-2.5">
              <SegmentedControl
                role="tablist"
                playSound
                value={invitesSubTab}
                onChange={(val) => {
                  if (val !== undefined) setInvitesSubTab(String(val));
                }}
                options={[
                  { value: "invite", label: t("serverSettings.tabs.invites", "Invitaciones") },
                  { value: "discover", label: t("serverSettings.tabs.discover", "Descubrimiento") },
                ]}
              />
            </div>
          )}
          {(!hasAdvanced || invitesSubTab === "invite") ? (
            <ServerInviteTab
              server={server}
              copyCode={copyCode}
              copied={copied}
              canManageInvites={Boolean(serverWithCopy?.isOwner || hasAdmin)}
              onServerUpdated={(updated) => (onSaved || onSave)?.(updated as ServerLike & { id: string })}
            />
          ) : (
            <ServerDiscoverTab
              server={serverWithCopy}
              profile={profile}
              peers={peers}
              discoverConfig={discoverConfig}
              setDiscoverConfig={setDiscoverConfig}
            />
          )}
        </div>
      )}

      {section === "integrations" && hasAdvanced && (
        <div className="space-y-4">
          <div className="onicord-settings-row flex-col items-stretch gap-2.5">
            <SegmentedControl
              role="tablist"
              playSound
              value={integrationsSubTab}
              onChange={(val) => {
                if (val !== undefined) setIntegrationsSubTab(String(val));
              }}
              options={[
                { value: "plugins", label: t("serverSettings.tabs.plugins", "Complementos") },
                { value: "webhooks", label: t("serverSettings.tabs.webhooks", "Webhooks") },
              ]}
            />
          </div>
          {integrationsSubTab === "plugins" ? (
            <ServerPluginsTab
              server={{ ...(serverWithCopy || {}), plugins: serverPlugins }}
              onUpdateServer={(updated: unknown) => {
                const srv = updated as ServerLike & { id: string };
                setServerPlugins(srv.plugins || []);
                (onSaved || onSave)?.(srv);
              }}
              onCloseSettings={onClose}
            />
          ) : (
            <ServerWebhooksTab
              server={serverWithCopy}
              onUpdateServer={(updated) => onSaved?.(updated as ServerLike & { id: string })}
              profile={profile}
            />
          )}
        </div>
      )}

      {section === "systemAndNetwork" && (
        <div className="space-y-4">
          {hasAdvanced && (
            <div className="onicord-settings-row flex-col items-stretch gap-2.5">
              <SegmentedControl
                role="tablist"
                playSound
                value={systemSubTab}
                onChange={(val) => {
                  if (val !== undefined) setSystemSubTab(String(val));
                }}
                options={[
                  { value: "network", label: t("serverSettings.tabs.network", "Red") },
                  { value: "storage", label: t("serverSettings.tabs.storage", "Almacenamiento") },
                ]}
              />
            </div>
          )}
          {(hasAdvanced && systemSubTab === "network") ? (
            <ServerNetworkTab
              iceServers={iceServers}
              setIceServers={setIceServers}
              directConnectionEnabled={directConnectionEnabled}
              setDirectConnectionEnabled={setDirectConnectionEnabled}
              directIP={directIP}
              setDirectIP={setDirectIP}
              directPort={directPort}
              setDirectPort={setDirectPort}
              roomCode={server.roomCode}
            />
          ) : (
            <ServerStorageTab
              server={server}
            />
          )}
        </div>
      )}
      </Suspense>
      
      {error && (
        <p className="onicord-error-banner mt-3 animate-fade-in">{error}</p>
      )}
    </ModalShell>
  );
}

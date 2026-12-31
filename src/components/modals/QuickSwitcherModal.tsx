import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import Text from "../ui/Text";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { useAnimatedMount } from "../../hooks/useAnimatedMount";
import { soundEngine } from "../../lib/soundEngine";
import { cn } from "../../lib/cn";
import { buildSettingsSections } from "../../lib/settingsSearchCatalog";
import {
  buildQuickSwitcherGroups,
  loadQuickSwitcherRecents,
  recordQuickSwitcherRecent,
} from "../../lib/quickSwitcherSearch";
import { useAiCopilotStore } from "../../stores/useAiCopilotStore";

interface QuickSwitcherChannel {
  id?: string;
  name?: string;
  type?: string;
}

interface QuickSwitcherServer {
  id?: string;
  name?: string;
  roomCode?: string;
  channels?: QuickSwitcherChannel[];
  savedMembers?: Record<string, Record<string, unknown>>;
}

interface QuickSwitcherPeer {
  id?: string;
  userId?: string;
  peerId?: string | null;
  nickname?: string | null;
  displayName?: string;
  username?: string;
  name?: string;
}

interface QuickSwitcherItem {
  id: string;
  category: string;
  icon: string;
  label: string;
  hint: string;
  keywords: string[];
  priority?: number;
  serverId?: string;
  action?: () => void;
  [key: string]: unknown;
}

interface QuickSwitcherGroup {
  id: string;
  label: string;
  items: QuickSwitcherItem[];
}

export interface QuickSwitcherModalProps {
  isOpen: boolean;
  onClose?: () => void;
  servers?: QuickSwitcherServer[];
  activeServerId?: string | null;
  activeServer?: QuickSwitcherServer | null;
  isInRoom?: boolean;
  peers?: QuickSwitcherPeer[];
  profile?: { id?: string } | null;
  onSelectServer?: (serverId: string) => void;
  onGoHome?: () => void;
  onOpenDiscover?: () => void;
  onOpenSettings?: (section: string, options?: { featureId?: string }) => void;
  onOpenServerSettings?: () => void;
}

export default function QuickSwitcherModal({
  isOpen,
  onClose,
  servers = [],
  activeServerId = null,
  activeServer = null,
  isInRoom = false,
  peers = [],
  profile = null,
  onSelectServer,
  onGoHome,
  onOpenDiscover,
  onOpenSettings,
  onOpenServerSettings,
}: QuickSwitcherModalProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const { shouldRender, isAnimatingOut } = useAnimatedMount(isOpen, 140);

  useFocusTrap(dialogRef, { isOpen, onClose });

  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setSelectedIndex(0);
    setRecentIds(loadQuickSwitcherRecents());
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [isOpen]);

  const allItems = useMemo<QuickSwitcherItem[]>(() => {
    const list: QuickSwitcherItem[] = [
      {
        id: "nav:dashboard",
        category: "actions",
        icon: "dashboard",
        label: t("quickSwitcher.dashboard", "Dashboard"),
        hint: t("quickSwitcher.navigation", "Navegación"),
        keywords: ["home", "inicio", "dashboard", "panel"],
        action: () => onGoHome?.(),
      },
      {
        id: "nav:discover",
        category: "actions",
        icon: "explore",
        label: t("quickSwitcher.discover", "Descubrir servidores"),
        hint: t("quickSwitcher.navigation", "Navegación"),
        keywords: ["discover", "descubrir", "explorar", "comunidad", "servidores"],
        action: () => onOpenDiscover?.(),
      },
      {
        id: "nav:settings",
        category: "actions",
        icon: "settings",
        label: t("quickSwitcher.settings", "Configuración de la App"),
        hint: t("quickSwitcher.action", "Acción"),
        keywords: ["ajustes", "settings", "preferencias", "configuracion"],
        action: () => onOpenSettings?.("general"),
      },
    ];

    // Room-only actions (hidden completely when in Home / Dashboard)
    if (isInRoom && activeServer) {
      list.push({
        id: "room:pinned",
        category: "room",
        icon: "push_pin",
        label: t("quickSwitcher.openPinned", "Mensajes fijados"),
        hint: activeServer.name || t("quickSwitcher.roomGroup", "Sala actual"),
        keywords: ["fijados", "anclados", "pinned", "pins", "mensajes fijados"],
        priority: 6,
        action: () => {
          window.dispatchEvent(new CustomEvent("onicord:open-pinned-modal"));
        },
      });

      const aiEnabled = Boolean(useAiCopilotStore.getState().config?.enabled);
      list.push({
        id: "room:ai-copilot",
        category: "room",
        icon: "auto_awesome",
        label: t("quickSwitcher.openAgent", "Onicord Agent"),
        hint: aiEnabled
          ? activeServer.name || t("quickSwitcher.roomGroup", "Sala actual")
          : t("quickSwitcher.configureAgent", "Configurar en Ajustes"),
        keywords: ["agent", "onicord agent", "ia", "ai", "copiloto", "copilot", "asistente"],
        priority: 6,
        action: () => {
          const state = useAiCopilotStore.getState();
          if (state.config?.enabled) {
            state.setOpen(true);
          } else {
            onOpenSettings?.("aiCopilot", { featureId: "aiEnable" });
          }
        },
      });

      const serverId = activeServer.id;
      if (onOpenServerSettings && serverId) {
        list.push({
          id: `room:server-settings:${serverId}`,
          category: "room",
          icon: "tune",
          label: t("quickSwitcher.serverSettings", "Ajustes del servidor"),
          hint: activeServer.name || t("quickSwitcher.roomGroup", "Sala actual"),
          keywords: ["servidor", "ajustes del servidor", "roles", "canales", "moderacion"],
          priority: 4,
          serverId,
          action: () => onOpenServerSettings(),
        });
      }
    }

    // DMs: active server peers + savedMembers (deduplicated, excluding self)
    if (isInRoom && activeServer) {
      const seenUserIds = new Set<string>();
      const myId = profile?.id ? String(profile.id) : null;
      const candidates: Array<{ user: QuickSwitcherPeer; isOnline: boolean }> = [];

      if (Array.isArray(peers)) {
        for (const p of peers) candidates.push({ user: p, isOnline: true });
      }
      if (activeServer.savedMembers && typeof activeServer.savedMembers === "object") {
        for (const [idKey, member] of Object.entries(activeServer.savedMembers)) {
          if (member && typeof member === "object") {
            candidates.push({ user: { id: idKey, ...member }, isOnline: false });
          }
        }
      }

      for (const { user, isOnline } of candidates) {
        const uid = user?.id || user?.userId || user?.peerId;
        if (!uid) continue;
        const uidStr = String(uid);
        if (myId && uidStr === myId) continue;
        if (seenUserIds.has(uidStr)) continue;
        seenUserIds.add(uidStr);

        const displayName =
          user.nickname || user.displayName || user.username || user.name || uidStr;
        list.push({
          id: `dm:${activeServer.id}:${uidStr}`,
          category: "dm",
          icon: "chat_bubble",
          label: displayName,
          hint: isOnline
            ? t("quickSwitcher.dmOnline", "Mensaje directo · En línea")
            : t("quickSwitcher.dmUser", "Mensaje directo"),
          keywords: [
            "dm",
            "privado",
            "mensaje privado",
            "chat",
            user.username || "",
            user.nickname || "",
          ].filter(Boolean),
          serverId: activeServer.id,
          priority: isOnline ? 3 : 0,
          action: () => {
            window.dispatchEvent(
              new CustomEvent("onicord:open-dm", {
                detail: { user, userId: uidStr },
              }),
            );
          },
        });
      }
    }

    // Servers and channels
    for (const server of servers) {
      if (!server?.id) continue;
      const serverId = server.id;
      list.push({
        id: `server:${serverId}`,
        category: "navigation",
        icon: "dns",
        label: server.name || server.roomCode || serverId,
        hint:
          serverId === activeServerId
            ? t("quickSwitcher.currentServer", "Servidor actual")
            : t("quickSwitcher.server", "Servidor"),
        keywords: ["servidor", "server", server.roomCode || ""].filter(Boolean),
        serverId,
        action: () => onSelectServer?.(serverId),
      });

      const channels = Array.isArray(server.channels) ? server.channels : [];
      for (const ch of channels) {
        if (!ch?.id) continue;
        const chId = ch.id;
        const isVoice = ch.type === "voice";
        const isForum = ch.type === "forum";
        const isWhiteboard = ch.type === "whiteboard";
        const icon = isVoice
          ? "volume_up"
          : isForum
            ? "forum"
            : isWhiteboard
              ? "draw"
              : "tag";
        list.push({
          id: `channel:${serverId}:${chId}`,
          category: "navigation",
          icon,
          label: ch.name || chId,
          hint: server.name || t("quickSwitcher.channel", "Canal"),
          keywords: [isVoice ? "voz" : isForum ? "foro" : isWhiteboard ? "pizarra" : "texto", "canal"],
          serverId,
          action: () => {
            onSelectServer?.(serverId);
            setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent("onicord:select-channel", {
                  detail: { serverId, channelId: chId, type: ch.type },
                }),
              );
            }, 60);
          },
        });
      }
    }

    // App Settings sections & specific features (from shared catalog)
    const settingSections = buildSettingsSections(t);
    for (const section of settingSections) {
      list.push({
        id: `setting-section:${section.id}`,
        category: "settings",
        icon: section.icon || "settings",
        label: section.label,
        hint: t("quickSwitcher.settingsHint", "Ajustes"),
        keywords: Array.isArray(section.keywords) ? section.keywords : [],
        action: () => onOpenSettings?.(section.id),
      });

      const features = Array.isArray(section.features) ? section.features : [];
      for (const feat of features) {
        list.push({
          id: `setting-feature:${section.id}:${feat.id}`,
          category: "settings",
          icon: section.icon || "tune",
          label: feat.label,
          hint: section.label,
          keywords: [
            ...(Array.isArray(feat.keywords) ? feat.keywords : []),
            ...(Array.isArray(section.keywords) ? section.keywords : []),
          ],
          action: () => onOpenSettings?.(section.id, { featureId: feat.id }),
        });
      }
    }

    return list;
  }, [
    servers,
    activeServerId,
    activeServer,
    isInRoom,
    peers,
    profile?.id,
    onGoHome,
    onOpenDiscover,
    onOpenSettings,
    onOpenServerSettings,
    onSelectServer,
    t,
  ]);

  const groupLabels = useMemo(
    () => ({
      recents: t("quickSwitcher.groups.recents", "Recientes"),
      room: t("quickSwitcher.groups.room", "Sala actual"),
      dm: t("quickSwitcher.groups.dm", "Mensajes directos"),
      navigation: t("quickSwitcher.groups.navigation", "Canales y servidores"),
      settings: t("quickSwitcher.groups.settings", "Configuración"),
      actions: t("quickSwitcher.groups.actions", "Acciones"),
    }),
    [t],
  );

  const { groups, flatItems } = useMemo(
    () =>
      buildQuickSwitcherGroups(allItems, {
        query,
        activeServerId,
        recentIds,
        groupLabels,
        maxResults: 32,
      }) as unknown as { groups: QuickSwitcherGroup[]; flatItems: QuickSwitcherItem[] },
    [allItems, query, activeServerId, recentIds, groupLabels],
  );

  useEffect(() => {
    setSelectedIndex((prev) =>
      flatItems.length === 0 ? 0 : Math.min(prev, flatItems.length - 1),
    );
  }, [flatItems.length]);

  useEffect(() => {
    const el = optionRefs.current[selectedIndex];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex, flatItems]);

  if (!shouldRender) return null;

  const handleSelectItem = (item: QuickSwitcherItem | undefined) => {
    if (!item) return;
    soundEngine.playNav?.("select");
    recordQuickSwitcherRecent(item.id);
    onClose?.();
    item.action?.();
  };

  const handleInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (flatItems.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % flatItems.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (flatItems.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      handleSelectItem(flatItems[selectedIndex]);
    }
  };

  let runningIndex = 0;

  return createPortal(
    <div
      className={cn(
        "onicord-modal-backdrop !items-start pt-[12vh] px-4",
        isAnimatingOut && "onicord-animate-backdrop-out",
      )}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("quickSwitcher.title", "Selector rápido")}
        className={cn(
          "onicord-modal-card z-modal-card !w-full !max-w-lg !p-0 overflow-hidden",
          isAnimatingOut && "onicord-animate-modal-out",
        )}
      >
        {/* Search header */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-onicord-border-subtle bg-onicord-base/40">
          <MaterialIcon name="search" size={18} className="text-onicord-muted shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder={t(
              "quickSwitcher.placeholder",
              "Buscar canales, DMs, ajustes o acciones...",
            )}
            aria-label={t(
              "quickSwitcher.placeholder",
              "Buscar canales, DMs, ajustes o acciones...",
            )}
            className="w-full bg-transparent text-sm text-onicord-text placeholder:text-onicord-faded outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-onicord-chip bg-onicord-overlay border border-onicord-border-subtle text-2xs font-mono font-tabular text-onicord-muted shrink-0">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close", "Cerrar")}
            className="onicord-icon-btn-sm shrink-0"
          >
            <MaterialIcon name="close" size={16} />
          </button>
        </div>

        {/* Results list */}
        <div className="max-h-[52vh] overflow-y-auto p-2 space-y-2" role="listbox">
          {flatItems.length === 0 ? (
            <div className="py-10 text-center">
              <Text variant="sm" color="muted">
                {t("quickSwitcher.empty", "Sin resultados para tu búsqueda.")}
              </Text>
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.id} className="space-y-0.5">
                <div className="px-3 pt-1 pb-0.5">
                  <Text
                    as="span"
                    variant="micro"
                    color="muted"
                    weight="semibold"
                    className="uppercase tracking-wider text-onicord-faded"
                  >
                    {group.label}
                  </Text>
                </div>
                {group.items.map((item) => {
                  const idx = runningIndex;
                  runningIndex += 1;
                  const isSelected = idx === selectedIndex;
                  return (
                    <button
                      key={`${group.id}:${item.id}`}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => handleSelectItem(item)}
                      className={cn(
                        "w-full flex items-center gap-3 px-3 py-2 rounded-onicord-button text-left transition-colors duration-fast ease-onicord-out",
                        isSelected
                          ? "bg-onicord-active text-onicord-text"
                          : "text-onicord-subtext hover:bg-onicord-hover hover:text-onicord-text",
                      )}
                    >
                      <div
                        className={cn(
                          "w-7 h-7 rounded-onicord-chip flex items-center justify-center shrink-0 transition-colors duration-fast",
                          isSelected
                            ? "bg-onicord-accent/15 text-onicord-accent"
                            : "bg-onicord-base/60 text-onicord-muted",
                        )}
                      >
                        <MaterialIcon name={item.icon} size={16} />
                      </div>
                      <Text
                        as="span"
                        variant="sm"
                        color={isSelected ? "default" : "subtext"}
                        weight="medium"
                        truncate
                        className="flex-1"
                      >
                        {item.label}
                      </Text>
                      <Text as="span" variant="xs" color="muted" truncate className="max-w-[160px]">
                        {item.hint}
                      </Text>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer hints */}
        <div className="flex items-center justify-between gap-3 px-4 py-2 border-t border-onicord-border-subtle bg-onicord-base/30 text-2xs text-onicord-muted">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded-onicord-chip bg-onicord-overlay border border-onicord-border-subtle font-mono font-tabular">
                ↑↓
              </kbd>
              <span>{t("quickSwitcher.hints.navigate", "Navegar")}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded-onicord-chip bg-onicord-overlay border border-onicord-border-subtle font-mono font-tabular">
                ↵
              </kbd>
              <span>{t("quickSwitcher.hints.open", "Abrir")}</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <kbd className="px-1 py-0.5 rounded-onicord-chip bg-onicord-overlay border border-onicord-border-subtle font-mono font-tabular">
              ESC
            </kbd>
            <span>{t("quickSwitcher.hints.close", "Cerrar")}</span>
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

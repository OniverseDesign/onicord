import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import Text from "../ui/Text";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { useAnimatedMount } from "../../hooks/useAnimatedMount";
import { soundEngine } from "../../lib/soundEngine";
import { cn } from "../../lib/cn";

export default function QuickSwitcherModal({
  isOpen,
  onClose,
  servers = [],
  activeServerId = null,
  onSelectServer,
  onGoHome,
  onOpenSettings,
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const { shouldRender, isAnimatingOut } = useAnimatedMount(isOpen, 140);

  useFocusTrap(dialogRef, { isOpen, onClose });

  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setSelectedIndex(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [isOpen]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = [
      {
        id: "nav:dashboard",
        type: "action",
        icon: "dashboard",
        label: t("quickSwitcher.dashboard", "Dashboard"),
        hint: t("quickSwitcher.navigation", "Navegación"),
        action: () => onGoHome?.(),
      },
      {
        id: "nav:settings",
        type: "action",
        icon: "settings",
        label: t("quickSwitcher.settings", "Configuración de la App"),
        hint: t("quickSwitcher.action", "Acción"),
        action: () => onOpenSettings?.("general"),
      },
    ];

    for (const server of servers) {
      if (!server?.id) continue;
      list.push({
        id: `server:${server.id}`,
        type: "server",
        icon: "dns",
        label: server.name || server.roomCode || server.id,
        hint:
          server.id === activeServerId
            ? t("quickSwitcher.currentServer", "Servidor actual")
            : t("quickSwitcher.server", "Servidor"),
        action: () => onSelectServer?.(server.id),
      });

      const channels = Array.isArray(server.channels) ? server.channels : [];
      for (const ch of channels) {
        if (!ch?.id) continue;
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
          id: `channel:${server.id}:${ch.id}`,
          type: "channel",
          icon,
          label: ch.name || ch.id,
          hint: server.name || t("quickSwitcher.channel", "Canal"),
          action: () => {
            onSelectServer?.(server.id);
            setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent("onicord:select-channel", {
                  detail: { serverId: server.id, channelId: ch.id, type: ch.type },
                }),
              );
            }, 60);
          },
        });
      }
    }

    if (!q) return list.slice(0, 24);
    return list
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.hint.toLowerCase().includes(q),
      )
      .slice(0, 24);
  }, [query, servers, activeServerId, onGoHome, onOpenSettings, onSelectServer, t]);

  useEffect(() => {
    setSelectedIndex((prev) => (items.length === 0 ? 0 : Math.min(prev, items.length - 1)));
  }, [items.length]);

  if (!shouldRender) return null;

  const handleSelectItem = (item) => {
    if (!item) return;
    soundEngine.playNav?.("select");
    onClose?.();
    item.action?.();
  };

  const handleInputKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length > 0) setSelectedIndex((prev) => (prev + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length > 0) setSelectedIndex((prev) => (prev - 1 + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      handleSelectItem(items[selectedIndex]);
    }
  };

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
            placeholder={t("quickSwitcher.placeholder", "¿A dónde quieres ir? Servidores, canales o acciones...")}
            aria-label={t("quickSwitcher.placeholder", "¿A dónde quieres ir? Servidores, canales o acciones...")}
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
        <div className="max-h-[50vh] overflow-y-auto p-2 space-y-0.5" role="listbox">
          {items.length === 0 ? (
            <div className="py-10 text-center">
              <Text variant="sm" color="muted">
                {t("quickSwitcher.empty", "Sin resultados para tu búsqueda.")}
              </Text>
            </div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={item.id}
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
                  <Text as="span" variant="sm" color={isSelected ? "default" : "subtext"} weight="medium" truncate className="flex-1">
                    {item.label}
                  </Text>
                  <Text as="span" variant="xs" color="muted" truncate className="max-w-[140px]">
                    {item.hint}
                  </Text>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import MaterialIcon from "../icons/MaterialIcon";
import { cn } from "../../lib/cn";
import { soundEngine } from "../../lib/soundEngine";
import { useInternalClose } from "../../hooks/useAnimatedMount";

export interface ContextMenuActionItem {
  type?: "item";
  label?: React.ReactNode;
  icon?: React.ReactNode;
  disabled?: boolean;
  variant?: "danger" | "default" | string;
  active?: boolean;
  keepOpen?: boolean;
  onClick?: () => void;
  submenu?: ContextMenuEntry[];
  submenuTitle?: React.ReactNode;
}

export interface ContextMenuCustomItem {
  type: "custom";
  key?: string | number;
  render: () => React.ReactNode;
}

export type ContextMenuEntry = "SEPARATOR" | ContextMenuActionItem | ContextMenuCustomItem;

export interface ContextMenuProps {
  x: number;
  y: number;
  title?: React.ReactNode;
  items: ContextMenuEntry[];
  onClose: () => void;
  className?: string;
  zIndex?: string | number;
  openUpward?: boolean;
}

export default function ContextMenu({
  x,
  y,
  title,
  items,
  onClose,
  className,
  zIndex = "var(--z-popover, 50)",
  openUpward = false,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const submenuCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { isClosing, triggerClose } = useInternalClose(onClose, 110);

  const [coords, setCoords] = useState({ top: y, left: x });
  const [activeSubmenu, setActiveSubmenu] = useState<{
    idx: number;
    rect: DOMRect;
    item: ContextMenuActionItem;
  } | null>(null);
  const [submenuCoords, setSubmenuCoords] = useState({ top: 0, left: 0 });

  const clearSubmenuCloseTimer = () => {
    if (submenuCloseTimerRef.current) {
      clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
  };

  const openSubmenuForElement = (idx: number, item: ContextMenuActionItem, el: HTMLElement | null) => {
    clearSubmenuCloseTimer();
    if (!el || !Array.isArray(item?.submenu) || item.submenu.length === 0) {
      setActiveSubmenu(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    setActiveSubmenu({ idx, rect, item });
  };

  const scheduleCloseSubmenu = () => {
    clearSubmenuCloseTimer();
    submenuCloseTimerRef.current = setTimeout(() => {
      setActiveSubmenu(null);
    }, 120);
  };

  useEffect(() => {
    return () => clearSubmenuCloseTimer();
  }, []);

  useEffect(() => {
    soundEngine.playNav("open");
  }, []);

  useEffect(() => {
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (e.button === 2) return;
      if (target && menuRef.current && menuRef.current.contains(target)) {
        return;
      }
      if (target && submenuRef.current && submenuRef.current.contains(target)) {
        return;
      }
      triggerClose();
    };

    const handleOutsideContextMenu = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && menuRef.current && menuRef.current.contains(target)) {
        return;
      }
      if (target && submenuRef.current && submenuRef.current.contains(target)) {
        return;
      }
      triggerClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        triggerClose();
      }
    };

    const timeoutId = setTimeout(() => {
      window.addEventListener("pointerdown", handleOutsidePointerDown);
      window.addEventListener("contextmenu", handleOutsideContextMenu);
      window.addEventListener("keydown", handleKeyDown);
    }, 10);

    return () => {
      clearTimeout(timeoutId);
      window.removeEventListener("pointerdown", handleOutsidePointerDown);
      window.removeEventListener("contextmenu", handleOutsideContextMenu);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [triggerClose]);

  useEffect(() => {
    if (!menuRef.current) return;

    const menuWidth = menuRef.current.offsetWidth;
    const menuHeight = menuRef.current.offsetHeight;

    const windowWidth = window.innerWidth;
    const windowHeight = window.innerHeight;

    let adjustedLeft = x;
    let adjustedTop = openUpward ? y - menuHeight - 8 : y;

    if (x + menuWidth > windowWidth - 8) {
      adjustedLeft = windowWidth - menuWidth - 8;
    }

    if (adjustedTop + menuHeight > windowHeight - 8) {
      adjustedTop = windowHeight - menuHeight - 8;
    }

    if (adjustedLeft < 8) adjustedLeft = 8;
    if (adjustedTop < 8) adjustedTop = 8;

    setCoords({ top: adjustedTop, left: adjustedLeft });
  }, [x, y, items, openUpward]);

  useEffect(() => {
    if (!activeSubmenu || !submenuRef.current) return;
    const { rect } = activeSubmenu;
    const subWidth = submenuRef.current.offsetWidth || 200;
    const subHeight = submenuRef.current.offsetHeight || 100;
    const windowWidth = window.innerWidth;
    const windowHeight = window.innerHeight;

    let left = rect.right + 6;
    if (left + subWidth > windowWidth - 8) {
      left = rect.left - subWidth - 6;
    }
    if (left < 8) left = 8;

    let top = openUpward ? rect.bottom - subHeight : rect.top - 4;
    if (top + subHeight > windowHeight - 8) {
      top = windowHeight - subHeight - 8;
    }
    if (top < 8) top = 8;

    setSubmenuCoords({ top, left });
  }, [activeSubmenu, openUpward]);

  return createPortal(
    <>
      <div
        ref={menuRef}
        style={{
          position: "fixed",
          top: `${coords.top}px`,
          left: `${coords.left}px`,
          zIndex,
        }}
        className={cn(
          "onicord-context-menu",
          className,
          isClosing && "onicord-animate-popup-out"
        )}
      >
        {title && (
          <>
            <div className="onicord-context-menu-title">
              {title}
            </div>
            <div className="h-[1px] bg-onicord-tint/5 my-1 mx-1 opacity-30" />
          </>
        )}

        <div className="space-y-0.5">
          {items.map((item, idx) => {
            if (item === "SEPARATOR") {
              return (
                <div
                  key={`sep-${idx}`}
                  className="h-[1px] bg-onicord-tint/5 my-1 mx-1 opacity-30"
                />
              );
            }

            if (item && item.type === "custom" && typeof item.render === "function") {
              return (
                <div key={item.key || `custom-${idx}`}>
                  {item.render()}
                </div>
              );
            }

            const actionItem = item as ContextMenuActionItem;
            const hasSubmenu = Array.isArray(actionItem?.submenu) && actionItem.submenu.length > 0;
            const isSubmenuOpen = hasSubmenu && activeSubmenu?.idx === idx;

            return (
              <button
                key={`item-${idx}`}
                type="button"
                disabled={actionItem.disabled}
                onMouseEnter={(e) => {
                  if (hasSubmenu && !actionItem.disabled) {
                    openSubmenuForElement(idx, actionItem, e.currentTarget);
                  } else {
                    scheduleCloseSubmenu();
                  }
                }}
                onMouseLeave={() => {
                  if (hasSubmenu) {
                    scheduleCloseSubmenu();
                  }
                }}
                onClick={(e) => {
                  if (hasSubmenu) {
                    e.stopPropagation();
                    openSubmenuForElement(idx, actionItem, e.currentTarget);
                    return;
                  }
                  soundEngine.playNav("select");
                  actionItem.onClick?.();
                  triggerClose();
                }}
                className={cn(
                  "onicord-context-menu-item",
                  actionItem.disabled
                    ? "opacity-40 cursor-not-allowed text-onicord-muted"
                    : actionItem.variant === "danger"
                      ? "onicord-context-menu-item-danger"
                      : "onicord-context-menu-item-default",
                  isSubmenuOpen && "bg-onicord-hover text-onicord-text",
                  actionItem.active && !isSubmenuOpen && "bg-onicord-accent/15 text-onicord-accent font-semibold"
                )}
              >
                <span className="truncate">{actionItem.label}</span>
                {hasSubmenu ? (
                  <span className="w-[25px] h-[25px] flex justify-center items-center text-sm opacity-70">
                    <MaterialIcon name="chevron_right" size="sm" />
                  </span>
                ) : actionItem.icon ? (
                  <span className="w-[25px] h-[25px] flex justify-center items-center text-sm opacity-70">{actionItem.icon}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {activeSubmenu && !isClosing && (
        <div
          ref={submenuRef}
          style={{
            position: "fixed",
            top: `${submenuCoords.top}px`,
            left: `${submenuCoords.left}px`,
            zIndex,
          }}
          className={cn("onicord-context-menu", className)}
          onMouseEnter={clearSubmenuCloseTimer}
          onMouseLeave={scheduleCloseSubmenu}
        >
          {activeSubmenu.item.submenuTitle && (
            <>
              <div className="onicord-context-menu-title">
                {activeSubmenu.item.submenuTitle}
              </div>
              <div className="h-[1px] bg-onicord-tint/5 my-1 mx-1 opacity-30" />
            </>
          )}
          <div className="space-y-0.5 max-h-80 overflow-y-auto minimal-scrollbar">
            {(activeSubmenu.item.submenu || []).map((subItem, subIdx) => {
              if (subItem === "SEPARATOR") {
                return (
                  <div
                    key={`sub-sep-${subIdx}`}
                    className="h-[1px] bg-onicord-tint/5 my-1 mx-1 opacity-30"
                  />
                );
              }
              if (subItem.type === "custom" && typeof subItem.render === "function") {
                return (
                  <div key={subItem.key || `sub-custom-${subIdx}`}>
                    {subItem.render()}
                  </div>
                );
              }
              const actionSub = subItem as ContextMenuActionItem;
              return (
                <button
                  key={`sub-item-${subIdx}`}
                  type="button"
                  disabled={actionSub.disabled}
                  onClick={() => {
                    soundEngine.playNav("select");
                    actionSub.onClick?.();
                    if (!actionSub.keepOpen) {
                      triggerClose();
                    }
                  }}
                  className={cn(
                    "onicord-context-menu-item",
                    actionSub.disabled
                      ? "opacity-40 cursor-not-allowed text-onicord-muted"
                      : actionSub.variant === "danger"
                        ? "onicord-context-menu-item-danger"
                        : "onicord-context-menu-item-default",
                    actionSub.active && "bg-onicord-accent/15 text-onicord-accent font-semibold"
                  )}
                >
                  <span className="truncate">{actionSub.label}</span>
                  {actionSub.icon && (
                    <span className="w-[25px] h-[25px] flex justify-center items-center text-sm opacity-70 shrink-0">{actionSub.icon}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </>,
    document.body
  );
}

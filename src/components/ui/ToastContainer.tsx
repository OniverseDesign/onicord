import { useState, useEffect, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import SmartAnimatedImage from "./SmartAnimatedImage";
import { soundEngine } from "../../lib/soundEngine";

interface ToastButton {
  label: string;
  variant?: "support" | "primary" | "success" | "ghost" | string;
  onClick?: () => void;
}

interface ToastActionObject {
  type?: string;
  roomCode?: string;
  channelId?: string;
  serverId?: string;
  section?: string;
  eventName?: string;
  detail?: unknown;
  url?: string;
}

type ToastAction = (() => void) | ToastActionObject | null;

interface ToastEntry {
  id: string | number;
  title?: string;
  message?: string;
  type: string;
  action: ToastAction;
  avatar: string | null;
  senderName: string | null;
  icon: string | null;
  buttons: ToastButton[] | null;
  persistent: boolean;
  onDismiss: (() => void) | null;
}

interface ToastEventDetail {
  id?: string | number;
  title?: string;
  message?: string;
  type?: string;
  duration?: number;
  action?: ToastAction;
  avatar?: string | null;
  senderName?: string | null;
  icon?: string | null;
  buttons?: ToastButton[];
  persistent?: boolean;
  onDismiss?: () => void;
}

export default function ToastContainer() {
  const { t } = useTranslation();
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const timersRef = useRef(new Map<string | number, ReturnType<typeof setTimeout>>());

  const handleDismiss = useCallback((id: string | number) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const handleToast = (e: Event) => {
      const {
        id,
        title,
        message,
        type,
        duration,
        action,
        avatar,
        senderName,
        icon,
        buttons,
        persistent,
        onDismiss,
      } = (e as CustomEvent<ToastEventDetail>).detail || {};

      const resolvedId = id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const nextToast: ToastEntry = {
        id: resolvedId,
        title,
        message,
        type: type || "info",
        action: action || null,
        avatar: avatar || null,
        senderName: senderName || null,
        icon: icon || null,
        buttons: Array.isArray(buttons) ? buttons : null,
        persistent: Boolean(persistent),
        onDismiss: typeof onDismiss === "function" ? onDismiss : null,
      };

      setToasts((prev) => {
        if (id !== undefined && prev.some((item) => item.id === id)) {
          return prev.map((item) => (item.id === id ? nextToast : item));
        }
        return [...prev, nextToast];
      });

      const prevTimer = timersRef.current.get(resolvedId);
      if (prevTimer) {
        clearTimeout(prevTimer);
        timersRef.current.delete(resolvedId);
      }

      if (!persistent && duration !== 0) {
        const timeoutId = setTimeout(() => {
          timersRef.current.delete(resolvedId);
          setToasts((prev) => prev.filter((t) => t.id !== resolvedId));
        }, duration || 7500);
        timersRef.current.set(resolvedId, timeoutId);
      }
    };

    const handleDismissEvent = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string | number }>).detail?.id;
      if (id !== undefined) handleDismiss(id);
    };

    window.addEventListener("onicord:toast", handleToast);
    window.addEventListener("onicord:toast-dismiss", handleDismissEvent);
    return () => {
      window.removeEventListener("onicord:toast", handleToast);
      window.removeEventListener("onicord:toast-dismiss", handleDismissEvent);
      timersRef.current.forEach((timer) => clearTimeout(timer));
      timersRef.current.clear();
    };
  }, [handleDismiss]);

  const handleToastClick = (toast: ToastEntry) => {
    if (!toast.action) return;

    soundEngine.playNav("select");

    if (typeof toast.action === "function") {
      try {
        toast.action();
      } catch (err) {
        console.error("[ToastContainer] Error executing toast action callback:", err);
      }
    } else if (typeof toast.action === "object" && toast.action !== null) {
      const { type } = toast.action;
      switch (type) {
        case "navigate_channel":
          window.dispatchEvent(
            new CustomEvent("onicord:navigate", {
              detail: {
                roomCode: toast.action.roomCode,
                channelId: toast.action.channelId,
                serverId: toast.action.serverId,
              },
            })
          );
          window.electronAPI?.focusWindow?.();
          break;

        case "open_settings":
        case "open_app_settings":
          window.dispatchEvent(
            new CustomEvent("onicord:open-app-settings", {
              detail: {
                section: toast.action.section || "about",
              },
            })
          );
          window.electronAPI?.focusWindow?.();
          break;

        case "custom_event":
          if (toast.action.eventName) {
            window.dispatchEvent(
              new CustomEvent(toast.action.eventName, {
                detail: toast.action.detail,
              })
            );
          }
          break;

        case "open_url":
          if (toast.action.url) {
            if (window.electronAPI?.openExternalLink) {
              window.electronAPI.openExternalLink(toast.action.url);
            } else {
              window.open(toast.action.url, "_blank", "noopener,noreferrer");
            }
          }
          break;

        case "open_os_audio_settings":
          window.electronAPI?.openOsAudioSettings?.(toast.action.section || "sound");
          break;

        default:
          console.warn("[ToastContainer] Unknown toast action type:", type);
          break;
      }
    }

    handleDismiss(toast.id);
  };

  if (toasts.length === 0) return null;

  const getTypeStyles = (type: string, isClickable: boolean) => {
    switch (type) {
      case "success":
        return {
          border: "border-onicord-success-vivid/80 shadow-onicord-glow-success",
          iconBg: "bg-onicord-success-vivid/20 text-onicord-success-vivid",
          actionHover: isClickable ? "hover:border-onicord-success-vivid" : "",
        };
      case "danger":
      case "error":
        return {
          border: "border-onicord-danger-vivid/80 shadow-onicord-glow-danger",
          iconBg: "bg-onicord-danger-vivid/20 text-onicord-danger-vivid",
          actionHover: isClickable ? "hover:border-onicord-danger-vivid" : "",
        };
      case "warning":
        return {
          border: "border-onicord-warning-vivid/80 shadow-onicord-glow-warning",
          iconBg: "bg-onicord-warning-vivid/20 text-onicord-warning-vivid",
          actionHover: isClickable ? "hover:border-onicord-warning-vivid" : "",
        };
      case "support":
        return {
          border: "border-onicord-warning-vivid/70 shadow-onicord-glow-warning",
          iconBg: "bg-onicord-warning-vivid/20 text-onicord-warning-vivid",
          actionHover: isClickable ? "hover:border-onicord-warning-vivid" : "",
        };
      case "info":
      default:
        return {
          border: "border-onicord-accent-vivid/80 shadow-onicord-glow-accent",
          iconBg: "bg-onicord-accent-vivid/20 text-onicord-accent-vivid",
          actionHover: isClickable ? "hover:border-onicord-accent-vivid" : "",
        };
    }
  };

  return (
    <div
      className="fixed bottom-6 right-6 flex flex-col gap-3 pointer-events-none select-none"
      style={{ zIndex: "var(--z-toast, 90)" }}
    >
      {toasts.map((toast) => {
        const isClickable = Boolean(toast.action);
        const hasButtons = Boolean(toast.buttons && toast.buttons.length > 0);
        const styles = getTypeStyles(toast.type, isClickable);

        return (
          <div
            key={toast.id}
            role={isClickable ? "button" : "status"}
            tabIndex={isClickable ? 0 : -1}
            onClick={() => isClickable && handleToastClick(toast)}
            onKeyDown={(e) => {
              if (isClickable && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                handleToastClick(toast);
              }
            }}
            className={`group bg-onicord-mantle border rounded-onicord-inner p-3.5 min-w-[320px] max-w-[420px] pointer-events-auto animate-scale-up flex ${
              hasButtons ? "flex-col items-stretch gap-2.5" : "items-center justify-between gap-3.5"
            } transition-all shadow-xl ${
              styles.border
            } ${
              isClickable
                ? `cursor-pointer hover:brightness-110 hover:-translate-y-0.5 active:scale-[0.98] ${styles.actionHover}`
                : ""
            }`}
          >
            <div className="flex items-start justify-between gap-3.5 w-full min-w-0">
              <div className={`flex ${hasButtons ? "items-start" : "items-center"} gap-3 min-w-0 flex-1`}>
              {toast.avatar ? (
                <div className="w-8 h-8 rounded-full overflow-hidden shrink-0 shadow-sm border border-onicord-border-strong flex items-center justify-center bg-onicord-surface">
                  <SmartAnimatedImage
                    src={toast.avatar}
                    alt={toast.senderName || ""}
                    className="w-full h-full object-cover rounded-full"
                    isAvatar={true}
                  />
                </div>
              ) : toast.senderName && typeof toast.action === "object" && toast.action?.type === "navigate_channel" ? (
                <div className="w-8 h-8 rounded-full shrink-0 shadow-sm flex items-center justify-center bg-onicord-accent text-onicord-on-accent font-bold text-xs select-none">
                  {(toast.senderName || "?").charAt(0).toUpperCase()}
                </div>
              ) : (
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 shadow-sm ${styles.iconBg}`}
                >
                  {toast.icon ? (
                    <MaterialIcon name={toast.icon} fill size="base" />
                  ) : (
                    <>
                      {toast.type === "success" && <MaterialIcon name="verified" fill size="base" />}
                      {(toast.type === "danger" || toast.type === "error") && (
                        <MaterialIcon name="warning" fill size="base" />
                      )}
                      {toast.type === "warning" && <MaterialIcon name="report_problem" fill size="base" />}
                      {(toast.type === "info" || toast.type === "support") && (
                        <MaterialIcon name="info" fill size="base" />
                      )}
                    </>
                  )}
                </div>
              )}

              <div className="min-w-0 flex-1">
                <h4 className="text-sm font-bold text-onicord-text truncate leading-tight">
                  {toast.title}
                </h4>
                {toast.message && (
                  <p className="text-xs text-onicord-text line-clamp-2 leading-relaxed mt-0.5 font-medium opacity-90">
                    {toast.message}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isClickable && (
                <div
                  className="text-onicord-muted/60 group-hover:text-onicord-accent group-hover:translate-x-0.5 transition-all flex items-center justify-center"
                  title={t("common.open", "Abrir")}
                >
                  <MaterialIcon name="chevron_right" size={20} />
                </div>
              )}

              {!(toast.persistent && hasButtons) && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    try {
                      toast.onDismiss?.();
                    } catch (err) {
                      console.error("[ToastContainer] Error executing toast onDismiss callback:", err);
                    }
                    handleDismiss(toast.id);
                  }}
                  className="text-onicord-muted hover:text-onicord-text text-xs p-1 rounded-md hover:bg-onicord-hover transition cursor-pointer"
                  aria-label={t("common.closeNotification", "Cerrar notificación")}
                >
                  <MaterialIcon name="close" size={14} />
                </button>
              )}
            </div>
            </div>

            {hasButtons && toast.buttons && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                {toast.buttons.map((btn, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      soundEngine.playNav("select");
                      try {
                        btn.onClick?.();
                      } catch (err) {
                        console.error("[ToastContainer] Error executing toast button callback:", err);
                      }
                      handleDismiss(toast.id);
                    }}
                    className={
                      btn.variant === "support"
                        ? "px-3 py-1 rounded-lg bg-onicord-warning-vivid/20 hover:bg-onicord-warning-vivid/30 border border-onicord-warning-vivid/50 text-onicord-warning-vivid text-xs font-bold transition active:scale-95 cursor-pointer"
                        : btn.variant === "primary" || btn.variant === "success"
                          ? "px-3 py-1 rounded-lg bg-onicord-accent/20 hover:bg-onicord-accent/30 border border-onicord-accent/50 text-onicord-accent text-xs font-bold transition active:scale-95 cursor-pointer"
                          : "px-2.5 py-1 rounded-lg text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover text-xs font-medium transition cursor-pointer"
                    }
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}


import { soundEngine } from "./soundEngine";
import i18n from "../i18n/config";

export interface NotificationSettings {
  enableNotifications: boolean;
  enableSoundEffects: boolean;
  sfxLevel?: number;
}

export interface NotificationActionPayload {
  type?: string;
  action?: Record<string, unknown> | null;
  avatar?: string | null;
  senderName?: string | null;
  roomCode?: string;
  channelId?: string;
  serverId?: string;
  section?: string;
  [key: string]: unknown;
}

export interface ShowToastOptions {
  silent?: boolean;
  icon?: string | null;
  buttons?: unknown[] | null;
  persistent?: boolean;
  onDismiss?: (() => void) | null;
}

export interface NotificationTriggerData {
  isMuted?: boolean;
  isDeafened?: boolean;
  isCurrentChannel?: boolean;
  nickname?: string;
  text?: string;
  roomCode?: string;
  channelId?: string;
  channelName?: string;
  serverId?: string;
  serverName?: string;
  avatar?: string | null;
  [key: string]: unknown;
}

function formatNotificationContext(
  channelName?: string | null,
  channelId?: string | null,
  serverName?: string | null
): string {
  const parts: string[] = [];

  const rawChannel = channelName || channelId || "";
  if (rawChannel) {
    if (rawChannel.startsWith("dm_")) {
      parts.push(i18n.t("chat.directMessage", "Mensaje directo"));
    } else if (rawChannel.startsWith("thread_")) {
      parts.push(i18n.t("chat.thread", "Hilo"));
    } else if (/^[0-9a-fA-F-]{20,}$/.test(rawChannel) || /^\d{10,}$/.test(rawChannel)) {
      // Raw internal ID (UUID/timestamp) - omit ugly identifier
    } else {
      parts.push(rawChannel.startsWith("#") ? rawChannel : `#${rawChannel}`);
    }
  }

  if (serverName && !parts.includes(serverName)) {
    parts.push(serverName);
  }

  return parts.join(" • ");
}

function sanitizeNotificationSender(nickname?: string | null): string {
  let sender = nickname || "Usuario";
  if (sender.toLowerCase() === "alguien") {
    sender = "Usuario";
  }
  if (/^[0-9a-fA-F]{32,64}$/.test(sender) || /^[0-9a-fA-F-]{36}$/.test(sender)) {
    sender = "Usuario";
  }
  return sender;
}

class NotificationManager {
  settings: NotificationSettings;
  userStatus: string;
  _lastJoinTime: number;
  _lastToastTime: Record<string, number>;

  constructor() {
    this.settings = {
      enableNotifications: true,
      enableSoundEffects: true,
    };
    this.userStatus = "online";
    this._lastJoinTime = 0;
    this._lastToastTime = {};
  }

  setUserStatus(status?: string | null): void {
    this.userStatus = status || "online";
  }

  isDoNotDisturb(): boolean {
    if (this.userStatus === "dnd") return true;
    try {
      return typeof localStorage !== "undefined" && localStorage.getItem("onicord_explicit_status") === "dnd";
    } catch {
      return false;
    }
  }

  setSettings(general?: Partial<NotificationSettings> | null): void {
    this.settings = {
      enableNotifications: general?.enableNotifications ?? true,
      enableSoundEffects: general?.enableSoundEffects ?? true,
    };
    if (general?.sfxLevel !== undefined) {
      soundEngine.setLevel(general.sfxLevel);
    } else if (general?.enableSoundEffects !== undefined) {
      soundEngine.setEnabled(general.enableSoundEffects);
    }
  }

  playSound(soundName: string): void {
    if (soundEngine.getLevel() <= 0) return;
    if (window.__ONICORD_STREAMER_MODE__ && (soundName === "message" || soundName === "notification")) {
      return;
    }

    const cueMap: Record<string, string> = {
      join: "connect",
      leave: "disconnect",
      mute: "toggle-off",
      unmute: "toggle-on",
      deaf: "lock",
      undeaf: "unlock",
      stream_start: "start",
      stream_stop: "stop",
      message: "receive",
      notification: "notification",
    };

    const cue = cueMap[soundName] || soundName;
    soundEngine.playCue(cue);
  }

  showToast(
    title: string,
    message: string,
    type = "info",
    duration = 7500,
    action: NotificationActionPayload | null = null,
    avatar: string | null = null,
    senderName: string | null = null,
    options: ShowToastOptions | null = null
  ): void {
    if (this.settings && this.settings.enableNotifications === false) return;
    if (this.isDoNotDisturb() && (type === "message" || action?.type === "message")) {
      return;
    }
    // In Streamer Mode, suppress message toasts to protect privacy during screen sharing
    if (window.__ONICORD_STREAMER_MODE__ && (type === "message" || action?.type === "message")) {
      return;
    }
    if (!options?.silent) {
      this.playSound("notification");
    }
    const safeId =
      Math.random().toString(36).substring(2, 10) + Date.now().toString(36);

    let finalAction: NotificationActionPayload | Record<string, unknown> | null = action;
    let finalAvatar: string | null = avatar;
    let finalSenderName: string | null = senderName;

    if (action && typeof action === "object" && (action.avatar || action.senderName) && !action.type) {
      finalAction = action.action || null;
      finalAvatar = action.avatar || null;
      finalSenderName = action.senderName || null;
    }

    window.dispatchEvent(
      new CustomEvent("onicord:toast", {
        detail: {
          id: safeId,
          title,
          message,
          type,
          duration,
          action: finalAction,
          avatar: finalAvatar,
          senderName: finalSenderName,
          icon: options?.icon || null,
          buttons: Array.isArray(options?.buttons) ? options.buttons : null,
          persistent: Boolean(options?.persistent),
          onDismiss: typeof options?.onDismiss === "function" ? options.onDismiss : null,
        },
      }),
    );
  }

  dismissToast(id?: string | null): void {
    if (!id) return;
    window.dispatchEvent(new CustomEvent("onicord:toast-dismiss", { detail: { id } }));
  }

  notifySystem(title: string, body: string): Promise<unknown> {
    if (window.electronAPI?.testOSNotification) {
      return window.electronAPI.testOSNotification(title, body);
    }
    if (window.electronAPI?.sendOSNotification) {
      window.electronAPI.sendOSNotification(title, body);
      return Promise.resolve({ success: true });
    }
    return Promise.resolve({ success: false, reason: "NOT_SUPPORTED" });
  }

  async notifyUpdateAvailable(version: string): Promise<void> {
    const title = i18n.t("notifications.updateAvailableTitle", "Actualización disponible");
    const message = i18n.t("notifications.updateAvailableMsg", {
      version,
      defaultValue: `Hay una nueva versión de Onicord disponible (v${version}). Haz clic para ver los detalles y actualizar.`,
    });

    this.showToast(title, message, "info", 15000, {
      type: "open_settings",
      section: "about",
    });

    if (this.settings && this.settings.enableNotifications !== false) {
      try {
        await this.notifySystem(title, message);
      } catch (err) {
        console.warn("[NotificationManager] Error sending system update notification:", err);
      }
    }
  }

  async notifyUpdateDownloaded(version: string): Promise<void> {
    const title = i18n.t("notifications.updateDownloadedTitle", "Actualización lista");
    const message = i18n.t("notifications.updateDownloadedMsg", {
      version,
      defaultValue: `Onicord v${version} se descargó y se instalará al reiniciar. Haz clic para ver novedades o reiniciar ahora.`,
    });

    this.showToast(title, message, "info", 20000, {
      type: "open_settings",
      section: "about",
    });

    if (this.settings && this.settings.enableNotifications !== false) {
      try {
        await this.notifySystem(title, message);
      } catch (err) {
        console.warn("[NotificationManager] Error sending system update notification:", err);
      }
    }
  }

  trigger(actionType: string, data: NotificationTriggerData = {}): void {
    switch (actionType) {
      case "LOCAL_JOIN_VOICE":
        this._lastJoinTime = Date.now();
        soundEngine.playCue("connect");
        break;
      case "LOCAL_LEFT_VOICE":
        soundEngine.playCue("disconnect");
        break;
      case "USER_JOIN_VOICE":
        if (this._lastJoinTime && Date.now() - this._lastJoinTime < 4000)
          return;
        this._lastJoinTime = Date.now();
        soundEngine.playCue("connect");
        break;
      case "USER_LEFT_VOICE":
        soundEngine.playCue("disconnect");
        break;
      case "LOCAL_START_STREAM":
      case "USER_START_STREAM":
        soundEngine.playCue("start");
        break;
      case "LOCAL_STOP_STREAM":
      case "USER_STOP_STREAM":
        soundEngine.playCue("stop");
        break;
      case "LOCAL_MUTE":
        soundEngine.playCue(data.isMuted ? "toggle-off" : "toggle-on");
        break;
      case "LOCAL_DEAFEN":
        soundEngine.playCue(data.isDeafened ? "lock" : "unlock");
        break;
      case "RECEIVE_MESSAGE":
        if (this.isDoNotDisturb()) break;
        if (!data.isCurrentChannel) {
          soundEngine.playCue("notification");
          if (this.settings?.enableNotifications !== false) {
            const sender = sanitizeNotificationSender(data.nickname);
            let rawPreview = data.text;
            if (rawPreview && typeof rawPreview === "string" && rawPreview.startsWith("[PLUGIN_EMBED]:")) {
              try {
                const parsed = JSON.parse(rawPreview.slice(15));
                if (parsed.type === "activity_invite" && parsed.data) {
                  rawPreview = parsed.data.subtitle || `Te invita a ${parsed.data.title}`;
                } else if (parsed.type === "poll" && parsed.data) {
                  rawPreview = `Encuesta: ${parsed.data.question}`;
                }
              } catch (_) {}
            }

            const preview = rawPreview
              ? rawPreview.length > 120
                ? rawPreview.substring(0, 117) + "..."
                : rawPreview
              : i18n.t("notifications.newMessageReceived", "Nuevo mensaje recibido");

            const toastKey = `${data.roomCode || ""}_${data.channelId || ""}`;
            const now = Date.now();
            if (!this._lastToastTime[toastKey] || now - this._lastToastTime[toastKey] >= 3500) {
              this._lastToastTime[toastKey] = now;

              const context = formatNotificationContext(data.channelName, data.channelId, data.serverName);
              const title = context ? `${sender} (${context})` : sender;

              this.showToast(
                title,
                preview,
                "info",
                7000,
                (data.roomCode || data.serverId)
                  ? {
                      type: "navigate_channel",
                      roomCode: data.roomCode,
                      channelId: data.channelId || "general",
                      serverId: data.serverId,
                    }
                  : null,
                data.avatar || null,
                sender,
              );
            }

            if (!document.hasFocus()) {
              const context = formatNotificationContext(data.channelName, data.channelId, data.serverName);
              const notifTitle = context ? `Onicord • ${sender} (${context})` : `Onicord • ${sender}`;

              window.electronAPI?.sendOSNotification?.(
                notifTitle,
                preview,
              );
            }
          }
        } else {
          soundEngine.playCue("receive");
        }
        break;
      case "MENTION":
        if (this.isDoNotDisturb()) break;
        soundEngine.playCue("mention");
        {
          const sender = sanitizeNotificationSender(data.nickname);
          const preview = data.text
            ? data.text.length > 120
              ? data.text.substring(0, 117) + "..."
              : data.text
            : i18n.t("notifications.userMentionedYouFallback", "Te mencionaron en el chat.");

          const context = formatNotificationContext(data.channelName, data.channelId, data.serverName);

          const title = context
            ? `@${sender} (${context})`
            : i18n.t("notifications.userMentionedYou", {
                name: sender,
                defaultValue: `@${sender} te mencionó`,
              });

          this.showToast(
            title,
            preview,
            "warning",
            8500,
            (data.roomCode || data.serverId)
              ? {
                  type: "navigate_channel",
                  roomCode: data.roomCode,
                  channelId: data.channelId || "general",
                  serverId: data.serverId,
                }
              : null,
            data.avatar || null,
            sender,
          );

          if (!document.hasFocus() && (this.settings?.enableNotifications !== false)) {
            window.electronAPI?.sendOSNotification?.(
              `Onicord • ${title}`,
              preview,
            );
          }
        }
        break;
      default:
        break;
    }
  }
}

export const notificationManager = new NotificationManager();

import { useState, useEffect, useCallback, useRef, lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
const ProfileSetup = lazy(() => import("./components/views/ProfileSetup"));
import HomeView from "./components/views/HomeView";
import LoadingScreen from "./components/views/LoadingScreen";
import ToastContainer from "./components/ui/ToastContainer";
const RemotePlaySetupModal = lazy(() => import("./components/modals/RemotePlaySetupModal"));
const InviteModal = lazy(() => import("./components/modals/InviteModal"));
import ConfirmDialogModal from "./components/modals/ConfirmDialogModal";
import { notificationManager } from "./lib/notificationManager";
import { soundEngine } from "./lib/soundEngine";
import { ACCENT_PALETTE, applyDynamicTheme } from "./lib/colors";
import { getCustomCSSState, applyCustomCSS, getWindowMicaEnabled, applyWindowMica } from "./lib/customCss";
import { VoiceProvider, useGlobalVoice } from "./context/VoiceContext";
import { MusicProvider, useMusicSession } from "./context/MusicContext";
import { WatchPartyProvider, useWatchParty } from "./context/WatchPartyContext";
import { initStreamerModeSync } from "./stores/useStreamerModeStore";
import { useGamingSessionStore } from "./stores/useGamingSessionStore";
import { useAppUpdater } from "./hooks/useAppUpdater";
import { useSupportPrompt } from "./hooks/useSupportPrompt";
import { initGlobalPlaytimeTracker } from "./lib/playtimeTracker";
import { initCustomEmojisSync } from "./lib/emojiData";
import IconOnicord from "./components/icons/Onicord.svg?react";
import Tooltip from "./components/ui/Tooltip";

interface GeneralSettingsLike {
  zoomLevel?: number;
  enableContinuousAnimations?: boolean;
  enableNotifications?: boolean;
  [key: string]: unknown;
}

interface ProfileLike {
  id?: string;
  nickname?: string;
  avatar?: string | null;
  status?: string;
  general?: GeneralSettingsLike;
  _isAutoAfk?: boolean;
  [key: string]: unknown;
}

interface ServerLike {
  id: string;
  roomCode?: string;
  name?: string;
  icon?: string | null;
  savedMembers?: unknown;
  [key: string]: unknown;
}

interface InviteModalState {
  code: string;
  roomSecret: string | null;
  inviteSecret: string | null;
  serverName: string;
  serverAvatar: string | null;
  memberCount: number;
  onlineCount: number;
  expiresAt: number | string | null;
  errorReason: string | null;
  isAlreadyMember: boolean;
  serverObj: ServerLike | null;
}

interface DiagConsentRequest {
  requestId: string;
  nickname?: string;
  [key: string]: unknown;
}

// Hook renderer console logs and redirect to OniDiag backend
if (window.electronAPI?.diagLog) {
  const MAX_DIAG_DEPTH = 3;
  const MAX_DIAG_ARRAY_ITEMS = 25;
  const MAX_DIAG_CHARS = 4096;

  const sanitizeForDiag = (val: unknown, depth: number, seen: WeakSet<object>): unknown => {
    if (val === null || val === undefined) return val;
    if (typeof val !== "object") {
      return typeof val === "string" && val.length > MAX_DIAG_CHARS
        ? `${val.slice(0, MAX_DIAG_CHARS)}…`
        : val;
    }
    if (val instanceof Error) {
      return `${val.name}: ${val.message}\nStack: ${val.stack || ""}`.slice(0, MAX_DIAG_CHARS);
    }
    if (typeof HTMLElement !== "undefined" && val instanceof HTMLElement) {
      return `[HTMLElement:${val.tagName}]`;
    }
    if (typeof Event !== "undefined" && val instanceof Event) {
      return `[Event:${val.type}]`;
    }
    if (typeof MediaStream !== "undefined" && val instanceof MediaStream) {
      return `[MediaStream:${val.id}]`;
    }
    if (typeof RTCPeerConnection !== "undefined" && val instanceof RTCPeerConnection) {
      return `[RTCPeerConnection:${val.connectionState}]`;
    }
    if (val instanceof ArrayBuffer || ArrayBuffer.isView(val)) {
      return `[Binary:${val.byteLength}B]`;
    }
    if (seen.has(val)) return "[Circular]";
    if (depth >= MAX_DIAG_DEPTH) {
      return Array.isArray(val) ? `[Array(${val.length})]` : "[Object]";
    }
    seen.add(val);
    if (Array.isArray(val)) {
      const limit = Math.min(val.length, MAX_DIAG_ARRAY_ITEMS);
      const out: unknown[] = new Array(limit);
      for (let i = 0; i < limit; i++) {
        out[i] = sanitizeForDiag(val[i], depth + 1, seen);
      }
      if (val.length > limit) out.push(`… (+${val.length - limit} items)`);
      return out;
    }
    const obj = val as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    const keys = Object.keys(obj);
    const keyLimit = Math.min(keys.length, 30);
    for (let i = 0; i < keyLimit; i++) {
      const k = keys[i];
      out[k] = sanitizeForDiag(obj[k], depth + 1, seen);
    }
    if (keys.length > keyLimit) out.__truncatedKeys = keys.length - keyLimit;
    return out;
  };

  const safeSerialize = (val: unknown): string => {
    if (val === null) return "null";
    if (val === undefined) return "undefined";
    if (val instanceof Error) {
      const text = `${val.name}: ${val.message}\nStack: ${val.stack || ""}`;
      return text.length > MAX_DIAG_CHARS ? `${text.slice(0, MAX_DIAG_CHARS)}… [truncated]` : text;
    }
    if (typeof val === "object") {
      try {
        const sanitized = sanitizeForDiag(val, 0, new WeakSet());
        if (typeof sanitized === "string") return sanitized;
        const json = JSON.stringify(sanitized);
        return json.length > MAX_DIAG_CHARS ? `${json.slice(0, MAX_DIAG_CHARS)}… [truncated]` : json;
      } catch (e) {
        return `[Serialization Error: ${e instanceof Error ? e.message : String(e)}]`;
      }
    }
    const str = String(val);
    return str.length > MAX_DIAG_CHARS ? `${str.slice(0, MAX_DIAG_CHARS)}… [truncated]` : str;
  };

  const originalLog = console.log;
  const originalWarn = console.warn;
  const originalError = console.error;
  let lastDiagKey = "";
  let lastDiagAt = 0;

  const sendDiagLog = (level: string, args: unknown[]) => {
    if (!import.meta.env.DEV && level === "info") return;
    let msg = args.map(safeSerialize).join(" ");
    if (msg.length > MAX_DIAG_CHARS) {
      msg = `${msg.slice(0, MAX_DIAG_CHARS)}… [truncated]`;
    }
    const now = Date.now();
    const key = `${level}:${msg}`;
    if (key === lastDiagKey && now - lastDiagAt < 1000) {
      return;
    }
    lastDiagKey = key;
    lastDiagAt = now;
    window.electronAPI?.diagLog?.(level, "UI-Console", msg);
  };

  console.log = (...args: unknown[]) => {
    originalLog(...args);
    sendDiagLog("info", args);
  };

  console.warn = (...args: unknown[]) => {
    originalWarn(...args);
    sendDiagLog("warn", args);
  };

  console.error = (...args: unknown[]) => {
    originalError(...args);
    sendDiagLog("error", args);
  };

  window.addEventListener("error", (e: ErrorEvent) => {
    const msg = e?.message || "";
    if (msg.includes("ResizeObserver loop")) {
      return;
    }
    window.electronAPI?.diagLog?.("error", "UI-Crash", `${msg} at ${e.filename}:${e.lineno}`);
  });

  window.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
    const reason = e.reason;
    const msg = reason instanceof Error ? `${reason.message}\nStack: ${reason.stack}` : String(reason);
    window.electronAPI?.diagLog?.("error", "UI-Crash", `Unhandled Rejection: ${msg}`);
  });
}

function TitleBar() {
  const { t } = useTranslation();
  const api = window.electronAPI;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [windowControlsOverride, setWindowControlsOverride] = useState(() => {
    try {
      return localStorage.getItem("onicord_dev_window_controls_style") || "auto";
    } catch {
      return "auto";
    }
  });
  const [isWindowFocused, setIsWindowFocused] = useState(() =>
    typeof document !== "undefined" ? document.hasFocus() : true
  );
  const [linuxButtonPosition, setLinuxButtonPosition] = useState("right");

  useEffect(() => {
    if (!api?.getLinuxButtonPosition) return;
    let cancelled = false;
    api
      .getLinuxButtonPosition()
      .then((pos) => {
        if (!cancelled && (pos === "left" || pos === "right")) {
          setLinuxButtonPosition(pos);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    if (!api?.onFullscreenChange) return;
    return api.onFullscreenChange((full) => setIsFullscreen(Boolean(full)));
  }, [api]);

  useEffect(() => {
    const handleStageFs = (e: Event) => {
      const detail = (e as CustomEvent<{ isFullscreen?: boolean } | undefined>).detail;
      setIsFullscreen(Boolean(detail?.isFullscreen));
    };
    const handleDomFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    window.addEventListener("onicord:stage-fullscreen-change", handleStageFs);
    document.addEventListener("fullscreenchange", handleDomFs);
    return () => {
      window.removeEventListener("onicord:stage-fullscreen-change", handleStageFs);
      document.removeEventListener("fullscreenchange", handleDomFs);
    };
  }, []);

  useEffect(() => {
    const handleStyleChanged = (e: Event) => {
      try {
        const detail = (e as CustomEvent<{ style?: string } | undefined>).detail;
        const next = detail?.style || localStorage.getItem("onicord_dev_window_controls_style") || "auto";
        setWindowControlsOverride(next);
      } catch {
        setWindowControlsOverride("auto");
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === "onicord_dev_window_controls_style") {
        setWindowControlsOverride(e.newValue || "auto");
      }
    };
    const handleFocus = () => setIsWindowFocused(true);
    const handleBlur = () => setIsWindowFocused(false);

    window.addEventListener("onicord:dev-window-controls-changed", handleStyleChanged);
    window.addEventListener("storage", handleStorage);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("onicord:dev-window-controls-changed", handleStyleChanged);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("blur", handleBlur);
    };
  }, []);

  if (!api || isFullscreen) return null;

  const isNativeMac =
    api?.platform === "darwin" ||
    (!api?.platform && /Mac/i.test(navigator.platform || navigator.userAgent));
  const isNativeLinux =
    api?.platform === "linux" ||
    (!api?.platform && /Linux/i.test(navigator.platform || navigator.userAgent) && !/Android/i.test(navigator.userAgent));
  const windowControlsMode =
    windowControlsOverride === "mac" || windowControlsOverride === "linux" || windowControlsOverride === "windows"
      ? windowControlsOverride
      : isNativeMac
        ? "mac"
        : isNativeLinux
          ? "linux"
          : "windows";

  if (windowControlsMode === "mac") {
    return (
      <div className="titlebar-drag flex h-[22px] w-full items-center justify-between bg-onicord-mantle px-2 text-xs font-medium text-onicord-text select-none z-titlebar">
        <div className="flex items-center gap-3 pl-2.5 mt-4">
          <div
            className={`titlebar-nodrag onicord-mac-controls${
              isWindowFocused ? "" : " onicord-mac-controls-unfocused"
            }`}
          >
            <Tooltip content={t("common.close")} side="bottom">
              <button
                type="button"
                aria-label={t("common.close")}
                onClick={() => api.closeWindow()}
                className="onicord-mac-btn onicord-mac-btn-close"
              >
                <svg className="onicord-mac-btn-icon" viewBox="0 0 8 8" fill="none">
                  <path
                    d="M1.75 1.75L6.25 6.25M6.25 1.75L1.75 6.25"
                    stroke="currentColor"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </Tooltip>
            <Tooltip content={t("common.minimize")} side="bottom">
              <button
                type="button"
                aria-label={t("common.minimize")}
                onClick={() => api.minimizeWindow()}
                className="onicord-mac-btn onicord-mac-btn-minimize"
              >
                <svg className="onicord-mac-btn-icon" viewBox="0 0 8 8" fill="none">
                  <path
                    d="M1.5 4H6.5"
                    stroke="currentColor"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </Tooltip>
            <Tooltip content={t("common.maximize")} side="bottom">
              <button
                type="button"
                aria-label={t("common.maximize")}
                onClick={() => api.maximizeWindow()}
                className="onicord-mac-btn onicord-mac-btn-maximize"
              >
                <svg className="onicord-mac-btn-icon" viewBox="0 0 8 8" fill="currentColor">
                  <path d="M1.5 5.2V1.8C1.5 1.63 1.63 1.5 1.8 1.5H5.2L1.5 5.2ZM6.5 2.8V6.2C6.5 6.37 6.37 6.5 6.2 6.5H2.8L6.5 2.8Z" />
                </svg>
              </button>
            </Tooltip>
          </div>
          <div className="flex items-center pointer-events-none">
            <IconOnicord className="w-16 text-onicord-accent" />
          </div>
        </div>
      </div>
    );
  }

  if (windowControlsMode === "linux") {
    const linuxButtonsByAction: Record<string, JSX.Element> = {
      minimize: (
        <Tooltip key="minimize" content={t("common.minimize")} side="bottom">
          <button
            type="button"
            aria-label={t("common.minimize")}
            onClick={() => api.minimizeWindow()}
            className="onicord-linux-btn"
          >
            <svg className="w-2.5 h-2.5" viewBox="0 0 10 10" fill="none">
              <path
                d="M2 5.5H8"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </Tooltip>
      ),
      maximize: (
        <Tooltip key="maximize" content={t("common.maximize")} side="bottom">
          <button
            type="button"
            aria-label={t("common.maximize")}
            onClick={() => api.maximizeWindow()}
            className="onicord-linux-btn"
          >
            <svg className="w-2.5 h-2.5" viewBox="0 0 10 10" fill="none">
              <rect
                x="2"
                y="2"
                width="6"
                height="6"
                rx="1"
                stroke="currentColor"
                strokeWidth="1.2"
              />
            </svg>
          </button>
        </Tooltip>
      ),
      close: (
        <Tooltip key="close" content={t("common.close")} side="bottom">
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={() => api.closeWindow()}
            className="onicord-linux-btn onicord-linux-btn-close"
          >
            <svg className="w-2.5 h-2.5" viewBox="0 0 10 10" fill="none">
              <path
                d="M2.25 2.25L7.75 7.75M7.75 2.25L2.25 7.75"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </Tooltip>
      ),
    };

    const isLinuxLeft = linuxButtonPosition === "left";
    const orderedLinuxButtons = (
      isLinuxLeft ? ["close", "minimize", "maximize"] : ["minimize", "maximize", "close"]
    ).map((key) => linuxButtonsByAction[key]);

    if (isLinuxLeft) {
      return (
        <div className="titlebar-drag flex h-[22px] w-full items-center justify-between bg-onicord-mantle px-2 text-xs font-medium text-onicord-text select-none z-titlebar">
          <div className="flex items-center gap-3 pl-2.5 mt-4">
            <div className="titlebar-nodrag onicord-linux-controls">
              {orderedLinuxButtons}
            </div>
            <div className="flex items-center pointer-events-none">
              <IconOnicord className="w-16 text-onicord-accent" />
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="titlebar-drag flex h-[22px] w-full items-center justify-between bg-onicord-mantle px-2 text-xs font-medium text-onicord-text select-none z-titlebar">
        <div className="flex items-center gap-2 p-3 mt-4 pointer-events-none">
          <IconOnicord className="w-16 text-onicord-accent" />
        </div>
        <div className="titlebar-nodrag flex h-full mt-3 pr-2 items-center onicord-linux-controls">
          {orderedLinuxButtons}
        </div>
      </div>
    );
  }

  return (
    <div className="titlebar-drag flex h-[22px] w-full items-center justify-between bg-onicord-mantle px-2 text-xs font-medium text-onicord-text select-none z-titlebar">
      <div className="flex items-center gap-2 p-3 mt-4 pointer-events-none">
        <IconOnicord className="w-16 text-onicord-accent" />
      </div>
      <div className="titlebar-nodrag flex h-full mt-3 pr-2 items-center">
        <Tooltip content={t("common.minimize")} side="bottom">
          <button
            onClick={() => api.minimizeWindow()}
            className="onicord-titlebar-btn"
          >
            <svg className="w-3 h-3" viewBox="0 0 10 10">
              <path
                d="M1 5H9"
                stroke="currentColor"
                strokeWidth="0.6"
                fill="none"
              />
            </svg>
          </button>
        </Tooltip>
        <Tooltip content={t("common.maximize")} side="bottom">
          <button
            onClick={() => api.maximizeWindow()}
            className="onicord-titlebar-btn"
          >
            <svg className="w-3 h-3" viewBox="0 0 10 10">
              <rect
                x="1.5"
                y="1.5"
                width="7"
                height="7"
                stroke="currentColor"
                strokeWidth="0.6"
                fill="none"
              />
            </svg>
          </button>
        </Tooltip>
        <Tooltip content={t("common.close")} side="bottom">
          <button
            onClick={() => api.closeWindow()}
            className="onicord-titlebar-btn onicord-titlebar-btn-close"
          >
            <svg className="w-3 h-3" viewBox="0 0 10 10">
              <path
                d="M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5"
                stroke="currentColor"
                strokeWidth="0.6"
                fill="none"
              />
            </svg>
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

function MediaActivityThrottlingSync() {
  const { inVoice, isStreaming } = useGlobalVoice();
  const { isPlaying: musicPlaying } = useMusicSession();
  const { session: watchPartySession, hasJoined: watchPartyJoined } = useWatchParty();

  useEffect(() => {
    window.electronAPI?.setMediaActivity?.({
      inVoice: Boolean(inVoice),
      isStreaming: Boolean(isStreaming),
      musicPlaying: Boolean(musicPlaying),
      watchPartyActive: Boolean(watchPartySession && watchPartyJoined),
    });
  }, [inVoice, isStreaming, musicPlaying, watchPartySession, watchPartyJoined]);

  return null;
}

export default function App() {
  const { t } = useTranslation();
  useAppUpdater();
  useSupportPrompt();

  useEffect(() => {
    const cleanup = initGlobalPlaytimeTracker();
    const cleanupEmojis = initCustomEmojisSync();
    const cleanupStreamer = initStreamerModeSync();
    useGamingSessionStore.getState().initListeners();
    const handleRevokeRemoteInput = () => {
      useGamingSessionStore.getState().revokeAllInput();
    };
    window.addEventListener("onicord:keybind:remote_play_revoke_input", handleRevokeRemoteInput);
    return () => {
      cleanup?.();
      cleanupEmojis?.();
      cleanupStreamer?.();
      window.removeEventListener("onicord:keybind:remote_play_revoke_input", handleRevokeRemoteInput);
      useGamingSessionStore.getState().disposeListeners();
    };
  }, []);

  const [profile, setProfile] = useState<ProfileLike | null>(null);
  const [servers, setServers] = useState<ServerLike[]>([]);
  const [activeServer, setActiveServer] = useState<ServerLike | null>(null);
  const [screen, setScreen] = useState("home");
  const [readyToMountApp, setReadyToMountApp] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [isFadingOut, setIsFadingOut] = useState(false);
  const hasInitialized = useRef(false);

  // Invite modal state: set when a deep link arrives
  const [inviteData, setInviteData] = useState<InviteModalState | null>(null); // { code, serverName, memberCount, isAlreadyMember, serverObj }
  const [inviteBusy, setInviteBusy] = useState(false);
  const [diagConsentQueue, setDiagConsentQueue] = useState<DiagConsentRequest[]>([]);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.onDiagConsentRequest) return;
    return api.onDiagConsentRequest((raw: unknown) => {
      const req = raw as DiagConsentRequest | null | undefined;
      if (!req?.requestId) return;
      setDiagConsentQueue((prev) => [...prev.filter((r) => r.requestId !== req.requestId), req]);
    });
  }, []);

  const activeDiagConsent = diagConsentQueue[0] || null;
  const handleRespondDiagConsent = useCallback(async (approved: boolean) => {
    if (!activeDiagConsent?.requestId) return;
    const reqId = activeDiagConsent.requestId;
    setDiagConsentQueue((prev) => prev.filter((r) => r.requestId !== reqId));
    try {
      await window.electronAPI?.respondDiagConsent?.(reqId, Boolean(approved));
    } catch (err) {
      console.error("[DiagConsent] Error responding:", err instanceof Error ? err.message : String(err));
    }
  }, [activeDiagConsent]);

  const hasPlayedWakeRef = useRef(false);
  useEffect(() => {
    if (isFadingOut && !hasPlayedWakeRef.current) {
      hasPlayedWakeRef.current = true;
      soundEngine.playCue("wake");
    }
  }, [isFadingOut]);

  const refreshServers = useCallback(async (): Promise<ServerLike[]> => {
    if (!window.electronAPI?.listServers) return [];
    try {
      const list = await window.electronAPI.listServers();
      const next = (list || []) as unknown as ServerLike[];
      setServers(next);
      return next;
    } catch (err) {
      console.error("Error al listar servidores:", err);
      return [];
    }
  }, []);

  useEffect(() => {
    const handleRefresh = () => {
      refreshServers();
    };
    window.addEventListener("onicord:refresh-servers", handleRefresh);
    return () => window.removeEventListener("onicord:refresh-servers", handleRefresh);
  }, [refreshServers]);

  useEffect(() => {
    const handleProfileUpdated = (e: Event) => {
      const detail = (e as CustomEvent<Partial<ProfileLike> | undefined>).detail;
      if (!detail) return;
      setProfile((prev) => ({ ...(prev || {}), ...detail }));
    };
    window.addEventListener("onicord:profile-updated", handleProfileUpdated);
    const unsubIpcProfile = window.electronAPI?.onProfileUpdated?.((raw: unknown) => {
      const updated = raw as ProfileLike | null | undefined;
      if (!updated) return;
      const { _isAutoAfk, ...cleanProfile } = updated;
      if (cleanProfile.status && !_isAutoAfk) {
        try {
          localStorage.setItem("onicord_explicit_status", cleanProfile.status);
        } catch (_) {}
      }
      setProfile((prev) => ({ ...(prev || {}), ...cleanProfile }));
    });
    return () => {
      window.removeEventListener("onicord:profile-updated", handleProfileUpdated);
      if (typeof unsubIpcProfile === "function") unsubIpcProfile();
    };
  }, []);

  const handleServerUpdated = useCallback((updatedServer: ServerLike) => {
    if (!updatedServer || !updatedServer.id) return;
    setServers((prev) =>
      prev.map((s) =>
        s.id === updatedServer.id
          ? { ...s, ...updatedServer, savedMembers: updatedServer.savedMembers ?? s.savedMembers }
          : s
      )
    );
    setActiveServer((prev) =>
      prev && prev.id === updatedServer.id
        ? { ...prev, ...updatedServer, savedMembers: updatedServer.savedMembers ?? prev.savedMembers }
        : prev
    );
  }, []);

  const enterServerProcess = useCallback(async (serverObj: ServerLike, currentProfile: ProfileLike | null, isInitialBoot = false) => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    if (!window.electronAPI?.enterServer) return;

    try {
      const entered = await window.electronAPI.enterServer(
        serverObj.id,
        currentProfile || {},
      );

      window.electronAPI.setLastServer?.(serverObj.id)?.catch?.(() => {});

      setActiveServer(entered as unknown as ServerLike);
      if (!isInitialBoot) {
        setScreen("home");
      }
    } catch (err) {
      console.error("Error al conectar al servidor:", err instanceof Error ? err.message : String(err));
      setActiveServer(null);
      if (!isInitialBoot) {
        setScreen("home");
      }
    }
  }, []);

  useEffect(() => {
    if (hasInitialized.current) return;
    hasInitialized.current = true;

    async function init() {
      const bootStartTime = Date.now();
      const isDemo = Boolean((window as { __ONICORD_DEMO__?: unknown }).__ONICORD_DEMO__);
      const MIN_SPLASH_TIME = isDemo ? 300 : 2800; // Duration for wordmark animation to play its entrance and shine cycle once
      const FADE_OUT_DURATION = isDemo ? 200 : 400;

      const finishSplash = async () => {
        const elapsed = Date.now() - bootStartTime;
        const remaining = MIN_SPLASH_TIME - elapsed;
        if (remaining > 0) {
          await new Promise((resolve) => setTimeout(resolve, remaining));
        }
        setIsFadingOut(true);
        await new Promise((resolve) => setTimeout(resolve, FADE_OUT_DURATION));
        setShowSplash(false);
      };

      const api = window.electronAPI;
      if (!api) {
        setReadyToMountApp(true);
        await finishSplash();
        return;
      }
      try {
        const [storedProfileRaw, listRaw, lastActive] = await Promise.all([
          api.getProfile(),
          api.listServers(),
          api.getLastServer?.(),
        ]);

        const storedProfile = storedProfileRaw as unknown as ProfileLike | null;
        const list = (listRaw || []) as unknown as ServerLike[];
        setServers(list);

        if (!storedProfile?.nickname) {
          setScreen("profile");
          setReadyToMountApp(true);
          await finishSplash();
          return;
        }
        setProfile(storedProfile);
        if (storedProfile?.general) {
          localStorage.setItem("onicord_general_settings", JSON.stringify(storedProfile.general));
          const isContinuous = storedProfile.general.enableContinuousAnimations !== false;
          document.documentElement.setAttribute("data-continuous-animations", isContinuous ? "true" : "false");
          window.dispatchEvent(
            new CustomEvent("onicord:general-settings-updated", { detail: storedProfile.general })
          );
        }

        const lastActiveId = typeof lastActive === "object" && lastActive !== null
          ? (lastActive as { id?: string }).id
          : lastActive;
        let matched: ServerLike | null = null;
        if (lastActiveId && list.some((s) => s.id === lastActiveId)) {
          matched = list.find((s) => s.id === lastActiveId) || null;
          if (matched) {
            console.log(
              `[App Init] Triggering primary boot connection for: ${matched.name}`,
            );
            await enterServerProcess(matched, storedProfile, true);
          }
        } else {
          setActiveServer(null);
        }

        // Mount the app view and chat directly behind the splash overlay
        setScreen("home");
        setReadyToMountApp(true);

        await finishSplash();

        // Step 2: Connect remaining servers in the background without blocking UI
        if (api.bootBackgroundServers) {
          api.bootBackgroundServers(storedProfile, matched?.id).catch((err) => {
            console.error("[App Init] Error in bootBackgroundServers:", err);
          });
        }
      } catch (err) {
        console.error("Error en init:", err);
        setReadyToMountApp(true);
        await finishSplash();
      }
    }
    init();

    try {
      const savedAccent = localStorage.getItem("onicord_active_accent") || "lavender";
      const savedSat = localStorage.getItem("onicord_bg_saturation");
      const savedLight = localStorage.getItem("onicord_bg_lightness");
      const savedMode = localStorage.getItem("onicord_theme_mode") || "dark";

      applyDynamicTheme({
        accentKeyOrHex: savedAccent,
        saturationPercentage: savedSat !== null ? Number(savedSat) : 50,
        lightnessOffset: savedLight !== null ? Number(savedLight) : 0,
        mode: savedMode,
      });

      const { css: savedCSS, enabled: cssEnabled } = getCustomCSSState();
      if (savedCSS) {
        applyCustomCSS(savedCSS, cssEnabled);
      }

      if (getWindowMicaEnabled()) {
        applyWindowMica(true);
      }

      const savedLineHeight = localStorage.getItem("onicord_chat_line_height") || "1.5";
      document.documentElement.style.setProperty(
        "--onicord-chat-line-height",
        savedLineHeight
      );

      const savedZoom = localStorage.getItem("onicord_zoom_level");
      if (savedZoom) {
        (document.documentElement.style as CSSStyleDeclaration & { zoom: string }).zoom = String(Number(savedZoom) / 100);
        (document.body.style as CSSStyleDeclaration & { zoom: string }).zoom = "";
      }

      try {
        const genRaw = localStorage.getItem("onicord_general_settings");
        if (genRaw) {
          const gen = JSON.parse(genRaw);
          const isContinuous = gen.enableContinuousAnimations !== false;
          document.documentElement.setAttribute("data-continuous-animations", isContinuous ? "true" : "false");
        }
      } catch (_) {
      }
    } catch (err) {
      console.error(
        "[Onicord Theme Initializer] Error hidratando estilos:",
        err,
      );
    }
  }, []);

  useEffect(() => {
    const docStyle = document.documentElement.style as CSSStyleDeclaration & { zoom: string };
    const bodyStyle = document.body.style as CSSStyleDeclaration & { zoom: string };
    if (profile?.general) {
      const zoom = profile.general.zoomLevel ?? 100;
      docStyle.zoom = String(Number(zoom) / 100);
      bodyStyle.zoom = "";
      localStorage.setItem("onicord_zoom_level", String(zoom));
      notificationManager.setSettings(profile.general);
    } else {
      docStyle.zoom = "1";
      bodyStyle.zoom = "";
      notificationManager.setSettings(null);
    }
  }, [profile?.general]);

  // handleDeepLinkJoin: show the InviteModal instead of joining directly
  const handleDeepLinkJoin = useCallback(
    async (rawCodeOrToken: unknown) => {
      if (!profile || !window.electronAPI?.resolveInvite) return;
      const str = String(rawCodeOrToken || "").trim();
      const hashIdx = str.indexOf("#");
      const codePart = hashIdx >= 0 ? str.slice(0, hashIdx) : str;
      const rawSecret = hashIdx >= 0 ? str.slice(hashIdx + 1).trim() : null;
      const isManagedInvite = Boolean(rawSecret && rawSecret.startsWith("I:"));
      const inviteSecret = isManagedInvite && rawSecret ? rawSecret.slice(2).trim() : null;
      const roomSecret = !isManagedInvite && rawSecret ? rawSecret : null;
      const normalized = codePart.replace(/[^a-fA-F0-9]/g, "").toUpperCase().slice(0, 8);
      if (normalized.length !== 8) return;

      const alreadyMember = servers.find((s) => s.roomCode === normalized);

      // 1. Fetch initial details (cached/fallback) from main process
      try {
        const resolveInviteFn = window.electronAPI.resolveInvite as (
          code: string,
          prof: unknown,
          secret?: string | null
        ) => Promise<unknown>;
        const initialDetails = (await resolveInviteFn(normalized, profile, inviteSecret)) as {
          name?: string;
          icon?: string | null;
          memberCount?: number;
          expiresAt?: number | string | null;
          errorReason?: string | null;
        } | null;

        setInviteData({
          code: normalized,
          roomSecret: roomSecret || null,
          inviteSecret: inviteSecret || null,
          serverName: initialDetails?.name || alreadyMember?.name || `Servidor ${normalized}`,
          serverAvatar: initialDetails?.icon || alreadyMember?.icon || null,
          memberCount: initialDetails?.memberCount || 0,
          onlineCount: 0,
          expiresAt: initialDetails?.expiresAt || null,
          errorReason: initialDetails?.errorReason || null,
          isAlreadyMember: Boolean(alreadyMember),
          serverObj: alreadyMember || null,
        });
      } catch (err) {
        console.error("Error resolving invite initially:", err);
        setInviteData({
          code: normalized,
          roomSecret: roomSecret || null,
          inviteSecret: inviteSecret || null,
          serverName: alreadyMember?.name || `Servidor ${normalized}`,
          serverAvatar: alreadyMember?.icon || null,
          memberCount: 0,
          onlineCount: 0,
          expiresAt: null,
          errorReason: null,
          isAlreadyMember: Boolean(alreadyMember),
          serverObj: alreadyMember || null,
        });
      }
    },
    [profile, servers]
  );

  // handleAcceptInvite: actual join/navigate logic triggered by the modal Accept button
  const handleAcceptInvite = useCallback(async () => {
    if (!inviteData || !profile || !window.electronAPI) return;
    setInviteBusy(true);
    try {
      if (window.electronAPI.cancelInviteResolve) {
        window.electronAPI.cancelInviteResolve(inviteData.code);
      }
      if (inviteData.isAlreadyMember && inviteData.serverObj) {
        // Already a member — just connect
        setInviteData(null);
        await enterServerProcess(inviteData.serverObj, profile);
      } else if (inviteData.inviteSecret && window.electronAPI.redeemServerInvite) {
        const res = (await window.electronAPI.redeemServerInvite(
          inviteData.code,
          inviteData.inviteSecret,
          profile
        )) as { ok?: boolean; server?: ServerLike; reason?: string } | null;
        if (!res?.ok || !res.server) {
          setInviteData((prev) => (prev ? { ...prev, errorReason: res?.reason || "INVALID" } : null));
          return;
        }
        const server = res.server;
        setInviteData(null);
        await refreshServers();
        await enterServerProcess(server, profile);
        notificationManager.showToast(
          t("common.done", "Listo"),
          t("inviteModal.joinedSuccess", { name: server.name, defaultValue: `Te has unido a ${server.name}` }),
          "info"
        );
      } else {
        // New server — join then navigate
        const server = (await window.electronAPI.joinServer(
          inviteData.code,
          inviteData.serverName,
          profile,
          inviteData.roomSecret || null
        )) as unknown as ServerLike;
        setInviteData(null);
        await refreshServers();
        await enterServerProcess(server, profile);
        notificationManager.showToast(
          t("common.done", "Listo"),
          t("inviteModal.joinedSuccess", { name: server.name, defaultValue: `Te has unido a ${server.name}` }),
          "info"
        );
      }
    } catch (err) {
      console.error("Error joining via invite modal:", err);
      notificationManager.showToast(
        t("common.error", "Error"),
        err instanceof Error ? err.message : "Invalid invitation code",
        "warning"
      );
      setInviteData(null);
    } finally {
      setInviteBusy(false);
    }
  }, [inviteData, profile, enterServerProcess, refreshServers, t]);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api || !profile) return;

    api.checkPendingDeepLink?.().then((code: unknown) => {
      if (code) {
        handleDeepLinkJoin(code);
      }
    });

    const unsubscribe = api.onDeepLink?.((code: unknown) => {
      if (code) {
        handleDeepLinkJoin(code);
      }
    });

    // Handle direct TCP connection links: onicord://direct:IP:PORT/ROOMCODE(#SECRET)?
    const unsubDirectLink = api.onDirectLink?.(async (raw: unknown) => {
      const { ip, port, code, roomSecret } = (raw || {}) as {
        ip?: string;
        port?: number | string;
        code?: string;
        roomSecret?: string | null;
      };
      if (!code || !ip || !port) return;
      console.log(`[Direct Link] Recibido enlace directo: ${ip}:${port} / ${code}`);
      try {
        // First join or find the server normally via DHT
        const existingServers = (await api.listServers()) as unknown as ServerLike[];
        let serverObj = existingServers.find(
          (s) => s.roomCode?.toUpperCase() === code.toUpperCase()
        );
        if (!serverObj) {
          // Not yet a member — join first (DHT will discover it)
          serverObj = (await api.joinServer(code, `Servidor ${code}`, profile, roomSecret || null)) as unknown as ServerLike;
          await refreshServers();
        }
        if (!serverObj) return;

        // Save the direct connection settings so p2pService picks them up
        await api.updateServerSettings(serverObj.id, {
          directConnectionEnabled: true,
          directIP: ip,
          directPort: port,
        });

        notificationManager.showToast(
          "🔗 Conexión Directa",
          `Conectando a ${ip}:${port} via TCP directo...`,
          "info"
        );

        await enterServerProcess(serverObj, profile);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[Direct Link] Error al conectar:", msg);
        notificationManager.showToast("Error", msg, "warning");
      }
    });

    const unsubDetails = api.onInviteDetailsUpdated?.((raw: unknown) => {
      const details = (raw || {}) as {
        roomCode?: string;
        name?: string;
        icon?: string | null;
        memberCount?: number;
        onlineCount?: number;
        expiresAt?: number | string | null;
        errorReason?: string | null;
      };
      setInviteData((prev) => {
        if (!prev || prev.code !== details.roomCode) return prev;
        return {
          ...prev,
          serverName: details.name !== undefined ? details.name : prev.serverName,
          serverAvatar: details.icon !== undefined ? details.icon : prev.serverAvatar,
          memberCount: details.memberCount !== undefined ? details.memberCount : prev.memberCount,
          onlineCount: details.onlineCount !== undefined ? details.onlineCount : prev.onlineCount,
          expiresAt: details.expiresAt !== undefined ? details.expiresAt : prev.expiresAt,
          errorReason: details.errorReason !== undefined ? details.errorReason : prev.errorReason,
        };
      });
    });

    const unsubServerUpdated = api.on?.("server:updated", (...args: unknown[]) => {
      if (args[0]) handleServerUpdated(args[0] as ServerLike);
    });

    const unsubPluginToast = api.onPluginShowToast?.((raw: unknown) => {
      const data = raw as {
        title?: string;
        message?: string;
        titleKey?: string;
        messageKey?: string;
        messageParams?: Record<string, unknown>;
        type?: string;
      } | null | undefined;
      if (!data) return;
      let title = data.title;
      let message = data.message;
      if (data.titleKey) {
        title = t(data.titleKey, { ...(data.messageParams || {}), defaultValue: data.title || "Notificación" });
      }
      if (data.messageKey) {
        message = t(data.messageKey, { ...(data.messageParams || {}), defaultValue: data.message || "" });
      }
      notificationManager.showToast(title || "Complemento", message || "", data.type || "info");
    });

    return () => {
      if (unsubscribe) unsubscribe();
      if (unsubDirectLink) unsubDirectLink();
      if (unsubDetails) unsubDetails();
      if (unsubServerUpdated) unsubServerUpdated();
      if (unsubPluginToast) unsubPluginToast();
    };
  }, [profile, handleDeepLinkJoin, enterServerProcess, refreshServers, handleServerUpdated]);

  const handleDeleteAccount = async () => {
    if (window.electronAPI?.deleteAccount) {
      const res = await window.electronAPI.deleteAccount();
      if (res?.success) {
        setProfile(null);
        setServers([]);
        setActiveServer(null);
        setScreen("profile");
      } else {
        console.error("Error al eliminar la cuenta:", res?.error);
      }
    }
  };

  const handleProfileComplete = useCallback(async (savedProfile: ProfileLike) => {
    const completeProfile: ProfileLike = {
      ...savedProfile,
      id: savedProfile?.id || profile?.id || crypto.randomUUID(),
    };
    setProfile(completeProfile);
    await refreshServers();
    setScreen("home");
  }, [profile?.id, refreshServers]);

  const handleRestoreComplete = useCallback(async () => {
    if (!window.electronAPI) {
      setScreen("home");
      return;
    }
    try {
      const storedProfile = await window.electronAPI.getProfile();
      const list = await window.electronAPI.listServers();
      setProfile(storedProfile as unknown as ProfileLike | null);
      setServers((list || []) as unknown as ServerLike[]);
      setScreen("home");
    } catch (err) {
      console.error("[Drive Restore] Error reinicializando app:", err);
      setScreen("home");
    }
  }, []);

  return (
    <VoiceProvider profile={profile}>
      <MusicProvider profile={profile} activeServer={activeServer}>
        <WatchPartyProvider profile={profile} activeServer={activeServer}>
            <MediaActivityThrottlingSync />
            <div className="flex h-full w-full flex-col overflow-hidden bg-onicord-base text-onicord-text relative">
              <TitleBar />
              <div className="flex-1 min-h-0 w-full relative">
                {screen === "profile" ? (
                  <Suspense fallback={<LoadingScreen />}>
                    <ProfileSetup
                      initialProfile={profile}
                      onComplete={handleProfileComplete}
                      onRestoreComplete={handleRestoreComplete}
                    />
                  </Suspense>
                ) : (
                  readyToMountApp && (
                    <HomeView
                      profile={profile}
                      servers={servers}
                      activeServer={activeServer}
                      setActiveServer={setActiveServer}
                      enterServerProcess={enterServerProcess}
                      refreshServers={refreshServers}
                      onProfileChange={(updated) => setProfile(updated as ProfileLike | null)}
                      onServerUpdated={handleServerUpdated}
                      onDeleteAccount={handleDeleteAccount}
                    />
                  )
                )}
              </div>

              {/* Startup splash overlay: smoothly dissolves over pre-mounted app */}
              {showSplash && (
                <div
                  className={`fixed inset-0 z-overlay-top bg-onicord-base flex items-center justify-center transition-opacity duration-400 ease-out ${
                    isFadingOut ? "opacity-0 pointer-events-none" : "opacity-100"
                  }`}
                >
                  <div className="titlebar-drag absolute top-0 left-0 right-0 h-[22px]" />
                  <LoadingScreen />
                </div>
              )}
            </div>
            <ToastContainer />
      <Suspense fallback={null}>
        <RemotePlaySetupModal />
      </Suspense>
            {/* Invite modal — shown when a deep link is received */}
            {inviteData && (
              <Suspense fallback={null}>
                <InviteModal
                  serverName={inviteData.serverName}
                  serverAvatar={inviteData.serverAvatar}
                  memberCount={inviteData.memberCount}
                  onlineCount={inviteData.onlineCount}
                  roomCode={inviteData.code}
                  isAlreadyMember={inviteData.isAlreadyMember}
                  expiresAt={inviteData.expiresAt}
                  errorReason={inviteData.errorReason}
                  busy={inviteBusy}
                  onAccept={handleAcceptInvite}
                  onClose={() => {
                    if (!inviteBusy) {
                      if (window.electronAPI?.cancelInviteResolve) {
                        window.electronAPI.cancelInviteResolve(inviteData.code);
                      }
                      setInviteData(null);
                    }
                  }}
                />
              </Suspense>
            )}
            {activeDiagConsent && (
              <ConfirmDialogModal
                isOpen={Boolean(activeDiagConsent)}
                title={t("security.diagConsentTitle", "Solicitud de diagnóstico remoto")}
                message={t(
                  "security.diagConsentMessage",
                  "{{name}} solicita recibir tus registros locales de diagnóstico (OniDiag). Aunque los datos sensibles se sanitizan automáticamente, contienen información técnica de red y errores recientes.",
                  { name: activeDiagConsent.nickname || "Un compañero" }
                )}
                confirmLabel={t("security.diagConsentApprove", "Compartir logs")}
                cancelLabel={t("security.diagConsentReject", "Rechazar")}
                onConfirm={() => handleRespondDiagConsent(true)}
                onCancel={() => handleRespondDiagConsent(false)}
              />
            )}
          </WatchPartyProvider>
        </MusicProvider>
      </VoiceProvider>
  );
}

import { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense, type ComponentProps, type Dispatch, type MouseEvent as ReactMouseEvent, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import ServerRail, { type ServerRailProps } from "../navigation/ServerRail";
const RoomView = lazy(() => import("./RoomView"));
const QuickSwitcherModal = lazy(() => import("../modals/QuickSwitcherModal"));
const AddServerModal = lazy(() => import("../modals/AddServerModal"));
import ContextMenu from "../ui/ContextMenu";
const DeleteServerModal = lazy(() => import("../modals/DeleteServerModal"));
import ConfirmDialogModal from "../modals/ConfirmDialogModal";
const ServerSettingsModal = lazy(() => import("../modals/ServerSettingsModal"));
const HomeDashboardV2 = lazy(() => import("../dashboard-v2/HomeDashboardV2"));
const AppSettingsModal = lazy(() => import("../modals/AppSettingsModal"));
const DiscoverView = lazy(() => import("../discover/DiscoverView"));
import MaterialIcon from "../icons/MaterialIcon";
import { useUnreadTracker } from "../../hooks/useUnreadTracker";
import { useAfkTracker } from "../../hooks/useAfkTracker";
import { notificationManager } from "../../lib/notificationManager";
import { useVoiceChannelInfo } from "../../context/VoiceContext";
import { useMusicSession } from "../../context/MusicContext";
import { isTypingInInput, isSingleKeyShortcut } from "../../lib/inputUtils";
import { canonicalizeShortcut, normalizeKeybindings, isMac, type Keybinding } from "../../lib/defaultKeybindings";
import type { AppMember } from "../../types/domain";

type ContextMenuEntry = ComponentProps<typeof ContextMenu>["items"][number];

interface ServerLike {
  id: string;
  roomCode?: string;
  name?: string;
  isOwner?: boolean;
  [key: string]: unknown;
}

interface KeybindingEntry {
  id?: string;
  action: string;
  shortcut: string;
}

interface ProfileLike {
  id?: string;
  status?: string;
  keybindings?: Keybinding[];
  serverFolders?: ServerRailProps["folders"];
  serverOrder?: ServerRailProps["serverOrder"];
  [key: string]: unknown;
}

interface ActiveGameState {
  name?: string | null;
  startTime?: number | null;
  cover?: string | null;
  [key: string]: unknown;
}

interface HomeContextMenuState {
  x: number;
  y: number;
  server: ServerLike;
}

interface EvictionModalState {
  title: string;
  message: string;
}

interface AppSettingsOpenTarget {
  section?: string;
  featureId?: string | null;
  serverId?: string | null;
}

export interface HomeViewProps {
  profile: ProfileLike | null;
  servers: ServerLike[];
  activeServer: ServerLike | null;
  setActiveServer: Dispatch<SetStateAction<ServerLike | null>>;
  enterServerProcess: (server: ServerLike, profile: ProfileLike | null) => Promise<unknown> | unknown;
  refreshServers?: () => Promise<ServerLike[] | unknown> | unknown;
  onProfileChange?: (updated: unknown) => void;
  onServerUpdated?: (updated: ServerLike) => void;
  onDeleteAccount?: () => void;
}

export default function HomeView({
  profile,
  servers,
  activeServer,
  setActiveServer,
  enterServerProcess,
  refreshServers,
  onProfileChange,
  onServerUpdated,
  onDeleteAccount,
}: HomeViewProps) {
  const { t } = useTranslation();
  const { currentVoiceServerId, joinVoiceChannel, leaveVoiceChannel } = useVoiceChannelInfo();
  const [showAddModal, setShowAddModal] = useState(false);
  const [contextMenu, setContextMenu] = useState<HomeContextMenuState | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsServer, setSettingsServer] = useState<ServerLike | null>(null);
  const [serverToDelete, setServerToDelete] = useState<ServerLike | null>(null);
  const [isAppSettingsOpen, setIsAppSettingsOpen] = useState(false);
  const [appSettingsInitialSection, setAppSettingsInitialSection] = useState("general");
  const [appSettingsInitialFeatureId, setAppSettingsInitialFeatureId] = useState<string | null>(null);
  const [appSettingsInitialServerScope, setAppSettingsInitialServerScope] = useState<string | null>(null);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [evictionModal, setEvictionModal] = useState<EvictionModalState | null>(null);
  const [bentoResetKey, setBentoResetKey] = useState(0);
  const [isQuickSwitcherOpen, setIsQuickSwitcherOpen] = useState(false);

  useEffect(() => {
    const handleBentoReset = () => setBentoResetKey((k) => k + 1);
    window.addEventListener("onicord:bento-v2-reset", handleBentoReset);
    return () => window.removeEventListener("onicord:bento-v2-reset", handleBentoReset);
  }, []);

  const handleOpenAppSettings = useCallback((section: string | AppSettingsOpenTarget = "general", context: AppSettingsOpenTarget | null = null) => {
    if ((window as { __ONICORD_DEMO__?: unknown }).__ONICORD_DEMO__) return;
    const targetSection = typeof section === "string" ? section : (section?.section || "general");
    const targetFeatureId =
      typeof section === "object" && section?.featureId
        ? section.featureId
        : (context?.featureId || null);
    const targetScope =
      typeof section === "object" && section?.serverId
        ? section.serverId
        : (context?.serverId || null);
    setAppSettingsInitialServerScope(targetScope);
    setAppSettingsInitialSection(targetSection);
    setAppSettingsInitialFeatureId(targetFeatureId);
    setIsAppSettingsOpen(true);
  }, []);

  useEffect(() => {
    const handleOpenAppSettingsEvent = (e: Event) => {
      const detail = (e as CustomEvent<AppSettingsOpenTarget | undefined>).detail;
      const targetSection = detail?.section || "general";
      handleOpenAppSettings(targetSection, {
        serverId: detail?.serverId || null,
        featureId: detail?.featureId || null,
      });
    };
    window.addEventListener("onicord:open-app-settings", handleOpenAppSettingsEvent);
    window.addEventListener("onicord:open-settings", handleOpenAppSettingsEvent);
    return () => {
      window.removeEventListener("onicord:open-app-settings", handleOpenAppSettingsEvent);
      window.removeEventListener("onicord:open-settings", handleOpenAppSettingsEvent);
    };
  }, [handleOpenAppSettings]);

  const [activeView, setActiveView] = useState(() =>
    activeServer ? "server" : "home",
  );

  const [activeGame, setActiveGame] = useState<ActiveGameState>({
    name: null,
    startTime: null,
    cover: null,
  });

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    if (api.getCurrentGame) {
      api.getCurrentGame().then((state) => {
        if (state) setActiveGame(state as ActiveGameState);
      });
    }

    const unsub = api.onGameActivityChanged?.((gameData) => {
      if (gameData) setActiveGame(gameData as ActiveGameState);
      else setActiveGame({ name: null, startTime: null, cover: null });
    });

    return () => unsub?.();
  }, []);

  const explicitStatus = localStorage.getItem("onicord_explicit_status") || profile?.status || "online";
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const handleAfkStatusChange = useCallback(async (newStatus: string) => {
    if (window.electronAPI?.saveProfile && profileRef.current) {
      try {
        const saved = await window.electronAPI.saveProfile({
          ...profileRef.current,
          status: newStatus,
          _isAutoAfk: true,
        });
        onProfileChange?.(saved);
      } catch (err) {
        console.error("Error setting AFK status:", err);
      }
    }
  }, [onProfileChange]);

  useEffect(() => {
    notificationManager.setUserStatus?.(profile?.status || explicitStatus);
  }, [profile?.status, explicitStatus]);

  useAfkTracker(explicitStatus, handleAfkStatusChange, Boolean(currentVoiceServerId), profile?.status);

  const canonicalizeShortcut = useCallback((str: string | null | undefined): string => {
    if (!str) return "";
    const tokens = str
      .toLowerCase()
      .replace(/\s+/g, "")
      .split("+")
      .filter(Boolean)
      .map((token) => {
        if (token === "control") return "ctrl";
        if (token === "comma" || token === ",") return ",";
        const m = token.match(/^mouse(\d+)$/);
        if (m) return `mouse${m[1]}`;
        return token;
      });

    const modifierOrder: Record<string, number> = { ctrl: 1, alt: 2, shift: 3, meta: 4 };
    const modifiers: string[] = [];
    const keys: string[] = [];

    for (const token of tokens) {
      if (modifierOrder[token]) {
        modifiers.push(token);
      } else {
        keys.push(token);
      }
    }

    modifiers.sort((a, b) => modifierOrder[a] - modifierOrder[b]);
    keys.sort();

    return [...modifiers, ...keys].join("+");
  }, []);

  const lastActionTimeRef = useRef<Record<string, number>>({});

  const executeKeybindingAction = useCallback((action: string) => {
    const now = Date.now();
    if (lastActionTimeRef.current[action] && now - lastActionTimeRef.current[action] < 300) {
      return;
    }
    lastActionTimeRef.current[action] = now;

    console.log("[Keybindings] Executing action:", action);
    if (action === "open_settings") {
      setIsAppSettingsOpen(true);
    } else if (action === "open_quick_switcher") {
      setIsQuickSwitcherOpen((prev) => !prev);
    } else if (action === "open_server_settings") {
      if (activeServer) {
        setSettingsServer(activeServer);
        setShowSettings(true);
      }
    } else if (action === "go_to_dashboard") {
      setActiveView("home");
    } else if (action === "switch_server_up") {
      if (servers.length > 0) {
        const currentIndex = servers.findIndex((s) => s.id === activeServer?.id);
        const prevIndex = currentIndex <= 0 ? servers.length - 1 : currentIndex - 1;
        const targetServer = servers[prevIndex];
        if (targetServer) {
          handleSelectServer(targetServer.id);
        }
      }
    } else if (action === "switch_server_down") {
      if (servers.length > 0) {
        const currentIndex = servers.findIndex((s) => s.id === activeServer?.id);
        const nextIndex = currentIndex === -1 || currentIndex === servers.length - 1 ? 0 : currentIndex + 1;
        const targetServer = servers[nextIndex];
        if (targetServer) {
          handleSelectServer(targetServer.id);
        }
      }
    } else if (action === "focus_search") {
      if (activeServer && activeView !== "server") {
        setActiveView("server");
      }
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent("onicord:focus-search"));
      }, 50);
      window.dispatchEvent(new CustomEvent("onicord:focus-search"));
    } else if (action === "open_pinned") {
      if (activeServer && activeView !== "server") {
        setActiveView("server");
      }
      window.dispatchEvent(new CustomEvent("onicord:open-pinned-modal"));
      window.dispatchEvent(new CustomEvent("onicord:open-pinned"));
    } else {
      window.dispatchEvent(new CustomEvent(`onicord:keybind:${action}`));
    }
  }, [activeServer, servers, profile, enterServerProcess, setActiveServer]);

  // Sync keybindings with Main process global hook on mount or change
  useEffect(() => {
    if (window.electronAPI?.updateGlobalKeybinds) {
      window.electronAPI.updateGlobalKeybinds(normalizeKeybindings(profile?.keybindings));
    }
  }, [profile?.keybindings]);

  useEffect(() => {
    const unsubMcp = window.electronAPI?.on?.("onicord:mcp-trigger-action", (raw: unknown) => {
      const data = raw as { action?: string } | null | undefined;
      if (data?.action) {
        console.log(`[HomeView MCP] Ejecutando acción remota MCP: ${data.action}`);
        executeKeybindingAction(data.action);
      }
    });

    const handleGlobalKeybindData = (raw: unknown) => {
      const data = raw as { action?: string; shortcut?: string } | null | undefined;
      if (!data?.action) return;

      const lastTime = lastActionTimeRef.current[data.action] || 0;
      if (Date.now() - lastTime < 300) {
        return;
      }

      // If user is actively typing in an input, textarea, or chat, suppress single-key shortcuts
      if (isTypingInInput()) {
        const kb = profile?.keybindings?.find((k) => k.action === data.action);
        const shortcut = data.shortcut || kb?.shortcut;
        if (shortcut && isSingleKeyShortcut(shortcut)) {
          console.log(`[HomeView Global] Atajo bloqueado (${shortcut}) porque se está escribiendo en un input.`);
          return;
        }
      }

      console.log(`[HomeView Global] Ejecutando atajo global: ${data.action}`);
      executeKeybindingAction(data.action);
    };

    const unsubGlobal = window.electronAPI?.onGlobalKeybind
      ? window.electronAPI.onGlobalKeybind(handleGlobalKeybindData)
      : window.electronAPI?.on?.("onicord:global-keybind", handleGlobalKeybindData);

    const unsubJoinVoice = window.electronAPI?.on?.("voice:join-channel", (raw: unknown) => {
      const data = raw as string | { channelId?: string } | null | undefined;
      const chId = typeof data === "string" ? data : data?.channelId;
      const targetServer = activeServer || servers?.[0];
      if (chId && targetServer) {
        joinVoiceChannel?.(targetServer, chId);
      }
    });

    const unsubLeaveVoice = window.electronAPI?.on?.("voice:leave-channel", () => {
      leaveVoiceChannel?.();
    });

    const unsubToggleMedia = window.electronAPI?.on?.("voice:toggle-media", (raw: unknown) => {
      const data = raw as string | { action?: string } | null | undefined;
      const act = typeof data === "string" ? data : data?.action;
      if (act === "deafen" || act === "toggle_deafen") {
        executeKeybindingAction("toggle_deafen");
      } else {
        executeKeybindingAction("toggle_mute");
      }
    });

    return () => {
      unsubMcp?.();
      unsubGlobal?.();
      unsubJoinVoice?.();
      unsubLeaveVoice?.();
      unsubToggleMedia?.();
    };
  }, [executeKeybindingAction, profile?.keybindings, activeServer, servers, joinVoiceChannel, leaveVoiceChannel]);

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const isTyping = isTypingInInput(e);

      if (isTyping) {
        // In any input/textarea/contenteditable, single-key shortcuts (without Ctrl/Alt/Meta) are blocked
        if (!e.ctrlKey && !e.altKey && !e.metaKey) {
          return;
        }
      }

      const parts: string[] = [];
      if (e.ctrlKey) parts.push("Ctrl");
      if (e.shiftKey) parts.push("Shift");
      if (e.altKey) parts.push("Alt");
      if (e.metaKey) parts.push("Meta");

      const modifierKeys = ["Control", "Shift", "Alt", "Meta"];
      if (!modifierKeys.includes(e.key)) {
        let mainKey = e.key;
        if (mainKey === " ") mainKey = "Space";
        if (mainKey.length === 1) mainKey = mainKey.toUpperCase();
        parts.push(mainKey);
      }

      const pressedShortcut = parts.join(" + ");
      if (!pressedShortcut) return;

      const pressedCanonical = canonicalizeShortcut(pressedShortcut);
      const userKb = normalizeKeybindings(profile?.keybindings);
      let match = userKb.find(
        (kb) => canonicalizeShortcut(kb.shortcut) === pressedCanonical
      );
      if (!match && isMac && pressedCanonical.includes("meta")) {
        const asCtrl = pressedCanonical.replace("meta", "ctrl");
        match = userKb.find((kb) => canonicalizeShortcut(kb.shortcut) === asCtrl);
      }

      if (match) {
        if (match.action === "push_to_talk") {
          return;
        }
        if (isTyping && isSingleKeyShortcut(match.shortcut)) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        executeKeybindingAction(match.action);
      }
    };

    const handleGlobalMouseDown = (e: MouseEvent) => {
      if (e.button === 1 || e.button >= 3) {
        const parts: string[] = [];
        if (e.ctrlKey) parts.push("Ctrl");
        if (e.shiftKey) parts.push("Shift");
        if (e.altKey) parts.push("Alt");
        if (e.metaKey) parts.push("Meta");

        const mouseName = e.button === 1 ? "Mouse3" : `Mouse${e.button + 1}`;
        parts.push(mouseName);

        const pressedShortcut = parts.join(" + ");
        const pressedCanonical = canonicalizeShortcut(pressedShortcut);
        const userKb = normalizeKeybindings(profile?.keybindings);
        let match = userKb.find(
          (kb) => canonicalizeShortcut(kb.shortcut) === pressedCanonical
        );
        if (!match && isMac && pressedCanonical.includes("meta")) {
          const asCtrl = pressedCanonical.replace("meta", "ctrl");
          match = userKb.find((kb) => canonicalizeShortcut(kb.shortcut) === asCtrl);
        }

        if (match) {
          e.preventDefault();
          e.stopPropagation();
          executeKeybindingAction(match.action);
        }
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown, true);
    window.addEventListener("mousedown", handleGlobalMouseDown, true);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown, true);
      window.removeEventListener("mousedown", handleGlobalMouseDown, true);
    };
  }, [profile?.keybindings, executeKeybindingAction, canonicalizeShortcut]);

  const [mutedServers, setMutedServers] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("onicord_muted_servers") || "[]");
    } catch {
      return [];
    }
  });

  useEffect(() => {
    localStorage.setItem("onicord_muted_servers", JSON.stringify(mutedServers));
  }, [mutedServers]);

  const toggleMuteServer = (roomCode: string) => {
    setMutedServers((prev) => {
      if (prev.includes(roomCode)) {
        return prev.filter((code) => code !== roomCode);
      } else {
        return [...prev, roomCode];
      }
    });
  };

  const sharedMusicState = useMusicSession();

  const { getServerUnreadCount, getChannelUnreadCount, markChannelAsRead, markServerAsRead } =
    useUnreadTracker(activeServer?.roomCode, activeChannelId, profile, servers);

  const [currentConnectedServerId, setCurrentConnectedServerId] = useState<string | null>(
    activeServer ? activeServer.id : null,
  );

  const [onlinePeers, setOnlinePeers] = useState<AppMember[]>([]);

  useEffect(() => {
    if (!currentConnectedServerId || (activeView === "server" && activeServer)) {
      if (!currentConnectedServerId) setOnlinePeers([]);
      return;
    }

    const fetchSwarmState = () => {
      if (window.electronAPI?.getRoomState) {
        window.electronAPI
          .getRoomState()
          .then((state) => {
            if (state?.peers) {
              setOnlinePeers(state.peers);
            } else {
              setOnlinePeers([]);
            }
          })
          .catch(() => setOnlinePeers([]));
      }
    };

    fetchSwarmState();
    const interval = setInterval(fetchSwarmState, 3000);
    return () => clearInterval(interval);
  }, [currentConnectedServerId, activeView, activeServer]);

  useEffect(() => {
    if (activeServer?.id) {
      setActiveView("server");
      setCurrentConnectedServerId(activeServer.id);
    } else {
      setActiveView("home");
      setCurrentConnectedServerId(null);
    }
  }, [activeServer?.id]);

  const handleSelectServer = async (serverIdOrObj: string | ServerLike | null | undefined) => {
    if (!serverIdOrObj) return;
    const rawId =
      typeof serverIdOrObj === "object"
        ? serverIdOrObj.id || serverIdOrObj.roomCode
        : serverIdOrObj;
    if (!rawId) return;

    const targetIdUpper = String(rawId).trim().toUpperCase();
    const activeIdUpper = String(activeServer?.id || "").trim().toUpperCase();
    const currentConnUpper = String(currentConnectedServerId || "").trim().toUpperCase();

    let target =
      servers.find(
        (s) =>
          String(s.id || "").toUpperCase() === targetIdUpper ||
          String(s.roomCode || "").toUpperCase() === targetIdUpper
      ) ||
      (typeof serverIdOrObj === "object" && serverIdOrObj.roomCode ? serverIdOrObj : null);

    if (!target && refreshServers) {
      try {
        const freshList = await refreshServers();
        if (Array.isArray(freshList)) {
          target = freshList.find(
            (s) =>
              String(s.id || "").toUpperCase() === targetIdUpper ||
              String(s.roomCode || "").toUpperCase() === targetIdUpper
          );
        }
      } catch (_) {}
    }

    if (activeIdUpper === targetIdUpper || currentConnUpper === targetIdUpper) {
      if (target) setActiveServer(target);
      setCurrentConnectedServerId(target ? target.id : rawId);
      setActiveView("server");
      return;
    }

    if (target) {
      await enterServerProcess(target, profile);
      setCurrentConnectedServerId(target.id);
      setActiveView("server");
    }
  };

  useEffect(() => {
    const handleSelectServerEvent = (e: Event) => {
      const codeOrId = String((e as CustomEvent<string | undefined>).detail || "").trim().toUpperCase();
      if (!codeOrId) return;
      const target = servers.find(
        (s) => s.id?.toUpperCase() === codeOrId || s.roomCode?.toUpperCase() === codeOrId
      );
      if (target) {
        handleSelectServer(target.id);
      } else if (refreshServers) {
        Promise.resolve(refreshServers()).then((list) => {
          const freshList = Array.isArray(list) ? (list as ServerLike[]) : [];
          const found = freshList.find(
            (s) => s.id?.toUpperCase() === codeOrId || s.roomCode?.toUpperCase() === codeOrId
          );
          if (found) {
            handleSelectServer(found.id);
          }
        }).catch(console.error);
      }
    };

    window.addEventListener("onicord:select-server", handleSelectServerEvent);
    return () => {
      window.removeEventListener("onicord:select-server", handleSelectServerEvent);
    };
  }, [servers, handleSelectServer, refreshServers]);

  useEffect(() => {
    const handleNavigate = async (e: Event) => {
      const { roomCode, serverId, channelId } =
        (e as CustomEvent<{ roomCode?: string; serverId?: string; channelId?: string } | undefined>).detail || {};
      if (!roomCode && !serverId) return;

      let targetServer = servers.find(
        (s) =>
          (serverId && String(s.id).toUpperCase() === String(serverId).toUpperCase()) ||
          (roomCode && String(s.roomCode).toUpperCase() === String(roomCode).toUpperCase())
      );

      if (!targetServer && refreshServers) {
        try {
          const freshList = await refreshServers();
          if (Array.isArray(freshList)) {
            targetServer = freshList.find(
              (s) =>
                (serverId && String(s.id).toUpperCase() === String(serverId).toUpperCase()) ||
                (roomCode && String(s.roomCode).toUpperCase() === String(roomCode).toUpperCase())
            );
          }
        } catch (_) {}
      }

      if (targetServer) {
        const isCurrentServer =
          activeServer?.id === targetServer.id && activeView === "server";

        if (!isCurrentServer) {
          await handleSelectServer(targetServer.id);
        }

        if (channelId) {
          const delay = isCurrentServer ? 0 : 250;
          setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent("onicord:select-channel", {
                detail: { channelId, roomCode: targetServer.roomCode },
              })
            );
          }, delay);
        }
      }
    };

    window.addEventListener("onicord:navigate", handleNavigate);
    return () => window.removeEventListener("onicord:navigate", handleNavigate);
  }, [servers, activeServer, activeView, handleSelectServer]);

  const isRestrictedDemo =
    Boolean((window as { __ONICORD_DEMO__?: unknown }).__ONICORD_DEMO__) &&
    !(typeof window !== "undefined" && new URLSearchParams(window.location.search).get("full") === "1");

  const handleSelectHome = () => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    if (isRestrictedDemo) return;
    setActiveView("home");
  };

  const handleSelectView = (viewName: string) => {
    if (isRestrictedDemo && viewName !== "server") return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setActiveView(viewName);
  };

  const handleServerContextMenu = (e: ReactMouseEvent<HTMLElement>, targetServer: ServerLike) => {
    if (e) e.preventDefault();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      server: targetServer,
    });
  };

  const handleLeaveRoom = async () => {
    try {
      await window.electronAPI?.leaveRoom?.();
    } catch (err) {}
    setCurrentConnectedServerId(null);
    setActiveServer(null);
    setActiveView("home");
  };

  useEffect(() => {
    if (!window.electronAPI) return;

    const isEvictedFromActive = (evictedCode: string | null | undefined) => {
      if (!evictedCode || !activeServer) return false;
      const target = String(evictedCode).trim().toUpperCase();
      const activeCode = String(activeServer.roomCode || activeServer.id || "").trim().toUpperCase();
      const activeId = String(activeServer.id || "").trim().toUpperCase();
      return target === activeCode || target === activeId;
    };

    const unsubBanned = window.electronAPI.on("server:banned", (raw: unknown) => {
      const data = raw as { name?: string; roomCode?: string } | null | undefined;
      setEvictionModal({
        title: "Baneado del servidor",
        message: `Has sido baneado de "${data?.name || "este servidor"}". No podrás volver a ingresar a menos que un administrador te desbanee.`,
      });
      if (!data?.roomCode || isEvictedFromActive(data.roomCode)) {
        setCurrentConnectedServerId(null);
        setActiveServer(null);
        setActiveView("home");
      }
      refreshServers?.();
    });

    const unsubKicked = window.electronAPI.on("server:kicked", (raw: unknown) => {
      const data = raw as { name?: string; roomCode?: string } | null | undefined;
      setEvictionModal({
        title: "Expulsado del servidor",
        message: `Has sido expulsado de "${data?.name || "este servidor"}".`,
      });
      if (!data?.roomCode || isEvictedFromActive(data.roomCode)) {
        setCurrentConnectedServerId(null);
        setActiveServer(null);
        setActiveView("home");
      }
      refreshServers?.();
    });

    return () => {
      unsubBanned();
      unsubKicked();
    };
  }, [refreshServers, setActiveServer, activeServer]);

  const railSaveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const handleUpdateRailLayout = ({ serverFolders, serverOrder }: { serverFolders: unknown[]; serverOrder: unknown[] }) => {
    const optimisticProfile = {
      ...profile,
      serverFolders,
      serverOrder,
    };
    onProfileChange?.(optimisticProfile);

    if (window.electronAPI?.saveProfile) {
      railSaveQueueRef.current = railSaveQueueRef.current
        .then(async () => {
          const saved = await window.electronAPI?.saveProfile(optimisticProfile);
          if (saved) onProfileChange?.(saved);
        })
        .catch((err) => {
          console.error("Error al actualizar layout de servidores:", err);
        });
    }
  };

  const handleUpdateFolders = async (nextFolders: unknown[]) => {
    handleUpdateRailLayout({
      serverFolders: nextFolders,
      serverOrder: profile?.serverOrder || [],
    });
  };

  const isServerActive = activeView === "server" && Boolean(activeServer);
  const isDiscoverActive = activeView === "discover";
  const isHomeActive = !isServerActive && !isDiscoverActive;

  return (
    <div className="flex h-full w-full overflow-hidden bg-onicord-mantle p-3 gap-onicord-gap flex-row font-sans box-border select-none">
      <div className="h-full shrink-0 flex flex-col bg-onicord-base rounded-onicord-outer-p4 border border-onicord-island overflow-hidden">
        <ServerRail
          servers={servers}
          folders={profile?.serverFolders || []}
          serverOrder={profile?.serverOrder || []}
          onUpdateFolders={handleUpdateFolders}
          onUpdateRailLayout={handleUpdateRailLayout}
          activeServerId={isServerActive && activeServer ? activeServer.id : null}
          currentVoiceServerId={currentVoiceServerId}
          activeView={activeView}
          onSelectView={handleSelectView}
          onSelectHome={handleSelectHome}
          onSelectServer={handleSelectServer}
          onAdd={() => {
            if ((window as { __ONICORD_DEMO__?: unknown }).__ONICORD_DEMO__) return;
            setShowAddModal(true);
          }}
          onServerContextMenu={handleServerContextMenu}
          onOpenAppSettings={handleOpenAppSettings}
          getServerUnreadCount={getServerUnreadCount}
          mutedServers={mutedServers}
        />
      </div>

      <div className="flex-1 min-w-0 h-full relative flex-shrink overflow-hidden">
        <div
          className={`w-full h-full transition-opacity duration-normal ease-out ${
            isServerActive
              ? "opacity-100 pointer-events-auto"
              : "opacity-0 pointer-events-none absolute inset-0 invisible"
          }`}
        >
          <Suspense fallback={null}>
            <RoomView
              key={activeServer?.id || "empty-server"}
              profile={profile}
              server={activeServer || servers[0] || {}}
              servers={servers}
              onLeave={handleLeaveRoom}
              onSwitchServer={handleSelectServer}
              onRefreshServers={refreshServers}
              onServerUpdated={(updated) => {
                if (updated?.id) onServerUpdated?.(updated as ServerLike);
              }}
              onProfileChange={onProfileChange}
              onOpenAppSettings={handleOpenAppSettings}
              getChannelUnreadCount={getChannelUnreadCount}
              markChannelAsRead={markChannelAsRead}
              musicState={sharedMusicState} 
              onChannelChange={setActiveChannelId}
            />
          </Suspense>
        </div>
        <div
          className={`w-full h-full pl-[var(--gap)] box-border overflow-hidden transition-opacity duration-normal ease-out ${
            isHomeActive
              ? "opacity-100 pointer-events-auto"
              : "opacity-0 pointer-events-none absolute inset-0 invisible"
          }`}
        >
          <Suspense fallback={null}>
            <HomeDashboardV2
              key={bentoResetKey}
              isActive={isHomeActive}
              profile={profile}
              servers={servers}
              peers={onlinePeers}
              currentConnectedServerId={currentConnectedServerId}
              {...({ onAddServer: () => setShowAddModal(true) } as Record<string, unknown>)}
              musicState={sharedMusicState}
              activeGame={activeGame}
            />
          </Suspense>
        </div>

        {/* Native Discover View */}
        <div
          className={`w-full h-full pl-[var(--gap)] box-border overflow-hidden transition-opacity duration-normal ease-out ${
            isDiscoverActive
              ? "opacity-100 pointer-events-auto"
              : "opacity-0 pointer-events-none absolute inset-0 invisible"
          }`}
        >
          {isDiscoverActive && (
            <Suspense fallback={null}>
              <DiscoverView
                profile={profile}
                servers={servers}
                onSelectServer={(target) => handleSelectServer(target as ServerLike | string | null)}
                onRefreshServers={refreshServers ? async () => { await refreshServers(); } : undefined}
              />
            </Suspense>
          )}
        </div>
      </div>

      {isAppSettingsOpen && (
        <Suspense fallback={null}>
          <AppSettingsModal
            profile={profile}
            onSaved={(saved) => onProfileChange?.(saved)}
            onClose={() => {
              setIsAppSettingsOpen(false);
              setAppSettingsInitialFeatureId(null);
            }}
            servers={servers}
            currentServer={activeServer}
            activeServerId={activeServer?.id}
            onDeleteAccount={() => onDeleteAccount?.()}
            initialSection={appSettingsInitialSection}
            initialFeatureId={appSettingsInitialFeatureId}
            initialServerScope={appSettingsInitialServerScope}
          />
        </Suspense>
      )}

      {showAddModal && (
        <Suspense fallback={null}>
          <AddServerModal
            profile={profile}
            onClose={() => setShowAddModal(false)}
            onCreated={async (newServer: unknown) => {
              const srv = newServer as ServerLike;
              setShowAddModal(false);
              await refreshServers?.();
              await enterServerProcess(srv, profile);
              setCurrentConnectedServerId(srv.id);
              setActiveView("server");
            }}
          />
        </Suspense>
      )}
      {showSettings && settingsServer && (
        <Suspense fallback={null}>
          <ServerSettingsModal
            server={servers.find((s) => s.id === settingsServer.id) || settingsServer}
            peers={settingsServer.id === currentConnectedServerId ? onlinePeers : []}
            profile={profile}
            onClose={() => {
              setShowSettings(false);
              setSettingsServer(null);
            }}
            onSave={(updatedServer: ServerLike) => {
              if (!updatedServer) return;
              onServerUpdated?.(updatedServer);
              setSettingsServer((prev) =>
                prev && prev.id === updatedServer.id ? { ...prev, ...updatedServer } : prev
              );
              if (activeServer && activeServer.id === updatedServer.id) {
                setActiveServer((prev) => (prev ? { ...prev, ...updatedServer } : updatedServer));
              }
            }}
            onSaved={async (updatedServer: ServerLike) => {
              if (onServerUpdated) {
                onServerUpdated(updatedServer);
              }
              if (activeServer && activeServer.id === updatedServer.id) {
                setActiveServer(updatedServer);
              }
              await refreshServers?.();
              setShowSettings(false);
              setSettingsServer(null);
            }}
          />
        </Suspense>
      )}

      {contextMenu &&
        !showSettings &&
        (() => {
          const { server } = contextMenu;
          const menuItems: ContextMenuEntry[] = [];

          menuItems.push({
            label: t("contextMenu.markServerAsRead", "Marcar como leído"),
            icon: <MaterialIcon name="done_all" size={18} />,
            onClick: () => {
              if (server.roomCode) markServerAsRead(server.roomCode);
              setContextMenu(null);
            },
          });

          menuItems.push({
            label: t("contextMenu.serverSettings"),
            icon: <MaterialIcon name="settings" size="base" />,
            onClick: () => {
              setSettingsServer(server);
              setShowSettings(true);
            },
          });

          const isMuted = Boolean(server.roomCode && mutedServers.includes(server.roomCode));

          menuItems.push({
            label: isMuted ? t("contextMenu.unmuteServer") : t("contextMenu.muteServer"),
            icon: <MaterialIcon name={isMuted ? "notifications_active" : "notifications_off"} size={18} />,
            onClick: () => {
              if (server.roomCode) toggleMuteServer(server.roomCode);
            },
          });

          menuItems.push("SEPARATOR");

          menuItems.push({
            label: server.isOwner ? t("contextMenu.deleteServer") : t("contextMenu.leaveServer"),
            icon: <MaterialIcon name="delete" size="base" />,
            variant: "danger",
            onClick: () => {
              setServerToDelete(server);
            },
          });

          return (
            <ContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              title={server.name}
              items={menuItems}
              onClose={() => setContextMenu(null)}
            />
          );
        })()}

      {serverToDelete && (
        <Suspense fallback={null}>
          <DeleteServerModal
            server={serverToDelete}
            onClose={() => setServerToDelete(null)}
            onConfirm={async () => {
              const targetId = serverToDelete.id;
              setServerToDelete(null);

              if (document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
              }

              const activeConnUpper = String(currentConnectedServerId || "").trim().toUpperCase();
              const targetUpper = String(targetId || "").trim().toUpperCase();

              if (activeConnUpper && targetUpper && activeConnUpper === targetUpper) {
                setCurrentConnectedServerId(null);
                setActiveServer(null);
                await new Promise((resolve) => requestAnimationFrame(resolve));
              }

              try {
                await window.electronAPI?.deleteServer(targetId);
                await refreshServers?.();
              } catch (err) {
                console.error("Error al remover servidor del disco:", err);
              }
            }}
          />
        </Suspense>
      )}

      {isQuickSwitcherOpen && (
        <Suspense fallback={null}>
          <QuickSwitcherModal
            isOpen={isQuickSwitcherOpen}
            onClose={() => setIsQuickSwitcherOpen(false)}
            servers={servers}
            activeServerId={activeServer?.id || null}
            activeServer={activeServer}
            isInRoom={activeView === "server" && Boolean(activeServer)}
            peers={onlinePeers as never}
            profile={profile}
            onSelectServer={(serverId) => handleSelectServer(serverId)}
            onGoHome={() => setActiveView("home")}
            onOpenDiscover={() => setActiveView("discover")}
            onOpenSettings={handleOpenAppSettings}
            onOpenServerSettings={() => {
              if (activeServer) {
                setSettingsServer(activeServer);
                setShowSettings(true);
              }
            }}
          />
        </Suspense>
      )}

      {evictionModal && (
        <ConfirmDialogModal
          isOpen={Boolean(evictionModal)}
          title={evictionModal.title}
          message={evictionModal.message}
          confirmLabel="Entendido"
          type="alert"
          onConfirm={() => setEvictionModal(null)}
        />
      )}
    </div>
  );
}

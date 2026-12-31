import { useState, useEffect, useMemo, lazy, Suspense, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";

const ScreenShareModal = lazy(() => import("../modals/ScreenShareModal"));
import UserListItem from "../ui/UserListItem";
import NetworkPopover from "../ui/NetworkPopover";
import ContextMenu, { type ContextMenuEntry } from "../ui/ContextMenu";
import Tooltip from "../ui/Tooltip";
import MaterialIcon from "../icons/MaterialIcon";
import { useStreamerModeStore } from "../../stores/useStreamerModeStore";
import { notificationManager } from "../../lib/notificationManager";
import { useAudioDevices } from "../../hooks/useAudioDevices";
import {
  WebcamStreamCompositor,
  DESKTOP_AUDIO_CONSTRAINTS,
  acquireWebcamStream,
  acquireSystemAudioOnlyStream,
  type PipPosition,
} from "../../lib/voice/webcamCompositor";

interface VoiceControlButton {
  pluginId: string;
  id: string;
  icon?: string;
  badge?: boolean;
  tooltip?: string;
  tooltips?: Record<string, string> | null;
  locales?: Record<string, { voiceTooltip?: string; name?: string }> | null;
  pluginName?: string;
  [key: string]: unknown;
}

interface InstalledPluginInfo {
  id: string;
  enabled?: boolean;
  voiceControlButtons?: Array<{ id: string; tooltips?: Record<string, string> }>;
  locales?: Record<string, { voiceTooltip?: string; name?: string }>;
  [key: string]: unknown;
}

interface PeerStatsEntry {
  ping?: number;
  packetLoss?: number;
  [key: string]: unknown;
}

interface VoiceManagerLike {
  subscribePeerStats?: (cb: (snapshot: Record<string, PeerStatsEntry>) => void) => () => void;
  getLivePeerStats?: () => Record<string, PeerStatsEntry>;
  applyDeviceSettings?: (updates: Record<string, unknown>) => void;
  micErrorName?: string;
  [key: string]: unknown;
}

interface UserPanelProfile {
  nickname?: string;
  avatar?: string | null;
  status?: string;
  showRichPresence?: boolean;
  audio?: {
    inputDeviceId?: string;
    inputDeviceLabel?: string;
    outputDeviceId?: string;
    outputDeviceLabel?: string;
    videoDeviceId?: string;
    [key: string]: unknown;
  };
  general?: {
    alwaysRelayVoice?: boolean;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface StreamStartOptions {
  mode?: string;
  resolution?: string;
  gameMode?: boolean;
  includeAudio?: boolean;
  includeWebcam?: boolean;
  webcamDeviceId?: string;
  webcamPosition?: string;
  webcamMirror?: boolean;
  [key: string]: unknown;
}

interface UserPanelProps {
  profile?: UserPanelProfile | null;
  effectiveProfile?: UserPanelProfile | null;
  inVoice?: boolean;
  muted?: boolean;
  deafened?: boolean;
  voiceServerName?: string;
  voiceChannelName?: string;
  onToggleMute?: () => void;
  onToggleDeafen?: () => void;
  onDisconnect?: () => void;
  onOpenAppSettings?: (tab?: string) => void;
  onOpenServerSettings?: () => void;
  onStreamStarted?: (
    stream: MediaStream | null,
    options: StreamStartOptions,
    compositor: WebcamStreamCompositor | null
  ) => void;
  activeGame?: { name?: string; [key: string]: unknown } | null;
  customStatus?: string | null;
  connected?: boolean;
  networkTopology?: string;
  sfuHostId?: string | null;
  localPeerId?: string | null;
  voiceMembers?: unknown[];
  managerRef?: { current: VoiceManagerLike | null } | null;
  micHardwareError?: boolean;
  micErrorMessage?: string | null;
  voiceConnectionState?: string;
  onRetryMicrophone?: (() => void) | null;
  onReconnectVoice?: (() => void) | null;
  onProfileChange?: (profile: UserPanelProfile) => void;
  canShareVideo?: boolean;
}

export default function UserPanel({
  profile,
  effectiveProfile = null,
  inVoice,
  muted,
  deafened,
  voiceServerName,
  voiceChannelName,
  onToggleMute,
  onToggleDeafen,
  onDisconnect,
  onOpenAppSettings,
  onOpenServerSettings,
  onStreamStarted,
  activeGame,
  customStatus,
  connected = true,
  networkTopology = "mesh",
  sfuHostId = null,
  localPeerId = null,
  voiceMembers = [],
  managerRef = null,
  micHardwareError = false,
  micErrorMessage = null,
  voiceConnectionState = "connected",
  onRetryMicrophone = null,
  onReconnectVoice = null,
  onProfileChange,
  canShareVideo = true,
}: UserPanelProps) {
  const { t, i18n } = useTranslation();
  const isStreamerMode = useStreamerModeStore((s) => s.isStreamerMode);
  const detectedApp = useStreamerModeStore((s) => s.detectedApp);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const [isNetworkPinned, setIsNetworkPinned] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [deviceMenu, setDeviceMenu] = useState<{
    type: "input" | "output";
    x: number;
    y: number;
  } | null>(null); // { type: 'input' | 'output', x, y }
  const [isNetworkDegraded, setIsNetworkDegraded] = useState(false);
  const [voiceButtons, setVoiceButtons] = useState<VoiceControlButton[]>([]);
  const { inputs, outputs } = useAudioDevices(Boolean(deviceMenu));

  useEffect(() => {
    let isMounted = true;
    const enrichButtonsWithLocales = (
      btns: VoiceControlButton[],
      installedList: InstalledPluginInfo[]
    ): VoiceControlButton[] => {
      if (!Array.isArray(btns)) return [];
      const byId = new Map((installedList || []).map((p) => [p.id, p]));
      return btns.map((b) => {
        const p = byId.get(b.pluginId);
        const manifestBtn = p?.voiceControlButtons?.find((mb) => mb.id === b.id);
        return {
          ...b,
          tooltips: b.tooltips || manifestBtn?.tooltips || null,
          locales: b.locales || p?.locales || null,
        };
      });
    };

    let cachedInstalled: InstalledPluginInfo[] = [];
    const syncVoiceButtons = async () => {
      if (!window.electronAPI?.getVoiceControlButtons) return;
      try {
        let buttons = (await window.electronAPI.getVoiceControlButtons()) as VoiceControlButton[];
        if (window.electronAPI?.listPlugins) {
          cachedInstalled = ((await window.electronAPI.listPlugins()) ||
            []) as InstalledPluginInfo[];
          if (window.electronAPI?.reloadPlugin) {
            const activePluginIds = new Set((buttons || []).map((b) => b.pluginId));
            let reloadedAny = false;
            for (const p of cachedInstalled) {
              if (
                p.enabled !== false &&
                Array.isArray(p.voiceControlButtons) &&
                p.voiceControlButtons.length > 0 &&
                !activePluginIds.has(p.id)
              ) {
                await window.electronAPI.reloadPlugin(p.id);
                reloadedAny = true;
              }
            }
            if (reloadedAny) {
              buttons =
                (await window.electronAPI.getVoiceControlButtons()) as VoiceControlButton[];
            }
          }
        }
        if (isMounted && Array.isArray(buttons)) {
          setVoiceButtons(enrichButtonsWithLocales(buttons, cachedInstalled));
        }
      } catch (err) {
        console.error("[UserPanel] Error sincronizando botones de voz:", err);
      }
    };

    syncVoiceButtons();

    const unsub = window.electronAPI?.onVoiceControlButtonsUpdated?.((buttons) => {
      if (isMounted && Array.isArray(buttons)) {
        setVoiceButtons(
          enrichButtonsWithLocales(buttons as VoiceControlButton[], cachedInstalled)
        );
      }
    });

    return () => {
      isMounted = false;
      unsub?.();
    };
  }, []);

  useEffect(() => {
    if (!inVoice) {
      if (isModalOpen) setIsModalOpen(false);
      setIsNetworkPinned(false);
      setTargetRect(null);
      setIsNetworkDegraded(false);
    }
  }, [inVoice, isModalOpen]);

  useEffect(() => {
    if (!inVoice) return undefined;
    const manager = managerRef?.current;
    if (!manager?.subscribePeerStats) return undefined;
    const evaluateStats = (snapshot: Record<string, PeerStatsEntry> | undefined) => {
      let degraded = false;
      for (const s of Object.values(snapshot || {})) {
        if (
          (typeof s?.ping === "number" && s.ping >= 180) ||
          (typeof s?.packetLoss === "number" && s.packetLoss >= 5)
        ) {
          degraded = true;
          break;
        }
      }
      setIsNetworkDegraded(degraded);
    };
    evaluateStats(manager.getLivePeerStats?.());
    return manager.subscribePeerStats(evaluateStats);
  }, [inVoice, managerRef, voiceConnectionState]);

  useEffect(() => {
    if (!canShareVideo && isModalOpen) {
      setIsModalOpen(false);
    }
  }, [canShareVideo, isModalOpen]);

  const handleStatusSelect = async (status: string) => {
    localStorage.setItem("onicord_explicit_status", status);
    if (window.electronAPI?.saveProfile) {
      try {
        const saved = (await window.electronAPI.saveProfile({
          ...profile,
          nickname: profile?.nickname || "",
          status,
        } as Parameters<typeof window.electronAPI.saveProfile>[0])) as UserPanelProfile;
        onProfileChange?.(saved);
      } catch (err) {
        console.error("Error al actualizar estado del perfil:", err);
      }
    }
    setContextMenu(null);
  };

  const handleUserPanelContextMenu = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
    });
  };

  const handleMouseEnter = (e: MouseEvent<HTMLButtonElement>) => {
    if (isNetworkPinned) return;
    setTargetRect(e.currentTarget.getBoundingClientRect());
  };

  const handleMouseLeave = () => {
    if (isNetworkPinned) return;
    setTargetRect(null);
  };

  const handleToggleNetworkPopover = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (isNetworkPinned) {
      setIsNetworkPinned(false);
      setTargetRect(null);
    } else {
      setTargetRect(e.currentTarget.getBoundingClientRect());
      setIsNetworkPinned(true);
    }
  };

  const handleSwitchAudioDevice = async (
    type: "input" | "output",
    device: { deviceId?: string; label?: string }
  ) => {
    setDeviceMenu(null);
    const updates =
      type === "input"
        ? { inputDeviceId: device.deviceId || "", inputDeviceLabel: device.label || "" }
        : { outputDeviceId: device.deviceId || "", outputDeviceLabel: device.label || "" };
    const nextProfile: UserPanelProfile = {
      ...profile,
      audio: {
        ...(profile?.audio || {}),
        ...updates,
      },
    };
    if (window.electronAPI?.saveProfile) {
      try {
        const saved = (await window.electronAPI.saveProfile(
          nextProfile as Parameters<typeof window.electronAPI.saveProfile>[0]
        )) as UserPanelProfile;
        onProfileChange?.(saved);
      } catch (err) {
        console.error("[UserPanel] Error cambiando dispositivo de audio:", err);
      }
    }
    managerRef?.current?.applyDeviceSettings?.(updates);
  };

  const handleDeviceContextMenu = (
    e: MouseEvent<HTMLButtonElement>,
    type: "input" | "output"
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setDeviceMenu({ type, x: e.clientX, y: e.clientY });
  };

  const handleSelectSource = async (
    source: { id?: string } | null | undefined,
    resolution: string,
    streamOptions: StreamStartOptions = {}
  ) => {
    setIsModalOpen(false);
    if (!canShareVideo) return;

    const isGameMode = Boolean(streamOptions.gameMode);
    const includeAudio = streamOptions?.includeAudio !== false;
    const mode = streamOptions?.mode === "camera" ? "camera" : "screen";
    const includeWebcam = mode === "camera" ? true : Boolean(streamOptions?.includeWebcam);
    const webcamDeviceId =
      streamOptions?.webcamDeviceId ||
      profile?.audio?.videoDeviceId ||
      localStorage.getItem("onicord_preferred_webcam") ||
      "";
    const webcamPosition = streamOptions?.webcamPosition || "bottom-right";
    const webcamMirror = streamOptions?.webcamMirror !== false;

    const fullOptions = {
      ...streamOptions,
      mode,
      resolution,
      gameMode: isGameMode,
      includeAudio,
      includeWebcam,
      webcamDeviceId,
      webcamPosition,
      webcamMirror,
    };

    // Mode 1: Camera-only stream (uses voice channel mic + optional system audio)
    if (mode === "camera") {
      let camStream: MediaStream | null = null;
      let sysAudioStream: MediaStream | null = null;
      try {
        camStream = await acquireWebcamStream({
          deviceId: webcamDeviceId,
          resolution,
          gameMode: isGameMode,
          isPipOverlay: false,
        });

        if (includeAudio) {
          sysAudioStream = await acquireSystemAudioOnlyStream();
        }

        const compositor = new WebcamStreamCompositor(sysAudioStream!, camStream!, {
          mode: "camera",
          position: webcamPosition as PipPosition,
          mirror: webcamMirror,
          gameMode: isGameMode,
        });

        onStreamStarted?.(compositor.outputStream, fullOptions, compositor);
      } catch (err: unknown) {
        console.error("[Camera Stream] Error al iniciar transmisión con cámara:", err);
        camStream?.getTracks().forEach((tr) => tr.stop());
        sysAudioStream?.getTracks().forEach((tr) => tr.stop());
        notificationManager.showToast(
          t("voice.errorTitle", "Error de Video"),
          (err instanceof Error ? err.message : "") ||
            t("screenShare.cameraPermissionError", "No se pudo acceder a la cámara web."),
          "danger"
        );
      }
      return;
    }

    // Mode 2: Screen / Window capture (with optional webcam PiP overlay & system audio)
    const videoConstraints: Record<string, unknown> = {
      chromeMediaSource: "desktop",
      chromeMediaSourceId: source?.id,
      minFrameRate: isGameMode ? 30 : 15,
    };

    if (resolution === "1080") {
      videoConstraints.maxWidth = 1920;
      videoConstraints.maxHeight = 1080;
      videoConstraints.maxFrameRate = isGameMode ? 60 : 30;
    } else if (resolution === "720") {
      videoConstraints.maxWidth = 1280;
      videoConstraints.maxHeight = 720;
      videoConstraints.maxFrameRate = isGameMode ? 60 : 30;
    } else if (resolution === "480") {
      videoConstraints.maxWidth = 854;
      videoConstraints.maxHeight = 480;
      videoConstraints.maxFrameRate = isGameMode ? 60 : 30;
    } else {
      videoConstraints.maxFrameRate = isGameMode ? 60 : 30;
    }

    let screenStream: MediaStream | null = null;
    if (includeAudio) {
      try {
        // Attempt desktop capture with audio first (mandatory: chromeMediaSource: "desktop")
        screenStream = await navigator.mediaDevices.getUserMedia({
          audio: DESKTOP_AUDIO_CONSTRAINTS as MediaTrackConstraints,
          video: { mandatory: videoConstraints } as MediaTrackConstraints,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "";
        const name = err instanceof Error ? err.name : "";
        console.warn("[Screen Share] Captura con audio no disponible en esta fuente, intentando sin audio:", msg);
        if (name === "NotAllowedError") return;
      }
    }

    if (!screenStream) {
      try {
        screenStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { mandatory: videoConstraints } as MediaTrackConstraints,
        });
      } catch (fallbackErr) {
        console.error("Error al capturar pantalla (fallback sin audio):", fallbackErr);
        return;
      }
    }

    if (includeWebcam) {
      try {
        const camStream = await acquireWebcamStream({
          deviceId: webcamDeviceId,
          resolution,
          gameMode: isGameMode,
          isPipOverlay: true,
        });
        const compositor = new WebcamStreamCompositor(screenStream!, camStream!, {
          mode: "screen",
          position: webcamPosition as PipPosition,
          mirror: webcamMirror,
          gameMode: isGameMode,
        });
        onStreamStarted?.(compositor.outputStream, fullOptions, compositor);
        return;
      } catch (camErr: unknown) {
        const msg = camErr instanceof Error ? camErr.message : "";
        console.warn("[Screen Share] No se pudo activar webcam superpuesta:", msg);
        notificationManager.showToast(
          t("screenShare.webcamOverlay", "Webcam"),
          msg ||
            t("screenShare.cameraPermissionError", "No se pudo acceder a la cámara web."),
          "warning"
        );
        onStreamStarted?.(screenStream, { ...fullOptions, includeWebcam: false }, null);
        return;
      }
    }

    onStreamStarted?.(screenStream, { ...fullOptions, includeWebcam: false }, null);
  };

  const displayProfile = effectiveProfile || profile;
  const displayActivity =
    (displayProfile?.showRichPresence ?? profile?.showRichPresence) !== false
      ? activeGame
      : null;

  const avatarStatus = !connected
    ? "offline"
    : isStreamerMode
      ? inVoice && (muted || deafened)
        ? "muted"
        : "streamer"
      : inVoice
        ? muted || deafened
          ? "muted"
          : "voice"
        : (profile?.status || "online");

  let subtitleText = null;
  if (!connected) {
    subtitleText = t("userPanel.offline");
  } else if (customStatus) {
    subtitleText = customStatus;
  } else if (inVoice && deafened) {
    subtitleText = t("userPanel.deafened");
  } else if (inVoice && muted) {
    subtitleText = t("userPanel.muted");
  } else if (inVoice) {
    subtitleText = t("userPanel.inVoiceChannel");
  } else if (isStreamerMode) {
    subtitleText = detectedApp
      ? t("settings.general.streamerModeStreaming", "Transmitiendo ({{app}})", { app: detectedApp })
      : t("settings.general.streamerMode", "Modo Streamer");
  } else if (!displayActivity?.name) {
    subtitleText = t("userPanel.online");
  }

  const uniqueVoiceButtons = useMemo(() => {
    const seen = new Set();
    return voiceButtons.filter((btn) => {
      const key = `${btn.pluginId}-${btn.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [voiceButtons]);

  const renderVoiceControls = () => {
    return (
      <div className="flex shrink-0 items-center gap-1.5 ml-2">
        {/* Dynamic addon control buttons for voice channels */}
        {uniqueVoiceButtons.map((btn) => {
          const isImage = typeof btn.icon === "string" && (
            btn.icon.startsWith("http://") ||
            btn.icon.startsWith("https://") ||
            btn.icon.startsWith("data:") ||
            btn.icon.startsWith("onicord-media://") ||
            btn.icon.endsWith(".svg") ||
            btn.icon.endsWith(".png")
          );

          const currentLang = (i18n.language || "es").split("-")[0].toLowerCase();
          const resolvedTooltip =
            btn.tooltips?.[currentLang] ||
            btn.locales?.[currentLang]?.voiceTooltip ||
            btn.tooltip ||
            btn.locales?.[currentLang]?.name ||
            btn.pluginName ||
            t("common.plugin", "Complemento");

          return (
            <div
              key={`${btn.pluginId}-${btn.id}`}
              className={`overflow-hidden transition-all duration-relaxed ease-in-out flex items-center justify-center shrink-0 ${
                inVoice
                  ? "w-8 opacity-100 scale-100 pointer-events-auto"
                  : "w-0 opacity-0 scale-75 pointer-events-none -mr-1.5"
              }`}
            >
              <Tooltip content={resolvedTooltip} side="top">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    window.electronAPI?.triggerVoiceControlButton?.(btn.pluginId, btn.id, {
                      language: currentLang,
                    });
                  }}
                  className="onicord-icon-btn text-onicord-text hover:text-onicord-accent transition-colors flex items-center justify-center relative group shrink-0"
                >
                  {isImage ? (
                    <img
                      src={btn.icon}
                      alt={resolvedTooltip}
                      className="w-5 h-5 object-contain"
                    />
                  ) : (
                    <MaterialIcon name={btn.icon || "extension"} size="lg" />
                  )}
                  {btn.badge && (
                    <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-onicord-accent" />
                  )}
                </button>
              </Tooltip>
            </div>
          );
        })}

        {/* Screen share button */}
        <div
          className={`overflow-hidden transition-all duration-relaxed ease-in-out flex items-center justify-center shrink-0 ${
            inVoice
              ? "w-8 opacity-100 scale-100 pointer-events-auto"
              : "w-0 opacity-0 scale-75 pointer-events-none -mr-1.5"
          }`}
        >
          <Tooltip
            content={
              canShareVideo
                ? t("userPanel.shareScreen")
                : t("userPanel.noShareVideoPermission", "Sin permisos para transmitir pantalla en este servidor")
            }
            side="top"
          >
            <button
              type="button"
              disabled={!canShareVideo}
              onClick={(e) => {
                e.stopPropagation();
                if (!canShareVideo) return;
                setIsModalOpen(true);
              }}
              className={`onicord-icon-btn shrink-0 ${!canShareVideo ? "opacity-35 !cursor-not-allowed pointer-events-none" : ""}`}
            >
              <MaterialIcon name="screen_share" size="lg" />
            </button>
          </Tooltip>
        </div>

        {/* Mute toggle button */}
        <Tooltip
          content={
            micHardwareError
              ? `${micErrorMessage || t("voice.listenOnlyNotice")} · ${t("userPanel.micRetryHint")}`
              : muted
                ? t("userPanel.unmute")
                : t("userPanel.mute")
          }
          side="top"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (micHardwareError && onRetryMicrophone) {
                onRetryMicrophone();
                return;
              }
              onToggleMute?.();
            }}
            onContextMenu={(e) => handleDeviceContextMenu(e, "input")}
            className={`onicord-icon-btn relative shrink-0 ${
              micHardwareError
                ? "text-onicord-warning"
                : muted
                  ? "onicord-icon-btn-active text-onicord-danger"
                  : ""
            }`}
          >
            {muted ? <MaterialIcon name="mic_off" size="lg" /> : <MaterialIcon name="mic" size="lg" />}
            {micHardwareError && (
              <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-onicord-warning-vivid ring-2 ring-onicord-base" />
            )}
          </button>
        </Tooltip>

        {/* Deafen toggle button */}
        <Tooltip content={deafened ? t("userPanel.undeafen") : t("userPanel.deafen")} side="top">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleDeafen?.();
            }}
            onContextMenu={(e) => handleDeviceContextMenu(e, "output")}
            className={`onicord-icon-btn shrink-0 ${deafened ? "onicord-icon-btn-active text-onicord-danger" : ""}`}
          >
            {deafened ? <MaterialIcon name="headset_off" size="lg" /> : <MaterialIcon name="headset_mic" size="lg" />}
          </button>
        </Tooltip>

        {/* Voice disconnect button */}
        <div
          className={`overflow-hidden transition-all duration-relaxed ease-in-out flex items-center justify-center shrink-0 ${
            inVoice
              ? "w-8 opacity-100 scale-100 pointer-events-auto"
              : "w-0 opacity-0 scale-75 pointer-events-none -ml-1.5"
          }`}
        >
          <Tooltip content={t("userPanel.disconnect")} side="top">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDisconnect?.();
              }}
              className="onicord-icon-btn onicord-icon-btn-danger shrink-0"
            >
              <MaterialIcon name="call_end" size="lg" />
            </button>
          </Tooltip>
        </div>
      </div>
    );
  };

  const isVoiceConnecting = inVoice && voiceConnectionState === "connecting";
  const isVoiceReconnecting = inVoice && voiceConnectionState === "reconnecting";
  const isVoicePending = isVoiceConnecting || isVoiceReconnecting;
  const voiceBadgeClass = isVoicePending
    ? "onicord-btn-warning"
    : isNetworkDegraded
      ? "onicord-btn-danger-icon"
      : "onicord-btn-success";
  const voiceTitleText = isVoiceConnecting
    ? t("userPanel.voiceConnecting")
    : isVoiceReconnecting
      ? t("userPanel.voiceReconnecting")
      : voiceServerName || t("userPanel.voiceConnected");

  const activeDeviceId =
    deviceMenu?.type === "input"
      ? profile?.audio?.inputDeviceId || ""
      : profile?.audio?.outputDeviceId || "";
  const availableDevices = deviceMenu?.type === "input" ? inputs : outputs;
  const deviceMenuItems: ContextMenuEntry[] = deviceMenu
    ? [
        ...availableDevices.map((d) => {
          const isSelected =
            activeDeviceId === d.deviceId ||
            (!activeDeviceId && d.deviceId === "default");
          return {
            label: d.label || t("userPanel.defaultDevice"),
            icon: (
              <MaterialIcon
                name={isSelected ? "check" : deviceMenu.type === "input" ? "mic" : "volume_up"}
                size="sm"
                className={isSelected ? "text-onicord-accent" : "text-onicord-muted"}
              />
            ),
            onClick: () => handleSwitchAudioDevice(deviceMenu.type, d),
          };
        }),
        "SEPARATOR",
        ...(deviceMenu.type === "input" && micHardwareError
          ? [
              {
                label:
                  managerRef?.current?.micErrorName === "NotAllowedError" ||
                  managerRef?.current?.micErrorName === "PermissionDeniedError"
                    ? t("userPanel.openMicPrivacySettings")
                    : t("userPanel.openSystemSoundSettings"),
                icon: <MaterialIcon name="open_in_new" size="sm" className="text-onicord-warning" />,
                onClick: () => {
                  const isPerm =
                    managerRef?.current?.micErrorName === "NotAllowedError" ||
                    managerRef?.current?.micErrorName === "PermissionDeniedError";
                  setDeviceMenu(null);
                  window.electronAPI?.openOsAudioSettings?.(isPerm ? "privacy-mic" : "sound");
                },
              },
            ]
          : []),
        {
          label: t("network.audioSettings"),
          icon: <MaterialIcon name="tune" size="sm" className="text-onicord-muted" />,
          onClick: () => {
            setDeviceMenu(null);
            onOpenAppSettings?.("audio");
          },
        },
      ]
    : [];

  return (
    <div className="w-full shrink-0 bg-onicord-base rounded-onicord-outer-p4 p-2 border border-onicord-island box-border flex flex-col overflow-hidden select-none">
      <div
        className={`overflow-hidden transition-all duration-relaxed ease-in-out ${
          inVoice
            ? "max-h-24 opacity-100 mb-0"
            : "max-h-0 opacity-0 pointer-events-none"
        }`}
      >
        <div className="onicord-user-panel-profile-btn">
          <button
            type="button"
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onClick={handleToggleNetworkPopover}
            aria-label={t("network.title")}
            className={`${voiceBadgeClass} cursor-pointer`}
          >
            <MaterialIcon name="podcasts" size="xl" className={isVoicePending ? "animate-pulse" : ""} />
          </button>
          <div className="min-w-0 flex-1">
            <p
              className={`truncate text-sm font-medium transition-colors duration-fast ${
                isVoicePending ? "text-onicord-warning" : "text-onicord-success"
              }`}
            >
              {voiceTitleText}
            </p>
            <p className="truncate text-xs font-medium text-onicord-muted">
              {voiceChannelName}
            </p>
          </div>
        </div>
        <hr className="my-2 border-onicord-border border-t-1" />
      </div>

      <div className="flex items-center justify-between w-full min-w-0">
        <div className="flex-1 min-w-0">
          <UserListItem
            as="button"
            className="onicord-user-panel-profile-btn w-full min-w-0 text-left cursor-pointer"
            nickname={displayProfile?.nickname ?? t("common.user")}
            avatar={displayProfile?.avatar}
            status={avatarStatus}
            isSelf={true}
            activity={displayActivity}
            customStatus={customStatus || null}
            fallbackSubtitle={subtitleText}
            avatarSize="md"
            showStatusDot={true}
            showFlame={false}
            onClick={() => onOpenAppSettings?.("profile")}
            onContextMenu={handleUserPanelContextMenu}
          />
        </div>
        {renderVoiceControls()}
      </div>

      {isModalOpen && (
        <Suspense fallback={null}>
          <ScreenShareModal
            isOpen={isModalOpen}
            onClose={() => setIsModalOpen(false)}
            onSelectSource={(src, res, opts) =>
              handleSelectSource(src, res, opts as unknown as StreamStartOptions)
            }
            preferredWebcamId={profile?.audio?.videoDeviceId || ""}
          />
        </Suspense>
      )}

      {targetRect && (
        <NetworkPopover
          rect={targetRect}
          networkTopology={networkTopology}
          sfuHostId={sfuHostId}
          localPeerId={localPeerId}
          voiceMembers={voiceMembers as Parameters<typeof NetworkPopover>[0]["voiceMembers"]}
          managerRef={managerRef}
          alwaysRelay={Boolean(profile?.general?.alwaysRelayVoice)}
          interactive={isNetworkPinned}
          onClose={() => {
            setIsNetworkPinned(false);
            setTargetRect(null);
          }}
          onReconnectVoice={onReconnectVoice}
          onOpenAudioSettings={() => onOpenAppSettings?.("audio")}
        />
      )}
      {deviceMenu && (
        <ContextMenu
          x={deviceMenu.x}
          y={deviceMenu.y}
          openUpward
          title={
            deviceMenu.type === "input"
              ? t("userPanel.inputDeviceTitle")
              : t("userPanel.outputDeviceTitle")
          }
          onClose={() => setDeviceMenu(null)}
          items={deviceMenuItems}
        />
      )}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          title={t("userPanel.setStatus", "Cambiar Estado")}
          onClose={() => setContextMenu(null)}
          items={[
            {
              label: t("status.online", "Conectado"),
              icon: <span className="w-2.5 h-2.5 rounded-full bg-onicord-status-online shrink-0" />,
              onClick: () => handleStatusSelect("online"),
            },
            {
              label: t("status.idle", "Ausente"),
              icon: <span className="w-2.5 h-2.5 rounded-full bg-onicord-status-idle shrink-0" />,
              onClick: () => handleStatusSelect("idle"),
            },
            {
              label: t("status.dnd", "No molestar"),
              icon: <span className="w-2.5 h-2.5 rounded-full bg-onicord-status-dnd shrink-0" />,
              onClick: () => handleStatusSelect("dnd"),
            },
            {
              label: t("status.invisible", "Invisible"),
              icon: <span className="w-2.5 h-2.5 rounded-full bg-onicord-status-offline shrink-0" />,
              onClick: () => handleStatusSelect("invisible"),
            },
          ]}
        />
      )}
    </div>
  );
}

import React, { useState, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import FloatingMediaBar from "../ui/FloatingMediaBar";
import Tooltip from "../ui/Tooltip";
import { useGamingSessionStore } from "../../stores/useGamingSessionStore";
import { soundEngine } from "../../lib/soundEngine";

interface RemotePlayGuest {
  gamepad?: boolean;
  mouse?: boolean;
  keyboard?: boolean;
  [key: string]: unknown;
}

interface RemotePlayPermissions {
  gamepad?: boolean;
  mouse?: boolean;
  keyboard?: boolean;
}

const QUALITY_PRESETS = [
  { id: "720p60", label: "720p · 60 FPS", width: 1280, height: 720, fps: 60, bitrateMbps: 10 },
  { id: "1080p60", label: "1080p · 60 FPS", width: 1920, height: 1080, fps: 60, bitrateMbps: 20 },
  { id: "1440p60", label: "1440p · 60 FPS", width: 2560, height: 1440, fps: 60, bitrateMbps: 35 },
];

export default function RemotePlayStage() {
  const { t } = useTranslation();
  const remotePlayStatus = useGamingSessionStore((s) => s.remotePlayStatus);
  const stageOpen = useGamingSessionStore((s) => s.stageOpen);
  const closeStage = useGamingSessionStore((s) => s.closeStage);
  const launchNativeMoonlight = useGamingSessionStore((s) => s.launchNativeMoonlight);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [qualityId, setQualityId] = useState("1080p60");
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [gamepadConnected, setGamepadConnected] = useState(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isHost = Boolean(remotePlayStatus.isHost);
  const guests = (
    Array.isArray(remotePlayStatus.guests) ? remotePlayStatus.guests : []
  ) as RemotePlayGuest[];
  const currentGuestSelf = guests.length > 0 ? guests[0] : null;
  const globalPerms = (remotePlayStatus.globalPermissions ||
    {}) as RemotePlayPermissions;
  const gamepadEnabled = Boolean(currentGuestSelf?.gamepad ?? globalPerms.gamepad);
  const mouseEnabled = Boolean(currentGuestSelf?.mouse ?? globalPerms.mouse);
  const keyboardEnabled = Boolean(currentGuestSelf?.keyboard ?? globalPerms.keyboard);
  const hostGameFocused = remotePlayStatus.hostGameFocused !== false;
  const allowPointerToIframe = mouseEnabled && hostGameFocused;
  const allowKeyboardToIframe = keyboardEnabled && hostGameFocused;
  const isViewOnly = !gamepadEnabled && !mouseEnabled && !keyboardEnabled;

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  useEffect(() => {
    const checkGamepads = () => {
      const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
      setGamepadConnected(Array.from(pads || []).some(Boolean));
    };
    checkGamepads();
    window.addEventListener("gamepadconnected", checkGamepads);
    window.addEventListener("gamepaddisconnected", checkGamepads);
    return () => {
      window.removeEventListener("gamepadconnected", checkGamepads);
      window.removeEventListener("gamepaddisconnected", checkGamepads);
    };
  }, []);

  useEffect(() => {
    if (!allowPointerToIframe && document.pointerLockElement) {
      try {
        document.exitPointerLock?.();
      } catch (_) {}
    }
  }, [allowPointerToIframe]);

  // Auto-focus iframe when keyboard is allowed without mouse so keystrokes reach the game (B8)
  useEffect(() => {
    if (allowKeyboardToIframe && !allowPointerToIframe) {
      iframeRef.current?.focus?.();
    }
  }, [allowKeyboardToIframe, allowPointerToIframe, remotePlayStatus.bridgeUrl]);

  const handleMouseMove = () => {
    setShowControls(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (isFullscreen) {
      hideTimerRef.current = setTimeout(() => setShowControls(false), 3000);
    }
  };

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, []);

  const handleToggleFullscreen = () => {
    soundEngine.playNav("select");
    if (!document.fullscreenElement) {
      stageRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const handleLaunchMoonlight = () => {
    if (isViewOnly) return;
    soundEngine.playNav("select");
    launchNativeMoonlight({
      hostIp: remotePlayStatus.hostIp,
      appName: String(remotePlayStatus.gameName || "Desktop"),
    }).catch((err: unknown) => {
      window.dispatchEvent(
        new CustomEvent("onicord:toast", {
          detail: {
            id: "moonlight-launch-error",
            type: "danger",
            icon: "error",
            title: t("remotePlay.moonlightError", "No se pudo abrir Moonlight nativo"),
            message: err instanceof Error ? err.message : "",
          },
        })
      );
    });
  };

  const handleExit = () => {
    soundEngine.playNav("select");
    closeStage();
  };

  if (!stageOpen || !remotePlayStatus.active || isHost) {
    return null;
  }

  return (
    <div
      ref={stageRef}
      onMouseMove={handleMouseMove}
      className="absolute inset-0 z-popover rounded-onicord-inner w-full h-full flex flex-col items-center justify-center bg-onicord-mantle overflow-hidden select-none"
    >
      {/* Top status badge (minimal, non-blocking) */}
      <div
        className={`absolute top-3 left-3 right-3 z-sticky flex items-center justify-between gap-2 pointer-events-none transition-opacity duration-normal ${
          isFullscreen && !showControls ? "opacity-0" : "opacity-100"
        }`}
      >
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-onicord-base/90 border border-onicord-border text-onicord-text pointer-events-auto">
          <MaterialIcon name="sports_esports" size={16} className="text-onicord-accent" />
          <span className="text-xs font-bold truncate max-w-xs">
            {remotePlayStatus.gameName || t("remotePlay.title", "Remote Play")}
          </span>
          <span className="text-2xs font-mono font-tabular text-onicord-muted">
            {t("remotePlay.playerCountShort", {
              count: remotePlayStatus.playerCount || 1,
              defaultValue: `${remotePlayStatus.playerCount || 1} jugadores`,
            })}
          </span>
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          {isViewOnly ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-onicord-base/90 border border-onicord-border text-2xs font-semibold text-onicord-subtext">
              <MaterialIcon name="visibility" size={13} />
              <span>{t("remotePlay.viewOnly", "Solo ver")}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-onicord-base/90 border border-onicord-border text-2xs font-semibold text-onicord-text">
              {gamepadEnabled && (
                <Tooltip content={t("remotePlay.gamepadPermission", "Mando virtual habilitado")} side="bottom">
                  <span className="inline-flex items-center text-onicord-accent">
                    <MaterialIcon name="sports_esports" size={14} />
                  </span>
                </Tooltip>
              )}
              {mouseEnabled && (
                <Tooltip content={t("remotePlay.mousePermission", "Mouse habilitado")} side="bottom">
                  <span className="inline-flex items-center text-onicord-warning">
                    <MaterialIcon name="mouse" size={14} />
                  </span>
                </Tooltip>
              )}
              {keyboardEnabled && (
                <Tooltip content={t("remotePlay.keyboardPermission", "Teclado habilitado")} side="bottom">
                  <span className="inline-flex items-center text-onicord-info">
                    <MaterialIcon name="keyboard" size={14} />
                  </span>
                </Tooltip>
              )}
            </span>
          )}
          {gamepadConnected && (
            <Tooltip content={t("remotePlay.gamepadDetected", "Mando detectado")} side="bottom">
              <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-onicord-success/20 text-onicord-success border border-onicord-success/30">
                <MaterialIcon name="videogame_asset" size={15} />
              </span>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Main stream viewport */}
      {remotePlayStatus.bridgeUrl ? (
        <>
          <iframe
            ref={iframeRef}
            title={remotePlayStatus.gameName || t("remotePlay.title", "Remote Play")}
            src={String(remotePlayStatus.bridgeUrl)}
            tabIndex={allowKeyboardToIframe ? 0 : -1}
            allow="gamepad; fullscreen; autoplay"
            className={`w-full h-full border-0 bg-onicord-base ${allowPointerToIframe ? "" : "pointer-events-none"}`}
          />
          {!hostGameFocused && (
            <div className="absolute inset-0 z-content bg-onicord-mantle/95 backdrop-blur-xl flex flex-col items-center justify-center p-6 text-center">
              <div className="flex flex-col items-center gap-3 p-6 rounded-2xl bg-onicord-base/90 border border-onicord-border max-w-sm">
                <div className="w-12 h-12 rounded-2xl bg-onicord-accent/15 text-onicord-accent border border-onicord-accent/30 flex items-center justify-center">
                  <MaterialIcon name="visibility_off" size={26} />
                </div>
                <p className="text-sm font-bold text-onicord-text">
                  {t("remotePlay.hostSwitchedWindowTitle", "El host cambió de ventana")}
                </p>
                <p className="text-xs text-onicord-muted">
                  {t(
                    "remotePlay.hostSwitchedWindowDesc",
                    "La transmisión se reanudará automáticamente cuando vuelva al juego."
                  )}
                </p>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="w-full h-full flex items-center justify-center p-4">
          <div className="flex flex-col items-center justify-center text-center gap-3 p-6 rounded-2xl bg-onicord-base/80 border border-onicord-border max-w-md">
            <div className="w-12 h-12 rounded-2xl bg-onicord-accent/15 text-onicord-accent border border-onicord-accent/30 flex items-center justify-center">
              <MaterialIcon name="sports_esports" size={26} />
            </div>
            <p className="text-sm font-bold text-onicord-text">
              {t("remotePlay.connectingStage", "Conectando al stream del host...")}
            </p>
            <p className="text-xs text-onicord-muted">
              {t("remotePlay.stageHint", "Usa la barra flotante inferior para gestionar permisos, calidad o abrir en Moonlight nativo.")}
            </p>
          </div>
        </div>
      )}

      {/* Stage Floating Media Bar — ICON-ONLY buttons with tooltips */}
      <FloatingMediaBar visible={!isFullscreen || showControls}>
        <FloatingMediaBar.IconButton
          icon="open_in_new"
          disabled={isViewOnly}
          onClick={handleLaunchMoonlight}
          title={
            isViewOnly
              ? t("remotePlay.moonlightRequiresInput", "Solicita permisos de control para abrir en Moonlight nativo")
              : t("remotePlay.openNativeMoonlightTooltip", "Abrir en Moonlight nativo (latencia mínima)")
          }
          aria-label={
            isViewOnly
              ? t("remotePlay.moonlightRequiresInput", "Solicita permisos de control para abrir en Moonlight nativo")
              : t("remotePlay.openNativeMoonlightTooltip", "Abrir en Moonlight nativo (latencia mínima)")
          }
        />

        <FloatingMediaBar.Menu
          icon="tune"
          title={t("remotePlay.qualityTooltip", "Calidad y bitrate")}
          menuTitle={t("remotePlay.qualityTooltip", "Calidad y bitrate")}
          showTitle
          active={openMenu === "quality"}
          isOpen={openMenu === "quality"}
          onToggle={() => setOpenMenu((prev) => (prev === "quality" ? null : "quality"))}
          onClose={() => setOpenMenu(null)}
          widthClass="w-52"
        >
          <div className="p-1.5 space-y-1">
            {QUALITY_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  soundEngine.playNav("select");
                  setQualityId(preset.id);
                  setOpenMenu(null);
                  window.electronAPI
                    ?.remotePlaySetQuality?.({
                      width: preset.width,
                      height: preset.height,
                      fps: preset.fps,
                      bitrateKbps: preset.bitrateMbps * 1000,
                    })
                    ?.catch(() => {});
                }}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors duration-fast ${
                  qualityId === preset.id
                    ? "bg-onicord-accent/20 text-onicord-accent font-semibold"
                    : "text-onicord-text hover:bg-onicord-hover"
                }`}
              >
                <span>{preset.label}</span>
                <span className="text-2xs font-mono font-tabular text-onicord-muted">
                  {preset.bitrateMbps} Mbps
                </span>
              </button>
            ))}
          </div>
        </FloatingMediaBar.Menu>

        <FloatingMediaBar.IconButton
          icon={isFullscreen ? "fullscreen_exit" : "fullscreen"}
          onClick={handleToggleFullscreen}
          title={
            isFullscreen
              ? t("remotePlay.exitFullscreenTooltip", "Salir de pantalla completa")
              : t("remotePlay.fullscreenTooltip", "Pantalla completa")
          }
          aria-label={
            isFullscreen
              ? t("remotePlay.exitFullscreenTooltip", "Salir de pantalla completa")
              : t("remotePlay.fullscreenTooltip", "Pantalla completa")
          }
        />

        <FloatingMediaBar.IconButton
          icon="call_end"
          danger
          onClick={handleExit}
          title={t("remotePlay.leaveStageTooltip", "Salir del Stage de Remote Play")}
          aria-label={t("remotePlay.leaveStageTooltip", "Salir del Stage de Remote Play")}
        />
      </FloatingMediaBar>
    </div>
  );
}

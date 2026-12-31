import React, { useState, useEffect, lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import OnicordLogo from "../icons/Onicord.svg?react";
import MaterialIcon from "../icons/MaterialIcon";
import { copyTextToClipboard } from "../../lib/clipboard";
import { KOFI_URL, markSupportClicked } from "../../lib/supportPrompt";
const ChangelogModal = lazy(() => import("../modals/ChangelogModal"));

interface DiagInfo {
  app?: string;
  version?: string;
  buildType?: string;
  electron?: string;
  chromium?: string;
  node?: string;
  v8?: string;
  platform?: string;
  arch?: string;
  osName?: string;
  cpuModel?: string;
  cpuCores?: number;
  processRamMB?: string;
  totalRamGB?: string;
  processCount?: number;
  gpuPercent?: number;
  hyperswarmVersion?: string;
  [key: string]: unknown;
}

interface UpdateStateInfo {
  status: string;
  version: string | null;
  percent: number;
  bytesPerSecond: number;
  error: string | null;
  isPortable: boolean;
  releaseNotes: string | null;
  releaseDate: string | null;
}

interface ChangelogModalState {
  isOpen: boolean;
  version: string | null;
  notes: string | null;
  loading: boolean;
  error: string | null;
  isNewVersion: boolean;
}

export default function AboutTab() {
  const { t } = useTranslation();
  const [copiedDebug, setCopiedDebug] = useState(false);
  const [showThirdPartyLicenses, setShowThirdPartyLicenses] = useState(false);
  const [diagInfo, setDiagInfo] = useState<DiagInfo | null>(null);

  // Automatic update state
  const [updateState, setUpdateState] = useState<UpdateStateInfo>({
    status: "idle",
    version: null,
    percent: 0,
    bytesPerSecond: 0,
    error: null,
    isPortable: false,
    releaseNotes: null,
    releaseDate: null,
  });

  // Changelog modal state
  const [changelogModal, setChangelogModal] = useState<ChangelogModalState>({
    isOpen: false,
    version: null,
    notes: null,
    loading: false,
    error: null,
    isNewVersion: false,
  });

  const APP_VERSION = diagInfo?.version || "0.1.0";
  const GITHUB_REPO_URL = "https://github.com/OniverseDesign/onicord";
  const GITHUB_ISSUES_URL = "https://github.com/OniverseDesign/onicord/issues";
  const OFFICIAL_SITE_URL = "https://github.com/OniverseDesign/onicord";

  const OPEN_SOURCE_PROJECTS = [
    {
      name: "uisfx",
      author: "Romain Simon / Yuki Capital",
      license: "CC0-1.0 · MIT",
      descKey: "settings.about.credits.uisfxDesc",
      descFallback: "Motor acústico y diseño de efectos de sonido para la interfaz.",
      url: "https://github.com/romainsimon/uisfx",
      icon: "volume_up",
    },
    {
      name: "Hyperswarm",
      author: "Holepunch",
      license: "Apache-2.0",
      descKey: "settings.about.credits.hyperswarmDesc",
      descFallback: "Red P2P distribuida, DHT y descubrimiento seguro de pares criptográficos.",
      url: "https://github.com/holepunchto/hyperswarm",
      icon: "hub",
    },
    {
      name: "Electron",
      author: "OpenJS Foundation",
      license: "MIT",
      descKey: "settings.about.credits.electronDesc",
      descFallback: "Framework multiplataforma para ejecución nativa con Chromium y Node.js.",
      url: "https://www.electronjs.org",
      icon: "desktop_windows",
    },
    {
      name: "React",
      author: "Meta Platforms & Community",
      license: "MIT",
      descKey: "settings.about.credits.reactDesc",
      descFallback: "Biblioteca para construcción declarativa de interfaces de usuario.",
      url: "https://react.dev",
      icon: "widgets",
    },
    {
      name: "Tailwind CSS",
      author: "Tailwind Labs",
      license: "MIT",
      descKey: "settings.about.credits.tailwindDesc",
      descFallback: "Framework de utilidades para construcción acelerada y elástica de interfaces.",
      url: "https://tailwindcss.com",
      icon: "palette",
    },
    {
      name: "i18next",
      author: "i18next Community",
      license: "MIT",
      descKey: "settings.about.credits.i18nDesc",
      descFallback: "Marco internacional de localización y gestión de traducciones en tiempo real.",
      url: "https://www.i18next.com",
      icon: "translate",
    },
    {
      name: "EasyTier",
      author: "EasyTier Community",
      license: "LGPL-3.0",
      descKey: "settings.about.credits.easytierDesc",
      descFallback: "Red mallada P2P y LAN virtual descentralizada con enrutamiento encriptado.",
      url: "https://github.com/EasyTier/EasyTier",
      icon: "lan",
    },
    {
      name: "Sunshine",
      author: "LizardByte",
      license: "GPL-3.0",
      descKey: "settings.about.credits.sunshineDesc",
      descFallback: "Host de streaming de juegos de baja latencia por hardware para Remote Play.",
      url: "https://github.com/LizardByte/Sunshine",
      icon: "cast_connected",
    },
    {
      name: "Moonlight & Moonlight Web",
      author: "Moonlight Stream · MrCreativ3001",
      license: "GPL-3.0",
      descKey: "settings.about.credits.moonlightDesc",
      descFallback: "Clientes nativo y WebRTC en navegador para sesiones de Remote Play.",
      url: "https://github.com/moonlight-stream/moonlight-qt",
      icon: "sports_esports",
    },
    {
      name: "ViGEmBus",
      author: "Nefarius Software Solutions",
      license: "BSD-3-Clause",
      descKey: "settings.about.credits.vigembusDesc",
      descFallback: "Controlador virtual de mandos Xbox y DualShock en Windows para Remote Play.",
      url: "https://github.com/nefarius/ViGEmBus",
      icon: "gamepad",
    },
    {
      name: "FFmpeg",
      author: "FFmpeg Project",
      license: "LGPL-2.1 · GPL-3.0",
      descKey: "settings.about.credits.ffmpegDesc",
      descFallback: "Motor de transcodificación multimedia de audio y video para Watch Party.",
      url: "https://ffmpeg.org",
      icon: "movie",
    },
    {
      name: "yt-dlp",
      author: "yt-dlp Contributors",
      license: "Unlicense",
      descKey: "settings.about.credits.ytdlpDesc",
      descFallback: "Extractor de flujos de audio y video para Watch Party y reproductor musical.",
      url: "https://github.com/yt-dlp/yt-dlp",
      icon: "music_note",
    },
  ];

  const THIRD_PARTY_LIBRARIES = [
    { name: "better-sqlite3", license: "MIT", purpose: "Fast Embedded SQLite Database & WAL" },
    { name: "zustand", license: "MIT", purpose: "Fast Atomic State Management" },
    { name: "@tanstack/react-virtual", license: "MIT", purpose: "Headless High-Performance Virtualization" },
    { name: "uisfx", license: "CC0-1.0 (Audio) / MIT (Code)", purpose: "Sound Effects & Audio FX" },
    { name: "hyperswarm", license: "Apache-2.0", purpose: "P2P Swarm & DHT" },
    { name: "b4a", license: "Apache-2.0", purpose: "Buffer Utilities for P2P" },
    { name: "EasyTier", license: "LGPL-3.0", purpose: "Decentralized P2P Virtual LAN Mesh" },
    { name: "LizardByte Sunshine", license: "GPL-3.0", purpose: "Remote Play Game Streaming Host" },
    { name: "Moonlight Qt", license: "GPL-3.0", purpose: "Remote Play Native Streaming Client" },
    { name: "moonlight-web-stream", license: "GPL-3.0", purpose: "Remote Play WebRTC Browser Bridge" },
    { name: "ViGEmBus", license: "BSD-3-Clause", purpose: "Virtual Gamepad Bus Driver (Windows)" },
    { name: "FFmpeg", license: "LGPL-2.1 / GPL-3.0", purpose: "Video & Audio Transcoding Engine" },
    { name: "yt-dlp", license: "Unlicense", purpose: "Media Stream & Audio Extractor" },
    { name: "torrent-stream", license: "MIT", purpose: "BitTorrent P2P Media Streaming" },
    { name: "hls.js", license: "Apache-2.0", purpose: "HLS Media Stream Player" },
    { name: "electron", license: "MIT", purpose: "Desktop Runtime Framework" },
    { name: "react & react-dom", license: "MIT", purpose: "User Interface Library" },
    { name: "Material Symbols", license: "Apache-2.0", purpose: "Typography & Icon System" },
    { name: "lucide-react", license: "ISC", purpose: "Additional UI Vector Icons" },
    { name: "@fontsource-variable/roboto & roboto-mono", license: "Apache-2.0 / OFL-1.1", purpose: "Self-Hosted Variable Typography" },
    { name: "tailwindcss & container-queries", license: "MIT", purpose: "Styling & Design System" },
    { name: "i18next & react-i18next", license: "MIT", purpose: "Localization & Multi-Language" },
    { name: "pdfjs-dist", license: "Apache-2.0", purpose: "In-App PDF Document Viewer" },
    { name: "qrcode", license: "MIT", purpose: "QR Code Generation for Mobile Pairing" },
    { name: "adm-zip", license: "MIT", purpose: "ZIP Archive & Addon Compression" },
    { name: "uiohook-napi", license: "GPL-3.0", purpose: "Global Shortcuts & Overlay Hooks" },
    { name: "clsx & tailwind-merge", license: "MIT", purpose: "Dynamic Class Merging" },
    { name: "electron-updater", license: "MIT", purpose: "Differential Desktop Updates" },
    { name: "vite", license: "MIT", purpose: "Frontend Build & Bundler" },
  ];

  useEffect(() => {
    let isMounted = true;

    // 1. Fetch current update state from background service immediately
    if (window.electronAPI?.getUpdateState) {
      window.electronAPI.getUpdateState().then((rawState) => {
        const state = rawState as Partial<UpdateStateInfo> | null;
        if (isMounted && state && state.status && state.status !== "idle") {
          setUpdateState((prev) => ({
            ...prev,
            ...state,
          }));
        }
      });
    }

    if (window.electronAPI?.isPortableBuild) {
      window.electronAPI.isPortableBuild().then((isPortable) => {
        if (isMounted) setUpdateState((prev) => ({ ...prev, isPortable: Boolean(isPortable) }));
      });
    }

    if (window.electronAPI?.onUpdateStatus) {
      const unsubscribe = window.electronAPI.onUpdateStatus((data) => {
        if (isMounted && data && typeof data === "object") {
          setUpdateState((prev) => ({
            ...prev,
            ...(data as Partial<UpdateStateInfo>),
          }));
        }
      });
      return () => unsubscribe();
    }
    return () => {
      isMounted = false;
    };
  }, []);

  const handleOpenChangelog = async (targetVersion: string | null, isNew = false) => {
    const cleanVer = String(targetVersion || APP_VERSION).replace(/^v/, "").trim();

    setChangelogModal({
      isOpen: true,
      version: cleanVer,
      notes: null,
      loading: true,
      error: null,
      isNewVersion: isNew,
    });

    if (window.electronAPI?.getReleaseNotes) {
      try {
        const res = (await window.electronAPI.getReleaseNotes(cleanVer)) as {
          releaseNotes?: string | null;
        } | null;
        setChangelogModal((prev) => ({
          ...prev,
          notes: res?.releaseNotes || updateState.releaseNotes || "Sin notas de lanzamiento disponibles para esta versión.",
          loading: false,
          error: null,
        }));
      } catch (err: unknown) {
        setChangelogModal((prev) => ({
          ...prev,
          notes: updateState.releaseNotes || null,
          loading: false,
          error: updateState.releaseNotes
            ? null
            : ((err instanceof Error ? err.message : "") || "No se pudieron obtener las notas de lanzamiento."),
        }));
      }
    } else {
      setChangelogModal((prev) => ({
        ...prev,
        notes: updateState.releaseNotes || `Notas de lanzamiento para Onicord v${cleanVer}.\nPara más información visita https://github.com/OniverseDesign/onicord/releases`,
        loading: false,
        error: null,
      }));
    }
  };

  const handleCheckUpdates = async () => {
    setUpdateState((prev) => ({ ...prev, status: "checking", error: null }));
    if (window.electronAPI?.checkForUpdates) {
      try {
        const res = (await window.electronAPI.checkForUpdates()) as {
          status?: string;
          message?: string;
          version?: string | null;
          error?: string;
          updateInfo?: {
            version: string;
            releaseDate?: string | null;
            releaseNotes?: string | null;
          };
        } | null;
        if (res?.status === "dev-mode") {
          setUpdateState((prev) => ({
            ...prev,
            status: "dev-mode",
            error: res.message ?? null,
          }));
        } else if (res?.status === "ok" && res?.updateInfo) {
          setUpdateState((prev) => ({
            ...prev,
            status: "available",
            version: res.updateInfo!.version,
            releaseDate: res.updateInfo!.releaseDate ?? null,
            releaseNotes: res.updateInfo!.releaseNotes ?? null,
          }));
        } else if (res?.status === "not-available") {
          setUpdateState((prev) => ({
            ...prev,
            status: "not-available",
            version: res.version ?? null,
          }));
        } else if (res?.status === "error") {
          setUpdateState((prev) => ({
            ...prev,
            status: "error",
            error: res.error || "Error al comprobar actualizaciones",
          }));
        }
      } catch (err: unknown) {
        setUpdateState((prev) => ({
          ...prev,
          status: "error",
          error: (err instanceof Error ? err.message : "") || "Error al comprobar actualizaciones",
        }));
      }
    } else {
      setUpdateState((prev) => ({
        ...prev,
        status: "dev-mode",
        error: t("settings.about.desktopOnlyUpdates", "Las actualizaciones solo están disponibles en la aplicación de escritorio."),
      }));
    }
  };

  const handleStartDownload = async () => {
    if (window.electronAPI?.downloadUpdate) {
      await window.electronAPI.downloadUpdate();
    }
  };

  const handleInstallNow = () => {
    if (window.electronAPI?.installUpdate) {
      window.electronAPI.installUpdate();
    }
  };

  const formatSpeed = (bytesPerSec: number) => {
    if (!bytesPerSec) return "0 KB/s";
    const mb = bytesPerSec / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(2)} MB/s`;
    return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  };

  useEffect(() => {
    let isMounted = true;
    const loadDiagnostics = async () => {
      let data: DiagInfo | null = null;
      if (window.electronAPI?.getDiagnostics) {
        try {
          data = (await window.electronAPI.getDiagnostics()) as DiagInfo | null;
        } catch (err) {
          console.error("Failed to load real system diagnostics via IPC:", err);
        }
      }

      if (!data) {
        data = {
          app: "onicord",
          version: "0.1.0",
          buildType: "Web P2P",
          electron: "N/A (Web)",
          chromium: navigator.userAgent.includes("Chrome")
            ? (navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] || "N/A")
            : "N/A",
          node: "N/A (Web)",
          v8: "N/A",
          platform: navigator.platform,
          arch: navigator.userAgent.includes("Win64") || navigator.userAgent.includes("x86_64") ? "x64" : "x86",
          osName: navigator.platform,
          cpuCores: navigator.hardwareConcurrency || 1,
          hyperswarmVersion: "4.9.0",
        };
      }

      if (isMounted) {
        setDiagInfo(data);
      }
    };

    loadDiagnostics();
    return () => {
      isMounted = false;
    };
  }, []);

  const handleOpenLink = (url: string) => {
    if (window.electronAPI?.openExternalLink) {
      window.electronAPI.openExternalLink(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleCopyDebugInfo = async () => {
    const debugInfo = {
      app: diagInfo?.app || "Onicord",
      version: diagInfo?.version || APP_VERSION,
      buildType: diagInfo?.buildType || "Standalone P2P",
      electron: diagInfo?.electron || "Desconocido",
      chromium: diagInfo?.chromium || "Desconocido",
      node: diagInfo?.node || "Desconocido",
      v8: diagInfo?.v8 || "Desconocido",
      react: React.version,
      hyperswarm: diagInfo?.hyperswarmVersion || "4.9.0",
      platform: diagInfo?.platform || navigator.platform,
      arch: diagInfo?.arch || "x64",
      os: diagInfo?.osName || navigator.platform,
      cpu: diagInfo?.cpuModel ? `${diagInfo.cpuModel} (${diagInfo.cpuCores} cores)` : `${diagInfo?.cpuCores || 1} cores`,
      ram: diagInfo?.totalRamGB ? `${diagInfo.processRamMB || "0 MB"} / ${diagInfo.totalRamGB}` : undefined,
      processCount: diagInfo?.processCount,
      gpu: diagInfo?.gpuPercent,
      userAgent: navigator.userAgent,
      language: navigator.language,
      timestamp: new Date().toISOString(),
    };

    try {
      await copyTextToClipboard(JSON.stringify(debugInfo, null, 2));
      setCopiedDebug(true);
      setTimeout(() => setCopiedDebug(false), 2500);
    } catch (err) {
      console.error("Failed to copy debug info:", err);
    }
  };

  return (
    <div className="onicord-settings-container">
      {/* Branding header */}
      <div className="onicord-settings-card flex flex-col items-center justify-center text-center relative overflow-hidden">
        <div className="absolute -top-12 -right-12 w-36 h-36 bg-onicord-accent/10 rounded-full blur-3xl pointer-events-none" />
        
        <div className="cursor-pointer group py-1" onClick={() => handleOpenLink(OFFICIAL_SITE_URL)}>
          <OnicordLogo className="h-8 w-auto text-onicord-text group-hover:text-onicord-accent transition duration-relaxed drop-shadow-[0_0_12px_rgba(168,85,247,0.3)]" />
        </div>
        <p className="text-xs text-onicord-muted font-medium mt-1.5">
          {t("settings.about.tagline", "Chat de Voz y Texto P2P Abierto y Descentralizado")}
        </p>
      </div>

      {/* Update status card */}
      <div className="onicord-settings-card">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-top gap-3.5 min-w-0">
            <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
              updateState.status === "available" || updateState.status === "downloaded"
                ? "bg-onicord-success/20 border-onicord-success/30 text-onicord-success"
                : "bg-onicord-accent/15 border-onicord-accent/30 text-onicord-accent"
            }`}>
              <MaterialIcon
                name={
                  updateState.status === "checking" || updateState.status === "downloading"
                    ? "sync"
                    : updateState.status === "downloaded"
                    ? "system_update_alt"
                    : updateState.status === "available"
                    ? "download"
                    : "system_update_alt"
                }
                size={22}
                className={
                  updateState.status === "checking" || updateState.status === "downloading"
                    ? "animate-spin-reverse"
                    : ""
                }
              />
            </div>

            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-onicord-text flex items-center gap-2">
                <span>{t("settings.about.updateTitle", "Actualizaciones del Sistema")}</span>
                {updateState.isPortable && (
                  <span className="px-2 py-0.5 text-2xs uppercase font-mono font-bold bg-onicord-accent/20 text-onicord-accent border border-onicord-accent/30 rounded-md">
                    Portable
                  </span>
                )}
              </h3>

              <p className="text-xs text-onicord-muted mt-0.5 truncate">
                {updateState.status === "idle" && `Versión instalada: v${APP_VERSION}`}
                {updateState.status === "checking" && t("settings.about.checking", "Buscando actualizaciones en GitHub...")}
                {updateState.status === "not-available" && t("settings.about.upToDate", "¡Onicord está en su última versión!")}
                {updateState.status === "available" && `Nueva versión v${updateState.version} disponible.`}
                {updateState.status === "downloading" && `Descargando v${updateState.version}... ${updateState.percent}%`}
                {updateState.status === "downloaded" && `Actualización v${updateState.version} lista para instalar.`}
                {updateState.status === "dev-mode" && (updateState.error || "Entorno de desarrollo")}
                {updateState.status === "error" && `Error: ${updateState.error}`}
              </p>
            </div>
          </div>

          {/* State-dependent actions */}
          <div className="shrink-0 flex items-center gap-2">
            {(updateState.status === "idle" || updateState.status === "not-available" || updateState.status === "error" || updateState.status === "dev-mode") && (
              <>
                <button
                  type="button"
                  onClick={() => handleOpenChangelog(APP_VERSION, false)}
                  className="h-9 px-3.5 rounded-onicord-button bg-onicord-tint/5 hover:bg-onicord-hover border border-onicord-border-strong text-onicord-text text-xs font-semibold transition active:scale-95 cursor-pointer flex items-center gap-1.5"
                  title={t("settings.about.viewCurrentNotesTooltip", "Ver las notas de lanzamiento de la versión instalada")}
                >
                  <MaterialIcon name="history_edu" size={16} />
                  <span>{t("settings.about.viewChangelogBtn", "Ver Novedades")}</span>
                </button>

                <button
                  type="button"
                  onClick={handleCheckUpdates}
                  disabled={(updateState.status as string) === "checking"}
                  className="h-9 px-4 rounded-onicord-button bg-onicord-accent/20 hover:bg-onicord-accent/30 border border-onicord-accent/40 text-onicord-accent text-xs font-bold transition active:scale-95 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  <MaterialIcon name="refresh" size={16} />
                  <span>{t("settings.about.checkBtn", "Buscar Actualizaciones")}</span>
                </button>
              </>
            )}

            {(updateState.status === "available" || updateState.status === "downloading" || updateState.status === "downloaded") && (
              <button
                type="button"
                onClick={() => handleOpenChangelog(updateState.version, true)}
                className="h-9 px-3.5 rounded-onicord-button bg-onicord-tint/5 hover:bg-onicord-hover border border-onicord-border-strong text-onicord-text text-xs font-semibold transition active:scale-95 cursor-pointer flex items-center gap-1.5"
                title={t("settings.about.viewNewNotesTooltip", "Ver notas de la nueva versión")}
              >
                <MaterialIcon name="article" size={16} />
                <span>{t("settings.about.viewNewChangelogBtn", "Ver Novedades")}</span>
              </button>
            )}

            {updateState.status === "available" && !updateState.isPortable && (
              <button
                type="button"
                onClick={handleStartDownload}
                className="h-9 px-4 rounded-onicord-button bg-onicord-success/20 hover:bg-onicord-success/30 border border-onicord-success/40 text-onicord-success text-xs font-bold transition active:scale-95 cursor-pointer flex items-center gap-1.5"
              >
                <MaterialIcon name="download" size={16} />
                <span>{t("settings.about.downloadBtn", "Descargar e Instalar")}</span>
              </button>
            )}

            {updateState.status === "available" && updateState.isPortable && (
              <button
                type="button"
                onClick={() => handleOpenLink(`https://github.com/OniverseDesign/onicord/releases/tag/v${updateState.version}`)}
                className="h-9 px-4 rounded-onicord-button bg-onicord-accent/20 hover:bg-onicord-accent/30 border border-onicord-accent/40 text-onicord-accent text-xs font-bold transition active:scale-95 cursor-pointer flex items-center gap-1.5"
              >
                <span>{t("settings.about.getPortableBtn", "Obtener EXE Portable")}</span>
                <MaterialIcon name="open_in_new" size={14} />
              </button>
            )}

            {updateState.status === "downloaded" && (
              <button
                type="button"
                onClick={handleInstallNow}
                className="h-9 px-4 rounded-onicord-button bg-onicord-success text-black hover:bg-onicord-success font-extrabold text-xs transition active:scale-95 cursor-pointer shadow-lg shadow-emerald-500/20 flex items-center gap-1.5"
              >
                <MaterialIcon name="restart_alt" size={16} />
                <span>{t("settings.about.restartBtn", "Reiniciar y Aplicar")}</span>
              </button>
            )}
          </div>
        </div>

        {/* Download progress bar */}
        {updateState.status === "downloading" && (
          <div className="mt-4 space-y-1.5 animate-fade-in">
            <div className="w-full h-2 rounded-full bg-onicord-base overflow-hidden border border-onicord-border">
              <div
                className="h-full bg-gradient-to-r from-onicord-accent to-emerald-400 transition-all duration-relaxed rounded-full"
                style={{ width: `${updateState.percent}%` }}
              />
            </div>
            <div className="flex justify-between text-2xs text-onicord-muted font-mono">
              <span>{updateState.percent}% completado</span>
              <span>{formatSpeed(updateState.bytesPerSecond)}</span>
            </div>
          </div>
        )}
      </div>

      {/* Donations and support section */}
      <div className="onicord-settings-card relative overflow-hidden bg-gradient-to-r from-onicord-accent-vivid/15 via-onicord-info-vivid/10 to-onicord-warning-vivid/15 border border-onicord-warning-vivid/35 rounded-2xl p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-top gap-3.5 min-w-0">
            <div className="w-10 h-10 min-w-[40px] min-h-[40px] aspect-square rounded-xl bg-onicord-warning-vivid/20 border border-onicord-warning-vivid/40 flex items-center justify-center text-onicord-warning-vivid shrink-0 shadow-sm">
              <MaterialIcon name="coffee" size={22} className="leading-none" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-onicord-text flex items-center gap-2">
                <span>{t("settings.about.donationTitle", "Apoya el Desarrollo de Onicord")}</span>
              </h3>
              <p className="text-xs text-onicord-muted mt-0.5 leading-relaxed">
                {t(
                  "settings.about.donationDesc",
                  "Onicord es un proyecto independiente, libre y de código abierto creado por Oniverse. Si disfrutas usando Onicord y quieres apoyar el desarrollo de herramientas digitales independientes, considera comprarme un café."
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              markSupportClicked();
              handleOpenLink(KOFI_URL);
            }}
            className="h-10 flex items-center justify-center gap-2 px-5 rounded-xl bg-onicord-warning-vivid/20 hover:bg-onicord-warning-vivid/30 border border-onicord-warning-vivid/50 text-onicord-warning-vivid text-xs font-bold transition duration-fast active:scale-95 cursor-pointer shrink-0 shadow-sm hover:shadow-onicord-glow-warning"
          >
            <MaterialIcon name="coffee" size={18} className="shrink-0 text-onicord-warning-vivid" />
            <span>{t("settings.about.buyMeACoffee", "Cómprame un café")}</span>
            <MaterialIcon name="open_in_new" size={14} className="opacity-70" />
          </button>
        </div>
      </div>

      {/* Useful links and community */}
      <div className="onicord-settings-card">
        <h4 className="text-xs font-bold text-onicord-muted uppercase tracking-wider mb-3">
          {t("settings.about.linksTitle", "Enlaces y Comunidad")}
        </h4>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => handleOpenLink(GITHUB_REPO_URL)}
            className="flex items-center gap-3 p-3 rounded-xl bg-onicord-base/50 hover:bg-onicord-base/90 border border-onicord-border hover:border-onicord-accent/30 transition text-left group cursor-pointer"
          >
            <div className="w-10 h-10 min-w-[40px] min-h-[40px] aspect-square rounded-xl bg-onicord-surface border border-onicord-border flex items-center justify-center text-onicord-text group-hover:text-onicord-accent transition shrink-0">
              <MaterialIcon name="code" size={20} className="leading-none" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-onicord-text group-hover:text-onicord-accent transition flex items-center justify-between">
                <span>{t("settings.about.githubRepo", "Repositorio en GitHub")}</span>
                <MaterialIcon name="open_in_new" size={14} className="opacity-0 group-hover:opacity-100 transition" />
              </p>
              <p className="text-xs text-onicord-muted leading-tight mt-0.5 line-clamp-1">
                {t("settings.about.githubRepoDesc", "Revisa el código fuente y contribuye al proyecto")}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleOpenLink(GITHUB_ISSUES_URL)}
            className="flex items-center gap-3 p-3 rounded-xl bg-onicord-base/50 hover:bg-onicord-base/90 border border-onicord-border hover:border-onicord-accent/30 transition text-left group cursor-pointer"
          >
            <div className="w-10 h-10 min-w-[40px] min-h-[40px] aspect-square rounded-xl bg-onicord-surface border border-onicord-border flex items-center justify-center text-onicord-text group-hover:text-onicord-accent transition shrink-0">
              <MaterialIcon name="bug_report" size={20} className="leading-none" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-onicord-text group-hover:text-onicord-accent transition flex items-center justify-between">
                <span>{t("settings.about.reportIssue", "Reportar un Problema")}</span>
                <MaterialIcon name="open_in_new" size={14} className="opacity-0 group-hover:opacity-100 transition" />
              </p>
              <p className="text-xs text-onicord-muted leading-tight mt-0.5 line-clamp-1">
                {t("settings.about.reportIssueDesc", "Reporta errores o sugiere nuevas características")}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleOpenLink(OFFICIAL_SITE_URL)}
            className="flex items-center gap-3 p-3 rounded-xl bg-onicord-base/50 hover:bg-onicord-base/90 border border-onicord-border hover:border-onicord-accent/30 transition text-left group cursor-pointer sm:col-span-2"
          >
            <div className="w-10 h-10 min-w-[40px] min-h-[40px] aspect-square rounded-xl bg-onicord-surface border border-onicord-border flex items-center justify-center text-onicord-text group-hover:text-onicord-accent transition shrink-0">
              <MaterialIcon name="language" size={20} className="leading-none" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-onicord-text group-hover:text-onicord-accent transition flex items-center justify-between">
                <span>{t("settings.about.officialWebsite", "Sitio Web Oficial")}</span>
                <MaterialIcon name="open_in_new" size={14} className="opacity-0 group-hover:opacity-100 transition" />
              </p>
              <p className="text-xs text-onicord-muted leading-tight mt-0.5 line-clamp-1">
                {t("settings.about.officialWebsiteDesc", "Conoce más sobre mis proyectos y herramientas en Oniverse")}
              </p>
            </div>
          </button>
        </div>
      </div>

      {/* Open-source software credits */}
      <div className="onicord-settings-card">
        <div className="border-b border-onicord-border pb-2.5 mb-3.5">
          <div className="flex items-center gap-2">
            <MaterialIcon name="code" size={18} className="text-onicord-accent shrink-0" />
            <h4 className="text-xs font-bold text-onicord-text uppercase tracking-wider">
              {t("settings.about.creditsTitle", "Software de Código Abierto y Créditos")}
            </h4>
          </div>
          <p className="text-xs text-onicord-muted mt-1">
            {t("settings.about.creditsDesc", "Onicord se construye con orgullo sobre tecnologías abiertas extraordinarias.")}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {OPEN_SOURCE_PROJECTS.map((project) => (
            <button
              key={project.name}
              type="button"
              onClick={() => handleOpenLink(project.url)}
              className="flex items-start gap-3 p-3 rounded-xl bg-onicord-base/40 hover:bg-onicord-base/80 border border-onicord-border hover:border-onicord-accent/30 transition text-left group cursor-pointer"
            >
              <div className="w-9 h-9 min-w-[36px] min-h-[36px] aspect-square rounded-xl bg-onicord-surface border border-onicord-border flex items-center justify-center text-onicord-text group-hover:text-onicord-accent transition shrink-0 mt-0.5">
                <MaterialIcon name={project.icon} size={18} className="leading-none" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-onicord-text group-hover:text-onicord-accent transition truncate">
                    {project.name}
                  </span>
                  <span className="text-2xs font-mono font-medium px-1.5 py-0.5 rounded bg-onicord-tint/5 text-onicord-muted shrink-0">
                    {project.license}
                  </span>
                </div>
                <p className="text-2xs text-onicord-muted/70 font-mono mt-0.5 truncate">
                  {project.author}
                </p>
                <p className="text-xs text-onicord-muted leading-tight mt-1 line-clamp-2">
                  {t(project.descKey, project.descFallback)}
                </p>
              </div>
            </button>
          ))}
        </div>

        {/* Full dependencies and licenses list */}
        <div className="mt-3.5 pt-3 border-t border-onicord-border">
          <button
            type="button"
            onClick={() => setShowThirdPartyLicenses((prev) => !prev)}
            className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-onicord-base/40 hover:bg-onicord-base/70 border border-onicord-border text-xs text-onicord-muted hover:text-onicord-text transition cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <MaterialIcon name="policy" size={16} className="text-onicord-muted shrink-0" />
              <span>
                {showThirdPartyLicenses
                  ? t("settings.about.hideLicenses", "Ocultar lista de librerías")
                  : t("settings.about.showLicenses", "Ver lista completa de librerías y dependencias de terceros")}
              </span>
            </div>
            <MaterialIcon
              name={showThirdPartyLicenses ? "expand_less" : "expand_more"}
              size={18}
              className="text-onicord-muted shrink-0"
            />
          </button>

          {showThirdPartyLicenses && (
            <div className="mt-2.5 p-3 rounded-lg bg-onicord-base/60 border border-onicord-border text-xs space-y-2 animate-fadeIn">
              <p className="text-onicord-muted text-xs leading-relaxed">
                {t(
                  "settings.about.thirdPartyNotice",
                  "Agradecemos profundamente a la comunidad de código abierto por hacer posible el ecosistema de Onicord."
                )}
              </p>
              <div className="divide-y divide-onicord-border border border-onicord-border rounded-md overflow-hidden bg-onicord-surface/40">
                {THIRD_PARTY_LIBRARIES.map((lib) => (
                  <div
                    key={lib.name}
                    className="flex items-center justify-between px-3 py-1.5 text-xs font-mono hover:bg-onicord-tint/[0.02] transition"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="font-semibold text-onicord-text truncate">{lib.name}</span>
                      <span className="text-onicord-muted/60 text-2xs hidden sm:inline truncate">
                        {`(${lib.purpose})`}
                      </span>
                    </div>
                    <span className="text-2xs font-semibold text-onicord-muted px-1.5 py-0.5 rounded bg-onicord-tint/5 shrink-0">
                      {lib.license}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* System diagnostic data */}
      <div className="onicord-settings-card">
        <div className="flex items-center justify-between border-b border-onicord-border pb-2.5 mb-2.5">
          <h4 className="text-xs font-bold text-onicord-muted uppercase tracking-wider">
            {t("settings.about.systemDebug", "Información de Diagnóstico")}
          </h4>
          <button
            type="button"
            onClick={handleCopyDebugInfo}
            className="h-8 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-onicord-base hover:bg-onicord-overlay border border-onicord-border-strong text-onicord-text text-xs font-semibold transition active:scale-95 cursor-pointer"
          >
            <MaterialIcon
              name={copiedDebug ? "check" : "content_copy"}
              size={14}
              className={copiedDebug ? "text-onicord-success shrink-0" : "shrink-0"}
            />
            <span>
              {copiedDebug
                ? t("settings.about.copiedToast", "¡Datos copiados!")
                : t("settings.about.copyDebug", "Copiar datos de depuración")}
            </span>
          </button>
        </div>

        <div className="text-xs font-mono text-onicord-muted/80 leading-relaxed space-y-1 pl-0.5">
          <p>
            onicord {diagInfo?.version || APP_VERSION} ({diagInfo?.buildType || "Standalone P2P"}) · {diagInfo?.arch || "x64"}
          </p>
          <p>
            Electron {diagInfo?.electron || "..."} · Chromium {diagInfo?.chromium || "..."} · Node {diagInfo?.node || "..."}
          </p>
          <p>
            React {React.version} · Hyperswarm P2P {diagInfo?.hyperswarmVersion || "4.9.0"}
          </p>
          {diagInfo?.osName && (
            <p className="text-onicord-muted/90 pt-0.5">
              SO: {diagInfo.osName} {diagInfo.cpuModel ? `· ${diagInfo.cpuModel} (${diagInfo.cpuCores} cores)` : ""} {diagInfo.totalRamGB ? `· RAM: ${diagInfo.processRamMB || ""}${diagInfo.processRamMB ? " / " : ""}${diagInfo.totalRamGB}` : ""}
            </p>
          )}
          <p className="text-onicord-muted/60 pt-1">
            {t("settings.about.copyright", "Licencia GNU AGPL v3 — Copyright © 2026 Oniverse")}
          </p>
        </div>
      </div>

      {changelogModal.isOpen && (
        <Suspense fallback={null}>
          <ChangelogModal
            isOpen={changelogModal.isOpen}
            onClose={() => setChangelogModal((prev) => ({ ...prev, isOpen: false }))}
            version={changelogModal.version ?? undefined}
            notes={changelogModal.notes ?? undefined}
            loading={changelogModal.loading}
            error={changelogModal.error ?? undefined}
            isNewVersion={changelogModal.isNewVersion}
          />
        </Suspense>
      )}
    </div>
  );
}

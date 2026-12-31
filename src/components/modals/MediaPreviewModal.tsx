import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import PdfViewer from "../viewers/PdfViewer";
import ContextMenu from "../ui/ContextMenu";
import { getMediaUrl } from "../../lib/media";
import { cn } from "../../lib/cn";
import { useInternalClose } from "../../hooks/useAnimatedMount";
import { applyServerProfileImageFromUrl } from "../../lib/profileUtils";
import { notificationManager } from "../../lib/notificationManager";
import { soundEngine } from "../../lib/soundEngine";
import type { AppProfile } from "../../types/domain";

interface MediaPreviewFileItem {
  localPath?: string;
  name?: string;
  size?: number;
  type?: string;
  initialTime?: number;
  [key: string]: unknown;
}

interface MediaPreviewServerLike {
  id?: string;
  name?: string;
  code?: string;
  roomCode?: string;
  [key: string]: unknown;
}

interface ContextMenuPos {
  x: number;
  y: number;
}

interface WebkitDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitHTMLVideoElement extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void;
}

export interface MediaPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  localPath?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  isImage?: boolean;
  isVideo?: boolean;
  initialTime?: number;
  formatBytes?: (bytes: number, decimals?: number) => string;
  filesList?: MediaPreviewFileItem[];
  currentIndex?: number;
  onNavigate?: ((index: number) => void) | null;
  server?: MediaPreviewServerLike | null;
  roomCode?: string | null;
  profile?: AppProfile | null;
  onProfileChange?: ((updated: unknown) => void) | null;
}

export default function MediaPreviewModal({
  isOpen,
  onClose,
  localPath,
  fileName,
  fileSize,
  isImage,
  isVideo,
  initialTime = 0,
  formatBytes,
  filesList = [],
  currentIndex = 0,
  onNavigate = null,
  server = null,
  roomCode = null,
  profile = null,
  onProfileChange = null,
}: MediaPreviewModalProps) {
  const { t } = useTranslation();
  const { isClosing, triggerClose } = useInternalClose(onClose, 140);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [audioCover, setAudioCover] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuPos | null>(null);
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);

  const serverScopeKey = String(server?.roomCode || server?.code || roomCode || server?.id || "")
    .trim()
    .toUpperCase();

  // If a filesList is provided, derive current active item from list
  const activeItem = filesList.length > 0 && filesList[currentIndex] ? filesList[currentIndex] : null;
  const currentPath = activeItem?.localPath || localPath;
  const currentName = activeItem?.name || fileName;
  const currentSize = activeItem?.size || fileSize;

  const ext = currentName ? currentName.slice(currentName.lastIndexOf(".")).toLowerCase() : "";
  const isImg = isImage || (activeItem?.type === "image") || [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"].includes(ext);
  const isVid = isVideo || (activeItem?.type === "video") || [".mp4", ".webm", ".mkv", ".mov", ".avi"].includes(ext);
  const isAud = (activeItem?.type === "audio") || [".mp3", ".wav", ".ogg", ".m4a", ".flac"].includes(ext);
  const isTxt = (activeItem?.type === "text") || [".txt", ".log", ".js", ".json", ".css", ".md", ".html", ".py", ".ts", ".jsx", ".tsx"].includes(ext);
  const isPdf = (activeItem?.type === "pdf") || ext === ".pdf";

  const formatMediaUrl = (pathStr: string): string => getMediaUrl(pathStr);

  useEffect(() => {
    setContextMenu(null);
  }, [isOpen, currentPath, currentIndex]);

  const handleApplyServerImage = async (field: "avatar" | "banner") => {
    if (isUpdatingProfile || !serverScopeKey || !currentPath) return;
    setIsUpdatingProfile(true);
    try {
      const saved = await applyServerProfileImageFromUrl({
        mediaUrl: formatMediaUrl(currentPath),
        fileName: currentName || "",
        server,
        roomCode,
        field,
        currentProfile: profile,
      });
      soundEngine.playCue("success");
      onProfileChange?.(saved);
      notificationManager.showToast(
        field === "avatar"
          ? t("mediaPreview.serverAvatarUpdated", "Imagen de perfil del servidor actualizada")
          : t("mediaPreview.serverBannerUpdated", "Banner del servidor actualizado"),
        server?.name || serverScopeKey,
        "success"
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "";
      let msg = t("mediaPreview.updateServerProfileError", "No se pudo actualizar el perfil del servidor.");
      if (errMsg === "IMAGE_TOO_LARGE") {
        msg = t("mediaPreview.imageTooLarge", "La imagen no debe superar los 8 MB.");
      } else if (errMsg === "UNSUPPORTED_IMAGE") {
        msg = t("mediaPreview.unsupportedImage", "Formato de imagen no soportado.");
      }
      notificationManager.showToast(msg, "", "error");
    } finally {
      setIsUpdatingProfile(false);
    }
  };

  useEffect(() => {
    let isMounted = true;
    if (isOpen && isAud && currentPath && window.electronAPI?.getAudioCover) {
      window.electronAPI.getAudioCover(currentPath).then((coverDataUrl: unknown) => {
        if (isMounted) {
          setAudioCover(typeof coverDataUrl === "string" ? coverDataUrl : null);
        }
      });
    } else {
      setAudioCover(null);
    }
    return () => {
      isMounted = false;
    };
  }, [isOpen, isAud, currentPath]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        triggerClose();
      } else if (e.key === "ArrowLeft" && onNavigate && currentIndex > 0) {
        onNavigate(currentIndex - 1);
      } else if (e.key === "ArrowRight" && onNavigate && currentIndex < filesList.length - 1) {
        onNavigate(currentIndex + 1);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, triggerClose, onNavigate, currentIndex, filesList.length]);

  useEffect(() => {
    if (isOpen && isTxt && currentPath) {
      const url = formatMediaUrl(currentPath);
      fetch(url)
        .then((res) => res.text())
        .then((data) => setTextContent(data))
        .catch(() => setTextContent(t("common.errorLoadingText", "No se pudo cargar el archivo de texto.")));
    } else {
      setTextContent(null);
    }
  }, [isOpen, isTxt, currentPath, t]);

  if (!isOpen || !currentPath) return null;

  return createPortal(
    <div
      className={cn(
        "onicord-modal-backdrop fixed inset-0 !z-modal-nested select-none pointer-events-auto bg-onicord-mantle/90 backdrop-blur-onicord-popover flex items-center justify-center p-4",
        isClosing && "onicord-animate-backdrop-out"
      )}
      onClick={() => {
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        triggerClose();
      }}
    >
      {/* Top right close button */}
      <button
        type="button"
        className="onicord-icon-btn absolute top-4 right-4 h-10 w-10 rounded-full border border-onicord-island text-lg font-bold onicord-icon-btn-danger z-modal-controls shadow-2xl cursor-pointer"
        onClick={triggerClose}
        title={t("common.close", "Cerrar (Esc)")}
      >
        ✕
      </button>

      {/* Counter Badge if list has multiple files */}
      {filesList.length > 1 && (
        <div className="absolute top-5 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-onicord-scrim border border-onicord-on-scrim/10 text-xs font-mono font-bold text-onicord-on-scrim backdrop-blur-onicord-popover z-modal-controls shadow-lg">
          {currentIndex + 1} / {filesList.length}
        </div>
      )}

      {/* Left Navigation Arrow */}
      {onNavigate && currentIndex > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNavigate(currentIndex - 1);
          }}
          className="absolute left-4 sm:left-8 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-onicord-scrim hover:bg-onicord-accent hover:text-onicord-on-accent text-onicord-on-scrim border border-onicord-on-scrim/20 flex items-center justify-center backdrop-blur-onicord-popover shadow-2xl transition-all duration-fast active:scale-95 cursor-pointer z-modal-controls group"
          title={t("common.previous", "Anterior (←)")}
        >
          <MaterialIcon name="chevron_left" size="lg" />
        </button>
      )}

      {/* Right Navigation Arrow */}
      {onNavigate && currentIndex < filesList.length - 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNavigate(currentIndex + 1);
          }}
          className="absolute right-4 sm:right-8 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-onicord-scrim hover:bg-onicord-accent hover:text-onicord-on-accent text-onicord-on-scrim border border-onicord-on-scrim/20 flex items-center justify-center backdrop-blur-onicord-popover shadow-2xl transition-all duration-fast active:scale-95 cursor-pointer z-modal-controls group"
          title={t("common.next", "Siguiente (→)")}
        >
          <MaterialIcon name="chevron_right" size="lg" />
        </button>
      )}

      {/* Preview Card */}
      <div
        className={cn(
          "onicord-media-preview-card flex flex-col items-center select-none z-modal-nested-card overflow-hidden",
          isPdf
            ? "w-[94vw] max-w-6xl h-[92vh]"
            : isTxt
            ? "w-full max-w-3xl max-h-[90vh]"
            : "w-auto max-w-5xl max-h-[90vh]",
          isClosing && "onicord-animate-modal-out"
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={cn("flex-1 min-h-0 min-w-0 w-full flex items-center justify-center overflow-hidden", isPdf && "items-stretch")}>
          {isImg && (
            <img
              src={formatMediaUrl(currentPath)}
              alt={currentName || ""}
              className="max-w-full max-h-[calc(90vh-110px)] w-auto h-auto object-contain rounded shadow-lg select-text"
              onContextMenu={(e) => {
                if (!serverScopeKey) return;
                e.preventDefault();
                e.stopPropagation();
                setContextMenu({ x: e.clientX, y: e.clientY });
              }}
            />
          )}

          {isVid && (
            <NativeVideoPlayer
              key={currentPath}
              src={formatMediaUrl(currentPath)}
              initialTime={activeItem?.initialTime || initialTime || 0}
            />
          )}

          {isAud && (
            <NativeAudioPlayer
              key={currentPath}
              src={formatMediaUrl(currentPath)}
              fileName={currentName || undefined}
              fileSize={currentSize ?? undefined}
              audioCover={audioCover}
              formatBytes={formatBytes}
            />
          )}

          {isPdf && (
            <PdfViewer key={currentPath} filePath={currentPath} className="h-full w-full" />
          )}

          {isTxt && (
            <div className="w-full max-h-[60vh] bg-onicord-mantle p-4 rounded-xl border border-onicord-island overflow-auto font-mono text-xs text-onicord-text select-text whitespace-pre-wrap leading-relaxed shadow-inner">
              {textContent !== null
                ? textContent
                : t("common.loading", "Cargando contenido...")}
            </div>
          )}

          {!isImg && !isVid && !isAud && !isPdf && !isTxt && (
            <div className="flex flex-col items-center justify-center p-8 bg-onicord-mantle rounded-2xl border border-onicord-island gap-3">
              <MaterialIcon name="insert_drive_file" size="xl" className="text-onicord-muted" />
              <p className="text-sm font-semibold text-onicord-text">{currentName}</p>
            </div>
          )}
        </div>

        <div className="mt-3 w-full shrink-0 flex items-center justify-between border-t border-onicord-border pt-3 select-none gap-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-onicord-text truncate">
              {currentName}
            </p>
            <p className="text-xs text-onicord-muted mt-0.5">
              {formatBytes && currentSize !== undefined && currentSize !== null ? formatBytes(currentSize) : `${currentSize ?? 0} bytes`} — {t("chat.storedLocally", "Almacenado localmente")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (window.electronAPI?.showItemInFolder) {
                window.electronAPI.showItemInFolder(currentPath);
              } else {
                console.warn("showItemInFolder is not defined");
              }
            }}
            className="onicord-btn-secondary px-3 py-1.5 text-xs shrink-0 border border-onicord-island hover:bg-onicord-accent hover:text-onicord-on-accent rounded-full flex items-center gap-1.5 transition-all duration-fast"
          >
            <MaterialIcon name="folder_open" size="sm" />
            <span>{t("chat.openLocation", "Abrir carpeta")}</span>
          </button>
        </div>
      </div>

      {contextMenu && serverScopeKey && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          zIndex="var(--z-overlay-top, 100)"
          title={t("mediaPreview.serverProfileContextTitle", "Establecer como")}
          items={[
            {
              label: t("mediaPreview.setAsServerAvatar", "Imagen de perfil"),
              icon: <MaterialIcon name="account_circle" size="sm" />,
              disabled: isUpdatingProfile,
              onClick: () => handleApplyServerImage("avatar"),
            },
            {
              label: t("mediaPreview.setAsServerBanner", "Banner"),
              icon: <MaterialIcon name="panorama" size="sm" />,
              disabled: isUpdatingProfile,
              onClick: () => handleApplyServerImage("banner"),
            },
          ]}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>,
    document.body
  );
}

interface NativeVideoPlayerProps {
  src: string;
  initialTime?: number;
}

function NativeVideoPlayer({ src, initialTime = 0 }: NativeVideoPlayerProps) {
  const videoRef = useRef<WebkitHTMLVideoElement | null>(null);

  const logDiag = (level: string, msg: string) => {
    console.log(`[OniDiag][VIDEO] ${msg}`);
    if (window.electronAPI?.diagLog) {
      window.electronAPI.diagLog(level, "UI-Console", `[OniDiag][VIDEO] ${msg}`);
    }
  };

  useEffect(() => {
    logDiag("info", `Video player mounted. src=${src}, initialTime=${initialTime}`);
    if (initialTime > 0 && videoRef.current) {
      const vid = videoRef.current;
      const applyTime = () => {
        try {
          if (initialTime > 0) {
            vid.currentTime = initialTime;
            logDiag("info", `Applied initialTime ${initialTime} to video`);
          }
        } catch (e) {
          logDiag("error", `Error applying initialTime: ${e instanceof Error ? e.message : String(e)}`);
        }
      };
      if (vid.readyState >= 1) {
        applyTime();
      } else {
        vid.addEventListener("loadedmetadata", applyTime, { once: true });
        vid.addEventListener("canplay", applyTime, { once: true });
      }
    }
  }, [initialTime, src]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const doc = document as WebkitDocument;

    const handleFSChange = () => {
      const isFS = !!(doc.fullscreenElement || doc.webkitFullscreenElement);
      logDiag("info", `fullscreenchange event fired: isFS=${isFS}`);
    };

    const handleFSError = (err: Event) => {
      const errMsg = (err as { message?: string }).message;
      logDiag("error", `fullscreenerror event fired: ${errMsg || "Rejected by browser/policy"}`);
    };

    vid.addEventListener("fullscreenchange", handleFSChange);
    vid.addEventListener("fullscreenerror", handleFSError);
    vid.addEventListener("webkitfullscreenchange", handleFSChange);
    vid.addEventListener("webkitfullscreenerror", handleFSError);
    document.addEventListener("fullscreenchange", handleFSChange);
    document.addEventListener("fullscreenerror", handleFSError);

    return () => {
      vid.removeEventListener("fullscreenchange", handleFSChange);
      vid.removeEventListener("fullscreenerror", handleFSError);
      vid.removeEventListener("webkitfullscreenchange", handleFSChange);
      vid.removeEventListener("webkitfullscreenerror", handleFSError);
      document.removeEventListener("fullscreenchange", handleFSChange);
      document.removeEventListener("fullscreenerror", handleFSError);
    };
  }, []);

  const handleDoubleClick = async () => {
    logDiag("info", "Double click triggered on video element");
    const vid = videoRef.current;
    if (!vid) return;
    const doc = document as WebkitDocument;

    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      logDiag("info", "Attempting exitFullscreen()");
      try {
        if (doc.exitFullscreen) await doc.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
      } catch (e) {
        logDiag("error", `exitFullscreen failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    } else {
      logDiag("info", "Attempting requestFullscreen()");
      try {
        if (vid.requestFullscreen) {
          await vid.requestFullscreen();
          logDiag("info", "requestFullscreen() Promise resolved successfully!");
        } else if (vid.webkitEnterFullscreen) {
          vid.webkitEnterFullscreen();
          logDiag("info", "webkitEnterFullscreen() executed!");
        }
      } catch (e) {
        logDiag("error", `requestFullscreen failed: ${e instanceof Error ? e.message : String(e)}`);
        try {
          if (vid.webkitEnterFullscreen) {
            vid.webkitEnterFullscreen();
            logDiag("info", "Fallback webkitEnterFullscreen() executed!");
          }
        } catch (err2) {
          logDiag("error", `Fallback webkitEnterFullscreen failed: ${err2 instanceof Error ? err2.message : String(err2)}`);
        }
      }
    }
  };

  return (
    <video
      ref={videoRef}
      key={src}
      src={src}
      controls
      autoPlay
      onDoubleClick={handleDoubleClick}
      onPlay={() => logDiag("info", "Video playing")}
      onPause={() => logDiag("info", "Video paused")}
      className="w-full max-w-5xl max-h-[82vh] object-contain rounded-2xl shadow-xl bg-black border border-onicord-on-scrim/10"
    />
  );
}

interface NativeAudioPlayerProps {
  src: string;
  fileName?: string;
  fileSize?: number;
  audioCover: string | null;
  formatBytes?: (bytes: number, decimals?: number) => string;
}

function NativeAudioPlayer({ src, fileName, fileSize = 0, audioCover, formatBytes }: NativeAudioPlayerProps) {
  return (
    <div className="flex flex-col items-center justify-center p-6 bg-onicord-mantle/95 rounded-2xl border border-onicord-island w-full max-w-md gap-4 shadow-2xl backdrop-blur-xl animate-fade-in">
      {audioCover ? (
        <div className="relative group w-48 h-48 sm:w-56 sm:h-56 rounded-2xl overflow-hidden shadow-2xl border border-onicord-on-scrim/10 flex items-center justify-center bg-onicord-scrim">
          <img
            src={audioCover}
            alt={fileName}
            className="w-full h-full object-cover rounded-2xl animate-fade-in transition-transform duration-relaxed group-hover:scale-105"
          />
        </div>
      ) : (
        <div className="w-20 h-20 rounded-full bg-onicord-accent/20 border border-onicord-accent/40 flex items-center justify-center text-onicord-accent shadow-inner">
          <MaterialIcon name="audiotrack" size="xl" />
        </div>
      )}
      <div className="w-full text-center px-2">
        <h4 className="text-sm font-bold text-onicord-text truncate max-w-full" title={fileName}>
          {fileName}
        </h4>
        {fileSize > 0 && (
          <p className="text-xs text-onicord-muted font-mono mt-0.5">
            {formatBytes ? formatBytes(fileSize) : ""}
          </p>
        )}
      </div>
      <audio
        key={src}
        src={src}
        controls
        autoPlay
        className="w-full"
      />
    </div>
  );
}

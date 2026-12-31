import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../../icons/MaterialIcon";
import { soundEngine } from "../../../lib/soundEngine";
import { isInviteUrl } from "../../../lib/inviteUtils";
import { clientOgCache, type OpenGraphData } from "./MessageEmbedCard";

const URL_REGEX = /(https?:\/\/[^\s<>()]+)/i;

export function extractFirstPreviewableUrl(text: string | null | undefined): string | null {
  if (!text || typeof text !== "string") return null;
  const match = text.match(URL_REGEX);
  if (!match) return null;
  const candidate = match[0].replace(/[.,;:!?]+$/, "");
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (isInviteUrl(candidate)) return null;
    return candidate;
  } catch {
    return null;
  }
}

export interface ComposerLinkPreviewProps {
  url: string | null | undefined;
  dismissed?: boolean;
  onDismiss?: (url: string) => void;
}

export default function ComposerLinkPreview({
  url,
  dismissed = false,
  onDismiss,
}: ComposerLinkPreviewProps) {
  const { t } = useTranslation();
  const [ogEnabled, setOgEnabled] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem("onicord_general_settings");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.enableOpenGraph !== undefined) {
          return Boolean(parsed.enableOpenGraph);
        }
      }
    } catch {}
    return true;
  });

  const cached = url ? clientOgCache.get(url) ?? null : null;
  const [ogData, setOgData] = useState<OpenGraphData | null>(() => cached || null);
  const [loading, setLoading] = useState<boolean>(false);
  const [imgError, setImgError] = useState<boolean>(false);

  useEffect(() => {
    const handleUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ enableOpenGraph?: boolean }>).detail;
      if (detail?.enableOpenGraph !== undefined) {
        setOgEnabled(Boolean(detail.enableOpenGraph));
      }
    };
    window.addEventListener("onicord:general-settings-updated", handleUpdate);
    return () =>
      window.removeEventListener("onicord:general-settings-updated", handleUpdate);
  }, []);

  useEffect(() => {
    setImgError(false);

    if (!url || dismissed || !ogEnabled) {
      setLoading(false);
      if (!url) setOgData(null);
      return;
    }

    if (clientOgCache.has(url)) {
      setOgData(clientOgCache.get(url) ?? null);
      setLoading(false);
      return;
    }

    if (!window.electronAPI?.fetchOpenGraph) {
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setOgData(null);

    const timer = setTimeout(() => {
      window.electronAPI
        ?.fetchOpenGraph?.(url)
        .then((rawData) => {
          const data = rawData as OpenGraphData | null | undefined;
          if (!active) return;
          if (data && data.success !== false) {
            clientOgCache.set(url, data);
            setOgData(data);
          } else {
            setOgData(null);
          }
        })
        .catch(() => {
          if (active) setOgData(null);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 350);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [url, dismissed, ogEnabled]);

  const shouldShow =
    Boolean(url) &&
    !dismissed &&
    ogEnabled &&
    (loading || (ogData && ogData.success !== false && (ogData.title || ogData.description || ogData.image)));

  let hostname = "";
  if (url) {
    try {
      hostname = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      hostname = url;
    }
  }

  return (
    <div
      className={`w-full overflow-hidden transition-all duration-relaxed ease-in-out shrink-0 ${
        shouldShow
          ? "max-h-24 opacity-100 mb-2 pointer-events-auto"
          : "max-h-0 opacity-0 mb-0 pointer-events-none"
      }`}
    >
      {shouldShow && (
        <div className="relative flex items-center gap-3 rounded-lg border border-onicord-border bg-onicord-mantle/80 px-2.5 py-2 pr-9">
          <div className="w-12 h-12 rounded-md bg-onicord-base border border-onicord-border-subtle overflow-hidden shrink-0 flex items-center justify-center">
            {loading ? (
              <MaterialIcon
                name="language"
                size="sm"
                className="text-onicord-muted animate-pulse"
              />
            ) : ogData?.image && !imgError ? (
              <img
                src={ogData.image}
                alt=""
                className="w-full h-full object-cover"
                onError={() => setImgError(true)}
              />
            ) : (
              <MaterialIcon
                name="link"
                size="sm"
                className="text-onicord-accent"
              />
            )}
          </div>

          <div className="min-w-0 flex-1">
            {loading ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-2xs font-medium text-onicord-muted truncate">
                  {t("chat.embed.loading", "Cargando vista previa...")}
                </span>
                <span className="text-xs text-onicord-text/70 truncate">
                  {hostname}
                </span>
              </div>
            ) : (
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-2xs font-semibold uppercase tracking-wide text-onicord-accent truncate">
                  {ogData?.siteName || hostname || t("chat.embed.webLink", "Enlace Web")}
                </span>
                <span className="text-xs font-semibold text-onicord-text truncate">
                  {ogData?.title || url}
                </span>
                {ogData?.description && (
                  <span className="text-2xs text-onicord-muted truncate">
                    {ogData.description}
                  </span>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              soundEngine.playNav("close");
              if (url) onDismiss?.(url);
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 rounded-full flex items-center justify-center text-onicord-muted hover:text-onicord-danger hover:bg-onicord-overlay/60 transition-colors duration-fast cursor-pointer"
            title={t("chat.embed.removePreview", "Eliminar vista previa")}
            aria-label={t("chat.embed.removePreview", "Eliminar vista previa")}
          >
            <MaterialIcon name="close" size="sm" />
          </button>
        </div>
      )}
    </div>
  );
}

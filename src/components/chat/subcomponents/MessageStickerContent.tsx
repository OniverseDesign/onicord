import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import SmartAnimatedImage from "../../ui/SmartAnimatedImage";
import { getMediaUrl } from "../../../lib/media";

interface StickerMeta {
  stickerId?: string;
  stickerName?: string;
  ext?: string;
  fallbackBase64?: string;
  body?: unknown;
}

interface SyncCompletePayload {
  type?: string;
  stickerId?: string;
}

export interface MessageStickerContentProps {
  rawText: string;
  timestamp?: number | null;
}

export default function MessageStickerContent({ rawText, timestamp }: MessageStickerContentProps) {
  useTranslation();
  const [stickerSrc, setStickerSrc] = useState<string | null>(null);

  const stickerMeta = ((): StickerMeta | null => {
    try {
      let parsed: unknown = JSON.parse(rawText);
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        if (record.body) {
          if (typeof record.body === "string") {
            try {
              parsed = JSON.parse(record.body);
            } catch {
              // keep original parsed payload
            }
          } else if (typeof record.body === "object") {
            parsed = record.body;
          }
        }
      }
      return parsed && typeof parsed === "object" ? (parsed as StickerMeta) : null;
    } catch (e) {
      console.error("Error parseando metadatos de sticker:", e);
      return null;
    }
  })();

  useEffect(() => {
    if (!stickerMeta?.stickerId) return;
    let isMounted = true;

    const loadSticker = () => {
      window.electronAPI
        ?.getStickerPath(stickerMeta.stickerId!)
        .then((cachedPath: unknown) => {
          if (!isMounted) return;

          if (typeof cachedPath === "string" && cachedPath) {
            setStickerSrc(getMediaUrl(cachedPath));
          } else if (stickerMeta.fallbackBase64) {
            setStickerSrc(stickerMeta.fallbackBase64);
            window.electronAPI?.saveStickerLocal({
              id: stickerMeta.stickerId!,
              ext: stickerMeta.ext,
              base64Data: stickerMeta.fallbackBase64,
            });
          } else {
            setStickerSrc(null);
            // Request missing sticker over P2P mesh
            window.electronAPI?.requestSticker?.({
              id: stickerMeta.stickerId!,
              ext: stickerMeta.ext,
            });
          }
        });
    };

    loadSticker();

    const unsub = window.electronAPI?.onSyncComplete?.((data: SyncCompletePayload) => {
      if (data?.type === "sticker_imported" || data?.type === "sticker_pack_imported") {
        if (!data?.stickerId || data.stickerId === stickerMeta.stickerId) {
          loadSticker();
        }
      }
    });

    return () => {
      isMounted = false;
      unsub?.();
    };
  }, [stickerMeta?.stickerId, stickerMeta?.fallbackBase64, stickerMeta?.ext]);

  if (!stickerMeta) return null;

  return (
    <div className="flex flex-col items-start justify-start w-full h-auto my-2 pb-1">
      <div className="w-[120px] h-[120px] overflow-hidden rounded-onicord-button mt-1 flex items-center justify-center select-none bg-transparent">
        {stickerSrc ? (
          <SmartAnimatedImage
            src={stickerSrc}
            alt={stickerMeta.stickerName}
            className="w-full h-full object-contain select-none pointer-events-none rounded-onicord-button"
            timestamp={timestamp}
          />
        ) : (
          <div className="h-24 w-24 bg-onicord-tint/[0.03] border border-onicord-border animate-pulse rounded-onicord-button flex items-center justify-center opacity-40">
            🖼️
          </div>
        )}
      </div>
    </div>
  );
}

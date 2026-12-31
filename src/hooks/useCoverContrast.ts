import { useEffect, useState } from "react";

const MAX_CACHE_SIZE = 50;
const SAMPLE_SIZE = 24;
const COVER_ALPHA = 0.7;
const LIGHT_LUMINANCE_THRESHOLD = 0.42;

export interface CoverContrastResult {
  isLight: boolean;
  luminance: number;
}

const contrastCache = new Map<string, CoverContrastResult>();

const DEFAULT_CONTRAST: CoverContrastResult = { isLight: false, luminance: 0 };

function toLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function getSurfaceRgb(): [number, number, number] {
  try {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue("--onicord-bg-surface")
      .trim();
    const parts = raw.split(/\s+/).map(Number);
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
      return [parts[0], parts[1], parts[2]];
    }
  } catch {
    // ignore
  }
  return [24, 24, 37];
}

function setCacheEntry(key: string, value: CoverContrastResult): void {
  if (contrastCache.has(key)) {
    contrastCache.delete(key);
  } else if (contrastCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = contrastCache.keys().next().value;
    if (oldestKey !== undefined) contrastCache.delete(oldestKey);
  }
  contrastCache.set(key, value);
}

function analyzeImageLuminance(url: string): Promise<CoverContrastResult> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";

    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = SAMPLE_SIZE;
        canvas.height = SAMPLE_SIZE;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(DEFAULT_CONTRAST);
          return;
        }
        ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        const { data } = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a >= 32) {
            rSum += data[i];
            gSum += data[i + 1];
            bSum += data[i + 2];
            count += 1;
          }
        }

        if (count === 0) {
          resolve(DEFAULT_CONTRAST);
          return;
        }

        const [surfR, surfG, surfB] = getSurfaceRgb();
        const coverR = rSum / count;
        const coverG = gSum / count;
        const coverB = bSum / count;

        const r = coverR * COVER_ALPHA + surfR * (1 - COVER_ALPHA);
        const g = coverG * COVER_ALPHA + surfG * (1 - COVER_ALPHA);
        const b = coverB * COVER_ALPHA + surfB * (1 - COVER_ALPHA);

        const luminance =
          0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

        resolve({
          isLight: luminance > LIGHT_LUMINANCE_THRESHOLD,
          luminance,
        });
      } catch {
        // Safe fallback when CDN omits CORS headers (SecurityError)
        resolve(DEFAULT_CONTRAST);
      }
    };

    img.onerror = () => resolve(DEFAULT_CONTRAST);
    img.src = url;
  });
}

function getThemeKey() {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.getAttribute("data-theme") || "dark";
}

/**
 * Samples an album cover image offscreen to compute WCAG relative luminance
 * and returns whether foreground text/icons should switch to dark ink.
 */
export function useCoverContrast(imageUrl?: string | null): CoverContrastResult {
  const [themeKey, setThemeKey] = useState<string>(getThemeKey);
  const cacheKey = imageUrl ? `${themeKey}::${imageUrl}` : null;

  const [contrast, setContrast] = useState<CoverContrastResult>(() =>
    cacheKey && contrastCache.has(cacheKey)
      ? contrastCache.get(cacheKey) ?? DEFAULT_CONTRAST
      : DEFAULT_CONTRAST
  );

  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      const next = getThemeKey();
      setThemeKey((prev) => (prev === next ? prev : next));
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!imageUrl || !cacheKey) {
      setContrast(DEFAULT_CONTRAST);
      return;
    }

    if (contrastCache.has(cacheKey)) {
      const cached = contrastCache.get(cacheKey) ?? DEFAULT_CONTRAST;
      setCacheEntry(cacheKey, cached);
      setContrast(cached);
      return;
    }

    let cancelled = false;
    analyzeImageLuminance(imageUrl).then((result) => {
      setCacheEntry(cacheKey, result);
      if (!cancelled) {
        setContrast(result);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [imageUrl, cacheKey]);

  return contrast;
}

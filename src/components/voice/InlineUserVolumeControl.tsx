import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import { cn } from "../../lib/cn";

export interface InlineUserVolumeControlProps {
  volume?: number;
  onVolumeChange?: (volume: number) => void;
}

/**
 * Inline user volume slider and quick mute/reset controls rendered directly inside ContextMenu.
 */
export default function InlineUserVolumeControl({
  volume = 100,
  onVolumeChange,
}: InlineUserVolumeControlProps) {
  const { t } = useTranslation();
  const initialVol =
    typeof volume === "number"
      ? Math.max(0, Math.min(200, Math.round(volume)))
      : 100;
  const [currentVol, setCurrentVol] = useState(initialVol);
  const [lastNonZeroVol, setLastNonZeroVol] = useState(
    initialVol > 0 ? initialVol : 100
  );

  useEffect(() => {
    if (typeof volume === "number") {
      const clamped = Math.max(0, Math.min(200, Math.round(volume)));
      setCurrentVol(clamped);
      if (clamped > 0) {
        setLastNonZeroVol(clamped);
      }
    }
  }, [volume]);

  const handleVolChange = useCallback(
    (newVal: number) => {
      const clamped = Math.max(0, Math.min(200, Math.round(Number(newVal))));
      setCurrentVol(clamped);
      if (clamped > 0) {
        setLastNonZeroVol(clamped);
      }
      onVolumeChange?.(clamped);
    },
    [onVolumeChange]
  );

  const handleToggleMute = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (currentVol > 0) {
      handleVolChange(0);
    } else {
      handleVolChange(lastNonZeroVol || 100);
    }
  };

  const isMuted = currentVol === 0;
  const fillPercent = Math.max(0, Math.min(100, (currentVol / 200) * 100));
  let volumeIcon = "volume_up";
  if (isMuted) volumeIcon = "volume_off";
  else if (currentVol < 50) volumeIcon = "volume_down";

  return (
    <div
      className="px-2 py-1.5 rounded bg-onicord-base/50 border border-onicord-border space-y-3"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={handleToggleMute}
            title={
              isMuted
                ? t("contextMenu.unmuteUser", "Desilenciar usuario")
                : t("contextMenu.muteUser", "Silenciar usuario")
            }
            className={cn(
              "p-0.5 rounded transition-colors cursor-pointer shrink-0 flex items-center justify-center",
              isMuted
                ? "text-onicord-danger hover:bg-onicord-danger/15"
                : "text-onicord-subtext hover:text-onicord-text hover:bg-onicord-hover"
            )}
          >
            <MaterialIcon name={volumeIcon} size={15} />
          </button>
          <span className="text-xs text-onicord-text truncate">
            {t("contextMenu.userVolume", "Volumen de usuario")}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {currentVol !== 100 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleVolChange(100);
              }}
              title={t("contextMenu.resetVolume", "Restablecer (100%)")}
              className="p-0.5 rounded text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover transition-colors cursor-pointer flex items-center justify-center"
            >
              <MaterialIcon name="restart_alt" size={14} />
            </button>
          )}
          <span
            className={cn(
              "text-xs font-mono font-bold tabular-nums",
              isMuted ? "text-onicord-danger" : "text-onicord-accent"
            )}
          >
            {currentVol}%
          </span>
        </div>
      </div>

      <input
        type="range"
        min={0}
        max={200}
        value={currentVol}
        onChange={(e) => handleVolChange(Number(e.target.value))}
        onDoubleClick={() => handleVolChange(100)}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        aria-label={t("contextMenu.userVolume", "Volumen de usuario")}
        style={{
          background: `linear-gradient(to right, rgb(var(--onicord-accent-rgb)) 0%, rgb(var(--onicord-accent-rgb)) ${fillPercent}%, rgb(var(--onicord-tint-rgb) / 0.15) ${fillPercent}%, rgb(var(--onicord-tint-rgb) / 0.15) 100%)`,
        }}
        className="w-full h-1.5 rounded-lg appearance-none cursor-pointer accent-onicord-accent"
      />
    </div>
  );
}

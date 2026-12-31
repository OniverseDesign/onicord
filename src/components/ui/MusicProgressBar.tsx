import React, { memo, useState } from "react";
import { useMusicPlaybackStore } from "../../stores/useMusicPlaybackStore";

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export interface MusicProgressBarProps {
  durationLabel?: string;
  timeTextClassName?: string;
  trackClassName?: string;
  fillClassName?: string;
  wrapperClassName?: string;
  onSeek?: ((seconds: number) => void) | null;
  canSeek?: boolean;
}

/**
 * Leaf progress bar + time display subscribed atomically to useMusicPlaybackStore.
 * Prevents full MusicIsland / MusicPlayerWidget re-renders on audio `timeupdate` events.
 */
const MusicProgressBar = memo(function MusicProgressBar({
  durationLabel = "0:00",
  timeTextClassName = "text-onicord-text",
  trackClassName = "bg-onicord-tint/10",
  fillClassName = "bg-onicord-accent",
  wrapperClassName = "w-full",
  onSeek = null,
  canSeek = false,
}: MusicProgressBarProps) {
  const currentTimeFormatted = useMusicPlaybackStore((s) => s.currentTimeFormatted);
  const progressPercent = useMusicPlaybackStore((s) => s.progressPercent);
  const durationSec = useMusicPlaybackStore((s) => s.durationSec);
  const isLoadingTrack = useMusicPlaybackStore((s) => s.isLoadingTrack);

  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const interactive = Boolean(canSeek && typeof onSeek === "function" && durationSec > 0);

  const computeRatio = (e: React.PointerEvent<HTMLDivElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return 0;
    return Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragRatio(computeRatio(e));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || dragRatio === null) return;
    setDragRatio(computeRatio(e));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || dragRatio === null) return;
    const finalRatio = computeRatio(e);
    setDragRatio(null);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    onSeek?.(finalRatio * durationSec);
  };

  const handlePointerCancel = () => {
    if (dragRatio !== null) setDragRatio(null);
  };

  const displayedTime =
    dragRatio !== null ? formatSeconds(dragRatio * durationSec) : currentTimeFormatted;
  const displayedPercent = dragRatio !== null ? dragRatio * 100 : progressPercent;

  return (
    <div className={wrapperClassName}>
      <div
        className={`flex items-center justify-between text-2xs font-mono mb-1 px-0.5 transition-colors ${timeTextClassName}`}
      >
        <span>{displayedTime}</span>
        <span>{durationLabel}</span>
      </div>
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        className={`h-2 ${trackClassName} rounded-full overflow-hidden w-full relative transition-all ${
          interactive ? "cursor-pointer hover:h-2.5" : ""
        } ${isLoadingTrack ? "animate-pulse" : ""}`}
      >
        <div
          className={`h-full ${fillClassName} transition-all duration-fast rounded-full`}
          style={{ width: `${displayedPercent}%` }}
        />
      </div>
    </div>
  );
});

export default MusicProgressBar;

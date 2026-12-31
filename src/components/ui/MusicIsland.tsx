import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import MusicProgressBar from "./MusicProgressBar";
import { useMusicPlaybackStore } from "../../stores/useMusicPlaybackStore";
import { useCoverContrast } from "../../hooks/useCoverContrast";

export interface MusicTrackItem {
  trackId?: string;
  title?: string;
  author?: string;
  thumbnail?: string;
  duration?: string;
  source?: string;
  originalUrl?: string;
}

export interface MusicIslandState {
  currentTrack?: MusicTrackItem | null;
  playlist?: MusicTrackItem[];
  isPlaying?: boolean;
  volume?: number;
  setVolume?: (val: number) => void;
  playHistory?: MusicTrackItem[];
  repeatMode?: number;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  setPlaylist?: React.Dispatch<React.SetStateAction<MusicTrackItem[]>>;
  hasJoinedMusic?: boolean | string;
  setHasJoinedMusic?: (val: boolean | string) => void;
  ignoreMusic?: () => void;
  canManageMusic?: boolean;
  removeFromQueue?: (id: string | undefined) => void;
  reorderQueue?: (fromIdx: number, toIdx: number) => void;
  pauseTrack?: () => void;
  resumeTrack?: () => void;
  skipTrack?: () => void;
  stopTrack?: () => void;
  playTrackNow?: (url: string) => void;
  playFromQueue?: (index: number, track: MusicTrackItem) => void;
  enqueueTrack?: (url: string) => void;
  seekTo?: ((seconds: number) => void) | null;
  toggleRepeat?: () => void;
  setRepeatMode?: (mode: number) => void;
}

export interface MusicIslandProps {
  musicState?: MusicIslandState | null;
}

export default function MusicIsland({ musicState }: MusicIslandProps) {
  const { t } = useTranslation();
  const isLoadingTrack = useMusicPlaybackStore((s) => s.isLoadingTrack);

  const {
    currentTrack = null,
    playlist = [],
    isPlaying = false,
    volume = 0.5,
    setVolume,
    playHistory = [],
    repeatMode = 0,
    audioRef,
    setPlaylist,
    hasJoinedMusic = false,
    setHasJoinedMusic,
    ignoreMusic,
    canManageMusic = true,
    removeFromQueue,
    reorderQueue,
    pauseTrack,
    resumeTrack,
    skipTrack,
    stopTrack,
    playTrackNow,
    playFromQueue,
    enqueueTrack,
    seekTo,
    toggleRepeat: contextToggleRepeat,
    setRepeatMode,
  } = musicState || {};

  const [showQueue, setShowQueue] = useState(false);
  const [activeTab, setActiveTab] = useState<"queue" | "history">("queue");
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [cachedTrack, setCachedTrack] = useState<MusicTrackItem | null>(currentTrack);

  useEffect(() => {
    if (playlist.length === 0 && playHistory.length === 0) setShowQueue(false);
  }, [playlist.length, playHistory.length]);

  useEffect(() => {
    if (currentTrack) {
      setCachedTrack(currentTrack);
    }
  }, [currentTrack]);

  const isVisible = Boolean(currentTrack && hasJoinedMusic === true);
  const displayTrack = currentTrack || cachedTrack;
  const { isLight } = useCoverContrast(displayTrack?.thumbnail);

  if (!musicState) return null;

  const tone = isLight
    ? {
        scrim: "bg-onicord-on-scrim/15",
        primaryText: "text-onicord-dark",
        secondaryText: "text-onicord-on-light/75",
        authorText: "text-onicord-dark-sub",
        activeTab: "text-onicord-dark underline underline-offset-4",
        inactiveTab: "text-onicord-on-light/70 hover:text-onicord-dark",
        controlBtn:
          "bg-onicord-on-light/10 hover:bg-onicord-on-light/20 text-onicord-dark border-onicord-on-light/15",
        playBtn:
          "bg-onicord-on-light/15 hover:bg-onicord-accent text-onicord-dark hover:text-onicord-on-accent border-onicord-on-light/20",
        repeatActive:
          "bg-onicord-on-light/20 text-onicord-dark border border-onicord-on-light/25",
        volumeContainer: "bg-onicord-on-light/10 border-onicord-on-light/15",
        volumeFillRgb: "var(--onicord-on-light-rgb)",
        volumeTrackRgb: "var(--onicord-on-light-rgb) / 0.2",
        progressTime: "text-onicord-on-light/80",
        progressTrack: "bg-onicord-on-light/20",
        progressFill: "bg-onicord-on-light",
        rowHover: "hover:bg-onicord-on-light/10",
        rowTitle: "text-onicord-dark group-hover:text-onicord-dark",
        rowActionBtn:
          "text-onicord-on-light/75 bg-onicord-on-light/10 border-onicord-on-light/15",
      }
    : {
        scrim: "bg-onicord-scrim-soft",
        primaryText: "text-onicord-on-scrim",
        secondaryText: "text-onicord-on-scrim/75",
        authorText: "text-onicord-accent",
        activeTab: "text-onicord-accent",
        inactiveTab: "text-onicord-on-scrim/70 hover:text-onicord-on-scrim",
        controlBtn:
          "bg-onicord-on-scrim/10 hover:bg-onicord-on-scrim/20 text-onicord-on-scrim border-onicord-on-scrim/15",
        playBtn:
          "bg-onicord-on-scrim/15 hover:bg-onicord-accent text-onicord-on-scrim hover:text-onicord-on-accent border-onicord-on-scrim/20",
        repeatActive:
          "bg-onicord-accent/25 text-onicord-accent border border-onicord-accent/35",
        volumeContainer: "bg-onicord-on-scrim/10 border-onicord-on-scrim/15",
        volumeFillRgb: "var(--onicord-on-scrim-rgb)",
        volumeTrackRgb: "var(--onicord-on-scrim-rgb) / 0.2",
        progressTime: "text-onicord-on-scrim/85",
        progressTrack: "bg-onicord-on-scrim/20",
        progressFill: "bg-onicord-accent",
        rowHover: "hover:bg-onicord-on-scrim/10",
        rowTitle: "text-onicord-on-scrim group-hover:text-onicord-accent",
        rowActionBtn:
          "text-onicord-on-scrim/75 bg-onicord-on-scrim/10 border-onicord-on-scrim/15",
      };

  const handleTabClick = (
    tabName: "queue" | "history",
    showState: boolean,
    setShowState: React.Dispatch<React.SetStateAction<boolean>>
  ) => {
    if (activeTab === tabName) {
      setShowState(!showState);
    } else {
      setActiveTab(tabName);
      setShowState(true);
    }
  };

  const togglePlayPause = () => {
    if (!canManageMusic) return;
    if (isPlaying) {
      pauseTrack?.();
    } else {
      resumeTrack?.();
    }
  };

  const handleSkipTrack = () => {
    if (!canManageMusic) return;
    skipTrack?.();
  };

  const forceStopMedia = () => {
    if (!canManageMusic) return;
    stopTrack?.();
  };

  const toggleRepeat = () => {
    if (!canManageMusic) return;
    if (contextToggleRepeat) {
      contextToggleRepeat();
    } else if (setRepeatMode) {
      setRepeatMode((repeatMode + 1) % 3);
    }
  };

  const handlePlayTrack = (track: MusicTrackItem, index: number) => {
    if (activeTab === "queue") {
      if (canManageMusic) {
        playFromQueue?.(index, track);
      }
      return;
    }

    const url =
      track.originalUrl ||
      (track.source?.toLowerCase().includes("soundcloud")
        ? `https://soundcloud.com/tracks/${track.trackId}`
        : `https://youtube.com/watch?v=${track.trackId}`);

    if (canManageMusic) {
      playTrackNow?.(url);
    } else {
      enqueueTrack?.(url);
    }
  };

  const handleRemoveTrack = (id: string | undefined, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (!canManageMusic) return;
    if (removeFromQueue) {
      removeFromQueue(id);
    } else {
      setPlaylist?.((prev) => prev.filter((item) => item.trackId !== id));
    }
  };

  const handleAddToQueue = (track: MusicTrackItem, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const url =
      track.originalUrl ||
      (track.source?.toLowerCase().includes("soundcloud")
        ? `https://soundcloud.com/tracks/${track.trackId}`
        : `https://youtube.com/watch?v=${track.trackId}`);

    enqueueTrack?.(url);
  };

  return (
    <div
      className={`w-full overflow-hidden transition-all duration-relaxed ease-in-out shrink-0 flex flex-col ${
        isVisible
          ? "max-h-[500px] opacity-100 scale-100 pointer-events-auto"
          : "max-h-0 opacity-0 scale-95 pointer-events-none -mb-[calc(var(--gap)+3px)]"
      }`}
    >
      {displayTrack && (
        <div className="w-full shrink-0 bg-onicord-surface/90 rounded-onicord-outer-p4 border border-onicord-island flex flex-col overflow-hidden select-none relative backdrop-blur-onicord-popover">
          <div
            className="absolute inset-0 z-0 pointer-events-none opacity-70 scale-110 blur-lg transition-all duration-slow"
            style={{
              backgroundImage: `url(${displayTrack?.thumbnail})`,
              backgroundPosition: "center",
              backgroundSize: "cover",
            }}
          />
          <div
            className={`absolute inset-0 z-0 pointer-events-none transition-colors duration-normal ${tone.scrim}`}
          />

          <div className="p-3 flex flex-col gap-3 z-10 w-full">
            {/* Top section: Thumbnail on left, track info on right */}
            <div className="flex items-center gap-4 w-full">
              <div className="w-24 h-24 shrink-0 rounded-onicord-button overflow-hidden bg-onicord-scrim border border-onicord-border relative shadow-md">
                <img
                  src={displayTrack?.thumbnail}
                  className="w-full h-full object-cover"
                  alt=""
                />
              </div>

              <div className="flex-1 min-w-0 flex flex-col justify-center gap-2 h-24 py-0.5">
                <div className="text-left">
                  <h2
                    className={`text-base font-semibold tracking-wide truncate transition-colors duration-normal ${tone.primaryText}`}
                  >
                    {displayTrack?.title}
                  </h2>
                  <p
                    className={`text-xs font-medium truncate mt-0.5 opacity-90 transition-colors duration-normal ${tone.authorText}`}
                  >
                    {isLoadingTrack
                      ? t("music.loadingTrack", "Cargando pista...")
                      : displayTrack?.author}
                  </p>
                </div>

                <MusicProgressBar
                  durationLabel={displayTrack?.duration || "0:00"}
                  timeTextClassName={tone.progressTime}
                  trackClassName={tone.progressTrack}
                  fillClassName={tone.progressFill}
                  onSeek={seekTo}
                  canSeek={canManageMusic}
                />
              </div>
            </div>

            {/* Bottom section: Playback controls on left, volume slider on right */}
            <div className="flex items-center justify-between w-full gap-2">
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={togglePlayPause}
                  disabled={!canManageMusic}
                  className={`w-10 h-10 rounded-full flex items-center justify-center font-bold transition-all duration-normal border text-xs active:scale-95 ${tone.playBtn} ${
                    !canManageMusic
                      ? "opacity-40 cursor-not-allowed hover:bg-transparent"
                      : "cursor-pointer"
                  }`}
                  title={
                    !canManageMusic
                      ? t("music.noPermission", "No tienes permisos para controlar la música")
                      : undefined
                  }
                >
                  {isPlaying ? (
                    <MaterialIcon name="pause" size="lg" />
                  ) : (
                    <MaterialIcon name="play_arrow" size="lg" />
                  )}
                </button>
                <button
                  onClick={handleSkipTrack}
                  disabled={!canManageMusic}
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-xs transition-all duration-normal border active:scale-95 ${tone.controlBtn} ${
                    !canManageMusic ? "opacity-40 cursor-not-allowed" : "cursor-pointer"
                  }`}
                  title={
                    !canManageMusic
                      ? t("music.noPermission", "No tienes permisos para controlar la música")
                      : undefined
                  }
                >
                  <MaterialIcon name="skip_next" size="lg" />
                </button>
                <button
                  onClick={forceStopMedia}
                  disabled={!canManageMusic}
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-xs transition-all duration-normal border active:scale-95 ${tone.controlBtn} ${
                    !canManageMusic ? "opacity-40 cursor-not-allowed" : "cursor-pointer"
                  }`}
                  title={
                    !canManageMusic
                      ? t("music.noPermission", "No tienes permisos para controlar la música")
                      : t("music.stopForAll", "Detener música para todos")
                  }
                >
                  <MaterialIcon name="stop" size="lg" />
                </button>
                <button
                  onClick={() => {
                    if (ignoreMusic) {
                      ignoreMusic();
                    } else {
                      setHasJoinedMusic?.("ignored");
                    }
                  }}
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-xs transition-all duration-normal border active:scale-95 cursor-pointer ${tone.controlBtn}`}
                  title={t("music.leaveListening", "Dejar de escuchar")}
                >
                  <MaterialIcon name="music_off" size="base" weight={400} />
                </button>
              </div>

              <div
                className={`flex-1 max-w-[150px] flex rounded-full items-center px-2.5 gap-1.5 min-w-0 h-8 border transition-colors duration-normal ${tone.volumeContainer}`}
              >
                <div
                  className={`flex items-center justify-center shrink-0 transition-colors duration-normal ${tone.primaryText}`}
                >
                  <MaterialIcon name="volume_up" size="lg" />
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={volume}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setVolume?.(val);
                    if (audioRef?.current) audioRef.current.volume = val;
                  }}
                  className="w-full h-1 rounded-full appearance-none accent-onicord-accent cursor-pointer"
                  style={{
                    background: `linear-gradient(to right, rgb(${tone.volumeFillRgb}) ${volume * 100}%, rgb(${tone.volumeTrackRgb}) ${volume * 100}%)`,
                  }}
                />
              </div>
            </div>

            <div className="flex items-center px-1 justify-between">
              <div className="flex items-center gap-4">
                <button
                  onClick={() => handleTabClick("queue", showQueue, setShowQueue)}
                  className={`text-2xs font-bold uppercase tracking-widest transition-colors duration-normal cursor-pointer ${
                    activeTab === "queue" && showQueue ? tone.activeTab : tone.inactiveTab
                  }`}
                >
                  {t("widgets.music.playlist", "Playlist")}{" "}
                  {playlist.length > 0 && `(${playlist.length})`}
                </button>
                <button
                  onClick={() => handleTabClick("history", showQueue, setShowQueue)}
                  className={`text-2xs font-bold uppercase tracking-widest transition-colors duration-normal cursor-pointer ${
                    activeTab === "history" && showQueue ? tone.activeTab : tone.inactiveTab
                  }`}
                >
                  {t("widgets.music.history", "Historial")}{" "}
                  {playHistory.length > 0 && `(${playHistory.length})`}
                </button>
              </div>
              <button
                onClick={toggleRepeat}
                disabled={!canManageMusic}
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs transition-all duration-normal active:scale-95 ${
                  repeatMode !== 0 ? tone.repeatActive : `border ${tone.controlBtn}`
                } ${!canManageMusic ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}
                title={
                  !canManageMusic
                    ? t("music.noPermission", "No tienes permisos para controlar la música")
                    : t("widgets.music.repeatMode")
                }
              >
                {repeatMode === 2 ? (
                  <MaterialIcon name="repeat_one" size="lg" />
                ) : (
                  <MaterialIcon name="repeat" size="lg" />
                )}
              </button>
            </div>

            {showQueue && (
              <div className="space-y-2.5 max-h-40 overflow-y-auto minimal-scrollbar animate-fade-in">
                {activeTab === "queue" && playlist.length === 0 && (
                  <p
                    className={`text-2xs text-center py-2 transition-colors duration-normal ${tone.secondaryText}`}
                  >
                    {t("widgets.music.queueEmpty", "Queue is empty")}
                  </p>
                )}
                {activeTab === "history" && playHistory.length === 0 && (
                  <p
                    className={`text-2xs text-center py-2 transition-colors duration-normal ${tone.secondaryText}`}
                  >
                    {t("widgets.music.noHistory", "No songs listened to yet")}
                  </p>
                )}

                {(activeTab === "queue" ? playlist : playHistory)
                  .filter(Boolean)
                  .map((track, i) => (
                    <div
                      key={`${track.trackId}-${i}`}
                      draggable={activeTab === "queue" && canManageMusic}
                      onDragStart={() => {
                        if (activeTab === "queue" && canManageMusic) setDraggedIdx(i);
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (
                          !canManageMusic ||
                          activeTab !== "queue" ||
                          draggedIdx === null ||
                          draggedIdx === i
                        )
                          return;
                        if (reorderQueue) {
                          reorderQueue(draggedIdx, i);
                        } else {
                          setPlaylist?.((prev) => {
                            const newList = [...prev];
                            const [moved] = newList.splice(draggedIdx, 1);
                            newList.splice(i, 0, moved);
                            return newList;
                          });
                        }
                        setDraggedIdx(null);
                      }}
                      onDragEnd={() => setDraggedIdx(null)}
                      onClick={() => handlePlayTrack(track, i)}
                      className={`flex items-center justify-between group px-1 rounded-lg py-1 transition-colors duration-normal relative cursor-pointer select-none ${tone.rowHover} ${
                        draggedIdx === i ? "opacity-30 border border-dashed border-onicord-accent" : ""
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-8 h-8 rounded-lg overflow-hidden bg-onicord-scrim border border-onicord-border shrink-0 relative">
                          <img
                            src={track.thumbnail}
                            className="w-full h-full object-cover"
                            alt=""
                          />
                          <div className="absolute inset-0 bg-onicord-scrim opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                            <MaterialIcon
                              name="play_arrow"
                              size="sm"
                              className="text-onicord-on-scrim"
                            />
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-xs font-medium truncate transition-colors duration-normal pr-2 ${tone.rowTitle}`}
                          >
                            {track.title}
                          </p>
                          <p
                            className={`text-2xs truncate mt-0.5 transition-colors duration-normal ${tone.secondaryText}`}
                          >
                            {track.author}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center shrink-0 ml-2 min-w-[40px] justify-end relative h-8">
                        <span
                          className={`text-2xs font-mono transition-all duration-normal absolute ${tone.secondaryText} ${
                            activeTab === "queue" || activeTab === "history"
                              ? "group-hover:opacity-0 group-hover:pointer-events-none"
                              : ""
                          }`}
                        >
                          {track.duration}
                        </span>
                        {activeTab === "queue" && canManageMusic && (
                          <button
                            onClick={(e) => handleRemoveTrack(track.trackId, e)}
                            className={`opacity-0 scale-90 pointer-events-none group-hover:opacity-100 group-hover:scale-100 group-hover:pointer-events-auto transition-all duration-normal p-1.5 rounded-md hover:text-onicord-danger hover:bg-onicord-danger/10 border flex items-center justify-center absolute cursor-pointer ${tone.rowActionBtn}`}
                            title={t("widgets.music.removeFromQueue")}
                          >
                            <MaterialIcon name="close" size="base" />
                          </button>
                        )}

                        {activeTab === "history" && (
                          <button
                            onClick={(e) => handleAddToQueue(track, e)}
                            className={`opacity-0 scale-90 pointer-events-none group-hover:opacity-100 group-hover:scale-100 group-hover:pointer-events-auto transition-all duration-normal p-1.5 rounded-md hover:text-onicord-success hover:bg-onicord-success/10 border flex items-center justify-center absolute cursor-pointer ${tone.rowActionBtn}`}
                            title={t("widgets.music.addToQueue")}
                          >
                            <MaterialIcon name="add" size="base" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>

          <div className="border-t border-onicord-border-subtle bg-onicord-mantle"></div>
        </div>
      )}
    </div>
  );
}

import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import MusicProgressBar from "./MusicProgressBar";
import { useMusicPlaybackStore } from "../../stores/useMusicPlaybackStore";

export default function MusicIsland({ musicState }) {
  const { t } = useTranslation();
  const isLoadingTrack = useMusicPlaybackStore((s) => s.isLoadingTrack);
  if (!musicState) return null;

  const {
    currentTrack,
    playlist,
    isPlaying,
    volume,
    setVolume,
    playHistory,
    repeatMode,
    audioRef,
    setPlaylist,
    hasJoinedMusic,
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
  } = musicState;

  const [showQueue, setShowQueue] = useState(false);
  const [activeTab, setActiveTab] = useState("queue");

  const [draggedIdx, setDraggedIdx] = useState(null);

  const handleTabClick = (tabName, showState, setShowState) => {
    if (activeTab === tabName) {
      setShowState(!showState);
    } else {
      setActiveTab(tabName);
      setShowState(true);
    }
  };

  useEffect(() => {
    if (playlist.length === 0 && playHistory.length === 0) setShowQueue(false);
  }, [playlist.length, playHistory.length]);

  const isVisible = Boolean(currentTrack && hasJoinedMusic !== "ignored");
  const [cachedTrack, setCachedTrack] = useState(currentTrack);

  useEffect(() => {
    if (currentTrack) {
      setCachedTrack(currentTrack);
    }
  }, [currentTrack]);

  if (!musicState) return null;

  const displayTrack = currentTrack || cachedTrack;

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

  const handlePlayTrack = (track, index) => {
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

  const handleRemoveTrack = (id, e) => {
    e.stopPropagation();
    if (!canManageMusic) return;
    if (removeFromQueue) {
      removeFromQueue(id);
    } else {
      setPlaylist?.((prev) => prev.filter((t) => t.trackId !== id));
    }
  };

  const handleAddToQueue = (track, e) => {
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
        hasJoinedMusic !== true ? (
        <div className="w-full shrink-0 bg-onicord-surface/30 rounded-onicord-outer-p4 border border-onicord-island flex flex-col overflow-hidden select-none relative backdrop-blur-onicord-popover p-4 gap-3 z-10 text-left">
          <div
            className="absolute inset-0 z-0 pointer-events-none opacity-30 scale-110 blur-2xl transition-all duration-slow"
            style={{
              backgroundImage: `url(${displayTrack?.thumbnail})`,
              backgroundPosition: "center",
              backgroundSize: "cover",
            }}
          />
          <div className="relative z-10 flex flex-col gap-2.5">
            <div className="flex items-center gap-2">
              <h4 className="text-xs font-bold text-onicord-text uppercase tracking-wider">
                {t("music.playingInServer", "Música en la sala")}
              </h4>
            </div>
            <p className="text-xs text-onicord-subtext font-medium leading-relaxed">
              {t(
                "music.joinPromptText",
                "¿Deseas unirte a la reproducción de música en el servidor?",
              )}
            </p>
            <div className="flex items-center gap-2 mt-1">
              <button
                onClick={() => setHasJoinedMusic(true)}
                className="flex-1 py-1.5 rounded-lg bg-onicord-accent text-onicord-on-accent text-xs font-bold hover:brightness-110 transition-all cursor-pointer shadow-sm text-center"
              >
                {t("common.join", "Unirme")}
              </button>
              <button
                onClick={() => {
                  setHasJoinedMusic("ignored");
                }}
                className="px-3 py-1.5 rounded-lg bg-onicord-tint/5 hover:bg-onicord-hover text-onicord-text text-xs font-bold transition-all cursor-pointer shadow-sm text-center"
              >
                {t("common.ignore", "Ignorar")}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="w-full shrink-0 bg-onicord-surface/90 rounded-onicord-outer-p4 border border-onicord-island flex flex-col overflow-hidden select-none relative backdrop-blur-onicord-popover">
          <div
            className="absolute inset-0 z-0 pointer-events-none opacity-70 scale-110 blur-lg transition-all duration-slow"
            style={{
              backgroundImage: `url(${displayTrack?.thumbnail})`,
              backgroundPosition: "center",
              backgroundSize: "cover",
            }}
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
                  <h2 className="text-base font-semibold text-onicord-text tracking-wide truncate">
                    {displayTrack?.title}
                  </h2>
                  <p className="text-xs text-onicord-accent font-medium truncate mt-0.5 opacity-90">
                    {isLoadingTrack ? t("music.loadingTrack", "Cargando pista...") : displayTrack?.author}
                  </p>
                </div>

                <MusicProgressBar
                  durationLabel={displayTrack?.duration || "0:00"}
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
              className={`w-10 h-10 rounded-full bg-onicord-tint/[0.05] hover:bg-onicord-accent text-onicord-text hover:text-onicord-on-accent flex items-center justify-center font-bold transition-all border border-onicord-border text-xs active:scale-95 ${
                !canManageMusic
                  ? "opacity-40 cursor-not-allowed hover:bg-onicord-tint/[0.05] hover:text-onicord-text"
                  : "cursor-pointer"
              }`}
              title={!canManageMusic ? t("music.noPermission", "No tienes permisos para controlar la música") : undefined}
            >
              {isPlaying ? <MaterialIcon name="pause" size="lg" /> : <MaterialIcon name="play_arrow" size="lg" />}
            </button>
            <button
              onClick={handleSkipTrack}
              disabled={!canManageMusic}
              className={`w-8 h-8 rounded-full bg-onicord-tint/[0.05] hover:bg-onicord-overlay text-onicord-text flex items-center justify-center text-xs transition-all border border-onicord-border active:scale-95 ${
                !canManageMusic
                  ? "opacity-40 cursor-not-allowed hover:bg-onicord-tint/[0.05]"
                  : "cursor-pointer"
              }`}
              title={!canManageMusic ? t("music.noPermission", "No tienes permisos para controlar la música") : undefined}
            >
              <MaterialIcon name="skip_next" size="lg" />
            </button>
            <button
              onClick={forceStopMedia}
              disabled={!canManageMusic}
              className={`w-8 h-8 rounded-full bg-onicord-tint/[0.05] hover:bg-onicord-overlay text-onicord-text flex items-center justify-center text-xs transition-all border border-onicord-border active:scale-95 ${
                !canManageMusic
                  ? "opacity-40 cursor-not-allowed hover:bg-onicord-tint/[0.05]"
                  : "cursor-pointer"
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
              className="w-8 h-8 rounded-full bg-onicord-tint/[0.05] hover:bg-onicord-overlay text-onicord-text flex items-center justify-center text-xs transition-all border border-onicord-border active:scale-95"
              title={t("music.leaveListening", "Dejar de escuchar")}
            >
              <MaterialIcon name="music_off" size="base" weight={400} />
            </button>
          </div>

          <div className="flex-1 max-w-[150px] flex rounded-full bg-onicord-tint/[0.05] items-center px-2.5 gap-1.5 min-w-0 h-8 border border-onicord-border transition-all">
            <div className="flex items-center justify-center text-onicord-text shrink-0">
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
                setVolume(val);
                if (audioRef.current) audioRef.current.volume = val;
              }}
              className="w-full h-1 bg-onicord-tint/10 rounded-full appearance-none accent-onicord-accent cursor-pointer"
              style={{
                background: `linear-gradient(to right, rgb(var(--onicord-on-scrim-rgb)) ${volume * 100}%, rgb(var(--onicord-tint-rgb) / 0.1) ${volume * 100}%)`,
              }}
            />
          </div>
        </div>
        <div className="flex items-center px-1 justify-between">
          <div className="flex items-center gap-4">
            <button
              onClick={() => handleTabClick("queue", showQueue, setShowQueue)}
              className={`text-2xs font-bold uppercase tracking-widest transition-colors ${activeTab === "queue" && showQueue ? "text-onicord-accent" : "text-onicord-muted hover:text-onicord-text"}`}
            >
              Playlist {playlist.length > 0 && `(${playlist.length})`}
            </button>
            <button
              onClick={() => handleTabClick("history", showQueue, setShowQueue)}
              className={`text-2xs font-bold uppercase tracking-widest transition-colors ${activeTab === "history" && showQueue ? "text-onicord-accent" : "text-onicord-muted hover:text-onicord-text"}`}
            >
              Historial {playHistory.length > 0 && `(${playHistory.length})`}
            </button>
          </div>
          <button
            onClick={toggleRepeat}
            disabled={!canManageMusic}
            className={`w-8 h-8 rounded-full flex items-center justify-center text-xs transition-all active:scale-95 ${
              repeatMode !== 0
                ? "bg-onicord-accent/20 text-onicord-accent"
                : "bg-onicord-tint/[0.05] text-onicord-text hover:bg-onicord-overlay border-onicord-border"
            } ${
              !canManageMusic
                ? "opacity-40 cursor-not-allowed hover:bg-onicord-tint/[0.05]"
                : "cursor-pointer"
            }`}
            title={!canManageMusic ? t("music.noPermission", "No tienes permisos para controlar la música") : t("widgets.music.repeatMode")}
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
              <p className="text-2xs text-onicord-muted text-center py-2">
                Queue is empty
              </p>
            )}
            {activeTab === "history" && playHistory.length === 0 && (
              <p className="text-2xs text-onicord-muted text-center py-2">
                No songs listened to yet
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
                      setPlaylist((prev) => {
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
                  className={`flex items-center justify-between group px-1 rounded-lg hover:bg-onicord-tint/[0.02] py-1 transition-colors relative cursor-pointer select-none ${draggedIdx === i ? "opacity-30 border border-dashed border-onicord-accent" : ""}`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-lg overflow-hidden bg-onicord-scrim border border-onicord-border shrink-0 relative">
                      <img
                        src={track.thumbnail}
                        className="w-full h-full object-cover"
                        alt=""
                      />
                      {}
                      <div className="absolute inset-0 bg-onicord-scrim opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <MaterialIcon name="play_arrow" size="sm" className="text-onicord-on-scrim" />
                      </div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-onicord-text truncate group-hover:text-onicord-accent transition-colors pr-2">
                        {track.title}
                      </p>
                      <p className="text-2xs text-onicord-muted truncate mt-0.5">
                        {track.author}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center shrink-0 ml-2 min-w-[40px] justify-end relative h-8">
                    <span
                      className={`text-2xs font-mono text-onicord-muted transition-all duration-normal absolute ${activeTab === "queue" || activeTab === "history" ? "group-hover:opacity-0 group-hover:pointer-events-none" : ""}`}
                    >
                      {track.duration}
                    </span>
                    {activeTab === "queue" && canManageMusic && (
                      <button
                        onClick={(e) => handleRemoveTrack(track.trackId, e)}
                        className="opacity-0 scale-90 pointer-events-none group-hover:opacity-100 group-hover:scale-100 group-hover:pointer-events-auto transition-all duration-normal p-1.5 rounded-md text-onicord-muted hover:text-onicord-danger bg-onicord-tint/[0.04] hover:bg-onicord-danger/10 border border-onicord-border flex items-center justify-center absolute"
                        title={t("widgets.music.removeFromQueue")}
                      >
                        <MaterialIcon name="close" size="base" />
                      </button>
                    )}

                    {}
                    {activeTab === "history" && (
                      <button
                        onClick={(e) => handleAddToQueue(track, e)}
                        className="opacity-0 scale-90 pointer-events-none group-hover:opacity-100 group-hover:scale-100 group-hover:pointer-events-auto transition-all duration-normal p-1.5 rounded-md text-onicord-muted hover:text-onicord-success bg-onicord-tint/[0.04] hover:bg-onicord-success/10 border border-onicord-border flex items-center justify-center absolute"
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
    ))}
  </div>
);
}

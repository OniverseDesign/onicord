import React, { useEffect, useRef, useState, useCallback, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import { useWatchParty } from "../../context/WatchPartyContext";
import FloatingMediaBar from "../ui/FloatingMediaBar";

interface YtCaptionTrack {
  languageCode: string;
  displayName?: string;
}

interface YtPlayerLike {
  destroy?: () => void;
  getDuration?: () => number;
  getCurrentTime?: () => number;
  getAvailableQualityLevels?: () => string[];
  getPlaybackQuality?: () => string;
  getPlayerState?: () => number;
  setVolume?: (vol: number) => void;
  seekTo?: (time: number, allowSeekAhead?: boolean) => void;
  playVideo?: () => void;
  pauseVideo?: () => void;
  loadModule?: (mod: string) => void;
  unloadModule?: (mod: string) => void;
  getOption?: (mod: string, opt: string) => unknown;
  setOption?: (mod: string, opt: string, val: unknown) => void;
}

interface YtNamespace {
  Player: new (el: HTMLElement, opts: Record<string, unknown>) => YtPlayerLike;
  PlayerState?: {
    PLAYING?: number;
    PAUSED?: number;
    BUFFERING?: number;
  };
}

const getYt = (): YtNamespace | undefined =>
  (window as unknown as { YT?: YtNamespace }).YT;

const QUALITY_MAP: Record<string, string> = {
  highres: "4K / Original",
  hd2160: "2160p (4K)",
  hd1440: "1440p (2K)",
  hd1080: "1080p (HD)",
  hd720: "720p (HD)",
  large: "480p",
  medium: "360p",
  small: "240p",
  tiny: "144p",
  auto: "Automática",
};

export default function WatchPartyStage() {
  const { t } = useTranslation();
  const {
    session,
    hasJoined,
    isHost,
    isFloating,
    isFullscreen,
    volume,
    isMuted,
    stopWatchParty,
    joinWatchParty,
    shareWatchPartyToChat,
    togglePlayPause,
    sendSeek,
    setIsFloating,
    setIsFullscreen,
    setVolume,
    setIsMuted,
    updateHostPlaybackTime,
  } = useWatchParty();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const pipContainerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerInstance = useRef<YtPlayerLike | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const isFullscreenRef = useRef<boolean>(isFullscreen);
  isFullscreenRef.current = isFullscreen;
  const [playerReady, setPlayerReady] = useState<boolean>(false);
  const [showControls, setShowControls] = useState<boolean>(true);
  const [duckMultiplier, setDuckMultiplier] = useState<number>(1.0);
  const inactivityTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isHandlingRemoteCmdRef = useRef<boolean>(false);
  const isLocalActionRef = useRef<boolean>(false);

  // Playback tracking
  const [currentPlaybackTime, setCurrentPlaybackTime] = useState<number>(0);
  const [videoDuration, setVideoDuration] = useState<number>(0);
  const [isSeeking, setIsSeeking] = useState<boolean>(false);
  const [seekValue, setSeekValue] = useState<number>(0);

  // Quality & Subtitles controls (individual per user)
  const [availableQualities, setAvailableQualities] = useState<string[]>([
    "auto",
    "hd1080",
    "hd720",
    "large",
    "medium",
    "small",
  ]);
  const [currentQuality, setCurrentQuality] = useState<string>("auto");
  const [showQualityMenu, setShowQualityMenu] = useState<boolean>(false);
  const userSelectedQualityRef = useRef<string>("auto");
  const qualitySwitchingUntilRef = useRef<number>(0);
  const savedPlaybackTimeRef = useRef<number>(0);

  const [captionsEnabled, setCaptionsEnabled] = useState<boolean>(false);
  const [availableTracks, setAvailableTracks] = useState<YtCaptionTrack[]>([]);
  const [currentTrack, setCurrentTrack] = useState<string | null>(null);
  const [showCaptionsMenu, setShowCaptionsMenu] = useState<boolean>(false);

  // Position and drag states for PiP
  const [position, setPosition] = useState<{ x: number; y: number }>(() => ({
    x: Math.max(10, (typeof window !== "undefined" ? window.innerWidth : 1280) - 460),
    y: Math.max(10, (typeof window !== "undefined" ? window.innerHeight : 720) - 300),
  }));
  const currentPos = useRef<{ x: number; y: number }>(position);
  const isDragging = useRef<boolean>(false);
  const lastPointerPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // Audio ducking listener
  useEffect(() => {
    const handleDucking = (e: Event) => {
      const detail = (e as CustomEvent<{ duckMultiplier?: number }>).detail;
      const mult = detail?.duckMultiplier ?? 1.0;
      setDuckMultiplier(mult);
    };
    window.addEventListener("voice-ducking-change", handleDucking);
    return () => window.removeEventListener("voice-ducking-change", handleDucking);
  }, []);

  // Clean up OS fullscreen on unmount
  useEffect(() => {
    return () => {
      if (isFullscreenRef.current) {
        window.electronAPI?.setFullscreen?.(false);
      }
    };
  }, []);

  // Escape key exits fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsFullscreen(false);
        window.electronAPI?.setFullscreen?.(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen, setIsFullscreen]);

  // Close menus on outside click
  useEffect(() => {
    if (!showQualityMenu && !showCaptionsMenu) return;
    const handleClickOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".onicord-party-popup") && !target?.closest(".onicord-party-popup-btn")) {
        setShowQualityMenu(false);
        setShowCaptionsMenu(false);
      }
    };
    document.addEventListener("pointerdown", handleClickOutside);
    return () => document.removeEventListener("pointerdown", handleClickOutside);
  }, [showQualityMenu, showCaptionsMenu]);

  // Controls auto-hide (keeps controls visible while interacting with menus)
  const resetInactivityTimer = useCallback(() => {
    setShowControls(true);
    if (inactivityTimeoutRef.current) clearTimeout(inactivityTimeoutRef.current);
    if (showQualityMenu || showCaptionsMenu) return;
    inactivityTimeoutRef.current = setTimeout(() => {
      setShowControls(false);
    }, 3500);
  }, [showQualityMenu, showCaptionsMenu]);

  // Resize clamp for PiP mode
  useEffect(() => {
    if (!isFloating) return;
    const handleResize = () => {
      const maxX = Math.max(10, window.innerWidth - 450);
      const maxY = Math.max(10, window.innerHeight - 280);
      const currentX = Number.isFinite(currentPos.current?.x) ? currentPos.current.x : window.innerWidth - 460;
      const currentY = Number.isFinite(currentPos.current?.y) ? currentPos.current.y : window.innerHeight - 300;
      const nextX = Math.max(10, Math.min(currentX, maxX));
      const nextY = Math.max(10, Math.min(currentY, maxY));
      currentPos.current = { x: nextX, y: nextY };
      if (pipContainerRef.current) {
        pipContainerRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
      }
      setPosition({ x: nextX, y: nextY });
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [isFloating]);

  // Load YouTube IFrame API script
  useEffect(() => {
    if (!session?.videoId || !hasJoined) return;

    if (!getYt()) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      const firstScriptTag = document.getElementsByTagName("script")[0];
      firstScriptTag?.parentNode?.insertBefore(tag, firstScriptTag);
    }
  }, [session?.videoId, hasJoined]);

  // Initialize YouTube Player
  useEffect(() => {
    savedPlaybackTimeRef.current = 0;
    qualitySwitchingUntilRef.current = 0;

    if (!session?.videoId || !hasJoined) {
      if (ytPlayerInstance.current) {
        try {
          ytPlayerInstance.current.destroy?.();
        } catch {}
        ytPlayerInstance.current = null;
      }
      setPlayerReady(false);
      return;
    }

    let intervalId: ReturnType<typeof setInterval> | null = null;

    const initPlayer = () => {
      const YT = getYt();
      if (!YT || !YT.Player || !playerRef.current) return false;

      try {
        if (ytPlayerInstance.current) {
          try {
            ytPlayerInstance.current.destroy?.();
          } catch {}
        }

        ytPlayerInstance.current = new YT.Player(playerRef.current, {
          host: "https://www.youtube-nocookie.com",
          width: "100%",
          height: "100%",
          videoId: session.videoId,
          playerVars: {
            autoplay: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            iv_load_policy: 3,
            modestbranding: 1,
            rel: 0,
            showinfo: 0,
            autohide: 1,
            enablejsapi: 1,
            playsinline: 1,
            origin: window.location.origin,
            widget_referrer: window.location.origin,
          },
          events: {
            onReady: (event: { target: YtPlayerLike }) => {
              setPlayerReady(true);
              try {
                const dur = event.target.getDuration?.() ?? 0;
                if (dur > 0) setVideoDuration(dur);
                const qList = event.target.getAvailableQualityLevels?.() || [];
                if (qList.length > 0) {
                  setAvailableQualities(qList.includes("auto") ? qList : ["auto", ...qList]);
                }
                const curQ = event.target.getPlaybackQuality?.() || "auto";
                setCurrentQuality(curQ);
              } catch {}
              const initialVolume = isMuted ? 0 : Math.round(volume * 100 * duckMultiplier);
              event.target.setVolume?.(initialVolume);
              const curTime = session.currentTime ?? 0;
              if (session.isPlaying) {
                const elapsed = (Date.now() - (session.updatedAt ?? Date.now())) / 1000;
                event.target.seekTo?.(curTime + elapsed, true);
                event.target.playVideo?.();
              } else {
                event.target.seekTo?.(curTime, true);
                event.target.pauseVideo?.();
              }
              try {
                if (typeof event.target.loadModule === "function") {
                  event.target.loadModule("captions");
                }
              } catch {}
              setTimeout(() => {
                refreshCaptions();
                refreshQualities();
              }, 800);
            },
            onApiChange: () => {
              refreshCaptions();
              refreshQualities();
            },
            onPlaybackQualityChange: (event: { data?: string }) => {
              if (event.data && userSelectedQualityRef.current === "auto") {
                setCurrentQuality(event.data);
              }
            },
            onStateChange: (event: { target: YtPlayerLike; data?: number }) => {
              try {
                const dur = event.target.getDuration?.() ?? 0;
                if (dur > 0) setVideoDuration(dur);
              } catch {}
              const states = getYt()?.PlayerState;
              if (event.data === states?.PLAYING) {
                refreshQualities();
              }
              if (isHandlingRemoteCmdRef.current || isLocalActionRef.current) return;
              const isCurrentlyPlaying = sessionRef.current?.isPlaying;
              if (event.data === states?.PAUSED && isCurrentlyPlaying) {
                togglePlayPause();
              } else if (event.data === states?.PLAYING && !isCurrentlyPlaying) {
                togglePlayPause();
              }
            },
          },
        });
        return true;
      } catch (err) {
        console.warn("[WatchParty] Error instantiating YT Player:", err);
        return false;
      }
    };

    if (!initPlayer()) {
      intervalId = setInterval(() => {
        if (initPlayer() && intervalId) {
          clearInterval(intervalId);
        }
      }, 300);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
      if (ytPlayerInstance.current) {
        try {
          ytPlayerInstance.current.destroy?.();
        } catch {}
        ytPlayerInstance.current = null;
      }
      setPlayerReady(false);
    };
  }, [session?.videoId, hasJoined]);

  // Host processes incoming commands (PLAY, PAUSE, SEEK) triggered by collaborative channel peers
  useEffect(() => {
    if (!isHost) return;
    const handleHostCommand = (e: Event) => {
      const cmd = (e as CustomEvent<{ type?: string; time?: number }>).detail;
      const player = ytPlayerInstance.current;
      if (!cmd || !player || !playerReady) return;

      isHandlingRemoteCmdRef.current = true;
      setTimeout(() => {
        isHandlingRemoteCmdRef.current = false;
      }, 700);

      if (cmd.type === "PLAY") {
        try {
          if (typeof cmd.time === "number" && cmd.time >= 0) {
            player.seekTo?.(cmd.time, true);
            setCurrentPlaybackTime(cmd.time);
          }
          player.playVideo?.();
        } catch (_) {}
      } else if (cmd.type === "PAUSE") {
        try {
          if (typeof cmd.time === "number" && cmd.time >= 0) {
            player.seekTo?.(cmd.time, true);
            setCurrentPlaybackTime(cmd.time);
          }
          player.pauseVideo?.();
        } catch (_) {}
      } else if (cmd.type === "SEEK" && typeof cmd.time === "number") {
        try {
          player.seekTo?.(cmd.time, true);
          setCurrentPlaybackTime(cmd.time);
        } catch (_) {}
      }
    };

    window.addEventListener("onicord:watch-party-host-command", handleHostCommand);
    return () => window.removeEventListener("onicord:watch-party-host-command", handleHostCommand);
  }, [isHost, playerReady]);

  // Volume & Auto-Ducking updates
  useEffect(() => {
    if (!ytPlayerInstance.current || !playerReady) return;
    try {
      const effectiveVol = isMuted ? 0 : Math.round(volume * 100 * duckMultiplier);
      ytPlayerInstance.current.setVolume?.(effectiveVol);
    } catch {}
  }, [volume, isMuted, duckMultiplier, playerReady]);

  // Periodic polling for playback time and duration
  useEffect(() => {
    if (!ytPlayerInstance.current || !playerReady) return;
    const interval = setInterval(() => {
      try {
        const player = ytPlayerInstance.current;
        if (player && typeof player.getCurrentTime === "function") {
          const t = player.getCurrentTime() || 0;
          const d = player.getDuration?.() || 0;

          // Guard against transient 0 timestamp while YouTube swaps quality stream buffer
          const isQualitySwitching = Date.now() < qualitySwitchingUntilRef.current;
          if (isQualitySwitching && t < 1 && savedPlaybackTimeRef.current > 2) {
            return;
          }

          if (t > 0) {
            savedPlaybackTimeRef.current = t;
          }

          if (isHost && updateHostPlaybackTime) {
            updateHostPlaybackTime(t);
          }
          if (!isSeeking) {
            setCurrentPlaybackTime((prev) => {
              if (Math.abs(prev - t) >= 0.5) return t;
              return prev;
            });
          }
          if (d > 0 && Math.abs(d - videoDuration) > 0.5) {
            setVideoDuration(d);
          }
        }
      } catch {}
    }, 250);
    return () => clearInterval(interval);
  }, [playerReady, isSeeking, videoDuration, isHost, updateHostPlaybackTime]);

  // Sync loop: drift compensation & playback state alignment
  useEffect(() => {
    if (!ytPlayerInstance.current || !playerReady || !session || isHost) return;

    const checkSync = () => {
      try {
        if (Date.now() < qualitySwitchingUntilRef.current) return;
        const player = ytPlayerInstance.current;
        if (!player || typeof player.getCurrentTime !== "function") return;

        const states = getYt()?.PlayerState;
        const playerState = typeof player.getPlayerState === "function" ? player.getPlayerState() : -1;
        // Do not interrupt while buffering, unstarted, or seeking
        if (playerState === states?.BUFFERING || playerState === -1 || isSeeking) return;

        const currentLocal = player.getCurrentTime?.() || 0;
        const expected =
          (session.currentTime ?? 0) +
          (session.isPlaying ? (Date.now() - (session.updatedAt ?? Date.now())) / 1000 : 0);
        const drift = Math.abs(currentLocal - expected);

        // While playing: 2.5s tolerance to prevent micro-stutters. While paused: 0.6s tolerance for tight alignment
        const driftTolerance = session.isPlaying ? 2.5 : 0.6;
        if (drift > driftTolerance) {
          player.seekTo?.(expected, true);
        }

        if (session.isPlaying && playerState === states?.PAUSED) {
          player.playVideo?.();
        } else if (!session.isPlaying && playerState === states?.PLAYING) {
          player.pauseVideo?.();
        }
      } catch {}
    };

    const interval = setInterval(checkSync, 1000);
    return () => clearInterval(interval);
  }, [session, playerReady, isHost, isSeeking]);

  const refreshCaptions = useCallback(() => {
    const player = ytPlayerInstance.current;
    if (!player) return;
    try {
      if (typeof player.loadModule === "function") {
        player.loadModule("captions");
      }
      if (typeof player.getOption === "function") {
        const tracks = player.getOption("captions", "tracklist") || [];
        if (Array.isArray(tracks) && tracks.length > 0) {
          setAvailableTracks(tracks as YtCaptionTrack[]);
        }
        const cur = player.getOption("captions", "track") as YtCaptionTrack | null | undefined;
        if (cur && cur.languageCode) {
          setCaptionsEnabled(true);
          setCurrentTrack(cur.languageCode);
        } else {
          setCaptionsEnabled(false);
          setCurrentTrack(null);
        }
      }
    } catch {}
  }, []);

  const syncYoutubeSubframeQuality = useCallback((targetQuality: string | null = null, targetTime: number | null = null) => {
    try {
      const targetJson = JSON.stringify(targetQuality);
      const timeVal = typeof targetTime === "number" && targetTime > 0 ? targetTime : null;
      const script = `
        (function() {
          try {
            var mp = document.getElementById("movie_player") || document.querySelector(".html5-video-player");
            if (!mp) return;
            var target = ${targetJson};
            var savedTime = ${timeVal};
            if (target) {
              var curTime = savedTime || 0;
              if (!curTime || curTime <= 0) {
                try {
                  curTime = typeof mp.getCurrentTime === "function" ? (mp.getCurrentTime() || 0) : 0;
                } catch (_) {}
              }

              // Clear existing debounce timer to avoid conflicting seeks
              if (window._onicordQualityTimer) {
                clearTimeout(window._onicordQualityTimer);
                window._onicordQualityTimer = null;
              }

              if (target === "auto") {
                if (typeof mp.setPlaybackQualityRange === "function") {
                  try { mp.setPlaybackQualityRange("default", "default"); } catch (_) {}
                }
              } else {
                if (typeof mp.setPlaybackQualityRange === "function") {
                  try { mp.setPlaybackQualityRange(target, target); } catch (_) {}
                }
              }

              // Restore position gently only if YouTube reset the stream buffer to 0
              if (curTime > 1.5) {
                window._onicordQualityTimer = setTimeout(function() {
                  try {
                    var nowT = typeof mp.getCurrentTime === "function" ? mp.getCurrentTime() : 0;
                    if (nowT < 1 || Math.abs(nowT - curTime) > 3) {
                      if (typeof mp.seekTo === "function") {
                        mp.seekTo(curTime, true);
                      }
                    }
                  } catch (_) {}
                }, 140);
              }
            }
            var levels = typeof mp.getAvailableQualityLevels === "function" ? (mp.getAvailableQualityLevels() || []) : [];
            var current = typeof mp.getPlaybackQuality === "function" ? (mp.getPlaybackQuality() || "auto") : "auto";
            window.parent.postMessage({
              type: "ONICORD_YT_QUALITIES_SYNC",
              qualities: levels,
              current: target || current
            }, "*");
          } catch (_) {}
        })();
      `;
      window.electronAPI?.openStageView?.({
        subframeEvalOnly: true,
        url: "https://www.youtube-nocookie.com",
        frameScripts: [script],
      });
    } catch {}
  }, []);

  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      if (e.data && e.data.type === "ONICORD_YT_QUALITIES_SYNC") {
        if (Array.isArray(e.data.qualities) && e.data.qualities.length > 0) {
          const list = e.data.qualities;
          setAvailableQualities(list.includes("auto") ? list : ["auto", ...list]);
        }
        if (userSelectedQualityRef.current !== "auto") {
          setCurrentQuality(userSelectedQualityRef.current);
        } else if (e.data.current) {
          setCurrentQuality(e.data.current);
        }
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  const refreshQualities = useCallback(() => {
    const player = ytPlayerInstance.current;
    if (player) {
      try {
        if (typeof player.getAvailableQualityLevels === "function") {
          const qList = player.getAvailableQualityLevels() || [];
          if (qList.length > 0) {
            setAvailableQualities(qList.includes("auto") ? qList : ["auto", ...qList]);
          }
        }
        if (userSelectedQualityRef.current === "auto" && typeof player.getPlaybackQuality === "function") {
          const curQ = player.getPlaybackQuality() || "auto";
          setCurrentQuality(curQ);
        }
      } catch {}
    }
    // Only query available levels and active quality without forcing a re-set
    syncYoutubeSubframeQuality(null);
  }, [syncYoutubeSubframeQuality]);

  const handleSelectCaptionTrack = (trackLang: string) => {
    const player = ytPlayerInstance.current;
    if (!player) return;
    try {
      if (typeof player.loadModule === "function") {
        player.loadModule("captions");
      }
      if (!trackLang || trackLang === "off") {
        if (typeof player.setOption === "function") {
          player.setOption("captions", "track", {});
        }
        if (typeof player.unloadModule === "function") {
          player.unloadModule("captions");
        }
        setCaptionsEnabled(false);
        setCurrentTrack(null);
      } else {
        if (typeof player.setOption === "function") {
          player.setOption("captions", "track", { languageCode: trackLang });
          player.setOption("captions", "reload", true);
        }
        setCaptionsEnabled(true);
        setCurrentTrack(trackLang);
      }
    } catch {}
    setShowCaptionsMenu(false);
  };

  const handleSetQuality = (q: string) => {
    if (q === currentQuality && userSelectedQualityRef.current === q) {
      setShowQualityMenu(false);
      return;
    }

    userSelectedQualityRef.current = q;
    setCurrentQuality(q);

    // Capture playback position before changing quality
    const player = ytPlayerInstance.current;
    let savedTime = currentPlaybackTime || 0;
    try {
      const curT = player?.getCurrentTime?.();
      if (typeof curT === "number" && curT > 0) {
        savedTime = curT;
      }
    } catch (_) {}
    if (savedTime <= 0 && savedPlaybackTimeRef.current > 0) {
      savedTime = savedPlaybackTimeRef.current;
    }

    // Lock position updates for 2s to prevent broadcasting transient 0
    qualitySwitchingUntilRef.current = Date.now() + 2000;
    if (savedTime > 0) {
      savedPlaybackTimeRef.current = savedTime;
    }

    // Apply cleanly via internal player in the subframe without conflicting postMessage commands
    syncYoutubeSubframeQuality(q, savedTime);
    setShowQualityMenu(false);
  };

  const handleTogglePlayPause = () => {
    if (!ytPlayerInstance.current || !playerReady) return;
    isLocalActionRef.current = true;
    setTimeout(() => {
      isLocalActionRef.current = false;
    }, 1200);
    const curTime = ytPlayerInstance.current.getCurrentTime?.() ?? currentPlaybackTime;
    const isCurrentlyPlaying = sessionRef.current?.isPlaying ?? session?.isPlaying;
    try {
      if (isCurrentlyPlaying) {
        ytPlayerInstance.current.pauseVideo?.();
      } else {
        ytPlayerInstance.current.playVideo?.();
      }
    } catch {}
    togglePlayPause(curTime);
  };

  const handleSeek = (newTime: number) => {
    if (!ytPlayerInstance.current || !playerReady) return;
    try {
      ytPlayerInstance.current.seekTo?.(newTime, true);
      setCurrentPlaybackTime(newTime);
    } catch {}
    sendSeek(newTime);
  };

  const formatTime = (secs: number) => {
    if (!secs || isNaN(secs) || secs < 0) return "0:00";
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  };

  // Drag handlers for PiP mode
  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button") || (e.target as HTMLElement).closest("input")) return;
    isDragging.current = true;
    lastPointerPos.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDragging.current) return;
    const dx = e.clientX - lastPointerPos.current.x;
    const dy = e.clientY - lastPointerPos.current.y;
    lastPointerPos.current = { x: e.clientX, y: e.clientY };

    const maxX = Math.max(10, window.innerWidth - 450);
    const maxY = Math.max(10, window.innerHeight - 280);
    const nextX = Math.max(10, Math.min(currentPos.current.x + dx, maxX));
    const nextY = Math.max(10, Math.min(currentPos.current.y + dy, maxY));

    currentPos.current = { x: nextX, y: nextY };
    if (pipContainerRef.current) {
      pipContainerRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDragging.current) return;
    isDragging.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    setPosition({ ...currentPos.current });
  };

  // Cinema watch party is handled by AddonStageDisplay
  if (session?.type === "cinema") {
    return null;
  }

  // If no active session or not joined, do not render stage
  if (!session?.videoId || !hasJoined) {
    return null;
  }

  // Top-left overlay badge (matching StreamDisplay & AddonStageDisplay)
  const renderTopBadge = () => (
    <div
      style={{ zIndex: 45, transform: "translate3d(0, 0, 50px)" }}
      className={`absolute top-4 left-4 z-30 flex items-center gap-2 bg-onicord-scrim-heavy border border-onicord-on-scrim/10 px-3.5 py-1.5 rounded-full text-xs shadow-2xl backdrop-blur-onicord-popover select-none transition-all duration-relaxed pointer-events-auto ${
        !showControls
          ? "opacity-0 -translate-y-4 pointer-events-none"
          : "opacity-100 translate-y-0 pointer-events-auto"
      }`}
    >
      <span className="flex items-center justify-center w-5 h-5 rounded-md bg-onicord-danger text-onicord-on-scrim shrink-0">
        <MaterialIcon name="smart_display" size={14} />
      </span>
      <span className="font-semibold text-onicord-on-scrim truncate max-w-[260px]">
        {session.title || t("watchParty.title", "Watch Party")}
      </span>
      <span className="onicord-live-badge text-2xs">
        {isHost ? t("watchParty.host", "Anfitrión") : session.hostNickname}
      </span>
    </div>
  );

  // Standardized Floating Media Control Bar
  const renderMediaControlBar = () => {
    const displayQualities =
      availableQualities.length > 1
        ? availableQualities
        : ["auto", "hd1080", "hd720", "large", "medium", "small"];

    const captionItems = [
      {
        id: "off",
        label: t("watchParty.captionsOff", "Desactivados"),
        isSelected: !captionsEnabled,
        onClick: () => handleSelectCaptionTrack("off"),
      },
      ...(availableTracks.length > 0
        ? availableTracks.map((track) => ({
            id: track.languageCode,
            label: track.displayName || track.languageCode,
            isSelected: captionsEnabled && currentTrack === track.languageCode,
            onClick: () => handleSelectCaptionTrack(track.languageCode),
          }))
        : [
            {
              id: "es",
              label: t("watchParty.autoSpanish", "Español (Auto)"),
              isSelected: captionsEnabled && currentTrack === "es",
              onClick: () => handleSelectCaptionTrack("es"),
            },
            {
              id: "en",
              label: t("watchParty.autoEnglish", "Inglés (Auto)"),
              isSelected: captionsEnabled && currentTrack === "en",
              onClick: () => handleSelectCaptionTrack("en"),
            },
          ]),
    ];

    const qualityItems = displayQualities.map((q) => ({
      id: q,
      label: QUALITY_MAP[q] || (q === "auto" ? t("watchParty.autoQuality", "Automática") : q),
      isSelected: currentQuality === q,
      onClick: () => handleSetQuality(q),
    }));

    return (
      <FloatingMediaBar visible={showControls}>
        {/* 1. Play / Pause */}
        <FloatingMediaBar.IconButton
          icon={session?.isPlaying ? "pause" : "play_arrow"}
          title={session?.isPlaying ? t("watchParty.pause", "Pausar") : t("watchParty.play", "Reproducir")}
          primary={!session?.isPlaying}
          onClick={handleTogglePlayPause}
        />

        {/* 2. Timeline scrubber & duration */}
        <FloatingMediaBar.Timeline
          currentTime={isSeeking ? seekValue : currentPlaybackTime}
          duration={videoDuration}
          isSeeking={isSeeking}
          onSeekStart={() => setIsSeeking(true)}
          onSeekChange={(v) => setSeekValue(v)}
          onSeekEnd={(v) => {
            setIsSeeking(false);
            handleSeek(v);
          }}
          format={formatTime}
        />

        {/* 3. Audio Volume */}
        <FloatingMediaBar.Volume
          volume={volume}
          max={1}
          step={0.01}
          isMuted={isMuted}
          titleMute={t("watchParty.mute", "Silenciar")}
          titleUnmute={t("watchParty.unmute", "Activar sonido")}
          onToggleMute={() => setIsMuted(!isMuted)}
          onVolumeChange={(val) => {
            setVolume(val);
            if (isMuted && val > 0) setIsMuted(false);
          }}
          showDividers={true}
        />

        {/* 4. Subtitles (CC) Button & Menu */}
        <FloatingMediaBar.Menu
          icon="subtitles"
          title={captionsEnabled ? t("watchParty.captionsActive", "Subtítulos activados") : t("watchParty.captions", "Subtítulos")}
          menuTitle={t("watchParty.captions", "Subtítulos")}
          active={captionsEnabled}
          isOpen={showCaptionsMenu}
          onToggle={(e?: ReactMouseEvent) => {
            e?.stopPropagation();
            refreshCaptions();
            setShowCaptionsMenu((prev) => !prev);
            setShowQualityMenu(false);
          }}
          onClose={() => setShowCaptionsMenu(false)}
          items={captionItems}
        />

        {/* 5. Quality Settings Button & Menu */}
        <FloatingMediaBar.Menu
          icon="tune"
          title={t("watchParty.quality", {
            quality: QUALITY_MAP[currentQuality] || (currentQuality === "auto" ? t("watchParty.autoQuality", "Automática") : currentQuality),
            defaultValue: "Calidad ({{quality}})",
          })}
          menuTitle={t("watchParty.videoQuality", "Calidad de video")}
          active={currentQuality !== "auto"}
          isOpen={showQualityMenu}
          widthClass="w-44"
          onToggle={(e?: ReactMouseEvent) => {
            e?.stopPropagation();
            refreshQualities();
            setShowQualityMenu((prev) => !prev);
            setShowCaptionsMenu(false);
          }}
          onClose={() => setShowQualityMenu(false)}
          items={qualityItems}
        />

        {/* 6. Share / Invite to Chat button */}
        {shareWatchPartyToChat && isHost && (
          <FloatingMediaBar.PillButton
            icon="share"
            label={t("stage.inviteToChat", "Invitar al chat")}
            title={t("stage.inviteToChatTitle", "Compartir invitación en el chat")}
            responsiveText
            onClick={() => shareWatchPartyToChat()}
          />
        )}

        {/* 7. Switch to Floating PiP view button */}
        <FloatingMediaBar.PillButton
          icon="picture_in_picture_alt"
          label={t("watchParty.viewChat", "Ver chat")}
          title={t("watchParty.viewChatPip", "Ver chat (PiP)")}
          responsiveText
          onClick={() => {
            if (isFullscreen) {
              setIsFullscreen(false);
              window.electronAPI?.setFullscreen?.(false);
            }
            setIsFloating(true);
          }}
        />

        {/* 8. Fullscreen toggle button */}
        <FloatingMediaBar.IconButton
          icon={isFullscreen ? "fullscreen_exit" : "fullscreen"}
          title={isFullscreen ? t("watchParty.exitFullScreen", "Salir de pantalla completa") : t("watchParty.fullScreen", "Pantalla completa")}
          active={isFullscreen}
          onClick={() => {
            const next = !isFullscreen;
            setIsFullscreen(next);
            if (next) setIsFloating(false);
            window.electronAPI?.setFullscreen?.(next);
          }}
        />

        {/* 9. Stop / Close button */}
        <FloatingMediaBar.StopButton
          title={t("watchParty.closeWatchParty", "Cerrar Watch Party")}
          onClick={stopWatchParty}
        />
      </FloatingMediaBar>
    );
  };

  // Integrated PiP overlay (when in floating mini mode)
  const renderPipOverlay = () => (
    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/70 flex flex-col justify-between p-2 pointer-events-none z-20 select-none">
      {/* Top row in PiP */}
      <div className="flex items-center justify-between w-full">
        <span className="bg-onicord-scrim-heavy px-2 py-0.5 rounded text-2xs text-onicord-on-scrim font-semibold select-none pointer-events-none truncate max-w-[220px]">
          {session.title || t("watchParty.title", "Watch Party")}
        </span>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsFloating(false);
            }}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-onicord-surface border border-onicord-border text-onicord-text hover:bg-onicord-overlay hover:text-onicord-text transition duration-fast cursor-pointer"
            title={t("watchParty.expandToStage", "Expandir a escenario")}
          >
            <MaterialIcon name="fullscreen" size={16} />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              stopWatchParty();
            }}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-onicord-surface border border-onicord-danger/30 text-onicord-danger hover:bg-onicord-danger hover:text-onicord-on-danger transition duration-fast cursor-pointer"
            title={t("watchParty.closeWatchParty", "Cerrar Watch Party")}
          >
            <MaterialIcon name="close" size={14} />
          </button>
        </div>
      </div>

      {/* Bottom row in PiP */}
      <div className="flex items-center justify-between w-full pointer-events-auto">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleTogglePlayPause();
            }}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-onicord-scrim-heavy hover:bg-black text-onicord-on-scrim transition cursor-pointer"
            title={session?.isPlaying ? t("watchParty.pause", "Pausar") : t("watchParty.play", "Reproducir")}
          >
            <MaterialIcon
              name={session?.isPlaying ? "pause" : "play_arrow"}
              size={14}
            />
          </button>
          <span className="text-2xs font-mono text-onicord-on-scrim/90 tabular-nums">
            {formatTime(currentPlaybackTime)} / {formatTime(videoDuration)}
          </span>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsMuted(!isMuted);
          }}
          className="flex h-6 w-6 items-center justify-center rounded-full bg-onicord-scrim-heavy hover:bg-black text-onicord-on-scrim transition cursor-pointer"
          title={isMuted || volume === 0 ? t("watchParty.unmute", "Activar sonido") : t("watchParty.mute", "Silenciar")}
        >
          <MaterialIcon
            name={isMuted || volume === 0 ? "volume_off" : "volume_up"}
            size={14}
          />
        </button>
      </div>
    </div>
  );

  const isMini = isFloating && !isFullscreen;

  // Single persistent DOM render: YouTube iframe is NEVER destroyed across normal, fullscreen, and PiP modes!
  return (
    <>
      <div
        ref={isMini ? pipContainerRef : containerRef}
        style={
          isMini
            ? {
                transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
                width: "360px",
                height: "205px",
              }
            : undefined
        }
        onPointerDown={isMini ? handlePointerDown : undefined}
        onPointerMove={isMini ? handlePointerMove : undefined}
        onPointerUp={isMini ? handlePointerUp : undefined}
        onDoubleClick={isMini ? () => setIsFloating(false) : undefined}
        onMouseMove={resetInactivityTimer}
        className={
          isFullscreen
            ? `fixed inset-0 z-50 w-screen h-screen bg-black flex flex-col justify-center items-center overflow-hidden select-none rounded-none border-none ${
                !showControls ? "cursor-none" : "cursor-default"
              }`
            : isMini
            ? "fixed top-0 left-0 bg-onicord-surface rounded-onicord-inner overflow-hidden border-2 border-onicord-accent shadow-2xl z-50 cursor-move group hover:scale-[1.01] transition-transform duration-fast touch-none select-none flex flex-col"
            : "relative flex-1 w-full h-full min-h-0 min-w-0 flex flex-col bg-black select-none overflow-hidden rounded-onicord-inner border border-onicord-island group/stage"
        }
      >
        {/* Top-left overlay badge (in Fullscreen & Inline modes) */}
        {!isMini && renderTopBadge()}

        {/* Video Area containing the persistent iframe */}
        <div
          onClick={(e) => {
            const target = e.target as HTMLElement;
            if (
              target.closest("button") ||
              target.closest("input") ||
              target.closest(".onicord-media-control-bar-wrapper") ||
              target.closest(".onicord-party-popup")
            )
              return;
            handleTogglePlayPause();
          }}
          className={`relative flex items-center justify-center bg-black overflow-hidden select-none cursor-pointer ${
            isMini
              ? "w-full h-full [&>iframe]:absolute [&>iframe]:inset-x-0 [&>iframe]:-top-[32px] [&>iframe]:h-[calc(100%+64px)] [&>iframe]:w-full [&>iframe]:border-0 [&>iframe]:pointer-events-none [&>iframe]:scale-[1.06]"
              : isFullscreen
              ? "w-full h-full [&>iframe]:absolute [&>iframe]:inset-x-0 [&>iframe]:-top-[52px] [&>iframe]:h-[calc(100%+104px)] [&>iframe]:w-full [&>iframe]:border-0 [&>iframe]:pointer-events-none [&>iframe]:scale-[1.06]"
              : "flex-1 w-full h-full min-h-0 [&>iframe]:absolute [&>iframe]:inset-x-0 [&>iframe]:-top-[52px] [&>iframe]:h-[calc(100%+104px)] [&>iframe]:w-full [&>iframe]:border-0 [&>iframe]:pointer-events-none [&>iframe]:scale-[1.06]"
          }`}
        >
          <div ref={playerRef} className="w-full h-full" />
        </div>

        {/* Floating PiP Controls Overlay */}
        {isMini && renderPipOverlay()}

        {/* Main Floating Media Bar (in Fullscreen & Inline modes) */}
        {!isMini && renderMediaControlBar()}
      </div>
    </>
  );
}

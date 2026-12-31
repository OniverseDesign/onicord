import React, {
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import { useVoiceChannelInfo } from "./VoiceContext";
import { checkPermission } from "../lib/permissionsHelper";
import { triggerServerFlameInteraction } from "../lib/flameService";
import { notificationManager } from "../lib/notificationManager";
import { soundEngine } from "../lib/soundEngine";
import { useMusicPlaybackStore } from "../stores/useMusicPlaybackStore";

export interface MusicTrack {
  id?: string;
  trackId?: string;
  title?: string;
  author?: string;
  duration?: string;
  durationSeconds?: number;
  thumbnail?: string;
  source?: string;
  originalUrl?: string;
  audioUrl?: string;
  playedAt?: number;
  playedBy?: {
    id?: string;
    nickname?: string;
    avatar?: string | null;
  } | null;
  [key: string]: unknown;
}

export interface MusicChannelState {
  channelId?: string;
  djUserId?: string | null;
  djPeerId?: string | null;
  currentTrack: MusicTrack | null;
  playlist: MusicTrack[];
  isPlaying: boolean;
  repeatMode: number;
  currentTime: number;
  updatedAt: number;
  [key: string]: unknown;
}

export interface ActiveMusicSessionEntry {
  currentTrack: MusicTrack;
  isPlaying: boolean;
  djUserId: string | null;
  updatedAt: number;
  rawState: MusicChannelState;
}

export type HasJoinedMusicState = boolean | "ignored";

interface ProfileLike {
  id?: string;
  nickname?: string;
  avatar?: string | null;
  audio?: { outputDeviceId?: string; [key: string]: unknown };
  [key: string]: unknown;
}

interface ServerLike {
  id?: string;
  roomCode?: string;
  [key: string]: unknown;
}

interface MusicSessionSnapshot {
  inVoice?: boolean;
  currentVoiceChannelId?: string | null;
  currentVoiceRoomCode?: string | null;
  isDJ?: boolean;
  djUserId?: string | null;
  profileId?: string | null;
  currentTrack?: MusicTrack | null;
  canManageMusic?: boolean;
}

interface MusicErrorPayload {
  error?: string;
  errorCode?: string;
}

interface MusicContextValue {
  currentTrack: MusicTrack | null;
  setCurrentTrack: Dispatch<SetStateAction<MusicTrack | null>>;
  playlist: MusicTrack[];
  setPlaylist: Dispatch<SetStateAction<MusicTrack[]>>;
  isPlaying: boolean;
  setIsPlaying: Dispatch<SetStateAction<boolean>>;
  volume: number;
  setVolume: (val: number | string) => void;
  playHistory: MusicTrack[];
  setPlayHistory: Dispatch<SetStateAction<MusicTrack[]>>;
  repeatMode: number;
  setRepeatMode: Dispatch<SetStateAction<number>>;
  hasJoinedMusic: HasJoinedMusicState;
  setHasJoinedMusic: Dispatch<SetStateAction<HasJoinedMusicState>>;
  joinMusic: () => void;
  requestAutoJoinChannel: (channelId: string | null | undefined) => void;
  activeMusicByChannel: Record<string, ActiveMusicSessionEntry>;
  ignoreMusic: () => void;
  audioRef: RefObject<HTMLAudioElement | null>;
  canManageMusic: boolean;
  isDJ: boolean;
  playTrackNow: (trackOrUrl: MusicTrack | string) => Promise<void>;
  enqueueTrack: (trackOrUrl: MusicTrack | string) => Promise<void>;
  playFromQueue: (index: number, trackOverride?: MusicTrack | null) => void;
  seekTo: (targetSeconds: number | string) => void;
  pauseTrack: () => void;
  resumeTrack: () => void;
  skipTrack: () => void;
  stopTrack: () => void;
  toggleRepeat: () => void;
  removeFromQueue: (trackId: string) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
}

interface MusicProviderProps {
  profile?: ProfileLike | null;
  activeServer?: ServerLike | null;
  children: ReactNode;
}

const MusicContext = createContext<MusicContextValue | null>(null);

export function MusicProvider({ profile, activeServer, children }: MusicProviderProps) {
  const { t } = useTranslation();
  const globalVoice = useVoiceChannelInfo();
  const {
    currentVoiceServer,
    currentVoiceChannelId,
    currentVoiceRoomCode,
    inVoice,
    deafened = false,
    members: voiceMembers = [],
  } = globalVoice || {};

  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Playback state for active voice channel
  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
  const [playlist, setPlaylist] = useState<MusicTrack[]>([]);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [repeatMode, setRepeatMode] = useState<number>(0); // 0 = off, 1 = repeat queue, 2 = repeat one
  const [djUserId, setDjUserId] = useState<string | null>(null);
  const [djPeerId, setDjPeerId] = useState<string | null>(null);

  // Opt-in gate: user must accept before audio plays in their local client
  const [hasJoinedMusic, setHasJoinedMusic] = useState<HasJoinedMusicState>(false);

  // Server-wide active music sessions per voice channel (visible even before joining voice)
  const [activeMusicByChannel, setActiveMusicByChannel] = useState<Record<string, ActiveMusicSessionEntry>>({});
  const pendingAutoJoinChannelRef = useRef<string | null>(null);
  const lastPromptedChannelRef = useRef<string | null>(null);
  const activeJoinToastIdRef = useRef<string | null>(null);

  const dismissJoinToast = useCallback(() => {
    if (activeJoinToastIdRef.current) {
      notificationManager.dismissToast(activeJoinToastIdRef.current);
      activeJoinToastIdRef.current = null;
    }
  }, []);

  // Volume: persisted locally per user
  const [volume, setVolumeState] = useState(() => {
    try {
      const saved = localStorage.getItem("onicord_music_volume");
      return saved !== null ? parseFloat(saved) : 0.5;
    } catch {
      return 0.5;
    }
  });

  const setVolume = useCallback((val: number | string) => {
    const num = Math.max(0, Math.min(1, Number(val)));
    setVolumeState(num);
    try {
      localStorage.setItem("onicord_music_volume", String(num));
    } catch {}
    if (audioRef.current) {
      audioRef.current.volume = num;
    }
  }, []);

  // History (persisted on disk per server, max 100 songs)
  const [playHistory, setPlayHistory] = useState<MusicTrack[]>([]);
  const activeServerId = currentVoiceServer?.id || activeServer?.id || null;

  // Track local audio stream source
  const [localAudioUrl, setLocalAudioUrl] = useState<string | null>(null);
  const localAudioUrlRef = useRef<string | null>(null);
  const lastResolvedListenerTrackRef = useRef<string | null>(null);

  // Synchronization refs
  const channelStateRef = useRef<MusicChannelState>({
    currentTrack: null,
    playlist: [],
    isPlaying: false,
    repeatMode: 0,
    currentTime: 0,
    updatedAt: 0,
    djUserId: null,
    djPeerId: null,
  });

  const isDJ = Boolean(
    djUserId && profile?.id && djUserId === profile.id
  );

  const canManageMusic = Boolean(
    isDJ ||
    checkPermission((currentVoiceServer || activeServer) as never, profile?.id ?? "", "manage_music")
  );

  const showMusicErrorToast = useCallback((res: MusicErrorPayload | null | undefined) => {
    const code = res?.errorCode;
    let msg = res?.error || t("music.errors.generic", "Could not load this track.");
    if (code === "DRM_PROTECTED") {
      msg = t("music.errors.drmProtected", "This track is DRM-protected (e.g., SoundCloud Go+) and cannot be played.");
    } else if (code === "UNAVAILABLE") {
      msg = t("music.errors.unavailable", "This track is private, removed, or unavailable.");
    } else if (code === "GEO_BLOCKED") {
      msg = t("music.errors.geoBlocked", "This track is blocked in your region.");
    } else if (code === "YOUTUBE_BOT_BLOCKED") {
      msg = t("music.errors.youtubeBlocked", "YouTube requested verification and blocked playback.");
    } else if (code === "TIMEOUT") {
      msg = t("music.errors.timeout", "Track extraction timed out. Please try again.");
    }

    notificationManager.showToast(
      t("music.errors.title", "Music Player"),
      msg,
      "error",
      6000,
      null,
      null,
      null,
      { icon: "music_off" }
    );
  }, [t]);

  const musicSessionRef = useRef<MusicSessionSnapshot>({});
  musicSessionRef.current = {
    inVoice,
    currentVoiceChannelId,
    currentVoiceRoomCode,
    isDJ,
    djUserId,
    profileId: profile?.id || null,
    currentTrack,
    canManageMusic,
  };

  const handleTrackEndedRef = useRef<(() => void) | null>(null);
  const loadingCountRef = useRef<number>(0);
  const prefetchedTrackIdRef = useRef<string | null>(null);

  const beginLoading = useCallback(() => {
    loadingCountRef.current += 1;
    useMusicPlaybackStore.getState().setLoadingTrack(true);
  }, []);

  const endLoading = useCallback(() => {
    loadingCountRef.current = Math.max(0, loadingCountRef.current - 1);
    if (loadingCountRef.current === 0) {
      useMusicPlaybackStore.getState().setLoadingTrack(false);
    }
  }, []);

  // Helper: Expected playback time calculation with clamp
  const getExpectedPlaybackTime = useCallback((state: MusicChannelState | null | undefined) => {
    if (!state || typeof state.currentTime !== "number" || state.currentTime < 0) {
      return 0;
    }
    if (!state.isPlaying) {
      return state.currentTime;
    }
    const elapsed = Math.max(0, (Date.now() - (state.updatedAt || Date.now())) / 1000);
    const expected = state.currentTime + elapsed;
    const maxDur = state.currentTrack?.durationSeconds || 0;
    if (maxDur > 0 && expected > maxDur) return maxDur;
    return expected;
  }, []);

  // 1. Load server play history when active server changes & subscribe to P2P merges
  useEffect(() => {
    if (!activeServerId) {
      setPlayHistory([]);
      return;
    }

    let cancelled = false;
    if (window.electronAPI?.loadHistory) {
      window.electronAPI.loadHistory(activeServerId).then((history) => {
        if (!cancelled && Array.isArray(history)) {
          setPlayHistory(history.slice(0, 100));
        }
      }).catch(console.error);
    }

    const normalizedActive = String(activeServerId).trim().toUpperCase();
    const unsubHistory = window.electronAPI?.onMusicHistoryUpdated?.((rawPayload: unknown) => {
      const payload = rawPayload as { serverId?: string; history?: MusicTrack[] } | null | undefined;
      if (cancelled || !payload) return;
      const incomingId = String(payload.serverId || "").trim().toUpperCase();
      if (incomingId === normalizedActive && Array.isArray(payload.history)) {
        setPlayHistory(payload.history.slice(0, 100));
      }
    });

    return () => {
      cancelled = true;
      unsubHistory?.();
    };
  }, [activeServerId]);

  // Record track to play history on playback start and broadcast P2P merge
  const recordToHistory = useCallback((track: MusicTrack | null | undefined) => {
    if (!track || !track.trackId || !activeServerId) return;

    const historyItem = {
      id: track.trackId,
      trackId: track.trackId,
      title: track.title || "Audio",
      author: track.author || "Unknown",
      duration: track.duration || "0:00",
      durationSeconds: track.durationSeconds || 0,
      thumbnail: track.thumbnail || "",
      source: track.source || "Audio",
      originalUrl: track.originalUrl || track.audioUrl || "",
      playedAt: Date.now(),
      playedBy: profile ? {
        id: profile.id,
        nickname: profile.nickname,
        avatar: profile.avatar,
      } : null,
    };

    setPlayHistory((prev) => {
      const filtered = prev.filter((t) => t && t.trackId !== track.trackId);
      return [historyItem, ...filtered].slice(0, 100);
    });

    if (window.electronAPI?.saveHistory) {
      const targetServerId = activeServerId;
      window.electronAPI.saveHistory(targetServerId, [historyItem]).then((rawRes: unknown) => {
        const res = rawRes as { success?: boolean; history?: MusicTrack[] } | null | undefined;
        if (res?.success && Array.isArray(res.history)) {
          setPlayHistory(res.history.slice(0, 100));
        }
      }).catch(console.error);
    }
  }, [activeServerId, profile]);

  // 2. Authoritative state broadcast (DJ only)
  const broadcastCurrentState = useCallback((overrides: Partial<MusicChannelState> = {}) => {
    if (!currentVoiceChannelId || !window.electronAPI?.broadcastMusicState) return;

    const currentPos = typeof overrides.currentTime === "number"
      ? overrides.currentTime
      : (audioRef.current?.currentTime || 0);

    const now = Date.now();
    const statePayload = {
      channelId: currentVoiceChannelId,
      djUserId: overrides.djUserId !== undefined ? overrides.djUserId : (djUserId || profile?.id || null),
      djPeerId: overrides.djPeerId !== undefined ? overrides.djPeerId : djPeerId,
      currentTrack: overrides.currentTrack !== undefined ? overrides.currentTrack : currentTrack,
      playlist: overrides.playlist !== undefined ? overrides.playlist : playlist,
      isPlaying: overrides.isPlaying !== undefined ? overrides.isPlaying : isPlaying,
      repeatMode: overrides.repeatMode !== undefined ? overrides.repeatMode : repeatMode,
      currentTime: currentPos,
      updatedAt: now,
    };

    channelStateRef.current = statePayload;
    setActiveMusicByChannel((prev) => {
      if (!statePayload.currentTrack) {
        if (!prev[currentVoiceChannelId]) return prev;
        const next = { ...prev };
        delete next[currentVoiceChannelId];
        return next;
      }
      return {
        ...prev,
        [currentVoiceChannelId]: {
          currentTrack: statePayload.currentTrack,
          isPlaying: Boolean(statePayload.isPlaying),
          djUserId: statePayload.djUserId || null,
          updatedAt: now,
          rawState: statePayload,
        },
      };
    });
    window.electronAPI.broadcastMusicState(
      currentVoiceChannelId,
      statePayload,
      currentVoiceRoomCode
    ).catch(console.error);
  }, [currentVoiceChannelId, currentVoiceRoomCode, djUserId, djPeerId, profile?.id, currentTrack, playlist, isPlaying, repeatMode]);

  // 3. DJ Heartbeat interval to keep remote listeners in sync
  useEffect(() => {
    if (!isDJ || !isPlaying || !currentTrack || !currentVoiceChannelId) return;

    const heartbeat = setInterval(() => {
      if (audioRef.current && !audioRef.current.paused) {
        broadcastCurrentState({
          currentTime: audioRef.current.currentTime || 0,
          isPlaying: true,
        });
      }
    }, 4000);

    return () => clearInterval(heartbeat);
  }, [isDJ, isPlaying, currentTrack, currentVoiceChannelId, broadcastCurrentState]);

  // 3b. Instant DJ state broadcast when a new member joins the voice channel
  const knownMemberIdsRef = useRef(new Set());
  useEffect(() => {
    if (!inVoice || !currentVoiceChannelId) {
      knownMemberIdsRef.current = new Set();
      return;
    }

    const currentIds = new Set(
      (voiceMembers || []).map((m) => String(m.userId || m.id || m.peerId || "")).filter(Boolean)
    );

    let hasNewRemoteMember = false;
    for (const id of currentIds) {
      if (!knownMemberIdsRef.current.has(id) && id !== profile?.id) {
        hasNewRemoteMember = true;
        break;
      }
    }

    knownMemberIdsRef.current = currentIds;

    if (hasNewRemoteMember && isDJ && currentTrack) {
      broadcastCurrentState();
    }
  }, [inVoice, currentVoiceChannelId, voiceMembers, isDJ, currentTrack, profile?.id, broadcastCurrentState]);

  const prevVoiceChannelIdRef = useRef(currentVoiceChannelId);

  // 4. Session cleanup when user leaves or switches voice channel
  useEffect(() => {
    const prevChannelId = prevVoiceChannelIdRef.current;
    const channelChanged = prevChannelId !== currentVoiceChannelId;
    prevVoiceChannelIdRef.current = currentVoiceChannelId;

    if (!inVoice || !currentVoiceChannelId || channelChanged) {
      const hadActiveSession = Boolean(prevChannelId || channelStateRef.current?.currentTrack);
      if (pendingAutoJoinChannelRef.current !== currentVoiceChannelId) {
        pendingAutoJoinChannelRef.current = null;
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current.load();
      }
      if (hadActiveSession) {
        window.electronAPI?.abortMusicDownloads?.().catch(() => {});
      }
      prefetchedTrackIdRef.current = null;
      loadingCountRef.current = 0;
      lastPromptedChannelRef.current = null;
      dismissJoinToast();
      useMusicPlaybackStore.getState().setLoadingTrack(false);
      setCurrentTrack(null);
      setPlaylist([]);
      setIsPlaying(false);
      setHasJoinedMusic(false);
      setLocalAudioUrl(null);
      localAudioUrlRef.current = null;
      setDjUserId(null);
      setDjPeerId(null);
      channelStateRef.current = {
        currentTrack: null,
        playlist: [],
        isPlaying: false,
        repeatMode: 0,
        currentTime: 0,
        updatedAt: 0,
        djUserId: null,
        djPeerId: null,
      };
    }
  }, [inVoice, currentVoiceChannelId]);

  // 4b. Auto-join music when user clicks a channel's music indicator from outside voice
  useEffect(() => {
    if (!inVoice || !currentVoiceChannelId) return;
    if (pendingAutoJoinChannelRef.current !== currentVoiceChannelId) return;

    pendingAutoJoinChannelRef.current = null;
    setHasJoinedMusic(true);

    if (!currentTrack) {
      const cached = activeMusicByChannel[currentVoiceChannelId]?.rawState;
      if (cached?.currentTrack) {
        channelStateRef.current = cached;
        setDjUserId(cached.djUserId || null);
        setDjPeerId(cached.djPeerId || null);
        setCurrentTrack(cached.currentTrack);
        setPlaylist(Array.isArray(cached.playlist) ? cached.playlist : []);
        setIsPlaying(Boolean(cached.isPlaying));
        setRepeatMode(cached.repeatMode || 0);
      }
    }
  }, [inVoice, currentVoiceChannelId, currentTrack, activeMusicByChannel]);

  // 5. Audio track localization (resolves local file URL or secure proxy)
  useEffect(() => {
    if (!currentTrack) {
      setLocalAudioUrl(null);
      localAudioUrlRef.current = null;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current.load();
      }
      return;
    }

    let active = true;
    setLocalAudioUrl(null);
    localAudioUrlRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
    }

    if (window.electronAPI?.localizeTrack) {
      beginLoading();
      window.electronAPI.localizeTrack(currentTrack).then((rawRes: unknown) => {
        if (!active) return;
        const res = rawRes as { success?: boolean; audioUrl?: string; error?: string; errorCode?: string } | null | undefined;
        if (res?.success && res.audioUrl) {
          setLocalAudioUrl(res.audioUrl);
          localAudioUrlRef.current = res.audioUrl;
        } else {
          console.warn("[MusicSession] Could not localize track:", res?.error);
          if (res?.errorCode !== "CANCELLED") {
            showMusicErrorToast(res);
          }
          if (musicSessionRef.current.isDJ) {
            handleTrackEndedRef.current?.();
          }
        }
      }).catch((err) => {
        if (active) console.error("[MusicSession] Localize track error:", err);
      }).finally(() => {
        endLoading();
      });
    } else if (currentTrack.audioUrl) {
      setLocalAudioUrl(currentTrack.audioUrl);
      localAudioUrlRef.current = currentTrack.audioUrl;
    }

    return () => {
      active = false;
    };
  }, [currentTrack?.trackId, beginLoading, endLoading, showMusicErrorToast]);

  // 5b. Route <audio> output to the user's configured outputDeviceId
  useEffect(() => {
    const audioNode = audioRef.current;
    if (!audioNode || typeof audioNode.setSinkId !== "function") return;
    const rawSink = profile?.audio?.outputDeviceId || "";
    const sinkId = rawSink === "default" ? "" : rawSink;
    audioNode.setSinkId(sinkId).catch((err) => {
      console.warn("[MusicSession] setSinkId error:", err?.message || err);
    });
  }, [profile?.audio?.outputDeviceId, localAudioUrl]);

  // 5c. Smart prefetch of the immediate next queued track (playlist[0])
  const nextQueuedTrackId = playlist?.[0]?.trackId || null;
  useEffect(() => {
    const nextTrack = playlist?.[0];
    if (
      !inVoice ||
      hasJoinedMusic !== true ||
      !currentTrack?.trackId ||
      !nextTrack?.trackId ||
      !nextTrack?.originalUrl
    ) {
      return;
    }
    if (prefetchedTrackIdRef.current === nextTrack.trackId) return;

    const timer = setTimeout(() => {
      prefetchedTrackIdRef.current = nextTrack.trackId ?? null;
      window.electronAPI?.prefetchTrack?.(nextTrack).catch(() => {
        if (prefetchedTrackIdRef.current === nextTrack.trackId) {
          prefetchedTrackIdRef.current = null;
        }
      });
    }, 1500);

    return () => clearTimeout(timer);
  }, [inVoice, hasJoinedMusic, currentTrack?.trackId, nextQueuedTrackId]);

  // 6. Manage <audio> playback state according to hasJoinedMusic, isPlaying, and deafened
  useEffect(() => {
    const audioNode = audioRef.current;
    if (!audioNode) return;

    audioNode.volume = volume;
    audioNode.muted = Boolean(deafened);

    if (isPlaying && localAudioUrl && hasJoinedMusic === true) {
      if (audioNode.src !== localAudioUrl) {
        audioNode.src = localAudioUrl;
        const targetTime = getExpectedPlaybackTime(channelStateRef.current);
        if (targetTime > 0) {
          audioNode.currentTime = targetTime;
        }
      }

      const playPromise = audioNode.play();
      if (playPromise !== undefined) {
        playPromise.catch((err) => {
          if (err.name !== "AbortError") {
            console.warn("[MusicSession] Play rejected:", err.message);
          }
        });
      }
    } else {
      audioNode.pause();
    }
  }, [isPlaying, localAudioUrl, hasJoinedMusic, volume, deafened, getExpectedPlaybackTime]);

  // 7. Drift correction for remote listeners
  useEffect(() => {
    if (isDJ || hasJoinedMusic !== true || !isPlaying || !currentTrack) return;

    const driftInterval = setInterval(() => {
      const audioNode = audioRef.current;
      if (!audioNode || audioNode.readyState < 1) return;

      const targetTime = getExpectedPlaybackTime(channelStateRef.current);
      const diff = audioNode.currentTime - targetTime;
      const absDiff = Math.abs(diff);

      if (absDiff > 2.5) {
        // Large drift: hard seek correction
        console.log(`[MusicSync] Seek drift correction: local=${audioNode.currentTime.toFixed(2)}s target=${targetTime.toFixed(2)}s`);
        audioNode.currentTime = targetTime;
        audioNode.playbackRate = 1.0;
      } else if (absDiff > 0.4) {
        // Small drift: gentle playbackRate nudge
        audioNode.playbackRate = diff > 0 ? 0.96 : 1.04;
      } else {
        if (audioNode.playbackRate !== 1.0) {
          audioNode.playbackRate = 1.0;
        }
      }
    }, 2500);

    return () => clearInterval(driftInterval);
  }, [isDJ, hasJoinedMusic, isPlaying, currentTrack, getExpectedPlaybackTime]);

  // 8. Track completion handler (<audio onEnded>) — Only DJ advances queue
  const handleTrackEnded = useCallback(() => {
    if (!isDJ) return;

    if (repeatMode === 2 && currentTrack) {
      if (audioRef.current) audioRef.current.currentTime = 0;
      audioRef.current?.play().catch(console.error);
      broadcastCurrentState({ currentTime: 0, isPlaying: true });
      return;
    }

    if (playlist.length === 0) {
      if (repeatMode === 1 && currentTrack) {
        if (audioRef.current) audioRef.current.currentTime = 0;
        audioRef.current?.play().catch(console.error);
        broadcastCurrentState({ currentTime: 0, isPlaying: true });
        return;
      }
      // End of queue: stop session
      setCurrentTrack(null);
      setIsPlaying(false);
      broadcastCurrentState({
        currentTrack: null,
        playlist: [],
        isPlaying: false,
        currentTime: 0,
      });
      return;
    }

    const nextTrack = playlist[0];
    const nextList = playlist.slice(1);
    if (repeatMode === 1 && currentTrack) {
      nextList.push(currentTrack);
    }

    setPlaylist(nextList);
    setCurrentTrack(nextTrack);
    setIsPlaying(true);
    if (audioRef.current) audioRef.current.currentTime = 0;

    recordToHistory(nextTrack);
    broadcastCurrentState({
      currentTrack: nextTrack,
      playlist: nextList,
      isPlaying: true,
      currentTime: 0,
    });
  }, [isDJ, repeatMode, currentTrack, playlist, broadcastCurrentState, recordToHistory]);

  handleTrackEndedRef.current = handleTrackEnded;

  // 9. Public actions and commands
  const playTrackNow = useCallback(async (trackOrUrl: MusicTrack | string) => {
    if (!inVoice || !currentVoiceChannelId) {
      console.warn("[MusicSession] Debe unirse a un canal de voz para reproducir música.");
      notificationManager.showToast(
        t("music.errors.title", "Music Player"),
        t("music.errors.joinVoiceFirst", "Join a voice channel to play music."),
        "warning",
        4500,
        null,
        null,
        null,
        { icon: "music_off" }
      );
      return;
    }

    let track: MusicTrack | null = typeof trackOrUrl === "string" ? null : trackOrUrl;
    if (typeof trackOrUrl === "string") {
      beginLoading();
      try {
        const res = (await window.electronAPI?.extractMusicTrack(trackOrUrl, { abortExisting: true })) as {
          success?: boolean;
          track?: MusicTrack;
          error?: string;
          errorCode?: string;
        } | null | undefined;
        if (!res?.success || !res?.track) {
          console.error("Error al extraer pista:", res?.error);
          if (res?.errorCode !== "CANCELLED") {
            showMusicErrorToast(res);
          }
          return;
        }
        track = res.track as MusicTrack;
      } catch (err) {
        console.error("Error al extraer track:", err);
        showMusicErrorToast({ error: (err as Error)?.message });
        return;
      } finally {
        endLoading();
      }
    }

    if (!track) return;

    // If local user is the DJ or has management permissions:
    if (canManageMusic || !djUserId) {
      setPlaylist([]);
      setCurrentTrack(track);
      setIsPlaying(true);
      setHasJoinedMusic(true);
      setDjUserId(profile?.id || null);

      if (audioRef.current) audioRef.current.currentTime = 0;
      recordToHistory(track);

      broadcastCurrentState({
        djUserId: profile?.id || null,
        currentTrack: track,
        playlist: [],
        isPlaying: true,
        currentTime: 0,
      });
    } else {
      // Forward command to current DJ
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "PLAY_NOW", track },
        currentVoiceRoomCode
      );
    }
    triggerServerFlameInteraction(profile, currentVoiceRoomCode || currentVoiceServer || activeServer);
  }, [inVoice, currentVoiceChannelId, currentVoiceRoomCode, currentVoiceServer, activeServer, canManageMusic, djUserId, profile, broadcastCurrentState, recordToHistory, showMusicErrorToast, t]);

  const enqueueTrack = useCallback(async (trackOrUrl: MusicTrack | string) => {
    if (!inVoice || !currentVoiceChannelId) {
      notificationManager.showToast(
        t("music.errors.title", "Music Player"),
        t("music.errors.joinVoiceFirst", "Join a voice channel to play music."),
        "warning",
        4500,
        null,
        null,
        null,
        { icon: "music_off" }
      );
      return;
    }

    let track: MusicTrack | null = typeof trackOrUrl === "string" ? null : trackOrUrl;
    if (typeof trackOrUrl === "string") {
      beginLoading();
      try {
        const res = (await window.electronAPI?.extractMusicTrack(trackOrUrl, { abortExisting: false })) as {
          success?: boolean;
          track?: MusicTrack;
          error?: string;
          errorCode?: string;
        } | null | undefined;
        if (!res?.success || !res?.track) {
          if (res?.errorCode !== "CANCELLED") {
            showMusicErrorToast(res);
          }
          return;
        }
        track = res.track as MusicTrack;
      } catch (err) {
        console.error("Error al encolar track:", err);
        showMusicErrorToast({ error: (err as Error)?.message });
        return;
      } finally {
        endLoading();
      }
    }

    if (!track) return;

    const activeTrack = currentTrack || channelStateRef.current?.currentTrack;
    // If playback is idle, begin immediately
    if (!activeTrack) {
      playTrackNow(track);
      return;
    }

    const actingAsDj = Boolean(isDJ || (!djUserId && canManageMusic));
    if (actingAsDj) {
      const baseQueue = Array.isArray(channelStateRef.current?.playlist)
        ? channelStateRef.current.playlist
        : playlist;
      if (!baseQueue.some((t) => t.trackId === track.trackId) && activeTrack.trackId !== track.trackId) {
        const updated = [...baseQueue, track];
        setPlaylist(updated);
        broadcastCurrentState({
          djUserId: channelStateRef.current?.djUserId || djUserId || profile?.id || null,
          currentTrack: activeTrack,
          isPlaying: channelStateRef.current?.isPlaying ?? isPlaying,
          playlist: updated,
        });
      }
    } else {
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "ENQUEUE", track },
        currentVoiceRoomCode
      );
    }
    triggerServerFlameInteraction(profile, currentVoiceRoomCode || currentVoiceServer || activeServer);
  }, [inVoice, currentVoiceChannelId, currentVoiceRoomCode, currentVoiceServer, activeServer, currentTrack, playlist, isDJ, djUserId, canManageMusic, isPlaying, playTrackNow, broadcastCurrentState, profile, showMusicErrorToast, t]);

  const pauseTrack = useCallback(() => {
    if (!canManageMusic) return;
    if (isDJ) {
      setIsPlaying(false);
      broadcastCurrentState({ isPlaying: false });
    } else {
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "PAUSE" },
        currentVoiceRoomCode
      );
    }
  }, [canManageMusic, isDJ, currentVoiceChannelId, currentVoiceRoomCode, broadcastCurrentState]);

  const resumeTrack = useCallback(() => {
    if (!canManageMusic) return;
    if (isDJ) {
      setIsPlaying(true);
      broadcastCurrentState({ isPlaying: true });
    } else {
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "RESUME" },
        currentVoiceRoomCode
      );
    }
  }, [canManageMusic, isDJ, currentVoiceChannelId, currentVoiceRoomCode, broadcastCurrentState]);

  const skipTrack = useCallback(() => {
    if (!canManageMusic) return;
    if (isDJ) {
      handleTrackEnded();
    } else {
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "SKIP" },
        currentVoiceRoomCode
      );
    }
  }, [canManageMusic, isDJ, handleTrackEnded, currentVoiceChannelId, currentVoiceRoomCode]);

  const stopTrack = useCallback(() => {
    if (!canManageMusic) return;
    if (isDJ) {
      window.electronAPI?.abortMusicDownloads?.().catch(() => {});
      lastPromptedChannelRef.current = null;
      dismissJoinToast();
      setCurrentTrack(null);
      setPlaylist([]);
      setIsPlaying(false);
      setHasJoinedMusic(false);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current.load();
      }
      broadcastCurrentState({
        currentTrack: null,
        playlist: [],
        isPlaying: false,
        currentTime: 0,
        djUserId: null,
      });
    } else {
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "STOP" },
        currentVoiceRoomCode
      );
    }
  }, [canManageMusic, isDJ, currentVoiceChannelId, currentVoiceRoomCode, broadcastCurrentState]);

  const toggleRepeat = useCallback(() => {
    if (!canManageMusic) return;
    const nextRepeat = (repeatMode + 1) % 3;
    setRepeatMode(nextRepeat);
    if (isDJ) {
      broadcastCurrentState({ repeatMode: nextRepeat });
    } else {
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "REPEAT", repeatMode: nextRepeat },
        currentVoiceRoomCode
      );
    }
  }, [canManageMusic, repeatMode, isDJ, currentVoiceChannelId, currentVoiceRoomCode, broadcastCurrentState]);

  const removeFromQueue = useCallback((trackId: string) => {
    if (!canManageMusic) return;
    if (isDJ) {
      setPlaylist((prev) => {
        const updated = prev.filter((t) => t.trackId !== trackId);
        broadcastCurrentState({ playlist: updated });
        return updated;
      });
    } else {
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "REMOVE_QUEUE", trackId },
        currentVoiceRoomCode
      );
    }
  }, [canManageMusic, isDJ, currentVoiceChannelId, currentVoiceRoomCode, broadcastCurrentState]);

  const reorderQueue = useCallback((fromIndex: number, toIndex: number) => {
    if (!canManageMusic) return;
    if (isDJ) {
      setPlaylist((prev) => {
        const copy = [...prev];
        const [moved] = copy.splice(fromIndex, 1);
        copy.splice(toIndex, 0, moved);
        broadcastCurrentState({ playlist: copy });
        return copy;
      });
    } else {
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "REORDER_QUEUE", fromIndex, toIndex },
        currentVoiceRoomCode
      );
    }
  }, [canManageMusic, isDJ, currentVoiceChannelId, currentVoiceRoomCode, broadcastCurrentState]);

  const playFromQueue = useCallback((index: number, trackOverride: MusicTrack | null = null) => {
    if (!inVoice || !currentVoiceChannelId || !canManageMusic) return;
    const baseQueue = Array.isArray(channelStateRef.current?.playlist)
      ? channelStateRef.current.playlist
      : playlist;

    let targetIdx = typeof index === "number" && index >= 0 && index < baseQueue.length ? index : -1;
    let targetTrack = targetIdx >= 0 ? baseQueue[targetIdx] : null;
    if (!targetTrack && trackOverride?.trackId) {
      targetIdx = baseQueue.findIndex((t) => t.trackId === trackOverride.trackId);
      targetTrack = targetIdx >= 0 ? baseQueue[targetIdx] : trackOverride;
    }
    if (!targetTrack) return;

    const actingAsDj = Boolean(isDJ || (!djUserId && canManageMusic));
    if (actingAsDj) {
      const updatedQueue = baseQueue.filter((t, i) =>
        targetIdx >= 0 ? i !== targetIdx : t.trackId !== targetTrack.trackId
      );
      setPlaylist(updatedQueue);
      setCurrentTrack(targetTrack);
      setIsPlaying(true);
      setHasJoinedMusic(true);
      setDjUserId(djUserId || profile?.id || null);

      if (audioRef.current) audioRef.current.currentTime = 0;
      recordToHistory(targetTrack);
      broadcastCurrentState({
        djUserId: djUserId || profile?.id || null,
        currentTrack: targetTrack,
        playlist: updatedQueue,
        isPlaying: true,
        currentTime: 0,
      });
      triggerServerFlameInteraction(profile, currentVoiceRoomCode || currentVoiceServer || activeServer);
    } else {
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "PLAY_FROM_QUEUE", trackId: targetTrack.trackId, index: targetIdx },
        currentVoiceRoomCode
      );
    }
  }, [
    inVoice,
    currentVoiceChannelId,
    currentVoiceRoomCode,
    currentVoiceServer,
    activeServer,
    canManageMusic,
    playlist,
    isDJ,
    djUserId,
    profile,
    recordToHistory,
    broadcastCurrentState,
  ]);

  const seekTo = useCallback((targetSeconds: number | string) => {
    if (!canManageMusic || !currentTrack) return;
    const audioNode = audioRef.current;
    const maxDur =
      audioNode && Number.isFinite(audioNode.duration) && audioNode.duration > 0
        ? audioNode.duration
        : currentTrack.durationSeconds || 0;
    const rawSec = Number(targetSeconds);
    if (!Number.isFinite(rawSec)) return;
    const clamped = Math.max(0, maxDur > 0 ? Math.min(maxDur, rawSec) : rawSec);

    if (isDJ) {
      if (audioNode) {
        audioNode.currentTime = clamped;
      }
      useMusicPlaybackStore.getState().setPlaybackProgress(clamped, maxDur);
      broadcastCurrentState({ currentTime: clamped });
    } else {
      window.electronAPI?.sendMusicCommand(
        currentVoiceChannelId,
        { type: "SEEK", currentTime: clamped },
        currentVoiceRoomCode
      );
    }
  }, [canManageMusic, currentTrack, isDJ, currentVoiceChannelId, currentVoiceRoomCode, broadcastCurrentState]);

  // 10. Subscribe to P2P music events ('music:channel-state' and 'music:channel-cmd')
  useEffect(() => {
    lastResolvedListenerTrackRef.current = null;
    if (!window.electronAPI) return;

    const unsubState = window.electronAPI.onMusicChannelState?.((rawData: unknown) => {
      const data = rawData as { channelId?: string; peerId?: string; state?: MusicChannelState } | null | undefined;
      if (!data || !data.channelId) return;

      const incoming = data.state;
      if (!incoming) return;

      const channelId = data.channelId;

      // Track active music across all voice channels in the room
      setActiveMusicByChannel((prev) => {
        if (!incoming.currentTrack) {
          if (!prev[channelId]) return prev;
          const next = { ...prev };
          delete next[channelId];
          return next;
        }
        return {
          ...prev,
          [channelId]: {
            currentTrack: incoming.currentTrack,
            isPlaying: Boolean(incoming.isPlaying),
            djUserId: incoming.djUserId || null,
            updatedAt: Date.now(),
            rawState: incoming,
          },
        };
      });

      if (data.channelId !== currentVoiceChannelId) return;

      // Ignore own echo if local user is broadcasting DJ
      if (isDJ && incoming.djUserId === profile?.id) return;

      channelStateRef.current = incoming;

      setDjUserId(incoming.djUserId || null);
      setDjPeerId(incoming.djPeerId || data.peerId || null);
      setCurrentTrack(incoming.currentTrack || null);
      if (!incoming.currentTrack) {
        setHasJoinedMusic(false);
        lastPromptedChannelRef.current = null;
        dismissJoinToast();
      }
      setPlaylist(Array.isArray(incoming.playlist) ? incoming.playlist : []);
      setIsPlaying(Boolean(incoming.isPlaying));
      setRepeatMode(incoming.repeatMode || 0);

      // Pre-resolve stream if listener (deduplicated per track so 4s state heartbeats do not respawn yt-dlp)
      if (incoming.currentTrack && (incoming.currentTrack.originalUrl || incoming.currentTrack.audioUrl)) {
        const targetUrl = incoming.currentTrack.originalUrl || incoming.currentTrack.audioUrl;
        const trackKey = incoming.currentTrack.trackId || targetUrl;
        if (trackKey && lastResolvedListenerTrackRef.current !== trackKey) {
          lastResolvedListenerTrackRef.current = trackKey;
          window.electronAPI?.resolveAndPrepareStream?.(targetUrl).catch(() => {
            if (lastResolvedListenerTrackRef.current === trackKey) {
              lastResolvedListenerTrackRef.current = null;
            }
          });
        }
      } else {
        lastResolvedListenerTrackRef.current = null;
      }
    });

    const unsubCmd = window.electronAPI.onMusicChannelCommand?.((rawData: unknown) => {
      const data = rawData as {
        channelId?: string;
        command?: {
          type?: string;
          track?: MusicTrack;
          tracks?: MusicTrack[];
          trackId?: string;
          index?: number;
          currentTime?: number;
          repeatMode?: number;
          fromIndex?: number;
          toIndex?: number;
        };
      } | null | undefined;
      if (!data || data.channelId !== currentVoiceChannelId) return;
      if (!isDJ) return; // Only DJ executes session control commands

      const cmd = data.command;
      if (!cmd || typeof cmd !== "object") return;

      switch (cmd.type) {
        case "PLAY_NOW":
          if (cmd.track) {
            setPlaylist([]);
            setCurrentTrack(cmd.track);
            setIsPlaying(true);
            if (audioRef.current) audioRef.current.currentTime = 0;
            recordToHistory(cmd.track);
            broadcastCurrentState({
              currentTrack: cmd.track,
              playlist: [],
              isPlaying: true,
              currentTime: 0,
            });
          }
          break;
        case "ENQUEUE": {
          const enqueueTrackItem = cmd.track;
          if (enqueueTrackItem) {
            setPlaylist((prev) => {
              if (prev.some((t) => t.trackId === enqueueTrackItem.trackId)) return prev;
              const updated = [...prev, enqueueTrackItem];
              broadcastCurrentState({ playlist: updated });
              return updated;
            });
          }
          break;
        }
        case "ENQUEUE_BATCH": {
          const batchTracks = cmd.tracks;
          if (Array.isArray(batchTracks) && batchTracks.length > 0) {
            setPlaylist((prev) => {
              const seen = new Set(prev.map((t) => t.trackId));
              const additions = batchTracks.filter((t) => t?.trackId && !seen.has(t.trackId));
              if (additions.length === 0) return prev;
              const updated = [...prev, ...additions];
              broadcastCurrentState({ playlist: updated });
              return updated;
            });
          }
          break;
        }
        case "PLAY_FROM_QUEUE": {
          const baseQueue = Array.isArray(channelStateRef.current?.playlist)
            ? channelStateRef.current.playlist
            : [];
          let targetIdx =
            typeof cmd.index === "number" && cmd.index >= 0 && cmd.index < baseQueue.length
              ? cmd.index
              : -1;
          if (cmd.trackId && (targetIdx < 0 || baseQueue[targetIdx]?.trackId !== cmd.trackId)) {
            targetIdx = baseQueue.findIndex((t) => t.trackId === cmd.trackId);
          }
          const targetTrack = targetIdx >= 0 ? baseQueue[targetIdx] : null;
          if (targetTrack) {
            const updatedQueue = baseQueue.filter((_, i) => i !== targetIdx);
            setPlaylist(updatedQueue);
            setCurrentTrack(targetTrack);
            setIsPlaying(true);
            if (audioRef.current) audioRef.current.currentTime = 0;
            recordToHistory(targetTrack);
            broadcastCurrentState({
              currentTrack: targetTrack,
              playlist: updatedQueue,
              isPlaying: true,
              currentTime: 0,
            });
          }
          break;
        }
        case "SEEK":
          if (typeof cmd.currentTime === "number" && Number.isFinite(cmd.currentTime)) {
            const audioNode = audioRef.current;
            const maxDur =
              audioNode && Number.isFinite(audioNode.duration) && audioNode.duration > 0
                ? audioNode.duration
                : channelStateRef.current?.currentTrack?.durationSeconds || 0;
            const clamped = Math.max(0, maxDur > 0 ? Math.min(maxDur, cmd.currentTime) : cmd.currentTime);
            if (audioNode) {
              audioNode.currentTime = clamped;
            }
            useMusicPlaybackStore.getState().setPlaybackProgress(clamped, maxDur);
            broadcastCurrentState({ currentTime: clamped });
          }
          break;
        case "PAUSE":
          setIsPlaying(false);
          broadcastCurrentState({ isPlaying: false });
          break;
        case "RESUME":
          setIsPlaying(true);
          broadcastCurrentState({ isPlaying: true });
          break;
        case "SKIP":
          handleTrackEnded();
          break;
        case "STOP":
          setCurrentTrack(null);
          setPlaylist([]);
          setIsPlaying(false);
          broadcastCurrentState({
            currentTrack: null,
            playlist: [],
            isPlaying: false,
            currentTime: 0,
          });
          break;
        case "REPEAT":
          if (typeof cmd.repeatMode === "number") {
            setRepeatMode(cmd.repeatMode);
            broadcastCurrentState({ repeatMode: cmd.repeatMode });
          }
          break;
        case "REMOVE_QUEUE":
          if (cmd.trackId) {
            setPlaylist((prev) => {
              const updated = prev.filter((t) => t.trackId !== cmd.trackId);
              broadcastCurrentState({ playlist: updated });
              return updated;
            });
          }
          break;
        case "REORDER_QUEUE": {
          const fromIdx = cmd.fromIndex;
          const toIdx = cmd.toIndex;
          if (typeof fromIdx === "number" && typeof toIdx === "number") {
            setPlaylist((prev) => {
              const copy = [...prev];
              const [moved] = copy.splice(fromIdx, 1);
              copy.splice(toIdx, 0, moved);
              broadcastCurrentState({ playlist: copy });
              return copy;
            });
          }
          break;
        }
        default:
          break;
      }
    });

    return () => {
      unsubState?.();
      unsubCmd?.();
    };
  }, [currentVoiceChannelId, isDJ, profile?.id, broadcastCurrentState, handleTrackEnded, recordToHistory]);

  // 10b. Subscribe to background playlist queue additions & notices from Electron main process
  useEffect(() => {
    if (!window.electronAPI) return;

    const unsubQueue = window.electronAPI.onMusicQueue?.((rawTrack: unknown) => {
      const track = rawTrack as MusicTrack | null | undefined;
      const session = musicSessionRef.current;
      if (!session.inVoice || !session.currentVoiceChannelId || !track?.trackId) return;

      const latestState = channelStateRef.current;
      const activeTrack = session.currentTrack || latestState.currentTrack;
      if (activeTrack?.trackId === track.trackId) return;

      const effectiveDjId = session.djUserId || latestState.djUserId;
      const actingAsDj = Boolean(
        (effectiveDjId && session.profileId && effectiveDjId === session.profileId) ||
          (!effectiveDjId && session.canManageMusic)
      );

      if (actingAsDj) {
        const currentQueue = Array.isArray(latestState.playlist) ? latestState.playlist : [];
        if (currentQueue.some((t) => t.trackId === track.trackId)) return;
        const updatedQueue = [...currentQueue, track];
        setPlaylist(updatedQueue);
        broadcastCurrentState({
          djUserId: effectiveDjId || session.profileId,
          currentTrack: activeTrack,
          isPlaying: latestState.isPlaying ?? true,
          playlist: updatedQueue,
        });
      } else {
        window.electronAPI?.sendMusicCommand(
          session.currentVoiceChannelId,
          { type: "ENQUEUE", track },
          session.currentVoiceRoomCode
        );
      }
    });

    const unsubBatch = window.electronAPI.onMusicQueueBatch?.((rawTracks: unknown) => {
      const tracks = rawTracks as MusicTrack[] | null | undefined;
      const session = musicSessionRef.current;
      if (!session.inVoice || !session.currentVoiceChannelId || !Array.isArray(tracks) || tracks.length === 0) {
        return;
      }

      const latestState = channelStateRef.current;
      const activeTrack = session.currentTrack || latestState.currentTrack;
      const effectiveDjId = session.djUserId || latestState.djUserId;
      const actingAsDj = Boolean(
        (effectiveDjId && session.profileId && effectiveDjId === session.profileId) ||
          (!effectiveDjId && session.canManageMusic)
      );

      const currentQueue = Array.isArray(latestState.playlist) ? latestState.playlist : [];
      const seen = new Set(currentQueue.map((t) => t.trackId));
      if (activeTrack?.trackId) seen.add(activeTrack.trackId);

      const additions: MusicTrack[] = [];
      for (const t of tracks) {
        if (t?.trackId && !seen.has(t.trackId)) {
          seen.add(t.trackId);
          additions.push(t);
        }
      }
      if (additions.length === 0) return;

      if (actingAsDj) {
        const updatedQueue = [...currentQueue, ...additions];
        setPlaylist(updatedQueue);
        broadcastCurrentState({
          djUserId: effectiveDjId || session.profileId,
          currentTrack: activeTrack,
          isPlaying: latestState.isPlaying ?? true,
          playlist: updatedQueue,
        });
      } else {
        window.electronAPI?.sendMusicCommand(
          session.currentVoiceChannelId,
          { type: "ENQUEUE_BATCH", tracks: additions },
          session.currentVoiceRoomCode
        );
      }
    });

    const unsubNotice = window.electronAPI.onMusicPlaylistNotice?.((rawInfo: unknown) => {
      const info = rawInfo as { skippedCount?: number; drmCount?: number } | null | undefined;
      if (!info || !info.skippedCount) return;
      const msg =
        (info.drmCount ?? 0) > 0
          ? t("music.errors.playlistSkippedDrm", {
              count: info.skippedCount,
              defaultValue:
                "{{count}} track(s) in the playlist were skipped (DRM-protected or unavailable).",
            })
          : t("music.errors.playlistSkipped", {
              count: info.skippedCount,
              defaultValue: "{{count}} unavailable track(s) in the playlist were skipped.",
            });

      notificationManager.showToast(
        t("music.errors.title", "Music Player"),
        msg,
        "warning",
        6500,
        null,
        null,
        null,
        { icon: "queue_music" }
      );
    });

    return () => {
      unsubQueue?.();
      unsubBatch?.();
      unsubNotice?.();
    };
  }, [broadcastCurrentState, t]);

  // 11. Automatic DJ host failover if current DJ leaves voice channel
  useEffect(() => {
    if (!inVoice || !currentVoiceChannelId || !currentTrack) return;
    if (isDJ) return; // Local user is already DJ

    // Check whether current DJ is still present in voice channel
    const djStillHere = voiceMembers?.some(
      (m) => (m.userId && m.userId === djUserId) || (m.peerId && m.peerId === djPeerId)
    );

    if (!djStillHere && voiceMembers?.length > 0) {
      // Deterministically elect new DJ based on sorted user IDs
      const selfPeerId = profile?.id;
      const otherUserIds = voiceMembers.map((m) => String(m.userId || m.id || "")).filter(Boolean).sort();

      if (selfPeerId && otherUserIds[0] === selfPeerId) {
        console.log("👑 [MusicSession] Líder anterior desconectado. Asumiendo rol de DJ del canal.");
        setDjUserId(selfPeerId);
        broadcastCurrentState({ djUserId: selfPeerId });
      }
    }
  }, [inVoice, currentVoiceChannelId, currentTrack, isDJ, djUserId, djPeerId, voiceMembers, profile?.id, broadcastCurrentState]);

  // 12. UI CustomEvents backward-compatibility (`onicord:broadcast-music`, etc.)
  useEffect(() => {
    const handleBroadcastMusic = (e: Event) => {
      const action = (e as CustomEvent<string>).detail;
      if (typeof action !== "string") return;

      if (action === "PAUSE") pauseTrack();
      else if (action === "RESUME") resumeTrack();
      else if (action === "SKIP") skipTrack();
      else if (action === "STOP" || action === "STOP_ALL") stopTrack();
      else if (action.startsWith("REPEAT:")) {
        const rep = parseInt(action.split(":")[1], 10);
        if (!isNaN(rep)) {
          setRepeatMode(rep);
          if (isDJ) broadcastCurrentState({ repeatMode: rep });
        }
      } else if (action.startsWith("PLAY_NOW:") || action.startsWith("PLAY_SHORTCUT:")) {
        const url = action.replace("PLAY_NOW:", "").replace("PLAY_SHORTCUT:", "");
        playTrackNow(url);
      } else if (action.startsWith("QUEUE_ADD:")) {
        const url = action.replace("QUEUE_ADD:", "");
        enqueueTrack(url);
      }
    };

    window.addEventListener("onicord:broadcast-music", handleBroadcastMusic);
    return () => {
      window.removeEventListener("onicord:broadcast-music", handleBroadcastMusic);
    };
  }, [pauseTrack, resumeTrack, skipTrack, stopTrack, isDJ, broadcastCurrentState, playTrackNow, enqueueTrack]);

  const joinMusic = useCallback(() => {
    dismissJoinToast();
    setHasJoinedMusic(true);
    triggerServerFlameInteraction(profile, currentVoiceRoomCode || currentVoiceServer || activeServer);
  }, [dismissJoinToast, profile, currentVoiceRoomCode, currentVoiceServer, activeServer]);

  // 12b. Remote-Play-style join toast when entering or witnessing an active music session
  useEffect(() => {
    if (!inVoice || !currentVoiceChannelId || !currentTrack) {
      lastPromptedChannelRef.current = null;
      dismissJoinToast();
      return;
    }

    if (isDJ || hasJoinedMusic === true || hasJoinedMusic === "ignored") {
      dismissJoinToast();
      return;
    }

    if (pendingAutoJoinChannelRef.current === currentVoiceChannelId) {
      return;
    }

    if (lastPromptedChannelRef.current === currentVoiceChannelId) {
      return;
    }

    lastPromptedChannelRef.current = currentVoiceChannelId;
    const toastId = `music-join-${currentVoiceChannelId}`;
    activeJoinToastIdRef.current = toastId;

    if (!notificationManager.isDoNotDisturb()) {
      soundEngine.playCue("notification");
    }

    window.dispatchEvent(
      new CustomEvent("onicord:toast", {
        detail: {
          id: toastId,
          type: "info",
          icon: "music_note",
          title: t("music.playingInServer", "Música en la sala"),
          message: currentTrack.title
            ? t("music.joinToastMessage", {
                title: currentTrack.title,
                defaultValue: `Está sonando "${currentTrack.title}" en este canal. ¿Deseas unirte?`,
              })
            : t(
                "music.joinPromptText",
                "¿Deseas unirte a la reproducción de música en el servidor?"
              ),
          duration: 12000,
          buttons: [
            {
              label: t("common.ignore", "Ignorar"),
              onClick: () => setHasJoinedMusic("ignored"),
            },
            {
              label: t("common.join", "Unirme"),
              variant: "primary",
              onClick: () => joinMusic(),
            },
          ],
        },
      })
    );
  }, [
    inVoice,
    currentVoiceChannelId,
    currentTrack,
    isDJ,
    hasJoinedMusic,
    joinMusic,
    dismissJoinToast,
    t,
  ]);

  const requestAutoJoinChannel = useCallback((channelId: string | null | undefined) => {
    pendingAutoJoinChannelRef.current = channelId || null;
  }, []);

  const value = useMemo(
    () => ({
      currentTrack,
      setCurrentTrack,
      playlist,
      setPlaylist,
      isPlaying,
      setIsPlaying,
      volume,
      setVolume,
      playHistory,
      setPlayHistory,
      repeatMode,
      setRepeatMode,
      hasJoinedMusic,
      setHasJoinedMusic,
      joinMusic,
      requestAutoJoinChannel,
      activeMusicByChannel,
      ignoreMusic: () => setHasJoinedMusic("ignored"),
      audioRef,
      canManageMusic,
      isDJ,
      playTrackNow,
      enqueueTrack,
      playFromQueue,
      seekTo,
      pauseTrack,
      resumeTrack,
      skipTrack,
      stopTrack,
      toggleRepeat,
      removeFromQueue,
      reorderQueue,
    }),
    [
      currentTrack,
      playlist,
      isPlaying,
      volume,
      setVolume,
      playHistory,
      repeatMode,
      hasJoinedMusic,
      joinMusic,
      requestAutoJoinChannel,
      activeMusicByChannel,
      canManageMusic,
      isDJ,
      playTrackNow,
      enqueueTrack,
      playFromQueue,
      seekTo,
      pauseTrack,
      resumeTrack,
      skipTrack,
      stopTrack,
      toggleRepeat,
      removeFromQueue,
      reorderQueue,
    ]
  );

  useEffect(() => {
    useMusicPlaybackStore.getState().resetPlayback();
  }, [currentTrack]);

  return (
    <MusicContext.Provider value={value}>
      {children}
      {/* Centralized, isolated global audio element */}
      <audio
        id="onicord-music-audio"
        ref={audioRef}
        onTimeUpdate={(e) =>
          useMusicPlaybackStore
            .getState()
            .setPlaybackProgress(e.currentTarget.currentTime, e.currentTarget.duration)
        }
        onEnded={() => {
          useMusicPlaybackStore.getState().resetPlayback();
          handleTrackEnded();
        }}
        onError={(e) => {
          console.warn("[MusicSession Audio Error]:", (e.currentTarget as HTMLAudioElement)?.error?.message || e);
        }}
      />
    </MusicContext.Provider>
  );
}

export function useMusicSession(): MusicContextValue {
  const context = useContext(MusicContext);
  if (!context) {
    throw new Error("useMusicSession must be used within a MusicProvider");
  }
  return context;
}

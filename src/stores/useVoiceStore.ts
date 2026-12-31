import { create } from "zustand";

export interface SpeakingPeerState {
  isSpeaking: boolean;
  volume: number;
}

export interface VoiceFollowSession {
  sessionId: string;
  ephemeralChannelId: string;
  originChannelId: string;
  participants: string[];
  pendingInvitees: string[];
  [key: string]: unknown;
}

export interface VoiceStoreState {
  speakingPeers: Record<string, SpeakingPeerState>;
  activeVoiceChannelId: string | null;
  isMuted: boolean;
  isDeafened: boolean;
  isScreenSharing: boolean;
  followSession: VoiceFollowSession | null;
  setPeerSpeaking: (peerId: string | null | undefined, isSpeaking: boolean, volume?: number) => void;
  clearPeerSpeaking: (peerId: string | null | undefined) => void;
  setVoiceState: (patch: Partial<VoiceStoreState>) => void;
  setFollowSession: (followSession: VoiceFollowSession | null) => void;
  clearFollowSession: () => void;
  resetVoice: () => void;
}

/**
 * Atomic voice store for real-time speech telemetry and peripheral audio states.
 * Replaces monolithic VoiceContext re-renders with granular selectors.
 */
export const useVoiceStore = create<VoiceStoreState>()((set) => ({
  // Map of peerId -> { isSpeaking: boolean, volume: number }
  speakingPeers: {},
  activeVoiceChannelId: null,
  isMuted: false,
  isDeafened: false,
  isScreenSharing: false,
  followSession: null, // { sessionId, ephemeralChannelId, originChannelId, participants: [], pendingInvitees: [] }

  setPeerSpeaking: (peerId, isSpeaking, volume = 0) => {
    if (!peerId) return;
    set((state) => {
      const prev = state.speakingPeers[peerId];
      if (prev && prev.isSpeaking === isSpeaking && Math.abs((prev.volume || 0) - volume) < 5) {
        return state; // No state change, avoid allocation
      }
      return {
        speakingPeers: {
          ...state.speakingPeers,
          [peerId]: { isSpeaking, volume },
        },
      };
    });
  },

  clearPeerSpeaking: (peerId) => {
    if (!peerId) return;
    set((state) => {
      if (!state.speakingPeers[peerId]) return state;
      const next = { ...state.speakingPeers };
      delete next[peerId];
      return { speakingPeers: next };
    });
  },

  setVoiceState: (patch) => {
    set((state) => ({ ...state, ...patch }));
  },

  setFollowSession: (followSession) => {
    set({ followSession });
  },

  clearFollowSession: () => {
    set({ followSession: null });
  },

  resetVoice: () => {
    set({
      speakingPeers: {},
      activeVoiceChannelId: null,
      isMuted: false,
      isDeafened: false,
      isScreenSharing: false,
      followSession: null,
    });
  },
}));

/**
 * Selective hook for a single peer's speaking state.
 * Only the specific avatar subscribing to this peerId re-renders when they speak.
 */
export const usePeerIsSpeaking = (peerId?: string | null): boolean => {
  return useVoiceStore((s) => (peerId ? Boolean(s.speakingPeers[peerId]?.isSpeaking) : false));
};

export const usePeerSpeakingVolume = (peerId?: string | null): number => {
  return useVoiceStore((s) => (peerId ? s.speakingPeers[peerId]?.volume || 0 : 0));
};

export const useActiveVoiceChannelId = (): string | null => {
  return useVoiceStore((s) => s.activeVoiceChannelId);
};

export const useLocalVoiceFlags = () => {
  return useVoiceStore((s) => ({
    isMuted: s.isMuted,
    isDeafened: s.isDeafened,
    isScreenSharing: s.isScreenSharing,
  }));
};

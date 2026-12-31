/**
 * VoiceSfuRouter.js
 * Selective Forwarding Unit (SFU) router and stream resolver.
 */

export interface SfuPeerLike {
  destroyed?: boolean;
  _pc?: RTCPeerConnection | null;
  addTrack: (track: MediaStreamTrack, stream: MediaStream) => void;
  removeTrack: (track: MediaStreamTrack, stream: MediaStream) => void;
}

export interface SfuVoiceMemberLike {
  peerId: string;
  audioStreamId?: string | null;
  videoStreamId?: string | null;
}

export interface ForwardedTrackEntry {
  track: MediaStreamTrack;
  stream: MediaStream;
}

export interface PendingSfuStreamEntry {
  stream: MediaStream;
  remotePeerId: string;
}

export interface VoiceSfuRouterOptions {
  localPeerId: string;
  peersMap: Map<string, SfuPeerLike>;
  onRemoteStream?: (peerId: string, stream: MediaStream) => void;
  attachRemoteAudioFn?: (peerId: string, stream: MediaStream) => void;
}

export class VoiceSfuRouter {
  localPeerId: string;
  peers: Map<string, SfuPeerLike>;
  onRemoteStream?: (peerId: string, stream: MediaStream) => void;
  attachRemoteAudio?: (peerId: string, stream: MediaStream) => void;
  networkTopology: "mesh" | "sfu";
  sfuHostId: string | null;
  isLocalHost: boolean;
  _forwardedTracks: Map<string, ForwardedTrackEntry[]>;
  _pendingSfuStreams: Map<string, PendingSfuStreamEntry>;
  voiceMembers: SfuVoiceMemberLike[];

  constructor({ localPeerId, peersMap, onRemoteStream, attachRemoteAudioFn }: VoiceSfuRouterOptions) {
    this.localPeerId = localPeerId;
    this.peers = peersMap;
    this.onRemoteStream = onRemoteStream;
    this.attachRemoteAudio = attachRemoteAudioFn;

    this.networkTopology = "mesh";
    this.sfuHostId = null;
    this.isLocalHost = false;

    this._forwardedTracks = new Map();
    this._pendingSfuStreams = new Map();
    this.voiceMembers = [];
  }

  setTopology(
    topology: "mesh" | "sfu",
    sfuHostId: string | null,
    disconnectPeerFn?: (peerId: string, keepState?: boolean) => void
  ): void {
    if (topology === this.networkTopology && sfuHostId === this.sfuHostId) return;
    console.log(`[VoiceSfuRouter] Changing topology from ${this.networkTopology} to ${topology}. Host ID: ${sfuHostId}`);
    const oldTopology = this.networkTopology;
    this.networkTopology = topology;
    this.sfuHostId = sfuHostId;
    this.isLocalHost = (sfuHostId === this.localPeerId);

    if (topology === "sfu") {
      if (!this.isLocalHost) {
        console.log(`[SFU Client] Disconnecting all peers except the host (${sfuHostId})`);
        for (const peerId of [...this.peers.keys()]) {
          if (peerId !== sfuHostId) {
            disconnectPeerFn?.(peerId, true);
          }
        }
      }
    } else if (topology === "mesh" && oldTopology === "sfu") {
      console.log(`[SFU Fallback] Reverted to mesh. Clearing SFU states...`);
      this._forwardedTracks.clear();
      this._pendingSfuStreams.clear();
    }
  }

  updateMembers(members: SfuVoiceMemberLike[]): void {
    this.voiceMembers = members;
    this.resolvePendingSfuStreams();
  }

  resolvePeerIdFromStreamId(streamId?: string | null): string | null {
    if (!streamId || !this.voiceMembers) return null;
    for (const member of this.voiceMembers) {
      if (member.audioStreamId === streamId || member.videoStreamId === streamId) {
        return member.peerId;
      }
    }
    return null;
  }

  registerPendingSfuStream(stream: MediaStream, remotePeerId: string): void {
    if (this._pendingSfuStreams.has(stream.id)) return;
    console.log(`[SFU Client] Stream ${stream.id} from host connection (${remotePeerId}) is pending resolution...`);
    this._pendingSfuStreams.set(stream.id, { stream, remotePeerId });

    setTimeout(() => {
      if (this._pendingSfuStreams.has(stream.id)) {
        console.warn(`[SFU Client] Unresolved stream ${stream.id} timed out after 30s. Releasing tracks.`);
        try {
          stream.getTracks().forEach((t) => t.stop());
        } catch {}
        this._pendingSfuStreams.delete(stream.id);
      }
    }, 30000);
  }

  resolvePendingSfuStreams() {
    if (this._pendingSfuStreams.size === 0) return;
    for (const [streamId, { stream, remotePeerId }] of this._pendingSfuStreams.entries()) {
      const realOwnerId = this.resolvePeerIdFromStreamId(streamId);
      if (realOwnerId) {
        console.log(`[SFU Client] Resolved pending stream ${streamId} to owner ${realOwnerId}`);
        this._pendingSfuStreams.delete(streamId);
        this.attachRemoteAudio?.(realOwnerId, stream);
        this.onRemoteStream?.(realOwnerId, stream);
        if (stream.getVideoTracks().length > 0) {
          window.dispatchEvent(
            new CustomEvent("peer-video-update", {
              detail: { peerId: realOwnerId },
            }),
          );
        }
      }
    }
  }

  forwardTrackToPeers(
    incomingTrack: MediaStreamTrack,
    incomingStream: MediaStream,
    fromPeerId: string
  ): void {
    if (!this.isLocalHost) return;
    let list = this._forwardedTracks.get(fromPeerId);
    if (!list) {
      list = [];
      this._forwardedTracks.set(fromPeerId, list);
    }
    if (!list.some((item) => item.track.id === incomingTrack.id)) {
      list.push({ track: incomingTrack, stream: incomingStream });
    }
    for (const [peerId, peer] of this.peers.entries()) {
      if (peerId !== fromPeerId && !peer.destroyed) {
        try {
          const senders = peer._pc?.getSenders() || [];
          const existingSender = senders.find(
            (s) => s.track?.id === incomingTrack.id
          );
          if (existingSender) {
            continue;
          }

          peer.addTrack(incomingTrack, incomingStream);
        } catch (err) {
          console.warn(`[SFU Host] Error forwarding track to ${peerId}:`, err instanceof Error ? err.message : err);
        }
      }
    }
  }

  cleanupForwardedTracksOfPeer(fromPeerId: string): void {
    const tracks = this._forwardedTracks.get(fromPeerId);
    if (tracks) {
      for (const { track, stream } of tracks) {
        for (const [peerId, peer] of this.peers.entries()) {
          if (peerId !== fromPeerId && !peer.destroyed) {
            try {
              peer.removeTrack(track, stream);
            } catch (err) {
              console.warn(`[SFU Host] Error removing forwarded track from ${peerId}:`, err instanceof Error ? err.message : err);
            }
          }
        }
      }
      this._forwardedTracks.delete(fromPeerId);
    }
  }

  destroy() {
    this._forwardedTracks.clear();
    this._pendingSfuStreams.clear();
    this.voiceMembers = [];
  }
}

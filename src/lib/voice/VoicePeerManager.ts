/**
 * VoicePeerManager.js
 * Main orchestrator for P2P and SFU WebRTC voice and video calls in Onicord.
 */

import {
  peerVolumeToGain,
  getPeerVolumePercent,
  resolveBrowserNoiseSuppression,
  resolveBrowserAutoGainControl,
} from "../audioSettings";
import { notificationManager } from "../notificationManager";
import { createNativePeer } from "./WebRtcPeerWrapper";
import { VoiceAudioEngine } from "./VoiceAudioEngine";
import { VoiceSfuRouter } from "./VoiceSfuRouter";
import { VoiceStatsMonitor, getAdaptiveVideoBitrate } from "./VoiceBitrateAdapter";

const DEFAULT_STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

const DEFAULT_TURN_SERVERS = [
  {
    urls: [
      "turn:openrelay.metered.ca:80",
      "turn:openrelay.metered.ca:443",
      "turn:openrelay.metered.ca:443?transport=tcp",
    ],
    username: "openrelayproject",
    credential: "openrelayproject",
  },
  {
    urls: "turn:relay1.expressturn.com:3478",
    username: "efKME2JQKDZ1TA4HL3",
    credential: "gXjDGSOKf3gCADM4",
  },
];

const DEFAULT_ICE_SERVERS = [...DEFAULT_STUN_SERVERS, ...DEFAULT_TURN_SERVERS];

type VoiceAudioSettings = Record<string, unknown> & {
  inputDeviceId?: string;
  inputDeviceLabel?: string;
  outputDeviceId?: string;
  outputDeviceLabel?: string;
  outputVolume?: number;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
};

interface VoiceMemberLike {
  peerId: string;
  channelId?: string | null;
  roomCode?: string | null;
  muted?: boolean;
  deafened?: boolean;
  isSelf?: boolean;
  videoStreamId?: string | null;
  audioStreamId?: string | null;
}

interface PendingSignalItem {
  signal: unknown;
  at: number;
}

interface ProcessedScreenAudio {
  rawTrackId: string;
  track: MediaStreamTrack;
  cleanup?: () => void;
}

interface NativePeerLike {
  destroyed?: boolean;
  isGameMode?: boolean;
  peerCount?: number;
  _pc?: RTCPeerConnection;
  _pcSerial?: number;
  addTrack: (track: MediaStreamTrack, stream: MediaStream) => void;
  replaceTrack: (oldTrack: MediaStreamTrack, newTrack: MediaStreamTrack, stream: MediaStream) => void;
  removeTrack: (track: MediaStreamTrack, stream: MediaStream) => void;
  signal: (signal: unknown) => void;
  destroy: () => void;
  removeAllListeners?: () => void;
  on: (event: string, cb: (...args: unknown[]) => void) => void;
}

interface VoicePeerManagerOptions {
  localPeerId: string;
  channelId: string;
  roomCode?: string | null;
  onSignalOut: (toPeerId: string, channelId: string, signal: unknown) => void;
  onRemoteStream?: (peerId: string, stream: MediaStream) => void;
  onError?: (err: unknown) => void;
  audioSettings?: VoiceAudioSettings;
  inputDeviceId?: string;
  outputDeviceId?: string;
  peerVolumes?: Record<string, number>;
  peers?: Record<string, { nickname?: string; [key: string]: unknown }>;
  iceServers?: RTCIceServer[];
  alwaysRelay?: boolean;
  lanPeerIPs?: Map<string, string[]>;
  sameHostPeers?: Set<string>;
  initialMuted?: boolean;
  initialDeafened?: boolean;
  onDeviceRebound?: ((patch: Record<string, string>) => void) | null;
  onConnectionStatusChange?: ((status: string) => void) | null;
}

function getErrName(err: unknown): string | undefined {
  return err && typeof err === "object" && "name" in err
    ? String((err as { name?: unknown }).name ?? "")
    : undefined;
}

function getErrMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message?: unknown }).message ?? "");
  }
  return String(err ?? "");
}

function hasTurnServer(servers: RTCIceServer[] | undefined): boolean {
  if (!Array.isArray(servers)) return false;
  return servers.some((srv) => {
    const urls = Array.isArray(srv?.urls) ? srv.urls : [srv?.urls];
    return urls.some(
      (u) =>
        typeof u === "string" &&
        (u.trim().toLowerCase().startsWith("turn:") || u.trim().toLowerCase().startsWith("turns:")),
    );
  });
}

export class VoicePeerManager {
  options: {
    iceServers: RTCIceServer[];
    alwaysRelay: boolean;
    onConnectionStatusChange?: ((status: string) => void) | null;
  };
  audioSettings: VoiceAudioSettings;
  localPeerId: string;
  channelId: string;
  roomCode: string | null;
  onSignalOut: (toPeerId: string, channelId: string, signal: unknown) => void;
  onRemoteStream?: (peerId: string, stream: MediaStream) => void;
  onError?: (err: unknown) => void;
  onDeviceRebound?: ((patch: Record<string, string>) => void) | null;
  inputDeviceId: string;
  outputDeviceId: string;
  inputDeviceLabel: string;
  outputDeviceLabel: string;
  peerVolumes: Record<string, number>;
  peerIdentities: Record<string, { nickname?: string; [key: string]: unknown }>;
  localStream: MediaStream | null;
  _rawMicStream: MediaStream | null;
  localVideoStream: MediaStream | null;
  _processedScreenAudio: ProcessedScreenAudio | null;
  _screenAudioSessionId: number;
  peers: Map<string, NativePeerLike>;
  muted: boolean;
  deafened: boolean;
  speakingTimeouts: Map<string, ReturnType<typeof setTimeout>>;
  reconnectAttempts: Map<string, number>;
  _lastBitrateUpdatePeerCount: number;
  _voiceJoinedAt: number;
  _notifiedPeerJoins: Set<string>;
  lanPeerIPs: Map<string, string[]>;
  sameHostPeers: Set<string>;
  _remoteVideoStreams: Map<string, MediaStream>;
  micHardwareError: boolean;
  micErrorMessage: string | null;
  micErrorName: string | null;
  _negotiationWatchdogs: Map<string, ReturnType<typeof setTimeout>>;
  _peerSerialCounters: Map<string, number>;
  _pendingRemoteSignals: Map<string, PendingSignalItem[]>;
  _hasEverConnectedPeer: boolean;
  audioEngine: VoiceAudioEngine;
  sfuRouter: VoiceSfuRouter;
  statsMonitor: VoiceStatsMonitor;
  streamOptions?: { gameMode?: boolean; [key: string]: unknown };
  handleOnline: () => void;
  _unlockAudio: () => void;

  constructor({
    localPeerId,
    channelId,
    roomCode = null,
    onSignalOut,
    onRemoteStream,
    onError,
    audioSettings = {},
    inputDeviceId = "",
    outputDeviceId = "",
    peerVolumes = {},
    peers = {},
    iceServers = [],
    alwaysRelay = false,
    lanPeerIPs = new Map(),
    sameHostPeers = new Set(),
    initialMuted = false,
    initialDeafened = false,
    onDeviceRebound = null,
    onConnectionStatusChange = null,
  }: VoicePeerManagerOptions) {
    this.options = {
      iceServers,
      alwaysRelay: Boolean(alwaysRelay),
      onConnectionStatusChange,
    };
    this.audioSettings = audioSettings;
    this.localPeerId = localPeerId;
    this.channelId = channelId;
    this.roomCode = roomCode ? String(roomCode).trim().toUpperCase() : null;
    this.onSignalOut = onSignalOut;
    this.onRemoteStream = onRemoteStream;
    this.onError = onError;
    this.onDeviceRebound = onDeviceRebound;
    this.inputDeviceId = (inputDeviceId && inputDeviceId !== "default") ? inputDeviceId : "";
    this.outputDeviceId = (outputDeviceId && outputDeviceId !== "default") ? outputDeviceId : "";
    this.inputDeviceLabel = audioSettings?.inputDeviceLabel || "";
    this.outputDeviceLabel = audioSettings?.outputDeviceLabel || "";
    this.peerVolumes = { ...peerVolumes };
    this.peerIdentities = peers;
    this.localStream = null;
    this._rawMicStream = null;
    this.localVideoStream = null;
    this._processedScreenAudio = null;
    this._screenAudioSessionId = 0;
    this.peers = new Map();
    this.muted = Boolean(initialMuted);
    this.deafened = Boolean(initialDeafened);
    this.speakingTimeouts = new Map();
    this.reconnectAttempts = new Map();
    this._lastBitrateUpdatePeerCount = -1;
    this._voiceJoinedAt = Date.now();
    this._notifiedPeerJoins = new Set();
    this.lanPeerIPs = lanPeerIPs instanceof Map ? lanPeerIPs : new Map();
    this.sameHostPeers = sameHostPeers instanceof Set ? sameHostPeers : new Set();
    this._remoteVideoStreams = new Map();
    this.micHardwareError = false;
    this.micErrorMessage = null;
    this.micErrorName = null;
    this._negotiationWatchdogs = new Map();
    this._peerSerialCounters = new Map();
    this._pendingRemoteSignals = new Map();
    this._hasEverConnectedPeer = false;

    // Sub-modules
    this.audioEngine = new VoiceAudioEngine({
      outputDeviceId: this.outputDeviceId,
      audioSettings: this.audioSettings,
    });

    this.sfuRouter = new VoiceSfuRouter({
      localPeerId: this.localPeerId,
      peersMap: this.peers,
      onRemoteStream: this.onRemoteStream,
      attachRemoteAudioFn: (peerId, stream) => {
        this.audioEngine.attachRemoteAudio({
          peerId,
          stream,
          volumeValue: this.getPeerVolume(peerId),
          deafened: this.deafened,
          peersMap: this.peers,
        });
      },
    });

    this.statsMonitor = new VoiceStatsMonitor();

    this.handleOnline = () => {
      console.log("[WebRTC] Network came online! Resetting reconnection counters and trying handshake...");
      this.reconnectAttempts.clear();

      const activeMembers = this.voiceMembers
        ? this.voiceMembers.filter((m) => this._isMemberInCurrentChannel(m))
        : [];
      const activeMemberIds = new Set(activeMembers.map((m) => m.peerId));
      for (const peerId of this.peers.keys()) {
        const peer = this.peers.get(peerId);
        if (!activeMemberIds.has(peerId) || peer?._pc?.connectionState === "failed" || peer?._pc?.connectionState === "disconnected") {
          this.removePeer(peerId);
        }
      }

      if (activeMembers.length > 0 && this.localStream) {
        activeMembers.forEach(async (member) => {
          if (member.peerId !== this.localPeerId && !this.peers.has(member.peerId)) {
            const initiator = this.shouldInitiate(member.peerId);
            console.log(`[WebRTC] Spawning new connection to ${member.peerId} after network recovery`);
            await this.connectToPeer(member.peerId, { initiator });
          }
        });
      }
    };

    this._unlockAudio = () => {
      this.audioEngine.resumeAudioContext();
    };
    window.addEventListener("click", this._unlockAudio);
    window.addEventListener("keydown", this._unlockAudio);
    window.addEventListener("online", this.handleOnline);

    this.startStatsMonitoring();
  }

  // Backwards compatibility getters
  get audioContext() {
    return this.audioEngine.audioContext;
  }
  set audioContext(ctx) {
    this.audioEngine.audioContext = ctx;
  }
  get peerAudio() {
    return this.audioEngine.peerAudio;
  }
  get networkTopology() {
    return this.sfuRouter.networkTopology;
  }
  set networkTopology(t) {
    this.sfuRouter.networkTopology = t;
  }
  get sfuHostId() {
    return this.sfuRouter.sfuHostId;
  }
  set sfuHostId(h) {
    this.sfuRouter.sfuHostId = h;
  }
  get isLocalHost() {
    return this.sfuRouter.isLocalHost;
  }
  set isLocalHost(v) {
    this.sfuRouter.isLocalHost = v;
  }
  get voiceMembers() {
    return this.sfuRouter.voiceMembers;
  }
  set voiceMembers(m) {
    this.sfuRouter.voiceMembers = m;
  }

  startStatsMonitoring() {
    this.statsMonitor.start(this.peers, 3000, () => ({
      lanPeerIPs: this.lanPeerIPs as unknown as Set<string>,
      alwaysRelay: Boolean(this.options.alwaysRelay),
    }));
  }

  getLivePeerStats() {
    return this.statsMonitor.getSnapshot();
  }

  pollPeerStatsNow() {
    return this.statsMonitor.pollOnce();
  }

  subscribePeerStats(cb: Parameters<VoiceStatsMonitor["subscribe"]>[0]) {
    return this.statsMonitor.subscribe(cb);
  }

  _cleanupLocalVoice() {
    this.audioEngine.cleanupLocalVoice();
  }

  _ensureContext() {
    return this.audioEngine.ensureContext();
  }

  async resumeAudioContext() {
    return this.audioEngine.resumeAudioContext();
  }

  removePeer(peerId: string) {
    if (this._negotiationWatchdogs.has(peerId)) {
      clearTimeout(this._negotiationWatchdogs.get(peerId));
      this._negotiationWatchdogs.delete(peerId);
    }
    this._pendingRemoteSignals.delete(peerId);
    const peer = this.peers.get(peerId);
    if (peer) {
      try {
        peer.removeAllListeners?.();
        peer._pc?.close();
        peer.destroy();
      } catch (err) {
        console.warn(`[voice] Error menor al destruir peer ${peerId}:`, getErrMessage(err));
      }
      this.peers.delete(peerId);
    }
    if (this.isLocalHost) {
      this.sfuRouter.cleanupForwardedTracksOfPeer(peerId);
    }
    this.statsMonitor.removePeer(peerId);
    this.audioEngine.disposePeerAudio(peerId);
    this._remoteVideoStreams.delete(peerId);
  }

  getPeerVolume(peerId: string) {
    return getPeerVolumePercent(this.peerVolumes, peerId);
  }

  setPeerVolume(peerId: string, percent: number) {
    this.peerVolumes[peerId] = percent;
    const entry = this.audioEngine.peerAudio.get(peerId);
    if (entry && entry.gain) {
      const masterVolume = (this.audioSettings?.outputVolume ?? 100) / 100;
      entry.gain.gain.value = this.deafened
        ? 0
        : peerVolumeToGain(percent) * masterVolume;
    }
  }

  setPeerEntries(map: Record<string, { nickname?: string; [key: string]: unknown }>) {
    this.peerIdentities = map;
  }

  setLanPeerIPs(map: Map<string, string[]>) {
    this.lanPeerIPs = map instanceof Map ? map : new Map();
  }

  setSameHostPeers(set: Set<string>) {
    this.sameHostPeers = set instanceof Set ? set : new Set();
  }

  setOutputDevice(deviceId: string, label = "") {
    this.outputDeviceId = (deviceId && deviceId !== "default") ? deviceId : "";
    if (label) this.outputDeviceLabel = label;
    this.audioEngine.setOutputDevice(this.outputDeviceId);
  }

  setInputDevice(deviceId: string, label = "") {
    this.inputDeviceId = (deviceId && deviceId !== "default") ? deviceId : "";
    if (label) this.inputDeviceLabel = label;
  }

  async _resolveValidDeviceId() {
    if (!this.inputDeviceId || this.inputDeviceId === "default") return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === "audioinput");
      const exists = inputs.some((d) => d.deviceId === this.inputDeviceId);
      if (!exists) {
        const match = this.inputDeviceLabel
          ? inputs.find((d) => d.label && d.label.trim() === this.inputDeviceLabel.trim())
          : null;
        if (match) {
          console.log(`[voice] Re-bound inputDeviceId from label "${this.inputDeviceLabel}": ${this.inputDeviceId} -> ${match.deviceId}`);
          this.inputDeviceId = match.deviceId;
          if (this.audioSettings) {
            this.audioSettings.inputDeviceId = match.deviceId;
            this.audioSettings.inputDeviceLabel = match.label || this.inputDeviceLabel;
          }
          this.onDeviceRebound?.({
            inputDeviceId: match.deviceId,
            inputDeviceLabel: match.label || this.inputDeviceLabel,
          });
        } else {
          console.warn(`[voice] Configured inputDeviceId ${this.inputDeviceId} not found; resetting to default.`);
          this.inputDeviceId = "";
          if (this.audioSettings) this.audioSettings.inputDeviceId = "";
          this.onDeviceRebound?.({ inputDeviceId: "" });
        }
      }
    } catch {}
  }

  async _resolveValidOutputDeviceId() {
    if (!this.outputDeviceId || this.outputDeviceId === "default") return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = devices.filter((d) => d.kind === "audiooutput");
      const exists = outputs.some((d) => d.deviceId === this.outputDeviceId);
      if (!exists) {
        const match = this.outputDeviceLabel
          ? outputs.find((d) => d.label && d.label.trim() === this.outputDeviceLabel.trim())
          : null;
        if (match) {
          console.log(`[voice] Re-bound outputDeviceId from label "${this.outputDeviceLabel}": ${this.outputDeviceId} -> ${match.deviceId}`);
          this.outputDeviceId = match.deviceId;
          this.outputDeviceLabel = match.label || this.outputDeviceLabel;
          if (this.audioSettings) {
            this.audioSettings.outputDeviceId = match.deviceId;
            this.audioSettings.outputDeviceLabel = this.outputDeviceLabel;
          }
          this.audioEngine.setOutputDevice(match.deviceId);
          this.onDeviceRebound?.({
            outputDeviceId: match.deviceId,
            outputDeviceLabel: this.outputDeviceLabel,
          });
        } else {
          console.warn(`[voice] Configured outputDeviceId ${this.outputDeviceId} not found; resetting to default.`);
          this.outputDeviceId = "";
          if (this.audioSettings) this.audioSettings.outputDeviceId = "";
          this.audioEngine.setOutputDevice("");
          this.onDeviceRebound?.({ outputDeviceId: "" });
        }
      }
    } catch {}
  }

  _formatMicError(err: unknown): string {
    const name = getErrName(err);
    if (name === "NotReadableError") {
      return "El micrófono está siendo ocupado por otra app (ej. Discord, Zoom) o Windows en modo exclusivo.";
    }
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return "Permiso de micrófono denegado.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "No se encontró ningún micrófono conectado.";
    }
    return getErrMessage(err) || "Could not access microphone";
  }

  async _releaseMicForReacquire(delayMs = 150) {
    if (this._rawMicStream) {
      this._stopRawMicStream();
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  _stopRawMicStream() {
    if (this._rawMicStream) {
      try {
        this._rawMicStream.getAudioTracks().forEach((track) => {
          track.enabled = false;
          track.stop();
        });
      } catch {}
      this._rawMicStream = null;
    }
  }

  stopLocalAudioTracks() {
    this._stopRawMicStream();
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((track) => {
        track.enabled = false;
        track.stop();
      });
    }
    this.audioEngine.cleanupLocalVoice();
  }

  async _acquireRawMicStream(audioSettings = this.audioSettings) {
    const baseConfig = {
      echoCancellation: audioSettings?.echoCancellation ?? true,
      noiseSuppression: resolveBrowserNoiseSuppression(audioSettings),
      autoGainControl: resolveBrowserAutoGainControl(audioSettings),
    };

    if (this.inputDeviceId && this.inputDeviceId !== "default") {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: {
            ...baseConfig,
            channelCount: { ideal: 1 },
            sampleRate: { ideal: 48000 },
            deviceId: { exact: this.inputDeviceId },
          },
          video: false,
        });
      } catch {
        try {
          return await navigator.mediaDevices.getUserMedia({
            audio: {
              ...baseConfig,
              deviceId: { ideal: this.inputDeviceId },
            },
            video: false,
          });
        } catch {
          console.warn("[voice] Preferred input device unavailable, using fallback stream");
        }
      }
    }

    const fallbackConstraints = [
      { ...baseConfig, channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 } },
      { ...baseConfig },
      {
        noiseSuppression: baseConfig.noiseSuppression,
        autoGainControl: baseConfig.autoGainControl,
      },
      true,
    ];

    let lastErr = null;
    for (const audioConstraint of fallbackConstraints) {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: audioConstraint,
          video: false,
        });
      } catch (err) {
        lastErr = err;
        if (getErrName(err) === "NotReadableError") {
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
      }
    }

    throw lastErr || new Error("Could not access microphone");
  }

  async replaceAudioTrackInPeers(newAudioTrack: MediaStreamTrack | null) {
    if (!newAudioTrack) return;
    for (const peer of this.peers.values()) {
      if (peer && !peer.destroyed && peer._pc) {
        try {
          const senders = peer._pc.getSenders();
          const audioSender = senders.find((s) => s.track && s.track.kind === "audio");
          if (audioSender) {
            await audioSender.replaceTrack(newAudioTrack);
          }
        } catch (e) {
          console.warn("[voice] replaceAudioTrackInPeers error:", getErrMessage(e));
        }
      }
    }
  }

  createSilentAudioTrack() {
    return this.audioEngine.createSilentAudioTrack();
  }

  async reclaimMicrophone() {
    console.log("[voice] Intentando recuperar el hardware del micrófono...");
    try {
      await this._resolveValidDeviceId();
      await this._releaseMicForReacquire(150);
      const rawStream = await this._acquireRawMicStream(this.audioSettings);

      if (rawStream) {
        this._stopRawMicStream();
        this._rawMicStream = rawStream;

        const pipeline = await this.audioEngine.setupProcessedMicrophone(
          rawStream,
          this.localPeerId,
          this.audioSettings,
          this.muted,
        );
        const newAudioTrack = (pipeline as { track?: MediaStreamTrack } | null)?.track || rawStream.getAudioTracks()[0];
        if (newAudioTrack) {
          newAudioTrack.enabled = !this.muted;
          if (this.localStream) {
            const currentStream = this.localStream;
            currentStream.getAudioTracks().forEach((tr) => {
              if (tr !== newAudioTrack) {
                tr.enabled = false;
                tr.stop();
                try {
                  currentStream.removeTrack(tr);
                } catch {
                  // ignore track removal error
                }
              }
            });
            if (!currentStream.getAudioTracks().includes(newAudioTrack)) {
              currentStream.addTrack(newAudioTrack);
            }
          } else {
            this.localStream = pipeline?.stream || new MediaStream([newAudioTrack]);
          }

          await this.replaceAudioTrackInPeers(newAudioTrack);
          this.micHardwareError = false;
          this.micErrorMessage = null;
          this.micErrorName = null;
          console.log("[voice] Microfono recuperado con exito y aplicado a los peers");
          return true;
        }
      }
    } catch (err) {
      console.warn("[voice] Reclamo de micrófono fallido:", getErrMessage(err));
      this.micHardwareError = true;
      this.micErrorMessage = this._formatMicError(err);
      this.micErrorName = getErrName(err) || null;
    }
    return false;
  }

  async startMicrophone(
    options: { forceReclaim?: boolean; retryCount?: number } = {}
  ): Promise<MediaStream | null> {
    if (this.localStream && !options.forceReclaim) return this.localStream;

    if (options.forceReclaim) {
      this.stopLocalAudioTracks();
      this.localStream = null;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    let rawStream = null;

    await this._resolveValidDeviceId();
    await this._resolveValidOutputDeviceId();

    try {
      rawStream = await this._acquireRawMicStream(this.audioSettings);
      this.micHardwareError = false;
      this.micErrorMessage = null;
      this.micErrorName = null;
    } catch (err5) {
      console.error("[voice] Fallaron todas las etapas de captura multimedia de hardware:", err5);

      const retryDelays = [400, 900];
      const retryCount = options.retryCount || 0;
      if (getErrName(err5) === "NotReadableError" && retryCount < retryDelays.length) {
        await new Promise((resolve) => setTimeout(resolve, retryDelays[retryCount]));
        return this.startMicrophone({ ...options, retryCount: retryCount + 1 });
      }

      this.micHardwareError = true;
      const friendlyMsg = this._formatMicError(err5);
      this.micErrorMessage = friendlyMsg;
      this.micErrorName = getErrName(err5) || null;
      this.onError?.(err5);

      const silentTrack = this.createSilentAudioTrack();
      if (silentTrack) {
        this.localStream = new MediaStream([silentTrack]);
        this._flushPendingSignals();
        this._notifyConnectionStatus();
        return this.localStream;
      }
      throw err5;
    }

    this._stopRawMicStream();
    this._rawMicStream = rawStream;

    const pipeline = await this.audioEngine.setupProcessedMicrophone(
      rawStream,
      this.localPeerId,
      this.audioSettings,
      this.muted,
    );

    const processedStream = pipeline?.stream || rawStream;
    for (const track of processedStream.getAudioTracks()) {
      track.enabled = !this.muted;
    }

    this.localStream = processedStream;
    this._flushPendingSignals();
    this._notifyConnectionStatus();

    return this.localStream;
  }

  async applyDeviceSettings(newSettings: VoiceAudioSettings) {
    const oldSettings = { ...this.audioSettings };
    const prevInputDeviceId = this.inputDeviceId;
    this.audioSettings = { ...oldSettings, ...newSettings };
    this.audioEngine.audioSettings = this.audioSettings;
    this.audioEngine.applyAudioSettings?.(this.audioSettings);
    this.audioEngine.updateLocalMicSettings?.(this.audioSettings);

    const browserNsChanged =
      resolveBrowserNoiseSuppression(oldSettings) !==
      resolveBrowserNoiseSuppression(this.audioSettings);
    const browserAgcChanged =
      resolveBrowserAutoGainControl(oldSettings) !==
      resolveBrowserAutoGainControl(this.audioSettings);
    const hardwareFiltersChanged =
      browserNsChanged ||
      browserAgcChanged ||
      oldSettings.echoCancellation !== this.audioSettings.echoCancellation;

    if (newSettings.outputDeviceId !== undefined) {
      this.outputDeviceId = (newSettings.outputDeviceId && newSettings.outputDeviceId !== "default")
        ? newSettings.outputDeviceId
        : "";
      if (newSettings.outputDeviceLabel) {
        this.outputDeviceLabel = newSettings.outputDeviceLabel;
      }
    }
    if (newSettings.inputDeviceId !== undefined) {
      this.setInputDevice(newSettings.inputDeviceId, newSettings.inputDeviceLabel);
    }
    await this._resolveValidDeviceId();
    await this._resolveValidOutputDeviceId();

    if (newSettings.outputDeviceId !== undefined) {
      this.audioEngine.setOutputDevice(this.outputDeviceId);
    }

    const inputChanged =
      newSettings.inputDeviceId !== undefined &&
      this.inputDeviceId !== prevInputDeviceId;

    if (oldSettings.outputVolume !== newSettings.outputVolume) {
      for (const peerId of this.audioEngine.peerAudio.keys()) {
        this.setPeerVolume(peerId, this.getPeerVolume(peerId));
      }
    }

    if ((inputChanged || hardwareFiltersChanged) && this.localStream) {
      try {
        const oldTrack = this.localStream.getAudioTracks()[0];
        await this._releaseMicForReacquire(150);
        let rawStream;
        try {
          rawStream = await this._acquireRawMicStream(this.audioSettings);
        } catch (acquireErr) {
          if (getErrName(acquireErr) === "NotReadableError") {
            await new Promise((resolve) => setTimeout(resolve, 500));
            rawStream = await this._acquireRawMicStream(this.audioSettings);
          } else {
            throw acquireErr;
          }
        }

        this._stopRawMicStream();
        this._rawMicStream = rawStream;

        const pipeline = await this.audioEngine.setupProcessedMicrophone(
          rawStream,
          this.localPeerId,
          this.audioSettings,
          this.muted,
        );

        const newStream = pipeline?.stream || rawStream;
        const newTrack = (pipeline as { track?: MediaStreamTrack } | null)?.track || newStream.getAudioTracks()[0];
        if (newTrack) {
          newTrack.enabled = !this.muted;
        }

        const oldVideoTrack = this.localStream.getVideoTracks()[0];
        if (oldVideoTrack) {
          try {
            newStream.addTrack(oldVideoTrack);
          } catch {}
        }

        for (const peer of this.peers.values()) {
          if (peer && oldTrack && newTrack) {
            try {
              peer.replaceTrack(oldTrack, newTrack, this.localStream);
            } catch {}
          }
        }

        oldTrack?.stop();
        this.localStream = newStream;
      } catch (err) {
        console.error("[voice] Error al aplicar filtros en caliente:", err);
      }
    }
  }

  setMuted(muted: boolean) {
    this.muted = Boolean(muted);
    this.audioEngine.setLocalMicMuted?.(this.muted);
    if (!this.localStream) return;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !this.muted;
    }
  }

  setDeafened(deafened: boolean) {
    this.deafened = Boolean(deafened);
    const masterVolume = (this.audioSettings?.outputVolume ?? 100) / 100;
    for (const [peerId, entry] of this.audioEngine.peerAudio) {
      if (entry.gain) {
        entry.gain.gain.value = this.deafened
          ? 0
          : peerVolumeToGain(this.getPeerVolume(peerId)) * masterVolume;
      }
      if (entry.audio) entry.audio.muted = true;
    }
  }

  _isMemberInCurrentChannel(member: VoiceMemberLike | null | undefined): boolean {
    if (!member || member.channelId !== this.channelId) return false;
    if (member.roomCode && this.roomCode) {
      return String(member.roomCode).trim().toUpperCase() === this.roomCode;
    }
    return true;
  }

  _isPeerAlive(peer: NativePeerLike | undefined): boolean {
    if (!peer || peer.destroyed || !peer._pc) return false;
    const pc = peer._pc;
    return (
      pc.connectionState !== "failed" &&
      pc.connectionState !== "closed" &&
      pc.iceConnectionState !== "failed"
    );
  }

  _flushPendingSignals() {
    if (!this.localStream || this._pendingRemoteSignals.size === 0) return;
    const now = Date.now();
    for (const [fromPeerId, signals] of this._pendingRemoteSignals.entries()) {
      const validSignals = signals.filter((item) => now - item.at < 15000);
      if (validSignals.length > 0) {
        console.log(`[voice] ${validSignals.length} senales encoladas procesadas`);
        for (const item of validSignals) {
          this.handleSignal(fromPeerId, item.signal).catch((err) => {
            console.error(`[voice] Error processing buffered signal from ${fromPeerId}:`, err);
          });
        }
      }
    }
    this._pendingRemoteSignals.clear();
  }

  _isVideoShareStream(ownerId: string, remoteStream: MediaStream | null | undefined): boolean {
    if (!remoteStream) return false;
    if (remoteStream.getVideoTracks().length > 0) return true;
    const memberInfo = (this.voiceMembers as VoiceMemberLike[] | undefined)?.find((m) => m.peerId === ownerId);
    if (
      memberInfo?.videoStreamId &&
      remoteStream.id === memberInfo.videoStreamId &&
      remoteStream.id !== memberInfo.audioStreamId
    ) {
      return true;
    }
    return false;
  }

  _ensureRemoteAudio(ownerId: string, track: MediaStreamTrack, remoteStream: MediaStream) {
    if (track.kind !== "audio") return;

    // Do not route screen share audio tracks to the voice chat engine!
    // Screen share audio is played and controlled exclusively by StreamDisplay.
    if (this._isVideoShareStream(ownerId, remoteStream)) {
      return;
    }

    // Gather live microphone audio tracks from this peer's RTCPeerConnection receivers
    const peer = this.peers.get(ownerId);
    let voiceAudioTracks: MediaStreamTrack[] = [];
    if (peer && peer._pc) {
      const videoStream = this._remoteVideoStreams.get(ownerId);
      const screenAudioTracks = videoStream ? videoStream.getAudioTracks() : [];

      voiceAudioTracks = peer._pc
        .getReceivers()
        .map((r) => r.track)
        .filter((t) => {
          if (!t || t.kind !== "audio" || t.readyState !== "live") return false;
          if (screenAudioTracks.includes(t)) return false;
          return true;
        });
    }
    if (voiceAudioTracks.length === 0 && track.readyState === "live") {
      voiceAudioTracks = [track];
    }

    const currentEntry = this.audioEngine.peerAudio.get(ownerId);
    const existingTracks = currentEntry?.stream?.getAudioTracks?.() || [];
    const isNewTrack = voiceAudioTracks.some((t) => !existingTracks.includes(t));
    const allEnded = existingTracks.length > 0 && existingTracks.every((t) => t.readyState === "ended");

    if (!currentEntry || allEnded || isNewTrack) {
      console.log(`[voice] Audio remoto de voz acoplado para ${ownerId} (${voiceAudioTracks.length} tracks, trigger=${track.id})`);
      const combinedStream = new MediaStream(voiceAudioTracks);
      this.audioEngine.attachRemoteAudio({
        peerId: ownerId,
        stream: combinedStream,
        volumeValue: this.getPeerVolume(ownerId),
        deafened: this.deafened,
        peersMap: this.peers,
      });
    }
  }

  shouldInitiate(remotePeerId: string): boolean {
    if (!this.localPeerId || !remotePeerId) return false;
    return this.localPeerId < remotePeerId;
  }

  _createNativePeer(
    remotePeerId: string,
    initiator: boolean | undefined,
    iceServers: RTCIceServer[],
    isLan = false,
    iceTransportPolicy: RTCIceTransportPolicy = "all"
  ): NativePeerLike {
    const peerCount = Math.max(2, this.peers.size + 1);
    return createNativePeer({
      localPeerId: this.localPeerId,
      remotePeerId,
      initiator,
      iceServers,
      iceTransportPolicy,
      isLan,
      peerCount,
      lanPeerIPs: this.lanPeerIPs,
      sameHostPeers: this.sameHostPeers,
      getLanPeerIPs: () => this.lanPeerIPs,
      getSameHostPeers: () => this.sameHostPeers,
      onRemoteVideoUpdate: (pId, st) => {
        if (st) {
          this._remoteVideoStreams.set(pId, st);
        } else {
          this._remoteVideoStreams.delete(pId);
        }
      },
    }) as unknown as NativePeerLike;
  }

  async connectToPeer(remotePeerId: string, { initiator }: { initiator?: boolean } = {}) {
    if (!remotePeerId || remotePeerId === this.localPeerId) return;

    const existing = this.peers.get(remotePeerId);
    if (existing) {
      if (this._isPeerAlive(existing)) {
        return;
      }
      this.disconnectPeer(remotePeerId, true);
    }

    if (this.networkTopology === "sfu") {
      if (!this.isLocalHost && remotePeerId !== this.sfuHostId) {
        return;
      }
    }

    if (!this.localStream) return;

    const alwaysRelay = Boolean(this.options.alwaysRelay);
    let customizedIceServers =
      this.options.iceServers && this.options.iceServers.length > 0
        ? this.options.iceServers
        : DEFAULT_ICE_SERVERS;

    if (!hasTurnServer(customizedIceServers)) {
      console.warn(
        "[voice] Custom iceServers lack TURN; appending default TURN relays",
      );
      customizedIceServers = [...customizedIceServers, ...DEFAULT_TURN_SERVERS];
    }

    const serial = (this._peerSerialCounters.get(remotePeerId) || 0) + 1;
    this._peerSerialCounters.set(remotePeerId, serial);
    console.log(`[voice] Peer creado con ${remotePeerId} (initiator=${Boolean(initiator)}, pcSerial=${serial}, alwaysRelay=${alwaysRelay})`);

    const isLan = alwaysRelay ? false : this.lanPeerIPs.has(remotePeerId);
    const iceTransportPolicy: RTCIceTransportPolicy = alwaysRelay ? "relay" : "all";
    const peer = this._createNativePeer(
      remotePeerId,
      initiator,
      customizedIceServers,
      isLan,
      iceTransportPolicy,
    );
    peer._pcSerial = serial;
    this.peers.set(remotePeerId, peer);
    this._notifyConnectionStatus();

    if (this._negotiationWatchdogs.has(remotePeerId)) {
      clearTimeout(this._negotiationWatchdogs.get(remotePeerId));
      this._negotiationWatchdogs.delete(remotePeerId);
    }
    const watchdogTimer = setTimeout(() => {
      this._negotiationWatchdogs.delete(remotePeerId);
      const currentPeer = this.peers.get(remotePeerId);
      const connState = currentPeer?._pc?.connectionState;
      if (currentPeer === peer && connState !== "connected") {
        console.warn(`[voice] Negotiation watchdog: recreando conexion con ${remotePeerId} (estado: ${connState})`);
        this.disconnectPeer(remotePeerId, true);
        this.attemptReconnection(remotePeerId);
      }
    }, 25000);
    this._negotiationWatchdogs.set(remotePeerId, watchdogTimer);

    if (this.localStream) {
      const localStream = this.localStream;
      const audioTracks = localStream.getAudioTracks();
      audioTracks.forEach((track) => {
        peer.addTrack(track, localStream);
      });

      const liveVideoTrack = this.localVideoStream?.getVideoTracks()[0];
      if (liveVideoTrack && liveVideoTrack.readyState === "live") {
        peer.addTrack(liveVideoTrack, this.localVideoStream || localStream);
      }

      const liveScreenAudioTrack = this._processedScreenAudio?.track || this.localVideoStream?.getAudioTracks()[0];
      if (liveScreenAudioTrack && liveScreenAudioTrack.readyState === "live") {
        peer.addTrack(liveScreenAudioTrack, this.localVideoStream || localStream);
      }
    }

    peer.on("signal", (signal) => {
      this.onSignalOut(remotePeerId, this.channelId, signal);
    });

    peer.on("connect", () => {
      if (this._negotiationWatchdogs.has(remotePeerId)) {
        clearTimeout(this._negotiationWatchdogs.get(remotePeerId));
        this._negotiationWatchdogs.delete(remotePeerId);
      }
      this.reconnectAttempts.delete(remotePeerId);
      this._hasEverConnectedPeer = true;
      this._notifyConnectionStatus();
      const amigoConectado = this.peerIdentities[remotePeerId] || {
        nickname: "Usuario",
      };

      const timeSinceLocalJoin = Date.now() - (this._voiceJoinedAt || 0);
      if (timeSinceLocalJoin > 4000 && !this._notifiedPeerJoins.has(remotePeerId)) {
        this._notifiedPeerJoins.add(remotePeerId);
        notificationManager.trigger("USER_JOIN_VOICE", {
          nickname: amigoConectado.nickname,
        });
      }

      // If we are Host, inject forwarded tracks from other peers
      if (this.isLocalHost) {
        for (const [otherPeerId, tracks] of this.sfuRouter._forwardedTracks.entries()) {
          if (otherPeerId !== remotePeerId) {
            for (const { track, stream } of tracks) {
              try {
                peer.addTrack(track, stream);
              } catch {}
            }
          }
        }
      }
    });

    peer.on("stream", (rawRemoteStream) => {
      const remoteStream = rawRemoteStream as MediaStream;
      this.audioEngine.ensureContext();
      let ownerId = remotePeerId;
      if (this.networkTopology === "sfu" && !this.isLocalHost) {
        const resolvedId = this.sfuRouter.resolvePeerIdFromStreamId(remoteStream.id);
        if (resolvedId) {
          ownerId = resolvedId;
        } else {
          this.sfuRouter.registerPendingSfuStream(remoteStream, remotePeerId);
          return;
        }
      }
      if (remoteStream.getVideoTracks().length > 0) {
        this._remoteVideoStreams.set(ownerId, remoteStream);
      }
      if (remoteStream.getAudioTracks().length > 0 && remoteStream.getVideoTracks().length === 0) {
        if (!this.audioEngine.peerAudio.has(ownerId)) {
          this.audioEngine.attachRemoteAudio({
            peerId: ownerId,
            stream: remoteStream,
            volumeValue: this.getPeerVolume(ownerId),
            deafened: this.deafened,
            peersMap: this.peers,
          });
        }
      }
      this.onRemoteStream?.(ownerId, remoteStream);
    });

    peer.on("track", (rawTrack, rawRemoteStream) => {
      const track = rawTrack as MediaStreamTrack;
      const remoteStream = rawRemoteStream as MediaStream;
      this.audioEngine.ensureContext();

      let ownerId = remotePeerId;
      if (this.networkTopology === "sfu" && !this.isLocalHost) {
        const resolvedId = this.sfuRouter.resolvePeerIdFromStreamId(remoteStream.id);
        if (resolvedId) {
          ownerId = resolvedId;
        } else {
          this.sfuRouter.registerPendingSfuStream(remoteStream, remotePeerId);
          return;
        }
      }

      if (this.isLocalHost) {
        this.sfuRouter.forwardTrackToPeers(track, remoteStream, remotePeerId);
      }

      this._ensureRemoteAudio(ownerId, track, remoteStream);

      if (track.kind === "audio" && !this._isVideoShareStream(ownerId, remoteStream)) {
        const entry = this.audioEngine.peerAudio.get(ownerId);
        if (entry) {
          entry.stream = remoteStream;
        }
      }

      if (track.kind === "video") {
        this._remoteVideoStreams.set(ownerId, remoteStream);
        const videoAudioTracks = remoteStream?.getAudioTracks?.() || [];
        const voiceEntry = this.audioEngine.peerAudio.get(ownerId);
        if (voiceEntry?.stream && videoAudioTracks.length > 0) {
          const currentVoiceTracks = voiceEntry.stream.getAudioTracks();
          if (currentVoiceTracks.some((vt) => videoAudioTracks.includes(vt))) {
            const cleanVoiceTracks = currentVoiceTracks.filter((vt) => !videoAudioTracks.includes(vt));
            if (cleanVoiceTracks.length > 0) {
              this.audioEngine.attachRemoteAudio({
                peerId: ownerId,
                stream: new MediaStream(cleanVoiceTracks),
                volumeValue: this.getPeerVolume(ownerId),
                deafened: this.deafened,
                peersMap: this.peers,
              });
            }
          }
        }
        window.dispatchEvent(
          new CustomEvent("peer-video-update", {
            detail: { peerId: ownerId, stream: remoteStream },
          }),
        );
      }
    });

    peer.on("track-unmuted", (rawTrack, rawRemoteStream) => {
      const track = rawTrack as MediaStreamTrack;
      const remoteStream = rawRemoteStream as MediaStream;
      let ownerId = remotePeerId;
      if (this.networkTopology === "sfu" && !this.isLocalHost) {
        const resolvedId = this.sfuRouter.resolvePeerIdFromStreamId(remoteStream.id);
        if (resolvedId) ownerId = resolvedId;
      }

      this._ensureRemoteAudio(ownerId, track, remoteStream);
    });

    peer.on("connection-state", () => {
      this._notifyConnectionStatus();
    });

    peer.on("error", (err) => {
      const nickname = this.peerIdentities[remotePeerId]?.nickname || remotePeerId;
      this.onError?.(new Error(`WebRTC connection failed with ${nickname}: ${getErrMessage(err)}`));
      this.disconnectPeer(remotePeerId);
      this._notifyConnectionStatus();
      this.attemptReconnection(remotePeerId);
    });

    peer.on("close", () => {
      this.disconnectPeer(remotePeerId);
      this._notifyConnectionStatus();
      this.attemptReconnection(remotePeerId);
    });

    const buffered = this._pendingRemoteSignals.get(remotePeerId);
    if (buffered && buffered.length > 0) {
      this._pendingRemoteSignals.delete(remotePeerId);
      const now = Date.now();
      for (const item of buffered) {
        if (now - item.at < 15000) {
          try {
            peer.signal(item.signal);
          } catch (err) {
            console.warn(`[voice] Error flushing buffered signal for ${remotePeerId}:`, getErrMessage(err));
          }
        }
      }
    }
  }

  async onRemoteJoinedVoice(peerId: string) {
    if (!peerId || peerId === this.localPeerId) return;
    const existing = this.peers.get(peerId);
    if (this._isPeerAlive(existing)) {
      console.log(`[voice] onRemoteJoinedVoice: conexion viva con ${peerId} (${existing?._pc?.connectionState}), se conserva`);
      return;
    }
    if (existing) this.disconnectPeer(peerId, true);
    const initiator = this.shouldInitiate(peerId);
    await this.connectToPeer(peerId, { initiator });
  }

  onRemoteLeftVoice(peerId: string) {
    this._notifiedPeerJoins.delete(peerId);
    this.reconnectAttempts.delete(peerId);
    this.disconnectPeer(peerId);
  }

  attemptReconnection(remotePeerId: string) {
    if (!this.localStream || !this.channelId) return;

    const isStillInChannel = this.voiceMembers?.some(
      (m) => m.peerId === remotePeerId && this._isMemberInCurrentChannel(m),
    );
    if (!isStillInChannel) return;

    const attempts = this.reconnectAttempts.get(remotePeerId) || 0;
    if (attempts >= 3) return;

    this.reconnectAttempts.set(remotePeerId, attempts + 1);

    setTimeout(async () => {
      const stillInChannel = this.voiceMembers?.some(
        (m) => m.peerId === remotePeerId && this._isMemberInCurrentChannel(m),
      );
      if (stillInChannel && !this.peers.has(remotePeerId) && this.localStream) {
        const initiator = this.shouldInitiate(remotePeerId);
        await this.connectToPeer(remotePeerId, { initiator });
      }
    }, 2000);
  }

  async handleSignal(fromPeerId: string, signal: unknown) {
    if (!fromPeerId || fromPeerId === this.localPeerId) return;

    if (!this.localStream) {
      console.log(`[voice] Senal encolada de ${fromPeerId} (motivo: sin microfono)`);
      const queue = this._pendingRemoteSignals.get(fromPeerId) ?? [];
      if (queue.length < 50) {
        queue.push({ signal, at: Date.now() });
      }
      this._pendingRemoteSignals.set(fromPeerId, queue);
      return;
    }

    let peer = this.peers.get(fromPeerId);
    const isOffer = (signal as { type?: string } | null)?.type === "offer";

    const isDead = !this._isPeerAlive(peer);
    const isDisconnectedOffer = isOffer && peer && peer._pc?.connectionState === "disconnected";

    if (isDead || isDisconnectedOffer) {
      if (!isOffer) {
        const now = Date.now();
        const queue = (this._pendingRemoteSignals.get(fromPeerId) ?? []).filter(
          (item) => now - item.at < 15000
        );
        if (queue.length < 50) {
          queue.push({ signal, at: now });
        }
        this._pendingRemoteSignals.set(fromPeerId, queue);
        return;
      }
      if (peer) this.disconnectPeer(fromPeerId, true);
      await this.connectToPeer(fromPeerId, { initiator: false });
      peer = this.peers.get(fromPeerId);
    }
    if (!peer) return;

    try {
      peer.signal(signal);
    } catch (err) {
      console.error("[voice] signal error", getErrMessage(err));
      this.disconnectPeer(fromPeerId, true);
    }
  }

  disconnectPeer(peerId: string, silent = false) {
    if (this._negotiationWatchdogs.has(peerId)) {
      clearTimeout(this._negotiationWatchdogs.get(peerId));
      this._negotiationWatchdogs.delete(peerId);
    }
    this._pendingRemoteSignals.delete(peerId);

    const peer = this.peers.get(peerId);
    if (peer) {
      if (!silent) {
        this._notifiedPeerJoins.delete(peerId);
        const amigoDesconectado = this.peerIdentities[peerId] || {
          nickname: `Usuario`,
        };
        notificationManager.trigger("USER_LEFT_VOICE", {
          nickname: amigoDesconectado.nickname,
        });
      }

      try {
        peer.removeAllListeners?.();
        peer._pc?.close();
        peer.destroy();
      } catch (err) {
        console.warn(`[voice] Error menor al destruir peer ${peerId}:`, getErrMessage(err));
      }
      this.peers.delete(peerId);
    }

    if (this.isLocalHost) {
      this.sfuRouter.cleanupForwardedTracksOfPeer(peerId);
    }

    this._remoteVideoStreams.delete(peerId);
    this.statsMonitor.removePeer(peerId);
    this.audioEngine.disposePeerAudio(peerId);
    this._notifyConnectionStatus();
  }

  getAdaptiveVideoBitrate(isRealStream = true) {
    return getAdaptiveVideoBitrate(this.peers.size, isRealStream);
  }

  _cleanupProcessedScreenAudio() {
    if (this._processedScreenAudio) {
      try {
        this._processedScreenAudio.cleanup?.();
      } catch {}
      this._processedScreenAudio = null;
    }
  }

  async setLocalVideoStream(
    videoStream: MediaStream | null,
    streamOptions: { gameMode?: boolean; [key: string]: unknown } = {}
  ) {
    const sessionId = ++this._screenAudioSessionId;
    this.localVideoStream = videoStream;
    this.streamOptions = streamOptions;
    const isGameMode = Boolean(streamOptions?.gameMode);

    const videoTrack = videoStream ? videoStream.getVideoTracks()[0] : null;
    if (videoTrack) {
      videoTrack.enabled = true;
      videoTrack.contentHint = isGameMode ? "motion" : "text";
    }

    const rawScreenAudioTrack = videoStream ? videoStream.getAudioTracks()[0] : null;
    if (rawScreenAudioTrack) {
      rawScreenAudioTrack.enabled = true;
      rawScreenAudioTrack.contentHint = "music";
    } else {
      this._cleanupProcessedScreenAudio();
    }

    const audioId = this.localStream ? this.localStream.id : null;
    const videoId = videoStream ? videoStream.id : null;
    let downlinkSpeed = 10;
    const navConn = (navigator as Navigator & { connection?: { downlink?: number } }).connection;
    if (navConn && typeof navConn.downlink === "number") {
      downlinkSpeed = navConn.downlink;
    }
    window.electronAPI?.updateVoiceStreamIds?.(audioId, videoId, downlinkSpeed);

    // Prepare AEC-cleaned screen audio track BEFORE syncing tracks across peers
    // so both video and filtered audio are ready simultaneously without renegotiation races
    let screenAudioTrack = null;
    if (rawScreenAudioTrack) {
      if (this._processedScreenAudio?.rawTrackId === rawScreenAudioTrack.id) {
        screenAudioTrack = this._processedScreenAudio.track;
      } else {
        this._cleanupProcessedScreenAudio();
        const processed = await this.audioEngine.createCleanScreenAudioTrack(rawScreenAudioTrack);
        if (this._screenAudioSessionId !== sessionId || this.localVideoStream !== videoStream) {
          processed?.cleanup?.();
          return;
        }
        if (processed?.track) {
          this._processedScreenAudio = {
            rawTrackId: rawScreenAudioTrack.id,
            track: processed.track,
            cleanup: processed.cleanup,
          };
          screenAudioTrack = processed.track;
        } else {
          screenAudioTrack = rawScreenAudioTrack;
        }
      }
    }

    const micTrack = this.localStream?.getAudioTracks()[0];
    const forwardedTrackSet = new Set();
    if (this.sfuRouter?._forwardedTracks) {
      for (const items of this.sfuRouter._forwardedTracks.values()) {
        for (const item of items) {
          if (item?.track) forwardedTrackSet.add(item.track);
        }
      }
    }

    // Sync video track and cleaned screen audio track together across connected peers
    for (const [peerId, peer] of this.peers.entries()) {
      if (!peer || peer.destroyed || !peer._pc) continue;
      peer.isGameMode = isGameMode;

      const senders = peer._pc.getSenders() || [];
      let existingVideoSender = null;
      let existingScreenAudioSender = null;
      for (const s of senders) {
        const track = s.track;
        if (!track || forwardedTrackSet.has(track)) continue;
        if (!existingVideoSender && (track.kind === "video" || (videoTrack && track === videoTrack))) {
          existingVideoSender = s;
        } else if (!existingScreenAudioSender && track.kind === "audio" && track !== micTrack) {
          existingScreenAudioSender = s;
        }
        if (existingVideoSender && existingScreenAudioSender) break;
      }

      try {
        if (videoTrack) {
          if (existingVideoSender) {
            existingVideoSender.replaceTrack(videoTrack);
          } else if (videoStream) {
            peer.addTrack(videoTrack, videoStream);
          }

          try {
            const sender = existingVideoSender || peer._pc.getSenders().find((s) => s.track === videoTrack);
            if (sender) {
              const params = sender.getParameters();
              if (params && params.encodings && params.encodings.length > 0) {
                const baseBitrate = this.getAdaptiveVideoBitrate(true);
                const targetBitrate = isGameMode
                  ? Math.min(6000000, Math.round(baseBitrate * 1.5))
                  : baseBitrate;
                params.encodings[0].active = true;
                params.encodings[0].maxBitrate = targetBitrate;
                params.encodings[0].maxFramerate = isGameMode ? 60 : 30;
                sender.setParameters(params);
              }
            }
          } catch {}
        } else if (existingVideoSender && existingVideoSender.track && videoStream) {
          peer.removeTrack(existingVideoSender.track, videoStream);
        }
      } catch (err) {
        console.warn(`[voice mesh] Error video sync with ${peerId}:`, getErrMessage(err));
      }

      try {
        if (screenAudioTrack) {
          if (existingScreenAudioSender) {
            existingScreenAudioSender.replaceTrack(screenAudioTrack);
          } else if (videoStream) {
            peer.addTrack(screenAudioTrack, videoStream);
          }
        } else if (existingScreenAudioSender && existingScreenAudioSender.track && videoStream) {
          peer.removeTrack(existingScreenAudioSender.track, videoStream);
        }
      } catch (err) {
        console.warn(`[voice mesh] Error screen audio sync with ${peerId}:`, getErrMessage(err));
      }
    }
  }

  getRemoteStream(peerId: string): MediaStream | null {
    if (!peerId) return null;
    const peer = this.peers.get(peerId);
    if (peer && peer._pc) {
      try {
        const receivers = peer._pc.getReceivers() || [];
        const videoTrack = receivers.map((r) => r.track).find((t) => t && t.kind === "video" && t.readyState === "live" && !t.muted);
        if (videoTrack) {
          videoTrack.enabled = true;
          const voiceTracks = this.audioEngine.peerAudio.get(peerId)?.stream?.getAudioTracks() || [];
          const screenAudioTracks = receivers
            .map((r) => r.track)
            .filter((t) => t && t.kind === "audio" && t.readyState === "live" && !voiceTracks.includes(t));

          const cached = this._remoteVideoStreams.get(peerId);
          if (cached && cached.getVideoTracks().includes(videoTrack)) {
            const cachedAudioTracks = cached.getAudioTracks();
            const audioMatches =
              cachedAudioTracks.length === screenAudioTracks.length &&
              screenAudioTracks.every((t) => cachedAudioTracks.includes(t));
            if (audioMatches) {
              return cached;
            }
          }

          const tracks = [videoTrack, ...screenAudioTracks];
          const liveStream = new MediaStream(tracks);
          this._remoteVideoStreams.set(peerId, liveStream);

          if (!videoTrack.onunmute) {
            videoTrack.onunmute = () => {
              window.dispatchEvent(
                new CustomEvent("peer-video-update", {
                  detail: { peerId, stream: liveStream },
                }),
              );
            };
          }

          return liveStream;
        }
      } catch {}
    }
    const cached = this._remoteVideoStreams.get(peerId);
    if (cached && cached.getVideoTracks().some((t) => t.readyState === "live" && !t.muted)) {
      return cached;
    }
    return this.audioEngine.peerAudio.get(peerId)?.stream || null;
  }

  getVoiceConnectionStatus() {
    if (!this.localStream) return this._hasEverConnectedPeer ? "reconnecting" : "connecting";
    const remoteMembers = (this.voiceMembers || []).filter(
      (m) => m && m.peerId && m.peerId !== this.localPeerId && this._isMemberInCurrentChannel(m),
    );
    const pendingState = this._hasEverConnectedPeer ? "reconnecting" : "connecting";
    const isConnectedPeer = (peerId: string) => {
      const peer = this.peers.get(peerId);
      return Boolean(peer && !peer.destroyed && peer._pc?.connectionState === "connected");
    };
    if (this.networkTopology === "sfu" && !this.isLocalHost) {
      if (remoteMembers.length === 0) return "connected";
      if (!this.sfuHostId) return pendingState;
      const connected = isConnectedPeer(this.sfuHostId);
      if (connected) {
        this._hasEverConnectedPeer = true;
        return "connected";
      }
      return pendingState;
    }
    if (remoteMembers.length === 0) return "connected";
    const anyConnected = remoteMembers.some((m) => isConnectedPeer(m.peerId));
    if (anyConnected) {
      this._hasEverConnectedPeer = true;
      return "connected";
    }
    return pendingState;
  }

  forceIceRestart() {
    let restarted = 0;
    for (const [peerId, peer] of this.peers.entries()) {
      if (!peer || peer.destroyed || !peer._pc) {
        this.disconnectPeer(peerId, true);
        this.attemptReconnection(peerId);
        restarted++;
        continue;
      }
      const state = peer._pc.connectionState;
      if (state === "failed" || state === "closed") {
        this.disconnectPeer(peerId, true);
        this.attemptReconnection(peerId);
        restarted++;
      } else {
        try {
          peer._pc.restartIce?.();
          restarted++;
        } catch (err) {
          console.warn(`[voice] restartIce error for ${peerId}:`, getErrMessage(err));
        }
      }
    }
    this._notifyConnectionStatus();
    return restarted;
  }

  _notifyConnectionStatus() {
    this.options.onConnectionStatusChange?.(this.getVoiceConnectionStatus());
  }

  setTopology(topology: "mesh" | "sfu", sfuHostId: string | null) {
    this.sfuRouter.setTopology(topology, sfuHostId, (peerId: string, silent?: boolean) =>
      this.disconnectPeer(peerId, silent)
    );
    this._notifyConnectionStatus();
  }

  updatePeerIdentities(members: VoiceMemberLike[]) {
    this.voiceMembers = Array.isArray(members) ? members : [];
    this.sfuRouter.updateMembers(members);

    for (const member of members) {
      if (member.isSelf) continue;
      const entry = this.audioEngine.peerAudio.get(member.peerId);
      if (entry) {
        const shouldMute = Boolean(member.muted) || Boolean(member.deafened) || this.deafened;
        if (entry.audio) {
          entry.audio.muted = shouldMute;
        }
        if (entry.stream) {
          entry.stream.getAudioTracks().forEach((track) => {
            if (track.enabled === shouldMute) {
              track.enabled = !shouldMute;
            }
          });
        }
      }
    }

    const currentPeerCount = this.peers.size;
    if (currentPeerCount !== this._lastBitrateUpdatePeerCount) {
      this._lastBitrateUpdatePeerCount = currentPeerCount;
      const hasRealVideo = Boolean(this.localVideoStream && this.localVideoStream.getVideoTracks().some((t) => t.enabled));
      const targetBitrate = this.getAdaptiveVideoBitrate(hasRealVideo);

      for (const [peerId, peer] of this.peers.entries()) {
        if (!peer || peer.destroyed) continue;
        peer.peerCount = currentPeerCount + 1;
        try {
          const senders = peer._pc?.getSenders() || [];
          const existingVideoSender = senders.find((s) => s.track?.kind === "video");
          if (existingVideoSender) {
            const params = existingVideoSender.getParameters();
            if (params && params.encodings && params.encodings.length > 0) {
              params.encodings[0].maxBitrate = targetBitrate;
              existingVideoSender.setParameters(params);
            }
          }
        } catch {}
      }
    }

    this._notifyConnectionStatus();
  }

  destroy() {
    console.log("[Voice Hardware] Iniciando purga total de la sesión de voz...");
    this._notifiedPeerJoins?.clear();

    this.statsMonitor.stop();
    window.removeEventListener("online", this.handleOnline);
    if (this._unlockAudio) {
      window.removeEventListener("click", this._unlockAudio);
      window.removeEventListener("keydown", this._unlockAudio);
    }

    for (const timer of this._negotiationWatchdogs.values()) {
      clearTimeout(timer);
    }
    this._negotiationWatchdogs.clear();
    this._pendingRemoteSignals.clear();

    for (const peerId of [...this.peers.keys()]) {
      this.disconnectPeer(peerId, true);
    }

    this._stopRawMicStream();

    if (this.localStream) {
      try {
        this.localStream.getTracks().forEach((track) => {
          track.enabled = false;
          track.stop();
        });
      } catch {}
      this.localStream = null;
    }

    this._screenAudioSessionId++;
    this._cleanupProcessedScreenAudio();

    if (this.localVideoStream) {
      try {
        this.localVideoStream.getTracks().forEach((track) => {
          track.enabled = false;
          track.stop();
        });
      } catch {}
      this.localVideoStream = null;
    }

    this.audioEngine.destroy();
    this.sfuRouter.destroy();
    this._remoteVideoStreams.clear();

    console.log("[Voice Hardware] Manager destruido por completo y recursos devueltos al sistema.");
  }
}

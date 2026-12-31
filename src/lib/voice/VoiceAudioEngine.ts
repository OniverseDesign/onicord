/**
 * VoiceAudioEngine.ts
 * Web Audio API processing: VAD (Voice Activity Detection), GainNodes, and HTMLAudioElements.
 */

import { peerVolumeToGain } from "../audioSettings";
import {
  createMicProcessingPipeline,
  preloadMicProcessorWorklet,
} from "./micProcessorPipeline";

type SinkableAudioContext = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

type SinkableHTMLAudioElement = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
  playsInline?: boolean;
};

interface AudioSettingsLike {
  outputVolume?: number;
  dynamicsCompression?: boolean;
  autoDucking?: boolean;
  autoDuckingAmount?: number;
  autoVad?: boolean;
  vadThreshold?: number;
  [key: string]: unknown;
}

interface MicPipelineLike {
  stream: MediaStream;
  usesWorklet: boolean;
  cleanup: () => void;
  updateSettings: (settings: AudioSettingsLike) => void;
  setMuted: (muted: boolean) => void;
}

interface PeerAudioEntry {
  source: MediaStreamAudioSourceNode | null;
  sources: MediaStreamAudioSourceNode[];
  gain: GainNode;
  analyser: AnalyserNode;
  audio?: SinkableHTMLAudioElement;
  dummyAudio?: HTMLAudioElement;
  keepAliveAudio: HTMLAudioElement;
  stream: MediaStream;
  isSpeaking: boolean;
  startTimeoutId: ReturnType<typeof setTimeout> | null;
  rafId: number | null;
  getRafId: () => number | null;
  cancelRaf: () => void;
}

interface AttachRemoteAudioParams {
  peerId: string;
  stream: MediaStream | { stream?: MediaStream } | null | undefined;
  retryCount?: number;
  volumeValue?: number;
  deafened?: boolean;
  peersMap?: Map<string, unknown> | null;
}

interface VoiceAudioEngineOptions {
  outputDeviceId?: string;
  audioSettings?: AudioSettingsLike;
}

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
  }
}

export class VoiceAudioEngine {
  outputDeviceId: string;
  audioSettings: AudioSettingsLike;
  audioContext: SinkableAudioContext | null;
  peerAudio: Map<string, PeerAudioEntry>;
  localVoiceSource: MediaStreamAudioSourceNode | null;
  localVoiceAnimationFrame: number | null;
  localMicPipeline: MicPipelineLike | null;
  localPeerId: string | null;
  masterBus: GainNode | null;
  masterGain: GainNode | null;
  masterCompressor: DynamicsCompressorNode | null;
  masterOutputNode: GainNode | null;
  _aecWorkletPromise: Promise<boolean> | null;
  _silentOsc: OscillatorNode | null;
  _silentGain: GainNode | null;
  activeSpeakers: Set<string>;

  constructor({ outputDeviceId = "", audioSettings = {} }: VoiceAudioEngineOptions = {}) {
    this.outputDeviceId = this._normalizeDeviceId(outputDeviceId);
    this.audioSettings = audioSettings;
    this.audioContext = null;
    this.peerAudio = new Map();
    this.localVoiceSource = null;
    this.localVoiceAnimationFrame = null;
    this.localMicPipeline = null;
    this.localPeerId = null;

    // Master Audio Bus (Gain + DynamicsCompressor Anti-Clipping Limiter)
    this.masterBus = null;
    this.masterGain = null;
    this.masterCompressor = null;
    this.masterOutputNode = null;
    this._aecWorkletPromise = null;
    this._silentOsc = null;
    this._silentGain = null;

    // Auto-Ducking state
    this.activeSpeakers = new Set();
  }

  _normalizeDeviceId(id: string | null | undefined): string {
    if (!id || id === "default") return "";
    return id;
  }

  ensureContext(): SinkableAudioContext {
    if (!this.audioContext) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext!;
      try {
        this.audioContext = new AudioCtx({ sampleRate: 48000 });
      } catch {
        this.audioContext = new AudioCtx();
      }
    }

    if (this.audioContext.state === "suspended") {
      this.audioContext
        .resume()
        .then(() => console.log("[Voice AudioContext] Successfully awakened from P2P Core!"))
        .catch((err: unknown) =>
          console.warn("[Voice AudioContext] Error al despertar:", err instanceof Error ? err.message : String(err))
        );
    }
    this.ensureMasterBus(this.audioContext);
    return this.audioContext;
  }

  ensureMasterBus(ctx: SinkableAudioContext | null): GainNode | null {
    if (!this.masterBus && ctx) {
      this.masterGain = ctx.createGain();
      const masterVol = (this.audioSettings?.outputVolume ?? 100) / 100;
      this.masterGain.gain.setValueAtTime(masterVol, ctx.currentTime);

      this.masterCompressor = ctx.createDynamicsCompressor();
      // Transparent anti-clipping limiter settings
      this.masterCompressor.threshold.setValueAtTime(-1.5, ctx.currentTime);
      this.masterCompressor.knee.setValueAtTime(2.0, ctx.currentTime);
      this.masterCompressor.ratio.setValueAtTime(12.0, ctx.currentTime);
      this.masterCompressor.attack.setValueAtTime(0.002, ctx.currentTime);
      this.masterCompressor.release.setValueAtTime(0.05, ctx.currentTime);

      this.masterOutputNode = ctx.createGain();
      this.masterOutputNode.gain.setValueAtTime(1.0, ctx.currentTime);
      this.masterOutputNode.connect(ctx.destination);

      this.updateMasterRouting();
      this.masterBus = this.masterGain;
      this._preloadAecWorklet(ctx);
      preloadMicProcessorWorklet(ctx);
    }
    return this.masterBus;
  }

  _preloadAecWorklet(ctx: SinkableAudioContext | null): Promise<boolean> {
    if (!ctx?.audioWorklet) return Promise.resolve(false);
    if (!this._aecWorkletPromise) {
      const workletUrl = new URL("./worklets/loopback-aec-worklet.js", window.location.href).href;
      this._aecWorkletPromise = ctx.audioWorklet
        .addModule(workletUrl)
        .then(() => true)
        .catch((err: unknown) => {
          console.warn("[VoiceAudioEngine] AEC Worklet preload skipped:", err instanceof Error ? err.message : String(err));
          this._aecWorkletPromise = null;
          return false;
        });
    }
    return this._aecWorkletPromise;
  }

  async createCleanScreenAudioTrack(
    rawAudioTrack: MediaStreamTrack | null | undefined
  ): Promise<{ track: MediaStreamTrack; cleanup: () => void } | null> {
    if (!rawAudioTrack) return null;
    try {
      const ctx = this.ensureContext();
      if (ctx.state === "suspended") {
        await ctx.resume().catch(() => {});
      }
      const ready = await this._preloadAecWorklet(ctx);
      if (!ready || !this.masterOutputNode) {
        return { track: rawAudioTrack, cleanup: () => {} };
      }

      const captureStream = new MediaStream([rawAudioTrack]);

      // Chromium stream keep-alive: ensures desktop loopback frames stay actively pumped to AudioWorklet
      const keepAliveAudio = document.createElement("audio") as SinkableHTMLAudioElement;
      keepAliveAudio.autoplay = true;
      keepAliveAudio.playsInline = true;
      keepAliveAudio.muted = true;
      keepAliveAudio.style.display = "none";
      keepAliveAudio.srcObject = captureStream;
      document.body.appendChild(keepAliveAudio);
      keepAliveAudio.play().catch(() => {});

      const captureSource = ctx.createMediaStreamSource(captureStream);
      const workletNode = new AudioWorkletNode(ctx, "loopback-aec-processor", {
        numberOfInputs: 2,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: "explicit",
      });
      const dest = ctx.createMediaStreamDestination();

      captureSource.connect(workletNode, 0, 0);
      this.masterOutputNode.connect(workletNode, 0, 1);
      workletNode.connect(dest);

      const cleanTrack = dest.stream.getAudioTracks()[0] || rawAudioTrack;
      cleanTrack.contentHint = "music";

      let cleanedUp = false;
      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        try {
          keepAliveAudio.pause();
          keepAliveAudio.srcObject = null;
          keepAliveAudio.remove();
        } catch {}
        try { captureSource.disconnect(); } catch {}
        try { this.masterOutputNode?.disconnect(workletNode); } catch {}
        try { workletNode.disconnect(); } catch {}
        try {
          if (cleanTrack !== rawAudioTrack) {
            cleanTrack.stop();
          }
        } catch {}
      };

      return { track: cleanTrack, cleanup };
    } catch (err: unknown) {
      console.warn("[VoiceAudioEngine] Fallback to raw screen audio:", err instanceof Error ? err.message : String(err));
      return { track: rawAudioTrack, cleanup: () => {} };
    }
  }

  updateMasterRouting() {
    if (!this.audioContext || !this.masterGain || !this.masterCompressor || !this.masterOutputNode) return;
    try {
      this.masterGain.disconnect();
      this.masterCompressor.disconnect();
    } catch {}

    const useCompressor = this.audioSettings?.dynamicsCompression !== false;
    if (useCompressor) {
      this.masterGain.connect(this.masterCompressor);
      this.masterCompressor.connect(this.masterOutputNode);
    } else {
      this.masterGain.connect(this.masterOutputNode);
    }
  }

  applyAudioSettings(newSettings: AudioSettingsLike): void {
    this.audioSettings = { ...this.audioSettings, ...newSettings };
    if (this.audioContext && this.masterGain) {
      const masterVol = (this.audioSettings?.outputVolume ?? 100) / 100;
      this.masterGain.gain.setTargetAtTime(masterVol, this.audioContext.currentTime, 0.05);
      this.updateMasterRouting();
    }
    this._handleSpeakingStateChange();
  }

  _handleSpeakingStateChange() {
    const hasSpeakers = this.activeSpeakers.size > 0;
    const isDuckingEnabled = this.audioSettings?.autoDucking !== false;
    const isDucking = hasSpeakers && isDuckingEnabled;
    const duckAmount = (this.audioSettings?.autoDuckingAmount ?? 50) / 100;
    const duckMultiplier = isDucking ? Math.max(0.05, 1 - duckAmount) : 1.0;

    window.dispatchEvent(
      new CustomEvent("voice-ducking-change", {
        detail: {
          isDucking,
          duckMultiplier,
          duckAmount: this.audioSettings?.autoDuckingAmount ?? 50,
          activeSpeakersCount: this.activeSpeakers.size,
        },
      }),
    );
  }

  async resumeAudioContext() {
    if (this.audioContext && this.audioContext.state === "suspended") {
      try {
        await this.audioContext.resume();
        console.log("[Voice] Explicitly resumed AudioContext via UI action");
      } catch (err: unknown) {
        console.warn("[Voice] Failed to resume AudioContext:", err instanceof Error ? err.message : String(err));
      }
    }
  }

  cleanupLocalVoice() {
    if (this.localVoiceAnimationFrame) {
      cancelAnimationFrame(this.localVoiceAnimationFrame);
      this.localVoiceAnimationFrame = null;
    }
    if (this.localMicPipeline) {
      try {
        this.localMicPipeline.cleanup();
      } catch {}
      this.localMicPipeline = null;
    }
    if (this.localVoiceSource) {
      try {
        this.localVoiceSource.disconnect();
      } catch {}
      this.localVoiceSource = null;
    }
    if (this._silentOsc) {
      try { this._silentOsc.stop(); } catch {}
      try { this._silentOsc.disconnect(); } catch {}
      this._silentOsc = null;
    }
    if (this._silentGain) {
      try { this._silentGain.disconnect(); } catch {}
      this._silentGain = null;
    }
    if (this.localPeerId) {
      this.activeSpeakers.delete(this.localPeerId);
    }
    this.activeSpeakers.delete("self");
    this._handleSpeakingStateChange();
  }

  updateLocalMicSettings(audioSettings: AudioSettingsLike): void {
    this.audioSettings = { ...this.audioSettings, ...audioSettings };
    if (this.localMicPipeline) {
      this.localMicPipeline.updateSettings(this.audioSettings);
    }
  }

  setLocalMicMuted(muted: boolean): void {
    if (this.localMicPipeline) {
      this.localMicPipeline.setMuted(muted);
    }
    if (muted) {
      if (this.localPeerId) {
        this.activeSpeakers.delete(this.localPeerId);
      }
      this.activeSpeakers.delete("self");
      this._handleSpeakingStateChange();
      window.dispatchEvent(
        new CustomEvent("peer-speaking-change", {
          detail: {
            peerId: this.localPeerId || "self",
            isSpeaking: false,
            volumeLevel: 0,
          },
        }),
      );
    }
  }

  async setupProcessedMicrophone(
    rawStream: MediaStream,
    localPeerId: string | null | undefined,
    audioSettings: AudioSettingsLike = this.audioSettings,
    initialMuted = false
  ): Promise<MicPipelineLike> {
    this.cleanupLocalVoice();
    this.localPeerId = localPeerId || this.localPeerId;
    if (audioSettings) {
      this.audioSettings = { ...this.audioSettings, ...audioSettings };
    }

    const ctx = this.ensureContext();
    let lastSpeaking = false;

    const pipeline = (await createMicProcessingPipeline(ctx, rawStream, this.audioSettings, {
      muted: initialMuted,
      onMetrics: ({ isSpeaking, levelPercent }: { isSpeaking?: boolean; levelPercent?: number }) => {
        const speakingNow = Boolean(isSpeaking);
        if (lastSpeaking !== speakingNow) {
          lastSpeaking = speakingNow;
          const localId = localPeerId || "self";
          if (speakingNow) {
            this.activeSpeakers.add(localId);
          } else {
            this.activeSpeakers.delete(localId);
          }
          this._handleSpeakingStateChange();
          window.dispatchEvent(
            new CustomEvent("peer-speaking-change", {
              detail: {
                peerId: localId,
                isSpeaking: speakingNow,
                volumeLevel: levelPercent || 0,
              },
            }),
          );
        }
      },
    })) as MicPipelineLike;

    this.localMicPipeline = pipeline;
    if (!pipeline.usesWorklet) {
      this.setupLocalVoiceAnalysis(pipeline.stream, localPeerId);
    }

    return pipeline;
  }

  setupLocalVoiceAnalysis(stream: MediaStream, localPeerId: string | null | undefined): void {
    try {
      this.cleanupLocalVoice();

      const ctx = this.ensureContext();
      if (ctx && ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }

      const source = ctx.createMediaStreamSource(stream);
      this.localVoiceSource = source;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      source.connect(analyser);

      let isSpeaking = false;
      let silenceCounter = 0;

      const checkLocalSpeaking = () => {
        if (!this.audioContext || this.audioContext.state === "closed") return;

        if (stream && stream.getAudioTracks().some((t) => t.enabled)) {
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < bufferLength; i++) {
            sum += dataArray[i];
          }
          const averageVolume = sum / bufferLength;

          let isSpeakingNow = false;
          if (this.audioSettings?.autoVad === false) {
            const percent = Math.min(100, Math.round((averageVolume / 128) * 100));
            isSpeakingNow = percent > (this.audioSettings.vadThreshold || 50);
          } else {
            isSpeakingNow = averageVolume > 8;
          }

          if (isSpeakingNow) {
            silenceCounter = 0;
          } else {
            silenceCounter++;
            if (silenceCounter < 15 && isSpeaking) {
              isSpeakingNow = true;
            }
          }

          if (isSpeaking !== isSpeakingNow) {
            isSpeaking = isSpeakingNow;
            const localId = localPeerId || "self";
            if (isSpeakingNow) {
              this.activeSpeakers.add(localId);
            } else {
              this.activeSpeakers.delete(localId);
            }
            this._handleSpeakingStateChange();
            window.dispatchEvent(
              new CustomEvent("peer-speaking-change", {
                detail: {
                  peerId: localId,
                  isSpeaking: isSpeakingNow,
                  volumeLevel: averageVolume,
                },
              }),
            );
          }
        }
        this.localVoiceAnimationFrame = requestAnimationFrame(checkLocalSpeaking);
      };

      checkLocalSpeaking();
    } catch (e: unknown) {
      console.error("[voice] Error en el análisis de voz local:", e instanceof Error ? e.message : String(e));
    }
  }

  setOutputDevice(deviceId: string | null | undefined): void {
    this.outputDeviceId = this._normalizeDeviceId(deviceId);
    if (this.audioContext && typeof this.audioContext.setSinkId === "function") {
      this.audioContext.setSinkId(this.outputDeviceId).catch((err: unknown) => {
        console.warn("[voice] setOutputDevice on AudioContext error:", err instanceof Error ? err.message : String(err));
      });
    }
    for (const entry of this.peerAudio.values()) {
      if (entry.audio) this.applySink(entry.audio);
    }
  }

  async applySink(audioEl: SinkableHTMLAudioElement | null | undefined): Promise<void> {
    const sinkId = this._normalizeDeviceId(this.outputDeviceId);
    if (this.audioContext && typeof this.audioContext.setSinkId === "function") {
      try {
        await this.audioContext.setSinkId(sinkId);
      } catch (err: unknown) {
        console.warn("[voice] audioContext.setSinkId error:", err instanceof Error ? err.message : String(err));
      }
    }
    if (audioEl?.setSinkId) {
      try {
        await audioEl.setSinkId(sinkId);
      } catch (err: unknown) {
        console.warn("[voice] setSinkId error:", err instanceof Error ? err.message : String(err));
      }
    }
  }

  disposePeerAudio(peerId: string): void {
    const entry = this.peerAudio.get(peerId);
    if (!entry) return;

    try {
      this.activeSpeakers.delete(peerId);
      this._handleSpeakingStateChange();
      if (entry.startTimeoutId) {
        clearTimeout(entry.startTimeoutId);
        entry.startTimeoutId = null;
      }
      entry.cancelRaf?.();
      this.peerAudio.delete(peerId);

      if (entry.audio) {
        entry.audio.pause();
        entry.audio.srcObject = null;
        entry.audio.remove();
      }

      if (entry.dummyAudio) {
        entry.dummyAudio.pause();
        entry.dummyAudio.srcObject = null;
        entry.dummyAudio.remove();
      }

      if (entry.keepAliveAudio) {
        entry.keepAliveAudio.pause();
        entry.keepAliveAudio.srcObject = null;
        entry.keepAliveAudio.remove();
      }

      if (entry.analyser) {
        try {
          entry.analyser.disconnect();
        } catch {}
      }

      if (entry.gain) entry.gain.disconnect();
      if (entry.source) entry.source.disconnect();
      if (entry.sources) entry.sources.forEach((s) => { try { s.disconnect(); } catch {} });
    } catch (err) {
      console.error(`[voice] Error al limpiar nodos de ${peerId}:`, err);
    }
  }

  attachRemoteAudio({
    peerId,
    stream,
    retryCount = 0,
    volumeValue = 100,
    deafened = false,
    peersMap,
  }: AttachRemoteAudioParams): void {
    const resolvedStream =
      stream && typeof stream === "object" && "stream" in stream && stream.stream
        ? stream.stream
        : stream;

    if (
      !(resolvedStream instanceof MediaStream) ||
      resolvedStream.getAudioTracks().length === 0
    ) {
      // Do not dispose existing audio if the incoming stream is video-only
      if (retryCount < 5) {
        if (!peersMap?.has(peerId) && !this.peerAudio.has(peerId)) return;
        setTimeout(
          () =>
            this.attachRemoteAudio({
              peerId,
              stream: resolvedStream,
              retryCount: retryCount + 1,
              volumeValue,
              deafened,
              peersMap,
            }),
          200 * (retryCount + 1),
        );
      }
      return;
    }

    // Now safe to dispose previous audio setup for this peer
    this.disposePeerAudio(peerId);

    const ctx = this.ensureContext();
    const audioTracks = resolvedStream.getAudioTracks();
    const sources: MediaStreamAudioSourceNode[] = [];

    const gain = ctx.createGain();
    const masterVolume = (this.audioSettings?.outputVolume ?? 100) / 100;
    gain.gain.value = deafened
      ? 0
      : peerVolumeToGain(volumeValue) * masterVolume;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    analyser.connect(gain);

    audioTracks.forEach((track, index) => {
      try {
        const singleTrackStream = new MediaStream([track]);
        const sourceNode = ctx.createMediaStreamSource(singleTrackStream);
        sources.push(sourceNode);
        if (index === 0) {
          sourceNode.connect(analyser);
        } else {
          sourceNode.connect(gain);
        }
      } catch (err) {
        console.warn(`[voice] Error conectando audio track ${track.id}:`, err);
      }
    });

    const source = sources[0] || null;

    let silenceCounter = 0;
    let rafId: number | null = null;

    const checkSpeaking = () => {
      if (!this.peerAudio.has(peerId)) return;

      analyser.getByteFrequencyData(dataArray);
      let sum = 0;
      for (let i = 0; i < bufferLength; i++) sum += dataArray[i];

      const averageVolume = sum / bufferLength;
      let isSpeakingNow = averageVolume > 15;
      const entry = this.peerAudio.get(peerId);

      if (entry) {
        if (isSpeakingNow) {
          silenceCounter = 0;
        } else {
          silenceCounter++;
          if (silenceCounter < 15 && entry.isSpeaking) {
            isSpeakingNow = true;
          }
        }

        if (entry.isSpeaking !== isSpeakingNow) {
          entry.isSpeaking = isSpeakingNow;
          if (isSpeakingNow) {
            this.activeSpeakers.add(peerId);
          } else {
            this.activeSpeakers.delete(peerId);
          }
          this._handleSpeakingStateChange();
          window.dispatchEvent(
            new CustomEvent("peer-speaking-change", {
              detail: { peerId, isSpeaking: isSpeakingNow },
            }),
          );
        }
      }

      rafId = requestAnimationFrame(checkSpeaking);
    };

    let startTimeoutId: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      startTimeoutId = null;
      rafId = requestAnimationFrame(checkSpeaking);
    }, 100);

    // Direct hardware audio output via Master Bus with transparent anti-clipping limiter
    const masterBus = this.ensureMasterBus(ctx);
    if (masterBus) gain.connect(masterBus);
    const targetSink = this._normalizeDeviceId(this.outputDeviceId);
    if (typeof ctx.setSinkId === "function") {
      ctx.setSinkId(targetSink).catch((err: unknown) => {
        console.warn("[voice] ctx.setSinkId error:", err instanceof Error ? err.message : String(err));
      });
    }

    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    // Chromium stream keep-alive: attaching remote stream to a muted HTMLAudioElement ensures Web Audio API receives active audio frames
    const keepAliveAudio = document.createElement("audio") as SinkableHTMLAudioElement;
    keepAliveAudio.autoplay = true;
    keepAliveAudio.playsInline = true;
    keepAliveAudio.muted = true;
    keepAliveAudio.style.display = "none";
    keepAliveAudio.srcObject = resolvedStream;
    document.body.appendChild(keepAliveAudio);
    keepAliveAudio.play().catch(() => {});

    this.peerAudio.set(peerId, {
      source,
      sources,
      gain,
      analyser,
      keepAliveAudio,
      stream: resolvedStream,
      isSpeaking: false,
      startTimeoutId,
      rafId: null,
      getRafId: () => rafId,
      cancelRaf: () => {
        if (startTimeoutId !== null) {
          clearTimeout(startTimeoutId);
          startTimeoutId = null;
        }
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      },
    });
  }

  createSilentAudioTrack(): MediaStreamTrack | null {
    try {
      if (this._silentOsc) {
        try { this._silentOsc.stop(); } catch {}
        try { this._silentOsc.disconnect(); } catch {}
        this._silentOsc = null;
      }
      if (this._silentGain) {
        try { this._silentGain.disconnect(); } catch {}
        this._silentGain = null;
      }
      const ctx = this.ensureContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain);
      const dest = ctx.createMediaStreamDestination();
      gain.connect(dest);
      osc.start();
      this._silentOsc = osc;
      this._silentGain = gain;
      const track = dest.stream.getAudioTracks()[0];
      if (track) {
        track.enabled = false;
        return track;
      }
    } catch (e) {
      console.warn("[VoiceAudioEngine] No se pudo crear silent audio track sintetizado:", e);
    }
    return null;
  }

  destroy() {
    this.cleanupLocalVoice();
    for (const peerId of [...this.peerAudio.keys()]) {
      this.disposePeerAudio(peerId);
    }
    this.activeSpeakers.clear();
    this._handleSpeakingStateChange();

    if (this.masterGain) {
      try { this.masterGain.disconnect(); } catch {}
      this.masterGain = null;
    }
    if (this.masterCompressor) {
      try { this.masterCompressor.disconnect(); } catch {}
      this.masterCompressor = null;
    }
    if (this.masterOutputNode) {
      try { this.masterOutputNode.disconnect(); } catch {}
      this.masterOutputNode = null;
    }
    this._aecWorkletPromise = null;
    this.masterBus = null;

    if (this.audioContext && this.audioContext.state !== "closed") {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
  }
}

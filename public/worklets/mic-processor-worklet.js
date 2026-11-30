/**
 * mic-processor-worklet.js
 * Real-time microphone processing AudioWorklet:
 * - DeepFilterNet3 full-band (48 kHz) neural noise suppression via WASM
 * - Adaptive Noise Floor & non-destructive AI Auto-VAD / manual Noise Gate
 * - Telemetry reporting (dBFS, levelPercent, isSpeaking, isGateOpen)
 */

import {
  initSync,
  df_create,
  df_get_frame_length,
  df_process_frame,
  df_free,
} from "./deepfilternet/df.js";

const DEFAULT_FRAME_LENGTH = 480;
const RING_SIZE = 4096;
const RING_MASK = RING_SIZE - 1;
const VALID_MODES = new Set(["off", "standard", "ai"]);

class MicProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options?.processorOptions || {};

    this.noiseSuppressionMode = VALID_MODES.has(opts.noiseSuppressionMode)
      ? opts.noiseSuppressionMode
      : "ai";
    this.autoVad = opts.autoVad !== undefined ? Boolean(opts.autoVad) : true;
    this.vadThreshold = Number.isFinite(Number(opts.vadThreshold))
      ? Math.min(100, Math.max(0, Number(opts.vadThreshold)))
      : 50;
    this.inputMode = opts.inputMode === "ptt" ? "ptt" : "vad";
    this.muted = Boolean(opts.muted);
    this.destroyed = false;

    // DeepFilterNet3 WASM state
    this.wasmModule = opts.wasmModule || null;
    this.modelBytes = opts.modelBytes || null;
    this.attenLimDb = Number.isFinite(Number(opts.attenLimDb))
      ? Number(opts.attenLimDb)
      : 45;
    this.dfState = 0;
    this.dfFailed = false;
    this.frameLength = DEFAULT_FRAME_LENGTH;
    this.frameBuffer = new Float32Array(this.frameLength);

    // Ring buffers bridging 128-sample Web Audio quanta with 480-sample DeepFilterNet3 frames
    this.inRing = new Float32Array(RING_SIZE);
    this.inWrite = 0;
    this.inRead = 0;
    this.inCount = 0;

    this.outRing = new Float32Array(RING_SIZE);
    this.outWrite = 0;
    this.outRead = 0;
    this.outCount = 0;
    this._resetBuffers();

    this.workBuf = new Float32Array(512);

    // Noise Gate envelope & adaptive noise floor
    this.noiseFloorDb = -55.0;
    this.isGateOpen = false;
    this.isSpeaking = false;
    this.holdCounter = 0;
    this.aiAudioHoldCounter = 0;
    this.gateGain = 0.0;

    this.samplesSinceReport = 0;
    this.reportIntervalSamples = Math.max(128, Math.round(sampleRate * 0.035));
    this.holdSamples = Math.round(sampleRate * 0.28);
    this.manualHoldSamples = Math.round(sampleRate * 0.25);
    this.aiAudioHoldSamples = Math.round(sampleRate * 0.4);
    this.attackCoeff = Math.exp(-1.0 / Math.max(1, sampleRate * 0.006));
    this.releaseCoeff = Math.exp(-1.0 / Math.max(1, sampleRate * 0.18));

    this.port.onmessage = (event) => {
      const msg = event?.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "df-assets") {
        this.wasmModule = msg.wasmModule || this.wasmModule;
        this.modelBytes = msg.modelBytes || this.modelBytes;
        if (Number.isFinite(Number(msg.attenLimDb))) {
          this.attenLimDb = Number(msg.attenLimDb);
        }
        this.dfFailed = false;
        if (this.noiseSuppressionMode === "ai") {
          this._resetBuffers();
          if (this._ensureDeepFilter()) {
            this.port.postMessage({ type: "df-ready", frameLength: this.frameLength });
          }
        }
      } else if (msg.type === "config") {
        const prevMode = this.noiseSuppressionMode;
        if (VALID_MODES.has(msg.noiseSuppressionMode)) {
          this.noiseSuppressionMode = msg.noiseSuppressionMode;
        }
        if (msg.autoVad !== undefined) {
          this.autoVad = Boolean(msg.autoVad);
        }
        if (msg.vadThreshold !== undefined && Number.isFinite(Number(msg.vadThreshold))) {
          this.vadThreshold = Math.min(100, Math.max(0, Number(msg.vadThreshold)));
        }
        if (msg.inputMode === "vad" || msg.inputMode === "ptt") {
          this.inputMode = msg.inputMode;
        }
        if (msg.muted !== undefined) {
          this.muted = Boolean(msg.muted);
        }
        if (prevMode !== this.noiseSuppressionMode) {
          this._resetBuffers();
          if (this.noiseSuppressionMode === "ai" && !this.dfState && this.wasmModule && this.modelBytes) {
            if (this._ensureDeepFilter()) {
              this.port.postMessage({ type: "df-ready", frameLength: this.frameLength });
            }
          }
        }
      } else if (msg.type === "destroy") {
        this._destroyDeepFilter();
        this.destroyed = true;
      }
    };

    if (this.noiseSuppressionMode === "ai" && this.wasmModule && this.modelBytes) {
      if (this._ensureDeepFilter()) {
        this.port.postMessage({ type: "df-ready", frameLength: this.frameLength });
      }
    }
  }

  _resetBuffers() {
    this.inRing.fill(0);
    this.inWrite = 0;
    this.inRead = 0;
    this.inCount = 0;

    // Seed 1 DeepFilterNet3 frame of zeros so outCount >= blockLen is maintained continuously
    this.outRing.fill(0);
    this.outRead = 0;
    this.outWrite = this.frameLength & RING_MASK;
    this.outCount = this.frameLength;
  }

  _ensureDeepFilter() {
    if (this.dfFailed || sampleRate !== 48000) return false;
    if (this.dfState) return true;
    if (!this.wasmModule || !this.modelBytes) return false;

    try {
      initSync({ module: this.wasmModule });
      const state = df_create(new Uint8Array(this.modelBytes), this.attenLimDb);
      if (!state) {
        throw new Error("df_create returned null state");
      }
      const frameLen = df_get_frame_length(state) || DEFAULT_FRAME_LENGTH;
      this.dfState = state;
      if (frameLen !== this.frameLength) {
        this.frameLength = frameLen;
        this.frameBuffer = new Float32Array(frameLen);
        this._resetBuffers();
      }
      return true;
    } catch (err) {
      this.dfFailed = true;
      this.dfState = 0;
      this.port.postMessage({
        type: "df-error",
        message: err?.message || "Failed to initialize DeepFilterNet3 WASM",
      });
      return false;
    }
  }

  _destroyDeepFilter() {
    if (this.dfState) {
      df_free(this.dfState);
      this.dfState = 0;
    }
    this.wasmModule = null;
    this.modelBytes = null;
  }

  _pushIn(sample) {
    if (this.inCount >= RING_SIZE) {
      this.inRead = (this.inRead + 1) & RING_MASK;
      this.inCount--;
    }
    this.inRing[this.inWrite] = sample;
    this.inWrite = (this.inWrite + 1) & RING_MASK;
    this.inCount++;
  }

  _pushOut(sample) {
    if (this.outCount >= RING_SIZE) {
      this.outRead = (this.outRead + 1) & RING_MASK;
      this.outCount--;
    }
    this.outRing[this.outWrite] = sample;
    this.outWrite = (this.outWrite + 1) & RING_MASK;
    this.outCount++;
  }

  _popOut() {
    if (this.outCount <= 0) return 0.0;
    const val = this.outRing[this.outRead];
    this.outRead = (this.outRead + 1) & RING_MASK;
    this.outCount--;
    return val;
  }

  _runDeepFilterFrames() {
    const frameLen = this.frameLength;
    while (this.inCount >= frameLen) {
      for (let i = 0; i < frameLen; i++) {
        this.frameBuffer[i] = this.inRing[this.inRead];
        this.inRead = (this.inRead + 1) & RING_MASK;
      }
      this.inCount -= frameLen;

      const denoised = df_process_frame(this.dfState, this.frameBuffer);
      const outLen = denoised?.length || frameLen;
      for (let i = 0; i < outLen; i++) {
        this._pushOut(denoised[i]);
      }
    }
  }

  process(inputs, outputs) {
    if (this.destroyed) return false;

    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const blockLen = outL.length;

    if (this.muted || !input || input.length === 0 || !input[0]) {
      for (let ch = 0; ch < output.length; ch++) {
        output[ch].fill(0);
      }
      this.isGateOpen = false;
      this.isSpeaking = false;
      this.holdCounter = 0;
      this.aiAudioHoldCounter = 0;
      this.gateGain = 0.0;
      this.samplesSinceReport += blockLen;
      if (this.samplesSinceReport >= this.reportIntervalSamples) {
        this.samplesSinceReport = 0;
        this.port.postMessage({
          type: "metrics",
          levelDb: -60,
          levelPercent: 0,
          isSpeaking: false,
          isGateOpen: false,
        });
      }
      return true;
    }

    const inMono = input[0];
    if (this.workBuf.length < blockLen) {
      this.workBuf = new Float32Array(blockLen);
    }
    const buf = this.workBuf;

    // Stage 1: DeepFilterNet3 (48 kHz) or pass-through
    const useAi = this.noiseSuppressionMode === "ai" && Boolean(this.dfState);
    if (useAi) {
      for (let i = 0; i < blockLen; i++) {
        this._pushIn(inMono[i]);
      }
      this._runDeepFilterFrames();
      for (let i = 0; i < blockLen; i++) {
        buf[i] = this._popOut();
      }
    } else {
      for (let i = 0; i < blockLen; i++) {
        buf[i] = inMono[i];
      }
    }

    // Stage 2: RMS energy in dBFS and adaptive background noise floor
    let sumSq = 0;
    for (let i = 0; i < blockLen; i++) {
      const s = buf[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / blockLen);
    const db = Math.max(-60.0, Math.min(0.0, 20.0 * Math.log10(Math.max(rms, 1e-6))));
    const levelPercent = Math.max(0, Math.min(100, Math.round(((db + 60.0) / 60.0) * 100.0)));

    if (!this.isSpeaking || db < this.noiseFloorDb + 4.0) {
      const floorCoeff = db < this.noiseFloorDb ? 0.96 : 0.996;
      this.noiseFloorDb = floorCoeff * this.noiseFloorDb + (1.0 - floorCoeff) * db;
      if (this.noiseFloorDb < -60.0) this.noiseFloorDb = -60.0;
      if (this.noiseFloorDb > -28.0) this.noiseFloorDb = -28.0;
    }

    // Stage 3: Noise Gate & Speaking Detection
    let targetGate = 1.0;
    if (this.inputMode === "ptt") {
      this.isGateOpen = true;
      this.isSpeaking = db > -50.0;
      targetGate = 1.0;
    } else if (this.autoVad) {
      const openThresh = Math.max(-48.0, this.noiseFloorDb + 7.0);
      const closeThresh = Math.max(-52.0, this.noiseFloorDb + 4.0);
      const detected = this.isSpeaking ? db >= closeThresh : db >= openThresh;

      if (detected) {
        this.holdCounter = this.holdSamples;
        this.isSpeaking = true;
      } else if (this.holdCounter > 0) {
        this.holdCounter -= blockLen;
        this.isSpeaking = true;
      } else {
        this.isSpeaking = false;
      }

      if (useAi) {
        // Gentle non-destructive audio gate in AI mode: DeepFilterNet3 suppresses noise
        // without needing aggressive binary cuts that chop soft speech.
        if (db > -56.0 || this.isSpeaking) {
          this.aiAudioHoldCounter = this.aiAudioHoldSamples;
          targetGate = 1.0;
        } else if (this.aiAudioHoldCounter > 0) {
          this.aiAudioHoldCounter -= blockLen;
          targetGate = 1.0;
        } else {
          targetGate = 0.0;
        }
        this.isGateOpen = targetGate > 0.5 && this.isSpeaking;
      } else {
        this.isGateOpen = this.isSpeaking;
        targetGate = this.isGateOpen ? 1.0 : 0.0;
      }
    } else {
      const thresholdDb = -60.0 + (this.vadThreshold / 100.0) * 60.0;
      const detected = this.isGateOpen ? db >= thresholdDb - 2.5 : db >= thresholdDb;

      if (detected) {
        this.holdCounter = this.manualHoldSamples;
        this.isGateOpen = true;
      } else if (this.holdCounter > 0) {
        this.holdCounter -= blockLen;
        this.isGateOpen = true;
      } else {
        this.isGateOpen = false;
      }

      this.isSpeaking = this.isGateOpen;
      targetGate = this.isGateOpen ? 1.0 : 0.0;
    }

    // Smooth per-sample envelope to prevent clicks/pops
    const coeff = targetGate > this.gateGain ? this.attackCoeff : this.releaseCoeff;
    let gain = this.gateGain;
    for (let i = 0; i < blockLen; i++) {
      gain = coeff * gain + (1.0 - coeff) * targetGate;
      const sample = gain < 1e-4 && targetGate === 0.0 ? 0.0 : buf[i] * gain;
      for (let ch = 0; ch < output.length; ch++) {
        output[ch][i] = sample;
      }
    }
    this.gateGain = gain;

    // Stage 4: Throttled telemetry to main thread
    this.samplesSinceReport += blockLen;
    if (this.samplesSinceReport >= this.reportIntervalSamples) {
      this.samplesSinceReport = 0;
      this.port.postMessage({
        type: "metrics",
        levelDb: db,
        levelPercent,
        isSpeaking: this.isSpeaking,
        isGateOpen: this.isGateOpen,
      });
    }

    return true;
  }
}

registerProcessor("mic-processor-processor", MicProcessor);

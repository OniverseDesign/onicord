/**
 * mic-processor-worklet.js
 * Real-time microphone processing AudioWorklet:
 * - RNNoise WASM neural noise suppression (480-sample frames @ 48 kHz)
 * - Adaptive Noise Floor & VAD-driven Noise Gate with smooth Attack / Hold / Release
 * - Telemetry reporting (dBFS, levelPercent, vadProb, isSpeaking, isGateOpen)
 */

import createRNNWasmModuleSync from "./rnnoise-sync.js";

const RNNOISE_FRAME_SIZE = 480;
const RING_SIZE = 2048;
const RING_MASK = RING_SIZE - 1;
const PCM_SCALE = 32768.0;
const INV_PCM_SCALE = 1.0 / 32768.0;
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

    // Ring buffers to bridge Web Audio 128-sample blocks with RNNoise 480-sample frames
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

    // RNNoise WASM state (initialized lazily when mode === 'ai' and sampleRate === 48000)
    this.rnnoiseMod = null;
    this.rnnoiseState = 0;
    this.inPtr = 0;
    this.outPtr = 0;
    this.rnnoiseFailed = false;
    this.lastVadProb = 0;

    // Noise Gate envelope & adaptive noise floor
    this.noiseFloorDb = -55.0;
    this.isGateOpen = false;
    this.isSpeaking = false;
    this.holdCounter = 0;
    this.gateGain = 0.0;

    this.samplesSinceReport = 0;
    this.reportIntervalSamples = Math.max(128, Math.round(sampleRate * 0.035));
    this.holdSamples = Math.round(sampleRate * 0.25);
    this.attackCoeff = Math.exp(-1.0 / Math.max(1, sampleRate * 0.006));
    this.releaseCoeff = Math.exp(-1.0 / Math.max(1, sampleRate * 0.18));

    this.port.onmessage = (event) => {
      const msg = event?.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "config") {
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
        }
      } else if (msg.type === "destroy") {
        this._destroyRnnoise();
        this.destroyed = true;
      }
    };
  }

  _resetBuffers() {
    this.inRing.fill(0);
    this.inWrite = 0;
    this.inRead = 0;
    this.inCount = 0;

    // Seed 1 RNNoise frame (480 zeros) so outCount >= blockLen is maintained continuously
    this.outRing.fill(0);
    this.outRead = 0;
    this.outWrite = RNNOISE_FRAME_SIZE & RING_MASK;
    this.outCount = RNNOISE_FRAME_SIZE;
    this.lastVadProb = 0;
  }

  _ensureRnnoise() {
    if (this.rnnoiseFailed || sampleRate !== 48000) return false;
    if (this.rnnoiseMod && this.rnnoiseState) return true;

    try {
      const mod = createRNNWasmModuleSync();
      const state = mod._rnnoise_create(0);
      if (!state) {
        throw new Error("rnnoise_create returned null state");
      }
      const bytes = RNNOISE_FRAME_SIZE * 4;
      const inPtr = mod._malloc(bytes);
      const outPtr = mod._malloc(bytes);
      if (!inPtr || !outPtr) {
        if (inPtr) mod._free(inPtr);
        if (outPtr) mod._free(outPtr);
        mod._rnnoise_destroy(state);
        throw new Error("rnnoise malloc failed");
      }

      this.rnnoiseMod = mod;
      this.rnnoiseState = state;
      this.inPtr = inPtr;
      this.outPtr = outPtr;
      return true;
    } catch (err) {
      this.rnnoiseFailed = true;
      this.port.postMessage({
        type: "rnnoise-error",
        message: err?.message || "Failed to initialize RNNoise WASM",
      });
      return false;
    }
  }

  _destroyRnnoise() {
    if (this.rnnoiseMod) {
      try {
        if (this.inPtr) this.rnnoiseMod._free(this.inPtr);
        if (this.outPtr) this.rnnoiseMod._free(this.outPtr);
        if (this.rnnoiseState) this.rnnoiseMod._rnnoise_destroy(this.rnnoiseState);
      } catch {}
    }
    this.rnnoiseMod = null;
    this.rnnoiseState = 0;
    this.inPtr = 0;
    this.outPtr = 0;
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

  _runRnnoiseFrames() {
    const mod = this.rnnoiseMod;
    while (this.inCount >= RNNOISE_FRAME_SIZE) {
      const heap = mod.HEAPF32;
      const inBase = this.inPtr >> 2;
      const outBase = this.outPtr >> 2;

      for (let i = 0; i < RNNOISE_FRAME_SIZE; i++) {
        heap[inBase + i] = this.inRing[this.inRead] * PCM_SCALE;
        this.inRead = (this.inRead + 1) & RING_MASK;
      }
      this.inCount -= RNNOISE_FRAME_SIZE;

      const vadProb = mod._rnnoise_process_frame(this.rnnoiseState, this.outPtr, this.inPtr);
      this.lastVadProb = Number.isFinite(vadProb) ? vadProb : 0;

      const outHeap = mod.HEAPF32;
      for (let i = 0; i < RNNOISE_FRAME_SIZE; i++) {
        this._pushOut(outHeap[outBase + i] * INV_PCM_SCALE);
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
      this.gateGain = 0.0;
      this.samplesSinceReport += blockLen;
      if (this.samplesSinceReport >= this.reportIntervalSamples) {
        this.samplesSinceReport = 0;
        this.port.postMessage({
          type: "metrics",
          levelDb: -60,
          levelPercent: 0,
          vadProb: 0,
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

    // Stage 1: Neural Denoiser (RNNoise) or direct pass-through
    const useAi = this.noiseSuppressionMode === "ai" && this._ensureRnnoise();
    if (useAi) {
      for (let i = 0; i < blockLen; i++) {
        this._pushIn(inMono[i]);
      }
      this._runRnnoiseFrames();
      for (let i = 0; i < blockLen; i++) {
        buf[i] = this._popOut();
      }
    } else {
      for (let i = 0; i < blockLen; i++) {
        buf[i] = inMono[i];
      }
      this.lastVadProb = 0;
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

    if (!this.isGateOpen || db < this.noiseFloorDb + 4.0) {
      const floorCoeff = db < this.noiseFloorDb ? 0.96 : 0.996;
      this.noiseFloorDb = floorCoeff * this.noiseFloorDb + (1.0 - floorCoeff) * db;
      if (this.noiseFloorDb < -60.0) this.noiseFloorDb = -60.0;
      if (this.noiseFloorDb > -25.0) this.noiseFloorDb = -25.0;
    }

    // Stage 3: Real Noise Gate (bypassed in PTT mode where keybinding controls mute)
    let targetGate = 1.0;
    if (this.inputMode === "ptt") {
      this.isGateOpen = true;
      this.isSpeaking = useAi ? (this.lastVadProb >= 0.45 && db > -54.0) : db > -50.0;
      targetGate = 1.0;
    } else {
      let detected = false;
      if (this.autoVad) {
        if (useAi) {
          detected = this.isGateOpen
            ? (this.lastVadProb >= 0.35 && db > -56.0) || db > this.noiseFloorDb + 12.0
            : (this.lastVadProb >= 0.65 && db > -52.0) || db > this.noiseFloorDb + 15.0;
        } else {
          const openThresh = Math.max(-48.0, this.noiseFloorDb + 8.0);
          const closeThresh = Math.max(-52.0, this.noiseFloorDb + 5.0);
          detected = this.isGateOpen ? db >= closeThresh : db >= openThresh;
        }
      } else {
        const thresholdDb = -60.0 + (this.vadThreshold / 100.0) * 60.0;
        detected = this.isGateOpen ? db >= thresholdDb - 2.5 : db >= thresholdDb;
      }

      if (detected) {
        this.holdCounter = this.holdSamples;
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
        vadProb: this.lastVadProb,
        isSpeaking: this.isSpeaking,
        isGateOpen: this.isGateOpen,
      });
    }

    return true;
  }
}

registerProcessor("mic-processor-processor", MicProcessor);

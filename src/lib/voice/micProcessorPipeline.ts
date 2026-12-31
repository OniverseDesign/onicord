/**
 * micProcessorPipeline.js
 * Shared Web Audio microphone processing pipeline used by both VoiceAudioEngine and useMicTest:
 * Mic Stream -> High-Pass Filter (80 Hz) -> AudioWorklet (DeepFilterNet3 + Noise Gate) -> Post-Denoiser Leveler -> Input Gain -> Destination
 */

import { resolveNoiseSuppressionMode, type PartialAudioSettings } from "../audioSettings";

export interface DeepFilterAssets {
  wasmModule: WebAssembly.Module;
  modelBytes: ArrayBuffer;
}

export interface MicPipelineOptions {
  muted?: boolean;
  onMetrics?: ((msg: Record<string, unknown>) => void) | null;
  onFallback?: ((err: unknown) => void) | null;
}

export interface MicProcessingPipelineHandle {
  track: MediaStreamTrack | null;
  stream: MediaStream;
  inputGainNode: GainNode;
  workletNode: AudioWorkletNode | null;
  usesWorklet: boolean;
  updateSettings: (nextSettings?: PartialAudioSettings) => void;
  setInputVolume: (volumePercent: number) => void;
  setMuted: (nextMuted: boolean) => void;
  cleanup: () => void;
}

const workletLoadPromises = new WeakMap<AudioContext, Promise<boolean>>();
let dfAssetsPromise: Promise<DeepFilterAssets> | null = null;

export function preloadMicProcessorWorklet(ctx?: AudioContext | null): Promise<boolean> {
  if (!ctx?.audioWorklet) return Promise.resolve(false);
  let promise = workletLoadPromises.get(ctx);
  if (!promise) {
    const workletUrl = new URL("./worklets/mic-processor-worklet.js", window.location.href).href;
    promise = ctx.audioWorklet
      .addModule(workletUrl)
      .then(() => true)
      .catch((err: unknown) => {
        console.warn("[micProcessorPipeline] Worklet load failed:", err instanceof Error ? err.message : err);
        workletLoadPromises.delete(ctx);
        return false;
      });
    workletLoadPromises.set(ctx, promise);
  }
  return promise;
}

async function ensureGzippedTarBuffer(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const header = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (header.length >= 2 && header[0] === 0x1f && header[1] === 0x8b) {
    return buffer;
  }
  if (typeof CompressionStream !== "undefined") {
    const stream = new Blob([buffer]).stream().pipeThrough(new CompressionStream("gzip"));
    return await new Response(stream).arrayBuffer();
  }
  return buffer;
}

export function loadDeepFilterAssets(): Promise<DeepFilterAssets> {
  if (!dfAssetsPromise) {
    const wasmUrl = new URL("./worklets/deepfilternet/df_bg.wasm", window.location.href).href;
    const modelUrl = new URL("./worklets/deepfilternet/DeepFilterNet3_onnx.tar.gz", window.location.href).href;

    dfAssetsPromise = Promise.all([
      fetch(wasmUrl).then(async (res) => {
        if (!res.ok) throw new Error(`Failed to fetch df_bg.wasm (${res.status})`);
        return WebAssembly.compile(await res.arrayBuffer());
      }),
      fetch(modelUrl).then(async (res) => {
        if (!res.ok) throw new Error(`Failed to fetch DeepFilterNet3 model (${res.status})`);
        return ensureGzippedTarBuffer(await res.arrayBuffer());
      }),
    ])
      .then(([wasmModule, modelBytes]) => ({ wasmModule, modelBytes }))
      .catch((err) => {
        dfAssetsPromise = null;
        throw err;
      });
  }
  return dfAssetsPromise;
}

function clampInputGain(volumePercent?: number): number {
  const numeric = Number.isFinite(Number(volumePercent)) ? Number(volumePercent) : 100;
  return Math.min(2.0, Math.max(0.0, numeric / 100));
}

function buildWorkletConfig(audioSettings: PartialAudioSettings = {}, muted = false) {
  return {
    noiseSuppressionMode: resolveNoiseSuppressionMode(audioSettings),
    autoVad: audioSettings?.autoVad !== undefined ? Boolean(audioSettings.autoVad) : true,
    vadThreshold: audioSettings?.vadThreshold !== undefined ? Number(audioSettings.vadThreshold) : 50,
    inputMode: audioSettings?.inputMode === "ptt" ? "ptt" : "vad",
    muted: Boolean(muted),
  };
}

export async function createMicProcessingPipeline(
  ctx: AudioContext,
  rawStream: MediaStream,
  audioSettings: PartialAudioSettings = {},
  { muted = false, onMetrics = null, onFallback = null }: MicPipelineOptions = {},
): Promise<MicProcessingPipelineHandle> {
  if (!ctx || !rawStream) {
    throw new Error("AudioContext and rawStream are required");
  }

  if (ctx.state === "suspended") {
    await ctx.resume().catch(() => {});
  }

  const initialMode = resolveNoiseSuppressionMode(audioSettings);
  const [workletReady, dfAssets] = await Promise.all([
    preloadMicProcessorWorklet(ctx),
    initialMode === "ai"
      ? loadDeepFilterAssets().catch((err) => {
          console.warn("[micProcessorPipeline] DeepFilterNet3 asset load failed:", err?.message || err);
          onFallback?.(err);
          return null;
        })
      : Promise.resolve(null),
  ]);

  const sourceNode = ctx.createMediaStreamSource(rawStream);
  const highPassFilter = ctx.createBiquadFilter();
  highPassFilter.type = "highpass";
  highPassFilter.frequency.setValueAtTime(80, ctx.currentTime);
  highPassFilter.Q.setValueAtTime(0.707, ctx.currentTime);

  // Post-denoiser vocal leveler (replaces pre-denoiser browser AGC in AI mode)
  const postAgcCompressor = ctx.createDynamicsCompressor();
  postAgcCompressor.threshold.setValueAtTime(-24, ctx.currentTime);
  postAgcCompressor.knee.setValueAtTime(18, ctx.currentTime);
  postAgcCompressor.ratio.setValueAtTime(3.5, ctx.currentTime);
  postAgcCompressor.attack.setValueAtTime(0.01, ctx.currentTime);
  postAgcCompressor.release.setValueAtTime(0.25, ctx.currentTime);

  const postAgcMakeup = ctx.createGain();
  postAgcMakeup.gain.setValueAtTime(1.35, ctx.currentTime);

  const inputGainNode = ctx.createGain();
  inputGainNode.gain.setValueAtTime(clampInputGain(audioSettings?.inputVolume), ctx.currentTime);

  const destNode = ctx.createMediaStreamDestination();
  try {
    destNode.channelCount = 1;
    destNode.channelCountMode = "explicit";
  } catch {}

  let workletNode: AudioWorkletNode | null = null;
  let usesWorklet = false;
  let currentMuted = Boolean(muted);
  let dfAssetsSent = Boolean(dfAssets);
  let cleanedUp = false;
  let currentSettings: Partial<NonNullable<PartialAudioSettings>> = { ...(audioSettings || {}) };

  sourceNode.connect(highPassFilter);

  if (workletReady) {
    try {
      workletNode = new AudioWorkletNode(ctx, "mic-processor-processor", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: "explicit",
        processorOptions: {
          ...buildWorkletConfig(audioSettings, currentMuted),
          wasmModule: dfAssets?.wasmModule || null,
          modelBytes: dfAssets?.modelBytes || null,
          attenLimDb: 45,
        },
      });

      workletNode.port.onmessage = (event) => {
        const msg = event?.data;
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "metrics") {
          onMetrics?.(msg);
        } else if (msg.type === "df-error") {
          console.warn("[micProcessorPipeline] DeepFilterNet3 error:", msg.message);
          onFallback?.(new Error(msg.message || "DeepFilterNet3 initialization failed"));
        }
      };

      highPassFilter.connect(workletNode);
      usesWorklet = true;
    } catch (err) {
      console.warn("[micProcessorPipeline] Falling back to direct gain graph:", err instanceof Error ? err.message : err);
      workletNode = null;
      usesWorklet = false;
      onFallback?.(err);
    }
  } else {
    onFallback?.(new Error("AudioWorklet unavailable"));
  }

  let activeStageOut: AudioNode = workletNode || highPassFilter;

  const applyPostAgcRouting = (settings?: PartialAudioSettings) => {
    if (cleanedUp) return;
    currentSettings = { ...currentSettings, ...(settings || {}) };
    try { highPassFilter.disconnect(); } catch {}
    if (workletNode) {
      try { workletNode.disconnect(); } catch {}
    }
    try { postAgcCompressor.disconnect(); } catch {}
    try { postAgcMakeup.disconnect(); } catch {}

    if (activeStageOut === workletNode && workletNode) {
      highPassFilter.connect(workletNode);
    }

    const usePostLeveler =
      resolveNoiseSuppressionMode(currentSettings) === "ai" &&
      currentSettings?.autoGainControl !== false;

    if (usePostLeveler) {
      activeStageOut.connect(postAgcCompressor);
      postAgcCompressor.connect(postAgcMakeup);
      postAgcMakeup.connect(inputGainNode);
    } else {
      activeStageOut.connect(inputGainNode);
    }
  };

  if (workletNode) {
    workletNode.onprocessorerror = (err) => {
      if (cleanedUp) return;
      console.warn("[micProcessorPipeline] Worklet processorerror, bypassing worklet:", err);
      usesWorklet = false;
      activeStageOut = highPassFilter;
      applyPostAgcRouting(currentSettings);
      onFallback?.(err instanceof Error ? err : new Error("AudioWorklet processorerror"));
    };
  }

  applyPostAgcRouting(audioSettings);
  inputGainNode.connect(destNode);

  const outputStream = destNode.stream;
  const outputTrack = outputStream.getAudioTracks()[0] || rawStream.getAudioTracks()[0] || null;
  if (outputTrack) {
    try {
      outputTrack.contentHint = "speech";
    } catch {}
    outputTrack.enabled = !currentMuted;
  }

  const setInputVolume = (volumePercent: number) => {
    if (cleanedUp || !ctx || ctx.state === "closed") return;
    const gainVal = clampInputGain(volumePercent);
    inputGainNode.gain.setTargetAtTime(gainVal, ctx.currentTime, 0.02);
  };

  const updateSettings = (nextSettings: PartialAudioSettings = {}) => {
    if (cleanedUp) return;
    if (nextSettings?.inputVolume !== undefined) {
      setInputVolume(nextSettings.inputVolume);
    }
    applyPostAgcRouting(nextSettings);

    const nextMode = resolveNoiseSuppressionMode(nextSettings);
    if (workletNode) {
      if (nextMode === "ai" && !dfAssetsSent) {
        loadDeepFilterAssets()
          .then((assets) => {
            if (cleanedUp || !workletNode) return;
            dfAssetsSent = true;
            workletNode.port.postMessage({
              type: "df-assets",
              wasmModule: assets.wasmModule,
              modelBytes: assets.modelBytes,
              attenLimDb: 45,
            });
            workletNode.port.postMessage({
              type: "config",
              ...buildWorkletConfig(nextSettings, currentMuted),
            });
          })
          .catch((err: unknown) => {
            console.warn("[micProcessorPipeline] Lazy DeepFilterNet3 load failed:", err instanceof Error ? err.message : err);
            onFallback?.(err);
          });
      } else {
        workletNode.port.postMessage({
          type: "config",
          ...buildWorkletConfig(nextSettings, currentMuted),
        });
      }
    }
  };

  const setMuted = (nextMuted: boolean) => {
    currentMuted = Boolean(nextMuted);
    if (outputTrack) {
      outputTrack.enabled = !currentMuted;
    }
    if (workletNode && !cleanedUp) {
      workletNode.port.postMessage({
        type: "config",
        muted: currentMuted,
      });
    }
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (workletNode) {
      try {
        workletNode.port.onmessage = null;
        workletNode.port.postMessage({ type: "destroy" });
      } catch {}
      try { workletNode.disconnect(); } catch {}
    }
    try { sourceNode.disconnect(); } catch {}
    try { highPassFilter.disconnect(); } catch {}
    try { postAgcCompressor.disconnect(); } catch {}
    try { postAgcMakeup.disconnect(); } catch {}
    try { inputGainNode.disconnect(); } catch {}
    try {
      outputStream.getTracks().forEach((t) => {
        t.enabled = false;
        t.stop();
      });
    } catch {}
  };

  return {
    track: outputTrack,
    stream: outputStream,
    inputGainNode,
    workletNode,
    usesWorklet,
    updateSettings,
    setInputVolume,
    setMuted,
    cleanup,
  };
}

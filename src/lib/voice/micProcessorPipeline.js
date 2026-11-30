/**
 * micProcessorPipeline.js
 * Shared Web Audio microphone processing pipeline used by both VoiceAudioEngine and useMicTest:
 * Mic Stream -> High-Pass Filter (80 Hz) -> AudioWorklet (RNNoise + Noise Gate) -> Input Gain -> Destination
 */

import { resolveNoiseSuppressionMode } from "../audioSettings";

const workletLoadPromises = new WeakMap();

export function preloadMicProcessorWorklet(ctx) {
  if (!ctx?.audioWorklet) return Promise.resolve(false);
  let promise = workletLoadPromises.get(ctx);
  if (!promise) {
    const workletUrl = new URL("./worklets/mic-processor-worklet.js", window.location.href).href;
    promise = ctx.audioWorklet
      .addModule(workletUrl)
      .then(() => true)
      .catch((err) => {
        console.warn("[micProcessorPipeline] Worklet load failed:", err?.message || err);
        workletLoadPromises.delete(ctx);
        return false;
      });
    workletLoadPromises.set(ctx, promise);
  }
  return promise;
}

function clampInputGain(volumePercent) {
  const numeric = Number.isFinite(Number(volumePercent)) ? Number(volumePercent) : 100;
  return Math.min(2.0, Math.max(0.0, numeric / 100));
}

function buildWorkletConfig(audioSettings = {}, muted = false) {
  return {
    noiseSuppressionMode: resolveNoiseSuppressionMode(audioSettings),
    autoVad: audioSettings?.autoVad !== undefined ? Boolean(audioSettings.autoVad) : true,
    vadThreshold: audioSettings?.vadThreshold !== undefined ? Number(audioSettings.vadThreshold) : 50,
    inputMode: audioSettings?.inputMode === "ptt" ? "ptt" : "vad",
    muted: Boolean(muted),
  };
}

export async function createMicProcessingPipeline(
  ctx,
  rawStream,
  audioSettings = {},
  { muted = false, onMetrics = null, onFallback = null } = {},
) {
  if (!ctx || !rawStream) {
    throw new Error("AudioContext and rawStream are required");
  }

  if (ctx.state === "suspended") {
    await ctx.resume().catch(() => {});
  }

  const workletReady = await preloadMicProcessorWorklet(ctx);

  const sourceNode = ctx.createMediaStreamSource(rawStream);
  const highPassFilter = ctx.createBiquadFilter();
  highPassFilter.type = "highpass";
  highPassFilter.frequency.setValueAtTime(80, ctx.currentTime);
  highPassFilter.Q.setValueAtTime(0.707, ctx.currentTime);

  const inputGainNode = ctx.createGain();
  inputGainNode.gain.setValueAtTime(clampInputGain(audioSettings?.inputVolume), ctx.currentTime);

  const destNode = ctx.createMediaStreamDestination();
  try {
    destNode.channelCount = 1;
    destNode.channelCountMode = "explicit";
  } catch {}

  let workletNode = null;
  let usesWorklet = false;
  let currentMuted = Boolean(muted);

  sourceNode.connect(highPassFilter);

  if (workletReady) {
    try {
      workletNode = new AudioWorkletNode(ctx, "mic-processor-processor", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: "explicit",
        processorOptions: buildWorkletConfig(audioSettings, currentMuted),
      });

      workletNode.port.onmessage = (event) => {
        const msg = event?.data;
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "metrics") {
          onMetrics?.(msg);
        } else if (msg.type === "rnnoise-error") {
          console.warn("[micProcessorPipeline] RNNoise error:", msg.message);
          onFallback?.(new Error(msg.message || "RNNoise initialization failed"));
        }
      };

      highPassFilter.connect(workletNode);
      workletNode.connect(inputGainNode);
      usesWorklet = true;
    } catch (err) {
      console.warn("[micProcessorPipeline] Falling back to direct gain graph:", err?.message || err);
      workletNode = null;
      usesWorklet = false;
      highPassFilter.connect(inputGainNode);
      onFallback?.(err);
    }
  } else {
    highPassFilter.connect(inputGainNode);
    onFallback?.(new Error("AudioWorklet unavailable"));
  }

  inputGainNode.connect(destNode);

  const outputStream = destNode.stream;
  const outputTrack = outputStream.getAudioTracks()[0] || rawStream.getAudioTracks()[0] || null;
  if (outputTrack) {
    try {
      outputTrack.contentHint = "speech";
    } catch {}
    outputTrack.enabled = !currentMuted;
  }

  let cleanedUp = false;

  const setInputVolume = (volumePercent) => {
    if (cleanedUp || !ctx || ctx.state === "closed") return;
    const gainVal = clampInputGain(volumePercent);
    inputGainNode.gain.setTargetAtTime(gainVal, ctx.currentTime, 0.02);
  };

  const updateSettings = (nextSettings = {}) => {
    if (cleanedUp) return;
    if (nextSettings.inputVolume !== undefined) {
      setInputVolume(nextSettings.inputVolume);
    }
    if (workletNode) {
      workletNode.port.postMessage({
        type: "config",
        ...buildWorkletConfig(nextSettings, currentMuted),
      });
    }
  };

  const setMuted = (nextMuted) => {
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

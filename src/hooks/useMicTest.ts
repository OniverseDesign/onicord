import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
  normalizeAudioSettings,
  resolveBrowserNoiseSuppression,
  resolveBrowserAutoGainControl,
  type AudioSettings,
  type PartialAudioSettings,
} from "../lib/audioSettings";
import {
  createMicProcessingPipeline,
  type MicProcessingPipelineHandle,
} from "../lib/voice/micProcessorPipeline";

type AudioContextWithSinkId = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

function createAudioContext48k(): AudioContextWithSinkId {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("AudioContext is not available in this environment");
  }
  try {
    return new AudioCtx({ sampleRate: 48000 }) as AudioContextWithSinkId;
  } catch {
    return new AudioCtx() as AudioContextWithSinkId;
  }
}

async function acquireTestMicStream(
  settings: AudioSettings,
  { isMonitoring = false }: { isMonitoring?: boolean } = {}
): Promise<MediaStream> {
  const baseConfig = {
    // Disable browser AEC during self-monitoring so Chromium does not cancel the user's own voice
    echoCancellation: isMonitoring ? false : (settings.echoCancellation ?? true),
    noiseSuppression: resolveBrowserNoiseSuppression(settings),
    autoGainControl: resolveBrowserAutoGainControl(settings),
  };
  const inputId = settings.inputDeviceId && settings.inputDeviceId !== "default"
    ? settings.inputDeviceId
    : "";

  if (inputId) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          ...baseConfig,
          channelCount: { ideal: 1 },
          sampleRate: { ideal: 48000 },
          deviceId: { exact: inputId },
        },
        video: false,
      });
    } catch {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: { ...baseConfig, deviceId: { ideal: inputId } },
          video: false,
        });
      } catch {
        // Fall back to default input
      }
    }
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        ...baseConfig,
        channelCount: { ideal: 1 },
        sampleRate: { ideal: 48000 },
      },
      video: false,
    });
  } catch {
    return await navigator.mediaDevices.getUserMedia({
      audio: { ...baseConfig },
      video: false,
    });
  }
}

export function useMicTest(audioOrDeviceId?: PartialAudioSettings | string) {
  const settings = useMemo(() => {
    if (audioOrDeviceId == null || typeof audioOrDeviceId === "string") {
      return normalizeAudioSettings({ inputDeviceId: typeof audioOrDeviceId === "string" ? audioOrDeviceId : "" });
    }
    return normalizeAudioSettings(audioOrDeviceId);
  }, [audioOrDeviceId]);

  const [isTestingMic, setIsTestingMic] = useState<boolean>(false);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [isGateOpen, setIsGateOpen] = useState<boolean>(false);
  const [isMonitoring, setIsMonitoring] = useState<boolean>(false);

  const settingsRef = useRef<AudioSettings>(settings);
  settingsRef.current = settings;

  const audioContextRef = useRef<AudioContextWithSinkId | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pipelineRef = useRef<MicProcessingPipelineHandle | null>(null);
  const monitorGainRef = useRef<GainNode | null>(null);
  const silentKeepAliveRef = useRef<GainNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const sessionTokenRef = useRef<number>(0);
  const isTestingRef = useRef<boolean>(false);
  const isMonitoringRef = useRef<boolean>(false);

  const teardownGraph = useCallback(() => {
    sessionTokenRef.current += 1;
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (monitorGainRef.current) {
      try { monitorGainRef.current.disconnect(); } catch {}
      monitorGainRef.current = null;
    }
    if (silentKeepAliveRef.current) {
      try { silentKeepAliveRef.current.disconnect(); } catch {}
      silentKeepAliveRef.current = null;
    }
    if (pipelineRef.current) {
      try { pipelineRef.current.cleanup(); } catch {}
      pipelineRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.enabled = false;
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
  }, []);

  const stopTest = useCallback(() => {
    isTestingRef.current = false;
    isMonitoringRef.current = false;
    setIsTestingMic(false);
    setIsMonitoring(false);
    setMicLevel(0);
    setIsGateOpen(false);
    teardownGraph();
  }, [teardownGraph]);

  const syncMonitoringGraph = useCallback((enableMonitor: boolean) => {
    const ctx = audioContextRef.current;
    const pipeline = pipelineRef.current;
    if (!ctx || !pipeline?.inputGainNode) return;

    if (monitorGainRef.current) {
      try { pipeline.inputGainNode.disconnect(monitorGainRef.current); } catch {}
      try { monitorGainRef.current.disconnect(); } catch {}
      monitorGainRef.current = null;
    }

    if (enableMonitor) {
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      const monitorGain = ctx.createGain();
      const outVol = (settingsRef.current?.outputVolume ?? 100) / 100;
      monitorGain.gain.setValueAtTime(Math.max(0, Math.min(2, outVol)), ctx.currentTime);
      pipeline.inputGainNode.connect(monitorGain);
      monitorGain.connect(ctx.destination);
      monitorGainRef.current = monitorGain;
    }
  }, []);

  const startTest = useCallback(
    async (withMonitoring = false) => {
      teardownGraph();
      const token = sessionTokenRef.current;
      const activeSettings = settingsRef.current;
      const monitorEnabled = Boolean(withMonitoring);

      isTestingRef.current = true;
      isMonitoringRef.current = monitorEnabled;
      setIsTestingMic(true);
      setIsMonitoring(monitorEnabled);

      try {
        const stream = await acquireTestMicStream(activeSettings, { isMonitoring: monitorEnabled });
        if (sessionTokenRef.current !== token) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const audioCtx = createAudioContext48k();
        audioContextRef.current = audioCtx;
        await audioCtx.resume().catch(() => {});

        const outputId =
          activeSettings.outputDeviceId && activeSettings.outputDeviceId !== "default"
            ? activeSettings.outputDeviceId
            : "";
        if (outputId && typeof audioCtx.setSinkId === "function") {
          await audioCtx.setSinkId(outputId).catch(() => {});
        }

        const pipeline = await createMicProcessingPipeline(audioCtx, stream, activeSettings, {
          muted: false,
          onMetrics: ({ levelPercent, isGateOpen: gateOpen }) => {
            if (sessionTokenRef.current !== token) return;
            setMicLevel(typeof levelPercent === "number" ? levelPercent : 0);
            setIsGateOpen(Boolean(gateOpen));
          },
        });

        if (sessionTokenRef.current !== token) {
          pipeline.cleanup();
          audioCtx.close().catch(() => {});
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        pipelineRef.current = pipeline;

        // Keep Web Audio pull loop active through destination even when monitoring is off
        const silentKeepAlive = audioCtx.createGain();
        silentKeepAlive.gain.setValueAtTime(0, audioCtx.currentTime);
        pipeline.inputGainNode.connect(silentKeepAlive);
        silentKeepAlive.connect(audioCtx.destination);
        silentKeepAliveRef.current = silentKeepAlive;

        if (!pipeline.usesWorklet) {
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          pipeline.inputGainNode.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const checkLevel = () => {
            if (sessionTokenRef.current !== token) return;
            analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
            const avg = sum / dataArray.length;
            const percent = Math.min(100, Math.round((avg / 128) * 100));
            setMicLevel(percent);
            setIsGateOpen(
              activeSettings.autoVad === false
                ? percent > (activeSettings.vadThreshold || 50)
                : avg > 8,
            );
            animationFrameRef.current = requestAnimationFrame(checkLevel);
          };
          checkLevel();
        }

        if (isMonitoringRef.current) {
          syncMonitoringGraph(true);
        }
      } catch (err) {
        if (sessionTokenRef.current === token) {
          console.error("Error starting mic test hook:", err);
          stopTest();
        }
      }
    },
    [stopTest, syncMonitoringGraph, teardownGraph],
  );

  const toggleMicTest = useCallback(async () => {
    if (isTestingRef.current) {
      stopTest();
    } else {
      await startTest(false);
    }
  }, [startTest, stopTest]);

  const toggleMonitoring = useCallback(async () => {
    if (!isTestingRef.current) {
      await startTest(true);
      return;
    }
    const next = !isMonitoringRef.current;
    if (next && settingsRef.current?.echoCancellation !== false) {
      await startTest(true);
      return;
    }
    isMonitoringRef.current = next;
    setIsMonitoring(next);
    syncMonitoringGraph(next);
  }, [startTest, syncMonitoringGraph]);

  // Apply live worklet/gain settings while testing
  useEffect(() => {
    if (!isTestingRef.current) return;
    pipelineRef.current?.updateSettings(settings);
    if (monitorGainRef.current && audioContextRef.current) {
      const outVol = (settings.outputVolume ?? 100) / 100;
      monitorGainRef.current.gain.setTargetAtTime(
        Math.max(0, Math.min(2, outVol)),
        audioContextRef.current.currentTime,
        0.02,
      );
    }
  }, [
    settings.inputVolume,
    settings.autoVad,
    settings.vadThreshold,
    settings.inputMode,
    settings.noiseSuppressionMode,
    settings.outputVolume,
  ]);

  // Update monitor output device live
  useEffect(() => {
    if (!isTestingRef.current || !audioContextRef.current) return;
    const outputId =
      settings.outputDeviceId && settings.outputDeviceId !== "default"
        ? settings.outputDeviceId
        : "";
    if (typeof audioContextRef.current.setSinkId === "function") {
      audioContextRef.current.setSinkId(outputId).catch(() => {});
    }
  }, [settings.outputDeviceId]);

  // Stop test if input device changes
  const prevInputIdRef = useRef(settings.inputDeviceId);
  useEffect(() => {
    if (prevInputIdRef.current !== settings.inputDeviceId) {
      prevInputIdRef.current = settings.inputDeviceId;
      if (isTestingRef.current) {
        stopTest();
      }
    }
  }, [settings.inputDeviceId, stopTest]);

  // Restart capture if browser-level constraints change while testing
  const browserNs = resolveBrowserNoiseSuppression(settings);
  const browserAgc = resolveBrowserAutoGainControl(settings);
  const prevHwConstraintsRef = useRef({
    browserNs,
    browserAgc,
    echoCancellation: settings.echoCancellation,
  });
  useEffect(() => {
    const prev = prevHwConstraintsRef.current;
    const changed =
      prev.browserNs !== browserNs ||
      prev.browserAgc !== browserAgc ||
      prev.echoCancellation !== settings.echoCancellation;
    prevHwConstraintsRef.current = {
      browserNs,
      browserAgc,
      echoCancellation: settings.echoCancellation,
    };
    if (changed && isTestingRef.current) {
      startTest(isMonitoringRef.current);
    }
  }, [browserNs, browserAgc, settings.echoCancellation, startTest]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      teardownGraph();
    };
  }, [teardownGraph]);

  return {
    isTestingMic,
    micLevel,
    isGateOpen,
    isMonitoring,
    toggleMicTest,
    toggleMonitoring,
    stopTest,
  };
}

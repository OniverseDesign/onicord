import { useState, useEffect, useCallback } from "react";

async function ensureMicPermission(): Promise<boolean> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    stream.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    return false;
  }
}

interface MediaDeviceGroups {
  inputs: MediaDeviceInfo[];
  outputs: MediaDeviceInfo[];
  videoInputs: MediaDeviceInfo[];
}

async function listAudioDevices(): Promise<MediaDeviceGroups> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const inputs = devices.filter((d) => d.kind === "audioinput");
  const outputs = devices.filter((d) => d.kind === "audiooutput");
  const videoInputs = devices.filter((d) => d.kind === "videoinput");
  return { inputs, outputs, videoInputs };
}

export interface UseAudioDevicesResult extends MediaDeviceGroups {
  devicesLoading: boolean;
  refreshDevices: () => Promise<void>;
}

export function useAudioDevices(active = true): UseAudioDevicesResult {
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [devicesLoading, setDevicesLoading] = useState<boolean>(false);

  const refreshDevices = useCallback(async () => {
    if (!active) return;
    setDevicesLoading(true);
    try {
      let { inputs: ins, outputs: outs, videoInputs: cams } = await listAudioDevices();
      const hasLabels = ins.some((d) => Boolean(d.label && d.label.trim()));
      if (!hasLabels && !window.voiceManager?.localStream) {
        const granted = await ensureMicPermission();
        if (granted) {
          ({ inputs: ins, outputs: outs, videoInputs: cams } = await listAudioDevices());
        }
      }
      setInputs(ins);
      setOutputs(outs);
      setVideoInputs(cams || []);
    } catch (e) {
      console.error("Error refreshing devices:", e);
    } finally {
      setDevicesLoading(false);
    }
  }, [active]);

  useEffect(() => {
    if (active) {
      refreshDevices();
    }
  }, [active, refreshDevices]);

  useEffect(() => {
    if (!active) return;

    const onChange = () => {
      refreshDevices();
    };

    navigator.mediaDevices?.addEventListener("devicechange", onChange);
    return () => {
      navigator.mediaDevices?.removeEventListener("devicechange", onChange);
    };
  }, [active, refreshDevices]);

  return { inputs, outputs, videoInputs, devicesLoading, refreshDevices };
}

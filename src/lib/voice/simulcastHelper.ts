/**
 * Simulcast / SVC helper for multi-peer (>3) WebRTC video/screen senders.
 * Safely guarded so unsupported browsers/codecs fall back cleanly without errors.
 */
export const DEFAULT_SIMULCAST_ENCODINGS = [
  { rid: "l", maxBitrate: 150_000, scaleResolutionDownBy: 4 },
  { rid: "m", maxBitrate: 500_000, scaleResolutionDownBy: 2 },
  { rid: "h", maxBitrate: 1_500_000, scaleResolutionDownBy: 1 },
];

export async function applyAdaptiveSimulcast(
  sender?: RTCRtpSender | null,
  peerCount = 2
): Promise<boolean> {
  if (!sender || typeof sender.getParameters !== "function" || typeof sender.setParameters !== "function") {
    return false;
  }
  try {
    const params = sender.getParameters();
    if (!params || !Array.isArray(params.encodings) || params.encodings.length === 0) {
      return false;
    }

    if (peerCount > 3 && params.encodings.length >= 3) {
      params.encodings = params.encodings.map((enc, idx) => ({
        ...enc,
        active: true,
        maxBitrate: DEFAULT_SIMULCAST_ENCODINGS[idx]?.maxBitrate ?? enc.maxBitrate,
        scaleResolutionDownBy:
          DEFAULT_SIMULCAST_ENCODINGS[idx]?.scaleResolutionDownBy ?? enc.scaleResolutionDownBy,
      }));
      await sender.setParameters(params);
      return true;
    }

    // For small groups (<= 3 peers), allow full quality on primary encoding
    const targetBitrate = peerCount > 3 ? 800_000 : 2_000_000;
    params.encodings[0] = {
      ...params.encodings[0],
      active: true,
      maxBitrate: targetBitrate,
    };
    await sender.setParameters(params);
    return true;
  } catch {
    return false;
  }
}

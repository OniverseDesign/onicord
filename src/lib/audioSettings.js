export const NOISE_SUPPRESSION_MODES = ['off', 'standard', 'ai']

export function resolveNoiseSuppressionMode(audio) {
  if (NOISE_SUPPRESSION_MODES.includes(audio?.noiseSuppressionMode)) {
    return audio.noiseSuppressionMode
  }
  if (audio?.noiseSuppression === false) {
    return 'off'
  }
  return 'ai'
}

export function resolveBrowserNoiseSuppression(audio) {
  return resolveNoiseSuppressionMode(audio) === 'standard'
}

export function resolveBrowserAutoGainControl(audio) {
  if (resolveNoiseSuppressionMode(audio) === 'ai') {
    return false
  }
  return audio?.autoGainControl !== undefined ? Boolean(audio.autoGainControl) : true
}

export const DEFAULT_AUDIO = {
  inputDeviceId: '',
  outputDeviceId: '',
  videoDeviceId: '',
  inputDeviceLabel: '',
  outputDeviceLabel: '',
  videoDeviceLabel: '',
  peerVolumes: {},
  inputVolume: 100,
  outputVolume: 100,
  autoVad: true,
  vadThreshold: 50,
  noiseSuppression: true,
  noiseSuppressionMode: 'ai',
  echoCancellation: true,
  autoGainControl: true,
  inputMode: 'vad',
  pttHotkey: 'Control',
  dynamicsCompression: true,
  autoDucking: true,
  autoDuckingAmount: 50,
}

export function normalizeAudioSettings(audio) {
  const noiseSuppressionMode = resolveNoiseSuppressionMode(audio)
  return {
    inputDeviceId: audio?.inputDeviceId || '',
    outputDeviceId: audio?.outputDeviceId || '',
    videoDeviceId: audio?.videoDeviceId || '',
    inputDeviceLabel: audio?.inputDeviceLabel || '',
    outputDeviceLabel: audio?.outputDeviceLabel || '',
    videoDeviceLabel: audio?.videoDeviceLabel || '',
    peerVolumes: { ...(audio?.peerVolumes || {}) },
    inputVolume: audio?.inputVolume !== undefined ? Number(audio.inputVolume) : 100,
    outputVolume: audio?.outputVolume !== undefined ? Number(audio.outputVolume) : 100,
    autoVad: audio?.autoVad !== undefined ? Boolean(audio.autoVad) : true,
    vadThreshold: audio?.vadThreshold !== undefined ? Number(audio.vadThreshold) : 50,
    noiseSuppression: noiseSuppressionMode !== 'off',
    noiseSuppressionMode,
    echoCancellation: audio?.echoCancellation !== undefined ? Boolean(audio.echoCancellation) : true,
    autoGainControl: audio?.autoGainControl !== undefined ? Boolean(audio.autoGainControl) : true,
    inputMode: audio?.inputMode || 'vad',
    pttHotkey: audio?.pttHotkey || 'Control',
    dynamicsCompression: audio?.dynamicsCompression !== undefined ? Boolean(audio.dynamicsCompression) : true,
    autoDucking: audio?.autoDucking !== undefined ? Boolean(audio.autoDucking) : true,
    autoDuckingAmount: audio?.autoDuckingAmount !== undefined ? Math.min(90, Math.max(10, Number(audio.autoDuckingAmount))) : 50,
  }
}

export function getPeerVolumePercent(peerVolumes, peerId) {
  const v = peerVolumes?.[peerId]
  if (v === undefined || v === null) return 100
  return Math.min(200, Math.max(0, Number(v)))
}

export function peerVolumeToGain(percent) {
  return Math.min(2, Math.max(0, percent / 100))
}


/// <reference types="vite/client" />
/// <reference types="vite-plugin-svgr/client" />

interface ImportMetaEnv {
  readonly VITE_DEMO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  __ONICORD_DEMO__?: boolean;
  __ONICORD_STREAMER_MODE__?: boolean;
  _onicordQualityTimer?: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>;
  _onicordUserNick?: string;
  voiceManager?: { localStream?: MediaStream | null; [key: string]: unknown };
  YT?: unknown;
  EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
  webkitAudioContext?: typeof AudioContext;
}

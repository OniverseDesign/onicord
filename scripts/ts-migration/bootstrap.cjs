#!/usr/bin/env node
/**
 * One-shot TypeScript environment bootstrap for Onicord.
 * Defaults to --dry-run. Pass --apply to write files.
 *
 * Actions:
 *   1. Copy tsconfig.template.json -> tsconfig.json (if missing, or with --force)
 *   2. Emit src/types/electronAPI.generated.d.ts via scripts/generate-electron-api-dts.cjs
 *   3. Create src/types/electronAPI.d.ts merging GeneratedElectronAPI with existing
 *      hand-typed domain interfaces from src/vite-env.d.ts (or clean defaults)
 *   4. Update src/vite-env.d.ts with vite/client, svgr/client, ImportMetaEnv, and
 *      custom window.* globals (without duplicating Window.electronAPI)
 *
 * Usage:
 *   node scripts/ts-migration/bootstrap.cjs           # Dry run
 *   node scripts/ts-migration/bootstrap.cjs --apply   # Write files
 *   node scripts/ts-migration/bootstrap.cjs --apply --force
 */
const fs = require("fs");
const path = require("path");
const { ROOT, relFromRoot } = require("./utils.cjs");
const {
  PRELOAD_PATH,
  OUT_PATH: GENERATED_DTS_PATH,
  parseExposedMembers,
  generateDts,
} = require("../generate-electron-api-dts.cjs");

const args = process.argv.slice(2);
const shouldApply = args.includes("--apply");
const forceOverwrite = args.includes("--force");

const TSCONFIG_TEMPLATE = path.join(ROOT, "tsconfig.template.json");
const TSCONFIG_OUT = path.join(ROOT, "tsconfig.json");
const ELECTRON_API_DTS_OUT = path.join(ROOT, "src", "types", "electronAPI.d.ts");
const VITE_ENV_OUT = path.join(ROOT, "src", "vite-env.d.ts");

const ELECTRON_API_DTS_CONTENT = `// Hand-maintained domain types and ElectronAPI overrides for Onicord.
// Auto-generated IPC members live in ./electronAPI.generated.d.ts.
import type { GeneratedElectronAPI } from "./electronAPI.generated";

export interface Channel {
  id: string;
  type: "text" | "voice";
  name: string;
}

export interface SavedServer {
  id: string;
  name: string;
  roomCode: string;
  isOwner: boolean;
  icon?: string | null;
  channels: Channel[];
  lastChannelId: string;
  createdAt: number;
  lastVisitedAt: number;
}

export interface UserProfile {
  nickname: string;
  avatar: string | null;
  updatedAt?: number;
}

export interface PeerInfo {
  id: string;
  nickname: string;
  avatar: string | null;
}

export interface ChatMessage {
  id: string;
  roomCode: string;
  channelId: string;
  authorId: string;
  authorNickname: string;
  authorAvatar: string | null;
  text: string;
  timestamp: number;
}

export interface VoiceMember {
  peerId: string;
  channelId: string;
  nickname: string;
  avatar: string | null;
  muted: boolean;
  isSelf: boolean;
}

export interface VoiceStateSnapshot {
  localPeerId: string | null;
  members: VoiceMember[];
}

export interface VoiceSignalEvent {
  fromPeerId: string;
  channelId: string;
  signal: unknown;
}

export interface SyncCompleteEvent {
  peerId: string;
  nickname: string;
  messagesAdded: number;
  filesAdded: number;
}

/**
 * Refined signatures that override the auto-generated entries in GeneratedElectronAPI.
 * Add more overrides here as modules migrate to TypeScript.
 */
export interface ElectronAPIOverrides {
  getProfile: () => Promise<UserProfile | null>;
  saveProfile: (profile: UserProfile) => Promise<UserProfile>;
  deleteAccount: () => Promise<{ success: boolean; error?: string }>;
  createRoom: (profile: UserProfile) => Promise<{ code: string }>;
  joinRoom: (code: string, profile: UserProfile) => Promise<{ code: string }>;
  leaveRoom: () => Promise<{ ok: boolean }>;
  getRoomState: () => Promise<{
    roomCode: string | null;
    isHost: boolean;
    peers: PeerInfo[];
  }>;
  listServers: () => Promise<SavedServer[]>;
  createServer: (name: string, profile: UserProfile, icon?: string | null) => Promise<SavedServer>;
  joinServer: (
    code: string,
    name: string,
    profile: UserProfile,
    roomSecret?: string | null,
    keyData?: unknown
  ) => Promise<SavedServer>;
  enterServer: (serverId: string, profile: UserProfile) => Promise<SavedServer>;
  removeServer: (serverId: string) => Promise<{ ok: boolean }>;
  setServerChannel: (serverId: string, channelId: string) => Promise<SavedServer | null>;
  updateServerSettings: (
    serverId: string,
    settings: { name?: string; icon?: string | null; channels?: Channel[] }
  ) => Promise<SavedServer>;
  getChatHistory: (roomCode: string, channelId?: string) => Promise<ChatMessage[]>;
  sendChatMessage: (
    roomCode: string,
    channelId: string,
    text: string,
    options?: { suppressEmbeds?: boolean } | null
  ) => Promise<ChatMessage>;
  onPeerJoined: (callback: (peer: PeerInfo) => void) => () => void;
  onPeerLeft: (callback: (data: { id: string }) => void) => () => void;
  onRoomCreated: (callback: (data: { code: string }) => void) => () => void;
  onRoomJoined: (callback: (data: { code: string }) => void) => () => void;
  onP2PError: (callback: (message: string) => void) => () => void;
  onChatMessage: (callback: (message: ChatMessage) => void) => () => void;
  onSyncComplete: (callback: (data: SyncCompleteEvent) => void) => () => void;
  onServerUpdated: (callback: (server: SavedServer) => void) => () => void;
  joinVoice: (channelId: string) => Promise<VoiceStateSnapshot>;
  leaveVoice: () => Promise<VoiceStateSnapshot>;
  setVoiceMuted: (muted: boolean) => Promise<VoiceStateSnapshot>;
  sendVoiceSignal: (toPeerId: string, channelId: string, signal: unknown) => Promise<{ ok: boolean }>;
  getVoiceState: () => Promise<VoiceStateSnapshot>;
  onVoiceState: (callback: (state: VoiceStateSnapshot) => void) => () => void;
  onVoiceSignal: (callback: (data: VoiceSignalEvent) => void) => () => void;
  onDeepLink: (callback: (code: string) => void) => () => void;
  checkPendingDeepLink: () => Promise<string | null>;
  resolveInvite: (
    code: string,
    profile: UserProfile
  ) => Promise<{
    roomCode: string;
    name: string;
    icon: string | null;
    memberCount: number;
    onlineCount: number;
  }>;
  cancelInviteResolve: (code: string) => void;
  onInviteDetailsUpdated: (
    callback: (details: {
      roomCode: string;
      name?: string;
      icon?: string | null;
      memberCount?: number;
      onlineCount?: number;
    }) => void
  ) => () => void;
}

export type ElectronAPI = Omit<GeneratedElectronAPI, keyof ElectronAPIOverrides> &
  ElectronAPIOverrides;

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
`;

const VITE_ENV_CONTENT = `/// <reference types="vite/client" />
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
  voiceManager?: unknown;
  YT?: unknown;
  EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
  webkitAudioContext?: typeof AudioContext;
}
`;

function main() {
  const generatedDts = generateDts(parseExposedMembers(fs.readFileSync(PRELOAD_PATH, "utf8")));
  const tsconfigContent = fs.readFileSync(TSCONFIG_TEMPLATE, "utf8");

  const ops = [
    {
      path: TSCONFIG_OUT,
      content: tsconfigContent,
      action: fs.existsSync(TSCONFIG_OUT) && !forceOverwrite ? "skip (exists)" : "write",
    },
    {
      path: GENERATED_DTS_PATH,
      content: generatedDts,
      action: "write",
    },
    {
      path: ELECTRON_API_DTS_OUT,
      content: ELECTRON_API_DTS_CONTENT,
      action: fs.existsSync(ELECTRON_API_DTS_OUT) && !forceOverwrite ? "skip (exists)" : "write",
    },
    {
      path: VITE_ENV_OUT,
      content: VITE_ENV_CONTENT,
      action: "write",
    },
  ];

  console.log(
    `[ts-bootstrap] ${shouldApply ? "APPLY" : "DRY RUN"} — planning ${ops.length} operation(s):`
  );
  for (const op of ops) {
    console.log(`  [${op.action}] ${relFromRoot(op.path)}`);
    if (shouldApply && op.action === "write") {
      fs.mkdirSync(path.dirname(op.path), { recursive: true });
      fs.writeFileSync(op.path, op.content, "utf8");
    }
  }

  if (!shouldApply) {
    console.log("\nNo files were modified. Pass --apply to execute bootstrap.");
  } else {
    console.log("\nBootstrap complete. Next: run `npm run ts:preflight` to verify readiness.");
  }
}

main();

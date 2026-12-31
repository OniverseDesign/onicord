// Hand-maintained domain types and ElectronAPI overrides for Onicord.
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
  id?: string;
  nickname?: string;
  avatar?: string | null;
  updatedAt?: number;
  [key: string]: unknown;
}

export interface PeerInfo {
  id: string;
  nickname: string;
  avatar: string | null;
  [key: string]: unknown;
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
  type?: string;
}

export interface LocalEmojiItem {
  id: string;
  shortcode?: string;
  name?: string;
  ext?: string;
  animated?: boolean;
  localPath?: string | null;
  casUri?: string | null;
  packId?: string | null;
}

export interface StreamerModeStatus {
  active: boolean;
  app?: string | null;
}

export interface GamingRequirementItem {
  id: string;
  ready: boolean;
  [key: string]: unknown;
}

export interface GamingRequirementsResult {
  allReady: boolean;
  items?: GamingRequirementItem[];
  [key: string]: unknown;
}

export interface GamingGlobalPermissions {
  gamepad: boolean;
  mouse: boolean;
  keyboard: boolean;
}

export interface LanStatus {
  active: boolean;
  sessionId?: string | null;
  roomCode?: string | null;
  voiceChannelId?: string | null;
  gameName?: string | null;
  mode?: string | null;
  virtualIp?: string | null;
  coordinatorPeerId?: string | null;
  isCoordinator?: boolean;
  playerCount?: number;
  participants?: unknown[];
  defaultPorts?: number[];
  fallbackReason?: string | null;
  [key: string]: unknown;
}

export interface RemotePlayStatus {
  active: boolean;
  sessionId?: string | null;
  roomCode?: string | null;
  voiceChannelId?: string | null;
  gameName?: string | null;
  hostPeerId?: string | null;
  isHost?: boolean;
  hostIp?: string | null;
  maxLocalPlayers?: number;
  playerCount?: number;
  globalPermissions?: GamingGlobalPermissions;
  guests?: unknown[];
  driver?: unknown;
  [key: string]: unknown;
}

export interface BinDownloadProgress {
  tool: string;
  phase?: "downloading" | "extracting" | "ready" | "error" | string;
  percent?: number;
  error?: string;
  [key: string]: unknown;
}

export interface GamingP2PEvent {
  type?: string;
  payload?: {
    voiceChannelId?: string;
    gameName?: string;
    participants?: unknown[];
    offer?: {
      sessionId?: string;
      coordinatorPeerId?: string;
      networkName?: string;
      networkSecret?: string;
      gameName?: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
}

export interface GameActivityInfo {
  name?: string;
  type?: string;
  cover?: string | null;
  exe?: string | null;
  isCatalog?: boolean;
  multiplayer?: unknown;
  [key: string]: unknown;
}

export interface PlaytimeRecord {
  name: string;
  cover: string | null;
  type?: string;
  exe?: string | null;
  isCatalog?: boolean;
  multiplayer?: unknown;
  totalSeconds: number;
  lastPlayed: number;
}

export interface AiStreamEvent {
  requestId?: string;
  type?: "token" | "reasoning" | "tool_calls" | "error" | "done" | string;
  text?: string;
  toolCalls?: Array<{ id: string; name: string; arguments?: unknown; [key: string]: unknown }>;
  aborted?: boolean;
  error?: string;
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
    profile?: UserProfile | null,
    roomSecret?: string | null,
    keyData?: unknown
  ) => Promise<SavedServer>;
  enterServer: (serverId: string, profile: UserProfile) => Promise<SavedServer>;
  removeServer: (serverId: string) => Promise<{ ok: boolean }>;
  setServerChannel: (serverId: string, channelId: string) => Promise<SavedServer | null>;
  updateServerSettings: (
    serverId: string,
    settings: {
      name?: string;
      icon?: string | null;
      banner?: string | null;
      channels?: Array<{ id: string; type: string; name: string; [key: string]: unknown }>;
      directConnectionEnabled?: boolean;
      directIP?: string;
      directPort?: string | number;
      bannedUsers?: string[];
      kickedUsers?: Record<string, number>;
      plugins?: unknown[];
      [key: string]: unknown;
    }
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
  joinVoice: (
    channelId: string,
    options?: { muted?: boolean; deafened?: boolean; roomCode?: string }
  ) => Promise<VoiceStateSnapshot & { error?: string }>;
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
    profile?: UserProfile | null
  ) => Promise<{
    roomCode: string;
    name: string;
    icon: string | null;
    memberCount: number;
    onlineCount: number;
  }>;
  cancelInviteResolve: (code: string) => void;
  listLocalEmojis: () => Promise<LocalEmojiItem[]>;
  diagLog: (level: string, category: string, message: string) => void;
  getStreamerStatus: () => Promise<StreamerModeStatus | null>;
  onStreamerModeDetected: (callback: (data: StreamerModeStatus) => void) => () => void;
  lanStartHost: (payload: unknown) => Promise<LanStatus | null>;
  lanJoinSession: (payload: unknown) => Promise<LanStatus | null>;
  lanLeaveSession: (reason?: string) => Promise<LanStatus | null>;
  lanGetStatus: () => Promise<LanStatus | null>;
  lanGetRequirements: () => Promise<GamingRequirementsResult | null>;
  lanInstallRequirement: (id: string) => Promise<GamingRequirementsResult | null>;
  lanRequestJoinCredentials: (payload: { coordinatorPeerId: string; sessionId?: string }) => Promise<unknown>;
  onLanStatusChanged: (callback: (status: LanStatus) => void) => () => void;
  remotePlayStartHost: (payload: unknown) => Promise<RemotePlayStatus | null>;
  remotePlayJoinSession: (payload: unknown) => Promise<RemotePlayStatus | null>;
  remotePlayLeaveSession: (reason?: string) => Promise<RemotePlayStatus | null>;
  remotePlaySetGlobalPermissions: (payload: Partial<GamingGlobalPermissions>) => Promise<RemotePlayStatus | null>;
  remotePlayRevokeAllInput: () => Promise<RemotePlayStatus | null>;
  remotePlayLaunchMoonlight: (payload: { hostIp?: string | null; appName?: string }) => Promise<unknown>;
  remotePlayGetStatus: () => Promise<RemotePlayStatus | null>;
  remotePlayGetRequirements: (role: "host" | "guest" | string) => Promise<GamingRequirementsResult | null>;
  remotePlayInstallRequirement: (payload: { id: string; role?: string }) => Promise<GamingRequirementsResult | null>;
  onRemotePlayStatusChanged: (callback: (status: RemotePlayStatus) => void) => () => void;
  onBinDownloadProgress: (callback: (payload: BinDownloadProgress) => void) => () => void;
  onGamingP2PEvent: (callback: (event: GamingP2PEvent) => void) => () => void;
  aiGetConfig: () => Promise<Record<string, unknown> | null>;
  aiSaveConfig: (config: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  aiListModels: (opts: { provider?: string; baseUrl?: string; apiKey?: string }) => Promise<{ models?: string[] } | null>;
  aiStreamChat: (payload: { requestId: string; messages: unknown[]; tools: unknown[] }) => Promise<unknown>;
  aiAbortChat: (requestId: string) => Promise<unknown>;
  onAiStreamEvent: (callback: (event: AiStreamEvent) => void) => () => void;
  onAiConfigUpdated: (callback: (config: Record<string, unknown>) => void) => () => void;
  loadPlaytime: () => Promise<Record<string, PlaytimeRecord> | null>;
  savePlaytime: (data: Record<string, PlaytimeRecord>) => Promise<unknown>;
  getCurrentGame: () => Promise<GameActivityInfo | null>;
  onGameActivityChanged: (callback: (game: GameActivityInfo | null) => void) => () => void;
  fetchUploadedLocalPath: (roomCode: string | null | undefined, fileId: string) => Promise<string | null>;
  fetchMediaLocalPath: (fileId: string, roomCode?: string | null) => Promise<string | null>;
  loadProfile: () => Promise<(UserProfile & { serverProfiles?: Record<string, Record<string, unknown>> }) | null>;
  getScreenSources: () => Promise<Array<{ id: string; name?: string; [key: string]: unknown }> | null>;
  sendOSNotification: (title: string, body: string) => void;
  testOSNotification: (title: string, body: string) => Promise<{ success?: boolean; reason?: string } | unknown>;
  getQuickSuggestionsSnapshot: (
    roomCode: string | null | undefined,
    channelId: string
  ) => Promise<{
    pinned: Array<{ normKey: string; text: string; pinOrder?: number }>;
    dismissed: string[];
    phrases: Array<{
      normKey: string;
      text: string;
      totalCount: number;
      baseScore: number;
      afterQuestionCount: number;
      lastUsedAt: number;
      isLocal?: boolean;
    }>;
    words: Array<{
      normWord: string;
      text: string;
      totalCount: number;
      baseScore: number;
      lastUsedAt: number;
    }>;
  } | null>;
  setQuickSuggestionPref: (payload: {
    normKey: string;
    status: "pinned" | "dismissed" | "clear" | string;
    displayText?: string;
  }) => Promise<unknown>;
  on: (event: string, callback: (...args: unknown[]) => void) => () => void;
  execPluginCommand: (
    text: unknown,
    author?: unknown,
    roomCode?: unknown,
    channelId?: unknown
  ) => Promise<unknown>;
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

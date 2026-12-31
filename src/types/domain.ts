import type { FlameDataInput } from "../lib/flameService";

/**
 * Canonical shared domain interfaces for Onicord UI components, hooks, and utilities.
 * Keeps component props structurally compatible across views, modals, and chat subcomponents
 * without duplicating local `*Like` types or resorting to `as never` casts.
 */

export interface AppChannel {
  id: string;
  type?: string;
  name?: string;
  parentId?: string | null;
  nsfw?: boolean;
  isPrivate?: boolean;
  allowedRoles?: string[];
  hasSpeakRestrictions?: boolean;
  disallowedSpeakRoles?: string[];
  [key: string]: unknown;
}

export interface AppRole {
  id: string | number;
  name?: string;
  color?: string;
  position?: number;
  permissions?: Record<string, boolean>;
  [key: string]: unknown;
}

export interface ServerProfileOverride {
  nickname?: string | null;
  avatar?: string | null;
  banner?: string | null;
  customLink?: string | null;
  profileColor?: string | null;
  customStatus?: string | null;
  globalNickname?: string | null;
  updatedAt?: number;
  [key: string]: unknown;
}

export interface AppMember {
  id?: string;
  userId?: string;
  peerId?: string | null;
  nickname?: string | null;
  name?: string;
  globalNickname?: string | null;
  avatar?: string | null;
  banner?: string | null;
  customLink?: string | null;
  profileColor?: string | null;
  customStatus?: string | null;
  status?: string;
  online?: boolean;
  isSelf?: boolean;
  isSpeaking?: boolean;
  isStreaming?: boolean;
  channelId?: string | null;
  roomCode?: string | null;
  joinedAt?: number | null;
  protocolVersion?: number;
  verificationStatus?: string;
  flame?: FlameDataInput | null;
  activity?: { name?: string | null; cover?: string | null; [key: string]: unknown } | null;
  role?: AppRole | null;
  serverProfiles?: Record<string, ServerProfileOverride | undefined>;
  [key: string]: unknown;
}

export interface AppProfile {
  id?: string;
  userId?: string;
  _id?: string;
  nickname?: string;
  name?: string;
  username?: string;
  avatar?: string | null;
  banner?: string | null;
  customLink?: string | null;
  profileColor?: string | null;
  customStatus?: string | null;
  status?: string;
  showRichPresence?: boolean;
  general?: {
    enableOpenGraph?: boolean;
    blurNsfwContent?: boolean;
    enableQuickSuggestions?: boolean;
    zoomLevel?: number;
    enableContinuousAnimations?: boolean;
    [key: string]: unknown;
  };
  audio?: {
    videoDeviceId?: string;
    [key: string]: unknown;
  };
  flame?: FlameDataInput;
  keybindings?: Array<{ id?: string; action: string; shortcut: string }>;
  serverFolders?: unknown[];
  serverOrder?: unknown[];
  serverProfiles?: Record<string, ServerProfileOverride | undefined>;
  isServerProfile?: boolean;
  serverProfileRoomCode?: string;
  [key: string]: unknown;
}

export interface AppServer {
  id?: string;
  code?: string;
  roomCode?: string;
  roomSecret?: string;
  name?: string;
  icon?: string | null;
  banner?: string | null;
  ownerId?: string;
  isOwner?: boolean;
  isDm?: boolean;
  lastChannelId?: string | null;
  channels?: AppChannel[];
  roles?: AppRole[];
  userRoles?: Record<string, string | string[]>;
  savedMembers?: Record<string, { nickname?: string | null; avatar?: string | null; [key: string]: unknown } | undefined>;
  plugins?: Array<string | { id?: string; name?: string; enabled?: boolean; [key: string]: unknown }>;
  bannedUsers?: string[];
  kickedUsers?: Record<string, number>;
  automodSettings?: { enabled?: boolean; [key: string]: unknown } | null;
  allowExecutableFiles?: boolean;
  enforceV2Encryption?: boolean;
  disableFlameSystem?: boolean;
  [key: string]: unknown;
}

export interface ChatReplyRef {
  id?: string;
  authorId?: string | null;
  authorNickname?: string;
  authorAvatar?: string | null;
  isComplement?: boolean;
  complementName?: string | null;
  text?: string;
  [key: string]: unknown;
}

export interface AppChatMessage {
  id?: string;
  clientTempId?: string;
  roomCode?: string;
  channelId?: string;
  authorId?: string;
  userId?: string;
  senderId?: string;
  senderName?: string;
  sender?: string;
  authorNickname?: string;
  authorName?: string;
  authorAvatar?: string | null;
  avatar?: string | null;
  nickname?: string;
  webhookName?: string;
  isWebhook?: boolean;
  isComplement?: boolean;
  complementName?: string;
  addonName?: string;
  user?: { id?: string; nickname?: string; avatar?: string | null };
  text?: string;
  rawText?: string;
  content?: string;
  title?: string | null;
  tags?: string[] | null;
  timestamp?: number;
  edited?: boolean;
  system?: boolean;
  isForwarded?: boolean;
  isEphemeral?: boolean;
  expiresAt?: number | null;
  isSystemMessage?: boolean;
  systemType?: string;
  systemData?: { nickname?: string; [key: string]: unknown };
  replyTo?: ChatReplyRef | null;
  threadParentId?: string | null;
  linkUrl?: string | null;
  hidePreview?: boolean;
  suppressEmbeds?: boolean;
  embeds?: unknown[];
  reactions?: Record<string, string[]>;
  [key: string]: unknown;
}

export interface FileProgressEntry {
  progress?: number;
  done?: boolean;
  error?: string;
  localPath?: string | null;
}

export type FileProgressMap = Record<string, FileProgressEntry>;

export type TFunctionCompat = (key: string, defaultValue?: string) => string;

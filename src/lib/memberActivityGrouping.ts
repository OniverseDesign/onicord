/**
 * Pure helpers for grouping server members by shared Rich Presence activity.
 */

export interface ActivityMultiplayerInput {
  lan?: boolean;
  remotePlay?: boolean;
  defaultPorts?: Array<number | string>;
  maxLocalPlayers?: number | null;
}

export interface ActivityMultiplayerCapabilities {
  lan: boolean;
  remotePlay: boolean;
  defaultPorts: number[];
  maxLocalPlayers: number | null;
}

export interface MemberActivity {
  name?: string;
  type?: string;
  details?: string;
  source?: string;
  cover?: string | null;
  smallCover?: string | null;
  isCatalog?: boolean;
  multiplayer?: ActivityMultiplayerInput | null;
  [key: string]: unknown;
}

export interface ActivityMemberLike {
  id?: string | null;
  userId?: string | null;
  peerId?: string | null;
  channelId?: string | null;
  isSelf?: boolean;
  status?: string;
  online?: boolean;
  activity?: MemberActivity | null;
  [key: string]: unknown;
}

export type CanonicalActivityType = "game" | "movie" | "music" | "app";

export interface ActivityGroupInfo {
  key: string;
  type: CanonicalActivityType;
  displayName: string;
  cover: string | null;
  multiplayer: ActivityMultiplayerCapabilities;
}

export interface ActivityGroup<T extends ActivityMemberLike = ActivityMemberLike> {
  key: string;
  channelId: string;
  type: CanonicalActivityType;
  displayName: string;
  cover: string | null;
  multiplayer: ActivityMultiplayerCapabilities;
  supportsLan: boolean;
  supportsRemotePlay: boolean;
  members: T[];
}

export interface GroupedMembersResult<
  TMember extends ActivityMemberLike = ActivityMemberLike,
  TVoice extends ActivityMemberLike = ActivityMemberLike,
> {
  inVoice: TVoice[];
  online: TMember[];
  offline: TMember[];
  activityGroups: Array<ActivityGroup<TMember>>;
  justOnline: TMember[];
}

const EXCLUDED_ACTIVITY_TYPES = new Set(["launcher"]);

/**
 * Returns a consistent canonical identifier for a member across voice and member lists.
 */
export function getMemberCanonicalId(member?: ActivityMemberLike | null): string | null {
  if (!member) return null;
  if (member.isSelf) {
    return member.id || member.userId || member.peerId || "self";
  }
  return member.id || member.userId || member.peerId || null;
}

/**
 * Returns all non-empty identifiers (id, userId, peerId, plus ::mobile-stripped forms)
 * so members can be matched consistently between members and voiceMembers lists.
 */
function getAllMemberIds(member?: ActivityMemberLike | null): string[] {
  if (!member) return [];
  const ids = new Set<string>();
  for (const raw of [member.id, member.userId, member.peerId]) {
    if (typeof raw === "string" && raw.trim()) {
      const val = raw.trim();
      ids.add(val);
      const stripped = val.replace(/::mobile$/i, "");
      if (stripped) ids.add(stripped);
    }
  }
  return Array.from(ids);
}

/**
 * Normalizes an activity name for case-, whitespace-, and trademark-insensitive matching.
 */
export function normalizeActivityName(name?: string | null): string {
  return String(name || "")
    .replace(/[™®©]/g, "")
    .replace(/[-–—:·|/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Normalizes multiplayer capabilities advertised by a game/emulator activity.
 */
export function getActivityMultiplayerCapabilities(
  activity?: MemberActivity | null
): ActivityMultiplayerCapabilities {
  const mp = activity?.multiplayer;
  if (!mp || typeof mp !== "object") {
    return {
      lan: false,
      remotePlay: false,
      defaultPorts: [],
      maxLocalPlayers: null,
    };
  }

  const defaultPorts = Array.isArray(mp.defaultPorts)
    ? [...new Set(mp.defaultPorts.map((p) => Number(p)).filter((p) => Number.isInteger(p) && p > 0 && p <= 65535))]
    : [];
  const rawMax = mp.maxLocalPlayers;
  const maxLocalPlayers =
    typeof rawMax === "number" && Number.isInteger(rawMax) && rawMax > 0
      ? rawMax
      : null;

  return {
    lan: Boolean(mp.lan),
    remotePlay: Boolean(mp.remotePlay),
    defaultPorts,
    maxLocalPlayers,
  };
}

/**
 * Extracts normalized grouping metadata from a member's activity, or null if the
 * activity should not be grouped (e.g., idle client menus, launchers, or catalogs).
 */
export function getActivityGroupInfo(activity?: MemberActivity | null): ActivityGroupInfo | null {
  if (!activity || !activity.name) return null;
  if (activity.isCatalog === true) return null;

  const rawType = typeof activity.type === "string" ? activity.type.trim().toLowerCase() : "";
  if (rawType && EXCLUDED_ACTIVITY_TYPES.has(rawType)) return null;

  const rawNameLower = String(activity.name).trim().toLowerCase();
  const isMovie =
    rawType === "movie" ||
    rawType === "cinema" ||
    rawType === "watching" ||
    rawNameLower === "cinema" ||
    activity.source === "addon:onicord-cinema";

  let canonicalType: CanonicalActivityType = "game";
  let keyNamespace = "activity";
  if (isMovie) {
    canonicalType = "movie";
    keyNamespace = "movie";
  } else if (rawType === "music" || rawType === "listening") {
    canonicalType = "music";
    keyNamespace = "music";
  } else if (rawType === "app") {
    canonicalType = "app";
    keyNamespace = "activity";
  }

  let rawDisplayName = String(activity.name).trim();
  if (
    isMovie &&
    (rawNameLower === "cinema" || rawNameLower === "pel\u00edcula" || rawNameLower === "movie") &&
    typeof activity.details === "string" &&
    activity.details.trim()
  ) {
    rawDisplayName = activity.details.trim().replace(/^(viendo|watching)\s+/i, "").trim();
  }

  const normalizedName = normalizeActivityName(rawDisplayName);
  if (!normalizedName) return null;

  return {
    key: `${keyNamespace}:${normalizedName}`,
    type: canonicalType,
    displayName: rawDisplayName,
    cover: activity.cover || activity.smallCover || null,
    multiplayer: getActivityMultiplayerCapabilities(activity),
  };
}

/**
 * Partitions members into voice, shared-activity groups, remaining online, and offline.
 *
 * Only activities with 2 or more online members form a group, and each distinct
 * activity gets its own group sorted by member count (descending) then name.
 */
function isMemberOnline(m?: ActivityMemberLike | null): boolean {
  if (!m) return false;
  if (m.status === "invisible" || m.status === "offline") return false;
  if (m.online === false) return false;
  return true;
}

export function groupMembersByActivity<
  TMember extends ActivityMemberLike = ActivityMemberLike,
  TVoice extends ActivityMemberLike = ActivityMemberLike,
>({
  members = [],
  voiceMembers = [],
}: {
  members?: TMember[];
  voiceMembers?: TVoice[];
} = {}): GroupedMembersResult<TMember, TVoice> {
  const safeMembers = Array.isArray(members) ? members : [];
  const safeVoice = Array.isArray(voiceMembers) ? voiceMembers : [];

  const inVoice = safeVoice.filter((m) => m?.channelId);
  const online = safeMembers.filter((m) => isMemberOnline(m));
  const offline = safeMembers.filter((m) => m && !isMemberOnline(m));

  // Build voice channel and fallback activity lookups from voiceMembers.
  // Shared activity groups require members to be in the SAME voice channel.
  const voiceActivityById = new Map<string, MemberActivity>();
  const voiceChannelById = new Map<string, string>();
  let voiceSelfActivity: MemberActivity | null = null;
  let voiceSelfChannelId: string | null = null;
  for (const vm of safeVoice) {
    const vmIds = getAllMemberIds(vm);
    if (vm?.channelId) {
      for (const vid of vmIds) voiceChannelById.set(vid, vm.channelId);
      if (vm.isSelf) voiceSelfChannelId = vm.channelId;
    }
    if (vm?.activity?.name) {
      for (const vid of vmIds) voiceActivityById.set(vid, vm.activity);
      if (vm.isSelf) voiceSelfActivity = vm.activity;
    }
  }

  const groupsByKey = new Map<string, ActivityGroup<TMember>>();
  const memberGroupKeyById = new Map<string, string>();

  for (const m of online) {
    const id = getMemberCanonicalId(m);
    const mIds = getAllMemberIds(m);
    let voiceChannelId: string | null = null;
    for (const mid of mIds) {
      const found = voiceChannelById.get(mid);
      if (found) {
        voiceChannelId = found;
        break;
      }
    }
    if (!voiceChannelId && m.isSelf) {
      voiceChannelId = voiceSelfChannelId;
    }
    if (!voiceChannelId) continue;

    let effectiveActivity: MemberActivity | null = m.activity?.name ? m.activity : null;
    if (!effectiveActivity) {
      for (const mid of mIds) {
        const foundAct = voiceActivityById.get(mid);
        if (foundAct) {
          effectiveActivity = foundAct;
          break;
        }
      }
    }
    if (!effectiveActivity && m.isSelf) {
      effectiveActivity = voiceSelfActivity;
    }

    const info = getActivityGroupInfo(effectiveActivity);
    if (!info) continue;

    const scopedKey = `${voiceChannelId}:${info.key}`;
    let group = groupsByKey.get(scopedKey);
    if (!group) {
      group = {
        key: scopedKey,
        channelId: voiceChannelId,
        type: info.type,
        displayName: info.displayName,
        cover: info.cover,
        multiplayer: {
          lan: info.multiplayer.lan,
          remotePlay: info.multiplayer.remotePlay,
          defaultPorts: [...info.multiplayer.defaultPorts],
          maxLocalPlayers: info.multiplayer.maxLocalPlayers,
        },
        supportsLan: info.multiplayer.lan,
        supportsRemotePlay: info.multiplayer.remotePlay,
        members: [],
      };
      groupsByKey.set(scopedKey, group);
    } else {
      if (!group.cover && info.cover) {
        group.cover = info.cover;
      }
      if (info.multiplayer.lan) {
        group.multiplayer.lan = true;
        group.supportsLan = true;
      }
      if (info.multiplayer.remotePlay) {
        group.multiplayer.remotePlay = true;
        group.supportsRemotePlay = true;
      }
      if (info.multiplayer.defaultPorts.length > 0) {
        group.multiplayer.defaultPorts = [
          ...new Set([...group.multiplayer.defaultPorts, ...info.multiplayer.defaultPorts]),
        ];
      }
      if (
        info.multiplayer.maxLocalPlayers &&
        (!group.multiplayer.maxLocalPlayers || info.multiplayer.maxLocalPlayers > group.multiplayer.maxLocalPlayers)
      ) {
        group.multiplayer.maxLocalPlayers = info.multiplayer.maxLocalPlayers;
      }
    }

    const memberEntry: TMember =
      m.activity?.name || !effectiveActivity
        ? m
        : { ...m, activity: effectiveActivity };

    group.members.push(memberEntry);
    if (id) {
      memberGroupKeyById.set(id, scopedKey);
    }
  }

  const activityGroups: Array<ActivityGroup<TMember>> = [];
  const groupedKeys = new Set<string>();
  const groupedMemberIds = new Set<string>();
  let hasGroupedSelf = false;

  for (const group of groupsByKey.values()) {
    if (group.members.length > 1) {
      activityGroups.push(group);
      groupedKeys.add(group.key);
      for (const gm of group.members) {
        for (const gid of getAllMemberIds(gm)) {
          groupedMemberIds.add(gid);
        }
        if (gm?.isSelf) hasGroupedSelf = true;
      }
    }
  }

  activityGroups.sort((a, b) => {
    if (b.members.length !== a.members.length) {
      return b.members.length - a.members.length;
    }
    return a.displayName.localeCompare(b.displayName);
  });

  const filteredInVoice = inVoice.filter((vm) => {
    if (vm?.isSelf && hasGroupedSelf) return false;
    return !getAllMemberIds(vm).some((vid) => groupedMemberIds.has(vid));
  });

  const justOnline: TMember[] = [];
  for (const m of online) {
    const id = getMemberCanonicalId(m);
    const groupKey = id ? memberGroupKeyById.get(id) : null;
    if (!groupKey || !groupedKeys.has(groupKey)) {
      justOnline.push(m);
    }
  }

  return {
    inVoice: filteredInVoice,
    online,
    offline,
    activityGroups,
    justOnline,
  };
}

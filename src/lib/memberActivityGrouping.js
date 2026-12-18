/**
 * Pure helpers for grouping server members by shared Rich Presence activity.
 */

const EXCLUDED_ACTIVITY_TYPES = new Set(["launcher"]);

/**
 * Returns a consistent canonical identifier for a member across voice and member lists.
 */
export function getMemberCanonicalId(member) {
  if (!member) return null;
  if (member.isSelf) {
    return member.id || member.userId || member.peerId || "self";
  }
  return member.id || member.userId || member.peerId || null;
}

/**
 * Normalizes an activity name for case-, whitespace-, and trademark-insensitive matching.
 */
export function normalizeActivityName(name) {
  return String(name || "")
    .replace(/[™®©]/g, "")
    .replace(/[-–—:·|/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Extracts normalized grouping metadata from a member's activity, or null if the
 * activity should not be grouped (e.g., idle client menus, launchers, or catalogs).
 */
export function getActivityGroupInfo(activity) {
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

  let canonicalType = "game";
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
  };
}

/**
 * Partitions members into voice, shared-activity groups, remaining online, and offline.
 *
 * Only activities with 2 or more online members form a group, and each distinct
 * activity gets its own group sorted by member count (descending) then name.
 */
function isMemberOnline(m) {
  if (!m) return false;
  if (m.status === "invisible" || m.status === "offline") return false;
  if (m.online === false) return false;
  return true;
}

export function groupMembersByActivity({ members = [], voiceMembers = [] } = {}) {
  const safeMembers = Array.isArray(members) ? members : [];
  const safeVoice = Array.isArray(voiceMembers) ? voiceMembers : [];

  const inVoice = safeVoice.filter((m) => m?.channelId);
  const online = safeMembers.filter((m) => isMemberOnline(m));
  const offline = safeMembers.filter((m) => m && !isMemberOnline(m));

  // Build voice channel and fallback activity lookups from voiceMembers.
  // Shared activity groups require members to be in the SAME voice channel.
  const voiceActivityById = new Map();
  const voiceChannelById = new Map();
  let voiceSelfActivity = null;
  let voiceSelfChannelId = null;
  for (const vm of safeVoice) {
    const id = getMemberCanonicalId(vm);
    if (vm?.channelId) {
      if (id) voiceChannelById.set(id, vm.channelId);
      if (vm.isSelf) voiceSelfChannelId = vm.channelId;
    }
    if (vm?.activity?.name) {
      if (id) voiceActivityById.set(id, vm.activity);
      if (vm.isSelf) voiceSelfActivity = vm.activity;
    }
  }

  const groupsByKey = new Map();
  const memberGroupKeyById = new Map();

  for (const m of online) {
    const id = getMemberCanonicalId(m);
    const voiceChannelId =
      (id ? voiceChannelById.get(id) : null) ||
      (m.isSelf ? voiceSelfChannelId : null);
    if (!voiceChannelId) continue;

    const effectiveActivity = m.activity?.name
      ? m.activity
      : (id ? voiceActivityById.get(id) : null) || (m.isSelf ? voiceSelfActivity : null);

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
        members: [],
      };
      groupsByKey.set(scopedKey, group);
    } else if (!group.cover && info.cover) {
      group.cover = info.cover;
    }

    const memberEntry =
      m.activity?.name || !effectiveActivity
        ? m
        : { ...m, activity: effectiveActivity };

    group.members.push(memberEntry);
    if (id) {
      memberGroupKeyById.set(id, scopedKey);
    }
  }

  const activityGroups = [];
  const groupedKeys = new Set();
  const groupedMemberIds = new Set();
  let hasGroupedSelf = false;

  for (const group of groupsByKey.values()) {
    if (group.members.length > 1) {
      activityGroups.push(group);
      groupedKeys.add(group.key);
      for (const gm of group.members) {
        const gid = getMemberCanonicalId(gm);
        if (gid) groupedMemberIds.add(gid);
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
    const vid = getMemberCanonicalId(vm);
    return !vid || !groupedMemberIds.has(vid);
  });

  const justOnline = [];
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

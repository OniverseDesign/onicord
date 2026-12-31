import type { FlameDataInput } from "../../../lib/flameService";

export interface MemberRole {
  id: string | number;
  [key: string]: unknown;
}

export interface MemberRecord {
  id?: string;
  userId?: string;
  peerId?: string | null;
  nickname?: string | null;
  globalNickname?: string | null;
  avatar?: string | null;
  banner?: string | null;
  customLink?: string | null;
  profileColor?: string | null;
  customStatus?: string | null;
  status?: string;
  online?: boolean;
  isSelf?: boolean;
  flame?: FlameDataInput | null;
  activity?: { name?: string | null; cover?: string | null; [key: string]: unknown } | null;
  showRichPresence?: boolean;
  role?: MemberRole | null;
  serverProfiles?: Record<string, Partial<MemberRecord> | undefined>;
  [key: string]: unknown;
}

export interface SanitizedMember extends MemberRecord {
  id: string;
  online: boolean;
  role: MemberRole | null;
  activity: { name?: string | null; cover?: string | null; [key: string]: unknown } | null;
}

export interface BuildSanitizedMembersListParams {
  profile: MemberRecord | null | undefined;
  localEffective?: Partial<MemberRecord> | null;
  peers?: MemberRecord[] | null;
  server?: {
    id?: string;
    roomCode?: string;
    bannedUsers?: string[];
    savedMembers?: Record<string, MemberRecord> | MemberRecord[];
    roles?: MemberRole[];
  } | null;
  activeGame?: { name?: string | null; [key: string]: unknown } | null;
  getHighestRoleForUser: (userId: string | undefined) => MemberRole | null;
  youLabel: string;
}

function baseUserId(id: string | undefined): string | undefined {
  return typeof id === "string" ? id.replace(/::mobile$/i, "") : id;
}

function resolvePeerField<T>(
  savedVal: T | undefined,
  overrideVal: T | undefined,
  baseVal: T,
  requireNonEmpty = false
): T {
  if (savedVal !== undefined) return savedVal;
  if (overrideVal !== undefined && (!requireNonEmpty || (overrideVal !== null && overrideVal !== ""))) {
    return overrideVal;
  }
  return baseVal;
}

export function buildSanitizedMembersList({
  profile,
  localEffective,
  peers,
  server,
  activeGame,
  getHighestRoleForUser,
  youLabel,
}: BuildSanitizedMembersListParams): SanitizedMember[] {
  const seen = new Set<string>();
  const bannedSet = new Set<string>(Array.isArray(server?.bannedUsers) ? server.bannedUsers : []);

  const localStatus = profile?.status || "online";
  const localId = profile?.id || "self";
  const localUser: SanitizedMember = {
    id: localId,
    peerId: null,
    nickname: localEffective?.nickname ?? profile?.nickname ?? youLabel,
    avatar: localEffective?.avatar ?? profile?.avatar,
    banner: localEffective?.banner ?? profile?.banner ?? null,
    isSelf: true,
    online: localStatus !== "invisible",
    status: localStatus,
    customLink: localEffective?.customLink ?? profile?.customLink,
    profileColor: localEffective?.profileColor ?? profile?.profileColor,
    customStatus: localEffective?.customStatus ?? profile?.customStatus,
    globalNickname: profile?.nickname || null,
    flame: profile?.flame,
    activity: profile?.showRichPresence !== false && activeGame?.name ? activeGame : null,
    role: getHighestRoleForUser(profile?.id),
  };
  seen.add(localUser.id);
  const localBaseId = baseUserId(localUser.id);
  if (localBaseId) seen.add(localBaseId);

  const list: SanitizedMember[] = [localUser];
  const serverScopeKey = server?.roomCode ? String(server.roomCode).trim().toUpperCase() : null;
  const savedMembersMap =
    server?.savedMembers && !Array.isArray(server.savedMembers) ? server.savedMembers : null;

  for (const p of peers || []) {
    const actualId = p.userId || p.id || p.peerId;
    if (!actualId) continue;
    if (!p.userId || p.nickname === "Conectando…" || p.nickname === "Conectando...") continue;
    const canonicalId = baseUserId(actualId);
    const canonicalUserId = baseUserId(p.userId);
    if (
      bannedSet.has(actualId) ||
      (canonicalId && bannedSet.has(canonicalId)) ||
      (p.userId && (bannedSet.has(p.userId) || (canonicalUserId && bannedSet.has(canonicalUserId))))
    ) {
      continue;
    }
    if (
      seen.has(actualId) ||
      (canonicalId && seen.has(canonicalId)) ||
      (p.userId && (seen.has(p.userId) || (canonicalUserId && seen.has(canonicalUserId)))) ||
      (p.id && seen.has(p.id)) ||
      (p.peerId && seen.has(p.peerId))
    ) {
      continue;
    }

    seen.add(actualId);
    if (canonicalId) seen.add(canonicalId);
    if (p.userId) seen.add(p.userId);
    if (canonicalUserId) seen.add(canonicalUserId);
    if (p.id) seen.add(p.id);
    if (p.peerId) seen.add(p.peerId);

    const savedInfo =
      (p.userId && savedMembersMap?.[p.userId]) ||
      savedMembersMap?.[actualId] ||
      (p.peerId && savedMembersMap?.[p.peerId]) ||
      undefined;
    const peerServerOverride =
      serverScopeKey && p.serverProfiles
        ? p.serverProfiles[serverScopeKey] ||
          (server?.roomCode ? p.serverProfiles[server.roomCode] : undefined) ||
          (server?.id ? p.serverProfiles[server.id] : undefined) ||
          null
        : null;

    const effNickname = savedInfo?.nickname || peerServerOverride?.nickname || p.nickname;
    const peerStatus = p.status || (p.online === false ? "offline" : "online");
    list.push({
      ...p,
      id: actualId,
      status: peerStatus,
      nickname: effNickname,
      avatar: resolvePeerField(savedInfo?.avatar, peerServerOverride?.avatar, p.avatar, true),
      banner: resolvePeerField(savedInfo?.banner, peerServerOverride?.banner, p.banner ?? null, true),
      customLink: resolvePeerField(savedInfo?.customLink, peerServerOverride?.customLink, p.customLink || ""),
      profileColor: savedInfo?.profileColor || peerServerOverride?.profileColor || p.profileColor,
      customStatus: resolvePeerField(savedInfo?.customStatus, peerServerOverride?.customStatus, p.customStatus || ""),
      globalNickname:
        savedInfo?.globalNickname ||
        peerServerOverride?.globalNickname ||
        p.globalNickname ||
        (effNickname !== p.nickname ? p.nickname : null),
      online: peerStatus !== "invisible" && peerStatus !== "offline" && p.online !== false,
      role: getHighestRoleForUser(actualId),
      activity: p.showRichPresence !== false ? p.activity || null : null,
    });
  }

  if (server?.savedMembers) {
    const savedList = Array.isArray(server.savedMembers)
      ? server.savedMembers
      : Object.values(server.savedMembers);
    for (const m of savedList) {
      const actualId = m?.id || m?.userId;
      const canonicalId = baseUserId(actualId);
      if (!actualId || seen.has(actualId) || (canonicalId && seen.has(canonicalId))) continue;
      if (bannedSet.has(actualId) || (canonicalId && bannedSet.has(canonicalId)) || (m.userId && bannedSet.has(m.userId))) continue;
      seen.add(actualId);
      if (canonicalId) seen.add(canonicalId);
      list.push({
        ...m,
        id: actualId,
        online: false,
        role: getHighestRoleForUser(actualId),
        activity: null,
      });
    }
  }

  const roleIndexMap = new Map<string, number>();
  (server?.roles || []).forEach((r, idx) => {
    if (r?.id !== undefined) roleIndexMap.set(String(r.id), idx);
  });

  return list.sort((a, b) => {
    if (a.role && !b.role) return -1;
    if (!a.role && b.role) return 1;
    if (a.role && b.role) {
      const idxA = roleIndexMap.has(String(a.role.id)) ? roleIndexMap.get(String(a.role.id))! : -1;
      const idxB = roleIndexMap.has(String(b.role.id)) ? roleIndexMap.get(String(b.role.id))! : -1;
      return idxA - idxB;
    }
    return 0;
  });
}

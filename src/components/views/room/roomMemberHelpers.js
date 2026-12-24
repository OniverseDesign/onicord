function baseUserId(id) {
  return typeof id === "string" ? id.replace(/::mobile$/i, "") : id;
}

function resolvePeerField(savedVal, overrideVal, baseVal, requireNonEmpty = false) {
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
}) {
  const seen = new Set();
  const bannedSet = new Set(Array.isArray(server?.bannedUsers) ? server.bannedUsers : []);

  const localStatus = profile?.status || "online";
  const localUser = {
    id: profile?.id || "self",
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
  seen.add(baseUserId(localUser.id));

  const list = [localUser];
  const serverScopeKey = server?.roomCode ? String(server.roomCode).trim().toUpperCase() : null;

  for (const p of peers || []) {
    const actualId = p.userId || p.id || p.peerId;
    if (!actualId) continue;
    if (!p.userId || p.nickname === "Conectando…" || p.nickname === "Conectando...") continue;
    const canonicalId = baseUserId(actualId);
    const canonicalUserId = baseUserId(p.userId);
    if (
      bannedSet.has(actualId) ||
      bannedSet.has(canonicalId) ||
      (p.userId && (bannedSet.has(p.userId) || bannedSet.has(canonicalUserId)))
    ) {
      continue;
    }
    if (
      seen.has(actualId) ||
      seen.has(canonicalId) ||
      (p.userId && (seen.has(p.userId) || seen.has(canonicalUserId))) ||
      (p.id && seen.has(p.id)) ||
      (p.peerId && seen.has(p.peerId))
    ) {
      continue;
    }

    seen.add(actualId);
    seen.add(canonicalId);
    if (p.userId) seen.add(p.userId);
    if (canonicalUserId) seen.add(canonicalUserId);
    if (p.id) seen.add(p.id);
    if (p.peerId) seen.add(p.peerId);

    const savedInfo =
      (p.userId && server?.savedMembers?.[p.userId]) ||
      server?.savedMembers?.[actualId] ||
      (p.peerId && server?.savedMembers?.[p.peerId]);
    const peerServerOverride =
      serverScopeKey && p.serverProfiles
        ? p.serverProfiles[serverScopeKey] || p.serverProfiles[server?.roomCode] || p.serverProfiles[server?.id]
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
      if (!actualId || seen.has(actualId) || seen.has(canonicalId)) continue;
      if (bannedSet.has(actualId) || bannedSet.has(canonicalId) || (m.userId && bannedSet.has(m.userId))) continue;
      seen.add(actualId);
      seen.add(canonicalId);
      list.push({
        ...m,
        id: actualId,
        online: false,
        role: getHighestRoleForUser(actualId),
        activity: null,
      });
    }
  }

  const roleIndexMap = new Map();
  (server?.roles || []).forEach((r, idx) => {
    if (r?.id !== undefined) roleIndexMap.set(String(r.id), idx);
  });

  return list.sort((a, b) => {
    if (a.role && !b.role) return -1;
    if (!a.role && b.role) return 1;
    if (a.role && b.role) {
      const idxA = roleIndexMap.has(String(a.role.id)) ? roleIndexMap.get(String(a.role.id)) : -1;
      const idxB = roleIndexMap.has(String(b.role.id)) ? roleIndexMap.get(String(b.role.id)) : -1;
      return idxA - idxB;
    }
    return 0;
  });
}

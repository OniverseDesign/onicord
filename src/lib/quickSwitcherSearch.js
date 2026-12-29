/**
 * Normalization, scoring, grouping, and recents helpers for QuickSwitcherModal.
 */

const RECENTS_STORAGE_KEY = "onicord_quick_switcher_recents";
const MAX_RECENTS = 6;

export function normalizeSearchText(text) {
  if (!text) return "";
  return text
    .toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function loadQuickSwitcherRecents() {
  try {
    const raw = localStorage.getItem(RECENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function recordQuickSwitcherRecent(itemId) {
  if (!itemId || typeof itemId !== "string") return;
  try {
    const current = loadQuickSwitcherRecents().filter((id) => id !== itemId);
    const next = [itemId, ...current].slice(0, MAX_RECENTS);
    localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function scoreQuickSwitcherItem(item, normalizedQuery, activeServerId = null) {
  if (!normalizedQuery) return 0;

  const label = normalizeSearchText(item.label);
  const hint = normalizeSearchText(item.hint);
  const keywords = Array.isArray(item.keywords)
    ? item.keywords.map((kw) => normalizeSearchText(kw))
    : [];

  let score = 0;

  if (label === normalizedQuery) {
    score = 120;
  } else if (label.startsWith(normalizedQuery)) {
    score = 80;
  } else if (label.split(/[\s\-_:/()]+/).some((word) => word.startsWith(normalizedQuery))) {
    score = 65;
  } else if (label.includes(normalizedQuery)) {
    score = 45;
  }

  for (const kw of keywords) {
    if (!kw) continue;
    if (kw === normalizedQuery) {
      score = Math.max(score, 75);
    } else if (kw.startsWith(normalizedQuery)) {
      score = Math.max(score, 55);
    } else if (kw.includes(normalizedQuery)) {
      score = Math.max(score, 35);
    }
  }

  if (score === 0 && hint.includes(normalizedQuery)) {
    score = 20;
  } else if (score > 0 && hint.includes(normalizedQuery)) {
    score += 5;
  }

  if (score === 0) {
    // Multi-token fallback: every token must appear somewhere across label, hint, or keywords
    const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
    if (tokens.length > 1) {
      const haystack = `${label} ${hint} ${keywords.join(" ")}`;
      if (tokens.every((tok) => haystack.includes(tok))) {
        score = 30;
      }
    }
  }

  if (score > 0) {
    if (activeServerId && item.serverId && item.serverId === activeServerId) {
      score += 8;
    }
    if (item.isRecent) {
      score += 4;
    }
    if (typeof item.priority === "number") {
      score += item.priority;
    }
  }

  return score;
}

const DEFAULT_EMPTY_ORDER = [
  "recents",
  "room",
  "dm",
  "navigation",
  "actions",
  "settings",
];

/**
 * Returns an ordered array of groups:
 *   [{ id: string, label: string, items: Array }]
 * plus a flat ordered list of items for keyboard navigation.
 */
export function buildQuickSwitcherGroups(
  allItems,
  {
    query = "",
    activeServerId = null,
    recentIds = [],
    groupLabels = {},
    maxResults = 32,
  } = {},
) {
  const normalizedQuery = normalizeSearchText(query);
  const recentSet = new Set(recentIds);
  const itemById = new Map(allItems.map((it) => [it.id, it]));

  if (!normalizedQuery) {
    const groups = [];
    const usedIds = new Set();

    const recentItems = recentIds
      .map((id) => itemById.get(id))
      .filter(Boolean)
      .slice(0, MAX_RECENTS);

    if (recentItems.length > 0) {
      groups.push({
        id: "recents",
        label: groupLabels.recents || "Recientes",
        items: recentItems,
      });
      recentItems.forEach((it) => usedIds.add(it.id));
    }

    const buckets = new Map();
    for (const item of allItems) {
      if (usedIds.has(item.id)) continue;
      // On empty query, show room actions, navigation/servers/channels, and a small subset of DMs (skip full settings dump)
      if (item.category === "settings") continue;
      const cat = item.category || "actions";
      if (!buckets.has(cat)) buckets.set(cat, []);
      buckets.get(cat).push(item);
    }

    let remaining = Math.max(0, maxResults - recentItems.length);
    for (const cat of DEFAULT_EMPTY_ORDER) {
      if (cat === "recents" || remaining <= 0) continue;
      const list = buckets.get(cat);
      if (!list || list.length === 0) continue;
      const slice = list.slice(0, Math.min(cat === "navigation" ? 10 : 6, remaining));
      if (slice.length > 0) {
        groups.push({
          id: cat,
          label: groupLabels[cat] || cat,
          items: slice,
        });
        remaining -= slice.length;
      }
    }

    return {
      groups,
      flatItems: groups.flatMap((g) => g.items),
    };
  }

  const scored = [];
  for (const item of allItems) {
    const score = scoreQuickSwitcherItem(
      { ...item, isRecent: recentSet.has(item.id) },
      normalizedQuery,
      activeServerId,
    );
    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, maxResults);

  const groupedMap = new Map();
  for (const entry of top) {
    const cat = entry.item.category || "actions";
    if (!groupedMap.has(cat)) {
      groupedMap.set(cat, { id: cat, bestScore: entry.score, items: [] });
    }
    groupedMap.get(cat).items.push(entry.item);
  }

  const groups = Array.from(groupedMap.values())
    .sort((a, b) => b.bestScore - a.bestScore)
    .map((g) => ({
      id: g.id,
      label: groupLabels[g.id] || g.id,
      items: g.items,
    }));

  return {
    groups,
    flatItems: groups.flatMap((g) => g.items),
  };
}

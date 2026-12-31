/**
 * Normalization, scoring, grouping, and recents helpers for QuickSwitcherModal.
 */

export interface QuickSwitcherItem {
  id: string;
  label?: string;
  hint?: string;
  keywords?: string[];
  category?: string;
  serverId?: string | null;
  isRecent?: boolean;
  priority?: number;
  [key: string]: unknown;
}

export interface QuickSwitcherGroup<T extends QuickSwitcherItem = QuickSwitcherItem> {
  id: string;
  label: string;
  items: T[];
}

export interface BuildQuickSwitcherGroupsOptions {
  query?: string;
  activeServerId?: string | null;
  recentIds?: string[];
  groupLabels?: Record<string, string | undefined>;
  maxResults?: number;
}

const RECENTS_STORAGE_KEY = "onicord_quick_switcher_recents";
const MAX_RECENTS = 6;

export function normalizeSearchText(text?: string | null): string {
  if (!text) return "";
  return text
    .toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function loadQuickSwitcherRecents(): string[] {
  try {
    const raw = localStorage.getItem(RECENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function recordQuickSwitcherRecent(itemId?: string | null): void {
  if (!itemId || typeof itemId !== "string") return;
  try {
    const current = loadQuickSwitcherRecents().filter((id) => id !== itemId);
    const next = [itemId, ...current].slice(0, MAX_RECENTS);
    localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function scoreQuickSwitcherItem(
  item: QuickSwitcherItem,
  normalizedQuery: string,
  activeServerId: string | null = null
): number {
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
export function buildQuickSwitcherGroups<T extends QuickSwitcherItem = QuickSwitcherItem>(
  allItems: T[],
  {
    query = "",
    activeServerId = null,
    recentIds = [],
    groupLabels = {},
    maxResults = 32,
  }: BuildQuickSwitcherGroupsOptions = {},
): { groups: Array<QuickSwitcherGroup<T>>; flatItems: T[] } {
  const normalizedQuery = normalizeSearchText(query);
  const recentSet = new Set<string>(recentIds);
  const itemById = new Map<string, T>(allItems.map((it) => [it.id, it]));

  if (!normalizedQuery) {
    const groups: Array<QuickSwitcherGroup<T>> = [];
    const usedIds = new Set<string>();

    const recentItems = recentIds
      .map((id) => itemById.get(id))
      .filter((it): it is T => Boolean(it))
      .slice(0, MAX_RECENTS);

    if (recentItems.length > 0) {
      groups.push({
        id: "recents",
        label: groupLabels.recents || "Recientes",
        items: recentItems,
      });
      recentItems.forEach((it) => usedIds.add(it.id));
    }

    const buckets = new Map<string, T[]>();
    for (const item of allItems) {
      if (usedIds.has(item.id)) continue;
      // On empty query, show room actions, navigation/servers/channels, and a small subset of DMs (skip full settings dump)
      if (item.category === "settings") continue;
      const cat = item.category || "actions";
      const list = buckets.get(cat) || [];
      list.push(item);
      buckets.set(cat, list);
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

  const scored: Array<{ item: T; score: number }> = [];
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

  const groupedMap = new Map<string, { id: string; bestScore: number; items: T[] }>();
  for (const entry of top) {
    const cat = entry.item.category || "actions";
    let groupEntry = groupedMap.get(cat);
    if (!groupEntry) {
      groupEntry = { id: cat, bestScore: entry.score, items: [] };
      groupedMap.set(cat, groupEntry);
    }
    groupEntry.items.push(entry.item);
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

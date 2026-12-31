export interface CustomRssFeed {
  url: string;
  label: string;
}

export type RssFeedInput = string | Partial<CustomRssFeed> | null | undefined;

export function normalizeCustomFeeds(list?: RssFeedInput[] | null): CustomRssFeed[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const normalized: CustomRssFeed[] = [];

  for (const entry of list) {
    const rawUrl = typeof entry === "string" ? entry : entry?.url;
    const rawLabel = typeof entry === "string" ? "" : entry?.label;
    const url = String(rawUrl || "").trim();
    if (!url || seen.has(url.toLowerCase())) continue;
    seen.add(url.toLowerCase());
    normalized.push({
      url,
      label: String(rawLabel || "").trim(),
    });
  }
  return normalized;
}

export function autoDetectRssLabel(urlStr?: string | null): string {
  try {
    const u = new URL(String(urlStr || ""));
    const host = u.hostname.toLowerCase();
    if (host.includes("reddit.com")) {
      const sub = u.pathname.match(/\/r\/([^/]+)/i);
      if (sub?.[1]) return `r/${sub[1]}`;
      const user = u.pathname.match(/\/u(?:ser)?\/([^/]+)/i);
      if (user?.[1]) return `u/${user[1]}`;
    }
    if (host === "github.com" || host.endsWith(".github.com")) {
      const gh = u.pathname.match(/^\/([^/]+)\/([^/]+)/);
      if (gh?.[1] && gh?.[2]) return `${gh[1]}/${gh[2]}`;
    }
    return u.hostname.replace(/^www\./i, "");
  } catch {
    return String(urlStr || "RSS");
  }
}

export function resolveRssDisplayLabel(
  feed: RssFeedInput,
  resolvedFeedLabels: Record<string, string | undefined> = {}
): string {
  const url = typeof feed === "string" ? feed : feed?.url;
  const customLabel = typeof feed === "string" ? "" : feed?.label;
  if (customLabel && customLabel.trim()) return customLabel.trim();
  if (url && resolvedFeedLabels?.[url]) return resolvedFeedLabels[url] as string;
  return autoDetectRssLabel(url);
}

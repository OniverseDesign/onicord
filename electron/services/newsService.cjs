const { IdleWorkerPool } = require("../workers/workerRunner.cjs");
const openGraphService = require("./openGraphService.cjs");

const newsParserPool = new IdleWorkerPool("contentParserWorker.cjs", {
  idleTimeoutMs: 60_000,
});

const FEED_CACHE_TTL_MS = 15 * 60 * 1000;
const OG_IMAGE_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_TOPICS = 12;
const MAX_CUSTOM_FEEDS = 10;
const MAX_ITEMS_TOTAL = 40;
const MAX_OG_ENRICH = 12;
const OG_CONCURRENCY = 3;
const MAX_LAZY_ENRICH_BATCH = 6;
const LAZY_ENRICH_CONCURRENCY = 3;
const EMPTY_META_CACHE_TTL_MS = 60 * 1000;

const LOCALE_MAP = {
  "es-AR": { hl: "es-419", gl: "AR", ceid: "AR:es-419" },
  "es-MX": { hl: "es-419", gl: "MX", ceid: "MX:es-419" },
  "es-ES": { hl: "es", gl: "ES", ceid: "ES:es" },
  "en-US": { hl: "en-US", gl: "US", ceid: "US:en" },
  "en-GB": { hl: "en-GB", gl: "GB", ceid: "GB:en" },
  "pt-BR": { hl: "pt-BR", gl: "BR", ceid: "BR:pt-419" },
};

const FETCH_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
};

function resolveLocale(locale = "auto", appLang = "es") {
  if (locale && locale !== "auto" && LOCALE_MAP[locale]) {
    return { key: locale, ...LOCALE_MAP[locale] };
  }
  const normalizedLang = String(appLang || "es").toLowerCase().slice(0, 2);
  if (normalizedLang === "en") return { key: "en-US", ...LOCALE_MAP["en-US"] };
  if (normalizedLang === "pt") return { key: "pt-BR", ...LOCALE_MAP["pt-BR"] };
  return { key: "es-AR", ...LOCALE_MAP["es-AR"] };
}

function isSafePublicHttpUrl(urlStr) {
  if (!urlStr || typeof urlStr !== "string") return false;
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return !openGraphService.isPrivateOrBlockedHost(parsed.hostname);
  } catch {
    return false;
  }
}

function isPlaceholderNewsImage(imgUrl) {
  if (!imgUrl || typeof imgUrl !== "string") return true;
  if (!isSafePublicHttpUrl(imgUrl)) return true;
  const lower = imgUrl.toLowerCase();
  if (
    lower.includes("news.google.com") ||
    lower.includes("gstatic.com") ||
    lower.includes("J6_coFbogxhRI9iM864NL_liGXvsQp2AupsKei7z0cNNfDvGUmWUy20nuUhkREQyrpY4bEeIBuc".toLowerCase()) ||
    lower.includes("favicon")
  ) {
    return true;
  }
  return false;
}

function normalizeTextKey(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function safeIsoDate(raw) {
  if (!raw) return null;
  try {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
  } catch {
    return null;
  }
}

function extractFeedTitle(xmlStr, fallbackUrl) {
  try {
    const channelMatch = xmlStr.match(/<(?:channel|feed)[^>]*>[\s\S]*?<title[^>]*>([\s\S]*?)<\/title>/i);
    if (channelMatch && channelMatch[1]) {
      const cleaned = channelMatch[1]
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
        .replace(/<[^>]+>/g, "")
        .trim();
      if (cleaned) return cleaned;
    }
  } catch {}
  try {
    return new URL(fallbackUrl).hostname.replace(/^www\./i, "");
  } catch {
    return "RSS";
  }
}

function splitTitleAndPublisher(rawTitle, fallbackSource) {
  const title = String(rawTitle || "").trim();
  const sepIndex = title.lastIndexOf(" - ");
  if (sepIndex > 12 && sepIndex < title.length - 3) {
    const cleanTitle = title.slice(0, sepIndex).trim();
    const publisher = title.slice(sepIndex + 3).trim();
    if (publisher && publisher.length <= 64) {
      return { title: cleanTitle, source: publisher };
    }
  }
  return { title, source: fallbackSource || "" };
}

function extractHostnameLabel(urlStr) {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function deriveRssLabel(feedUrl, xmlTitle = "", customLabel = "") {
  const manual = String(customLabel || "").trim();
  if (manual) return manual;

  try {
    const parsed = new URL(feedUrl);
    const host = parsed.hostname.toLowerCase();
    if (host.includes("reddit.com")) {
      const subMatch = parsed.pathname.match(/\/r\/([^/.]+)/i);
      if (subMatch?.[1]) return `r/${subMatch[1]}`;
      const userMatch = parsed.pathname.match(/\/u(?:ser)?\/([^/.]+)/i);
      if (userMatch?.[1]) return `u/${userMatch[1]}`;
    }
    if (host === "github.com" || host.endsWith(".github.com")) {
      const ghMatch = parsed.pathname.match(/^\/([^/]+)\/([^/]+)/);
      if (ghMatch?.[1] && ghMatch?.[2]) return `${ghMatch[1]}/${ghMatch[2]}`;
    }
  } catch {}

  const cleanXmlTitle = String(xmlTitle || "").trim();
  if (cleanXmlTitle) {
    return cleanXmlTitle.length > 40 ? `${cleanXmlTitle.slice(0, 39)}…` : cleanXmlTitle;
  }
  return extractHostnameLabel(feedUrl) || "RSS";
}

function buildRedditJsonUrl(feedUrl) {
  try {
    const parsed = new URL(feedUrl);
    const host = parsed.hostname.toLowerCase();
    if (!host.includes("reddit.com")) return null;

    const cleanPath = parsed.pathname.replace(/\/?\.(?:rss|json)$/i, "").replace(/\/+$/, "");
    if (!cleanPath || cleanPath === "/") return null;

    const jsonPath = `${cleanPath}.json`;
    const out = new URL(`https://www.reddit.com${jsonPath}`);
    parsed.searchParams.forEach((v, k) => out.searchParams.set(k, v));
    if (!out.searchParams.has("limit")) out.searchParams.set("limit", "15");
    out.searchParams.set("raw_json", "1");
    return out.toString();
  } catch {
    return null;
  }
}

function extractRedditPostImage(d) {
  const previewSrc = d?.preview?.images?.[0]?.source?.url;
  if (previewSrc && isSafePublicHttpUrl(previewSrc) && !isPlaceholderNewsImage(previewSrc)) {
    return previewSrc;
  }
  if (d?.url_overridden_by_dest && /\.(jpe?g|png|webp|gif)(?:\?.*)?$/i.test(d.url_overridden_by_dest)) {
    if (isSafePublicHttpUrl(d.url_overridden_by_dest)) return d.url_overridden_by_dest;
  }
  if (d?.thumbnail && isSafePublicHttpUrl(d.thumbnail) && !isPlaceholderNewsImage(d.thumbnail)) {
    return d.thumbnail;
  }
  return null;
}

class NewsService {
  constructor() {
    this.feedCache = new Map();
    this.articleMetaCache = new Map();
  }

  _pruneMap(map, maxSize) {
    while (map.size >= maxSize) {
      const firstKey = map.keys().next().value;
      map.delete(firstKey);
    }
  }

  async _fetchFeedPayload(url, extraHeaders = {}) {
    if (!isSafePublicHttpUrl(url)) {
      throw new Error("Blocked or invalid feed URL");
    }
    const res = await fetch(url, {
      headers: { ...FETCH_HEADERS, ...extraHeaders },
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const contentType = (res.headers?.get?.("content-type") || "").toLowerCase();
    const text = await res.text();
    return { text, contentType };
  }

  async _fetchXml(url) {
    const { text } = await this._fetchFeedPayload(url);
    return text;
  }

  async _parseXmlSafe(xmlStr) {
    try {
      const parsed = await newsParserPool.run({ op: "parseXmlFeed", xmlStr });
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async _parseJsonSafe(jsonStr) {
    try {
      const parsed = await newsParserPool.run({ op: "parseJsonFeed", jsonStr });
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async _resolveGoogleNewsUrl(googleUrl, localeCfg) {
    try {
      const parsed = new URL(googleUrl);
      if (parsed.hostname !== "news.google.com" || !parsed.pathname.includes("/articles/")) {
        return null;
      }

      const htmlRes = await fetch(googleUrl, {
        headers: { "User-Agent": FETCH_HEADERS["User-Agent"] },
        redirect: "follow",
        signal: AbortSignal.timeout(6000),
      });
      if (!htmlRes.ok) return null;
      const html = await htmlRes.text();

      const sg = html.match(/data-n-a-sg="([^"]+)"/)?.[1];
      const ts = html.match(/data-n-a-ts="([^"]+)"/)?.[1];
      const id = html.match(/data-n-a-id="([^"]+)"/)?.[1];
      if (!sg || !ts || !id) return null;

      const rpcPayload = [
        [
          [
            "Fbv4je",
            JSON.stringify([
              "garturlreq",
              [
                [
                  localeCfg.hl,
                  localeCfg.gl,
                  ["FINANCE_TOP_INDICES", "WEB_TEST_1_0_0"],
                  null,
                  null,
                  1,
                  1,
                  localeCfg.ceid,
                  null,
                  180,
                  null,
                  null,
                  null,
                  null,
                  null,
                  0,
                  null,
                  null,
                  [1608992183, 723341000],
                ],
                localeCfg.hl,
                localeCfg.gl,
                1,
                [2, 3, 4, 8],
                1,
                0,
                "655000234",
                0,
                0,
                null,
                0,
              ],
              id,
              Number(ts),
              sg,
            ]),
            null,
            "generic",
          ],
        ],
      ];

      const batchRes = await fetch(
        "https://news.google.com/_/DotsSplashUi/data/batchexecute?rpcids=Fbv4je",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            "User-Agent": FETCH_HEADERS["User-Agent"],
          },
          body: `f.req=${encodeURIComponent(JSON.stringify(rpcPayload))}`,
          signal: AbortSignal.timeout(6000),
        }
      );
      if (!batchRes.ok) return null;
      const batchTxt = await batchRes.text();

      const match = batchTxt.match(/garturlres\\",\\"(https?:\/\/[^\\"]+)/);
      if (!match?.[1]) return null;
      const decodedUrl = match[1]
        .replace(/\\u003d/gi, "=")
        .replace(/\\u0026/gi, "&")
        .replace(/\\\//g, "/");
      return isSafePublicHttpUrl(decodedUrl) ? decodedUrl : null;
    } catch {
      return null;
    }
  }

  async _resolveArticleMeta(item, localeCfg) {
    const origLink = item?.link;
    if (!isSafePublicHttpUrl(origLink)) return null;

    const cached = this.articleMetaCache.get(origLink);
    if (cached) {
      const ttl =
        cached.meta?.image || cached.meta?.description || cached.meta?.realUrl
          ? OG_IMAGE_CACHE_TTL_MS
          : EMPTY_META_CACHE_TTL_MS;
      if (Date.now() - cached.timestamp < ttl) {
        return cached.meta;
      }
    }

    let meta = { image: null, description: null, realUrl: null };
    try {
      const parsedHost = new URL(origLink).hostname;
      let targetUrl = origLink;
      if (parsedHost === "news.google.com") {
        const resolved = await this._resolveGoogleNewsUrl(origLink, localeCfg);
        if (resolved) {
          targetUrl = resolved;
          meta.realUrl = resolved;
        }
      }

      if (!targetUrl.includes("news.google.com/")) {
        const og = await Promise.race([
          openGraphService.fetchOpenGraph(targetUrl),
          new Promise((resolve) => setTimeout(() => resolve(null), 6000)),
        ]);

        if (og?.image && !isPlaceholderNewsImage(og.image)) {
          meta.image = og.image;
        }
        if (
          og?.description &&
          typeof og.description === "string" &&
          !/haz clic para abrir este enlace completo/i.test(og.description)
        ) {
          meta.description = og.description.trim();
        }
      }
    } catch {}

    this._pruneMap(this.articleMetaCache, 250);
    this.articleMetaCache.set(origLink, { meta, timestamp: Date.now() });
    return meta;
  }

  async _enrichArticlesMeta(items, localeCfg) {
    const candidates = items
      .filter((item) => {
        if (!isSafePublicHttpUrl(item.link)) return false;
        const isGoogleLink = item.link.includes("news.google.com/");
        return !item.image || isGoogleLink;
      })
      .slice(0, MAX_OG_ENRICH);
    if (candidates.length === 0) return;

    let cursor = 0;
    const workers = Array.from(
      { length: Math.min(OG_CONCURRENCY, candidates.length) },
      async () => {
        while (cursor < candidates.length) {
          const idx = cursor++;
          const item = candidates[idx];
          const meta = await this._resolveArticleMeta(item, localeCfg);
          if (!meta) continue;
          if (!item.image && meta.image) {
            item.image = meta.image;
          }
          if (meta.description) {
            item.description = meta.description;
          }
          if (meta.realUrl && isSafePublicHttpUrl(meta.realUrl)) {
            item.link = meta.realUrl;
          }
        }
      }
    );

    await Promise.allSettled(workers);
  }

  async _fetchGoogleNewsTopic(topic, localeCfg) {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(
      topic
    )}&hl=${encodeURIComponent(localeCfg.hl)}&gl=${encodeURIComponent(
      localeCfg.gl
    )}&ceid=${encodeURIComponent(localeCfg.ceid)}`;

    const xmlStr = await this._fetchXml(url);
    const rawItems = await this._parseXmlSafe(xmlStr);

    return rawItems
      .map((item) => {
        if (!isSafePublicHttpUrl(item.link)) return null;
        const { title, source } = splitTitleAndPublisher(item.title, item.author || "");
        const resolvedSource = source || extractHostnameLabel(item.link) || "Google News";
        const validImage = item.image && !isPlaceholderNewsImage(item.image) ? item.image : null;
        const pubDate = safeIsoDate(item.pubDate);

        return {
          id: `${normalizeTextKey(topic)}::${item.guid || item.link || title}`,
          title: title || item.title,
          link: item.link,
          description: item.description || "",
          pubDate,
          source: resolvedSource,
          sourceKey: normalizeTextKey(resolvedSource),
          topic,
          image: validImage,
          isCustomFeed: false,
        };
      })
      .filter((item) => item && item.title);
  }

  async _fetchRedditJsonFeed(redditJsonUrl, origFeedUrl, customLabel) {
    const { text } = await this._fetchFeedPayload(redditJsonUrl, {
      Accept: "application/json",
    });
    const parsed = JSON.parse(text);
    const children = parsed?.data?.children;
    if (!Array.isArray(children)) {
      throw new Error("Invalid Reddit JSON response");
    }

    const hostFallback = extractHostnameLabel(origFeedUrl) || "Reddit";
    const resolvedLabel = deriveRssLabel(origFeedUrl, hostFallback, customLabel);

    const items = children
      .map((child) => {
        const d = child?.data;
        if (!d || d.stickied) return null;
        const link = d.permalink ? `https://www.reddit.com${d.permalink}` : d.url;
        if (!isSafePublicHttpUrl(link)) return null;

        const cleanDesc = String(d.selftext || "")
          .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 320);

        const pubDate = d.created_utc
          ? safeIsoDate(new Date(d.created_utc * 1000).toISOString())
          : null;

        return {
          id: `rss::${normalizeTextKey(origFeedUrl)}::${d.id || d.name || link}`,
          title: String(d.title || "").trim(),
          link,
          description: cleanDesc,
          pubDate,
          source: d.domain || resolvedLabel,
          sourceKey: normalizeTextKey(d.domain || resolvedLabel),
          topic: resolvedLabel,
          image: extractRedditPostImage(d),
          isCustomFeed: true,
          feedUrl: origFeedUrl,
        };
      })
      .filter((item) => item && item.title);

    return { items, feedUrl: origFeedUrl, resolvedLabel };
  }

  async _fetchCustomRssFeed(feedEntry) {
    const feedUrl = typeof feedEntry === "string" ? feedEntry : feedEntry.url;
    const customLabel = typeof feedEntry === "string" ? "" : feedEntry.label;

    const redditJsonUrl = buildRedditJsonUrl(feedUrl);
    if (redditJsonUrl) {
      try {
        return await this._fetchRedditJsonFeed(redditJsonUrl, feedUrl, customLabel);
      } catch {
        // Fallback to XML/Atom fetch below if JSON fails
      }
    }

    const { text, contentType } = await this._fetchFeedPayload(feedUrl, {
      Accept:
        "application/rss+xml, application/atom+xml, application/xml, application/json, text/xml;q=0.9, */*;q=0.8",
    });

    const looksJson = contentType.includes("json") || feedUrl.toLowerCase().endsWith(".json");
    const feedTitle = looksJson ? "" : extractFeedTitle(text, feedUrl);
    const rawItems = looksJson ? await this._parseJsonSafe(text) : await this._parseXmlSafe(text);
    const hostFallback = extractHostnameLabel(feedUrl) || feedTitle;
    const resolvedLabel = deriveRssLabel(feedUrl, feedTitle, customLabel);

    const items = rawItems
      .map((item) => {
        if (!isSafePublicHttpUrl(item.link)) return null;
        const source = resolvedLabel || feedTitle || hostFallback;
        const validImage = item.image && !isPlaceholderNewsImage(item.image) ? item.image : null;
        const pubDate = safeIsoDate(item.pubDate);

        return {
          id: `rss::${normalizeTextKey(feedUrl)}::${item.guid || item.link || item.title}`,
          title: item.title,
          link: item.link,
          description: item.description || "",
          pubDate,
          source,
          sourceKey: normalizeTextKey(source || hostFallback),
          topic: resolvedLabel,
          image: validImage,
          isCustomFeed: true,
          feedUrl,
        };
      })
      .filter((item) => item && item.title);

    return { items, feedUrl, resolvedLabel };
  }

  _interleaveAndDeduplicate(buckets) {
    const sortedBuckets = buckets
      .map((list) =>
        [...list].sort((a, b) => {
          const ta = a.pubDate ? Date.parse(a.pubDate) : 0;
          const tb = b.pubDate ? Date.parse(b.pubDate) : 0;
          return tb - ta;
        })
      )
      .filter((list) => list.length > 0);

    const result = [];
    const seenTitles = new Set();
    const seenLinks = new Set();
    let round = 0;

    while (result.length < MAX_ITEMS_TOTAL) {
      let addedInRound = false;
      for (const bucket of sortedBuckets) {
        if (round < bucket.length) {
          const item = bucket[round];
          const titleKey = normalizeTextKey(item.title);
          const linkKey = String(item.link || "").trim();

          if (!seenTitles.has(titleKey) && !seenLinks.has(linkKey)) {
            if (titleKey) seenTitles.add(titleKey);
            if (linkKey) seenLinks.add(linkKey);
            result.push(item);
            if (result.length >= MAX_ITEMS_TOTAL) break;
          }
          addedInRound = true;
        }
      }
      if (!addedInRound) break;
      round++;
    }

    return result;
  }

  async fetchNewsFeed({
    topics = [],
    customFeeds = [],
    locale = "auto",
    appLang = "es",
    forceRefresh = false,
  } = {}) {
    const cleanTopics = Array.from(
      new Set(
        (Array.isArray(topics) ? topics : [])
          .map((t) => String(t || "").trim())
          .filter(Boolean)
      )
    ).slice(0, MAX_TOPICS);

    const feedMap = new Map();
    for (const rawEntry of Array.isArray(customFeeds) ? customFeeds : []) {
      const rawUrl = typeof rawEntry === "string" ? rawEntry : rawEntry?.url;
      const rawLabel = typeof rawEntry === "string" ? "" : rawEntry?.label;
      const trimmedUrl = String(rawUrl || "").trim();
      if (!isSafePublicHttpUrl(trimmedUrl)) continue;
      if (!feedMap.has(trimmedUrl)) {
        feedMap.set(trimmedUrl, {
          url: trimmedUrl,
          label: String(rawLabel || "").trim(),
        });
      }
      if (feedMap.size >= MAX_CUSTOM_FEEDS) break;
    }
    const cleanFeeds = Array.from(feedMap.values());

    const localeCfg = resolveLocale(locale, appLang);

    if (cleanTopics.length === 0 && cleanFeeds.length === 0) {
      return {
        items: [],
        feedLabels: {},
        fetchedAt: Date.now(),
        errors: [],
        localeKey: localeCfg.key,
      };
    }

    const cacheKey = JSON.stringify({
      locale: localeCfg.key,
      topics: [...cleanTopics].sort(),
      feeds: cleanFeeds.map((f) => `${f.url}::${f.label}`).sort(),
    });

    const cached = this.feedCache.get(cacheKey);
    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < FEED_CACHE_TTL_MS) {
      return {
        items: cached.items,
        feedLabels: cached.feedLabels || {},
        fetchedAt: cached.fetchedAt,
        errors: [],
        localeKey: localeCfg.key,
        fromCache: true,
      };
    }

    const tasks = [
      ...cleanTopics.map((topic) => ({
        kind: "topic",
        target: topic,
        promise: this._fetchGoogleNewsTopic(topic, localeCfg),
      })),
      ...cleanFeeds.map((feedEntry) => ({
        kind: "rss",
        target: feedEntry.url,
        promise: this._fetchCustomRssFeed(feedEntry),
      })),
    ];

    const settled = await Promise.allSettled(tasks.map((t) => t.promise));
    const buckets = [];
    const errors = [];
    const feedLabels = {};

    settled.forEach((outcome, index) => {
      if (outcome.status === "fulfilled") {
        if (tasks[index].kind === "rss" && outcome.value && !Array.isArray(outcome.value)) {
          buckets.push(outcome.value.items || []);
          if (outcome.value.feedUrl && outcome.value.resolvedLabel) {
            feedLabels[outcome.value.feedUrl] = outcome.value.resolvedLabel;
          }
        } else {
          buckets.push(outcome.value);
        }
      } else {
        errors.push({
          kind: tasks[index].kind,
          target: tasks[index].target,
          message: outcome.reason?.message || "Fetch error",
        });
      }
    });

    const items = this._interleaveAndDeduplicate(buckets);
    await this._enrichArticlesMeta(items, localeCfg);

    const fetchedAt = Date.now();
    if (items.length > 0) {
      this._pruneMap(this.feedCache, 40);
      this.feedCache.set(cacheKey, { items, feedLabels, fetchedAt });
    }

    return {
      items,
      feedLabels,
      fetchedAt,
      errors,
      localeKey: localeCfg.key,
      fromCache: false,
    };
  }

  async enrichNewsArticles({ items = [], locale = "auto", appLang = "es" } = {}) {
    const localeCfg = resolveLocale(locale, appLang);
    const candidates = (Array.isArray(items) ? items : [])
      .filter((it) => it && isSafePublicHttpUrl(it.link))
      .slice(0, MAX_LAZY_ENRICH_BATCH);

    const updates = {};
    if (candidates.length === 0) return { updates };

    let cursor = 0;
    const workers = Array.from(
      { length: Math.min(LAZY_ENRICH_CONCURRENCY, candidates.length) },
      async () => {
        while (cursor < candidates.length) {
          const idx = cursor++;
          const item = candidates[idx];
          const origLink = item.link;
          const meta = await this._resolveArticleMeta(item, localeCfg);
          if (meta) {
            updates[origLink] = {
              image: meta.image || null,
              description: meta.description || null,
              realUrl:
                meta.realUrl && isSafePublicHttpUrl(meta.realUrl) ? meta.realUrl : null,
            };
          }
        }
      }
    );

    await Promise.allSettled(workers);
    return { updates };
  }
}

module.exports = new NewsService();

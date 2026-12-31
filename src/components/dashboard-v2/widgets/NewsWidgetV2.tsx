import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../../icons/MaterialIcon";
import Tooltip from "../../ui/Tooltip";
import { cn } from "../../../lib/cn";
import { useWidgetLayout } from "../WidgetLayoutContext";
import WidgetShell from "../primitives/WidgetShell";
import NewsInlineSettings, { type NewsPrefs } from "./NewsInlineSettings";
import {
  normalizeCustomFeeds,
  resolveRssDisplayLabel,
} from "../../../lib/bento-v2/newsHelpers";

interface NewsItem {
  id?: string;
  link: string;
  title: string;
  source?: string;
  sourceKey?: string;
  topic?: string;
  feedUrl?: string;
  isCustomFeed?: boolean;
  image?: string | null;
  description?: string;
  pubDate?: string;
  savedAt?: number;
}

interface NewsFeedResponse {
  items?: NewsItem[];
  feedLabels?: Record<string, string>;
  fetchedAt?: number;
}

interface NewsEnrichUpdate {
  image?: string | null;
  description?: string;
  realUrl?: string;
}

const PREFS_STORAGE_KEY = "onicord_v2_news_prefs";
const SAVED_STORAGE_KEY = "onicord_v2_news_saved";
const CACHE_STORAGE_KEY = "onicord_v2_news_cache";
const AUTO_REFRESH_MS = 15 * 60 * 1000;
const STALE_CACHE_MS = 5 * 60 * 1000;
const MAX_SAVED_ITEMS = 50;

function normalizeSourceKey(value: unknown): string {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isSafeHttpUrl(urlStr: unknown): urlStr is string {
  if (!urlStr || typeof urlStr !== "string") return false;
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function getInitialPrefs(): NewsPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NewsPrefs> | null;
      if (parsed && typeof parsed === "object") {
        return {
          topics: Array.isArray(parsed.topics) ? parsed.topics : [],
          customFeeds: normalizeCustomFeeds(parsed.customFeeds),
          locale: typeof parsed.locale === "string" ? parsed.locale : "auto",
          mutedSources: Array.isArray(parsed.mutedSources) ? parsed.mutedSources : [],
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return {
    topics: [],
    customFeeds: [],
    locale: "auto",
    mutedSources: [],
  };
}

function getInitialSaved(): NewsItem[] {
  try {
    const raw = localStorage.getItem(SAVED_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as NewsItem[]) : [];
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function buildPrefsSignature(prefs: NewsPrefs, lang: string | undefined): string {
  const feedUrls = normalizeCustomFeeds(prefs?.customFeeds)
    .map((f) => f.url)
    .sort();
  return JSON.stringify({
    topics: [...(prefs?.topics || [])].sort(),
    customFeeds: feedUrls,
    locale: prefs?.locale || "auto",
    lang: prefs?.locale === "auto" ? String(lang || "es").slice(0, 2) : prefs?.locale,
  });
}

function isMeaningfulExcerpt(description: string | undefined, title: string | undefined): boolean {
  if (!description) return false;
  const cleanDesc = normalizeSourceKey(description);
  const cleanTitle = normalizeSourceKey(title);
  if (!cleanDesc || cleanDesc.length < 24) return false;
  if (cleanTitle && cleanDesc.startsWith(cleanTitle.slice(0, Math.min(24, cleanTitle.length)))) {
    return false;
  }
  return true;
}

function NewsCoverImage({
  src,
  alt,
  source,
  className,
  iconSize = 20,
  loading = false,
  hideOnEmpty = false,
  wrapperClassName = "",
}: {
  src?: string | null;
  alt: string;
  source?: string;
  className?: string;
  iconSize?: number;
  loading?: boolean;
  hideOnEmpty?: boolean;
  wrapperClassName?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    if (hideOnEmpty) return null;
    const monogram = String(source || "").trim().charAt(0).toUpperCase();
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center bento-v2-ink-pill select-none overflow-hidden",
          loading && "animate-pulse",
          className
        )}
      >
        {monogram ? (
          <span className="text-sm font-black tracking-tight opacity-75">{monogram}</span>
        ) : (
          <MaterialIcon name="newspaper" size={iconSize} className="opacity-60" />
        )}
      </div>
    );
  }

  const imgEl = (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn("object-cover select-none", className)}
    />
  );

  if (wrapperClassName) {
    return <div className={wrapperClassName}>{imgEl}</div>;
  }
  return imgEl;
}

export default function NewsWidgetV2() {
  const { t, i18n } = useTranslation();
  const { cols, rows } = useWidgetLayout();

  const [prefs, setPrefs] = useState<NewsPrefs>(() => getInitialPrefs());
  const [savedItems, setSavedItems] = useState<NewsItem[]>(() => getInitialSaved());
  const [items, setItems] = useState<NewsItem[]>([]);
  const [resolvedFeedLabels, setResolvedFeedLabels] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [editing, setEditing] = useState(false);
  const [activeFilter, setActiveFilter] = useState("all");
  const [carouselIdx, setCarouselIdx] = useState(0);
  const [, setEnrichingLinks] = useState<Set<string>>(() => new Set());

  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const requestedEnrichRef = useRef<Set<string>>(new Set());
  const pendingEnrichRef = useRef<Map<string, NewsItem>>(new Map());
  const enrichTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enrichInFlightRef = useRef(false);
  const prefsSignatureRef = useRef("");

  const isOneByOne = cols === 1 && rows === 1;
  const isStrip = rows === 1 && cols > 1;
  const isDiscoverFeed = cols >= 2 && rows >= 3;
  const isCompact = !isOneByOne && !isStrip && !isDiscoverFeed;

  const prefsSignature = useMemo(
    () => buildPrefsSignature(prefs, i18n.language),
    [prefs, i18n.language]
  );
  prefsSignatureRef.current = prefsSignature;

  useEffect(() => {
    requestedEnrichRef.current.clear();
    pendingEnrichRef.current.clear();
  }, [prefsSignature]);

  // Hydrate instant snapshot from localStorage when signature matches
  useEffect(() => {
    try {
      const raw = localStorage.getItem(CACHE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.signature === prefsSignature && Array.isArray(parsed.items)) {
        setItems(parsed.items);
        if (parsed.feedLabels && typeof parsed.feedLabels === "object") {
          setResolvedFeedLabels(parsed.feedLabels);
        }
      }
    } catch {}
  }, [prefsSignature]);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch {}
  }, [prefs]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedItems));
    } catch {}
  }, [savedItems]);

  const fetchFeed = useCallback(
    async ({ forceRefresh = false } = {}) => {
      const hasSources =
        (prefs.topics?.length || 0) > 0 || (prefs.customFeeds?.length || 0) > 0;
      if (!hasSources) {
        setItems([]);
        setErrorMsg("");
        return;
      }

      if (!window.electronAPI?.fetchNewsFeed) {
        setErrorMsg(t("widgets.news.unavailable", "Servicio de noticias no disponible"));
        return;
      }

      if (!forceRefresh) {
        try {
          const rawCache = localStorage.getItem(CACHE_STORAGE_KEY);
          if (rawCache) {
            const parsed = JSON.parse(rawCache);
            if (
              parsed?.signature === prefsSignature &&
              Array.isArray(parsed.items) &&
              parsed.items.length > 0 &&
              Date.now() - (parsed.fetchedAt || 0) < STALE_CACHE_MS
            ) {
              return;
            }
          }
        } catch {}
      }

      if (forceRefresh) {
        requestedEnrichRef.current.clear();
        pendingEnrichRef.current.clear();
      }

      setLoading(true);
      setErrorMsg("");
      try {
        const res = (await window.electronAPI.fetchNewsFeed({
          topics: prefs.topics,
          customFeeds: prefs.customFeeds,
          locale: prefs.locale,
          appLang: i18n.language,
          forceRefresh,
        })) as NewsFeedResponse | null | undefined;

        const nextItems = Array.isArray(res?.items) ? res.items : [];
        const nextFeedLabels =
          res?.feedLabels && typeof res.feedLabels === "object" ? res.feedLabels : {};
        setItems(nextItems);
        setResolvedFeedLabels((prev) => ({ ...prev, ...nextFeedLabels }));

        if (nextItems.length > 0) {
          try {
            localStorage.setItem(
              CACHE_STORAGE_KEY,
              JSON.stringify({
                signature: prefsSignature,
                items: nextItems,
                feedLabels: nextFeedLabels,
                fetchedAt: res?.fetchedAt || Date.now(),
              })
            );
          } catch {}
        }
      } catch {
        setErrorMsg(t("widgets.news.loadError", "No se pudieron cargar las noticias"));
      } finally {
        setLoading(false);
      }
    },
    [prefs.topics, prefs.customFeeds, prefs.locale, i18n.language, prefsSignature, t]
  );

  const initialFetchRef = useRef("");
  useEffect(() => {
    const force = initialFetchRef.current !== "" && initialFetchRef.current !== prefsSignature;
    initialFetchRef.current = prefsSignature;
    fetchFeed({ forceRefresh: force });

    const intervalId = setInterval(() => {
      fetchFeed({ forceRefresh: true });
    }, AUTO_REFRESH_MS);

    return () => clearInterval(intervalId);
  }, [fetchFeed, prefsSignature]);

  const formatRelativeTime = useCallback(
    (isoDate: string | undefined) => {
      if (!isoDate) return "";
      const ts = Date.parse(isoDate);
      if (Number.isNaN(ts)) return "";
      const diffMin = Math.max(1, Math.floor((Date.now() - ts) / 60_000));
      if (diffMin < 60) {
        return t("widgets.news.timeMinutes", { count: diffMin, defaultValue: `${diffMin}m` });
      }
      const diffHours = Math.floor(diffMin / 60);
      if (diffHours < 24) {
        return t("widgets.news.timeHours", { count: diffHours, defaultValue: `${diffHours}h` });
      }
      const diffDays = Math.floor(diffHours / 24);
      return t("widgets.news.timeDays", { count: diffDays, defaultValue: `${diffDays}d` });
    },
    [t]
  );

  const openArticle = useCallback((url: string | undefined) => {
    if (!isSafeHttpUrl(url)) return;
    if (window.electronAPI?.openExternalLink) {
      window.electronAPI.openExternalLink(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }, []);

  const savedLinkSet = useMemo(
    () => new Set(savedItems.map((item) => item.link)),
    [savedItems]
  );

  const toggleSaveItem = useCallback((item: NewsItem, e?: MouseEvent<HTMLButtonElement>) => {
    e?.stopPropagation?.();
    if (!item?.link) return;
    setSavedItems((prev) => {
      const exists = prev.some((entry) => entry.link === item.link);
      if (exists) {
        return prev.filter((entry) => entry.link !== item.link);
      }
      return [{ ...item, savedAt: Date.now() }, ...prev].slice(0, MAX_SAVED_ITEMS);
    });
  }, []);

  const handleMuteSource = useCallback((item: NewsItem, e?: MouseEvent<HTMLButtonElement>) => {
    e?.stopPropagation?.();
    const label = String(item?.source || "").trim();
    const key = item?.sourceKey || normalizeSourceKey(label);
    if (!key) return;
    setPrefs((prev) => {
      const current = prev.mutedSources || [];
      if (current.some((m) => m.key === key)) return prev;
      return {
        ...prev,
        mutedSources: [...current, { key, label: label || key }],
      };
    });
  }, []);

  const mutedKeysSet = useMemo(
    () => new Set((prefs.mutedSources || []).map((m) => m.key)),
    [prefs.mutedSources]
  );

  const visibleItems = useMemo(() => {
    return items.filter((item) => {
      const key = item.sourceKey || normalizeSourceKey(item.source);
      return !mutedKeysSet.has(key);
    });
  }, [items, mutedKeysSet]);

  const normalizedFeeds = useMemo(
    () => normalizeCustomFeeds(prefs.customFeeds),
    [prefs.customFeeds]
  );

  const feedLabelByUrl = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    normalizedFeeds.forEach((feed) => {
      map[feed.url] = resolveRssDisplayLabel(feed, resolvedFeedLabels);
    });
    return map;
  }, [normalizedFeeds, resolvedFeedLabels]);

  const filterChips = useMemo(() => {
    const chips: Array<{ id: string; kind: "topic" | "rss"; label: string; value: string }> = [];
    (prefs.topics || []).forEach((topic) => {
      chips.push({
        id: `topic:${topic}`,
        kind: "topic",
        label: topic,
        value: topic,
      });
    });
    normalizedFeeds.forEach((feed) => {
      chips.push({
        id: `rss:${feed.url}`,
        kind: "rss",
        label: feedLabelByUrl[feed.url] || resolveRssDisplayLabel(feed, resolvedFeedLabels),
        value: feed.url,
      });
    });
    return chips;
  }, [prefs.topics, normalizedFeeds, feedLabelByUrl, resolvedFeedLabels]);

  useEffect(() => {
    if (
      activeFilter !== "all" &&
      activeFilter !== "saved" &&
      !filterChips.some((chip) => chip.id === activeFilter)
    ) {
      setActiveFilter("all");
    }
  }, [activeFilter, filterChips]);

  const filteredItems = useMemo(() => {
    if (activeFilter === "saved") return savedItems;
    if (activeFilter === "all") return visibleItems;
    if (activeFilter.startsWith("rss:")) {
      const targetUrl = activeFilter.slice(4);
      return visibleItems.filter(
        (item) => item.isCustomFeed && item.feedUrl === targetUrl
      );
    }
    if (activeFilter.startsWith("topic:")) {
      const targetTopic = activeFilter.slice(6).toLowerCase();
      return visibleItems.filter(
        (item) =>
          !item.isCustomFeed &&
          String(item.topic || "").toLowerCase() === targetTopic
      );
    }
    return visibleItems;
  }, [activeFilter, savedItems, visibleItems]);

  const getItemBadgeLabel = useCallback(
    (item: NewsItem | null | undefined) => {
      if (item?.isCustomFeed && item.feedUrl && feedLabelByUrl[item.feedUrl]) {
        return feedLabelByUrl[item.feedUrl];
      }
      return item?.topic || "";
    },
    [feedLabelByUrl]
  );

  const flushEnrichBatch = useCallback(async () => {
    if (enrichInFlightRef.current || pendingEnrichRef.current.size === 0) return;
    if (!window.electronAPI?.enrichNewsArticles) return;

    const batch = [];
    for (const [link, item] of pendingEnrichRef.current.entries()) {
      batch.push(item);
      pendingEnrichRef.current.delete(link);
      if (batch.length >= 6) break;
    }
    if (batch.length === 0) return;

    const batchLinks = batch.map((it) => it.link);
    const sigAtStart = prefsSignatureRef.current;
    enrichInFlightRef.current = true;
    setEnrichingLinks((prev) => {
      const next = new Set(prev);
      batchLinks.forEach((l) => next.add(l));
      return next;
    });

    try {
      const res = (await window.electronAPI.enrichNewsArticles({
        items: batch,
        locale: prefs.locale,
        appLang: i18n.language,
      })) as { updates?: Record<string, NewsEnrichUpdate> } | null | undefined;

      const updates = res?.updates;
      if (updates && typeof updates === "object" && Object.keys(updates).length > 0) {
        setItems((prev) => {
          let changed = false;
          const next = prev.map((it) => {
            const meta = updates[it.link];
            if (!meta) return it;
            const nextImg = it.image || meta.image || null;
            const nextDesc = meta.description || it.description;
            const nextLink =
              meta.realUrl && isSafeHttpUrl(meta.realUrl) ? meta.realUrl : it.link;
            if (nextImg !== it.image || nextDesc !== it.description || nextLink !== it.link) {
              changed = true;
              return { ...it, image: nextImg, description: nextDesc, link: nextLink };
            }
            return it;
          });

          if (changed && prefsSignatureRef.current === sigAtStart) {
            try {
              const rawCache = localStorage.getItem(CACHE_STORAGE_KEY);
              if (rawCache) {
                const parsed = JSON.parse(rawCache);
                if (parsed?.signature === sigAtStart) {
                  localStorage.setItem(
                    CACHE_STORAGE_KEY,
                    JSON.stringify({ ...parsed, items: next })
                  );
                }
              }
            } catch {}
          }
          return changed ? next : prev;
        });
      }
    } catch {
    } finally {
      enrichInFlightRef.current = false;
      setEnrichingLinks((prev) => {
        const next = new Set(prev);
        batchLinks.forEach((l) => next.delete(l));
        return next;
      });
      if (pendingEnrichRef.current.size > 0) {
        flushEnrichBatch();
      }
    }
  }, [prefs.locale, i18n.language]);

  const queueEnrichArticle = useCallback(
    (item: NewsItem | null | undefined) => {
      if (!item?.link || !isSafeHttpUrl(item.link)) return;
      const needsEnrich = !item.image || item.link.includes("news.google.com/");
      if (!needsEnrich) return;
      if (requestedEnrichRef.current.has(item.link)) return;

      requestedEnrichRef.current.add(item.link);
      pendingEnrichRef.current.set(item.link, item);

      if (enrichTimerRef.current) clearTimeout(enrichTimerRef.current);
      enrichTimerRef.current = setTimeout(() => {
        flushEnrichBatch();
      }, 120);
    },
    [flushEnrichBatch]
  );

  useEffect(() => {
    return () => {
      if (enrichTimerRef.current) clearTimeout(enrichTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setCarouselIdx(0);
  }, [activeFilter, filteredItems.length]);

  const currentSlide =
    filteredItems.length > 0 ? filteredItems[carouselIdx % filteredItems.length] : null;

  // Lazy-enrich active slide in compact / strip / 1x1 modes
  useEffect(() => {
    if (isDiscoverFeed || editing || !currentSlide) return;
    queueEnrichArticle(currentSlide);
  }, [isDiscoverFeed, editing, currentSlide, queueEnrichArticle]);

  // Lazy-enrich visible Discover cards on scroll or filter switch
  useEffect(() => {
    if (!isDiscoverFeed || editing || activeFilter === "saved") return;
    const rootEl = feedScrollRef.current;
    if (!rootEl || typeof IntersectionObserver === "undefined") return;

    const itemByLink = new Map();
    filteredItems.forEach((it) => {
      if (it?.link) itemByLink.set(it.link, it);
    });

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const link = entry.target.getAttribute("data-enrich-link");
          const matched = link ? itemByLink.get(link) : null;
          if (matched) {
            queueEnrichArticle(matched);
            observer.unobserve(entry.target);
          }
        });
      },
      {
        root: rootEl,
        rootMargin: "240px 0px",
        threshold: 0.01,
      }
    );

    const targets = rootEl.querySelectorAll("[data-enrich-link]");
    targets.forEach((el) => observer.observe(el));

    return () => observer.disconnect();
  }, [isDiscoverFeed, editing, activeFilter, filteredItems, prefsSignature, queueEnrichArticle]);

  const headerControls = (
    <div className="flex items-center gap-1">
      {!editing && (
        <Tooltip content={t("widgets.news.refresh", "Actualizar")} side="bottom">
          <button
            type="button"
            onClick={() => fetchFeed({ forceRefresh: true })}
            className="bento-v2-pill-icon cursor-pointer active:scale-90"
          >
            <MaterialIcon
              name="refresh"
              size={15}
              className={loading ? "animate-spin" : ""}
            />
          </button>
        </Tooltip>
      )}
      <Tooltip
        content={
          editing
            ? t("widgets.news.backToFeed", "Volver al feed")
            : t("widgets.news.configure", "Configurar topics")
        }
        side="bottom"
      >
        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          className="bento-v2-pill-icon cursor-pointer active:scale-90"
        >
          <MaterialIcon name={editing ? "close" : "tune"} size={15} />
        </button>
      </Tooltip>
    </div>
  );

  // Inline Settings View
  if (editing) {
    return (
      <WidgetShell
        title={t("widgets.news.settingsTitle", "Fuentes y Topics")}
        headerRight={headerControls}
        hideHeaderInMicro={false}
      >
        <NewsInlineSettings
          prefs={prefs}
          onChangePrefs={setPrefs}
          resolvedFeedLabels={resolvedFeedLabels}
        />
      </WidgetShell>
    );
  }

  const hasConfiguredSources =
    (prefs.topics?.length || 0) > 0 || (prefs.customFeeds?.length || 0) > 0;

  // Empty / Loading / Error states helper for non-1x1 modes
  const renderEmptyOrStatus = () => {
    if (loading && filteredItems.length === 0) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center gap-1.5 text-center px-3">
          <MaterialIcon name="newspaper" size={24} className="opacity-50 animate-pulse" />
          <p className="text-xs font-semibold bento-v2-ink-muted">
            {t("widgets.news.loading", "Cargando noticias...")}
          </p>
        </div>
      );
    }

    if (!hasConfiguredSources && activeFilter !== "saved") {
      return (
        <div
          className="flex-1 flex flex-col items-center justify-center gap-2 text-center px-3"
          data-no-drag="true"
        >
          <MaterialIcon name="tune" size={24} className="opacity-55" />
          <p className="text-xs font-semibold bento-v2-ink-muted">
            {t("widgets.news.noTopics", "Elige al menos un topic o feed RSS")}
          </p>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="bento-v2-pill bento-v2-ink-pill cursor-pointer"
          >
            {t("widgets.news.configure", "Configurar topics")}
          </button>
        </div>
      );
    }

    if (activeFilter === "saved" && savedItems.length === 0) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center gap-1.5 text-center px-3">
          <MaterialIcon name="bookmark_border" size={24} className="opacity-55" />
          <p className="text-xs font-semibold bento-v2-ink-muted">
            {t("widgets.news.noSaved", "No guardaste noticias todavía")}
          </p>
        </div>
      );
    }

    return (
      <div
        className="flex-1 flex flex-col items-center justify-center gap-2 text-center px-3"
        data-no-drag="true"
      >
        <MaterialIcon name="cloud_off" size={24} className="opacity-55" />
        <p className="text-xs font-semibold bento-v2-ink-muted">
          {errorMsg || t("widgets.news.emptyFeed", "Sin noticias disponibles ahora")}
        </p>
        <button
          type="button"
          onClick={() => fetchFeed({ forceRefresh: true })}
          className="bento-v2-pill bento-v2-ink-pill cursor-pointer"
        >
          {t("widgets.news.retry", "Reintentar")}
        </button>
      </div>
    );
  };

  // === MODE 1: 1x1 Micro Tile ===
  if (isOneByOne) {
    if (!currentSlide) {
      return (
        <WidgetShell hideHeaderInMicro>
          <button
            type="button"
            onClick={() => setEditing(true)}
            data-no-drag="true"
            className="w-full h-full flex flex-col items-center justify-center gap-1 text-center cursor-pointer"
          >
            <MaterialIcon name="newspaper" size={22} className="opacity-70" />
            <span className="text-2xs font-bold bento-v2-ink-muted truncate max-w-full">
              {t("widgets.news.title", "Noticias")}
            </span>
          </button>
        </WidgetShell>
      );
    }

    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => openArticle(currentSlide.link)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openArticle(currentSlide.link);
          }
        }}
        data-no-drag="true"
        className="relative w-full h-full overflow-hidden cursor-pointer group select-none"
      >
        {currentSlide.image ? (
          <>
            <NewsCoverImage
              src={currentSlide.image}
              alt={currentSlide.title}
              source={currentSlide.source}
              className="absolute inset-0 w-full h-full"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-onicord-scrim-heavy via-onicord-scrim to-transparent" />
          </>
        ) : (
          <div className="absolute inset-0 p-2.5 flex items-start justify-start opacity-20">
            <MaterialIcon name="newspaper" size={32} />
          </div>
        )}

        <div
          className={cn(
            "relative z-10 w-full h-full p-2.5 flex flex-col justify-between min-w-0",
            currentSlide.image ? "text-onicord-on-scrim" : ""
          )}
        >
          <div className="flex items-center justify-between gap-1 min-w-0">
            <span
              className={cn(
                "text-2xs font-bold uppercase tracking-wider truncate px-1.5 py-0.5 rounded-full",
                currentSlide.image ? "bg-onicord-scrim" : "bento-v2-ink-pill"
              )}
            >
              {currentSlide.source}
            </span>
            {filteredItems.length > 1 && (
              <Tooltip content={t("widgets.news.nextArticle", "Siguiente noticia")} side="left">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCarouselIdx((idx) => (idx + 1) % filteredItems.length);
                  }}
                  className={cn(
                    "w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 cursor-pointer",
                    currentSlide.image ? "bg-onicord-scrim hover:bg-onicord-scrim-heavy" : "bento-v2-ink-pill"
                  )}
                >
                  <MaterialIcon name="chevron_right" size={14} />
                </button>
              </Tooltip>
            )}
          </div>

          <p className="text-2xs font-extrabold leading-tight line-clamp-3">
            {currentSlide.title}
          </p>
        </div>
      </div>
    );
  }

  // === MODE 2: Horizontal Strip (rows === 1, cols >= 2) ===
  if (isStrip) {
    return (
      <WidgetShell title={t("widgets.news.title", "Noticias")} headerRight={headerControls}>
        {!currentSlide ? (
          <div className="flex-1 flex items-center justify-between gap-2 min-w-0" data-no-drag="true">
            <span className="text-xs bento-v2-ink-muted truncate">
              {loading
                ? t("widgets.news.loading", "Cargando noticias...")
                : t("widgets.news.emptyFeed", "Sin noticias disponibles ahora")}
            </span>
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="bento-v2-pill bento-v2-ink-pill shrink-0 cursor-pointer"
            >
              {t("widgets.news.configure", "Configurar topics")}
            </button>
          </div>
        ) : (
          <div className="flex-1 flex items-center gap-2.5 min-w-0 min-h-0" data-no-drag="true">
            <button
              type="button"
              onClick={() => openArticle(currentSlide.link)}
              className="flex-1 flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
            >
              <NewsCoverImage
                src={currentSlide.image}
                alt={currentSlide.title}
                source={currentSlide.source}
                className="w-11 h-11 rounded-onicord-button shrink-0"
                iconSize={18}
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 text-2xs bento-v2-ink-muted min-w-0">
                  <span className="font-bold truncate">{currentSlide.source}</span>
                  {currentSlide.pubDate && (
                    <>
                      <span>·</span>
                      <span className="shrink-0">{formatRelativeTime(currentSlide.pubDate)}</span>
                    </>
                  )}
                </div>
                <p className="text-xs font-bold leading-snug line-clamp-2 group-hover:underline">
                  {currentSlide.title}
                </p>
              </div>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              <Tooltip
                content={
                  savedLinkSet.has(currentSlide.link)
                    ? t("widgets.news.removeSaved", "Quitar de guardados")
                    : t("widgets.news.saveForLater", "Guardar para después")
                }
                side="top"
              >
                <button
                  type="button"
                  onClick={(e) => toggleSaveItem(currentSlide, e)}
                  className="bento-v2-pill-icon cursor-pointer"
                >
                  <MaterialIcon
                    name={savedLinkSet.has(currentSlide.link) ? "bookmark" : "bookmark_border"}
                    size={15}
                  />
                </button>
              </Tooltip>
              {filteredItems.length > 1 && (
                <>
                  <Tooltip content={t("widgets.news.prevArticle", "Noticia anterior")} side="top">
                    <button
                      type="button"
                      onClick={() =>
                        setCarouselIdx(
                          (idx) => (idx - 1 + filteredItems.length) % filteredItems.length
                        )
                      }
                      className="bento-v2-pill-icon cursor-pointer"
                    >
                      <MaterialIcon name="chevron_left" size={16} />
                    </button>
                  </Tooltip>
                  <Tooltip content={t("widgets.news.nextArticle", "Siguiente noticia")} side="top">
                    <button
                      type="button"
                      onClick={() =>
                        setCarouselIdx((idx) => (idx + 1) % filteredItems.length)
                      }
                      className="bento-v2-pill-icon cursor-pointer"
                    >
                      <MaterialIcon name="chevron_right" size={16} />
                    </button>
                  </Tooltip>
                </>
              )}
            </div>
          </div>
        )}
      </WidgetShell>
    );
  }

  // Shared card action buttons helper (Save + Mute source)
  const renderCardActions = (item: NewsItem, onImageOverlay = false) => {
    const isSaved = savedLinkSet.has(item.link);
    const btnClass = onImageOverlay
      ? "w-7 h-7 rounded-full inline-flex items-center justify-center bg-onicord-scrim hover:bg-onicord-scrim-heavy text-onicord-on-scrim transition-colors cursor-pointer"
      : "w-6 h-6 rounded-full inline-flex items-center justify-center bento-v2-ink-pill opacity-75 hover:opacity-100 transition-opacity cursor-pointer";

    return (
      <div className="flex items-center gap-1 shrink-0" data-no-drag="true">
        <Tooltip
          content={
            isSaved
              ? t("widgets.news.removeSaved", "Quitar de guardados")
              : t("widgets.news.saveForLater", "Guardar para después")
          }
          side="top"
        >
          <button
            type="button"
            onClick={(e) => toggleSaveItem(item, e)}
            className={btnClass}
          >
            <MaterialIcon name={isSaved ? "bookmark" : "bookmark_border"} size={14} />
          </button>
        </Tooltip>
        {activeFilter !== "saved" && (
          <Tooltip
            content={t("widgets.news.hideSource", "Ocultar esta fuente")}
            side="top"
          >
            <button
              type="button"
              onClick={(e) => handleMuteSource(item, e)}
              className={btnClass}
            >
              <MaterialIcon name="visibility_off" size={13} />
            </button>
          </Tooltip>
        )}
      </div>
    );
  };

  // === MODE 3: Compact (2x2, 3x2) -> Focused Single Hero Carousel ===
  if (isCompact) {
    return (
      <WidgetShell title={t("widgets.news.title", "Noticias")} headerRight={headerControls}>
        {!currentSlide ? (
          renderEmptyOrStatus()
        ) : (
          <div className="flex-1 flex flex-col min-h-0 gap-2" data-no-drag="true">
            <div
              role="button"
              tabIndex={0}
              onClick={() => openArticle(currentSlide.link)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openArticle(currentSlide.link);
                }
              }}
              className="flex-1 min-h-0 flex flex-col gap-2 cursor-pointer group"
            >
              <div className="relative flex-1 min-h-14 rounded-onicord-inner overflow-hidden">
                <NewsCoverImage
                  src={currentSlide.image}
                  alt={currentSlide.title}
                  source={currentSlide.source}
                  className="w-full h-full"
                />
                <div className="absolute top-2 right-2">
                  {renderCardActions(currentSlide, Boolean(currentSlide.image))}
                </div>
                {getItemBadgeLabel(currentSlide) && (
                  <span
                    className={cn(
                      "absolute bottom-2 left-2 px-2 py-0.5 rounded-full text-2xs font-bold max-w-[75%] truncate",
                      currentSlide.image
                        ? "bg-onicord-scrim text-onicord-on-scrim"
                        : "bento-v2-ink-pill"
                    )}
                  >
                    {getItemBadgeLabel(currentSlide)}
                  </span>
                )}
              </div>

              <div className="shrink-0 space-y-0.5">
                <div className="flex items-center gap-1.5 text-2xs bento-v2-ink-muted min-w-0">
                  <span className="font-bold truncate">{currentSlide.source}</span>
                  {currentSlide.pubDate && (
                    <>
                      <span>·</span>
                      <span className="shrink-0">{formatRelativeTime(currentSlide.pubDate)}</span>
                    </>
                  )}
                </div>
                <p className="text-xs font-extrabold leading-snug line-clamp-2 group-hover:underline">
                  {currentSlide.title}
                </p>
              </div>
            </div>

            {filteredItems.length > 1 && (
              <div className="shrink-0 flex items-center justify-between gap-2 pt-1 border-t bento-v2-ink-divider">
                <span className="text-2xs font-mono bento-v2-ink-subtle">
                  {(carouselIdx % filteredItems.length) + 1} / {filteredItems.length}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setCarouselIdx(
                        (idx) => (idx - 1 + filteredItems.length) % filteredItems.length
                      )
                    }
                    className="w-6 h-6 rounded-full inline-flex items-center justify-center bento-v2-ink-pill cursor-pointer"
                    aria-label={t("widgets.news.prevArticle", "Noticia anterior")}
                  >
                    <MaterialIcon name="chevron_left" size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCarouselIdx((idx) => (idx + 1) % filteredItems.length)
                    }
                    className="w-6 h-6 rounded-full inline-flex items-center justify-center bento-v2-ink-pill cursor-pointer"
                    aria-label={t("widgets.news.nextArticle", "Siguiente noticia")}
                  >
                    <MaterialIcon name="chevron_right" size={15} />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </WidgetShell>
    );
  }

  // === MODE 4: Unified Google Discover Vertical Feed (2x3 and larger) ===
  return (
    <WidgetShell title={t("widgets.news.title", "Noticias")} headerRight={headerControls}>
      <div className="flex-1 flex flex-col min-h-0 gap-2.5" data-no-drag="true">
        {/* Horizontal Discover Topic / Saved Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto bento-v2-no-scrollbar shrink-0">
          <button
            type="button"
            onClick={() => setActiveFilter("all")}
            className={cn(
              "px-2.5 py-1 rounded-full text-2xs font-bold shrink-0 transition-colors cursor-pointer",
              activeFilter === "all"
                ? "bg-onicord-accent text-onicord-on-accent"
                : "bento-v2-ink-pill bento-v2-ink-muted"
            )}
          >
            {t("widgets.news.filterAll", "Todo")}
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter("saved")}
            className={cn(
              "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-2xs font-bold shrink-0 transition-colors cursor-pointer",
              activeFilter === "saved"
                ? "bg-onicord-accent text-onicord-on-accent"
                : "bento-v2-ink-pill bento-v2-ink-muted"
            )}
          >
            <MaterialIcon name="bookmark" size={12} />
            <span>
              {savedItems.length > 0
                ? `${t("widgets.news.filterSaved", "Guardados")} (${savedItems.length})`
                : t("widgets.news.filterSaved", "Guardados")}
            </span>
          </button>

          {filterChips.map((chip) => {
            const active = activeFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setActiveFilter(chip.id)}
                className={cn(
                  "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-2xs font-bold shrink-0 transition-colors cursor-pointer max-w-40",
                  active
                    ? "bg-onicord-accent text-onicord-on-accent"
                    : "bento-v2-ink-pill bento-v2-ink-muted"
                )}
              >
                {chip.kind === "rss" && (
                  <MaterialIcon name="rss_feed" size={12} className="shrink-0" />
                )}
                <span className="truncate">{chip.label}</span>
              </button>
            );
          })}
        </div>

        {/* Feed Body: single-column Google Discover vertical cards */}
        {filteredItems.length === 0 ? (
          renderEmptyOrStatus()
        ) : (
          <div
            ref={feedScrollRef}
            className="flex-1 min-h-0 overflow-y-auto bento-v2-no-scrollbar pr-0.5 space-y-3"
          >
            {filteredItems.map((item) => {
              const badgeLabel = getItemBadgeLabel(item);
              const needsEnrich = !item.image || item.link.includes("news.google.com/");
              return (
                <article
                  key={item.id || item.link}
                  data-enrich-link={needsEnrich ? item.link : undefined}
                  role="button"
                  tabIndex={0}
                  onClick={() => openArticle(item.link)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openArticle(item.link);
                    }
                  }}
                  className="rounded-onicord-inner overflow-hidden bento-v2-ink-pill transition-colors cursor-pointer group flex flex-col"
                >
                  <NewsCoverImage
                    src={item.image}
                    alt={item.title}
                    source={item.source}
                    hideOnEmpty
                    wrapperClassName="relative w-full aspect-video overflow-hidden"
                    className="w-full h-full"
                    iconSize={26}
                  />

                  <div className="p-3 flex flex-col gap-1.5 min-w-0">
                    <div className="flex items-center gap-1.5 text-2xs bento-v2-ink-muted min-w-0">
                      <span className="font-bold truncate">{item.source}</span>
                      {badgeLabel && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bento-v2-ink-pill font-semibold truncate max-w-32">
                          {item.isCustomFeed && (
                            <MaterialIcon name="rss_feed" size={10} className="shrink-0" />
                          )}
                          <span className="truncate">{badgeLabel}</span>
                        </span>
                      )}
                      {item.pubDate && (
                        <span className="shrink-0 ml-auto">
                          {formatRelativeTime(item.pubDate)}
                        </span>
                      )}
                    </div>

                  <h4 className="text-sm font-extrabold leading-snug line-clamp-3 group-hover:opacity-85 transition-opacity">
                    {item.title}
                  </h4>

                  {isMeaningfulExcerpt(item.description, item.title) && (
                    <p className="text-xs bento-v2-ink-muted leading-relaxed line-clamp-3">
                      {item.description}
                    </p>
                  )}

                  <div className="pt-1.5 mt-0.5 border-t bento-v2-ink-divider flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-2xs bento-v2-ink-subtle">
                      <MaterialIcon name="open_in_new" size={12} />
                    </span>
                    {renderCardActions(item, false)}
                  </div>
                </div>
              </article>
              );
            })}
          </div>
        )}
      </div>
    </WidgetShell>
  );
}

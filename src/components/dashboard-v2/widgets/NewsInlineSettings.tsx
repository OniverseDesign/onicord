import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../../icons/MaterialIcon";
import Tooltip from "../../ui/Tooltip";
import { cn } from "../../../lib/cn";
import {
  normalizeCustomFeeds,
  resolveRssDisplayLabel,
} from "../../../lib/bento-v2/newsHelpers";

interface MutedNewsSource {
  key: string;
  label: string;
}

interface CustomNewsFeedInput {
  url: string;
  label?: string;
}

export interface NewsPrefs {
  topics?: string[];
  customFeeds?: Array<CustomNewsFeedInput | string>;
  mutedSources?: MutedNewsSource[];
  locale?: string;
  [key: string]: unknown;
}

export interface NewsInlineSettingsProps {
  prefs: NewsPrefs;
  onChangePrefs: (updater: (prev: NewsPrefs) => NewsPrefs) => void;
  resolvedFeedLabels?: Record<string, string>;
}

const SUGGESTED_CATEGORY_KEYS = [
  "tech",
  "gaming",
  "movies",
  "science",
  "sports",
  "design",
  "economy",
  "music",
];

const REGION_OPTIONS = [
  { id: "auto", key: "widgets.news.regions.auto", fallback: "Automático (idioma de Onicord)" },
  { id: "es-AR", key: "widgets.news.regions.esAR", fallback: "Español · Argentina / LATAM" },
  { id: "es-MX", key: "widgets.news.regions.esMX", fallback: "Español · México" },
  { id: "es-ES", key: "widgets.news.regions.esES", fallback: "Español · España" },
  { id: "en-US", key: "widgets.news.regions.enUS", fallback: "English · United States" },
  { id: "en-GB", key: "widgets.news.regions.enGB", fallback: "English · United Kingdom" },
  { id: "pt-BR", key: "widgets.news.regions.ptBR", fallback: "Português · Brasil" },
];

export default function NewsInlineSettings({
  prefs,
  onChangePrefs,
  resolvedFeedLabels = {},
}: NewsInlineSettingsProps) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState("topics");
  const [topicInput, setTopicInput] = useState("");
  const [rssInput, setRssInput] = useState("");
  const [rssLabelInput, setRssLabelInput] = useState("");
  const [rssError, setRssError] = useState("");

  const topics = prefs?.topics || [];
  const customFeeds = normalizeCustomFeeds(prefs?.customFeeds);
  const mutedSources = prefs?.mutedSources || [];
  const locale = prefs?.locale || "auto";

  const hasTopic = (label: string) =>
    topics.some((item) => item.toLowerCase() === String(label || "").trim().toLowerCase());

  const handleAddTopic = (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault?.();
    const cleaned = topicInput.trim();
    if (!cleaned) return;
    if (!hasTopic(cleaned) && topics.length < 12) {
      onChangePrefs((prev) => ({
        ...prev,
        topics: [...(prev.topics || []), cleaned],
      }));
    }
    setTopicInput("");
  };

  const handleRemoveTopic = (target: string) => {
    onChangePrefs((prev) => ({
      ...prev,
      topics: (prev.topics || []).filter((item) => item !== target),
    }));
  };

  const handleToggleSuggested = (label: string) => {
    if (hasTopic(label)) {
      onChangePrefs((prev) => ({
        ...prev,
        topics: (prev.topics || []).filter(
          (item) => item.toLowerCase() !== label.toLowerCase()
        ),
      }));
    } else if (topics.length < 12) {
      onChangePrefs((prev) => ({
        ...prev,
        topics: [...(prev.topics || []), label],
      }));
    }
  };

  const handleAddRss = (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault?.();
    const raw = rssInput.trim();
    if (!raw) return;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        setRssError(t("widgets.news.rssInvalidUrl", "Ingresa una URL http:// o https:// válida"));
        return;
      }
      const normalized = parsed.toString();
      const manualLabel = rssLabelInput.trim();
      if (
        !customFeeds.some((f) => f.url.toLowerCase() === normalized.toLowerCase()) &&
        customFeeds.length < 10
      ) {
        onChangePrefs((prev) => ({
          ...prev,
          customFeeds: [
            ...normalizeCustomFeeds(prev.customFeeds),
            { url: normalized, label: manualLabel },
          ],
        }));
      }
      setRssInput("");
      setRssLabelInput("");
      setRssError("");
    } catch {
      setRssError(t("widgets.news.rssInvalidUrl", "Ingresa una URL http:// o https:// válida"));
    }
  };

  const handleRemoveRss = (feedUrl: string) => {
    onChangePrefs((prev) => ({
      ...prev,
      customFeeds: normalizeCustomFeeds(prev.customFeeds).filter(
        (f) => f.url !== feedUrl
      ),
    }));
  };

  const handleUnmuteSource = (sourceKey: string) => {
    onChangePrefs((prev) => ({
      ...prev,
      mutedSources: (prev.mutedSources || []).filter((m) => m.key !== sourceKey),
    }));
  };

  const formatFeedHost = (urlStr: string) => {
    try {
      const u = new URL(urlStr);
      return `${u.hostname.replace(/^www\./i, "")}${u.pathname !== "/" ? u.pathname : ""}`;
    } catch {
      return urlStr;
    }
  };

  const tabs = [
    { id: "topics", label: t("widgets.news.tabs.topics", "Topics") },
    { id: "rss", label: t("widgets.news.tabs.rss", "RSS") },
    { id: "region", label: t("widgets.news.tabs.region", "Región") },
    {
      id: "muted",
      label:
        mutedSources.length > 0
          ? `${t("widgets.news.tabs.muted", "Ocultos")} (${mutedSources.length})`
          : t("widgets.news.tabs.muted", "Ocultos"),
    },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 gap-2" data-no-drag="true">
      <div className="flex items-center gap-1 overflow-x-auto bento-v2-no-scrollbar shrink-0">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "px-2.5 py-1 rounded-full text-2xs font-bold uppercase tracking-wide shrink-0 transition-colors cursor-pointer",
                active
                  ? "bg-onicord-accent text-onicord-on-accent"
                  : "bento-v2-ink-pill bento-v2-ink-muted"
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto bento-v2-no-scrollbar pr-0.5 space-y-2.5">
        {activeTab === "topics" && (
          <>
            <form onSubmit={handleAddTopic} className="flex items-center gap-1.5">
              <input
                type="text"
                value={topicInput}
                onChange={(e) => setTopicInput(e.target.value)}
                placeholder={t("widgets.news.topicPlaceholder", "Añadir tema libre (ej. IA, F1)...")}
                className="flex-1 min-w-0 rounded-onicord-button px-2.5 py-1.5 text-xs font-medium bento-v2-ink-pill outline-none placeholder:opacity-60"
              />
              <Tooltip content={t("widgets.news.addTopic", "Añadir topic")} side="top">
                <button
                  type="submit"
                  className="bento-v2-pill-icon cursor-pointer shrink-0 active:scale-90"
                >
                  <MaterialIcon name="add" size={16} />
                </button>
              </Tooltip>
            </form>

            {topics.length > 0 && (
              <div className="space-y-1">
                <p className="text-2xs font-bold uppercase tracking-wider bento-v2-ink-subtle">
                  {t("widgets.news.activeTopics", "Tus topics")}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {topics.map((topic) => (
                    <span
                      key={topic}
                      className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full text-2xs font-semibold bento-v2-ink-pill"
                    >
                      <span className="truncate max-w-36">{topic}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTopic(topic)}
                        className="inline-flex items-center justify-center rounded-full opacity-75 hover:opacity-100 cursor-pointer"
                        aria-label={t("widgets.news.removeTopic", "Quitar topic")}
                      >
                        <MaterialIcon name="close" size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <p className="text-2xs font-bold uppercase tracking-wider bento-v2-ink-subtle">
                {t("widgets.news.suggestedTopics", "Sugeridos")}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTED_CATEGORY_KEYS.map((catKey) => {
                  const label = t(`widgets.news.categories.${catKey}`, catKey);
                  const active = hasTopic(label);
                  return (
                    <button
                      key={catKey}
                      type="button"
                      onClick={() => handleToggleSuggested(label)}
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-2xs font-semibold transition-colors cursor-pointer",
                        active
                          ? "bg-onicord-accent/20 border border-onicord-accent/40"
                          : "bento-v2-ink-pill bento-v2-ink-muted"
                      )}
                    >
                      <MaterialIcon name={active ? "check" : "add"} size={12} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {activeTab === "rss" && (
          <>
            <form onSubmit={handleAddRss} className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <input
                  type="url"
                  value={rssInput}
                  onChange={(e) => {
                    setRssInput(e.target.value);
                    if (rssError) setRssError("");
                  }}
                  placeholder={t("widgets.news.rssPlaceholder", "Pegar URL RSS o Atom (https://...)...")}
                  className="flex-1 min-w-0 rounded-onicord-button px-2.5 py-1.5 text-xs font-medium bento-v2-ink-pill outline-none placeholder:opacity-60"
                />
                <Tooltip content={t("widgets.news.addRss", "Añadir feed RSS")} side="top">
                  <button
                    type="submit"
                    className="bento-v2-pill-icon cursor-pointer shrink-0 active:scale-90"
                  >
                    <MaterialIcon name="rss_feed" size={15} />
                  </button>
                </Tooltip>
              </div>
              <input
                type="text"
                value={rssLabelInput}
                onChange={(e) => setRssLabelInput(e.target.value)}
                placeholder={t(
                  "widgets.news.rssNamePlaceholder",
                  "Nombre (opcional, se autodetecta)"
                )}
                className="w-full rounded-onicord-button px-2.5 py-1 text-xs font-medium bento-v2-ink-pill outline-none placeholder:opacity-60"
              />
              {rssError && (
                <p className="text-2xs text-danger font-medium">{rssError}</p>
              )}
            </form>

            {customFeeds.length === 0 ? (
              <p className="text-xs bento-v2-ink-muted py-2">
                {t(
                  "widgets.news.noCustomFeeds",
                  "Opcional: añade URLs RSS/Atom de tus blogs o medios favoritos."
                )}
              </p>
            ) : (
              <div className="space-y-1">
                {customFeeds.map((feed) => (
                  <div
                    key={feed.url}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-onicord-button bento-v2-ink-pill"
                  >
                    <div className="min-w-0 flex items-center gap-1.5">
                      <MaterialIcon name="rss_feed" size={13} className="shrink-0 opacity-75" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">
                          {resolveRssDisplayLabel(feed, resolvedFeedLabels)}
                        </p>
                        <p className="text-2xs bento-v2-ink-subtle truncate">
                          {formatFeedHost(feed.url)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveRss(feed.url)}
                      className="shrink-0 opacity-75 hover:opacity-100 cursor-pointer"
                      aria-label={t("widgets.news.removeRss", "Eliminar feed")}
                    >
                      <MaterialIcon name="close" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {activeTab === "region" && (
          <div className="space-y-1">
            {REGION_OPTIONS.map((opt) => {
              const selected = locale === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    onChangePrefs((prev) => ({
                      ...prev,
                      locale: opt.id,
                    }))
                  }
                  className={cn(
                    "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-onicord-button text-xs font-semibold text-left transition-colors cursor-pointer",
                    selected
                      ? "bg-onicord-accent/20 border border-onicord-accent/40"
                      : "bento-v2-ink-pill bento-v2-ink-muted"
                  )}
                >
                  <span className="truncate">{t(opt.key, opt.fallback)}</span>
                  {selected && <MaterialIcon name="check" size={14} className="shrink-0" />}
                </button>
              );
            })}
          </div>
        )}

        {activeTab === "muted" && (
          <>
            {mutedSources.length === 0 ? (
              <p className="text-xs bento-v2-ink-muted py-2">
                {t(
                  "widgets.news.noMutedSources",
                  "No ocultaste ningún medio todavía. Puedes silenciar fuentes desde cualquier noticia."
                )}
              </p>
            ) : (
              <div className="space-y-1">
                {mutedSources.map((src) => (
                  <div
                    key={src.key}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-onicord-button bento-v2-ink-pill"
                  >
                    <span className="text-xs font-semibold truncate">{src.label}</span>
                    <button
                      type="button"
                      onClick={() => handleUnmuteSource(src.key)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold bento-v2-ink-pill cursor-pointer shrink-0"
                    >
                      <MaterialIcon name="visibility" size={12} />
                      <span>{t("widgets.news.unmuteSource", "Mostrar")}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

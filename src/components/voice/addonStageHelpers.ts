const SUBTITLE_PRIO_TAIL = ["fre", "fra", "fr", "ita", "it", "ger", "deu", "de", "jap", "ja", "kor", "ko"];

const SUBTITLE_PRIO_BY_LANG: Readonly<Record<string, readonly string[]>> = Object.freeze({
  es: ["spa", "es", "es-419", "lat", "latino", "eng", "en", "pob", "pt-br", "por", "pt"],
  en: ["eng", "en", "spa", "es", "es-419", "lat", "pob", "pt-br", "por", "pt"],
  pt: ["pob", "pt-br", "por", "pt", "eng", "en", "spa", "es", "es-419", "lat"],
});

const SUBTITLE_PRIO_MAPS: Readonly<Record<string, Map<string, number>>> = Object.freeze(
  Object.fromEntries(
    Object.entries(SUBTITLE_PRIO_BY_LANG).map(([lang, list]) => {
      const rankMap = new Map<string, number>();
      [...list, ...SUBTITLE_PRIO_TAIL].forEach((code, idx) => {
        if (!rankMap.has(code)) rankMap.set(code, idx);
      });
      return [lang, rankMap];
    })
  )
);

export interface DirectMediaPayload {
  type?: string;
  streamUrl?: string;
  url?: string;
  mediaType?: string;
  title?: string;
  cover?: string | null;
  logo?: string | null;
  banner?: string | null;
  subtitles?: SubtitleItem[];
  isChannel?: boolean;
  syncMode?: string;
  isSyncHost?: boolean;
  activity?: { cover?: string | null; [key: string]: unknown } | null;
  [key: string]: unknown;
}

export interface SubtitleItem {
  id?: string | number;
  lang?: string;
  label?: string;
  subtitleFileName?: string;
  [key: string]: unknown;
}

export interface OrganizedSubtitle extends SubtitleItem {
  id: string;
  lang: string;
  label: string;
}

export function isDirectMediaPayload(data: DirectMediaPayload | null | undefined): data is DirectMediaPayload {
  return Boolean(
    data &&
      data.type !== "game" &&
      (data.streamUrl ||
        data.mediaType === "video" ||
        (data.type === "movie" && (data.url || data.streamUrl)))
  );
}

export function buildDirectMediaGame(data: DirectMediaPayload | null | undefined): DirectMediaPayload | null {
  if (!isDirectMediaPayload(data)) return null;
  const resolvedUrl = data.streamUrl || data.url;
  return {
    ...data,
    title: data.title,
    streamUrl: resolvedUrl,
    url: resolvedUrl,
    type: "movie",
    mediaType: "video",
    cover: data.cover || data.activity?.cover || null,
    logo: data.logo || null,
    banner: data.banner || null,
    subtitles: data.subtitles || [],
    isChannel: Boolean(data.isChannel),
    syncMode: data.syncMode || "group",
    isSyncHost: data.isSyncHost !== false,
  };
}

export function extractTrackersFromUrlOrList(...sources: Array<string | string[] | null | undefined>): string[] {
  const set = new Set<string>();
  const addTracker = (val: unknown) => {
    if (typeof val !== "string") return;
    const cleaned = val.replace(/^tracker:/i, "").trim();
    if (
      cleaned.startsWith("udp://") ||
      cleaned.startsWith("http://") ||
      cleaned.startsWith("https://") ||
      cleaned.startsWith("ws://") ||
      cleaned.startsWith("wss://")
    ) {
      set.add(cleaned);
    }
  };
  for (const src of sources) {
    if (!src) continue;
    if (typeof src === "string") {
      if (src.includes("tr=")) {
        try {
          const parsed = new URL(src);
          parsed.searchParams.getAll("tr").forEach(addTracker);
        } catch {
          // ignore invalid URL
        }
      } else {
        addTracker(src);
      }
    } else if (Array.isArray(src)) {
      src.forEach(addTracker);
    }
  }
  return Array.from(set);
}

export interface OrganizeSubtitlesOptions {
  currentLang?: string;
  formatLanguageName: (code: string) => string;
  t: (key: string) => string;
}

export function organizeSubtitlesList(
  rawSubs: SubtitleItem[] | null | undefined,
  { currentLang = "es", formatLanguageName, t }: OrganizeSubtitlesOptions
): OrganizedSubtitle[] {
  if (!Array.isArray(rawSubs) || rawSubs.length === 0) return [];

  const grouped = new Map<string, SubtitleItem[]>();
  for (const s of rawSubs) {
    const code = (s.lang || "des").toLowerCase().trim();
    if (!grouped.has(code)) grouped.set(code, []);
    grouped.get(code)!.push(s);
  }

  const rankMap = SUBTITLE_PRIO_MAPS[currentLang] || SUBTITLE_PRIO_MAPS.es;
  const sortedCodes = Array.from(grouped.keys()).sort((a, b) => {
    const idxA = rankMap.has(a) ? rankMap.get(a)! : -1;
    const idxB = rankMap.has(b) ? rankMap.get(b)! : -1;
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return formatLanguageName(a).localeCompare(formatLanguageName(b));
  });

  const organized: OrganizedSubtitle[] = [];
  for (const code of sortedCodes) {
    const langName = formatLanguageName(code);
    const list = (grouped.get(code) || []).slice(0, 3);
    list.forEach((sub, i) => {
      let tag = "";
      const fn = (sub.subtitleFileName || sub.label || "").toLowerCase();
      if (fn.includes("forced") || fn.includes("forzado")) tag = t("stage.forcedTag");
      else if (fn.includes("sdh") || fn.includes("cc")) tag = " (SDH)";
      else if (list.length > 1) tag = ` #${i + 1}`;

      organized.push({
        ...sub,
        id: String(sub.id || `${code}_${i}`),
        lang: code,
        label: `${langName}${tag}`,
      });
    });
  }

  return organized;
}

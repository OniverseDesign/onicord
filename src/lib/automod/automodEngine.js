import { getActiveWordList } from "./wordLists.js";
import { normalizeForAutomod, normalizeWord } from "./normalizeText.js";

export const DEFAULT_AUTOMOD_SETTINGS = {
  enabled: false,
  defaultAction: "censor", // "censor" | "delete" | "warn"
  presets: { es: false, en: false },
  customWords: [],
  rules: {
    words: { enabled: true, action: "censor" },
    spam: {
      enabled: false,
      action: "delete",
      maxMessages: 5,
      windowSec: 5,
      blockDuplicates: true,
    },
    links: {
      enabled: false,
      action: "delete",
      mode: "blacklist", // "all" | "blacklist" | "whitelist"
      domains: [],
    },
    mentions: {
      enabled: false,
      action: "warn",
      maxMentions: 5,
    },
    caps: {
      enabled: false,
      action: "warn",
      thresholdPercent: 75,
      minLength: 12,
    },
  },
  exemptRoleIds: [],
  exemptChannelIds: [],
  exemptUserIds: [],
};

export function mergeAutomodDefaults(raw) {
  if (!raw || typeof raw !== "object") {
    return structuredClone(DEFAULT_AUTOMOD_SETTINGS);
  }
  return {
    ...DEFAULT_AUTOMOD_SETTINGS,
    ...raw,
    presets: {
      ...DEFAULT_AUTOMOD_SETTINGS.presets,
      ...(raw.presets || {}),
    },
    rules: {
      words: { ...DEFAULT_AUTOMOD_SETTINGS.rules.words, ...(raw.rules?.words || {}) },
      spam: { ...DEFAULT_AUTOMOD_SETTINGS.rules.spam, ...(raw.rules?.spam || {}) },
      links: { ...DEFAULT_AUTOMOD_SETTINGS.rules.links, ...(raw.rules?.links || {}) },
      mentions: { ...DEFAULT_AUTOMOD_SETTINGS.rules.mentions, ...(raw.rules?.mentions || {}) },
      caps: { ...DEFAULT_AUTOMOD_SETTINGS.rules.caps, ...(raw.rules?.caps || {}) },
    },
    customWords: Array.isArray(raw.customWords) ? raw.customWords : [],
    exemptRoleIds: Array.isArray(raw.exemptRoleIds) ? raw.exemptRoleIds : [],
    exemptChannelIds: Array.isArray(raw.exemptChannelIds) ? raw.exemptChannelIds : [],
    exemptUserIds: Array.isArray(raw.exemptUserIds) ? raw.exemptUserIds : [],
  };
}

function isWordBoundaryChar(ch) {
  return !ch || !/[a-z0-9ñ]/i.test(ch);
}

/**
 * Finds all forbidden word matches in text and maps them to original string ranges.
 */
export function findForbiddenWordMatches(text, wordList = []) {
  if (!text || !Array.isArray(wordList) || wordList.length === 0) return [];
  const { normalized, indexMap } = normalizeForAutomod(text);
  if (!normalized) return [];

  const matches = [];
  const normalizedWords = wordList
    .map(normalizeWord)
    .filter((w) => w.length >= 2)
    .sort((a, b) => b.length - a.length);

  for (const word of normalizedWords) {
    let searchFrom = 0;
    while (searchFrom <= normalized.length - word.length) {
      const idx = normalized.indexOf(word, searchFrom);
      if (idx === -1) break;
      const before = idx > 0 ? normalized[idx - 1] : "";
      const after = idx + word.length < normalized.length ? normalized[idx + word.length] : "";
      if (isWordBoundaryChar(before) && isWordBoundaryChar(after)) {
        const origStart = indexMap[idx];
        const origEndIdx = indexMap[idx + word.length - 1];
        const origEnd = Math.min(text.length, origEndIdx + 1);
        matches.push({ start: origStart, end: origEnd, word });
      }
      searchFrom = idx + word.length;
    }
  }

  if (matches.length <= 1) return matches;

  // Sort & merge overlapping ranges
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [matches[0]];
  for (let i = 1; i < matches.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = matches[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

const URL_EXTRACT_REGEX = /https?:\/\/([^\s/$.?#].[^\s]*)/gi;

function extractDomains(text = "") {
  const domains = [];
  let match;
  URL_EXTRACT_REGEX.lastIndex = 0;
  while ((match = URL_EXTRACT_REGEX.exec(text)) !== null) {
    try {
      const parsed = new URL(match[0]);
      domains.push(parsed.hostname.toLowerCase());
    } catch {
      const host = String(match[1] || "").split(/[/?#]/)[0].toLowerCase();
      if (host) domains.push(host);
    }
  }
  return domains;
}

/**
 * Pure AutoMod evaluation function.
 *
 * @param {Object} params
 * @param {string} params.text
 * @param {string} [params.authorId]
 * @param {string[]} [params.authorRoleIds]
 * @param {boolean} [params.isAuthorAdmin]
 * @param {string} [params.channelId]
 * @param {Object} params.automodSettings
 * @param {Array<{text: string, timestamp: number, authorId?: string}>} [params.recentMessages]
 * @param {number} [params.now]
 */
export function evaluateMessage({
  text = "",
  authorId = null,
  authorRoleIds = [],
  isAuthorAdmin = false,
  channelId = null,
  automodSettings = null,
  recentMessages = [],
  now = Date.now(),
} = {}) {
  if (!automodSettings?.enabled || !text || typeof text !== "string") {
    return { matched: false };
  }

  const cfg = mergeAutomodDefaults(automodSettings);

  // Exemptions: server owner/admin, exempt user, exempt channel, exempt role
  if (isAuthorAdmin) return { matched: false };
  if (authorId && cfg.exemptUserIds.includes(authorId)) return { matched: false };
  if (channelId && cfg.exemptChannelIds.includes(channelId)) return { matched: false };
  if (
    Array.isArray(authorRoleIds) &&
    authorRoleIds.some((rId) => cfg.exemptRoleIds.includes(rId))
  ) {
    return { matched: false };
  }

  // 1. Forbidden words
  if (cfg.rules.words?.enabled) {
    const activeWords = getActiveWordList(cfg);
    const wordMatches = findForbiddenWordMatches(text, activeWords);
    if (wordMatches.length > 0) {
      return {
        matched: true,
        rule: "words",
        action: cfg.rules.words.action || cfg.defaultAction || "censor",
        matches: wordMatches,
        reasonKey: "automod.reasons.forbiddenWords",
        reason: "Forbidden word detected",
      };
    }
  }

  // 2. Spam (burst + duplicates)
  if (cfg.rules.spam?.enabled && Array.isArray(recentMessages)) {
    const windowMs = Math.max(1, Number(cfg.rules.spam.windowSec) || 5) * 1000;
    const maxMessages = Math.max(2, Number(cfg.rules.spam.maxMessages) || 5);
    const authorRecent = recentMessages.filter(
      (m) =>
        (!authorId || m.authorId === authorId) &&
        typeof m.timestamp === "number" &&
        now - m.timestamp <= windowMs
    );

    if (authorRecent.length >= maxMessages) {
      return {
        matched: true,
        rule: "spam",
        action: cfg.rules.spam.action || "delete",
        matches: [],
        reasonKey: "automod.reasons.spam",
        reason: "Too many messages in a short time (spam)",
      };
    }

    if (cfg.rules.spam.blockDuplicates && authorRecent.length >= 2) {
      const normalizedCurrent = text.trim().toLowerCase();
      const duplicateCount = authorRecent.filter(
        (m) => String(m.text || "").trim().toLowerCase() === normalizedCurrent
      ).length;
      if (duplicateCount >= 2) {
        return {
          matched: true,
          rule: "spam",
          action: cfg.rules.spam.action || "delete",
          matches: [],
          reasonKey: "automod.reasons.duplicateSpam",
          reason: "Repeated messages detected",
        };
      }
    }
  }

  // 3. Links
  if (cfg.rules.links?.enabled) {
    const domains = extractDomains(text);
    if (domains.length > 0) {
      const mode = cfg.rules.links.mode || "blacklist";
      const list = (cfg.rules.links.domains || [])
        .map((d) => String(d || "").trim().toLowerCase())
        .filter(Boolean);

      let violated = false;
      if (mode === "all") {
        violated = true;
      } else if (mode === "blacklist") {
        violated = domains.some((d) => list.some((b) => d === b || d.endsWith(`.${b}`)));
      } else if (mode === "whitelist") {
        violated = domains.some((d) => !list.some((w) => d === w || d.endsWith(`.${w}`)));
      }

      if (violated) {
        return {
          matched: true,
          rule: "links",
          action: cfg.rules.links.action || "delete",
          matches: [],
          reasonKey: "automod.reasons.links",
          reason: "Link not allowed",
        };
      }
    }
  }

  // 4. Excessive mentions
  if (cfg.rules.mentions?.enabled) {
    const maxMentions = Math.max(1, Number(cfg.rules.mentions.maxMentions) || 5);
    const mentionMatches = text.match(/@[a-zA-Z0-9áéíóúÁÉÍÓÚñÑ_.-]+/g) || [];
    if (mentionMatches.length > maxMentions) {
      return {
        matched: true,
        rule: "mentions",
        action: cfg.rules.mentions.action || "warn",
        matches: [],
        reasonKey: "automod.reasons.mentions",
        reasonParams: { count: mentionMatches.length, max: maxMentions },
        reason: `Too many mentions (${mentionMatches.length}/${maxMentions})`,
      };
    }
  }

  // 5. Excessive CAPS
  if (cfg.rules.caps?.enabled) {
    const minLength = Math.max(4, Number(cfg.rules.caps.minLength) || 12);
    const threshold = Math.min(100, Math.max(50, Number(cfg.rules.caps.thresholdPercent) || 75));
    const letters = text.match(/[a-zA-ZáéíóúÁÉÍÓÚñÑ]/g) || [];
    if (letters.length >= minLength) {
      const upperCount = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase()).length;
      const percent = (upperCount / letters.length) * 100;
      if (percent >= threshold) {
        return {
          matched: true,
          rule: "caps",
          action: cfg.rules.caps.action || "warn",
          matches: [],
          reasonKey: "automod.reasons.caps",
          reason: "Excessive uppercase",
        };
      }
    }
  }

  return { matched: false };
}

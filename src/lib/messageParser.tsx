import React, { type MouseEvent, type ReactNode } from "react";
import ServerInviteCard from "../components/chat/ServerInviteCard";
import InlineCustomEmoji from "../components/chat/subcomponents/InlineCustomEmoji";
import CensoredContent from "../components/chat/subcomponents/CensoredContent";
import Tooltip from "../components/ui/Tooltip";
import { getEmojiShortcode } from "./emojiData";
import { parseInviteUrl } from "./inviteUtils";

export interface ParserUserEntry {
  id?: string;
  nickname?: string | null;
}

export interface ParserRoleEntry {
  id?: string | number;
  name?: string;
  color?: string;
}

export interface ParseInlineStylesOptions {
  jumbo?: boolean;
}

export interface InlineToken {
  type: string;
  content?: string;
  roomCode?: string;
  ip?: string | null;
  port?: string | number | null;
  fullUrl?: string;
  label?: string;
  url?: string;
  animated?: boolean;
  shortcode?: string;
  id?: string;
  ext?: string;
  emoji?: string;
  roleId?: string | number;
  color?: string;
  userId?: string;
}

export function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function highlightText(text: string, query?: string | null): ReactNode {
  if (!query || !text) return text;

  let cleanQuery = query.toLowerCase().trim();
  cleanQuery = cleanQuery
    .replace(/(?:^|\s)from:\S+/gi, " ")
    .replace(/(?:^|\s)in:\S+/gi, " ")
    .replace(/(?:^|\s)has:\S+/gi, " ")
    .trim();

  const phrases: string[] = [];
  cleanQuery = cleanQuery.replace(/"([^"]+)"/g, (_, p) => {
    const trimmed = p.trim();
    if (trimmed) phrases.push(trimmed);
    return " ";
  });

  const terms = cleanQuery.split(/\s+/).filter(Boolean);
  const allPatterns = [...phrases, ...terms];
  if (allPatterns.length === 0) return text;

  allPatterns.sort((a, b) => b.length - a.length);
  const regexPattern = allPatterns.map(escapeRegExp).join("|");
  const regex = new RegExp(`(${regexPattern})`, "gi");

  const parts = text.split(regex);
  const matchSet = new Set(allPatterns.map((p) => p.toLowerCase()));

  return parts.map((part, i) =>
    matchSet.has(part.toLowerCase()) ? (
      <mark key={i} className="bg-onicord-warning/35 text-onicord-text rounded px-0.5 font-bold">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export function parseRegexToken(
  tokens: InlineToken[],
  regex: RegExp,
  factory: (match: RegExpExecArray) => InlineToken | InlineToken[] | null
): InlineToken[] {
  const result: InlineToken[] = [];
  for (const token of tokens) {
    if (token.type !== "text") {
      result.push(token);
      continue;
    }

    let lastIndex = 0;
    let match: RegExpExecArray | null;
    regex.lastIndex = 0;

    const text = token.content ?? "";
    let hasMatch = false;

    while ((match = regex.exec(text)) !== null) {
      hasMatch = true;
      const matchIndex = match.index;

      if (matchIndex > lastIndex) {
        result.push({ type: "text", content: text.substring(lastIndex, matchIndex) });
      }

      const newToken = factory(match);
      if (Array.isArray(newToken)) {
        result.push(...newToken);
      } else if (newToken) {
        result.push(newToken);
      } else {
        result.push({ type: "text", content: match[0] });
      }

      lastIndex = regex.lastIndex;
    }

    if (hasMatch) {
      if (lastIndex < text.length) {
        result.push({ type: "text", content: text.substring(lastIndex) });
      }
    } else {
      result.push(token);
    }
  }

  // Normalizar fusionando tokens de texto adyacentes
  const merged: InlineToken[] = [];
  for (const t of result) {
    if (t.type === "text" && merged.length > 0 && merged[merged.length - 1].type === "text") {
      merged[merged.length - 1].content = `${merged[merged.length - 1].content ?? ""}${t.content ?? ""}`;
    } else {
      merged.push(t);
    }
  }
  return merged;
}

const handleExternalLinkClick = (e: MouseEvent<HTMLAnchorElement>, url: string | undefined) => {
  e.preventDefault();
  if (!url) return;
  if (window.electronAPI?.openExternalLink) {
    window.electronAPI.openExternalLink(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
};

const CUSTOM_EMOJI_MESSAGE_REGEX =
  /<(a?):([a-zA-Z0-9_-]{2,32}):([a-zA-Z0-9_-]{1,64}):(webp|png|gif|jpg|jpeg)>/gi;
const UNICODE_EMOJI_SEQUENCE_REGEX =
  /(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*|[\u2600-\u27BF]\uFE0F?)/gu;

export function redactSpoilersForPreview(text: unknown, placeholder = "[spoiler]"): string {
  if (!text || typeof text !== "string") return typeof text === "string" ? text : "";
  return text.replace(/\|\|([^|](?:[\s\S]*?[^|])?)\|\|/g, placeholder);
}

export function isJumboEmojiOnlyMessage(text: unknown): boolean {
  if (!text || typeof text !== "string") return false;
  const trimmed = text.trim();
  if (!trimmed || trimmed.includes("`") || trimmed.includes("||")) return false;
  if (/^(?:>|#{1,3}\s)/.test(trimmed)) return false;

  let count = 0;
  const withoutCustom = trimmed.replace(CUSTOM_EMOJI_MESSAGE_REGEX, () => {
    count += 1;
    return " ";
  });
  const remainder = withoutCustom.replace(UNICODE_EMOJI_SEQUENCE_REGEX, () => {
    count += 1;
    return " ";
  });

  if (remainder.trim().length > 0) return false;
  return count >= 1 && count <= 3;
}

export function parseInlineStyles(
  text: string | null | undefined,
  allUsers: ParserUserEntry[] = [],
  searchQuery = "",
  roles: ParserRoleEntry[] = [],
  options: ParseInlineStylesOptions = {},
): ReactNode[] {
  if (!text) return [];

  let tokens: InlineToken[] = [{ type: "text", content: text }];

  // 1. Inline code blocks (`...`) first to protect exact code literals
  tokens = parseRegexToken(tokens, /`([^`]+)`/g, (match) => ({
    type: "code",
    content: match[1],
  }));

  // 2. Onicord invite cards (native deep links or GitHub Pages landing invites)
  const potentialInviteRegex = /(?:onicord:\/\/(?:join|direct:[^:/\s]+:\d+)\/[a-zA-Z0-9]+|https?:\/\/[^\s)]+)/gi;
  tokens = parseRegexToken(tokens, potentialInviteRegex, (match) => {
    let rawUrl = match[0];
    let trailing = "";

    // Strip trailing punctuation that might adhere to URLs at the end of a sentence
    while (/[.,!?;:]$/.test(rawUrl)) {
      trailing = rawUrl.slice(-1) + trailing;
      rawUrl = rawUrl.slice(0, -1);
    }

    const parsed = parseInviteUrl(rawUrl);
    if (!parsed || !parsed.roomCode) return null;

    const token = {
      type: "inviteCard",
      roomCode: parsed.roomCode,
      ip: parsed.ip || null,
      port: parsed.port || null,
      fullUrl: parsed.fullUrl,
    };

    if (trailing) {
      return [token, { type: "text", content: trailing }];
    }
    return token;
  });

  // 3. Explicit markdown links [label](url)
  const markdownLinkRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi;
  tokens = parseRegexToken(tokens, markdownLinkRegex, (match) => ({
    type: "markdownLink",
    label: match[1],
    url: match[2],
  }));

  // 4. Raw URLs (parsed BEFORE bold/italic markdown formatting
  // so that parameters containing underscores '_' or asterisks do not break URLs)
  const urlRegex = /(https?:\/\/[^\s]+)/gi;
  tokens = parseRegexToken(tokens, urlRegex, (match) => {
    let rawUrl = match[0];
    let trailing = "";

    // Strip trailing punctuation or unbalanced parentheses from URLs
    while (true) {
      if (/[.,!?;:]$/.test(rawUrl)) {
        trailing = rawUrl.slice(-1) + trailing;
        rawUrl = rawUrl.slice(0, -1);
        continue;
      }
      if (rawUrl.endsWith(")")) {
        const openCount = (rawUrl.match(/\(/g) || []).length;
        const closeCount = (rawUrl.match(/\)/g) || []).length;
        if (closeCount > openCount) {
          trailing = ")" + trailing;
          rawUrl = rawUrl.slice(0, -1);
          continue;
        }
      }
      if (rawUrl.endsWith("]")) {
        const openCount = (rawUrl.match(/\[/g) || []).length;
        const closeCount = (rawUrl.match(/\]/g) || []).length;
        if (closeCount > openCount) {
          trailing = "]" + trailing;
          rawUrl = rawUrl.slice(0, -1);
          continue;
        }
      }
      break;
    }

    const linkToken = {
      type: "link",
      content: rawUrl,
    };

    if (trailing) {
      return [linkToken, { type: "text", content: trailing }];
    }
    return linkToken;
  });

  // 4.5. Custom emojis (<:shortcode:id:ext> or <a:shortcode:id:gif>) BEFORE bold/italic/strike
  tokens = parseRegexToken(
    tokens,
    /<(a?):([a-zA-Z0-9_-]{2,32}):([a-zA-Z0-9_-]{1,64}):(webp|png|gif|jpg|jpeg)>/gi,
    (match) => ({
      type: "customEmoji",
      animated: match[1].toLowerCase() === "a",
      shortcode: match[2],
      id: match[3],
      ext: match[4].toLowerCase(),
    }),
  );

  // 4.6. Known Unicode emojis -> wrap with shortcode Tooltip on hover
  tokens = parseRegexToken(tokens, UNICODE_EMOJI_SEQUENCE_REGEX, (match) => {
    const shortcode = getEmojiShortcode(match[0]);
    if (!shortcode) return null;
    return {
      type: "unicodeEmoji",
      emoji: match[0],
      shortcode,
    };
  });

  // 4.7. Spoilers (||...||) parsed after code/URLs/emojis and before bold/italic/strike
  tokens = parseRegexToken(tokens, /\|\|([^|](?:[\s\S]*?[^|])?)\|\|/g, (match) => ({
    type: "spoiler",
    content: match[1],
  }));

  // 5. Negrita + Cursiva (***...*** o ___...___)
  tokens = parseRegexToken(tokens, /\*\*\*([^*]+)\*\*\*/g, (match) => ({
    type: "bold",
    content: `*${match[1]}*`,
  }));

  tokens = parseRegexToken(tokens, /___([^_]+)___/g, (match) => ({
    type: "bold",
    content: `_${match[1]}_`,
  }));

  // 6. Negrita (**...** o __...__)
  tokens = parseRegexToken(tokens, /\*\*([^*]+)\*\*/g, (match) => ({
    type: "bold",
    content: match[1],
  }));

  tokens = parseRegexToken(tokens, /__([^_]+)__/g, (match) => ({
    type: "bold",
    content: match[1],
  }));

  // 6. Cursiva (*...* o _..._)
  tokens = parseRegexToken(tokens, /\*([^*]+)\*/g, (match) => ({
    type: "italic",
    content: match[1],
  }));

  tokens = parseRegexToken(tokens, /_([^_]+)_/g, (match) => ({
    type: "italic",
    content: match[1],
  }));

  // 7. Tachado (~~...~~)
  tokens = parseRegexToken(tokens, /~~([^~]+)~~/g, (match) => ({
    type: "strike",
    content: match[1],
  }));

  const hasAtMentionCandidate = tokens.some(
    (t) => t.type === "text" && typeof t.content === "string" && t.content.includes("@")
  );

  if (hasAtMentionCandidate) {
    // 2. Match known Role names (sort longest names first for multi-word roles)
    const validRoles = (roles || [])
      .filter((r): r is ParserRoleEntry & { name: string } => Boolean(r && r.name && typeof r.name === "string" && r.name.trim()))
      .sort((a, b) => b.name.length - a.name.length);

    for (const role of validRoles) {
      const escapedName = role.name.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
      const roleRegex = new RegExp(`@(${escapedName})(?=[\\s,.!?;:]|$)`, "gi");
      tokens = parseRegexToken(tokens, roleRegex, () => ({
        type: "roleMention",
        content: role.name,
        roleId: role.id,
        color: role.color || "#5865F2",
      }));
    }

    // 3. Match known User nicknames (sort longest nicknames first)
    const validUsers = (allUsers || [])
      .filter((u): u is ParserUserEntry & { nickname: string } => Boolean(u && u.nickname && typeof u.nickname === "string" && u.nickname.trim()))
      .sort((a, b) => b.nickname.length - a.nickname.length);

    for (const user of validUsers) {
      const escapedNick = user.nickname.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
      const userRegex = new RegExp(`@(${escapedNick})(?=[\\s,.!?;:]|$)`, "gi");
      tokens = parseRegexToken(tokens, userRegex, () => ({
        type: "mention",
        content: user.nickname ?? undefined,
        userId: user.id,
      }));
    }

    // 4. Fallback for generic single-word @mentions
    const fallbackMentionRegex = /@([a-zA-Z0-9áéíóúÁÉÍÓÚñÑ_.-]+)/g;
    tokens = parseRegexToken(tokens, fallbackMentionRegex, (match) => {
      const handle = match[1].toLowerCase();
      const userMatch = (allUsers || []).find(
        (u) => u.nickname?.toLowerCase() === handle
      );
      if (userMatch) {
        return {
          type: "mention",
          content: userMatch.nickname ?? undefined,
          userId: userMatch.id,
        };
      }

      const roleMatch = (roles || []).find(
        (r) => r.name?.toLowerCase() === handle
      );
      if (roleMatch) {
        return {
          type: "roleMention",
          content: roleMatch.name,
          roleId: roleMatch.id,
          color: roleMatch.color || "#5865F2",
        };
      }

      return null;
    });
  }

  return tokens.map((token, i) => {
    switch (token.type) {
      case "code":
        return (
          <code
            key={i}
            className="bg-onicord-mantle/80 border border-onicord-island rounded px-1.5 py-0.5 font-mono text-sm text-onicord-accent font-semibold mx-0.5 select-all"
          >
            {token.content}
          </code>
        );
      case "bold":
        return (
          <strong key={i} className="font-extrabold text-onicord-text select-text">
            {parseInlineStyles(token.content, allUsers, searchQuery, roles, options)}
          </strong>
        );
      case "italic":
        return (
          <em key={i} className="italic text-onicord-text/95 select-text">
            {parseInlineStyles(token.content, allUsers, searchQuery, roles, options)}
          </em>
        );
      case "strike":
        return (
          <span key={i} className="line-through text-onicord-muted/70 select-text">
            {parseInlineStyles(token.content, allUsers, searchQuery, roles, options)}
          </span>
        );
      case "spoiler":
        return (
          <CensoredContent key={i} mask="block">
            {parseInlineStyles(token.content, allUsers, searchQuery, roles, options)}
          </CensoredContent>
        );
      case "customEmoji":
        return (
          <InlineCustomEmoji
            key={i}
            id={token.id}
            shortcode={token.shortcode}
            ext={token.ext}
            animated={token.animated}
            sizeClass={options.jumbo ? "w-10 h-10 mx-0.5" : "w-5 h-5 mx-0.5"}
          />
        );
      case "unicodeEmoji": {
        const codeLabel = `:${token.shortcode}:`;
        return (
          <Tooltip
            key={i}
            side="top"
            content={<span className="font-mono text-xs">{codeLabel}</span>}
          >
            <span className="inline-block align-baseline cursor-default">
              {token.emoji}
            </span>
          </Tooltip>
        );
      }
      case "markdownLink":
        return (
          <a
            key={i}
            href={token.url}
            onClick={(e) => handleExternalLinkClick(e, token.url)}
            className="onicord-btn-link break-all inline-flex items-center gap-1 font-semibold underline hover:opacity-80"
            target="_blank"
            rel="noopener noreferrer"
            title={token.url}
          >
            {token.label}
          </a>
        );
      case "inviteCard":
        return (
          <ServerInviteCard
            key={i}
            roomCode={token.roomCode}
            ip={token.ip}
            port={token.port}
            fullUrl={token.fullUrl}
          />
        );
      case "link":
        return (
          <a
            key={i}
            href={token.content}
            onClick={(e) => handleExternalLinkClick(e, token.content)}
            className="onicord-btn-link break-all inline"
            target="_blank"
            rel="noopener noreferrer"
          >
            {token.content}
          </a>
        );
      case "roleMention":
        return (
          <span
            key={i}
            className="onicord-mention text-base select-all font-semibold"
            style={token.color ? { color: token.color } : {}}
          >
            @{token.content}
          </span>
        );
      case "mention":
        return (
          <span
            key={i}
            className="onicord-mention text-base select-all font-semibold"
          >
            @{token.content}
          </span>
        );
      case "text":
      default:
        return highlightText(token.content ?? "", searchQuery);
    }
  });
}

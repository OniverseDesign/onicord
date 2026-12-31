import React from "react";
import { getCustomEmojiById } from "./emojiData";
import { getMediaUrl } from "./media";

interface InputToken {
  type: string;
  content?: string;
  raw?: string;
  animated?: boolean;
  shortcode?: string;
  id?: string;
  ext?: string;
  label?: string;
  url?: string;
}

export interface SelectionOffsets {
  start: number;
  end: number;
}

export interface MarkdownFormatResult {
  newText: string;
  newStart: number;
  newEnd: number;
}

export interface InputUserLike {
  nickname?: string | null;
  [key: string]: unknown;
}

const CUSTOM_EMOJI_INPUT_REGEX =
  /<(a?):([a-zA-Z0-9_-]{2,32}):([a-zA-Z0-9_-]{1,64}):(webp|png|gif|jpg|jpeg)>/gi;

function getAtomicTokenValue(node: Node | null | undefined): string | null {
  if (!node || node.nodeType !== 1) return null;
  const el = node as Element;
  if (!el.hasAttribute) return null;
  if (el.hasAttribute("data-emoji-token")) {
    return el.getAttribute("data-emoji-token") || "";
  }
  if (el.hasAttribute("data-link-token")) {
    return el.getAttribute("data-link-token") || "";
  }
  return null;
}

function getNodeSerializedLength(node: Node | null | undefined): number {
  if (!node) return 0;
  if (node.nodeType === 3) {
    return (node.textContent || "").length;
  }
  if (node.nodeType === 1) {
    const atomic = getAtomicTokenValue(node);
    if (atomic !== null) {
      return atomic.length;
    }
    let sum = 0;
    for (let i = 0; i < node.childNodes.length; i += 1) {
      sum += getNodeSerializedLength(node.childNodes[i]);
    }
    return sum;
  }
  return 0;
}

/**
 * Serializes a contentEditable input element back into raw message text.
 */
export function extractTextFromInput(element?: Node | null): string {
  if (!element) return "";
  let out = "";
  const walk = (node: Node) => {
    for (let i = 0; i < node.childNodes.length; i += 1) {
      const child = node.childNodes[i];
      if (child.nodeType === 3) {
        out += child.textContent || "";
      } else if (child.nodeType === 1) {
        const atomic = getAtomicTokenValue(child);
        if (atomic !== null) {
          out += atomic;
        } else {
          walk(child);
        }
      }
    }
  };
  walk(element);
  return out;
}

/**
 * Verifies whether every custom emoji token in `input` is currently rendered.
 */
export function areCustomEmojisSyncedInDom(element?: Element | null, input?: string | null): boolean {
  if (!element) return false;
  const expected: Array<{ raw: string; id: string }> = [];
  if (typeof input === "string" && input.length > 0) {
    for (const match of input.matchAll(CUSTOM_EMOJI_INPUT_REGEX)) {
      expected.push({ raw: match[0], id: match[3] });
    }
  }

  const domNodes = element.querySelectorAll("[data-emoji-token]");
  if (domNodes.length !== expected.length) return false;

  for (let i = 0; i < expected.length; i += 1) {
    const node = domNodes[i];
    if (node.getAttribute("data-emoji-token") !== expected[i].raw) {
      return false;
    }
    const local = getCustomEmojiById(expected[i].id);
    if (local?.localPath && node.tagName !== "IMG") {
      return false;
    }
  }
  return true;
}

export function parseRegexToken(
  tokens: InputToken[],
  regex: RegExp,
  factory: (match: RegExpExecArray) => InputToken | null
): InputToken[] {
  const result: InputToken[] = [];
  for (const token of tokens) {
    if (token.type !== "text") {
      result.push(token);
      continue;
    }

    let lastIndex = 0;
    let match: RegExpExecArray | null;
    regex.lastIndex = 0;

    const text = token.content || "";
    let hasMatch = false;

    while ((match = regex.exec(text)) !== null) {
      hasMatch = true;
      const matchIndex = match.index;

      if (matchIndex > lastIndex) {
        result.push({ type: "text", content: text.substring(lastIndex, matchIndex) });
      }

      const newToken = factory(match);
      if (newToken) {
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
  return result;
}

function computeOffsetToPoint(root: Node, targetNode: Node, targetOffset: number): number {
  let offset = 0;
  let found = false;

  function walk(node: Node) {
    if (found) return;

    if (node === targetNode) {
      if (node.nodeType === 3) {
        offset += Math.min(targetOffset, (node.textContent || "").length);
      } else {
        const limit = Math.min(targetOffset, node.childNodes.length);
        for (let i = 0; i < limit; i += 1) {
          offset += getNodeSerializedLength(node.childNodes[i]);
        }
      }
      found = true;
      return;
    }

    if (node.nodeType === 3) {
      offset += (node.textContent || "").length;
      return;
    }

    const atomic = getAtomicTokenValue(node);
    if (atomic !== null) {
      const tokenLen = atomic.length;
      if (node.contains && node.contains(targetNode)) {
        offset += targetOffset > 0 ? tokenLen : 0;
        found = true;
      } else {
        offset += tokenLen;
      }
      return;
    }

    for (let i = 0; i < node.childNodes.length; i += 1) {
      walk(node.childNodes[i]);
      if (found) return;
    }
  }

  walk(root);
  return offset;
}

export function getSelectionCharacterOffsets(element?: Node | null): SelectionOffsets {
  let start = 0;
  let end = 0;
  if (!element) return { start, end };
  const doc = element.ownerDocument || (element as Document);
  const win = doc ? (doc.defaultView || window) : window;
  const sel = win.getSelection ? win.getSelection() : null;
  if (sel && sel.rangeCount > 0) {
    try {
      const range = sel.getRangeAt(0);
      if (element.contains(range.startContainer) && element.contains(range.endContainer)) {
        const totalLen = getNodeSerializedLength(element);
        start = Math.max(
          0,
          Math.min(totalLen, computeOffsetToPoint(element, range.startContainer, range.startOffset))
        );
        end = Math.max(
          0,
          Math.min(totalLen, computeOffsetToPoint(element, range.endContainer, range.endOffset))
        );
      }
    } catch {
      // Range detached or outside bounds
    }
  }
  return { start, end };
}

export function setSelectionOffsets(element: Node | null | undefined, start: number, end: number): void {
  if (!element) return;
  const doc = element.ownerDocument || document;
  const win = doc ? (doc.defaultView || window) : window;
  const range = doc.createRange();
  const sel = win.getSelection ? win.getSelection() : null;
  if (!sel) return;

  let currentOffset = 0;
  let startNode: Node | null = null;
  let startOffset = 0;
  let endNode: Node | null = null;
  let endOffset = 0;
  let lastTextNode: Node | null = null;
  let lastTextLen = 0;

  function traverse(el: Node) {
    for (let i = 0; i < el.childNodes.length; i += 1) {
      const child = el.childNodes[i];
      if (child.nodeType === 3) {
        lastTextNode = child;
        const len = (child.textContent || "").length;
        lastTextLen = len;
        if (!startNode && currentOffset + len >= start) {
          startNode = child;
          startOffset = Math.max(0, Math.min(start - currentOffset, len));
        }
        if (!endNode && currentOffset + len >= end) {
          endNode = child;
          endOffset = Math.max(0, Math.min(end - currentOffset, len));
        }
        currentOffset += len;
      } else {
        const atomic = getAtomicTokenValue(child);
        if (atomic !== null) {
          const len = atomic.length;
          if (!startNode && currentOffset + len >= start) {
            startNode = el;
            startOffset = start === currentOffset ? i : i + 1;
          }
          if (!endNode && currentOffset + len >= end) {
            endNode = el;
            endOffset = end === currentOffset ? i : i + 1;
          }
          currentOffset += len;
        } else {
          traverse(child);
        }
      }
    }
  }

  traverse(element);

  // Safe fallbacks: clamp out-of-range offsets to the end of content instead of dropping caret to 0
  if (!startNode) {
    if (lastTextNode && start > 0 && currentOffset <= lastTextLen) {
      startNode = lastTextNode;
      startOffset = lastTextLen;
    } else {
      startNode = element;
      startOffset = element.childNodes.length > 0 && start > 0 ? element.childNodes.length : 0;
    }
  }
  if (!endNode) {
    if (lastTextNode && end > 0 && currentOffset <= lastTextLen) {
      endNode = lastTextNode;
      endOffset = lastTextLen;
    } else {
      endNode = element;
      endOffset = element.childNodes.length > 0 && end > 0 ? element.childNodes.length : 0;
    }
  }

  try {
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch (e) {
    console.error("Error setting selection offsets:", e);
  }
}

export function applyMarkdownFormat(
  text = "",
  offsets: SelectionOffsets = { start: 0, end: 0 },
  prefix = "",
  suffix = prefix
): MarkdownFormatResult {
  const actualText = typeof text === "string" ? text : "";
  const actualPrefix = typeof prefix === "string" ? prefix : "";
  const actualSuffix = typeof suffix === "string" ? suffix : actualPrefix;

  let s = Math.max(0, Math.min(offsets?.start ?? 0, actualText.length));
  let e = Math.max(0, Math.min(offsets?.end ?? 0, actualText.length));
  if (s > e) {
    const tmp = s;
    s = e;
    e = tmp;
  }

  // Helper for checking if a string starts and ends with delimiters, avoiding confusion between * and **
  const isMatchingDelimiter = (str: string, pfx: string, sfx: string): boolean => {
    if (!str.startsWith(pfx) || !str.endsWith(sfx)) return false;
    if (str.length < pfx.length + sfx.length) return false;
    if (pfx === "*" && sfx === "*") {
      if (str.startsWith("**") && !str.startsWith("***")) return false;
      if (str.endsWith("**") && !str.endsWith("***")) return false;
    }
    return true;
  };

  // Block format: Quotes (> )
  if (actualPrefix === "> ") {
    if (s === e) {
      const lineStart = actualText.lastIndexOf("\n", s - 1) + 1;
      if (actualText.substring(lineStart, lineStart + 2) === "> ") {
        const newText = actualText.substring(0, lineStart) + actualText.substring(lineStart + 2);
        const newPos = Math.max(lineStart, s - 2);
        return { newText, newStart: newPos, newEnd: newPos };
      } else {
        const newText = actualText.substring(0, lineStart) + "> " + actualText.substring(lineStart);
        const newPos = s + 2;
        return { newText, newStart: newPos, newEnd: newPos };
      }
    }

    const selected = actualText.substring(s, e);
    const lines = selected.split("\n");
    const allHaveQuote = lines.every((l) => l.startsWith("> ") || l.startsWith(">"));
    let replacement;
    if (allHaveQuote) {
      replacement = lines.map((l) => (l.startsWith("> ") ? l.substring(2) : l.substring(1))).join("\n");
    } else {
      replacement = lines.map((l) => (l.startsWith("> ") ? l : (l.startsWith(">") ? `> ${l.substring(1)}` : `> ${l}`))).join("\n");
    }
    const newText = actualText.substring(0, s) + replacement + actualText.substring(e);
    return { newText, newStart: s, newEnd: s + replacement.length };
  }

  // Block format: Headings (### )
  if (actualPrefix === "### ") {
    if (s === e) {
      const lineStart = actualText.lastIndexOf("\n", s - 1) + 1;
      if (actualText.substring(lineStart, lineStart + 4) === "### ") {
        const newText = actualText.substring(0, lineStart) + actualText.substring(lineStart + 4);
        const newPos = Math.max(lineStart, s - 4);
        return { newText, newStart: newPos, newEnd: newPos };
      } else {
        const newText = actualText.substring(0, lineStart) + "### " + actualText.substring(lineStart);
        const newPos = s + 4;
        return { newText, newStart: newPos, newEnd: newPos };
      }
    }

    const selected = actualText.substring(s, e);
    const lines = selected.split("\n");
    const allHaveHeading = lines.every((l) => l.startsWith("### "));
    let replacement;
    if (allHaveHeading) {
      replacement = lines.map((l) => l.substring(4)).join("\n");
    } else {
      replacement = lines.map((l) => (l.startsWith("### ") ? l : `### ${l}`)).join("\n");
    }
    const newText = actualText.substring(0, s) + replacement + actualText.substring(e);
    return { newText, newStart: s, newEnd: s + replacement.length };
  }

  // Block format: Code block (```\n ... \n```)
  if (actualPrefix === "```\n" && actualSuffix === "\n```") {
    if (s === e) {
      const replacement = "```\n\n```";
      const newText = actualText.substring(0, s) + replacement + actualText.substring(e);
      const caretPos = s + 4;
      return { newText, newStart: caretPos, newEnd: caretPos };
    }

    const selected = actualText.substring(s, e);
    if (selected.startsWith("```\n") && selected.endsWith("\n```")) {
      const replacement = selected.substring(4, selected.length - 4);
      const newText = actualText.substring(0, s) + replacement + actualText.substring(e);
      return { newText, newStart: s, newEnd: s + replacement.length };
    }

    if (
      s >= 4 &&
      e + 4 <= actualText.length &&
      actualText.substring(s - 4, s) === "```\n" &&
      actualText.substring(e, e + 4) === "\n```"
    ) {
      const newText = actualText.substring(0, s - 4) + selected + actualText.substring(e + 4);
      return { newText, newStart: s - 4, newEnd: s - 4 + selected.length };
    }

    const replacement = `\`\`\`\n${selected}\n\`\`\``;
    const newText = actualText.substring(0, s) + replacement + actualText.substring(e);
    return { newText, newStart: s, newEnd: s + replacement.length };
  }

  // Inline formatting: Bold, Italic, Strike, Code, etc.
  if (s === e) {
    const replacement = actualPrefix + actualSuffix;
    const newText = actualText.substring(0, s) + replacement + actualText.substring(e);
    const caretPos = s + actualPrefix.length;
    return { newText, newStart: caretPos, newEnd: caretPos };
  }

  const selected = actualText.substring(s, e);

  // 1. If selection itself starts & ends with delimiters, unwrap it
  if (isMatchingDelimiter(selected, actualPrefix, actualSuffix)) {
    const replacement = selected.substring(actualPrefix.length, selected.length - actualSuffix.length);
    const newText = actualText.substring(0, s) + replacement + actualText.substring(e);
    return { newText, newStart: s, newEnd: s + replacement.length };
  }

  // 2. If delimiters surround the selection immediately on the outside, unwrap them
  const hasOuterDelimiters =
    s >= actualPrefix.length &&
    e + actualSuffix.length <= actualText.length &&
    actualText.substring(s - actualPrefix.length, s) === actualPrefix &&
    actualText.substring(e, e + actualSuffix.length) === actualSuffix &&
    (actualPrefix !== "*" || (
      (s < 2 || actualText.substring(s - 2, s) !== "**" || (s >= 3 && actualText.substring(s - 3, s) === "***")) &&
      (e + 2 > actualText.length || actualText.substring(e, e + 2) !== "**" || (e + 3 <= actualText.length && actualText.substring(e, e + 3) === "***"))
    ));

  if (hasOuterDelimiters) {
    const newText = actualText.substring(0, s - actualPrefix.length) + selected + actualText.substring(e + actualSuffix.length);
    const newStart = s - actualPrefix.length;
    const newEnd = newStart + selected.length;
    return { newText, newStart, newEnd };
  }

  // 3. Otherwise wrap selection
  const replacement = actualPrefix + selected + actualSuffix;
  const newText = actualText.substring(0, s) + replacement + actualText.substring(e);
  return { newText, newStart: s, newEnd: s + replacement.length };
}

export function renderHTMLForInput(text?: string | null, allUsers?: InputUserLike[] | null): string {
  if (!text) return "";

  const escapeHTML = (str = "") =>
    str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  const escapeAttr = (str?: string) =>
    String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  let tokens: InputToken[] = [{ type: "text", content: text }];

  tokens = parseRegexToken(tokens, /`([^`]+)`/g, (match) => ({
    type: "code",
    raw: match[0],
    content: match[1],
  }));

  tokens = parseRegexToken(
    tokens,
    /<(a?):([a-zA-Z0-9_-]{2,32}):([a-zA-Z0-9_-]{1,64}):(webp|png|gif|jpg|jpeg)>/gi,
    (match) => ({
      type: "custom_emoji",
      raw: match[0],
      animated: match[1].toLowerCase() === "a",
      shortcode: match[2],
      id: match[3],
      ext: match[4].toLowerCase(),
    })
  );

  tokens = parseRegexToken(
    tokens,
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi,
    (match) => ({
      type: "markdown_link",
      raw: match[0],
      label: match[1],
      url: match[2],
    })
  );

  tokens = parseRegexToken(
    tokens,
    /(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/gi,
    (match) => ({
      type: "url",
      raw: match[0],
    })
  );

  tokens = parseRegexToken(tokens, /\*\*\*([^*]+)\*\*\*/g, (match) => ({
    type: "bold_italic",
    raw: match[0],
    content: match[1],
  }));
  tokens = parseRegexToken(tokens, /___([^_]+)___/g, (match) => ({
    type: "bold_italic",
    raw: match[0],
    content: match[1],
  }));

  tokens = parseRegexToken(tokens, /\*\*([^*]+)\*\*/g, (match) => ({
    type: "bold",
    raw: match[0],
    content: match[1],
  }));
  tokens = parseRegexToken(tokens, /__([^_]+)__/g, (match) => ({
    type: "bold",
    raw: match[0],
    content: match[1],
  }));

  tokens = parseRegexToken(tokens, /\*([^*]+)\*/g, (match) => ({
    type: "italic",
    raw: match[0],
    content: match[1],
  }));
  tokens = parseRegexToken(tokens, /_([^_]+)_/g, (match) => ({
    type: "italic",
    raw: match[0],
    content: match[1],
  }));

  tokens = parseRegexToken(tokens, /~~([^~]+)~~/g, (match) => ({
    type: "strike",
    raw: match[0],
    content: match[1],
  }));

  const mentionRegex = /@([a-zA-Z0-9áéíóúÁÉÍÓÚñÑ_.-]+)/g;
  tokens = parseRegexToken(tokens, mentionRegex, (match) => {
    const handle = match[1].toLowerCase();
    const userMatch = (allUsers || []).find(
      (u) => u.nickname?.toLowerCase() === handle
    );
    if (userMatch) {
      return {
        type: "mention",
        raw: match[0],
        content: userMatch.nickname ?? undefined,
      };
    }
    return null;
  });

  const renderTokens = (tkns: InputToken[]): string => {
    return tkns
      .map((token) => {
        switch (token.type) {
          case "code":
            return `<span class="bg-onicord-scrim-soft border border-onicord-border-strong rounded px-1 text-sm text-onicord-accent font-semibold mx-0.5"><span class="opacity-30">\`</span>${escapeHTML(token.content)}<span class="opacity-30">\`</span></span>`;
          case "custom_emoji": {
            const local = getCustomEmojiById(token.id);
            const src = local?.localPath ? getMediaUrl(local.localPath) : null;
            if (src) {
              return `<img src="${escapeAttr(src)}" alt=":${escapeAttr(token.shortcode)}:" title=":${escapeAttr(token.shortcode)}:" data-emoji-token="${escapeAttr(token.raw)}" draggable="false" class="inline-block w-5 h-5 align-text-bottom object-contain select-none mx-0.5">`;
            }
            return `<span contenteditable="false" data-emoji-token="${escapeAttr(token.raw)}" class="inline-flex items-center px-1 py-0.5 mx-0.5 rounded bg-onicord-accent/15 border border-onicord-accent/30 text-onicord-accent font-mono text-xs align-baseline select-none">:${escapeHTML(token.shortcode)}:</span>`;
          }
          case "markdown_link":
            return `<span contenteditable="false" data-link-token="${escapeAttr(token.raw)}" title="${escapeAttr(token.url)}" class="text-onicord-accent underline decoration-onicord-accent/60 underline-offset-2 font-medium cursor-text select-none">${escapeHTML(token.label)}</span>`;
          case "url":
            return `<span class="text-onicord-accent underline decoration-onicord-accent/50 underline-offset-2">${escapeHTML(token.raw)}</span>`;
          case "bold_italic":
            return `<span class="font-bold italic text-onicord-text underline decoration-onicord-accent/40 decoration-1 underline-offset-2"><span class="opacity-30">***</span>${escapeHTML(token.content)}<span class="opacity-30">***</span></span>`;
          case "bold":
            return `<span class="font-bold text-onicord-text underline decoration-onicord-accent/40 decoration-1 underline-offset-2"><span class="opacity-30">**</span>${renderTokens([{ type: "text", content: token.content }])}<span class="opacity-30">**</span></span>`;
          case "italic":
            return `<span class="italic text-onicord-accent"><span class="opacity-30">*</span>${escapeHTML(token.content)}<span class="opacity-30">*</span></span>`;
          case "strike":
            return `<span class="line-through text-onicord-muted/70"><span class="opacity-30">~~</span>${escapeHTML(token.content)}<span class="opacity-30">~~</span></span>`;
          case "mention":
            return `<span class="bg-onicord-accent/10 border border-onicord-accent/20 text-onicord-accent rounded px-1 text-sm font-semibold">${escapeHTML(token.raw)}</span>`;
          case "text":
          default:
            return escapeHTML(token.content);
        }
      })
      .join("");
  };

  return renderTokens(tokens);
}

export function tryBuildMarkdownLinkFromPaste(
  rawText: string,
  selectionStart: number,
  selectionEnd: number,
  pastedText?: string | null
): { newText: string; caretPos: number; label: string; url: string } | null {
  const trimmedUrl = typeof pastedText === "string" ? pastedText.trim() : "";
  if (!trimmedUrl || /\s/.test(trimmedUrl)) return null;
  let parsedUrl;
  try {
    parsedUrl = new URL(trimmedUrl);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") return null;

  const safeUrl = trimmedUrl.replace(/\)/g, "%29");
  const start = Math.min(selectionStart, selectionEnd);
  const end = Math.max(selectionStart, selectionEnd);
  if (start === end) return null;

  const selected = String(rawText || "").slice(start, end);
  if (!selected || !selected.trim()) return null;
  if (/^https?:\/\/\S+$/i.test(selected.trim())) return null;
  if (/\[[^\]]+\]\(https?:\/\/[^\s)]+\)/.test(selected)) return null;

  const safeLabel = selected.replace(/[[\]]/g, "");
  if (!safeLabel.trim()) return null;

  const replacement = `[${safeLabel}](${safeUrl})`;
  const newText = rawText.slice(0, start) + replacement + rawText.slice(end);
  const caretPos = start + replacement.length;
  return { newText, caretPos, label: safeLabel, url: safeUrl };
}

// Deprecated, replaced by contenteditable renderHTMLForInput but kept for compatibility checks
export function parseInputFormatting(text?: string | null, allUsers?: InputUserLike[] | null): string {
  return renderHTMLForInput(text, allUsers);
}

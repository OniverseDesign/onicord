import React, { useEffect, useMemo } from "react";
import { cn } from "../../lib/cn";
import { WB_TEXT_SIZES, WB_TEXT_WEIGHTS } from "./whiteboardConstants";

const VALID_FS = new Set(WB_TEXT_SIZES.map((s) => s.id));
const VALID_FW = new Set(WB_TEXT_WEIGHTS.map((w) => String(w.value)));
const FS_MAP = Object.fromEntries(WB_TEXT_SIZES.map((s) => [s.id, s]));

const RICH_TEXT_CLASSES =
  "[&_ul]:list-disc [&_ul]:list-inside [&_ul]:pl-1.5 [&_ul]:my-0.5 [&_li]:my-0.5 " +
  "[&_span[data-fs='xs']]:text-xs [&_span[data-fs='sm']]:text-sm [&_span[data-fs='base']]:text-base " +
  "[&_span[data-fs='lg']]:text-lg [&_span[data-fs='2xl']]:text-2xl [&_span[data-fs='3xl']]:text-3xl " +
  "[&_span[data-fw='300']]:font-light [&_span[data-fw='400']]:font-normal [&_span[data-fw='700']]:font-bold";

export interface RichTextElementLike {
  id?: string;
  type?: string;
  text?: string;
  richText?: string;
  style?: {
    fontWeight?: number;
    fontStyle?: string;
    textDecoration?: string;
    [key: string]: unknown;
  };
}

export interface StyledTextRun {
  text: string;
  bold: boolean;
  italic: boolean;
  strike: boolean;
  fontSize?: number | null;
  lineHeight?: number | null;
  fontWeight?: number | null;
}

export interface StyledTextLine {
  isBullet: boolean;
  runs: StyledTextRun[];
}

interface RunFormatState {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  fontSize: number | null;
  lineHeight: number | null;
  fontWeight: number | null;
}

function escapeHtml(str: string | null | undefined): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function plainTextToSafeHtml(text: string | null | undefined): string {
  if (!text) return "";
  const lines = String(text).split(/\r\n|\r|\n/);
  if (lines.length <= 1) return escapeHtml(text);
  return lines.map((line) => `<div>${escapeHtml(line) || "<br>"}</div>`).join("");
}

function serializeSanitizedNode(node: ChildNode | Node | null): string {
  if (!node) return "";
  if (node.nodeType === 3) {
    return escapeHtml(node.textContent || "");
  }
  if (node.nodeType !== 1) return "";

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === "script" || tag === "style" || tag === "iframe" || tag === "img" || tag === "object") {
    return "";
  }
  if (tag === "br") return "<br>";

  let inner = "";
  for (const child of el.childNodes) {
    inner += serializeSanitizedNode(child);
  }

  if (tag === "b" || tag === "strong") return inner ? `<b>${inner}</b>` : "";
  if (tag === "i" || tag === "em") return inner ? `<i>${inner}</i>` : "";
  if (tag === "s" || tag === "del" || tag === "strike") return inner ? `<s>${inner}</s>` : "";
  if (tag === "ul" || tag === "ol") return inner ? `<ul>${inner}</ul>` : "";
  if (tag === "li") return `<li>${inner || "<br>"}</li>`;
  if (tag === "div" || tag === "p") return `<div>${inner || "<br>"}</div>`;

  if (tag === "span") {
    let wrapped = inner;
    if (!wrapped) return "";
    const style = el.style;
    const fwStyle = style?.fontWeight;
    if (fwStyle === "bold" || fwStyle === "bolder" || (fwStyle && parseInt(fwStyle, 10) >= 600)) {
      wrapped = `<b>${wrapped}</b>`;
    }
    if (style?.fontStyle === "italic") {
      wrapped = `<i>${wrapped}</i>`;
    }
    if ((style?.textDecorationLine || style?.textDecoration || "").includes("line-through")) {
      wrapped = `<s>${wrapped}</s>`;
    }
    const rawFs = el.getAttribute?.("data-fs");
    const rawFw = el.getAttribute?.("data-fw");
    const fsAttr = rawFs && VALID_FS.has(rawFs) ? ` data-fs="${rawFs}"` : "";
    const fwAttr = rawFw && VALID_FW.has(rawFw) ? ` data-fw="${rawFw}"` : "";
    if (fsAttr || fwAttr) {
      return `<span${fsAttr}${fwAttr}>${wrapped}</span>`;
    }
    return wrapped;
  }

  return inner;
}

/**
 * Strictly sanitizes rich text HTML for whiteboard elements.
 * Only keeps: b, i, s, ul, li, br, div, and span[data-fs|data-fw] (validated by allowlist).
 */
export function sanitizeWhiteboardHtml(rawHtml: string | null | undefined): string {
  if (!rawHtml || typeof rawHtml !== "string") return "";
  if (typeof DOMParser === "undefined") {
    return plainTextToSafeHtml(rawHtml);
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${rawHtml}</div>`, "text/html");
  const root = doc.body.firstChild;
  if (!root) return "";
  let out = "";
  for (const child of root.childNodes) {
    out += serializeSanitizedNode(child);
  }
  return out;
}

export function extractPlainTextFromSafeHtml(rawHtml: string | null | undefined): string {
  if (!rawHtml) return "";
  if (typeof DOMParser === "undefined") return String(rawHtml);
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${rawHtml}</div>`, "text/html");
  const root = doc.body.firstChild;
  if (!root) return "";
  const lines: string[] = [];
  let current = "";
  const flush = () => {
    lines.push(current);
    current = "";
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      current += node.textContent || "";
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).tagName.toLowerCase();
    if (tag === "br") {
      flush();
      return;
    }
    const isBlock = tag === "div" || tag === "p" || tag === "li";
    if (isBlock && current.length > 0) flush();
    for (const c of node.childNodes) walk(c);
    if (isBlock) flush();
  };
  for (const c of root.childNodes) walk(c);
  if (current.length > 0) flush();
  return lines.join("\n");
}

/**
 * Applies data-fs or data-fw inline span formatting ONLY to the currently selected text range.
 */
export function applyInlineSpanFormat(editor: HTMLElement | null, attrName: string, attrValue: string): boolean {
  if (!editor) return false;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (range.collapsed || !editor.contains(range.startContainer) || !editor.contains(range.endContainer)) {
    return false;
  }

  // Handle degenerate case when range boundary is an element node
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, null);
  const intersected: Text[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) {
    if ((n.textContent || "").length > 0 && range.intersectsNode(n)) {
      intersected.push(n as Text);
    }
  }
  if (intersected.length === 0) return false;

  const firstNode = intersected[0];
  const lastNode = intersected[intersected.length - 1];

  // Split end first if both start and end are in the same text node so startOffset stays valid
  if (firstNode === lastNode) {
    let target = firstNode;
    if (range.endContainer === target && range.endOffset < target.length) {
      target.splitText(range.endOffset);
    }
    if (range.startContainer === target && range.startOffset > 0) {
      target = target.splitText(range.startOffset);
    }
    intersected[0] = target;
  } else {
    if (range.endContainer === lastNode && range.endOffset < lastNode.length) {
      lastNode.splitText(range.endOffset);
    }
    if (range.startContainer === firstNode && range.startOffset > 0) {
      intersected[0] = firstNode.splitText(range.startOffset);
    }
  }

  const wrappedSpans: HTMLElement[] = [];
  for (const tn of intersected) {
    if (!tn.isConnected || (tn.textContent || "").length === 0) continue;
    const parent = tn.parentElement;
    if (
      parent &&
      parent.tagName.toLowerCase() === "span" &&
      parent.childNodes.length === 1 &&
      editor.contains(parent)
    ) {
      parent.setAttribute(attrName, attrValue);
      wrappedSpans.push(parent);
    } else {
      const span = document.createElement("span");
      span.setAttribute(attrName, attrValue);
      tn.parentNode?.insertBefore(span, tn);
      span.appendChild(tn);
      wrappedSpans.push(span);
    }
  }

  if (wrappedSpans.length > 0) {
    const newRange = document.createRange();
    newRange.setStartBefore(wrappedSpans[0]);
    newRange.setEndAfter(wrappedSpans[wrappedSpans.length - 1]);
    sel.removeAllRanges();
    sel.addRange(newRange);
  }
  return true;
}

/**
 * Normalizes top-level text/inline/<br> nodes in a contentEditable into <div> lines
 * while moving existing DOM nodes (so active Range references remain valid), then
 * toggles bullets ONLY on the lines touched by the selection or cursor.
 */
export function toggleSelectionBulletsInEditor(editor: HTMLElement | null): boolean {
  if (!editor) return false;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (!editor.contains(range.startContainer)) return false;

  // Normalize top-level inline/br nodes into <div> blocks without cloning/recreating active text nodes
  const children = Array.from(editor.childNodes);
  let pendingDiv: HTMLDivElement | null = null;
  const flushDiv = () => {
    if (pendingDiv && pendingDiv.childNodes.length === 0) {
      pendingDiv.appendChild(document.createElement("br"));
    }
    pendingDiv = null;
  };

  for (const child of children) {
    const childTag = child.nodeType === 1 ? (child as Element).tagName.toLowerCase() : "";
    const isBlock =
      child.nodeType === 1 &&
      (childTag === "div" || childTag === "p" || childTag === "ul" || childTag === "ol");

    if (isBlock) {
      flushDiv();
      continue;
    }

    if (child.nodeType === 1 && childTag === "br") {
      if (!pendingDiv) {
        pendingDiv = document.createElement("div");
        editor.insertBefore(pendingDiv, child);
      }
      pendingDiv.appendChild(child);
      flushDiv();
      continue;
    }

    if (!pendingDiv) {
      pendingDiv = document.createElement("div");
      editor.insertBefore(pendingDiv, child);
    }
    pendingDiv.appendChild(child);
  }
  flushDiv();

  // If editor is completely empty, create one empty <li> inside <ul>
  if (editor.childNodes.length === 0) {
    const ul = document.createElement("ul");
    const li = document.createElement("li");
    li.appendChild(document.createElement("br"));
    ul.appendChild(li);
    editor.appendChild(ul);
    const r = document.createRange();
    r.setStart(li, 0);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    return true;
  }

  // Collect all line blocks (direct <div>/<p> or <li> inside <ul>/<ol>) in document order
  const allBlocks: Element[] = [];
  for (const ch of Array.from(editor.childNodes)) {
    if (ch.nodeType !== 1) continue;
    const chEl = ch as Element;
    const t = chEl.tagName.toLowerCase();
    if (t === "ul" || t === "ol") {
      for (const li of Array.from(chEl.children)) {
        if (li.tagName.toLowerCase() === "li") allBlocks.push(li);
      }
    } else if (t === "div" || t === "p") {
      allBlocks.push(chEl);
    }
  }

  const touchedBlocks = allBlocks.filter((blk) => {
    try {
      return range.intersectsNode(blk) || blk.contains(range.startContainer);
    } catch {
      return blk.contains(range.startContainer);
    }
  });
  if (touchedBlocks.length === 0) return false;

  const allAreLi = touchedBlocks.every((b) => b.tagName.toLowerCase() === "li");

  const createdNodes: Element[] = [];
  if (allAreLi) {
    // Unwrap only touched <li> items back into <div>s, preserving unselected siblings in their <ul>
    const touchedSet = new Set<Element>(touchedBlocks);
    const parentUls = Array.from(new Set(touchedBlocks.map((li) => li.parentElement)));
    for (const ul of parentUls) {
      if (!ul || !ul.parentNode) continue;
      const frag = document.createDocumentFragment();
      let currentUl: HTMLUListElement | null = null;
      for (const li of Array.from(ul.children)) {
        if (touchedSet.has(li)) {
          currentUl = null;
          const div = document.createElement("div");
          while (li.firstChild) div.appendChild(li.firstChild);
          if (!div.firstChild) div.appendChild(document.createElement("br"));
          frag.appendChild(div);
          createdNodes.push(div);
        } else {
          if (!currentUl) {
            currentUl = document.createElement("ul");
            frag.appendChild(currentUl);
          }
          currentUl.appendChild(li);
        }
      }
      ul.parentNode.replaceChild(frag, ul);
    }
  } else {
    // Convert touched blocks into a single <ul> (or append into adjacent <ul>)
    const firstTouched = touchedBlocks[0];
    const insertRef =
      firstTouched.tagName.toLowerCase() === "li"
        ? firstTouched.parentElement
        : firstTouched;
    const ul = document.createElement("ul");
    insertRef?.parentNode?.insertBefore(ul, insertRef);

    for (const blk of touchedBlocks) {
      if (blk.tagName.toLowerCase() === "li") {
        const oldUl = blk.parentElement;
        ul.appendChild(blk);
        createdNodes.push(blk);
        if (oldUl && oldUl.children.length === 0) oldUl.remove();
      } else {
        const li = document.createElement("li");
        while (blk.firstChild) li.appendChild(blk.firstChild);
        if (!li.firstChild) li.appendChild(document.createElement("br"));
        blk.remove();
        ul.appendChild(li);
        createdNodes.push(li);
      }
    }
  }

  if (createdNodes.length > 0) {
    const newRange = document.createRange();
    if (range.collapsed) {
      newRange.selectNodeContents(createdNodes[0]);
      newRange.collapse(false);
    } else {
      newRange.setStartBefore(createdNodes[0]);
      newRange.setEndAfter(createdNodes[createdNodes.length - 1]);
    }
    sel.removeAllRanges();
    sel.addRange(newRange);
  }
  return true;
}

/**
 * Toggles unordered list bullets across an element's richText when not actively editing.
 */
export function toggleRichTextBullets(el: RichTextElementLike): { text: string; richText: string } {
  const baseHtml = sanitizeWhiteboardHtml(
    el.richText || plainTextToSafeHtml(el.text || "")
  );
  if (typeof DOMParser === "undefined") {
    return { text: el.text || "", richText: baseHtml };
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${baseHtml}</div>`, "text/html");
  const root = doc.body.firstChild as Element | null;
  const hasUl = Boolean(root && root.querySelector("ul"));

  let nextHtml = "";
  if (hasUl && root) {
    const parts: string[] = [];
    for (const child of root.childNodes) {
      if (child.nodeType === 1 && (child as Element).tagName.toLowerCase() === "ul") {
        for (const li of (child as Element).querySelectorAll("li")) {
          parts.push(`<div>${li.innerHTML || "<br>"}</div>`);
        }
      } else {
        const s = serializeSanitizedNode(child);
        if (s) parts.push(s);
      }
    }
    nextHtml = sanitizeWhiteboardHtml(parts.join(""));
  } else {
    const lineHtmls: string[] = [];
    let currentLine = "";
    const pushLine = () => {
      lineHtmls.push(currentLine || "<br>");
      currentLine = "";
    };
    for (const child of root?.childNodes || []) {
      const childEl = child.nodeType === 1 ? (child as Element) : null;
      const childTag = childEl?.tagName.toLowerCase() || "";
      if (childEl && (childTag === "div" || childTag === "p")) {
        if (currentLine) pushLine();
        lineHtmls.push(childEl.innerHTML || "<br>");
      } else if (childEl && childTag === "br") {
        pushLine();
      } else {
        currentLine += serializeSanitizedNode(child);
      }
    }
    if (currentLine || lineHtmls.length === 0) pushLine();
    nextHtml = sanitizeWhiteboardHtml(
      `<ul>${lineHtmls.map((lh) => `<li>${lh}</li>`).join("")}</ul>`
    );
  }

  return {
    richText: nextHtml,
    text: extractPlainTextFromSafeHtml(nextHtml),
  };
}

/**
 * Parses element richText into structured lines and styled runs for PNG canvas export.
 */
export function parseRichTextToStyledLines(el: RichTextElementLike): StyledTextLine[] {
  const html = sanitizeWhiteboardHtml(
    el.richText || plainTextToSafeHtml(el.text || "")
  );
  const baseWeight = el.style?.fontWeight ?? (el.type === "sticky" ? 400 : 600);
  const baseBold = baseWeight >= 600;
  const baseItalic = el.style?.fontStyle === "italic";
  const baseStrike = el.style?.textDecoration === "line-through";

  if (!html) return [];
  if (typeof DOMParser === "undefined") {
    return (el.text || "").split("\n").map((line) => ({
      isBullet: false,
      runs: [{ text: line, bold: baseBold, italic: baseItalic, strike: baseStrike }],
    }));
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstChild;
  const lines: StyledTextLine[] = [];
  let currentRuns: StyledTextRun[] = [];
  let currentBullet = false;

  const pushLine = () => {
    lines.push({ isBullet: currentBullet, runs: currentRuns });
    currentRuns = [];
  };

  const walk = (node: Node, state: RunFormatState) => {
    if (node.nodeType === 3) {
      const txt = node.textContent || "";
      if (txt) currentRuns.push({ text: txt, ...state });
      return;
    }
    if (node.nodeType !== 1) return;
    const nodeEl = node as Element;
    const tag = nodeEl.tagName.toLowerCase();
    if (tag === "br") {
      pushLine();
      return;
    }
    const fsAttr = nodeEl.getAttribute?.("data-fs");
    const fwAttr = nodeEl.getAttribute?.("data-fw");
    const fsToken = fsAttr && FS_MAP[fsAttr] ? FS_MAP[fsAttr] : null;
    const nextState: RunFormatState = {
      bold: state.bold || tag === "b" || tag === "strong",
      italic: state.italic || tag === "i" || tag === "em",
      strike: state.strike || tag === "s" || tag === "del" || tag === "strike",
      fontSize: fsToken ? fsToken.fontSize : state.fontSize,
      lineHeight: fsToken ? fsToken.lineHeight : state.lineHeight,
      fontWeight: fwAttr && VALID_FW.has(fwAttr) ? Number(fwAttr) : state.fontWeight,
    };

    if (tag === "li") {
      if (currentRuns.length > 0) pushLine();
      currentBullet = true;
      for (const c of node.childNodes) walk(c, nextState);
      pushLine();
      currentBullet = false;
      return;
    }
    if (tag === "div" || tag === "p") {
      if (currentRuns.length > 0) pushLine();
      for (const c of node.childNodes) walk(c, nextState);
      pushLine();
      return;
    }
    for (const c of node.childNodes) walk(c, nextState);
  };

  if (root) {
    for (const c of root.childNodes) {
      walk(c, {
        bold: baseBold,
        italic: baseItalic,
        strike: baseStrike,
        fontSize: null,
        lineHeight: null,
        fontWeight: null,
      });
    }
  }
  if (currentRuns.length > 0) pushLine();
  return lines;
}

const URL_SPLIT_REGEX = /(https?:\/\/[^\s<]+|www\.[^\s<]+)/gi;

function renderTextWithLinks(text: string, keyPrefix: string): React.ReactNode {
  if (!text) return null;
  const parts = text.split(URL_SPLIT_REGEX);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (/^(https?:\/\/|www\.)/i.test(part)) {
      const cleanMatch = part.match(/^(.*?)([.,;:!?)]*)$/);
      const rawUrl = cleanMatch ? cleanMatch[1] : part;
      const trailing = cleanMatch ? cleanMatch[2] : "";
      const href = rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`;
      return (
        <React.Fragment key={`${keyPrefix}-${idx}`}>
          <a
            href={href}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              window.electronAPI?.openExternalLink?.(href);
            }}
            className="underline text-onicord-accent hover:opacity-80 cursor-pointer pointer-events-auto"
          >
            {rawUrl}
          </a>
          {trailing}
        </React.Fragment>
      );
    }
    return <React.Fragment key={`${keyPrefix}-${idx}`}>{part}</React.Fragment>;
  });
}

function domNodeToReact(node: Node | null, key: string): React.ReactNode {
  if (!node) return null;
  if (node.nodeType === 3) {
    return renderTextWithLinks(node.textContent || "", key);
  }
  if (node.nodeType !== 1) return null;
  const nodeEl = node as Element;
  const tag = nodeEl.tagName.toLowerCase();
  if (tag === "br") return <br key={key} />;

  const children: React.ReactNode[] = [];
  nodeEl.childNodes.forEach((child, idx) => {
    children.push(domNodeToReact(child, `${key}-${idx}`));
  });

  if (tag === "b" || tag === "strong") return <strong key={key} className="font-bold">{children}</strong>;
  if (tag === "i" || tag === "em") return <em key={key} className="italic">{children}</em>;
  if (tag === "s" || tag === "del" || tag === "strike") return <s key={key} className="line-through">{children}</s>;
  if (tag === "ul") return <ul key={key}>{children}</ul>;
  if (tag === "li") return <li key={key}>{children}</li>;
  if (tag === "div" || tag === "p") return <div key={key}>{children}</div>;
  if (tag === "span") {
    const fsAttr = nodeEl.getAttribute?.("data-fs");
    const fwAttr = nodeEl.getAttribute?.("data-fw");
    const spanStyle: React.CSSProperties = {};
    if (fsAttr && FS_MAP[fsAttr]) {
      spanStyle.fontSize = FS_MAP[fsAttr].cssVar;
      spanStyle.lineHeight = FS_MAP[fsAttr].lhVar;
    }
    if (fwAttr && VALID_FW.has(fwAttr)) {
      spanStyle.fontWeight = Number(fwAttr);
    }
    return (
      <span key={key} style={spanStyle}>
        {children}
      </span>
    );
  }
  return <React.Fragment key={key}>{children}</React.Fragment>;
}

export interface RichTextReadOnlyProps {
  el: RichTextElementLike;
  placeholder?: string;
  placeholderClassName?: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Safe React read-only renderer for whiteboard rich text with clickable links.
 */
export function RichTextReadOnly({
  el,
  placeholder,
  placeholderClassName,
  className,
  style,
}: RichTextReadOnlyProps) {
  const safeHtml = useMemo(
    () => sanitizeWhiteboardHtml(el.richText || plainTextToSafeHtml(el.text || "")),
    [el.richText, el.text]
  );

  const renderedNodes = useMemo(() => {
    if (!safeHtml) return null;
    if (typeof DOMParser === "undefined") {
      return renderTextWithLinks(el.text || "", "txt");
    }
    const doc = new DOMParser().parseFromString(`<div>${safeHtml}</div>`, "text/html");
    const root = doc.body.firstChild;
    if (!root) return null;
    const nodes: React.ReactNode[] = [];
    root.childNodes.forEach((child, idx) => {
      nodes.push(domNodeToReact(child, `n-${idx}`));
    });
    return nodes;
  }, [safeHtml, el.text]);

  const isEmpty = !el.text && !safeHtml.replace(/<br\s*\/?>|<div><\/div>/gi, "").trim();

  return (
    <div
      style={style}
      className={cn(
        "whitespace-pre-wrap break-words",
        RICH_TEXT_CLASSES,
        className
      )}
    >
      {isEmpty ? (
        placeholder ? (
          <span className={cn("opacity-40 italic", placeholderClassName)}>
            {placeholder}
          </span>
        ) : null
      ) : (
        renderedNodes
      )}
    </div>
  );
}

export interface WhiteboardRichEditorProps {
  el: RichTextElementLike;
  editorRef: React.MutableRefObject<HTMLDivElement | null>;
  onChange: (id: string | undefined, plain: string, cleanHtml: string) => void;
  onFinishEdit: () => void;
  onSelectionChange?: () => void;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Uncontrolled contentEditable rich text editor for inline formatting & bullets.
 */
export function WhiteboardRichEditor({
  el,
  editorRef,
  onChange,
  onFinishEdit,
  onSelectionChange,
  placeholder,
  className,
  style,
}: WhiteboardRichEditorProps) {
  useEffect(() => {
    const node = editorRef?.current;
    if (!node) return;
    const initialHtml = sanitizeWhiteboardHtml(
      el.richText || plainTextToSafeHtml(el.text || "")
    );
    node.innerHTML = initialHtml;
    requestAnimationFrame(() => {
      if (!editorRef.current) return;
      editorRef.current.focus();
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(editorRef.current);
        if (el.text) range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      onSelectionChange?.();
    });
  }, [el.id]);

  const syncNow = () => {
    const node = editorRef?.current;
    if (!node) return;
    const cleanHtml = sanitizeWhiteboardHtml(node.innerHTML);
    const plain = (node.innerText || "").replace(/\r\n/g, "\n").replace(/\n$/, "");
    onChange(el.id, plain, cleanHtml);
    onSelectionChange?.();
  };

  return (
    <div className="relative w-full h-full">
      {!el.text && placeholder && (
        <div
          style={{ textAlign: style?.textAlign }}
          className="absolute inset-0 pointer-events-none opacity-40 italic select-none truncate"
        >
          {placeholder}
        </div>
      )}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        onInput={syncNow}
        onKeyUp={onSelectionChange}
        onMouseUp={onSelectionChange}
        onPointerDown={(e) => e.stopPropagation()}
        onPaste={(e) => {
          e.preventDefault();
          const plain = e.clipboardData?.getData("text/plain") || "";
          if (plain) {
            document.execCommand("insertText", false, plain);
            syncNow();
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onFinishEdit();
            return;
          }
          if ((e.ctrlKey || e.metaKey) && !e.altKey) {
            const k = e.key.toLowerCase();
            if (k === "b") {
              e.preventDefault();
              document.execCommand("bold");
              syncNow();
            } else if (k === "i") {
              e.preventDefault();
              document.execCommand("italic");
              syncNow();
            } else if (k === "x" && e.shiftKey) {
              e.preventDefault();
              document.execCommand("strikeThrough");
              syncNow();
            }
          }
        }}
        onBlur={onFinishEdit}
        style={style}
        className={cn(
          "w-full h-full outline-none select-text whitespace-pre-wrap break-words cursor-text",
          RICH_TEXT_CLASSES,
          className
        )}
      />
    </div>
  );
}

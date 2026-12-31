import React, { useMemo, type ReactNode } from "react";
import {
  parseInlineStyles,
  isJumboEmojiOnlyMessage,
  redactSpoilersForPreview,
  type ParserUserEntry,
  type ParserRoleEntry,
} from "../../../lib/messageParser";
import { evaluateMessage } from "../../../lib/automod/automodEngine";
import { checkPermission } from "../../../lib/permissionsHelper";
import CensoredContent from "./CensoredContent";

interface MessageBlock {
  type: string;
  content: string;
}

export function parseBlocks(
  text: string | null | undefined,
  allUsers: ParserUserEntry[],
  searchQuery?: string,
  roles: ParserRoleEntry[] = []
): ReactNode[] {
  if (!text) return [];
  const jumbo = isJumboEmojiOnlyMessage(text);

  const codeBlockRegex = /```([\s\S]*?)```/g;
  const blocks: MessageBlock[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = codeBlockRegex.exec(text)) !== null) {
    const matchIndex = match.index;

    if (matchIndex > lastIndex) {
      blocks.push({
        type: "content",
        content: text.substring(lastIndex, matchIndex),
      });
    }

    blocks.push({
      type: "code_block",
      content: match[1].trim(),
    });

    lastIndex = codeBlockRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    blocks.push({
      type: "content",
      content: text.substring(lastIndex),
    });
  }

  // Parse blockquotes and line breaks
  const finalBlocks: MessageBlock[] = [];
  for (const block of blocks) {
    if (block.type === "code_block") {
      finalBlocks.push(block);
      continue;
    }

    const lines = block.content.split("\n");
    let currentQuoteLines: string[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith("> ") || line.startsWith(">")) {
        const quoteContent = line.startsWith("> ")
          ? line.substring(2)
          : line.substring(1);
        currentQuoteLines.push(quoteContent);
      } else {
        if (currentQuoteLines.length > 0) {
          finalBlocks.push({
            type: "blockquote",
            content: currentQuoteLines.join("\n"),
          });
          currentQuoteLines = [];
        }

        if (line.startsWith("# ")) {
          finalBlocks.push({
            type: "heading1",
            content: line.substring(2),
          });
        } else if (line.startsWith("## ")) {
          finalBlocks.push({
            type: "heading2",
            content: line.substring(3),
          });
        } else if (line.startsWith("### ")) {
          finalBlocks.push({
            type: "heading3",
            content: line.substring(4),
          });
        } else {
          finalBlocks.push({
            type: "line",
            content: line,
          });
        }
      }
    }

    if (currentQuoteLines.length > 0) {
      finalBlocks.push({
        type: "blockquote",
        content: currentQuoteLines.join("\n"),
      });
    }
  }

  return finalBlocks.map((block, i) => {
    switch (block.type) {
      case "code_block":
        return (
          <pre
            key={i}
            className="bg-onicord-mantle/80 border border-onicord-island rounded-md p-3.5 font-mono text-xs my-2 overflow-x-auto whitespace-pre-wrap select-text text-left max-w-fit leading-relaxed"
          >
            <code className="text-onicord-text">{block.content}</code>
          </pre>
        );
      case "blockquote":
        return (
          <blockquote
            key={i}
            className="border-l-4 border-onicord-accent/50 bg-onicord-tint/5 pl-3 py-1.5 my-1.5 rounded-r-md text-onicord-muted italic text-left select-text leading-relaxed"
          >
            {parseInlineStyles(block.content, allUsers, searchQuery, roles)}
          </blockquote>
        );
      case "heading1":
        return (
          <h1
            key={i}
            className="text-xl font-black text-onicord-text mt-4 mb-2 text-left select-text leading-snug border-b border-onicord-border pb-1"
          >
            {parseInlineStyles(block.content, allUsers, searchQuery, roles)}
          </h1>
        );
      case "heading2":
        return (
          <h2
            key={i}
            className="text-lg font-black text-onicord-text mt-3.5 mb-1.5 text-left select-text leading-snug"
          >
            {parseInlineStyles(block.content, allUsers, searchQuery, roles)}
          </h2>
        );
      case "heading3":
        return (
          <h3
            key={i}
            className="text-base font-extrabold text-onicord-text mt-3 mb-1 text-left select-text leading-snug"
          >
            {parseInlineStyles(block.content, allUsers, searchQuery, roles)}
          </h3>
        );
      case "line":
      default:
        return (
          <div
            key={i}
            className={`min-h-[1.2em] text-left ${jumbo ? "text-3xl leading-snug" : ""}`}
            style={{ lineHeight: jumbo ? "1.25" : "var(--onicord-chat-line-height, 1.5)" }}
          >
            {parseInlineStyles(block.content, allUsers, searchQuery, roles, { jumbo })}
          </div>
        );
    }
  });
}

export function parseMessageText(
  text: string | null | undefined,
  peers: Record<string, ParserUserEntry> | ParserUserEntry[] | null | undefined,
  profile: ParserUserEntry | null | undefined,
  searchQuery = "",
  isReplyPreview = false,
  roles: ParserRoleEntry[] = [],
): ReactNode {
  if (!text) return "";

  if (text.startsWith('{"type":"sticker"')) {
    try {
      const parsed = JSON.parse(text) as { stickerName?: string; stickerId?: string };
      return `[Sticker: ${parsed.stickerName || parsed.stickerId}]`;
    } catch {
      return "[Sticker]";
    }
  }

  const allUsers = [
    { id: profile?.id, nickname: profile?.nickname || "Usuario" },
    ...Object.values(peers || {}).map((p) => ({
      id: p.id,
      nickname: p.nickname,
    })),
  ];

  if (isReplyPreview) {
    let cleanText = redactSpoilersForPreview(text);
    cleanText = cleanText.replace(/```/g, "").replace(/^>\s?/gm, "");
    cleanText = cleanText.replace(/^#{1,3}\s?/gm, "");
    cleanText = cleanText.replace(/\n+/g, " ");
    return parseInlineStyles(cleanText, allUsers, searchQuery, roles);
  }

  return parseBlocks(text, allUsers, searchQuery, roles);
}

export interface MessageTextContentProps {
  textContent?: string | null;
  text?: string | null;
  peers?: Record<string, ParserUserEntry> | ParserUserEntry[] | null;
  profile?: ParserUserEntry | null;
  searchQuery?: string;
  roles?: ParserRoleEntry[];
  server?: {
    automodSettings?: { enabled?: boolean; [key: string]: unknown } | null;
    userRoles?: Record<string, string | string[]>;
    [key: string]: unknown;
  } | null;
  msg?: {
    userId?: string;
    senderId?: string;
    channelId?: string;
  } | null;
}

export default function MessageTextContent({
  textContent,
  text,
  peers,
  profile,
  searchQuery = "",
  roles = [],
  server = null,
  msg = null,
}: MessageTextContentProps) {
  const content = textContent || text;

  const allUsers = useMemo(
    () => [
      { id: profile?.id, nickname: profile?.nickname || "Usuario" },
      ...Object.values(peers || {}).map((p) => ({
        id: p.id,
        nickname: p.nickname,
      })),
    ],
    [profile?.id, profile?.nickname, peers]
  );

  const automodResult = useMemo(() => {
    if (!content || !server?.automodSettings?.enabled) return null;
    const authorId = msg?.userId || msg?.senderId || null;
    const rawRoles = authorId ? server?.userRoles?.[authorId] : null;
    const authorRoleIds = rawRoles ? (Array.isArray(rawRoles) ? rawRoles : [rawRoles]) : [];
    const isAuthorAdmin = authorId ? checkPermission(server, authorId, "admin") : false;
    return evaluateMessage({
      text: content,
      authorId,
      authorRoleIds,
      isAuthorAdmin,
      channelId: msg?.channelId || null,
      automodSettings: server.automodSettings,
    });
  }, [content, server, msg?.userId, msg?.senderId, msg?.channelId]);

  const renderedContent = useMemo(() => {
    if (!content || content.length === 0) return null;
    if (content.startsWith('{"type":"sticker"')) {
      try {
        const parsed = JSON.parse(content);
        return `[Sticker: ${parsed.stickerName || parsed.stickerId}]`;
      } catch (e) {
        return "[Sticker]";
      }
    }
    if (automodResult?.matched && automodResult.action === "delete") {
      return (
        <span className="italic text-xs text-onicord-muted select-none">
          [Mensaje ocultado por AutoMod: {automodResult.reason}]
        </span>
      );
    }
    if (
      automodResult?.matched &&
      automodResult.action === "censor" &&
      Array.isArray(automodResult.matches) &&
      automodResult.matches.length > 0
    ) {
      const parts: ReactNode[] = [];
      let cursor = 0;
      (automodResult.matches as Array<{ start: number; end: number }>).forEach((m, idx) => {
        if (m.start > cursor) {
          parts.push(
            <React.Fragment key={`pre-${idx}`}>
              {parseInlineStyles(content.slice(cursor, m.start), allUsers, searchQuery, roles)}
            </React.Fragment>
          );
        }
        const originalWord = content.slice(m.start, m.end);
        parts.push(
          <CensoredContent
            key={`censor-${idx}`}
            mask="asterisks"
            maskText={"*".repeat(Math.max(4, originalWord.length))}
          >
            {originalWord}
          </CensoredContent>
        );
        cursor = m.end;
      });
      if (cursor < content.length) {
        parts.push(
          <React.Fragment key="post">
            {parseInlineStyles(content.slice(cursor), allUsers, searchQuery, roles)}
          </React.Fragment>
        );
      }
      return <div className="min-h-[1.2em] text-left">{parts}</div>;
    }
    return parseBlocks(content, allUsers, searchQuery, roles);
  }, [content, allUsers, searchQuery, roles, automodResult]);

  if (!content || content.length === 0) return null;

  return (
    <div
      className="whitespace-pre-wrap break-words text-base text-onicord-subtext select-text cursor-text"
      style={{ lineHeight: "var(--onicord-chat-line-height, 1.5)" }}
    >
      {renderedContent}
    </div>
  );
}

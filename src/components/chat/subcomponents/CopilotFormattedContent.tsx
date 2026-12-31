import { useState, useMemo } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../../icons/MaterialIcon";
import InlineCustomEmoji from "./InlineCustomEmoji";
import {
  CUSTOM_EMOJI_TOKEN_SOURCE,
  parseCustomEmojiToken,
  replaceShortcodesInText,
} from "../../../lib/emojiData";

const INLINE_TOKEN_REGEX_SOURCE = `(${CUSTOM_EMOJI_TOKEN_SOURCE}|\\*\\*\\*[^*\\n]+\\*\\*\\*|\\*\\*[^*\\n]+\\*\\*|\\*[^*\\n]+\\*|~~[^~\\n]+~~|\`[^\`\\n]+\`)`;

interface InlineTokenPart {
  type: string;
  value?: string;
  id?: string;
  shortcode?: string;
  ext?: string;
  animated?: boolean;
}

interface FormattedBlock {
  type: "text" | "code";
  lang?: string;
  content: string;
}

export function InlineFormattedText({ text }: { text?: string | null }) {
  const parts = useMemo<InlineTokenPart[]>(() => {
    const raw = replaceShortcodesInText(String(text || ""));
    const tokens: InlineTokenPart[] = [];
    const regex = new RegExp(INLINE_TOKEN_REGEX_SOURCE, "gi");
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(raw)) !== null) {
      if (match.index > last) {
        tokens.push({ type: "plain", value: raw.slice(last, match.index) });
      }
      const token = match[0];
      const customEmoji = parseCustomEmojiToken(token);
      if (customEmoji) {
        tokens.push({ type: "customEmoji", ...customEmoji });
      } else if (token.startsWith("***") && token.endsWith("***") && token.length > 6) {
        tokens.push({ type: "bold_italic", value: token.slice(3, -3) });
      } else if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
        tokens.push({ type: "bold", value: token.slice(2, -2) });
      } else if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
        tokens.push({ type: "italic", value: token.slice(1, -1) });
      } else if (token.startsWith("~~") && token.endsWith("~~") && token.length > 4) {
        tokens.push({ type: "strike", value: token.slice(2, -2) });
      } else if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
        tokens.push({ type: "inlineCode", value: token.slice(1, -1) });
      } else {
        tokens.push({ type: "plain", value: token });
      }
      last = regex.lastIndex;
    }
    if (last < raw.length) {
      tokens.push({ type: "plain", value: raw.slice(last) });
    }
    return tokens;
  }, [text]);

  return (
    <>
      {parts.map((part, idx) => {
        if (part.type === "customEmoji") {
          return (
            <InlineCustomEmoji
              key={idx}
              id={part.id}
              shortcode={part.shortcode}
              ext={part.ext}
              animated={part.animated}
              sizeClass="w-5 h-5 mx-0.5"
            />
          );
        }
        if (part.type === "bold_italic") {
          return (
            <strong key={idx} className="font-semibold italic text-onicord-text">
              {part.value}
            </strong>
          );
        }
        if (part.type === "bold") {
          return (
            <strong key={idx} className="font-semibold text-onicord-text">
              {part.value}
            </strong>
          );
        }
        if (part.type === "italic") {
          return (
            <em key={idx} className="italic text-onicord-text">
              {part.value}
            </em>
          );
        }
        if (part.type === "strike") {
          return (
            <del key={idx} className="line-through text-onicord-muted">
              {part.value}
            </del>
          );
        }
        if (part.type === "inlineCode") {
          return (
            <code
              key={idx}
              className="px-1.5 py-0.5 rounded-md bg-onicord-surface border border-onicord-border font-mono text-xs text-onicord-text"
            >
              {part.value}
            </code>
          );
        }
        return <span key={idx}>{part.value}</span>;
      })}
    </>
  );
}

function CodeBlock({ lang, content }: { lang?: string; content: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText?.(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="rounded-onicord-inner bg-onicord-surface/85 border border-onicord-border overflow-hidden my-1">
      <div className="px-3 py-1.5 border-b border-onicord-border flex items-center justify-between gap-2 bg-onicord-base/40">
        <span className="text-2xs font-mono uppercase tracking-wider text-onicord-muted truncate">
          {lang || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="h-6 px-1.5 rounded-md flex items-center gap-1 text-2xs text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover transition-colors duration-fast cursor-pointer shrink-0"
          aria-label={t("common.copy", "Copiar")}
        >
          <MaterialIcon name={copied ? "check" : "content_copy"} size={13} className={copied ? "text-onicord-success" : ""} />
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-xs font-mono text-onicord-text whitespace-pre minimal-scrollbar">
        {content}
      </pre>
    </div>
  );
}

export default function FormattedContent({ text }: { text?: string | null }) {
  const blocks = useMemo<FormattedBlock[]>(() => {
    const raw = String(text || "");
    const parts: FormattedBlock[] = [];
    const codeFenceRegex = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = codeFenceRegex.exec(raw)) !== null) {
      if (match.index > lastIndex) {
        const prose = raw.slice(lastIndex, match.index).replace(/^\n+|\n+$/g, "");
        if (prose) parts.push({ type: "text", content: prose });
      }
      parts.push({
        type: "code",
        lang: match[1] || "",
        content: match[2].replace(/\n$/, ""),
      });
      lastIndex = codeFenceRegex.lastIndex;
    }

    if (lastIndex < raw.length) {
      const prose = raw.slice(lastIndex).replace(/^\n+|\n+$/g, "");
      if (prose) parts.push({ type: "text", content: prose });
    }
    return parts;
  }, [text]);

  if (!text) return null;

  return (
    <div className="space-y-2.5 text-sm leading-[1.6] break-words text-onicord-text">
      {blocks.map((block, idx) =>
        block.type === "code" ? (
          <CodeBlock key={idx} lang={block.lang} content={block.content} />
        ) : (
          <p key={idx} className="whitespace-pre-wrap text-onicord-text">
            <InlineFormattedText text={block.content} />
          </p>
        )
      )}
    </div>
  );
}

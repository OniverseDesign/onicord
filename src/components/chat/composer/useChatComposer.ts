import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
  getSelectionCharacterOffsets,
  setSelectionOffsets,
  renderHTMLForInput,
  applyMarkdownFormat,
  extractTextFromInput,
  areCustomEmojisSyncedInDom,
} from "../../../lib/inputFormatter";
import {
  getActiveEmojiQuery,
  replaceCompletedShortcodeAtCursor,
  searchEmojis,
  addRecentEmoji,
  subscribeCustomEmojis,
} from "../../../lib/emojiData";

export interface ComposerSelectionState {
  start: number;
  end: number;
  x: number;
  y: number;
  left: number;
  top: number;
  placement: "top" | "bottom";
  containerBounds: {
    left: number;
    right: number;
    width: number;
  };
}

export interface ActiveEmojiQuery {
  query: string;
  startIndex: number;
  endIndex: number;
}

interface ComposerPeerLike {
  id?: string;
  nickname?: string | null;
  [key: string]: unknown;
}

export interface UseChatComposerParams {
  profile?: {
    id?: string;
    nickname?: string;
    [key: string]: unknown;
  } | null;
  peers?: Record<string, ComposerPeerLike> | ComposerPeerLike[] | null;
}

export function useChatComposer({ profile, peers }: UseChatComposerParams) {
  const [input, setInput] = useState("");
  const [selection, setSelection] = useState<ComposerSelectionState | null>(null);
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [showCommandsPopup, setShowCommandsPopup] = useState(false);
  const [showMentionsPopup, setShowMentionsPopup] = useState(false);
  const [emojiQuery, setEmojiQuery] = useState<ActiveEmojiQuery | null>(null);
  const [stickersTargetRect, setStickersTargetRect] = useState<DOMRect | null>(null);
  const [emojisTargetRect, setEmojisTargetRect] = useState<DOMRect | null>(null);
  const [customEmojiVersion, setCustomEmojiVersion] = useState(0);

  useEffect(() => {
    return subscribeCustomEmojis(() => setCustomEmojiVersion((v) => v + 1));
  }, []);

  const tyrannyInputRef = useRef<HTMLDivElement | null>(null);
  const isLocalTypingRef = useRef(false);
  const emojiQueryRef = useRef<ActiveEmojiQuery | null>(null);

  useEffect(() => {
    emojiQueryRef.current = emojiQuery;
  }, [emojiQuery]);

  const allUsers = useMemo(
    () => [
      { id: profile?.id, nickname: profile?.nickname || "Usuario" },
      ...Object.values(peers || {}).map((p) => ({
        id: p.id,
        nickname: p.nickname,
      })),
    ],
    [profile, peers]
  );

  // Measure selection and popover position directly over highlighted text
  const handleInputSelection = useCallback(() => {
    const inputEl = tyrannyInputRef.current;
    if (!inputEl) return;

    const { start, end } = getSelectionCharacterOffsets(inputEl);

    if (start !== end) {
      const winSel = window.getSelection();
      if (!winSel || winSel.rangeCount === 0 || winSel.isCollapsed) {
        setSelection(null);
        return;
      }

      const range = winSel.getRangeAt(0);
      if (!inputEl.contains(range.startContainer) || !inputEl.contains(range.endContainer)) {
        setSelection(null);
        return;
      }

      const rects = range.getClientRects();
      const textRect = rects && rects.length > 0 ? rects[0] : range.getBoundingClientRect();

      if (!textRect || (textRect.width === 0 && textRect.height === 0)) {
        setSelection(null);
        return;
      }

      const inputRect = inputEl.getBoundingClientRect();
      // Hide if selection has scrolled out of inputEl's visible bounds
      if (textRect.bottom < inputRect.top || textRect.top > inputRect.bottom) {
        setSelection(null);
        return;
      }

      const chatPanelEl = inputEl.closest(".onicord-chat-input-bar") || inputEl;
      const containerRect = chatPanelEl.getBoundingClientRect();

      const centerX = textRect.left + textRect.width / 2;

      // Estimate toolbar width as ~270px (half is 135px) + padding
      const halfBarWidth = 135;
      const padding = 8;
      let clampedX = centerX;

      if (containerRect.width >= halfBarWidth * 2 + padding * 2) {
        const minX = containerRect.left + halfBarWidth + padding;
        const maxX = containerRect.right - halfBarWidth - padding;
        clampedX = Math.max(minX, Math.min(centerX, maxX));
      } else {
        const minX = halfBarWidth + padding;
        const maxX = window.innerWidth - halfBarWidth - padding;
        clampedX = Math.max(minX, Math.min(centerX, maxX));
      }

      // Vertical position: 8px above the top of the selected text line
      let topY = textRect.top - 8;
      let placement: "top" | "bottom" = "top";

      // If too close to the top of the screen (less than 48px), flip below
      if (topY < 48) {
        topY = textRect.bottom + 8;
        placement = "bottom";
      }

      setSelection({
        start,
        end,
        x: clampedX,
        y: topY,
        left: clampedX,
        top: topY,
        placement,
        containerBounds: {
          left: containerRect.left,
          right: containerRect.right,
          width: containerRect.width,
        },
      });
    } else {
      setSelection(null);
    }
  }, []);

  // Sync selection with document selection changes
  useEffect(() => {
    const handleDocSelectionChange = () => {
      const inputEl = tyrannyInputRef.current;
      if (!inputEl) return;

      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) {
        setSelection((prev) => (prev ? null : prev));
        return;
      }

      if (!inputEl.contains(sel.anchorNode) || !inputEl.contains(sel.focusNode)) {
        setSelection((prev) => (prev ? null : prev));
        return;
      }

      if (sel.isCollapsed) {
        setSelection((prev) => (prev ? null : prev));
        const activeEmoji = emojiQueryRef.current;
        if (activeEmoji) {
          const offsets = getSelectionCharacterOffsets(inputEl);
          const currentActive = getActiveEmojiQuery(
            extractTextFromInput(inputEl),
            offsets.start
          );
          if (
            !currentActive ||
            currentActive.startIndex !== activeEmoji.startIndex
          ) {
            setEmojiQuery(null);
          }
        }
        return;
      }

      handleInputSelection();
    };

    document.addEventListener("selectionchange", handleDocSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", handleDocSelectionChange);
    };
  }, [handleInputSelection]);

  // Update floating bar position if input scrolls or window resizes while text is selected
  useEffect(() => {
    const inputEl = tyrannyInputRef.current;
    if (!inputEl) return;

    const handleUpdate = () => {
      if (selection) {
        handleInputSelection();
      }
    };

    inputEl.addEventListener("scroll", handleUpdate, { passive: true });
    window.addEventListener("resize", handleUpdate, { passive: true });
    return () => {
      inputEl.removeEventListener("scroll", handleUpdate);
      window.removeEventListener("resize", handleUpdate);
    };
  }, [selection, handleInputSelection]);

  // Sync contenteditable HTML when input changes externally
  useEffect(() => {
    const el = tyrannyInputRef.current;
    if (!el) return;

    const isLocalTyping = isLocalTypingRef.current;
    isLocalTypingRef.current = false;

    const currentDomText = extractTextFromInput(el);
    if (isLocalTyping && currentDomText !== input) {
      return;
    }

    const targetHTML = renderHTMLForInput(input, allUsers);

    const hasFormattingSpans = /<span(?![^>]*data-emoji-token=)/.test(targetHTML);
    const domHasFormattingSpans = Boolean(
      el.querySelector("span:not([data-emoji-token])")
    );
    if (
      !hasFormattingSpans &&
      !domHasFormattingSpans &&
      currentDomText === input &&
      areCustomEmojisSyncedInDom(el, input) &&
      (input !== "" || el.innerHTML === "")
    ) {
      return;
    }

    if (el.innerHTML !== targetHTML) {
      const offsets = getSelectionCharacterOffsets(el);
      el.innerHTML = targetHTML;
      if (document.activeElement === el) {
        setSelectionOffsets(el, offsets.start, offsets.end);
      }
    }
  }, [input, allUsers, customEmojiVersion]);

  // Track /commands and @mentions trigger
  useEffect(() => {
    if (!input) {
      setShowCommandsPopup(false);
      setShowMentionsPopup(false);
      setEmojiQuery(null);
      return;
    }

    const partes = input.split(" ");
    const ultimaPalabra = partes[partes.length - 1];

    const isCommand = partes.length === 1 && input.startsWith("/");
    const isMention = ultimaPalabra.startsWith("@");

    setShowCommandsPopup(isCommand);
    setShowMentionsPopup(isMention);
    if (isCommand || isMention) {
      setEmojiQuery(null);
    }
  }, [input]);

  // Process typed input for live :shortcode: replacement and :query autocomplete
  const processComposerInput = useCallback(
    (rawText: string): string => {
      const el = tyrannyInputRef.current;
      let cursorPos = rawText.length;
      let isCollapsed = true;

      if (el) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          if (
            el.contains(range.startContainer) &&
            el.contains(range.endContainer)
          ) {
            const offsets = getSelectionCharacterOffsets(el);
            cursorPos = offsets.end;
            isCollapsed = offsets.start === offsets.end;
          }
        }
      }

      if (isCollapsed) {
        const replaced = replaceCompletedShortcodeAtCursor(rawText, cursorPos);
        if (replaced) {
          if (el) {
            el.innerHTML = renderHTMLForInput(replaced.newText, allUsers);
            setSelectionOffsets(el, replaced.newCursorPos, replaced.newCursorPos);
          }
          addRecentEmoji(replaced.emoji);
          isLocalTypingRef.current = false;
          setInput(replaced.newText);
          setEmojiQuery(null);
          setShowMentionsPopup(false);
          setShowCommandsPopup(false);
          return replaced.newText;
        }
      }

      // Strip browser-inserted <br> / empty wrappers so CSS :empty placeholder reappears
      if (!rawText && el && el.innerHTML !== "") {
        el.innerHTML = "";
        if (document.activeElement === el) {
          setSelectionOffsets(el, 0, 0);
        }
      }

      isLocalTypingRef.current = true;
      setInput(rawText);

      const active = isCollapsed ? getActiveEmojiQuery(rawText, cursorPos) : null;
      if (active && searchEmojis(active.query, { limit: 1 }).length > 0) {
        setEmojiQuery(active);
      } else {
        setEmojiQuery(null);
      }

      return rawText;
    },
    [allUsers]
  );

  // Insert emoji at caret
  const handleSelectEmoji = useCallback(
    (emoji: string) => {
      const el = tyrannyInputRef.current;
      if (!el) {
        setInput((prev) => `${prev || ""}${emoji}`);
        setEmojiQuery(null);
        return;
      }

      const currentText = extractTextFromInput(el);
      const offsets = getSelectionCharacterOffsets(el);
      const hasSelInside =
        document.activeElement === el ||
        offsets.start > 0 ||
        offsets.end > 0;
      const start = hasSelInside
        ? Math.max(0, Math.min(offsets.start, currentText.length))
        : currentText.length;
      const end = hasSelInside
        ? Math.max(start, Math.min(offsets.end, currentText.length))
        : currentText.length;

      const newText = currentText.slice(0, start) + emoji + currentText.slice(end);
      const newCursorPos = start + emoji.length;

      el.innerHTML = renderHTMLForInput(newText, allUsers);
      el.focus();
      setSelectionOffsets(el, newCursorPos, newCursorPos);
      requestAnimationFrame(() => {
        el.focus();
        setSelectionOffsets(el, newCursorPos, newCursorPos);
      });

      setEmojiQuery(null);
      isLocalTypingRef.current = false;
      setInput(newText);
    },
    [allUsers]
  );

  // Apply markdown formatting (bold, italic, strike, spoiler, etc.)
  const applyFormatting = useCallback((prefix: string, suffix = prefix) => {
    const inputEl = tyrannyInputRef.current;
    if (!inputEl) return;

    let start = 0;
    let end = 0;
    const offsets = getSelectionCharacterOffsets(inputEl);
    if (offsets.start !== offsets.end) {
      start = offsets.start;
      end = offsets.end;
    } else if (selection && selection.start !== selection.end) {
      start = selection.start;
      end = selection.end;
    } else {
      start = offsets.start;
      end = offsets.end;
    }

    const text = extractTextFromInput(inputEl) || input || "";
    const { newText, newStart, newEnd } = applyMarkdownFormat(
      text,
      { start, end },
      prefix,
      suffix
    );

    setInput(newText);
    setSelection(null);

    inputEl.innerHTML = renderHTMLForInput(newText, allUsers);

    requestAnimationFrame(() => {
      inputEl.focus();
      setSelectionOffsets(inputEl, newStart, newEnd);
    });
  }, [allUsers, input, selection]);

  return {
    input,
    setInput,
    selection,
    setSelection,
    isInputFocused,
    setIsInputFocused,
    showCommandsPopup,
    setShowCommandsPopup,
    showMentionsPopup,
    setShowMentionsPopup,
    emojiQuery,
    setEmojiQuery,
    stickersTargetRect,
    setStickersTargetRect,
    emojisTargetRect,
    setEmojisTargetRect,
    tyrannyInputRef,
    isLocalTypingRef,
    handleInputSelection,
    processComposerInput,
    handleSelectEmoji,
    applyFormatting,
  };
}

import MaterialIcon from "../components/icons/MaterialIcon";
import { copyTextToClipboard, readTextFromClipboard } from "./clipboard";
import { setSelectionOffsets } from "./inputFormatter";

/**
 * Builds Cut / Copy / Paste items for the rich chat input context menu.
 * `data` = { start, end, hasSelection } captured when the menu was opened.
 */
export function buildInputContextMenuItems({ t, data = {}, input, setInput, inputRef, isTextarea = false }) {
  const text = typeof input === "string" ? input : "";
  const hasOffsets = Number.isInteger(data.start) && Number.isInteger(data.end);
  const start = hasOffsets ? Math.min(data.start, data.end) : text.length;
  const end = hasOffsets ? Math.max(data.start, data.end) : text.length;
  const hasSelection = end > start;
  const selectedText = text.slice(start, end);

  const restoreCaret = (pos) => {
    requestAnimationFrame(() => {
      const el = inputRef?.current;
      if (!el) return;
      el.focus();
      try {
        if (isTextarea) el.setSelectionRange(pos, pos);
        else setSelectionOffsets(el, pos, pos);
      } catch (_) {}
    });
  };

  return [
    {
      label: t("contextMenu.cutText", "Cortar"),
      icon: <MaterialIcon name="content_cut" size="base" />,
      disabled: !hasSelection,
      onClick: async () => {
        if (!hasSelection) return;
        await copyTextToClipboard(selectedText);
        setInput(text.slice(0, start) + text.slice(end));
        restoreCaret(start);
      },
    },
    {
      label: t("contextMenu.copyText", "Copiar"),
      icon: <MaterialIcon name="content_copy" size="base" />,
      disabled: !hasSelection,
      onClick: async () => {
        if (!hasSelection) return;
        await copyTextToClipboard(selectedText);
        inputRef?.current?.focus();
      },
    },
    {
      label: t("contextMenu.pasteText", "Pegar texto"),
      icon: <MaterialIcon name="content_paste" size="base" />,
      onClick: async () => {
        const clip = await readTextFromClipboard();
        if (clip) {
          setInput(text.slice(0, start) + clip + text.slice(end));
          restoreCaret(start + clip.length);
        } else {
          inputRef?.current?.focus();
        }
      },
    },
  ];
}

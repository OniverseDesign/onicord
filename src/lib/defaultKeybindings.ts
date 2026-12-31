/**
 * Default Keybindings and Keybinding Normalization Utilities for Onicord
 */

export interface Keybinding {
  id: string;
  action: string;
  shortcut: string;
}

export const DEFAULT_KEYBINDINGS: Keybinding[] = [
  { id: "default-focus-search", action: "focus_search", shortcut: "Ctrl + F" },
  { id: "default-quick-switcher", action: "open_quick_switcher", shortcut: "Ctrl + K" },
  { id: "default-toggle-mute", action: "toggle_mute", shortcut: "Ctrl + Shift + M" },
  { id: "default-toggle-deafen", action: "toggle_deafen", shortcut: "Ctrl + Shift + D" },
  { id: "default-disconnect-voice", action: "disconnect_voice", shortcut: "Ctrl + Shift + E" },
  { id: "default-remote-play-revoke", action: "remote_play_revoke_input", shortcut: "Ctrl + Shift + Backspace" },
  { id: "default-open-settings", action: "open_settings", shortcut: "Ctrl + ," },
  { id: "default-open-pinned", action: "open_pinned", shortcut: "Ctrl + P" },
  { id: "default-go-to-dashboard", action: "go_to_dashboard", shortcut: "Alt + Home" },
  { id: "default-open-server-settings", action: "open_server_settings", shortcut: "Ctrl + Shift + S" },
  { id: "default-switch-server-up", action: "switch_server_up", shortcut: "Ctrl + Alt + ArrowUp" },
  { id: "default-switch-server-down", action: "switch_server_down", shortcut: "Ctrl + Alt + ArrowDown" },
  { id: "default-wb-select", action: "wb_tool_select", shortcut: "V" },
  { id: "default-wb-hand", action: "wb_tool_hand", shortcut: "H" },
  { id: "default-wb-pen", action: "wb_tool_pen", shortcut: "P" },
  { id: "default-wb-eraser", action: "wb_tool_eraser", shortcut: "E" },
  { id: "default-wb-sticky", action: "wb_tool_sticky", shortcut: "S" },
  { id: "default-wb-shape", action: "wb_tool_shape", shortcut: "R" },
  { id: "default-wb-text", action: "wb_tool_text", shortcut: "T" },
  { id: "default-wb-section", action: "wb_tool_section", shortcut: "F" },
];

export const isMac =
  typeof navigator !== "undefined"
    ? /Mac|iPhone|iPod|iPad/i.test(navigator.platform || navigator.userAgent)
    : typeof process !== "undefined" && process.platform === "darwin";

/**
 * Standardize shortcut representation regardless of key order, case or whitespace
 * e.g. "Ctrl + Shift + F" <=> "shift + ctrl + f" => "ctrl+shift+f"
 * Handles "control" -> "ctrl", "comma" / "," -> ",", "cmd"/"command" -> "meta", "option" -> "alt", etc.
 */
export function canonicalizeShortcut(str?: string | null): string {
  if (!str) return "";
  const tokens = str
    .toLowerCase()
    .replace(/\s+/g, "")
    .split("+")
    .filter(Boolean)
    .map((token) => {
      if (token === "control") return "ctrl";
      if (token === "comma" || token === ",") return ",";
      if (token === "cmd" || token === "command") return "meta";
      if (token === "option") return "alt";
      const m = token.match(/^mouse(\d+)$/);
      if (m) return `mouse${m[1]}`;
      return token;
    });

  const modifierOrder: Record<string, number> = { ctrl: 1, alt: 2, shift: 3, meta: 4 };
  const modifiers: string[] = [];
  const keys: string[] = [];

  for (const token of tokens) {
    if (modifierOrder[token]) {
      modifiers.push(token);
    } else {
      keys.push(token);
    }
  }

  modifiers.sort((a, b) => modifierOrder[a] - modifierOrder[b]);
  keys.sort();

  return [...modifiers, ...keys].join("+");
}

/**
 * Normalizes user keybindings by providing defaults for any standard actions that
 * have not yet been defined by the user. Preserves all user custom bindings.
 */
export function normalizeKeybindings(userKeybindings?: Keybinding[] | null): Keybinding[] {
  const generateId = (): string => {
    try {
      return crypto.randomUUID();
    } catch {
      return `kb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    }
  };

  if (!Array.isArray(userKeybindings) || userKeybindings.length === 0) {
    return DEFAULT_KEYBINDINGS.map((kb) => ({
      ...kb,
      id: generateId(),
    }));
  }

  const result: Keybinding[] = [...userKeybindings];
  const configuredActions = new Set(userKeybindings.map((kb) => kb.action));

  for (const def of DEFAULT_KEYBINDINGS) {
    if (!configuredActions.has(def.action)) {
      result.push({
        ...def,
        id: generateId(),
      });
    }
  }

  return result;
}


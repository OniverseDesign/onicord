const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

describe("defaultKeybindings", () => {
  it("includes open_quick_switcher (Ctrl + K) and preserves custom user bindings", async () => {
    const modUrl = pathToFileURL(path.resolve(__dirname, "../src/lib/defaultKeybindings.js")).href;
    const {
      DEFAULT_KEYBINDINGS,
      canonicalizeShortcut,
      normalizeKeybindings,
    } = await import(modUrl);

    const qs = DEFAULT_KEYBINDINGS.find((kb) => kb.action === "open_quick_switcher");
    assert.ok(qs, "open_quick_switcher must exist in DEFAULT_KEYBINDINGS");
    assert.equal(canonicalizeShortcut(qs.shortcut), "ctrl+k");

    const normalized = normalizeKeybindings([
      { id: "custom-1", action: "toggle_mute", shortcut: "Alt + M" },
    ]);
    assert.equal(normalized.find((kb) => kb.action === "toggle_mute")?.shortcut, "Alt + M");
    assert.ok(
      normalized.some((kb) => kb.action === "open_quick_switcher"),
      "normalizeKeybindings must backfill open_quick_switcher",
    );
  });
});

const test = require("node:test");
const assert = require("node:assert/strict");

async function loadEmojiData() {
  return await import("../src/lib/emojiData.js");
}

test("searchEmojis: returns empty array for blank query", async () => {
  const { searchEmojis } = await loadEmojiData();
  assert.deepEqual(searchEmojis(""), []);
  assert.deepEqual(searchEmojis("   "), []);
});

test("searchEmojis: ranks exact shortcode/alias matches before prefix and substring matches", async () => {
  const { searchEmojis, EMOJI_LIST } = await loadEmojiData();
  const sample = EMOJI_LIST.find((e) => e.normalizedShortcode && e.normalizedShortcode.length >= 4);
  assert.ok(sample, "Expected at least one emoji with shortcode >= 4 chars");

  const results = searchEmojis(sample.normalizedShortcode);
  assert.ok(results.length > 0);
  assert.equal(results[0].normalizedShortcode, sample.normalizedShortcode);

  // Prefix match should include the sample
  const prefix = sample.normalizedShortcode.slice(0, 3);
  const prefixResults = searchEmojis(prefix, { limit: 50 });
  assert.ok(prefixResults.some((r) => r.emoji === sample.emoji));
});

test("searchEmojis: respects recentEmojis tie-breaking and limit", async () => {
  const { searchEmojis } = await loadEmojiData();
  const all = searchEmojis("sm", { limit: 10 });
  assert.ok(all.length >= 2);
  assert.ok(all.length <= 10);

  const lastEmoji = all[all.length - 1].emoji;
  const limited = searchEmojis("sm", { recentEmojis: [lastEmoji], limit: 5 });
  assert.equal(limited.length, 5);
});

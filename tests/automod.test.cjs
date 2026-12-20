const test = require("node:test");
const assert = require("node:assert/strict");

async function loadAutomod() {
  return await import("../src/lib/automod/automodEngine.js");
}

test("AutoMod: detects Spanish/English words with accents and leetspeak", async () => {
  const { evaluateMessage } = await loadAutomod();
  const settings = {
    enabled: true,
    presets: { es: true, en: true },
    customWords: ["palabrota"],
    rules: { words: { enabled: true, action: "censor" } },
  };

  const res1 = evaluateMessage({ text: "Eres un cabrón total", automodSettings: settings });
  assert.equal(res1.matched, true);
  assert.equal(res1.rule, "words");
  assert.equal(res1.action, "censor");
  assert.equal(res1.matches.length, 1);

  const res2 = evaluateMessage({ text: "esto es m13rd4 pura", automodSettings: settings });
  assert.equal(res2.matched, true);
  assert.equal(res2.rule, "words");

  const res3 = evaluateMessage({ text: "mensaje completamente normal", automodSettings: settings });
  assert.equal(res3.matched, false);
});

test("AutoMod: admin and exempt roles/channels bypass rules", async () => {
  const { evaluateMessage } = await loadAutomod();
  const settings = {
    enabled: true,
    presets: { es: true },
    rules: { words: { enabled: true, action: "delete" } },
    exemptRoleIds: ["mod-role"],
    exemptChannelIds: ["ch-free"],
  };

  assert.equal(
    evaluateMessage({ text: "mierda", isAuthorAdmin: true, automodSettings: settings }).matched,
    false
  );
  assert.equal(
    evaluateMessage({ text: "mierda", authorRoleIds: ["mod-role"], automodSettings: settings }).matched,
    false
  );
  assert.equal(
    evaluateMessage({ text: "mierda", channelId: "ch-free", automodSettings: settings }).matched,
    false
  );
});

test("AutoMod: detects spam burst and duplicates", async () => {
  const { evaluateMessage } = await loadAutomod();
  const now = 100000;
  const settings = {
    enabled: true,
    rules: {
      words: { enabled: false },
      spam: { enabled: true, action: "delete", maxMessages: 3, windowSec: 5, blockDuplicates: true },
    },
  };

  const recentBurst = [
    { authorId: "u1", text: "a", timestamp: now - 1000 },
    { authorId: "u1", text: "b", timestamp: now - 2000 },
    { authorId: "u1", text: "c", timestamp: now - 3000 },
  ];
  const resBurst = evaluateMessage({
    text: "d",
    authorId: "u1",
    automodSettings: settings,
    recentMessages: recentBurst,
    now,
  });
  assert.equal(resBurst.matched, true);
  assert.equal(resBurst.rule, "spam");

  const recentDup = [
    { authorId: "u1", text: "hola", timestamp: now - 1000 },
    { authorId: "u1", text: "hola", timestamp: now - 2000 },
  ];
  const resDup = evaluateMessage({
    text: "hola",
    authorId: "u1",
    automodSettings: settings,
    recentMessages: recentDup,
    now,
  });
  assert.equal(resDup.matched, true);
  assert.equal(resDup.rule, "spam");
});

test("AutoMod: detects links, excessive mentions and caps", async () => {
  const { evaluateMessage } = await loadAutomod();
  const settings = {
    enabled: true,
    rules: {
      words: { enabled: false },
      links: { enabled: true, action: "delete", mode: "blacklist", domains: ["spam.com"] },
      mentions: { enabled: true, action: "warn", maxMentions: 2 },
      caps: { enabled: true, action: "warn", thresholdPercent: 75, minLength: 10 },
    },
  };

  const resLink = evaluateMessage({ text: "mira https://sub.spam.com/abc", automodSettings: settings });
  assert.equal(resLink.matched, true);
  assert.equal(resLink.rule, "links");

  const resMentions = evaluateMessage({ text: "@uno @dos @tres hola", automodSettings: settings });
  assert.equal(resMentions.matched, true);
  assert.equal(resMentions.rule, "mentions");

  const resCaps = evaluateMessage({ text: "ESTO ES TODO EN MAYUSCULAS", automodSettings: settings });
  assert.equal(resCaps.matched, true);
  assert.equal(resCaps.rule, "caps");
});

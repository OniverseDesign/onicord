const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { SearchStore, parseSearchQuery } = require("../electron/p2p/searchStore.cjs");

function createTestStore() {
  const dbs = new Map();
  const mockChatStore = {
    _safeCode: (c) => String(c || "").trim().toUpperCase(),
    getTombstones: async () => new Set(),
    listChannelIds: async () => [],
    load: async () => [],
  };
  return new SearchStore(mockChatStore, {
    getDb: (code) => {
      if (!dbs.has(code)) dbs.set(code, new DatabaseSync(":memory:"));
      return dbs.get(code);
    },
  });
}

test("searchStore FTS5: parseSearchQuery extracts operators, phrases, and terms", () => {
  const parsed = parseSearchQuery('from:Alice in:#dev has:file "hola mundo" servidor');
  assert.equal(parsed.filters.from, "alice");
  assert.equal(parsed.filters.in, "dev");
  assert.equal(parsed.filters.hasFile, true);
  assert.deepEqual(parsed.phrases, ["hola mundo"]);
  assert.deepEqual(parsed.terms, ["servidor"]);
});

test("searchStore FTS5: indexes, searches with diacritics, phrases, and removes messages", async () => {
  const store = createTestStore();
  store.indexMessage("ROOM1", {
    id: "m1",
    channelId: "general",
    authorId: "u1",
    authorNickname: "María",
    text: "Vamos a tomar café hoy por la tarde",
    timestamp: 1000,
  });
  store.indexMessage("ROOM1", {
    id: "m2",
    channelId: "dev",
    authorId: "u2",
    authorNickname: "Juan",
    text: "Aquí va el reporte final https://example.com [FILE_ATTACHMENT]:{\"id\":\"f1\",\"name\":\"captura.png\"}",
    timestamp: 2000,
  });
  store.indexMessage("ROOM2", {
    id: "m3",
    channelId: "general",
    authorId: "u1",
    authorNickname: "María",
    text: "café en otra sala",
    timestamp: 3000,
  });

  // Diacritics insensitivity + room isolation
  const cafeHits = await store.search("ROOM1", "cafe");
  assert.equal(cafeHits.length, 1);
  assert.equal(cafeHits[0].id, "m1");

  // Exact phrase
  const phraseHits = await store.search("ROOM1", '"tomar cafe"');
  assert.equal(phraseHits.length, 1);
  assert.equal(phraseHits[0].id, "m1");

  // Operators: from:, in:, has:file, has:image, has:link
  const opHits = await store.search("ROOM1", "from:juan in:#dev has:image has:link");
  assert.equal(opHits.length, 1);
  assert.equal(opHits[0].id, "m2");

  // Channel-only scoping
  const scopedMiss = await store.search("ROOM1", "cafe", { channelOnly: true, channelId: "dev" });
  assert.equal(scopedMiss.length, 0);

  // Removal
  store.removeMessage("ROOM1", "m1");
  const afterRemove = await store.search("ROOM1", "cafe");
  assert.equal(afterRemove.length, 0);
});

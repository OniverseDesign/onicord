const test = require("node:test");
const assert = require("node:assert/strict");

async function loadUtils() {
  return await import("../src/lib/chat/chatMessageUtils.js");
}

test("chatMessageUtils: extractAttachmentsFromText parses plain and JSON-wrapped attachments", async () => {
  const { extractAttachmentsFromText } = await loadUtils();
  assert.deepEqual(extractAttachmentsFromText("hello"), []);
  const plain = 'Look [FILE_ATTACHMENT]:{"id":"f1","name":"a.png"}';
  assert.equal(extractAttachmentsFromText(plain)[0].id, "f1");

  const wrapped = JSON.stringify({ body: 'Hi [FILE_ATTACHMENT]:{"id":"f2","name":"b.pdf"}' });
  assert.equal(extractAttachmentsFromText(wrapped)[0].id, "f2");
});

test("chatMessageUtils: normalizeChatMessage unwraps nested JSON body and flags nudge", async () => {
  const { normalizeChatMessage } = await loadUtils();
  const msg = normalizeChatMessage({
    id: "m1",
    timestamp: 1000,
    text: JSON.stringify({ body: "Hola", replyTo: "m0", isEphemeral: true }),
  });
  assert.equal(msg.text, "Hola");
  assert.equal(msg.replyTo, "m0");
  assert.equal(msg.isEphemeral, true);
  assert.equal(msg.expiresAt, 61000);
  assert.equal(msg._normalized, true);

  const nudge = normalizeChatMessage({ id: "m2", text: "[NUDGE_MESSAGE] ping" });
  assert.equal(nudge.isNudge, true);
});

test("chatMessageUtils: parseClientSearchQuery and matchParsedSearchQuery handle filters & phrases", async () => {
  const { parseClientSearchQuery, matchParsedSearchQuery } = await loadUtils();
  const parsed = parseClientSearchQuery('from:Juan in:#general has:image "buen dia" café');
  assert.equal(parsed.filters.from, "juan");
  assert.equal(parsed.filters.in, "general");
  assert.equal(parsed.filters.hasImage, true);
  assert.deepEqual(parsed.phrases, ["buen dia"]);
  assert.deepEqual(parsed.terms, ["cafe"]);

  const hit = {
    channelId: "general",
    authorNickname: "Juan",
    text: "Buen día tomando cafe",
    fileName: "foto.png",
  };
  const miss = {
    channelId: "general",
    authorNickname: "Maria",
    text: "Buen día tomando cafe",
    fileName: "foto.png",
  };
  assert.equal(matchParsedSearchQuery(hit, parsed), true);
  assert.equal(matchParsedSearchQuery(miss, parsed), false);
});

test("chatMessageUtils: processHistoryWithReactions aggregates reactions, pins, and edits", async () => {
  const { processHistoryWithReactions } = await loadUtils();
  const { messages, pinnedIds } = processHistoryWithReactions([
    { id: "m1", text: "original" },
    { id: "e1", text: '[EDIT_MESSAGE]:{"messageId":"m1","newText":"edited"}' },
    { id: "r1", text: '[REACTION_ACTION]:{"messageId":"m1","emoji":"👍","userId":"u1"}' },
    { id: "r2", text: '[REACTION_ACTION]:{"messageId":"m1","emoji":"👍","userId":"u2"}' },
    { id: "r3", text: '[REACTION_ACTION]:{"messageId":"m1","emoji":"👍","userId":"u1"}' },
    { id: "p1", text: '[PIN_ACTION]:{"messageId":"m1","isPinned":true}' },
  ]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].text, "edited");
  assert.equal(messages[0].edited, true);
  assert.deepEqual(messages[0].reactions["👍"], ["u2"]);
  assert.deepEqual(pinnedIds, ["m1"]);
});

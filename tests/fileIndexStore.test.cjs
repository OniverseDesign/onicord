const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

// Stub dbManager.cjs before requiring fileIndexStore.cjs so tests run in plain Node
// without requiring native better-sqlite3 ABI bindings.
const dbManagerPath = path.resolve(__dirname, "../electron/storage/dbManager.cjs");
require.cache[dbManagerPath] = {
  id: dbManagerPath,
  filename: dbManagerPath,
  loaded: true,
  exports: { DbManager: { getInstance: () => ({}) } },
};

const {
  isDmChannel,
  isUserInDmChannel,
  canUserAccessFile,
  extractFileAttachmentsFromText,
} = require("../electron/p2p/fileIndexStore.cjs");

describe("fileIndexStore DM isolation helpers", () => {
  it("detects dm_ prefixed channels", () => {
    assert.equal(isDmChannel("dm_alice_bob"), true);
    assert.equal(isDmChannel("general"), false);
    assert.equal(isDmChannel(""), false);
    assert.equal(isDmChannel(null), false);
  });

  it("restricts DM channel access strictly to participants", () => {
    assert.equal(isUserInDmChannel("general", "eve"), true);
    assert.equal(isUserInDmChannel("dm_alice_bob", "alice"), true);
    assert.equal(isUserInDmChannel("dm_alice_bob", "bob"), true);
    assert.equal(isUserInDmChannel("dm_alice_bob", "eve"), false);
    assert.equal(isUserInDmChannel("dm_alice_bob", ""), false);
    assert.equal(isUserInDmChannel("dm_alice_bob", null), false);
  });

  it("enforces participant access in canUserAccessFile", () => {
    assert.equal(canUserAccessFile(null, "alice"), false);
    assert.equal(canUserAccessFile({ id: "f1", channelId: "general" }, "eve"), true);
    assert.equal(canUserAccessFile({ id: "f2", channelId: "dm_alice_bob" }, "alice"), true);
    assert.equal(canUserAccessFile({ id: "f2", channelId: "dm_alice_bob" }, "eve"), false);
  });

  it("extracts [FILE_ATTACHMENT] JSON objects from plain and JSON-wrapped messages", () => {
    const plain = 'Mira esto [FILE_ATTACHMENT]:{"id":"file-1","name":"a.png"} y [FILE_ATTACHMENT]:{"id":"file-2","name":"b.pdf"}';
    const extracted = extractFileAttachmentsFromText(plain);
    assert.equal(extracted.length, 2);
    assert.equal(extracted[0].id, "file-1");
    assert.equal(extracted[1].id, "file-2");

    const wrapped = JSON.stringify({
      body: 'Adjunto [FILE_ATTACHMENT]:{"id":"file-3","nested":{"ok":true}}',
    });
    const extractedWrapped = extractFileAttachmentsFromText(wrapped);
    assert.equal(extractedWrapped.length, 1);
    assert.equal(extractedWrapped[0].id, "file-3");
    assert.deepEqual(extractedWrapped[0].nested, { ok: true });
  });
});

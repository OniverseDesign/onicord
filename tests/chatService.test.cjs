const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { ChatService } = require("../electron/network/chatService.cjs");
const cryptoService = require("../electron/services/cryptoService.cjs");

function createMockP2P() {
  const sent = [];
  const broadcasts = [];
  return {
    sent,
    broadcasts,
    profile: { id: "user-self", nickname: "Self" },
    peers: new Map(),
    peerRooms: new Map(),
    _resolveLocalPeerId() {
      return "peer-self";
    },
    _sendToPeer(peerId, type, payload) {
      sent.push({ peerId, type, payload });
    },
    _broadcast(type, payload, roomCode) {
      broadcasts.push({ type, payload, roomCode });
    },
  };
}

describe("ChatService Fase 2 isolation, sync, dedup & E2EE2", () => {
  it("blocks unauthorized peers from handleIncomingChat, handleSyncRequest, handleSyncResponse, applyRemoteMeta, and handleIncomingChatDelete", async () => {
    const p2p = createMockP2P();
    p2p.peers.set("peer-a", { id: "peer-a", userId: "user-a", nickname: "PeerA", socket: { destroyed: false } });
    p2p.peerRooms.set("peer-a", new Set(["ROOMAAAA"]));

    let chatEmitted = 0;
    let metaApplied = 0;
    const cs = new ChatService(
      p2p,
      {
        append: async () => true,
        delete: async () => ({ ok: true }),
        getMessagesSince: async () => [],
        getWatermarks: async () => ({}),
      },
      { load: async () => [], getWatermark: () => 0, merge: async () => ({ added: 0 }) },
      {
        load: async () => ({ version: 1, updatedAt: 1 }),
        merge: async () => {
          metaApplied++;
          return { applied: true, meta: { version: 2 } };
        },
      },
      {
        onChatMessage: () => {
          chatEmitted++;
        },
        onServerMetaUpdated: () => {},
      }
    );
    cs.addRoomCode("ROOMAAAA");
    cs.addRoomCode("ROOMBBBB");

    // Attempt cross-room injection into ROOMBBBB from peer-a (only in ROOMAAAA)
    await cs.handleIncomingChat({ id: "m1", roomCode: "ROOMBBBB", channelId: "general", text: "hack" }, "peer-a");
    assert.equal(chatEmitted, 0);

    await cs.handleSyncRequest("peer-a", { watermarks: {} }, "ROOMBBBB");
    assert.equal(p2p.sent.length, 0);

    await cs.handleSyncResponse("peer-a", { roomCode: "ROOMBBBB", messages: [{ id: "m2", text: "x" }] }, "ROOMBBBB");
    assert.equal(chatEmitted, 0);

    const applied = await cs.applyRemoteMeta({ version: 5 }, "peer-a", "ROOMBBBB");
    assert.equal(applied, false);
    assert.equal(metaApplied, 0);

    let deletedEmitted = 0;
    cs.callbacks.onChatMessageDeleted = () => {
      deletedEmitted++;
    };
    await cs.handleIncomingChatDelete({ id: "m1", channelId: "general", roomCode: "ROOMBBBB" }, "peer-a");
    assert.equal(deletedEmitted, 0);
  });

  it("deduplicates live chat using room:channel:id key so same message ID in two rooms is not dropped", async () => {
    const p2p = createMockP2P();
    p2p.peers.set("peer-a", { id: "peer-a", userId: "user-a", nickname: "PeerA", socket: { destroyed: false } });
    p2p.peerRooms.set("peer-a", new Set(["AAAA1111", "BBBB2222"]));

    const recentIds = new Set();
    const emitted = [];
    const cs = new ChatService(
      p2p,
      {
        _recentMessageIds: recentIds,
        append: async (code, ch, msg) => {
          const k = `${code}:${ch}:${msg.id}`;
          if (recentIds.has(k)) return true;
          recentIds.add(k);
          return true;
        },
      },
      null,
      null,
      { onChatMessage: (m) => emitted.push(m) }
    );
    cs.addRoomCode("AAAA1111");
    cs.addRoomCode("BBBB2222");

    await cs.handleIncomingChat({ id: "dup-1", roomCode: "AAAA1111", channelId: "general", text: "hi" }, "peer-a");
    assert.equal(emitted.length, 1);

    // Same room + channel + id -> deduplicated
    await cs.handleIncomingChat({ id: "dup-1", roomCode: "AAAA1111", channelId: "general", text: "hi" }, "peer-a");
    assert.equal(emitted.length, 1);

    // Different room -> allowed
    await cs.handleIncomingChat({ id: "dup-1", roomCode: "BBBB2222", channelId: "general", text: "hi" }, "peer-a");
    assert.equal(emitted.length, 2);
  });

  it("decrypts rotated [E2EE2:e2]: prefixes in ephemeral, custom emoji, and sticker extractors", () => {
    const p2p = createMockP2P();
    const cs = new ChatService(p2p, null, null, null, {});
    const secret2 = crypto.randomBytes(32).toString("base64url");
    const roomCode = "41B5642C";

    const origRm = global.roomManager;
    global.roomManager = {
      decryptChannelText: (_code, _ch, txt) =>
        cryptoService.decrypt(roomCode, txt, { roomSecret: secret2, keyEpoch: 2, keyRing: { "2": secret2 } }),
    };
    try {
      const ephEnc = cryptoService.encrypt(
        roomCode,
        JSON.stringify({ isEphemeral: true, expiresAt: 123456789, body: "secret" }),
        { roomSecret: secret2, keyEpoch: 2 }
      );
      assert.equal(ephEnc.startsWith("[E2EE2:e2]:"), true);
      assert.deepEqual(cs._extractEphemeralMeta(ephEnc, roomCode, 1000, "general"), {
        isEphemeral: true,
        expiresAt: 123456789,
      });

      const emojiEnc = cryptoService.encrypt(roomCode, "hola <:pepe:emo123:webp>", {
        roomSecret: secret2,
        keyEpoch: 2,
      });
      assert.deepEqual(cs._extractCustomEmojis(emojiEnc, roomCode, "general"), [
        { animated: false, shortcode: "pepe", emojiId: "emo123", ext: "webp" },
      ]);

      const stickerEnc = cryptoService.encrypt(
        roomCode,
        JSON.stringify({ type: "sticker", stickerId: "stk-abc", ext: "png" }),
        { roomSecret: secret2, keyEpoch: 2 }
      );
      assert.deepEqual(cs._extractStickerInfo(stickerEnc, roomCode, "general"), {
        stickerId: "stk-abc",
        ext: "png",
      });
    } finally {
      global.roomManager = origRm;
    }
  });

  it("forwards prunedFileIds, accumulates multi-batch totals, and emits onSyncComplete per room", async () => {
    const p2p = createMockP2P();
    p2p.peers.set("peer-a", { id: "peer-a", userId: "user-a", nickname: "PeerA", socket: { destroyed: false } });
    p2p.peerRooms.set("peer-a", new Set(["ROOMAAAA", "ROOMBBBB"]));

    const prunedCalls = [];
    const syncCompletes = [];
    const cs = new ChatService(
      p2p,
      { mergeBatch: async (_c, msgs) => ({ added: msgs.length }) },
      {
        merge: async (_c, files) => ({ added: files.length }),
        pruneUnauthorizedFiles: async (code, ids) => {
          prunedCalls.push({ code, ids });
          return ids.length;
        },
      },
      null,
      {
        onChatMessage: () => {},
        onSyncComplete: (ev) => syncCompletes.push(ev),
      }
    );
    cs.addRoomCode("ROOMAAAA");
    cs.addRoomCode("ROOMBBBB");

    // Batch 1 (hasMore: true) with files + prunedFileIds
    await cs.handleSyncResponse(
      "peer-a",
      { roomCode: "ROOMAAAA", files: [{ id: "f1", isPrivate: false }], prunedFileIds: ["secret-dm-file"], hasMore: true },
      "ROOMAAAA"
    );
    assert.deepEqual(prunedCalls, [{ code: "ROOMAAAA", ids: ["secret-dm-file"] }]);
    assert.equal(syncCompletes.length, 0);

    // Batch 2 (hasMore: false) with 2 messages
    await cs.handleSyncResponse(
      "peer-a",
      { roomCode: "ROOMAAAA", messages: [{ id: "m1", text: "a" }, { id: "m2", text: "b" }], hasMore: false },
      "ROOMAAAA"
    );
    assert.equal(syncCompletes.length, 1);
    assert.deepEqual(syncCompletes[0], {
      peerId: "peer-a",
      nickname: "PeerA",
      roomCode: "ROOMAAAA",
      messagesAdded: 2,
      filesAdded: 1,
    });

    // Different room ROOMBBBB still fires initial sync even with 0 new messages
    await cs.handleSyncResponse("peer-a", { roomCode: "ROOMBBBB", hasMore: false }, "ROOMBBBB");
    assert.equal(syncCompletes.length, 2);
    assert.equal(syncCompletes[1].roomCode, "ROOMBBBB");
  });
});

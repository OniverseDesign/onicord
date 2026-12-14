const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { handleMetaPacket } = require("../electron/p2p/handlers/metaPacketHandlers.cjs");
const { handleChatPacket } = require("../electron/p2p/handlers/chatPacketHandlers.cjs");

describe("Fase 2 packet handlers (meta & chat)", () => {
  it("rejects member-leave when peer.userId is null (pre-auth bypass guard)", async () => {
    let removeCalled = false;
    const roomManager = {
      roomCode: "ROOMAAAA",
      rooms: new Map([["ROOMAAAA", {}]]),
      p2pService: {
        peers: new Map([["peer-unauth", { id: "peer-unauth", userId: null }]]),
        peerRooms: new Map(),
      },
      roomMetaStore: {
        load: async () => ({ ownerId: "owner-1", savedMembers: { "owner-1": { id: "owner-1" } } }),
        removeSavedMember: async () => {
          removeCalled = true;
          return null;
        },
      },
      _callbacks: {},
      voiceService: { handlePeerLeft: () => {} },
    };

    await handleMetaPacket(roomManager, "peer-unauth", "member-leave", {
      roomCode: "ROOMAAAA",
      userId: "owner-1",
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(removeCalled, false);
  });

  it("preserves invite-redeem-res waiter on INVALID so subsequent valid responses still resolve", async () => {
    const results = [];
    const reqId = "req-123";
    const roomManager = {
      p2pService: { peers: new Map([["peer-1", {}]]) },
      _pendingInviteRedeems: new Map([[reqId, (res) => results.push(res)]]),
    };

    await handleMetaPacket(roomManager, "peer-1", "invite-redeem-res", {
      requestId: reqId,
      ok: false,
      reason: "INVALID",
    });
    assert.equal(roomManager._pendingInviteRedeems.has(reqId), true);

    await handleMetaPacket(roomManager, "peer-1", "invite-redeem-res", {
      requestId: reqId,
      ok: true,
      roomRoutingSecret: "sec",
    });
    assert.equal(roomManager._pendingInviteRedeems.has(reqId), false);
    assert.equal(results.length, 2);
    assert.equal(results[1].ok, true);
  });

  it("ignores background-room typing-state and unicasts whiteboard sync:request replies", async () => {
    const typingEvents = [];
    const sentToPeer = [];
    const broadcasts = [];

    const roomManager = {
      roomCode: "ROOMAAAA",
      isPeerInRoom: (peerId, code) => peerId === "peer-1" && (code === "ROOMAAAA" || code === "ROOMBBBB"),
      p2pService: {
        _resolveLocalPeerId: () => "peer-local",
        _sendToPeer: (peerId, type, payload) => sentToPeer.push({ peerId, type, payload }),
      },
      _getWhiteboardStore: () => ({
        loadChannel: () => ({ elements: [{ id: "el1" }], clearedAt: 0 }),
      }),
      sendWhiteboardEvent: (payload, roomCode) => broadcasts.push({ payload, roomCode }),
      _callbacks: {
        onUserTyping: (ev) => typingEvents.push(ev),
      },
    };

    // Typing from background room ROOMBBBB while viewing ROOMAAAA -> ignored
    await handleChatPacket(roomManager, "peer-1", "typing-state", {
      roomCode: "ROOMBBBB",
      channelId: "general",
      userId: "u1",
      nickname: "Juan",
    });
    assert.equal(typingEvents.length, 0);

    // Typing from active room ROOMAAAA -> emitted
    await handleChatPacket(roomManager, "peer-1", "typing-state", {
      roomCode: "ROOMAAAA",
      channelId: "general",
      userId: "u1",
      nickname: "Juan",
    });
    assert.equal(typingEvents.length, 1);

    // Whiteboard sync:request -> unicast to requester, NOT broadcast
    await handleChatPacket(roomManager, "peer-1", "whiteboard-event", {
      type: "sync:request",
      roomCode: "ROOMAAAA",
      channelId: "wb-1",
      userId: "u1",
    });
    assert.equal(broadcasts.length, 0);
    assert.equal(sentToPeer.length, 1);
    assert.equal(sentToPeer[0].peerId, "peer-1");
    assert.equal(sentToPeer[0].type, "whiteboard-event");
    assert.equal(sentToPeer[0].payload.type, "sync:state");
  });
});

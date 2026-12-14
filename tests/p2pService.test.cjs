const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { P2PService, topicFromRoomCode } = require("../electron/network/p2pService.cjs");

function createMockSwarm() {
  const joinCalls = [];
  const leaveCalls = [];
  return {
    joinCalls,
    leaveCalls,
    swarm: {
      join(topic, opts) {
        joinCalls.push({ topic, opts });
        return { flushed: () => Promise.resolve() };
      },
      async leave(topic) {
        leaveCalls.push(topic);
      },
    },
  };
}

describe("P2PService preview isolation & multi-room lifecycle", () => {
  it("skips persisted p2p_node_seed and DbManager when ephemeral is true", () => {
    const p2p = new P2PService({
      userDataPath: "C:\\nonexistent",
      ephemeral: true,
    });

    assert.equal(p2p.ephemeral, true);
    assert.equal(p2p._getOrCreateNodeSeed(), null);
    assert.equal(p2p.getKeyPair(), null);
  });

  it("joins DHT topics as client-only when ephemeral is true, and defaults to server:true otherwise", async () => {
    const ephemeralP2p = new P2PService({
      userDataPath: "C:\\nonexistent",
      ephemeral: true,
    });
    const ephemMock = createMockSwarm();
    ephemeralP2p.swarm = ephemMock.swarm;

    await ephemeralP2p.joinRoom("41B5642C", { waitFlush: true });
    assert.equal(ephemMock.joinCalls.length, 1);
    assert.deepEqual(ephemMock.joinCalls[0].opts, { server: false, client: true });

    const normalP2p = new P2PService({
      userDataPath: "C:\\nonexistent",
      ephemeral: false,
    });
    const normalMock = createMockSwarm();
    normalP2p.swarm = normalMock.swarm;

    await normalP2p.joinRoom("41B5642C", { waitFlush: true });
    assert.equal(normalMock.joinCalls.length, 1);
    assert.deepEqual(normalMock.joinCalls[0].opts, { server: true, client: true });

    await normalP2p.joinRoom("52D7E401", { waitFlush: true, server: false });
    assert.equal(normalMock.joinCalls.length, 2);
    assert.deepEqual(normalMock.joinCalls[1].opts, { server: false, client: true });
  });

  it("respects setActive: false in joinRoom so background rooms do not overwrite this.roomCode", async () => {
    const p2p = new P2PService({ userDataPath: "C:\\nonexistent" });
    const mock = createMockSwarm();
    p2p.swarm = mock.swarm;

    await p2p.joinRoom("AAAA1111", { waitFlush: true });
    assert.equal(p2p.roomCode, "AAAA1111");

    await p2p.joinRoom("BBBB2222", { waitFlush: true, setActive: false });
    assert.equal(p2p.roomCode, "AAAA1111");
    assert.equal(p2p.joinedRooms.has("BBBB2222"), true);
  });

  it("leaves old v2Topic and joins new v2Topic when roomSecret changes", async () => {
    const p2p = new P2PService({ userDataPath: "C:\\nonexistent" });
    const mock = createMockSwarm();
    p2p.swarm = mock.swarm;

    const secretA = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const secretB = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

    await p2p.joinRoom("41B5642C", { roomSecret: secretA, keepLegacyTopic: false, waitFlush: true });
    assert.equal(mock.joinCalls.length, 1);
    const oldTopic = mock.joinCalls[0].topic;

    // Rejoining with same secret is a no-op
    await p2p.joinRoom("41B5642C", { roomSecret: secretA, keepLegacyTopic: false, waitFlush: true });
    assert.equal(mock.joinCalls.length, 1);
    assert.equal(mock.leaveCalls.length, 0);

    // Rejoining with new secret leaves old topic and joins new one
    await p2p.joinRoom("41B5642C", { roomSecret: secretB, keepLegacyTopic: false, waitFlush: true });
    assert.equal(mock.leaveCalls.length, 1);
    assert.deepEqual(mock.leaveCalls[0], oldTopic);
    assert.equal(mock.joinCalls.length, 2);
  });

  it("cleans peerRooms on leaveRoom and removes orphaned peers while keeping shared peers", async () => {
    const p2p = new P2PService({ userDataPath: "C:\\nonexistent" });
    const mock = createMockSwarm();
    p2p.swarm = mock.swarm;

    await p2p.joinRoom("ROOMAAAA", { keepLegacyTopic: true, waitFlush: true });
    await p2p.joinRoom("ROOMBBBB", { keepLegacyTopic: true, setActive: false, waitFlush: true });

    const destroyed = [];
    p2p.peers.set("peer-only-a", { id: "peer-only-a", socket: { destroyed: false, destroy: () => destroyed.push("peer-only-a") } });
    p2p.peerRooms.set("peer-only-a", new Set(["ROOMAAAA"]));

    p2p.peers.set("peer-shared", { id: "peer-shared", socket: { destroyed: false, destroy: () => destroyed.push("peer-shared") } });
    p2p.peerRooms.set("peer-shared", new Set(["ROOMAAAA", "ROOMBBBB"]));

    p2p.peers.set("peer-handshake", { id: "peer-handshake", socket: { destroyed: false, destroy: () => destroyed.push("peer-handshake") } });
    p2p.peerRooms.set("peer-handshake", new Set());

    await p2p.leaveRoom("ROOMAAAA");

    assert.equal(p2p.peers.has("peer-only-a"), false);
    assert.deepEqual(destroyed, ["peer-only-a"]);
    assert.equal(p2p.peers.has("peer-shared"), true);
    assert.deepEqual([...p2p.peerRooms.get("peer-shared")], ["ROOMBBBB"]);
    assert.equal(p2p.peers.has("peer-handshake"), true);
  });

  it("treats unchanged setDirectConfig as no-op and cancels pending _directRetryTimer when changed", () => {
    const p2p = new P2PService({ userDataPath: "C:\\nonexistent" });
    let updateCount = 0;
    let tryCount = 0;
    p2p._updateDirectServer = () => { updateCount++; };
    p2p._tryDirectClientConnection = () => { tryCount++; };

    p2p.setDirectConfig({ enabled: true, ip: "192.168.1.50", port: 7777, isHost: false });
    assert.equal(updateCount, 1);
    assert.equal(tryCount, 1);

    // Same config again -> no-op
    p2p.setDirectConfig({ enabled: true, ip: "192.168.1.50", port: "7777", isHost: false });
    assert.equal(updateCount, 1);
    assert.equal(tryCount, 1);

    // Simulate pending retry timer, then change config -> timer cancelled
    let fired = false;
    p2p._directRetryTimer = setTimeout(() => { fired = true; }, 50);
    p2p.setDirectConfig({ enabled: false, ip: "", port: 7777, isHost: false });
    assert.equal(p2p._directRetryTimer, null);
    assert.equal(updateCount, 2);
    assert.equal(tryCount, 2);
    assert.equal(fired, false);
  });

  it("exports topicFromRoomCode, normalizes whitespace and casing, and returns a 32-byte Buffer", () => {
    const t1 = topicFromRoomCode("  41b5642c ");
    const t2 = topicFromRoomCode("41B5642C");

    assert.equal(Buffer.isBuffer(t1), true);
    assert.equal(t1.length, 32);
    assert.deepEqual(t1, t2);
  });
});

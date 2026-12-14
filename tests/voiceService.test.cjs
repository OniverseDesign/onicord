const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { VoiceService } = require("../electron/network/voiceService.cjs");

function createMockP2P() {
  const sent = [];
  const broadcasts = [];
  return {
    sent,
    broadcasts,
    roomCode: "AAAA1111",
    profile: { id: "user-self", nickname: "Self" },
    peers: new Map(),
    peerRooms: new Map(),
    getConnectionType: () => "P2P",
    isVerifiedLan: () => false,
    isSameHostPeer: () => false,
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

describe("VoiceService Fase 3 fixes", () => {
  it("stores roomCode in handleVoiceState, rejects unauthorized room, and includes roomCode in getVoiceSnapshot", () => {
    const p2p = createMockP2P();
    p2p.peers.set("peer-a", { id: "peer-a", userId: "user-a", nickname: "PeerA", socket: { destroyed: false } });
    p2p.peerRooms.set("peer-a", new Set(["AAAA1111"]));

    const vs = new VoiceService(p2p);
    vs.joinVoice("voice-1", p2p.profile, null, { roomCode: "AAAA1111" });

    // Unauthorized roomCode should be ignored
    vs.handleVoiceState("peer-a", { channelId: "voice-1", roomCode: "BBBB2222" });
    assert.equal(p2p.peers.get("peer-a").voiceState, undefined);

    // Authorized roomCode should be stored and exposed in snapshot
    vs.handleVoiceState("peer-a", { channelId: "voice-1", roomCode: "aaaa1111" });
    assert.equal(p2p.peers.get("peer-a").voiceState.roomCode, "AAAA1111");

    const snap = vs.getVoiceSnapshot(p2p.profile);
    const self = snap.members.find((m) => m.isSelf);
    const remote = snap.members.find((m) => m.peerId === "peer-a");
    assert.equal(self.roomCode, "AAAA1111");
    assert.equal(remote.roomCode, "AAAA1111");
  });

  it("deletes peer.voiceState and resets SFU on handlePeerLeft", () => {
    const p2p = createMockP2P();
    p2p.peers.set("peer-a", { id: "peer-a", userId: "user-a", nickname: "PeerA", socket: { destroyed: false } });
    p2p.peerRooms.set("peer-a", new Set(["AAAA1111"]));

    const vs = new VoiceService(p2p);
    vs.joinVoice("voice-1", p2p.profile, null, { roomCode: "AAAA1111" });
    vs.handleVoiceState("peer-a", { channelId: "voice-1", roomCode: "AAAA1111" });
    assert.equal(vs.handleSfuHostClaim("peer-a", { peerId: "peer-a" }), true);
    assert.equal(vs.networkTopology, "sfu");
    assert.equal(vs.currentSfuHostId, "peer-a");

    vs.handlePeerLeft("peer-a");
    assert.equal(p2p.peers.get("peer-a").voiceState, undefined);
    assert.equal(vs.networkTopology, "mesh");
    assert.equal(vs.currentSfuHostId, null);
  });

  it("flushes queued signals before sending newly arrived signal (FIFO)", () => {
    const p2p = createMockP2P();
    const vs = new VoiceService(p2p);

    // Queue offer while socket is missing
    vs.relayVoiceSignal("peer-a", "voice-1", { type: "offer", sdp: "v=0..." });
    assert.equal(p2p.sent.length, 0);

    // Socket comes online, then ice-batch arrives
    p2p.peers.set("peer-a", { id: "peer-a", socket: { destroyed: false } });
    vs.relayVoiceSignal("peer-a", "voice-1", { type: "ice-batch", candidates: [{ candidate: "c1" }] });

    assert.equal(p2p.sent.length, 2);
    assert.equal(p2p.sent[0].payload.signal.type, "offer");
    assert.equal(p2p.sent[1].payload.signal.type, "ice-batch");
  });

  it("resets SFU topology and currentSfuHostId on leaveVoice and ignores updateVoiceStreamIds afterwards", () => {
    const p2p = createMockP2P();
    const vs = new VoiceService(p2p);
    vs.joinVoice("voice-1", p2p.profile, null, { roomCode: "AAAA1111" });
    vs.claimVoiceHost();
    assert.equal(vs.networkTopology, "sfu");
    assert.equal(vs.currentSfuHostId, "peer-self");

    vs.leaveVoice(p2p.profile);
    assert.equal(vs.localVoice, null);
    assert.equal(vs.networkTopology, "mesh");
    assert.equal(vs.currentSfuHostId, null);

    // Must not resurrect localVoice
    vs.updateVoiceStreamIds("audio-1", "video-1", 10, p2p.profile);
    assert.equal(vs.localVoice, null);
  });

  it("respects payload.peerId in handleSfuHostClaim and rejects unauthorized claims", () => {
    const p2p = createMockP2P();
    p2p.peers.set("peer-a", { id: "peer-a", socket: { destroyed: false } });
    p2p.peers.set("peer-b", { id: "peer-b", socket: { destroyed: false } });
    p2p.peerRooms.set("peer-a", new Set(["AAAA1111"]));
    p2p.peerRooms.set("peer-b", new Set(["BBBB2222"]));

    const vs = new VoiceService(p2p);
    vs.joinVoice("voice-1", p2p.profile, null, { roomCode: "AAAA1111" });
    vs.handleVoiceState("peer-a", { channelId: "voice-1", roomCode: "AAAA1111" });
    vs.handleVoiceState("peer-b", { channelId: "voice-1", roomCode: "BBBB2222" });

    // Peer in wrong room is rejected
    assert.equal(vs.handleSfuHostClaim("peer-b", { peerId: "peer-b" }), false);
    assert.equal(vs.handleSfuHostClaim("peer-a", { peerId: "peer-b" }), false);

    // Valid delegated claim for self or authorized peer works
    assert.equal(vs.handleSfuHostClaim("peer-a", { peerId: "peer-self" }), true);
    assert.equal(vs.currentSfuHostId, "peer-self");
    assert.equal(vs.handleSfuHostClaim("peer-a", { peerId: "peer-a" }), true);
    assert.equal(vs.currentSfuHostId, "peer-a");
  });

  it("does not broadcast voice-state from handlePong while in mesh topology", () => {
    const p2p = createMockP2P();
    p2p.peers.set("peer-a", { id: "peer-a", socket: { destroyed: false } });
    p2p.peerRooms.set("peer-a", new Set(["AAAA1111"]));

    const vs = new VoiceService(p2p);
    vs.joinVoice("voice-1", p2p.profile, null, { roomCode: "AAAA1111" });
    p2p.broadcasts.length = 0;

    vs.handlePong("peer-a", { timestamp: Date.now() - 25 }, p2p.profile);
    assert.equal(p2p.broadcasts.length, 0);
  });

  it("does not write unauthenticated voice-state or sfu-host-claim on raw handlePeerJoined", () => {
    const p2p = createMockP2P();
    const vs = new VoiceService(p2p);
    vs.joinVoice("voice-1", p2p.profile, null, { roomCode: "AAAA1111" });

    const written = [];
    const fakeSocket = { destroyed: false, write: (buf) => written.push(buf) };
    vs.handlePeerJoined("peer-unauth", fakeSocket);
    assert.equal(written.length, 0);
  });
});

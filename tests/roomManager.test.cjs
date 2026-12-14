const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { RoomManager } = require("../electron/p2p/roomManager.cjs");

describe("RoomManager Fase 1 lifecycle & multi-room fixes", () => {
  it("keeps startRoomPingInterval active when roomCode is null but background rooms exist", () => {
    const rm = new RoomManager({ userDataPath: null });
    rm.roomCode = null;
    rm.rooms.set("BG112233", { roomCode: "BG112233", isHost: false, localJoinTimestamp: Date.now() });

    const sentPings = [];
    rm.p2pService._sendToPeer = (peerId, type, payload) => {
      sentPings.push({ peerId, type, payload });
    };
    rm.p2pService.peers.set("peer-bg", {
      id: "peer-bg",
      lastPingAck: Date.now(),
      socket: { destroyed: false, destroy() {} },
    });

    const origSetInterval = global.setInterval;
    let capturedCb = null;
    global.setInterval = (cb) => {
      capturedCb = cb;
      return { unref() {} };
    };
    try {
      rm.startRoomPingInterval();
      assert.equal(typeof capturedCb, "function");
      capturedCb();
      assert.equal(sentPings.length, 1);
      assert.equal(sentPings[0].peerId, "peer-bg");
      assert.equal(sentPings[0].type, "ping");
    } finally {
      global.setInterval = origSetInterval;
      rm.stopRoomPingInterval();
    }
  });

  it("toggles setHeadlessMode(true/false) cleanly without throwing on missing _emitState", () => {
    const rm = new RoomManager({ userDataPath: null });
    rm.p2pService.profile = { id: "u1", nickname: "Test", status: "online", showRichPresence: true };
    rm.p2pService._broadcast = () => {};
    rm.p2pService._sendProfileToPeer = () => {};

    assert.doesNotThrow(() => rm.setHeadlessMode(true));
    assert.equal(rm.p2pService.profile.status, "invisible");
    assert.equal(rm.p2pService.profile.showRichPresence, false);

    assert.doesNotThrow(() => rm.setHeadlessMode(false));
    assert.equal(rm.p2pService.profile.status, "online");
    assert.equal(rm.p2pService.profile.showRichPresence, true);
  });

  it("disconnects voice in leaveSingleRoom when localVoice.roomCode matches even if viewing another room", async () => {
    const rm = new RoomManager({ userDataPath: null });
    rm.roomCode = "ROOMBBBB";
    rm.rooms.set("ROOMAAAA", { roomCode: "ROOMAAAA", isHost: false });
    rm.rooms.set("ROOMBBBB", { roomCode: "ROOMBBBB", isHost: false });
    rm.voiceService.localVoice = { channelId: "voice-1", roomCode: "ROOMAAAA", muted: false, deafened: false };

    let leftVoiceCalls = 0;
    rm.leaveVoice = () => {
      leftVoiceCalls++;
      rm.voiceService.localVoice = null;
    };
    rm.p2pService.leaveRoom = async () => {};

    await rm.leaveSingleRoom("ROOMAAAA");

    assert.equal(leftVoiceCalls, 1);
    assert.equal(rm.roomCode, "ROOMBBBB");
    assert.equal(rm.rooms.has("ROOMAAAA"), false);
  });
});

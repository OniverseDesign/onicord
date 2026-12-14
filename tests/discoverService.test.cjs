const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { StringDecoder } = require("string_decoder");
const discoverService = require("../electron/services/discoverService.cjs");
const serverService = require("../electron/services/serverService.cjs");
const profileService = require("../electron/services/profileService.cjs");
const { encodeMessage } = require("../electron/network/p2pService.cjs");

const origListServers = serverService.listServers;
const origGetServerStore = serverService.getServerStore;
const origJoinServer = serverService.joinServer;
const origUpdateServer = serverService.updateServer;
const origActiveProfile = profileService.activeProfile;
const origEnsureSwarm = discoverService.ensureDiscoverSwarm;
const origSaveDebounced = discoverService._saveCacheDebounced;
const origGlobalRoomManager = global.roomManager;

afterEach(() => {
  global.roomManager = origGlobalRoomManager;
  serverService.listServers = origListServers;
  serverService.getServerStore = origGetServerStore;
  serverService.joinServer = origJoinServer;
  serverService.updateServer = origUpdateServer;
  profileService.activeProfile = origActiveProfile;
  discoverService.ensureDiscoverSwarm = origEnsureSwarm;
  discoverService._saveCacheDebounced = origSaveDebounced;
  discoverService.discoveredServers.clear();
  discoverService.revokedServers.clear();
  discoverService.discoverPeers.clear();
  discoverService._discoverBuffers.clear();
  discoverService.pendingOutgoingKnocks.clear();
  discoverService.knockRateLimits.clear();
});

describe("DiscoverService Fase 4 fixes", () => {
  it("accepts JSON payloads > 1 MB (up to 16 MB) without disconnecting the peer", async () => {
    discoverService._saveCacheDebounced = () => {};
    serverService.getServerStore = () => ({ getServerByRoomCode: async () => null });

    let destroyed = false;
    const peerId = "peer-big-banner";
    discoverService.discoverPeers.set(peerId, {
      id: peerId,
      socket: { destroyed: false, destroy: () => { destroyed = true; } },
      decoder: new StringDecoder("utf8"),
      rateTokens: 40,
      rateLastRefill: Date.now(),
      rateDropCount: 0,
      rateWindowStart: Date.now(),
      lastActivity: Date.now(),
    });
    discoverService._discoverBuffers.set(peerId, "");

    const bigBanner = "data:image/png;base64," + "A".repeat(1.6 * 1024 * 1024);
    const frame = encodeMessage("onicord:discover-announce", {
      roomCode: "BIGB1234",
      name: "Big Banner Server",
      banner: bigBanner,
      announcedAt: Date.now(),
    });

    await discoverService._onDiscoverData(peerId, frame);
    assert.equal(destroyed, false);
    assert.equal(discoverService.discoverPeers.has(peerId), true);
    assert.equal(discoverService.discoveredServers.has("BIGB1234"), true);
  });

  it("syncAndAnnounceLocalServers sends revocations first and batches cached servers into onicord:discover-res (15 per batch)", async () => {
    discoverService.ensureDiscoverSwarm = async () => null;
    serverService.listServers = async () => [];

    const now = Date.now();
    discoverService.revokedServers.set("REV00001:abc", {
      roomCode: "REV00001",
      ownerPublicKey: "a".repeat(64),
      signature: "deadbeef",
      unannouncedAt: now,
    });

    for (let i = 0; i < 18; i++) {
      const code = `SRV${String(i).padStart(5, "0")}`;
      discoverService.discoveredServers.set(code, {
        roomCode: code,
        name: `Server ${i}`,
        announcedAt: now - 1000,
        lastSeen: now - 1000,
      });
    }

    const writtenPackets = [];
    const peerId = "peer-sync";
    discoverService.discoverPeers.set(peerId, {
      id: peerId,
      socket: {
        destroyed: false,
        write: (chunk) => writtenPackets.push(chunk.toString("utf8")),
      },
    });

    await discoverService.syncAndAnnounceLocalServers(peerId);

    const parsed = writtenPackets
      .join("")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));

    assert.equal(parsed[0].type, "onicord:discover-unannounce");
    assert.equal(parsed[0].payload.roomCode, "REV00001");
    assert.equal(parsed[1].type, "onicord:discover-res");
    assert.equal(parsed[1].payload.servers.length, 15);
    assert.equal(parsed[2].type, "onicord:discover-res");
    assert.equal(parsed[2].payload.servers.length, 3);
  });

  it("handleKnockApproved & handleKnockRejected fall back to profileService.activeProfile when roomManager is absent", async () => {
    profileService.activeProfile = { id: "user-home-1", nickname: "HomeUser" };
    let joinedArgs = null;
    serverService.joinServer = async (...args) => {
      joinedArgs = args;
    };

    discoverService.pendingOutgoingKnocks.set("ROOMA111", { requestedAt: Date.now() });
    discoverService.pendingOutgoingKnocks.set("ROOMB222", { requestedAt: Date.now() });

    const approved = await discoverService.handleKnockApproved(
      { roomCode: "ROOMA111", applicantId: "user-home-1", serverName: "Sala A", roomSecret: "sec123" },
      { profile: null, p2pService: { profile: null } }
    );
    const rejected = await discoverService.handleKnockRejected(
      { roomCode: "ROOMB222", applicantId: "user-home-1" },
      { profile: null, p2pService: { profile: null } }
    );

    assert.equal(approved, true);
    assert.equal(rejected, true);
    assert.equal(joinedArgs[0], "ROOMA111");
    assert.equal(joinedArgs[2].id, "user-home-1");
  });

  it("isolates knockRateLimits per server roomCode:applicantId", async () => {
    profileService.activeProfile = { id: "owner-1" };
    global.roomManager = {
      roomMetaStore: {
        load: async () => ({ ownerId: "owner-1" }),
      },
    };
    const storeServers = {
      AAAA1111: { id: "s1", roomCode: "AAAA1111", isOwner: true, ownerId: "owner-1", discoverConfig: { pendingRequests: [] } },
      BBBB2222: { id: "s2", roomCode: "BBBB2222", isOwner: true, ownerId: "owner-1", discoverConfig: { pendingRequests: [] } },
    };
    serverService.getServerStore = () => ({
      getServerByRoomCode: async (code) => storeServers[code] || null,
    });
    serverService.updateServer = async (id, patch) => ({ id, ...patch });

    const r1 = await discoverService.handleIncomingKnock({
      roomCode: "AAAA1111",
      applicant: { id: "applicant-x", nickname: "Alex" },
    });
    assert.equal(r1.success, true);

    // Same applicant knocking a DIFFERENT server must succeed
    const r2 = await discoverService.handleIncomingKnock({
      roomCode: "BBBB2222",
      applicant: { id: "applicant-x", nickname: "Alex" },
    });
    assert.equal(r2.success, true);

    // Same applicant knocking the SAME server within cooldown must be rate-limited
    const r3 = await discoverService.handleIncomingKnock({
      roomCode: "AAAA1111",
      applicant: { id: "applicant-x", nickname: "Alex" },
    });
    assert.equal(r3.success, false);
  });
});

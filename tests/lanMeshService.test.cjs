const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const lanMesh = require("../electron/services/lanMeshService.cjs");
const {
  LanMeshService,
  createSessionCredentials,
  allocateVirtualIp,
  buildEasytierArgs,
} = lanMesh._internals;

function createFakeProc() {
  return {
    killed: false,
    kill() {
      this.killed = true;
    },
  };
}

describe("lanMeshService", () => {
  it("generates unique 256-bit ephemeral credentials", () => {
    const a = createSessionCredentials();
    const b = createSessionCredentials();
    assert.match(a.networkName, /^onicord-lan-[a-f0-9]{16}$/);
    assert.match(a.networkSecret, /^[a-f0-9]{64}$/);
    assert.notEqual(a.networkName, b.networkName);
    assert.notEqual(a.networkSecret, b.networkSecret);
  });

  it("allocates collision-free virtual IPs in 10.144.0.0/16", () => {
    const ip1 = allocateVirtualIp("peer-alpha");
    const ip2 = allocateVirtualIp("peer-alpha", new Set([ip1]));
    assert.match(ip1, /^10\.144\.\d{1,3}\.\d{1,3}$/);
    assert.match(ip2, /^10\.144\.\d{1,3}\.\d{1,3}$/);
    assert.notEqual(ip1, ip2);
  });

  it("builds open TUN args and port-scoped --no-tun fallback args", () => {
    const tunArgs = buildEasytierArgs({
      networkName: "onicord-lan-abc",
      networkSecret: "secret",
      virtualIp: "10.144.1.2",
      mode: "tun",
      defaultPorts: [25565],
    });
    assert.equal(tunArgs.includes("--no-tun"), false);
    assert.equal(tunArgs.includes("--port-forward"), false);
    assert.equal(tunArgs.includes("--peers"), true);

    const noTunArgs = buildEasytierArgs({
      networkName: "onicord-lan-abc",
      networkSecret: "secret",
      virtualIp: "10.144.1.3",
      mode: "no-tun",
      defaultPorts: [25565, 25565, 7777],
      hostVirtualIp: "10.144.1.2",
    });
    assert.equal(noTunArgs.includes("--no-tun"), true);
    assert.equal(noTunArgs.includes("tcp://127.0.0.1:25565/10.144.1.2:25565"), true);
    assert.equal(noTunArgs.includes("udp://127.0.0.1:7777/10.144.1.2:7777"), true);
  });

  it("falls back automatically to --no-tun on permission error", async () => {
    const spawnCalls = [];
    const fakeProc = createFakeProc();
    const service = new LanMeshService({
      binManager: { ensureEasytier: async () => "/bin/easytier-core" },
      spawnFn: (_bin, args) => {
        spawnCalls.push(args);
        if (!args.includes("--no-tun")) {
          const err = new Error("EPERM: operation not permitted (wintun)");
          err.code = "EPERM";
          throw err;
        }
        return fakeProc;
      },
    });

    const status = await service.startHost({
      roomCode: "ROOM1",
      voiceChannelId: "vc-1",
      gameName: "Minecraft",
      defaultPorts: [25565],
      peerId: "host-1",
      nickname: "Host",
    });

    assert.equal(spawnCalls.length, 2);
    assert.equal(status.active, true);
    assert.equal(status.mode, "no-tun");
    assert.equal(status.fallbackReason, "permission_denied");

    service.shutdown();
    assert.equal(fakeProc.killed, true);
    assert.equal(service.getStatus().active, false);
  });

  it("hands over coordinator when creator leaves with >= 2 peers remaining, and closes when < 2 remain", async () => {
    const events = [];
    const fakeProc = createFakeProc();
    const service = new LanMeshService({
      binManager: { ensureEasytier: async () => "/bin/easytier-core" },
      spawnFn: () => fakeProc,
      onBroadcast: (type, payload, roomCode) => events.push({ type, payload, roomCode }),
    });

    await service.startHost({
      roomCode: "ROOM1",
      voiceChannelId: "vc-1",
      gameName: "Terraria",
      defaultPorts: [7777],
      peerId: "peer-1",
      nickname: "Host",
    });

    // Public room offer must not leak networkSecret (S3)
    const offerEvt = events.find((e) => e.type === "lan:session-offer");
    assert.ok(offerEvt);
    assert.equal("networkSecret" in offerEvt.payload, false);
    const creds = service.getJoinCredentials(offerEvt.payload.sessionId);
    assert.ok(creds?.networkSecret);

    // Requirements checklist returns 1 EasyTier item (UX1)
    assert.equal(service.getRequirements().totalCount, 1);

    service.handleParticipantJoined({ peerId: "peer-2", nickname: "Bob", joinedAt: 2000 });
    service.handleParticipantJoined({ peerId: "peer-3", nickname: "Charlie", joinedAt: 3000 });
    assert.equal(service.getStatus().playerCount, 3);

    const afterHostLeft = service.handleParticipantLeft("peer-1");
    assert.equal(afterHostLeft.active, true);
    assert.equal(afterHostLeft.playerCount, 2);
    assert.equal(afterHostLeft.coordinatorPeerId, "peer-2");
    assert.equal(events.some((e) => e.type === "lan:coordinator-handover"), true);

    const afterSecondLeft = service.handleParticipantLeft("peer-2");
    assert.equal(afterSecondLeft.active, false);
    assert.equal(fakeProc.killed, true);
    assert.equal(
      events.some((e) => e.type === "lan:session-close" && e.roomCode === "ROOM1"),
      true
    );
  });

  it("spawns directly with --no-tun when preferNoTun is true (zero-UAC Remote Play tunnel)", async () => {
    const spawnCalls = [];
    const fakeProc = createFakeProc();
    const service = new LanMeshService({
      binManager: { ensureEasytier: async () => "/bin/easytier-core" },
      spawnFn: (_bin, args) => {
        spawnCalls.push(args);
        return fakeProc;
      },
    });

    const status = await service.startHost({
      roomCode: "ROOM-RP",
      voiceChannelId: "vc-rp",
      gameName: "Remote Play",
      defaultPorts: [47989, 48002],
      peerId: "host-rp",
      nickname: "Host",
      preferNoTun: true,
    });

    assert.equal(spawnCalls.length, 1);
    assert.equal(spawnCalls[0].includes("--no-tun"), true);
    assert.equal(status.mode, "no-tun");
    assert.equal(status.fallbackReason, "preferred");

    service.shutdown();
  });

  it("keeps internal Remote Play tunnels silent (no LAN UI active state or broadcasts)", async () => {
    const broadcasts = [];
    const statusChanges = [];
    const fakeProc = createFakeProc();
    const service = new LanMeshService({
      binManager: { ensureEasytier: async () => "/bin/easytier-core" },
      spawnFn: () => fakeProc,
      onBroadcast: (type, payload) => broadcasts.push({ type, payload }),
      onStatusChange: (st) => statusChanges.push(st),
    });

    const st = await service.startHost({
      roomCode: "ROOM-INT",
      voiceChannelId: "vc-int",
      gameName: "Remote Play",
      defaultPorts: [47989],
      peerId: "host-int",
      preferNoTun: true,
      internal: true,
    });

    assert.equal(st.active, false);
    assert.equal(st.tunnelActive, true);
    assert.ok(st.virtualIp);
    assert.equal(broadcasts.length, 0);
    assert.equal(statusChanges.length, 0);

    service.shutdown();
    assert.equal(fakeProc.killed, true);
    assert.equal(broadcasts.length, 0);
  });
});

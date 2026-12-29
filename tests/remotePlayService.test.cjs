const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const remotePlay = require("../electron/services/remotePlayService.cjs");
const { RemotePlayService, getDriverStatus, buildSunshineConfig, isForegroundMatchingGame } = remotePlay._internals;

describe("remotePlayService", () => {
  it("reports platform driver status accurately for win32, linux, and darwin", () => {
    const winMissing = getDriverStatus("win32", { fsExistsSync: () => false });
    assert.equal(winMissing.driverName, "ViGEmBus");
    assert.equal(winMissing.ready, false);
    assert.equal(winMissing.requiresInstall, true);

    const winReady = getDriverStatus("win32", { fsExistsSync: () => true });
    assert.equal(winReady.ready, true);
    assert.equal(winReady.requiresInstall, false);

    const linuxReady = getDriverStatus("linux", { fsExistsSync: () => true });
    assert.equal(linuxReady.driverName, "uinput");
    assert.equal(linuxReady.ready, true);

    const mac = getDriverStatus("darwin");
    assert.equal(mac.supportedAsHostGamepad, false);
    assert.equal(mac.supportedAsGuestGamepad, true);
  });

  it("adds guests in view-only mode, assigns virtual slots, supports panic revoke, and ends when host leaves", async () => {
    const broadcasts = [];
    const service = new RemotePlayService({
      getLanVirtualIp: () => "10.144.10.20",
      onBroadcast: (type, payload) => broadcasts.push({ type, payload }),
    });

    const hostStatus = await service.startHost({
      roomCode: "ROOM1",
      voiceChannelId: "vc-1",
      gameName: "Dolphin",
      peerId: "host-1",
      maxLocalPlayers: 2,
    });
    assert.equal(hostStatus.active, true);
    assert.equal(hostStatus.hostIp, "10.144.10.20");
    assert.equal(hostStatus.playerCount, 1);

    // Public offer must not include unused pairingPin (O3)
    const offerEvt = broadcasts.find((b) => b.type === "remote-play:session-offer");
    assert.ok(offerEvt);
    assert.equal("pairingPin" in offerEvt.payload, false);

    // Requirements include all 5 tools including EasyTier (UX1)
    assert.equal(service.getRequirements("host").totalCount, 5);
    assert.equal(
      service.getRequirements("host").items.some((i) => i.id === "easytier"),
      true
    );

    service.addGuest({ peerId: "guest-1", nickname: "Ana" });
    service.addGuest({ peerId: "guest-2", nickname: "Leo" });
    service.addGuest({ peerId: "guest-3", nickname: "Max" });

    // Strictly view-only by default
    let status = service.getStatus();
    assert.equal(status.playerCount, 4);
    assert.equal(
      status.guests.every(
        (g) => g.view && !g.gamepad && !g.mouse && !g.keyboard && g.slot === null
      ),
      true
    );

    // Global permissions apply to all existing and newly joined guests
    status = service.setGlobalPermissions({ gamepad: true, mouse: true, keyboard: false });
    assert.equal(status.globalPermissions.gamepad, true);
    assert.equal(status.globalPermissions.mouse, true);
    assert.equal(status.globalPermissions.keyboard, false);
    assert.equal(status.guests.filter((g) => g.gamepad).length, 2); // capped at maxLocalPlayers = 2
    assert.equal(status.guests.every((g) => g.mouse && !g.keyboard), true);

    service.addGuest({ peerId: "guest-4", nickname: "Sofi" });
    status = service.getStatus();
    const g4 = status.guests.find((g) => g.peerId === "guest-4");
    assert.equal(g4.mouse, true);
    assert.equal(g4.keyboard, false);
    assert.equal(g4.gamepad, false); // slots full

    // Panic revoke clears all input and resets globalPermissions immediately
    status = service.revokeAllInput();
    assert.equal(status.globalPermissions.gamepad, false);
    assert.equal(status.globalPermissions.mouse, false);
    assert.equal(status.globalPermissions.keyboard, false);
    assert.equal(
      status.guests.every(
        (g) => !g.gamepad && !g.mouse && !g.keyboard && g.slot === null
      ),
      true
    );
    assert.equal(broadcasts.some((b) => b.type === "remote-play:permissions-update" && b.payload.revokeAll), true);

    // Host leaving terminates session immediately for everyone
    status = service.handleParticipantLeft("host-1");
    assert.equal(status.active, false);
    assert.equal(broadcasts.some((b) => b.type === "remote-play:session-close" && b.payload.reason === "host_left"), true);
  });

  it("builds valid Sunshine headless config and exposes bridgeUrl when moonlight-web spawns", async () => {
    const conf = buildSunshineConfig({ port: 47990 });
    assert.match(conf, /port = 47990/);
    assert.match(conf, /upnp = disabled/);

    const stdinChunks = [];
    const fakeProc = {
      killed: false,
      stdin: { writable: true, write: (chunk) => stdinChunks.push(chunk) },
      kill() { this.killed = true; },
    };
    const tempBinDir = fs.mkdtempSync(path.join(os.tmpdir(), "onicord-rp-test-"));
    const spawnCalls = [];
    const broadcasts = [];
    const service = new RemotePlayService({
      binManager: {
        ensureRemotePlayBins: async () => ({
          sunshine: path.join(tempBinDir, "sunshine"),
          moonlightWeb: path.join(tempBinDir, "moonlight-web", "web-server.exe"),
        }),
      },
      spawnFn: (bin, args, opts) => {
        spawnCalls.push({ bin, args, opts });
        return fakeProc;
      },
      onBroadcast: (type, payload) => broadcasts.push({ type, payload }),
    });

    try {
      const hostSt = await service.startHost({
        roomCode: "ROOM1",
        voiceChannelId: "vc-1",
        gameName: "PCSX2",
        peerId: "host-1",
      });
      assert.equal(hostSt.streamReady, true);
      const sunshineCall = spawnCalls.find((c) => c.bin.includes("sunshine"));
      assert.ok(sunshineCall);
      assert.equal(sunshineCall.args.includes("-0"), true);

      const pairRes = await service.handlePairPin("3273");
      assert.equal(pairRes.ok, true);
      assert.equal(pairRes.method, "stdin");
      assert.equal(stdinChunks.includes("3273\n"), true);

      const guestSt = await service.joinSession({
        offer: {
          sessionId: "rp-1",
          roomCode: "ROOM1",
          voiceChannelId: "vc-1",
          gameName: "PCSX2",
          hostPeerId: "host-1",
          hostIp: "10.144.1.2",
        },
        peerId: "guest-1",
        nickname: "Bob",
      });
      assert.equal(guestSt.bridgeUrl, "http://127.0.0.1:48080");
      assert.equal(guestSt.streamReady, true);
      assert.equal(broadcasts.some((b) => b.type === "remote-play:guest-joined" && b.payload.peerId === "guest-1"), true);
      const bridgeCall = spawnCalls.find((c) => c.bin.includes("web-server.exe"));
      assert.ok(bridgeCall);
      assert.equal(bridgeCall.args.includes("--bind-address"), true);
      assert.equal(bridgeCall.args.includes("127.0.0.1:48080"), true);

      service.shutdown();
      assert.equal(fakeProc.killed, true);
    } finally {
      fs.rmSync(tempBinDir, { recursive: true, force: true });
    }
  });

  it("tracks host window focus and broadcasts session-close with roomCode", async () => {
    assert.equal(
      isForegroundMatchingGame({
        procName: "VampireSurvivors",
        winTitle: "Vampire Survivors",
        gameExe: "VampireSurvivors.exe",
        gameName: "Vampire Survivors",
      }),
      true
    );
    assert.equal(
      isForegroundMatchingGame({
        procName: "chrome",
        winTitle: "New Tab - Google Chrome",
        gameExe: "VampireSurvivors.exe",
        gameName: "Vampire Survivors",
      }),
      false
    );
    assert.equal(
      isForegroundMatchingGame({
        procName: "explorer",
        winTitle: "File Explorer",
        gameExe: "VampireSurvivors.exe",
        gameName: "Vampire Survivors",
      }),
      false
    );

    const broadcasts = [];
    const service = new RemotePlayService({
      onBroadcast: (type, payload, roomCode) => broadcasts.push({ type, payload, roomCode }),
    });

    await service.startHost({
      roomCode: "ROOM-XYZ",
      voiceChannelId: "vc-9",
      gameName: "Vampire Survivors",
      gameExe: "VampireSurvivors.exe",
      peerId: "host-1",
    });

    const unfocused = service.setHostGameFocused(false, { broadcast: true });
    assert.equal(unfocused.hostGameFocused, false);
    assert.equal(
      broadcasts.some(
        (b) =>
          b.type === "remote-play:focus-state" &&
          b.roomCode === "ROOM-XYZ" &&
          b.payload.hostGameFocused === false
      ),
      true
    );

    service.stopSession("game_closed");
    assert.equal(
      broadcasts.some(
        (b) =>
          b.type === "remote-play:session-close" &&
          b.roomCode === "ROOM-XYZ" &&
          b.payload.reason === "game_closed"
      ),
      true
    );
  });
});

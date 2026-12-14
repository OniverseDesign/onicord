const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { FileService } = require("../electron/network/fileService.cjs");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "onicord-filesvc-"));

after(() => {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
});

function createMockP2P() {
  const sent = [];
  const broadcasts = [];
  return {
    sent,
    broadcasts,
    peers: new Map(),
    peerRooms: new Map(),
    joinedRooms: new Set(["AAAA1111", "BBBB2222"]),
    _sendToPeer(peerId, type, payload) {
      sent.push({ peerId, type, payload });
    },
    _broadcast(type, payload, roomCode) {
      broadcasts.push({ type, payload, roomCode });
    },
  };
}

describe("FileService Fase 4 fixes", () => {
  it("initFileServer is a safe no-op that opens no TCP port", () => {
    const p2p = createMockP2P();
    const fsSvc = new FileService(p2p, null, null);
    fsSvc.initFileServer();
    assert.equal(fsSvc.fileServer, null);
    assert.equal(fsSvc.fileServerPort, 0);
    fsSvc.destroy();
  });

  it("requestFileDownload stores immutable dl.roomCode from options.roomCode", async () => {
    const p2p = createMockP2P();
    const fsSvc = new FileService(p2p, null, null);
    fsSvc.setRoomCode("BBBB2222");

    const targetPath = path.join(tmpDir, "doc1.bin");
    await fsSvc.requestFileDownload("file-1", targetPath, "doc1.bin", 1024, {
      roomCode: "aaaa1111",
    });

    const dl = fsSvc._activeDownloads.get("file-1");
    assert.ok(dl);
    assert.equal(dl.roomCode, "AAAA1111");
    assert.equal(p2p.broadcasts[0].roomCode, "AAAA1111");

    // Changing active roomCode afterwards must not mutate download roomCode
    fsSvc.setRoomCode("CCCC3333");
    assert.equal(dl.roomCode, "AAAA1111");

    await fsSvc._cleanupDownloadState("file-1", dl, true);
    fsSvc.destroy();
  });

  it("handleFileResponseChunk rejects blocks whose byte length mismatches expectedLength and requeues", async () => {
    const p2p = createMockP2P();
    p2p.peers.set("peer-bad", { id: "peer-bad", socket: { destroyed: false } });
    p2p.peers.set("peer-good", { id: "peer-good", socket: { destroyed: false } });
    p2p.peerRooms.set("peer-bad", new Set(["AAAA1111"]));
    p2p.peerRooms.set("peer-good", new Set(["AAAA1111"]));

    const fsSvc = new FileService(p2p, null, null);
    fsSvc.setRoomCode("AAAA1111");

    const targetPath = path.join(tmpDir, "doc2.bin");
    await fsSvc.requestFileDownload("file-2", targetPath, "doc2.bin", 100, {
      roomCode: "AAAA1111",
    });
    const dl = fsSvc._activeDownloads.get("file-2");
    dl.seeders.add("peer-bad");
    dl.seeders.add("peer-good");
    dl.pendingBlocks = [];
    dl.inflight.set(0, { peerId: "peer-bad", offset: 0, length: 100, timer: null });

    // Send 10 bytes instead of expected 100 bytes
    await fsSvc.handleFileResponseChunk("peer-bad", {
      fileId: "file-2",
      blockIndex: 0,
      offset: 0,
      binaryData: Buffer.alloc(10, 0x41).toString("base64"),
    });

    assert.equal(dl.completedBlocks.has(0), false);
    assert.equal(dl.seeders.has("peer-bad"), false);
    // Block 0 gets immediately rescheduled onto remaining seeder peer-good
    assert.equal(dl.inflight.get(0)?.peerId, "peer-good");

    await fsSvc._cleanupDownloadState("file-2", dl, true);
    fsSvc.destroy();
  });

  it("handleFileResponseError excludes peers without dl.roomCode (or empty peerRooms) and aborts when all room peers miss", async () => {
    const p2p = createMockP2P();
    // peer-in-room has room AAAA1111; peer-no-rooms has empty Set (newly connected / unverified)
    p2p.peers.set("peer-in-room", { id: "peer-in-room", socket: { destroyed: false } });
    p2p.peerRooms.set("peer-in-room", new Set(["AAAA1111"]));
    p2p.peers.set("peer-no-rooms", { id: "peer-no-rooms", socket: { destroyed: false } });
    p2p.peerRooms.set("peer-no-rooms", new Set());

    const fsSvc = new FileService(p2p, null, null);
    fsSvc.setRoomCode("BBBB2222"); // different active room

    const targetPath = path.join(tmpDir, "doc3.bin");
    await fsSvc.requestFileDownload("file-3", targetPath, "doc3.bin", 256, {
      roomCode: "AAAA1111",
    });

    assert.equal(fsSvc._activeDownloads.has("file-3"), true);
    fsSvc.handleFileResponseError("peer-in-room", { fileId: "file-3", error: "FILE_NOT_FOUND" });

    // Because peer-no-rooms is NOT in AAAA1111, download should clean up instead of hanging
    assert.equal(fsSvc._activeDownloads.has("file-3"), false);
    fsSvc.destroy();
  });

  it("destroy closes and clears active upload readStreams", () => {
    const p2p = createMockP2P();
    const fsSvc = new FileService(p2p, null, null);
    let destroyedCount = 0;
    fsSvc._activeUploads.set("peer-a:file-x", {
      destroy() {
        destroyedCount++;
      },
    });
    fsSvc.destroy();
    assert.equal(destroyedCount, 1);
    assert.equal(fsSvc._activeUploads.size, 0);
  });
});

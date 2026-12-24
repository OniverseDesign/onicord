const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createNodeAdminServer } = require("../electron/services/nodeAdminServer.cjs");

describe("nodeAdminServer", () => {
  it("protects /api/* with Bearer token, supports room CRUD without leaking roomSecret, and serves /health", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "onicord-node-admin-"));
    const rooms = new Map();
    let pruned = false;

    const admin = createNodeAdminServer({
      dataDir,
      version: "0.5.1",
      host: "127.0.0.1",
      port: 0,
      enableUi: true,
      getStatus: () => ({ roomCount: rooms.size, totalPeers: 2 }),
      listRooms: () => Array.from(rooms.values()),
      addRoom: async ({ roomCode, roomSecret, name }) => {
        rooms.set(roomCode, { roomCode, roomSecret, name, peerCount: 2 });
      },
      removeRoom: async (roomCode) => {
        rooms.delete(roomCode);
      },
      pruneCas: async () => {
        pruned = true;
      },
    });

    await admin.start();
    const { port } = admin.server.address();
    const base = `http://127.0.0.1:${port}`;
    const auth = { Authorization: `Bearer ${admin.token}`, "Content-Type": "application/json" };

    try {
      // Health check is public
      const h = await fetch(`${base}/health`);
      assert.equal(h.status, 200);
      assert.equal((await h.json()).status, "ok");

      // Optional UI returns HTML
      const ui = await fetch(`${base}/`);
      assert.equal(ui.status, 200);
      assert.ok((await ui.text()).includes("Onicord Node"));

      // Unauthorized request rejected
      const unauth = await fetch(`${base}/api/status`);
      assert.equal(unauth.status, 401);

      // Add room with secret and quota
      const addRes = await fetch(`${base}/api/rooms`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ roomCode: "ABCD1234", roomSecret: "super-secret-value", name: "My Guild", maxCasBytes: 1024 }),
      });
      assert.equal(addRes.status, 201);

      // List rooms never leaks roomSecret
      const listRes = await fetch(`${base}/api/rooms`, { headers: auth });
      assert.equal(listRes.status, 200);
      const listJson = await listRes.json();
      assert.equal(listJson.rooms.length, 1);
      assert.equal(listJson.rooms[0].roomCode, "ABCD1234");
      assert.equal(listJson.rooms[0].maxCasBytes, 1024);
      assert.equal("roomSecret" in listJson.rooms[0], false);

      // Prune CAS
      const pruneRes = await fetch(`${base}/api/cas/prune`, { method: "POST", headers: auth });
      assert.equal(pruneRes.status, 200);
      assert.equal(pruned, true);

      // Delete room
      const delRes = await fetch(`${base}/api/rooms/ABCD1234`, { method: "DELETE", headers: auth });
      assert.equal(delRes.status, 200);
      assert.equal(rooms.size, 0);
    } finally {
      await admin.stop();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

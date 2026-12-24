const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { DmRatchetService } = require("../electron/services/dmRatchetService.cjs");
const cryptoService = require("../electron/services/cryptoService.cjs");

const ALICE_PUB = "a".repeat(64);
const BOB_PUB = "b".repeat(64);

describe("DmRatchetService (Forward Secrecy)", () => {
  it("encrypts and decrypts messages in order and erases consumed keys", () => {
    const sharedRoot = crypto.randomBytes(32);
    const alice = new DmRatchetService();
    const bob = new DmRatchetService();
    alice.initSession(BOB_PUB, sharedRoot, { epoch: 1, isInitiator: true });
    bob.initSession(ALICE_PUB, sharedRoot, { epoch: 1, isInitiator: false });

    const c0 = alice.encryptMessage(ALICE_PUB, BOB_PUB, "hola 0");
    const c1 = alice.encryptMessage(ALICE_PUB, BOB_PUB, "hola 1");
    assert.ok(c0.startsWith("[E2EE-DM2:e1:s0]:"));
    assert.ok(c1.startsWith("[E2EE-DM2:e1:s1]:"));

    assert.equal(bob.decryptMessage(ALICE_PUB, c0), "hola 0");
    assert.equal(bob.decryptMessage(ALICE_PUB, c1), "hola 1");

    // Re-decrypting an already consumed message fails (key was erased)
    assert.equal(bob.decryptMessage(ALICE_PUB, c0), "[Cifrado - No disponible]");
  });

  it("handles out-of-order P2P delivery using bounded skipped-key cache", () => {
    const sharedRoot = crypto.randomBytes(32);
    const alice = new DmRatchetService();
    const bob = new DmRatchetService();
    alice.initSession(BOB_PUB, sharedRoot, { epoch: 2, isInitiator: true });
    bob.initSession(ALICE_PUB, sharedRoot, { epoch: 2, isInitiator: false });

    const c0 = alice.encryptMessage(ALICE_PUB, BOB_PUB, "primero");
    const c1 = alice.encryptMessage(ALICE_PUB, BOB_PUB, "segundo");
    const c2 = alice.encryptMessage(ALICE_PUB, BOB_PUB, "tercero");

    // Arrive out of order: c2 -> c0 -> c1
    assert.equal(bob.decryptMessage(ALICE_PUB, c2), "tercero");
    assert.equal(bob.decryptMessage(ALICE_PUB, c0), "primero");
    assert.equal(bob.decryptMessage(ALICE_PUB, c1), "segundo");

    // Once skipped keys are consumed, replay fails
    assert.equal(bob.decryptMessage(ALICE_PUB, c0), "[Cifrado - No disponible]");
  });

  it("returns null when no ratchet session exists so caller falls back to legacy [E2EE-DM]:", () => {
    const alice = new DmRatchetService();
    assert.equal(alice.encryptMessage(ALICE_PUB, BOB_PUB, "legacy"), null);
    assert.equal(cryptoService.parseDMRatchetHeader("[E2EE-DM]:abc"), null);
  });
});

const crypto = require("crypto");
const cryptoService = require("./cryptoService.cjs");

const MAX_SKIPPED_KEYS = 64;
const SKIPPED_KEY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Hybrid Epoch X25519 + Symmetric Hash Ratchet manager for DMs.
 * Provides per-message Forward Secrecy while tolerating out-of-order P2P delivery
 * via a bounded skipped-key cache. Coexists safely with legacy [E2EE-DM]: packets.
 */
class DmRatchetService {
  constructor() {
    this._sessions = new Map(); // peerPub -> sessionState
  }

  _normalizePeer(peerPub) {
    return String(peerPub || "").trim().toLowerCase();
  }

  initSession(peerPub, rootSecretBuf, { epoch = 1, isInitiator = true } = {}) {
    const key = this._normalizePeer(peerPub);
    const root = Buffer.isBuffer(rootSecretBuf) ? rootSecretBuf : Buffer.from(rootSecretBuf || "", "hex");
    if (!key || root.length !== 32) {
      throw new Error("[DmRatchetService] Invalid peerPub or 32-byte rootSecret");
    }
    const salt = Buffer.from(`Onicord::DM::Epoch::v2:${epoch}`);
    const chainA = Buffer.from(crypto.hkdfSync("sha256", root, salt, Buffer.from("chain-a"), 32));
    const chainB = Buffer.from(crypto.hkdfSync("sha256", root, salt, Buffer.from("chain-b"), 32));

    const session = {
      peerPub: key,
      epoch: Math.max(1, parseInt(epoch, 10) || 1),
      sendSeq: 0,
      sendChainKey: isInitiator ? chainA : chainB,
      recvSeq: 0,
      recvChainKey: isInitiator ? chainB : chainA,
      skippedKeys: new Map(), // `${epoch}:${seq}` -> { keyHex, storedAt }
      updatedAt: Date.now(),
    };
    this._sessions.set(key, session);
    return session;
  }

  getSession(peerPub) {
    return this._sessions.get(this._normalizePeer(peerPub)) || null;
  }

  _pruneSkippedKeys(session, now = Date.now()) {
    for (const [k, entry] of session.skippedKeys.entries()) {
      if (!entry || now - entry.storedAt > SKIPPED_KEY_TTL_MS) {
        session.skippedKeys.delete(k);
      }
    }
    while (session.skippedKeys.size > MAX_SKIPPED_KEYS) {
      const oldestKey = session.skippedKeys.keys().next().value;
      session.skippedKeys.delete(oldestKey);
    }
  }

  encryptMessage(localPub, peerPub, plaintext) {
    const session = this.getSession(peerPub);
    if (!session || !session.sendChainKey) {
      return null; // Caller falls back to legacy [E2EE-DM]:
    }
    const seq = session.sendSeq;
    const { messageKey, nextChainKey } = cryptoService.deriveDmRatchetStep(session.sendChainKey);
    try {
      const ciphertext = cryptoService.encryptDMRatchet(
        messageKey,
        localPub,
        peerPub,
        session.epoch,
        seq,
        plaintext,
      );
      session.sendChainKey.fill(0);
      session.sendChainKey = nextChainKey;
      session.sendSeq = seq + 1;
      session.updatedAt = Date.now();
      return ciphertext;
    } finally {
      messageKey.fill(0);
    }
  }

  decryptMessage(peerPub, ciphertext) {
    const parsed = cryptoService.parseDMRatchetHeader(ciphertext);
    if (!parsed) return null;

    const session = this.getSession(peerPub);
    if (!session || !session.recvChainKey) {
      return "[Cifrado - No disponible]";
    }
    if (parsed.epoch !== session.epoch) {
      return "[Cifrado - No disponible]";
    }

    this._pruneSkippedKeys(session);
    const cacheKey = `${parsed.epoch}:${parsed.seq}`;

    // 1. Out-of-order message matched in skipped-key cache (delete immediately after use)
    if (session.skippedKeys.has(cacheKey)) {
      const entry = session.skippedKeys.get(cacheKey);
      session.skippedKeys.delete(cacheKey);
      const mk = Buffer.from(entry.keyHex, "hex");
      try {
        return cryptoService.decryptDMRatchet(mk, ciphertext);
      } finally {
        mk.fill(0);
      }
    }

    // 2. Reject already-consumed past sequence numbers (Forward Secrecy)
    if (parsed.seq < session.recvSeq) {
      return "[Cifrado - No disponible]";
    }

    // 3. Guard against absurd jumps (DoS protection)
    if (parsed.seq - session.recvSeq > MAX_SKIPPED_KEYS) {
      return "[Cifrado - No disponible]";
    }

    // 4. Advance chain key storing intermediate skipped keys
    const now = Date.now();
    while (session.recvSeq < parsed.seq) {
      const { messageKey, nextChainKey } = cryptoService.deriveDmRatchetStep(session.recvChainKey);
      session.skippedKeys.set(`${session.epoch}:${session.recvSeq}`, {
        keyHex: messageKey.toString("hex"),
        storedAt: now,
      });
      messageKey.fill(0);
      session.recvChainKey.fill(0);
      session.recvChainKey = nextChainKey;
      session.recvSeq += 1;
    }

    const { messageKey, nextChainKey } = cryptoService.deriveDmRatchetStep(session.recvChainKey);
    try {
      const plaintext = cryptoService.decryptDMRatchet(messageKey, ciphertext);
      session.recvChainKey.fill(0);
      session.recvChainKey = nextChainKey;
      session.recvSeq += 1;
      session.updatedAt = now;
      this._pruneSkippedKeys(session, now);
      return plaintext;
    } finally {
      messageKey.fill(0);
    }
  }
}

module.exports = {
  DmRatchetService,
  MAX_SKIPPED_KEYS,
  SKIPPED_KEY_TTL_MS,
};

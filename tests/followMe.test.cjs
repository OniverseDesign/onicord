const test = require("node:test");
const assert = require("node:assert/strict");

async function loadFollowLogic() {
  return await import("../src/lib/voice/followSessionLogic.js");
}

test("FollowMe: inviter waits until first invitee accepts, then others join", async () => {
  const { createFollowSession, handleFollowAccept } = await loadFollowLogic();
  let session = createFollowSession({
    sessionId: "s1",
    originChannelId: "vc-general",
    inviterPeerId: "p-inviter",
    targetPeerIds: ["p-a", "p-b"],
    now: 1000,
    timeoutMs: 30000,
  });

  assert.equal(session.status, "waiting");
  assert.deepEqual(session.participants, []);

  // First invitee accepts -> both inviter and p-a move
  const r1 = handleFollowAccept(session, "p-a", 2000);
  assert.equal(r1.shouldMoveInviter, true);
  assert.equal(r1.shouldMoveInvitee, true);
  assert.equal(r1.session.status, "active");
  assert.deepEqual(r1.session.participants, ["p-inviter", "p-a"]);

  // Second invitee accepts -> joins active session
  const r2 = handleFollowAccept(r1.session, "p-b", 3000);
  assert.equal(r2.shouldMoveInviter, false);
  assert.equal(r2.shouldMoveInvitee, true);
  assert.deepEqual(r2.session.participants, ["p-inviter", "p-a", "p-b"]);
});

test("FollowMe: auto-returns last remaining participant when down to 1", async () => {
  const { createFollowSession, handleFollowAccept, handleFollowParticipantLeft } =
    await loadFollowLogic();

  let session = createFollowSession({
    sessionId: "s2",
    originChannelId: "vc-general",
    inviterPeerId: "p-inviter",
    targetPeerIds: ["p-a"],
    now: 1000,
  });

  session = handleFollowAccept(session, "p-a", 1500).session;
  assert.deepEqual(session.participants, ["p-inviter", "p-a"]);

  const afterLeave = handleFollowParticipantLeft(session, "p-inviter");
  assert.equal(afterLeave.shouldAutoReturnRemaining, true);
  assert.equal(afterLeave.session.status, "ended");
  assert.deepEqual(afterLeave.session.participants, []);
});

test("FollowMe: ends session if all invitees reject", async () => {
  const { createFollowSession, handleFollowReject } = await loadFollowLogic();
  let session = createFollowSession({
    sessionId: "s3",
    originChannelId: "vc-general",
    inviterPeerId: "p-inviter",
    targetPeerIds: ["p-a", "p-b"],
    now: 1000,
  });

  session = handleFollowReject(session, "p-a");
  assert.equal(session.status, "waiting");

  session = handleFollowReject(session, "p-b");
  assert.equal(session.status, "ended");
});

/**
 * Pure state transitions for the "Sígueme / Follow me" ephemeral voice channel feature.
 *
 * Rules:
 * - Inviter selects 1..N target peers in the same voice channel.
 * - Inviter does NOT move until the 1st invitee accepts.
 * - Subsequent invitees who accept join the same ephemeral `follow:<sessionId>` channel.
 * - If only 1 participant remains in the ephemeral channel (after someone leaves/disconnects),
 *   that last participant is automatically returned to their `originChannelId` and the session ends.
 */

export function createFollowSession({
  sessionId,
  originChannelId,
  inviterPeerId,
  targetPeerIds = [],
  now = Date.now(),
  timeoutMs = 30000,
}) {
  const uniqueTargets = Array.from(new Set(targetPeerIds.filter((id) => id && id !== inviterPeerId)));
  return {
    sessionId,
    ephemeralChannelId: `follow:${sessionId}`,
    originChannelId,
    inviterPeerId,
    status: "waiting", // "waiting" | "active" | "ended"
    participants: [], // peerIds currently in ephemeral channel
    pendingInvitees: uniqueTargets,
    rejectedInvitees: [],
    expiresAt: now + timeoutMs,
  };
}

export function handleFollowAccept(session, acceptingPeerId, now = Date.now()) {
  if (!session || session.status === "ended") {
    return { session, shouldMoveInviter: false, shouldMoveInvitee: false };
  }
  if (session.expiresAt && now > session.expiresAt && session.status === "waiting") {
    return {
      session: { ...session, status: "ended", pendingInvitees: [] },
      shouldMoveInviter: false,
      shouldMoveInvitee: false,
    };
  }
  if (!session.pendingInvitees.includes(acceptingPeerId)) {
    return { session, shouldMoveInviter: false, shouldMoveInvitee: false };
  }

  const nextPending = session.pendingInvitees.filter((id) => id !== acceptingPeerId);
  const wasWaiting = session.status === "waiting";
  const nextParticipants = Array.from(
    new Set(
      wasWaiting
        ? [session.inviterPeerId, acceptingPeerId]
        : [...session.participants, acceptingPeerId]
    )
  );

  return {
    session: {
      ...session,
      status: "active",
      participants: nextParticipants,
      pendingInvitees: nextPending,
    },
    shouldMoveInviter: wasWaiting,
    shouldMoveInvitee: true,
  };
}

export function handleFollowReject(session, rejectingPeerId) {
  if (!session || session.status === "ended") return session;
  const nextPending = session.pendingInvitees.filter((id) => id !== rejectingPeerId);
  const nextRejected = Array.from(new Set([...session.rejectedInvitees, rejectingPeerId]));
  const shouldEnd = session.status === "waiting" && nextPending.length === 0;
  return {
    ...session,
    status: shouldEnd ? "ended" : session.status,
    pendingInvitees: nextPending,
    rejectedInvitees: nextRejected,
  };
}

export function handleFollowParticipantLeft(session, leavingPeerId) {
  if (!session || session.status !== "active") {
    return { session, shouldAutoReturnRemaining: false };
  }
  const nextParticipants = session.participants.filter((id) => id !== leavingPeerId);
  if (nextParticipants.length <= 1) {
    return {
      session: {
        ...session,
        status: "ended",
        participants: [],
        pendingInvitees: [],
      },
      shouldAutoReturnRemaining: true,
    };
  }
  return {
    session: {
      ...session,
      participants: nextParticipants,
    },
    shouldAutoReturnRemaining: false,
  };
}

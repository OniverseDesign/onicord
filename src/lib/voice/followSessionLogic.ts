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

export type FollowSessionStatus = "waiting" | "active" | "ended";

export interface FollowSession {
  sessionId: string;
  ephemeralChannelId: string;
  originChannelId: string;
  inviterPeerId: string;
  status: FollowSessionStatus;
  participants: string[];
  pendingInvitees: string[];
  rejectedInvitees: string[];
  expiresAt: number;
}

export interface CreateFollowSessionParams {
  sessionId: string;
  originChannelId: string;
  inviterPeerId: string;
  targetPeerIds?: string[];
  now?: number;
  timeoutMs?: number;
}

export interface FollowAcceptResult {
  session: FollowSession | null;
  shouldMoveInviter: boolean;
  shouldMoveInvitee: boolean;
}

export interface FollowLeaveResult {
  session: FollowSession | null;
  shouldAutoReturnRemaining: boolean;
}

export function createFollowSession({
  sessionId,
  originChannelId,
  inviterPeerId,
  targetPeerIds = [],
  now = Date.now(),
  timeoutMs = 30000,
}: CreateFollowSessionParams): FollowSession {
  const uniqueTargets = Array.from(new Set(targetPeerIds.filter((id) => id && id !== inviterPeerId)));
  return {
    sessionId,
    ephemeralChannelId: `follow:${sessionId}`,
    originChannelId,
    inviterPeerId,
    status: "waiting",
    participants: [],
    pendingInvitees: uniqueTargets,
    rejectedInvitees: [],
    expiresAt: now + timeoutMs,
  };
}

export function handleFollowAccept(
  session: FollowSession | null,
  acceptingPeerId: string,
  now = Date.now()
): FollowAcceptResult {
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

export function handleFollowReject(
  session: FollowSession | null,
  rejectingPeerId: string
): FollowSession | null {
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

export function handleFollowParticipantLeft(
  session: FollowSession | null,
  leavingPeerId: string
): FollowLeaveResult {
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

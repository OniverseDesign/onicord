import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useVoiceConnection } from "../hooks/useVoiceConnection";
import { useVoiceAfkTracker } from "../hooks/useVoiceAfkTracker";
import { checkPermission, canSpeakInChannel } from "../lib/permissionsHelper";
import { notificationManager } from "../lib/notificationManager";
import { soundEngine } from "../lib/soundEngine";
import { useVoiceStore } from "../stores/useVoiceStore";
import {
  createFollowSession,
  handleFollowAccept,
  handleFollowReject,
  handleFollowParticipantLeft,
} from "../lib/voice/followSessionLogic";

interface ChannelItem {
  id: string;
  [key: string]: unknown;
}

interface ServerLike {
  id?: string;
  roomCode?: string;
  iceServers?: unknown[];
  afkSettings?: { channelId?: string | null };
  channels?: ChannelItem[];
  [key: string]: unknown;
}

interface ProfileLike {
  id?: string;
  nickname?: string;
  avatar?: string | null;
  [key: string]: unknown;
}

interface FollowEventPayload {
  type?: string;
  roomCode?: string;
  sessionId?: string;
  ephemeralChannelId?: string;
  originChannelId?: string | null;
  fromPeerId?: string;
  fromNickname?: string;
  [key: string]: unknown;
}

interface ForceMovePayload {
  roomCode?: string;
  channelId?: string;
  movedBy?: string;
  channelName?: string;
}

interface VoiceMemberLike {
  peerId?: string;
  id?: string;
  channelId?: string;
  nickname?: string;
  avatar?: string | null;
  isSelf?: boolean;
  isSpeaking?: boolean;
  muted?: boolean;
  isMuted?: boolean;
  deafened?: boolean;
  isDeafened?: boolean;
  [key: string]: unknown;
}

interface VoiceChannelInfoValue {
  currentVoiceServer: ServerLike | null;
  currentVoiceChannelId: string | null;
  currentVoiceServerId: string | null;
  currentVoiceRoomCode: string | null;
  joinVoiceChannel: (server: ServerLike, channelId: string) => void;
  leaveVoiceChannel: () => void;
  sendFollowInvite: (targetPeerId: string, targetNickname?: string) => void;
  exitFollowChannel: () => void;
  inVoice: boolean;
  deafened: boolean;
  members: VoiceMemberLike[];
}

type VoiceConnectionResult = ReturnType<typeof useVoiceConnection>;

interface VoiceContextValue
  extends Omit<VoiceConnectionResult, "toggleMute" | "members" | "inVoice" | "deafened">,
    VoiceChannelInfoValue {
  toggleMute: () => void;
  canSpeak: boolean;
}

interface VoiceProviderProps {
  profile?: ProfileLike | null;
  children: ReactNode;
}

const VoiceContext = createContext<VoiceContextValue | null>(null);
const VoiceChannelContext = createContext<VoiceChannelInfoValue | null>(null);

export function VoiceProvider({ profile, children }: VoiceProviderProps) {
  const [currentVoiceServer, setCurrentVoiceServer] = useState<ServerLike | null>(null);
  const [currentVoiceChannelId, setCurrentVoiceChannelId] = useState<string | null>(null);
  const hadMultipleInFollowRef = useRef<boolean>(false);

  const handleBackendVoiceLeave = useCallback(() => {
    useVoiceStore.getState().clearFollowSession();
    window.electronAPI?.setVoiceFollowSession?.(null);
    hadMultipleInFollowRef.current = false;
    setCurrentVoiceServer(null);
    setCurrentVoiceChannelId(null);
  }, []);

  const voice = useVoiceConnection(
    currentVoiceChannelId,
    profile,
    currentVoiceServer?.iceServers as RTCIceServer[] | undefined,
    currentVoiceServer?.roomCode || currentVoiceServer?.id || "",
    handleBackendVoiceLeave
  );

  const leaveVoiceRef = useRef(voice.leaveVoice);
  const voiceToggleMuteRef = useRef(voice.toggleMute);
  useEffect(() => {
    leaveVoiceRef.current = voice.leaveVoice;
    voiceToggleMuteRef.current = voice.toggleMute;
  }, [voice.leaveVoice, voice.toggleMute]);

  const { t } = useTranslation();

  const isCurrentChannelAfk = useMemo(() => {
    return Boolean(
      currentVoiceServer?.afkSettings?.channelId &&
      currentVoiceServer.afkSettings.channelId === currentVoiceChannelId
    );
  }, [currentVoiceServer, currentVoiceChannelId]);

  const canSpeak = useMemo(() => {
    if (!currentVoiceServer || !currentVoiceChannelId) return true;
    const ch = currentVoiceServer.channels?.find((c) => c.id === currentVoiceChannelId);
    return canSpeakInChannel(currentVoiceServer, ch, profile?.id ?? "");
  }, [currentVoiceServer, currentVoiceChannelId, profile?.id]);

  const safeToggleMute = useCallback(() => {
    if (isCurrentChannelAfk) {
      notificationManager.showToast(
        t("voice.afkMuteLockedTitle", "Canal AFK"),
        t("voice.afkMuteLockedDesc", "En el canal AFK solo se puede estar silenciado."),
        "warning"
      );
      return;
    }
    if (!canSpeak) {
      notificationManager.showToast(
        "Modo solo escucha",
        "No tienes permisos para hablar en este canal de voz.",
        "warning"
      );
      return;
    }
    voiceToggleMuteRef.current?.();
  }, [canSpeak, isCurrentChannelAfk, t]);

  useEffect(() => {
    if (voice.inVoice && !canSpeak && !voice.muted) {
      voice.toggleMute?.();
      if (isCurrentChannelAfk) {
        notificationManager.showToast(
          t("voice.afkMuteLockedTitle", "Canal AFK"),
          t("voice.afkMuteLockedDesc", "Has entrado al canal AFK. Tu micrófono se mantendrá silenciado."),
          "info"
        );
      } else {
        notificationManager.showToast(
          "Modo solo escucha",
          "Este canal de voz está restringido para tu rol. Tu micrófono se mantendrá silenciado.",
          "info"
        );
      }
    }
  }, [voice.inVoice, canSpeak, voice.muted, voice.toggleMute, isCurrentChannelAfk, t]);

  const safeToggleMuteRef = useRef(safeToggleMute);
  const toggleDeafenRef = useRef(voice.toggleDeafen);
  useEffect(() => {
    safeToggleMuteRef.current = safeToggleMute;
    toggleDeafenRef.current = voice.toggleDeafen;
  }, [safeToggleMute, voice.toggleDeafen]);

  const joinVoiceChannel = useCallback((server: ServerLike, channelId: string) => {
    if (!server || !channelId) return;
    if (profile?.id && !checkPermission(server, profile.id, "connect_voice")) {
      console.warn("[VoiceContext] Permiso connect_voice denegado para el usuario en este servidor.");
      return;
    }
    setCurrentVoiceServer(server);
    setCurrentVoiceChannelId(channelId);
  }, [profile?.id]);

  const leaveVoiceChannel = useCallback(() => {
    useVoiceStore.getState().clearFollowSession();
    window.electronAPI?.setVoiceFollowSession?.(null);
    hadMultipleInFollowRef.current = false;
    leaveVoiceRef.current?.();
    setCurrentVoiceServer(null);
    setCurrentVoiceChannelId(null);
  }, []);

  const sendFollowInvite = useCallback(
    (targetPeerId: string, targetNickname = "Usuario") => {
      if (!targetPeerId || !currentVoiceServer || !currentVoiceChannelId) return;
      const roomCode = currentVoiceServer.roomCode || currentVoiceServer.id;
      const localPeerId = voice.localPeerId || profile?.id;
      const existing = useVoiceStore.getState().followSession;
      const now = Date.now();
      const canReuse =
        existing &&
        existing.status !== "ended" &&
        (existing.originChannelId === currentVoiceChannelId ||
          existing.ephemeralChannelId === currentVoiceChannelId);

      let session;
      if (canReuse) {
        const nextPending = Array.from(
          new Set([...(existing.pendingInvitees || []), targetPeerId].filter((id) => id !== localPeerId))
        );
        session = {
          ...existing,
          pendingInvitees: nextPending,
          expiresAt: null,
        };
      } else {
        const sessionId =
          (typeof crypto !== "undefined" && crypto.randomUUID?.()) ||
          `flw-${now}-${Math.random().toString(36).slice(2, 8)}`;
        session = {
          ...createFollowSession({
            sessionId,
            originChannelId: currentVoiceChannelId,
            inviterPeerId: localPeerId ?? "",
            targetPeerIds: [targetPeerId],
            now,
          }),
          expiresAt: null,
        };
      }

      useVoiceStore.getState().setFollowSession(session);
      window.electronAPI?.setVoiceFollowSession?.({
        sessionId: session.sessionId,
        ephemeralChannelId: session.ephemeralChannelId,
        originChannelId: session.originChannelId,
        participantPeerIds: session.participants || [],
      });
      window.electronAPI?.sendVoiceFollowEvent?.("voice-follow-request", {
        roomCode,
        sessionId: session.sessionId,
        ephemeralChannelId: session.ephemeralChannelId,
        originChannelId: session.originChannelId,
        targetPeerIds: [targetPeerId],
        expiresAt: null,
      });
      soundEngine.playNav("select");
      notificationManager.showToast(
        t("voice.followInviteSentTitle", "Invitación enviada"),
        t("voice.followInviteSentDesc", `Invitaste a ${targetNickname} a seguirte.`),
        "info"
      );
    },
    [currentVoiceServer, currentVoiceChannelId, voice.localPeerId, profile?.id, t]
  );

  const exitFollowChannel = useCallback(() => {
    const session = useVoiceStore.getState().followSession;
    const localPeerId = voice.localPeerId || profile?.id;
    const roomCode = currentVoiceServer?.roomCode || currentVoiceServer?.id;

    if (session && Array.isArray(session.participants)) {
      const others = session.participants.filter((id) => id && id !== localPeerId);
      if (others.length > 0) {
        window.electronAPI?.sendVoiceFollowEvent?.("voice-follow-leave", {
          roomCode,
          sessionId: session.sessionId,
          ephemeralChannelId: session.ephemeralChannelId,
          targetPeerIds: others,
        });
      }
    }

    const originId = session?.originChannelId || null;
    useVoiceStore.getState().clearFollowSession();
    window.electronAPI?.setVoiceFollowSession?.(null);
    hadMultipleInFollowRef.current = false;

    const originExists =
      originId &&
      currentVoiceServer &&
      Array.isArray(currentVoiceServer.channels) &&
      currentVoiceServer.channels.some((c) => c.id === originId);

    if (originExists) {
      joinVoiceChannel(currentVoiceServer, originId);
    } else {
      leaveVoiceChannel();
    }
    soundEngine.playNav("select");
  }, [voice.localPeerId, profile?.id, currentVoiceServer, joinVoiceChannel, leaveVoiceChannel]);

  const acceptIncomingFollow = useCallback(
    (req: FollowEventPayload) => {
      if (!req || !req.ephemeralChannelId || !req.fromPeerId) return;
      const targetServer = currentVoiceServer;
      const roomCode = req.roomCode || targetServer?.roomCode || targetServer?.id;
      const originId = currentVoiceChannelId || req.originChannelId || null;
      const localPeerId = voice.localPeerId || profile?.id;
      const participantIds = Array.from(
        new Set([req.fromPeerId, localPeerId].filter(Boolean))
      );

      const activeSession = {
        sessionId: req.sessionId || "",
        ephemeralChannelId: req.ephemeralChannelId,
        originChannelId: originId ?? "",
        inviterPeerId: req.fromPeerId,
        status: "active",
        participants: participantIds as string[],
        pendingInvitees: [] as string[],
        rejectedInvitees: [] as string[],
        expiresAt: null,
      };

      hadMultipleInFollowRef.current = false;
      useVoiceStore.getState().setFollowSession(activeSession);
      window.electronAPI?.setVoiceFollowSession?.({
        sessionId: activeSession.sessionId,
        ephemeralChannelId: activeSession.ephemeralChannelId,
        originChannelId: activeSession.originChannelId,
        participantPeerIds: [req.fromPeerId],
      });
      window.electronAPI?.sendVoiceFollowEvent?.("voice-follow-accept", {
        roomCode,
        sessionId: req.sessionId,
        ephemeralChannelId: req.ephemeralChannelId,
        originChannelId: originId,
        toPeerId: req.fromPeerId,
      });

      if (targetServer) {
        joinVoiceChannel(targetServer, req.ephemeralChannelId);
      }
      soundEngine.playNav("select");
    },
    [currentVoiceServer, currentVoiceChannelId, voice.localPeerId, profile?.id, joinVoiceChannel]
  );

  const rejectIncomingFollow = useCallback(
    (req: FollowEventPayload) => {
      if (req?.fromPeerId) {
        window.electronAPI?.sendVoiceFollowEvent?.("voice-follow-reject", {
          roomCode: req.roomCode || currentVoiceServer?.roomCode || currentVoiceServer?.id,
          sessionId: req.sessionId,
          toPeerId: req.fromPeerId,
        });
      }
    },
    [currentVoiceServer]
  );

  // Keep latest callbacks accessible inside listener without re-subscribing
  const acceptIncomingFollowRef = useRef(acceptIncomingFollow);
  const rejectIncomingFollowRef = useRef(rejectIncomingFollow);
  useEffect(() => {
    acceptIncomingFollowRef.current = acceptIncomingFollow;
    rejectIncomingFollowRef.current = rejectIncomingFollow;
  }, [acceptIncomingFollow, rejectIncomingFollow]);

  // Follow Me P2P signaling listener
  useEffect(() => {
    if (!window.electronAPI?.onVoiceFollowEvent) return;
    const unsub = window.electronAPI.onVoiceFollowEvent((rawEvt: unknown) => {
      const evt = rawEvt as FollowEventPayload | null | undefined;
      if (!evt?.type) return;
      const session = useVoiceStore.getState().followSession;
      const localPeerId = voice.localPeerId || profile?.id;

      if (evt.type === "voice-follow-request") {
        soundEngine.playNav("select");
        notificationManager.showToast(
          t("voice.followMeIncoming", {
            name: evt.fromNickname || "Usuario",
            defaultValue: `${evt.fromNickname || "Usuario"} te invita a seguirlo`,
          }),
          t(
            "voice.followMeIncomingDesc",
            "Irán a una Esquina privada invisible. Al salir volverás automáticamente a tu canal anterior."
          ),
          "info",
          0,
          null,
          null,
          null,
          {
            icon: "directions_walk",
            persistent: true,
            buttons: [
              {
                label: t("common.accept", "Aceptar"),
                variant: "primary",
                onClick: () => acceptIncomingFollowRef.current?.(evt),
              },
              {
                label: t("common.reject", "Rechazar"),
                onClick: () => rejectIncomingFollowRef.current?.(evt),
              },
            ],
          }
        );
        return;
      }

      if (evt.type === "voice-follow-accept") {
        if (!session || session.sessionId !== evt.sessionId) return;
        const { session: nextSession, shouldMoveInviter } = handleFollowAccept(
          session as unknown as Parameters<typeof handleFollowAccept>[0],
          evt.fromPeerId ?? ""
        );
        if (!nextSession) return;
        useVoiceStore.getState().setFollowSession(nextSession as unknown as Parameters<ReturnType<typeof useVoiceStore.getState>["setFollowSession"]>[0]);
        const otherPeers = (nextSession.participants || []).filter((id) => id && id !== localPeerId);
        window.electronAPI?.setVoiceFollowSession?.({
          sessionId: nextSession.sessionId,
          ephemeralChannelId: nextSession.ephemeralChannelId,
          originChannelId: nextSession.originChannelId,
          participantPeerIds: otherPeers,
        });
        if (shouldMoveInviter && currentVoiceServer) {
          hadMultipleInFollowRef.current = false;
          joinVoiceChannel(currentVoiceServer, nextSession.ephemeralChannelId);
        }
        soundEngine.playNav("select");
        return;
      }

      if (evt.type === "voice-follow-reject") {
        if (!session || session.sessionId !== evt.sessionId) return;
        const nextSession = handleFollowReject(
          session as unknown as Parameters<typeof handleFollowReject>[0],
          evt.fromPeerId ?? ""
        );
        if (!nextSession || nextSession.status === "ended") {
          useVoiceStore.getState().clearFollowSession();
          window.electronAPI?.setVoiceFollowSession?.(null);
        } else {
          useVoiceStore.getState().setFollowSession(nextSession as unknown as Parameters<ReturnType<typeof useVoiceStore.getState>["setFollowSession"]>[0]);
        }
        notificationManager.showToast(
          t("voice.followRejectedTitle", "Invitación rechazada"),
          t("voice.followRejectedDesc", `${evt.fromNickname || "El usuario"} rechazó tu invitación.`),
          "info"
        );
        return;
      }

      if (evt.type === "voice-follow-leave") {
        if (!session || session.sessionId !== evt.sessionId) return;
        const { session: nextSession, shouldAutoReturnRemaining } =
          handleFollowParticipantLeft(
            session as unknown as Parameters<typeof handleFollowParticipantLeft>[0],
            evt.fromPeerId ?? ""
          );
        if (shouldAutoReturnRemaining) {
          const originId = session.originChannelId;
          useVoiceStore.getState().clearFollowSession();
          window.electronAPI?.setVoiceFollowSession?.(null);
          hadMultipleInFollowRef.current = false;
          const originExists =
            originId &&
            currentVoiceServer &&
            Array.isArray(currentVoiceServer.channels) &&
            currentVoiceServer.channels.some((c) => c.id === originId);
          if (originExists) {
            joinVoiceChannel(currentVoiceServer, originId);
          } else {
            leaveVoiceChannel();
          }
          notificationManager.showToast(
            t("voice.followEndedTitle", "Canal privado finalizado"),
            t("voice.followEndedDesc", "Volviste automáticamente a tu canal de voz anterior."),
            "info"
          );
        } else if (nextSession) {
          useVoiceStore.getState().setFollowSession(nextSession as unknown as Parameters<ReturnType<typeof useVoiceStore.getState>["setFollowSession"]>[0]);
          const otherPeers = (nextSession.participants || []).filter((id) => id && id !== localPeerId);
          window.electronAPI?.setVoiceFollowSession?.({
            sessionId: nextSession.sessionId,
            ephemeralChannelId: nextSession.ephemeralChannelId,
            originChannelId: nextSession.originChannelId,
            participantPeerIds: otherPeers,
          });
        }
      }
    });
    return () => unsub?.();
  }, [currentVoiceServer, joinVoiceChannel, leaveVoiceChannel, voice.localPeerId, profile?.id, t]);

  // Auto-return if another participant disconnects abruptly while in an ephemeral follow channel
  useEffect(() => {
    const isFollow = typeof currentVoiceChannelId === "string" && currentVoiceChannelId.startsWith("follow:");
    if (!isFollow || !voice.inVoice) {
      hadMultipleInFollowRef.current = false;
      return;
    }
    const membersInFollow = (voice.members || []).filter(
      (m) => m && m.channelId === currentVoiceChannelId
    );
    if (membersInFollow.length >= 2) {
      hadMultipleInFollowRef.current = true;
      return;
    }
    if (hadMultipleInFollowRef.current && membersInFollow.length <= 1) {
      hadMultipleInFollowRef.current = false;
      const session = useVoiceStore.getState().followSession;
      const originId = session?.originChannelId;
      useVoiceStore.getState().clearFollowSession();
      window.electronAPI?.setVoiceFollowSession?.(null);
      const originExists =
        originId &&
        currentVoiceServer &&
        Array.isArray(currentVoiceServer.channels) &&
        currentVoiceServer.channels.some((c) => c.id === originId);
      if (originExists) {
        joinVoiceChannel(currentVoiceServer, originId);
      } else {
        leaveVoiceChannel();
      }
      notificationManager.showToast(
        t("voice.followEndedTitle", "Canal privado finalizado"),
        t("voice.followEndedDesc", "Volviste automáticamente a tu canal de voz anterior."),
        "info"
      );
    }
  }, [currentVoiceChannelId, voice.inVoice, voice.members, currentVoiceServer, joinVoiceChannel, leaveVoiceChannel, t]);

  useEffect(() => {
    const handleToggleMute = () => {
      console.log("[VoiceContext 🎙️] Ejecutando atajo: Alternar Silencio");
      safeToggleMuteRef.current?.();
    };

    const handleToggleDeafen = () => {
      console.log("[VoiceContext 🎧] Ejecutando atajo: Alternar Ensordecer");
      toggleDeafenRef.current?.();
    };

    const handleDisconnectVoice = () => {
      console.log("[VoiceContext 🔌] Ejecutando atajo: Desconectar Voz");
      leaveVoiceChannel();
    };

    window.addEventListener("onicord:keybind:toggle_mute", handleToggleMute);
    window.addEventListener("onicord:keybind:toggle_deafen", handleToggleDeafen);
    window.addEventListener("onicord:keybind:disconnect_voice", handleDisconnectVoice);

    // Keep active voice server metadata in sync when server updates occur (e.g. AFK settings, channels)
    const unsubServerUpdated = window.electronAPI?.on?.("server:updated", (rawUpdated: unknown) => {
      const updated = rawUpdated as ServerLike | null | undefined;
      if (!updated) return;
      setCurrentVoiceServer((prev) => {
        if (!prev) return null;
        if (
          (updated.id && updated.id === prev.id) ||
          (updated.roomCode && updated.roomCode === prev.roomCode)
        ) {
          return { ...prev, ...updated };
        }
        return prev;
      });
    });

    return () => {
      window.removeEventListener("onicord:keybind:toggle_mute", handleToggleMute);
      window.removeEventListener("onicord:keybind:toggle_deafen", handleToggleDeafen);
      window.removeEventListener("onicord:keybind:disconnect_voice", handleDisconnectVoice);
      if (typeof unsubServerUpdated === "function") unsubServerUpdated();
    };
  }, [leaveVoiceChannel]);

  // AFK Inactivity tracker
  useVoiceAfkTracker({
    server: currentVoiceServer as Parameters<typeof useVoiceAfkTracker>[0]["server"],
    channelId: currentVoiceChannelId,
    voice,
    onMoveToAfk: (targetAfkId: string) => {
      if (currentVoiceServer) {
        joinVoiceChannel(currentVoiceServer, targetAfkId);
      }
    },
  });

  // Remote Move Listener (Drag & Drop admin moderation)
  useEffect(() => {
    if (!window.electronAPI?.onVoiceForceMove) return;
    const unsub = window.electronAPI.onVoiceForceMove((rawData: unknown) => {
      const data = rawData as ForceMovePayload | undefined;
      const { roomCode, channelId, movedBy, channelName } = data || {};
      if (
        channelId &&
        currentVoiceServer &&
        (!roomCode || roomCode === (currentVoiceServer.roomCode || currentVoiceServer.id))
      ) {
        joinVoiceChannel(currentVoiceServer, channelId);
        soundEngine.playNav("select");
        notificationManager.showToast(
          t("voice.movedTitle", "Canal de voz"),
          t(
            "voice.movedByAdmin",
            `Fuiste movido a #${channelName || "canal"} por ${movedBy || "un administrador"}.`
          ),
          "info"
        );
      }
    });
    return () => unsub?.();
  }, [currentVoiceServer, joinVoiceChannel, t]);

  // Keep Voice Overlay synced globally even if RoomView is unmounted
  useEffect(() => {
    if (window.electronAPI?.updateOverlayMembers) {
      if (!currentVoiceChannelId || !voice.inVoice) {
        window.electronAPI.updateOverlayMembers([]);
      } else if (Array.isArray(voice.members) && voice.members.length > 0) {
        const serialized = voice.members.map((m) => ({
          peerId: m.peerId || m.id,
          nickname: m.nickname || (m.isSelf ? profile?.nickname : "User"),
          avatar: m.avatar || (m.isSelf ? profile?.avatar : null),
          isSpeaking: Boolean(m.isSpeaking),
          muted: Boolean(m.muted || m.isMuted),
          deafened: Boolean(m.deafened || m.isDeafened),
        }));
        window.electronAPI.updateOverlayMembers(serialized);
      }
    }
  }, [currentVoiceChannelId, voice.inVoice, voice.members, profile?.nickname, profile?.avatar]);

  // Decoupled voice channel connection context (stable across speaking & volume events)
  const channelInfoValue = useMemo<VoiceChannelInfoValue>(
    () => ({
      currentVoiceServer,
      currentVoiceChannelId,
      currentVoiceServerId: currentVoiceServer?.id || null,
      currentVoiceRoomCode: currentVoiceServer?.roomCode || null,
      joinVoiceChannel,
      leaveVoiceChannel,
      sendFollowInvite,
      exitFollowChannel,
      inVoice: Boolean(voice.inVoice),
      deafened: Boolean(voice.deafened),
      members: (voice.members || []) as VoiceMemberLike[],
    }),
    [currentVoiceServer, currentVoiceChannelId, joinVoiceChannel, leaveVoiceChannel, sendFollowInvite, exitFollowChannel, voice.inVoice, voice.deafened, voice.members]
  );

  const value = useMemo<VoiceContextValue>(
    () => ({
      ...voice,
      ...channelInfoValue,
      toggleMute: safeToggleMute,
      canSpeak,
    }),
    [voice, channelInfoValue, safeToggleMute, canSpeak]
  );

  return (
    <VoiceChannelContext.Provider value={channelInfoValue}>
      <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>
    </VoiceChannelContext.Provider>
  );
}

export function useGlobalVoice(): Partial<VoiceContextValue> {
  const context = useContext(VoiceContext);
  return context || {};
}

export function useVoiceChannelInfo(): Partial<VoiceChannelInfoValue> {
  const context = useContext(VoiceChannelContext);
  return context || {};
}


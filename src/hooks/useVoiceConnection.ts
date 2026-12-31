import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { VoicePeerManager } from "../lib/voice/VoicePeerManager";
import {
  normalizeAudioSettings,
  getPeerVolumePercent,
} from "../lib/audioSettings";
import { notificationManager } from "../lib/notificationManager";
import { soundEngine } from "../lib/soundEngine";
import { triggerServerFlameInteraction } from "../lib/flameService";
import { isTypingInInput } from "../lib/inputUtils";
import { useVoiceStore } from "../stores/useVoiceStore";

/**
 * Custom React hook that orchestrates the local WebRTC voice session.
 * Coordinates native WebRTC (RTCPeerConnection) peer creation, P2P/SFU signaling channels, mute/deafen options,
 * dynamic membership synchronization, and unmount cleanups to prevent resource leaks.
 * 
 * @param {string|null} activeVoiceChannelId - The ID of the targeted voice channel or null.
 * @param {Object} profile - The current user profile credentials.
 * @returns {Object} The voice connection state values, member lists, and handlers.
 */
// window.voiceManager is declared globally in src/types/electronAPI.d.ts

interface VoiceMember {
  peerId: string;
  id?: string;
  channelId?: string | null;
  roomCode?: string;
  muted?: boolean;
  deafened?: boolean;
  isSelf?: boolean;
  isStreaming?: boolean;
  isSpeaking?: boolean;
  nickname?: string;
  avatar?: string | null;
  connectionType?: string;
  isVerifiedLan?: boolean;
  isSameHost?: boolean;
  lanIPs?: string[];
  localIPs?: string[];
  ping?: number;
  _videoTrigger?: number;
  [key: string]: unknown;
}

interface VoiceStateResponse {
  localPeerId?: string | null;
  members?: VoiceMember[];
  selfMuted?: boolean;
  selfDeafened?: boolean;
  networkTopology?: string;
  sfuHostId?: string | null;
  [key: string]: unknown;
}

interface VoiceProfile {
  general?: { alwaysRelayVoice?: boolean; [key: string]: unknown };
  audio?: Record<string, unknown>;
  peers?: Record<string, unknown>;
  keybindings?: Array<{ action?: string; shortcut?: string }>;
  flame?: unknown;
  [key: string]: unknown;
}

export function useVoiceConnection(
  activeVoiceChannelId: string | null,
  profile: VoiceProfile | null | undefined,
  serverIceServers: RTCIceServer[] | undefined,
  serverId = "",
  onBackendVoiceLeave: (() => void) | null = null
) {
  const { t } = useTranslation();
  const [inVoice, setInVoice] = useState(false);
  const [voiceChannelId, setVoiceChannelId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [members, setMembers] = useState<VoiceMember[]>([]);
  const [localPeerId, setLocalPeerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [micHardwareError, setMicHardwareError] = useState(false);
  const [micErrorMessage, setMicErrorMessage] = useState<string | null>(null);
  const [voiceConnectionState, setVoiceConnectionState] = useState("idle");
  const [sessionReadyKey, setSessionReadyKey] = useState<string | null>(null);
  const managerRef = useRef<VoicePeerManager | null>(null);
  const managerSessionKeyRef = useRef<string | null>(null);
  const pendingSignalsRef = useRef<Array<{ fromPeerId: string; signal: unknown; at: number }>>([]);
  const onBackendVoiceLeaveRef = useRef(onBackendVoiceLeave);
  useEffect(() => {
    onBackendVoiceLeaveRef.current = onBackendVoiceLeave;
  }, [onBackendVoiceLeave]);
  const activeVoiceChannelIdRef = useRef(activeVoiceChannelId);
  useEffect(() => {
    activeVoiceChannelIdRef.current = activeVoiceChannelId;
  }, [activeVoiceChannelId]);
  const inVoiceRef = useRef(inVoice);
  useEffect(() => {
    inVoiceRef.current = inVoice;
  }, [inVoice]);
  const mutedRef = useRef(muted);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  const deafenedRef = useRef(deafened);
  useEffect(() => {
    deafenedRef.current = deafened;
  }, [deafened]);
  const [isStreaming, setIsStreaming] = useState(false);

  const iceServersRef = useRef(serverIceServers);
  useEffect(() => {
    iceServersRef.current = serverIceServers;
    if (managerRef.current) {
      managerRef.current.options.iceServers = serverIceServers || [];
    }
  }, [serverIceServers]);

  const alwaysRelay = Boolean(profile?.general?.alwaysRelayVoice);
  const alwaysRelayRef = useRef(alwaysRelay);
  const prevAlwaysRelayRef = useRef(alwaysRelay);
  useEffect(() => {
    alwaysRelayRef.current = alwaysRelay;
    if (managerRef.current) {
      managerRef.current.options.alwaysRelay = alwaysRelay;
    }
    if (prevAlwaysRelayRef.current !== alwaysRelay) {
      prevAlwaysRelayRef.current = alwaysRelay;
      if (inVoiceRef.current) {
        notificationManager.showToast(
          t("voice.alwaysRelayChangedTitle", "Modo Always Relay actualizado"),
          t("voice.alwaysRelayChangedDesc", "Reconecta al canal de voz para aplicar la nueva política de relay a las conexiones activas."),
          "info"
        );
      }
    }
  }, [alwaysRelay, t]);

  // Network topology state: defaults to full-mesh P2P (direct RTCPeerConnection between all peers).
  // Dynamically switches to SFU (Selective Forwarding Unit) mode if swarm scale exceeds mesh threshold.
  const [networkTopology, setNetworkTopology] = useState("mesh"); // 'mesh' | 'sfu'
  const [sfuHostId, setSfuHostId] = useState<string | null>(null);
  const [isLocalHost, setIsLocalHost] = useState(false);
  // Map of peerId -> string[] of LAN IPs, used for WebRTC LAN audio route prioritization
  const lanPeerIPsRef = useRef<Map<string, string[]>>(new Map());
  const sameHostPeersRef = useRef<Set<string>>(new Set());


  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    const unsubSfu = api.onVoiceSfuMigrated?.((data: unknown) => {
      const { newHostId, topology } = data as { newHostId: string | null; topology: string };
      console.log(`[useVoiceConnection] SFU Migrated event: topology=${topology}, newHostId=${newHostId}`);
      setNetworkTopology(topology);
      setSfuHostId(newHostId);
      setIsLocalHost(newHostId === localPeerId);

      if (managerRef.current) {
        managerRef.current.setTopology(topology as "mesh" | "sfu", newHostId);
      }
    });

    return () => {
      unsubSfu?.();
    };
  }, [localPeerId]);

  const isJoiningChannelRef = useRef<string | null>(null);
  const prevVoiceStreamStateRef = useRef<{
    channelId: string | null;
    streamingPeers: Map<string, boolean>;
  }>({ channelId: null, streamingPeers: new Map() });

  const profileRef = useRef(profile);
  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  const serverIdRef = useRef(serverId);
  useEffect(() => {
    serverIdRef.current = serverId;
  }, [serverId]);

  const triggerVoiceFlame = useCallback((targetServerId = serverIdRef.current) => {
    if (!profileRef.current || !targetServerId) return;
    const updatedFlame = triggerServerFlameInteraction(
      profileRef.current as Parameters<typeof triggerServerFlameInteraction>[0],
      targetServerId
    );
    if (updatedFlame) {
      profileRef.current = { ...profileRef.current, flame: updatedFlame };
    }
  }, []);

  const hardwareRef = useRef({ inputDeviceId: "", outputDeviceId: "" });
  const audioSettings = normalizeAudioSettings(profile?.audio);
  const peerVolumesRef = useRef<Record<string, number> | null>(null);
  if (peerVolumesRef.current === null) {
    let savedVolumes: Record<string, number> = {};
    try {
      const raw = localStorage.getItem("onicord_peer_volumes");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          savedVolumes = parsed as Record<string, number>;
        }
      }
    } catch {
      // Ignore storage read errors
    }
    peerVolumesRef.current = {
      ...(audioSettings.peerVolumes || {}),
      ...savedVolumes,
    };
  }

  const refreshState = useCallback(async () => {
    const state = (await window.electronAPI?.getVoiceState?.()) as VoiceStateResponse | null | undefined;
    if (!state) return;

    setLocalPeerId(state.localPeerId ?? null);

    const uniqueMembersMap = new Map<string, VoiceMember>();
    if (state.members && Array.isArray(state.members)) {
      state.members.forEach((member) => {
        if (member && member.peerId) {
          uniqueMembersMap.set(member.peerId, member);
        }
      });
    }
    const cleanMembers = Array.from(uniqueMembersMap.values());

    // Build LAN peer IP map for WebRTC audio optimization (only for genuinely verified LAN peers)
    const newLanMap = new Map<string, string[]>();
    const newSameHostSet = new Set<string>();
    cleanMembers.forEach((m) => {
      const isVerifiedLan = Boolean(
        !alwaysRelayRef.current &&
        (m.isVerifiedLan ||
          m.connectionType === "LAN (Direct)" ||
          m.connectionType === "LAN (Direct TCP)")
      );
      if (!m.isSelf && isVerifiedLan) {
        const ips =
          Array.isArray(m.lanIPs) && m.lanIPs.length > 0
            ? m.lanIPs
            : Array.isArray(m.localIPs)
              ? m.localIPs
              : [];
        if (ips.length > 0) {
          newLanMap.set(m.peerId, ips);
        }
        if (m.isSameHost) {
          newSameHostSet.add(m.peerId);
        }
      }
    });
    lanPeerIPsRef.current = newLanMap;
    sameHostPeersRef.current = newSameHostSet;
    if (managerRef.current?.setLanPeerIPs) {
      managerRef.current.setLanPeerIPs(newLanMap);
    }
    if (managerRef.current?.setSameHostPeers) {
      managerRef.current.setSameHostPeers(newSameHostSet);
    }

    setMembers((prevMembers) => {
      if (prevMembers.length === cleanMembers.length) {
        const isSame = prevMembers.every((pm, idx) => {
          const cm = cleanMembers[idx];
          return (
            pm.peerId === cm.peerId &&
            pm.channelId === cm.channelId &&
            (pm.roomCode || "") === (cm.roomCode || "") &&
            pm.muted === cm.muted &&
            pm.deafened === cm.deafened &&
            pm.isSelf === cm.isSelf &&
            pm.isStreaming === cm.isStreaming &&
            pm.nickname === cm.nickname &&
            pm.avatar === cm.avatar &&
            pm.connectionType === cm.connectionType &&
            Boolean(pm.isVerifiedLan) === Boolean(cm.isVerifiedLan) &&
            Boolean(pm.isSameHost) === Boolean(cm.isSameHost) &&
            (pm.localIPs?.join(",") || "") === (cm.localIPs?.join(",") || "") &&
            pm.ping === cm.ping
          );
        });
        if (isSame) return prevMembers;
      }
      return cleanMembers;
    });

    const self = cleanMembers.find((m) => m.isSelf);
    if (!self?.channelId && managerRef.current && !isJoiningChannelRef.current) {
      console.log("[voice] Backend cerró la sesión de voz. Limpiando manager...");
      managerRef.current.destroy();
      managerRef.current = null;
      managerSessionKeyRef.current = null;
      window.voiceManager = undefined;
      pendingSignalsRef.current = [];
      setSessionReadyKey(null);
      setVoiceConnectionState("idle");
      if (activeVoiceChannelIdRef.current) {
        onBackendVoiceLeaveRef.current?.();
      }
    }
    const currentChannelId = self?.channelId ?? null;
    if (!currentChannelId) {
      prevVoiceStreamStateRef.current = { channelId: null, streamingPeers: new Map() };
    } else {
      const nextStreamingPeers = new Map<string, boolean>();
      for (const m of cleanMembers) {
        if (!m.isSelf && m.channelId === currentChannelId) {
          nextStreamingPeers.set(m.peerId, Boolean(m.isStreaming));
        }
      }
      if (prevVoiceStreamStateRef.current.channelId === currentChannelId) {
        for (const [peerId, isNowStreaming] of nextStreamingPeers.entries()) {
          const wasStreaming = prevVoiceStreamStateRef.current.streamingPeers.get(peerId) || false;
          if (!wasStreaming && isNowStreaming) {
            notificationManager.trigger("USER_START_STREAM", { peerId });
          } else if (
            wasStreaming &&
            !isNowStreaming &&
            prevVoiceStreamStateRef.current.streamingPeers.has(peerId)
          ) {
            notificationManager.trigger("USER_STOP_STREAM", { peerId });
          }
        }
      }
      prevVoiceStreamStateRef.current = {
        channelId: currentChannelId,
        streamingPeers: nextStreamingPeers,
      };
    }

    setInVoice(Boolean(self?.channelId));
    setVoiceChannelId(self?.channelId ?? null);
    if (self) {
      setMuted(Boolean(self.muted));
      setDeafened(Boolean(self.deafened));
    } else if (state.selfMuted !== undefined) {
      setMuted(Boolean(state.selfMuted));
      setDeafened(Boolean(state.selfDeafened));
    }
    setIsStreaming(self ? Boolean(self.isStreaming) : false);

    const topology = state.networkTopology || "mesh";
    const hostId = state.sfuHostId || null;
    setNetworkTopology(topology);
    setSfuHostId(hostId);
    setIsLocalHost(hostId === state.localPeerId);

    if (managerRef.current) {
      managerRef.current.setTopology(topology as "mesh" | "sfu", hostId);
    }

    if (Boolean(self?.channelId) && !state.localPeerId) {
      console.log(
        "[useVoiceConnection] ID de red ausente en el primer frame. Re-intentando sincronización...",
      );
      setTimeout(() => {
        refreshState();
      }, 150);
    }

    return state;
  }, []);

  const syncPeerConnections = useCallback(
    async (manager: VoicePeerManager | null, channelId: string | null) => {
      if (!manager || !channelId) return;
      const voiceState = (await window.electronAPI?.getVoiceState?.()) as VoiceStateResponse | null | undefined;
      if (!voiceState?.members) return;

    const normalizedRoom = serverIdRef.current
      ? String(serverIdRef.current).trim().toUpperCase()
      : "";
    const list = voiceState.members.filter((m) => {
      if (m.channelId !== channelId) return false;
      if (m.roomCode && normalizedRoom) {
        return String(m.roomCode).trim().toUpperCase() === normalizedRoom;
      }
      return true;
    });

    const isSfu = (manager.networkTopology === "sfu");
    const isHost = manager.isLocalHost;
    const sfuHostId = manager.sfuHostId;

    for (const m of list) {
      if (!m.isSelf && manager?.onRemoteJoinedVoice) {
        if (isSfu) {
          if (isHost) {
            await manager.onRemoteJoinedVoice(m.peerId);
          } else {
            if (m.peerId === sfuHostId) {
              await manager.onRemoteJoinedVoice(m.peerId);
            }
          }
        } else {
          await manager.onRemoteJoinedVoice(m.peerId);
        }
      }
    }

    if (manager?.peers) {
      const activeIds = new Set<string>();
      list.filter((m) => !m.isSelf).forEach((m) => {
        if (isSfu) {
          if (isHost) {
            activeIds.add(m.peerId);
          } else {
            if (m.peerId === sfuHostId) {
              activeIds.add(m.peerId);
            }
          }
        } else {
          activeIds.add(m.peerId);
        }
      });
      for (const peerId of [...manager.peers.keys()]) {
        if (!activeIds.has(peerId)) manager.onRemoteLeftVoice(peerId);
      }
    }
  }, []);

  const createManager = useCallback((localId: string, channelId: string) => {
    const audio = normalizeAudioSettings(profileRef.current?.audio);

    hardwareRef.current = {
      inputDeviceId: audio.inputDeviceId,
      outputDeviceId: audio.outputDeviceId,
    };

    return new VoicePeerManager({
      localPeerId: localId,
      channelId,
      roomCode: serverIdRef.current
        ? String(serverIdRef.current).trim().toUpperCase()
        : null,
      audioSettings: audio as unknown as NonNullable<ConstructorParameters<typeof VoicePeerManager>[0]["audioSettings"]>,
      inputDeviceId: audio.inputDeviceId,
      outputDeviceId: audio.outputDeviceId,
      peerVolumes: { ...(audio.peerVolumes || {}), ...(peerVolumesRef.current || {}) },
      peers: (profileRef.current?.peers || {}) as ConstructorParameters<typeof VoicePeerManager>[0]["peers"],
      iceServers: iceServersRef.current || [],
      alwaysRelay: alwaysRelayRef.current,
      lanPeerIPs: lanPeerIPsRef.current,
      sameHostPeers: sameHostPeersRef.current,
      initialMuted: mutedRef.current,
      initialDeafened: deafenedRef.current,
      onConnectionStatusChange: (status: string) => {
        setVoiceConnectionState(status);
      },
      onDeviceRebound: (updates: Record<string, unknown>) => {
        if (profileRef.current && updates && typeof updates === "object") {
          const nextAudio = {
            ...(profileRef.current.audio || {}),
            ...updates,
          };
          profileRef.current = {
            ...profileRef.current,
            audio: nextAudio,
          };
          hardwareRef.current = {
            inputDeviceId: String(nextAudio.inputDeviceId || ""),
            outputDeviceId: String(nextAudio.outputDeviceId || ""),
          };
        }
      },
      onSignalOut: (toPeerId: string, chId: string, signal: unknown) => {
        window.electronAPI?.sendVoiceSignal?.(toPeerId, chId, signal);
      },
      onError: (err: unknown) => {
        const msg = err instanceof Error ? err.message : "";
        let errorMsg = msg || t("voice.micErrorFallback", "Microphone error");
        if (errorMsg.startsWith("WebRTC connection failed with ")) {
          const suffix = errorMsg.replace("WebRTC connection failed with ", "");
          errorMsg = t("voice.webrtcConnectionFailed", { peer: suffix });
        }
        setError(errorMsg);
        notificationManager.showToast(
          t("voice.errorTitle", "Voice/Video Error"),
          errorMsg,
          "danger"
        );
      },
    });
  }, []);

  const voiceChannelRef = useRef(voiceChannelId);
  useEffect(() => {
    voiceChannelRef.current = voiceChannelId;
  }, [voiceChannelId]);

  useEffect(() => {
    refreshState();
    const api = window.electronAPI;
    if (!api) return;

    // Debounce: the backend can emit voice:state in rapid bursts (e.g. during join).
    // Collapse those into a single refreshState call to prevent redundant IPC round-trips.
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    const debouncedRefresh = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => refreshState(), 50);
    };

    const unsubState = api.onVoiceState?.(debouncedRefresh);

    const unsubSpeaking = api.onSpeakingUpdated?.((data: unknown) => {
      const { peerId, isSpeaking } = data as { peerId: string; isSpeaking: boolean };
        const boolSpeaking = Boolean(isSpeaking);
        useVoiceStore.getState().setPeerSpeaking(peerId, boolSpeaking);
        window.dispatchEvent(
          new CustomEvent("peer-speaking-change", {
            detail: { peerId, isSpeaking: boolSpeaking },
          }),
        );

        setMembers((prevMembers) => {
          const target = prevMembers.find((m) => m.peerId === peerId || m.id === peerId);
          if (!target || Boolean(target.isSpeaking) === boolSpeaking) {
            return prevMembers;
          }
          return prevMembers.map((member) =>
            member.peerId === peerId || member.id === peerId
              ? {
                  ...member,
                  isSpeaking: boolSpeaking,
                }
              : member,
          );
        });
      },
    );

    const unsubSignal = api.onVoiceSignal?.((data: unknown) => {
      const { fromPeerId, signal } = data as { fromPeerId: string; signal: unknown };
        if (!managerRef.current) {
          if (
            inVoiceRef.current ||
            Boolean(activeVoiceChannelIdRef.current) ||
            Boolean(isJoiningChannelRef.current)
          ) {
            console.log(`[voice] Senal encolada de ${fromPeerId} (motivo: sin manager)`);
            const now = Date.now();
            const queue = pendingSignalsRef.current.filter((item) => now - item.at < 15000);
            if (queue.length < 100) {
              queue.push({ fromPeerId, signal, at: now });
            }
            pendingSignalsRef.current = queue;
          }
          return;
        }
        if (typeof managerRef.current.handleSignal === "function") {
          managerRef.current
            .handleSignal(fromPeerId, signal)
            .catch(console.error);
        }
      },
    );

    return () => {
      clearTimeout(debounceTimer);
      unsubState?.();
      unsubSpeaking?.();
      unsubSignal?.();
    };
  }, [refreshState]);

  // Cleanup voice manager on unmount to prevent resource and microphone leaks
  useEffect(() => {
    return () => {
      pendingSignalsRef.current = [];
      if (managerRef.current) {
        console.log("[useVoiceConnection] Unmount detected. Purging voice session...");
        managerRef.current.destroy();
        managerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const api = window.electronAPI;

    if (!api || !activeVoiceChannelId) {
      pendingSignalsRef.current = [];
      if (managerRef.current) {
        console.log(
          "[voice] Desconexión solicitada por el usuario. Destruyendo manager...",
        );
        managerRef.current.destroy();
        managerRef.current = null;
        managerSessionKeyRef.current = null;
        window.voiceManager = undefined;
      }
      return;
    }

    const targetSessionKey = `${serverId || ""}:${activeVoiceChannelId}`;
    if (!inVoice || !voiceChannelId || !localPeerId || sessionReadyKey !== targetSessionKey) return;

    // Atomic token guard: each effect invocation gets a unique token.
    // If the effect is cancelled (cleanup runs) while startMicrophone() is in-flight,
    // the token will be invalidated and the new manager will be destroyed immediately,
    // ensuring the microphone hardware is always released.
    const effectToken = crypto.randomUUID();
    const activeTokenRef: { current: string | null } = { current: effectToken };

    const setup = async () => {
      let manager: VoicePeerManager | null = null;
      try {
        if (managerRef.current) {
          if (managerSessionKeyRef.current === targetSessionKey) {
            if (managerRef.current.channelId !== voiceChannelId) {
              console.log(
                `[voice] Logical hardware transition to channel: ${voiceChannelId}`,
              );
              managerRef.current.channelId = voiceChannelId;
              for (const peerId of [...managerRef.current.peers.keys()]) {
                managerRef.current.disconnectPeer(peerId);
              }
            }
            managerRef.current.setMuted(muted);
            managerRef.current.setDeafened(deafened);
            return;
          }
          managerRef.current.destroy();
          managerRef.current = null;
          managerSessionKeyRef.current = null;
          window.voiceManager = undefined;
        }

        console.log(
          "[voice] Creando manager por primera vez y encendiendo hardware...",
        );
        setVoiceConnectionState("connecting");
        manager = createManager(localPeerId, voiceChannelId);

        // Apply current topology to the newly created manager!
        manager.setTopology(networkTopology as "mesh" | "sfu", sfuHostId);

        const localStream = await manager.startMicrophone();

        if (manager.micHardwareError) {
          setMicHardwareError(true);
          setMicErrorMessage(manager.micErrorMessage);
          const isPermissionError =
            manager.micErrorName === "NotAllowedError" ||
            manager.micErrorName === "PermissionDeniedError";
          notificationManager.showToast(
            t("voice.listenOnlyNotice", "Solo escuchar (Mic ocupado)"),
            manager.micErrorMessage || t("voice.micErrorFallback", "Error en el micrófono"),
            "warning",
            9000,
            {
              type: "open_os_audio_settings",
              section: isPermissionError ? "privacy-mic" : "sound",
            }
          );
        } else {
          setMicHardwareError(false);
          setMicErrorMessage(null);
        }

        // Atomic check: was this effect cancelled while the mic was being acquired?
        if (activeTokenRef.current !== effectToken) {
          console.warn("[voice] Effect was cancelled during mic acquisition. Releasing hardware immediately.");
          manager.destroy();
          manager = null;
          return;
        }

        // Publish stream IDs to backend
        let downlinkSpeed = 10;
        const navConn = (navigator as Navigator & { connection?: { downlink?: number } }).connection;
        if (navConn && typeof navConn.downlink === "number") {
          downlinkSpeed = navConn.downlink;
        }
        await api.updateVoiceStreamIds(localStream?.id ?? "", null, downlinkSpeed);

        // Final check after the async IPC call
        if (activeTokenRef.current !== effectToken) {
          console.warn("[voice] Effect cancelled during IPC call. Destroying manager.");
          manager.destroy();
          manager = null;
          return;
        }

        manager.setMuted(muted);
        manager.setDeafened(deafened);
        managerRef.current = manager;
        managerSessionKeyRef.current = targetSessionKey;
        window.voiceManager = manager as unknown as Window["voiceManager"];

        if (members && members.length > 0) {
          manager.updatePeerIdentities(members);
        }
        await syncPeerConnections(manager, voiceChannelId).catch(console.error);
        if (activeTokenRef.current === effectToken && managerRef.current === manager) {
          setVoiceConnectionState(manager.getVoiceConnectionStatus());
        }

        if (pendingSignalsRef.current.length > 0) {
          const signalsToProcess = [...pendingSignalsRef.current];
          pendingSignalsRef.current = [];
          console.log(`[voice] ${signalsToProcess.length} senales encoladas procesadas`);
          for (const item of signalsToProcess) {
            manager.handleSignal(item.fromPeerId, item.signal).catch(console.error);
          }
        }

        triggerVoiceFlame(serverId);
      } catch (err: unknown) {
        if (manager) {
          try {
            manager.destroy();
          } catch {}
          manager = null;
        }
        if (activeTokenRef.current === effectToken) {
          console.error("[voice] Error fatal de hardware multimedia:", err);
          const errName = err instanceof Error ? err.name : "";
          let friendlyMsg = (err instanceof Error ? err.message : "") || "Could not access microphone";
          if (errName === "NotReadableError") {
            friendlyMsg = "El micrófono está siendo ocupado en modo exclusivo por otra aplicación (ej. Discord, OBS, Zoom) o el sistema de audio de Windows no permite acceder a él. Por favor cierra otras apps o verifica tus dispositivos de audio.";
          } else if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
            friendlyMsg = "Se denegó el permiso de acceso al micrófono en el sistema o en la aplicación.";
          } else if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
            friendlyMsg = "No se encontró ningún micrófono conectado en tu equipo.";
          }
          setError(friendlyMsg);
          await api.leaveVoice();
          setInVoice(false);
        }
      }
    };

    setup();

    return () => {
      // Invalidate the token so any in-flight async operations are cancelled
      activeTokenRef.current = null;
    };
  }, [
    inVoice,
    localPeerId,
    voiceChannelId,
    activeVoiceChannelId,
    serverId,
    sessionReadyKey,
    createManager,
  ]);

  const membersSignature = useMemo(() => {
    return members
      .map((m) => `${m.peerId}:${m.channelId}:${m.roomCode || ""}`)
      .sort()
      .join("|");
  }, [members]);

  useEffect(() => {
    if (managerRef.current && inVoice) {
      managerRef.current.updatePeerIdentities(members);
    }
  }, [members, inVoice]);

  useEffect(() => {
    if (managerRef.current && inVoice && voiceChannelId) {
      const activeManager = managerRef.current;
      syncPeerConnections(activeManager, voiceChannelId)
        .catch(console.error)
        .finally(() => {
          if (managerRef.current === activeManager) {
            setVoiceConnectionState(activeManager.getVoiceConnectionStatus());
          }
        });
    }
  }, [membersSignature, inVoice, voiceChannelId, syncPeerConnections, networkTopology, sfuHostId]);

  useEffect(() => {
    const inputMode = audioSettings.inputMode || "vad";
    const customPttKb = profile?.keybindings?.find((kb) => kb.action === "push_to_talk");
    const pttHotkey = customPttKb?.shortcut || audioSettings.pttHotkey || "Control";

    if (!inVoice || inputMode !== "ptt" || !managerRef.current) {
      return;
    }

    let isPttActive = false;
    managerRef.current.setMuted(true);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTypingInInput(e)) {
        if (!e.ctrlKey && !e.altKey && !e.metaKey) {
          return;
        }
      }

      const parts: string[] = [];
      if (e.ctrlKey) parts.push("Ctrl");
      if (e.shiftKey) parts.push("Shift");
      if (e.altKey) parts.push("Alt");
      if (e.metaKey) parts.push("Meta");

      const modifierKeys = ["Control", "Shift", "Alt", "Meta"];
      if (!modifierKeys.includes(e.key)) {
        let mainKey = e.key;
        if (mainKey === " ") mainKey = "Space";
        if (mainKey.length === 1) mainKey = mainKey.toUpperCase();
        parts.push(mainKey);
      }

      const pressedShortcut = parts.join(" + ");

      if (pressedShortcut.toLowerCase() === pttHotkey.toLowerCase()) {
        if (!isPttActive) {
          isPttActive = true;
          managerRef.current?.setMuted(false);
          window.electronAPI?.setVoiceMuted?.(false);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const releasedKey = e.key === " " ? "Space" : e.key;
      const checkKey = releasedKey.toLowerCase() === "control" ? "ctrl" : releasedKey.toLowerCase();

      if (pttHotkey.toLowerCase().includes(checkKey)) {
        if (isPttActive) {
          isPttActive = false;
          managerRef.current?.setMuted(true);
          window.electronAPI?.setVoiceMuted?.(true);
        }
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button === 1 || e.button >= 3) {
        const parts: string[] = [];
        if (e.ctrlKey) parts.push("Ctrl");
        if (e.shiftKey) parts.push("Shift");
        if (e.altKey) parts.push("Alt");
        if (e.metaKey) parts.push("Meta");

        const mouseName = e.button === 1 ? "Mouse3" : `Mouse${e.button + 1}`;
        parts.push(mouseName);

        const pressedShortcut = parts.join(" + ");

        if (pressedShortcut.toLowerCase() === pttHotkey.toLowerCase()) {
          if (!isPttActive) {
            isPttActive = true;
            managerRef.current?.setMuted(false);
            window.electronAPI?.setVoiceMuted?.(false);
          }
        }
      }
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 1 || e.button >= 3) {
        const mouseName = e.button === 1 ? "mouse3" : `mouse${e.button + 1}`;
        if (pttHotkey.toLowerCase().includes(mouseName)) {
          if (isPttActive) {
            isPttActive = false;
            managerRef.current?.setMuted(true);
            window.electronAPI?.setVoiceMuted?.(true);
          }
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mouseup", handleMouseUp);
      if (managerRef.current) {
        managerRef.current.setMuted(muted);
      }
    };
  }, [inVoice, audioSettings.inputMode, audioSettings.pttHotkey, profile?.keybindings, muted]);

  useEffect(() => {
    const manager = managerRef.current;
    if (!manager || !inVoice || !voiceChannelId) return;

    const audio = normalizeAudioSettings(profile?.audio);

    if (typeof manager.applyDeviceSettings === "function") {
      manager.applyDeviceSettings(
        audio as unknown as Parameters<typeof manager.applyDeviceSettings>[0]
      );
    }

    hardwareRef.current = {
      inputDeviceId: audio.inputDeviceId,
      outputDeviceId: audio.outputDeviceId,
    };
  }, [profile?.audio, inVoice, voiceChannelId]);

  const getPeerVolume = useCallback(
    (peerId: string | null | undefined) => {
      if (!peerId) return 100;
      if (managerRef.current?.getPeerVolume) {
        return managerRef.current.getPeerVolume(peerId);
      }
      return getPeerVolumePercent(peerVolumesRef.current, peerId);
    },
    [],
  );

  const setPeerVolume = useCallback((peerId: string | null | undefined, percent: number) => {
    if (!peerId) return;
    const clamped = Math.max(0, Math.min(200, Math.round(Number(percent))));
    peerVolumesRef.current = {
      ...(peerVolumesRef.current || {}),
      [peerId]: clamped,
    };
    try {
      localStorage.setItem(
        "onicord_peer_volumes",
        JSON.stringify(peerVolumesRef.current),
      );
    } catch {
      // Ignore storage write errors
    }
    managerRef.current?.setPeerVolume?.(peerId, clamped);
  }, []);

  const getRemoteStream = useCallback((peerId: string) => {
    return managerRef.current?.getRemoteStream?.(peerId) || null;
  }, []);

  const setLocalVideoStream = useCallback(
    (stream: MediaStream | null, streamOptions: Record<string, unknown> = {}) => {
    const hadLocalVideo = Boolean(managerRef.current?.localVideoStream);
    if (stream && !hadLocalVideo) {
      notificationManager.trigger("LOCAL_START_STREAM");
      triggerVoiceFlame();
    } else if (!stream && hadLocalVideo) {
      notificationManager.trigger("LOCAL_STOP_STREAM");
    }
    managerRef.current?.setLocalVideoStream?.(stream, streamOptions);
  }, [triggerVoiceFlame]);

  const leaveVoice = useCallback(async () => {
    isJoiningChannelRef.current = null;
    managerSessionKeyRef.current = null;
    setSessionReadyKey(null);
    prevVoiceStreamStateRef.current = { channelId: null, streamingPeers: new Map() };

    notificationManager.trigger("LOCAL_LEFT_VOICE");

    if (managerRef.current) {
      console.log("[voice hook] Purgando hardware multimedia local...");
      managerRef.current.destroy();
      managerRef.current = null;
      window.voiceManager = undefined;
    }

    await window.electronAPI?.leaveVoice?.();

    setInVoice(false);
    setVoiceChannelId(null);
    setVoiceConnectionState("idle");
    useVoiceStore.getState().resetVoice();
    setIsStreaming(false);
    await refreshState();
  }, [refreshState]);

  const toggleMute = useCallback(async () => {
    if (micHardwareError && muted) {
      const success = await managerRef.current?.reclaimMicrophone();
      if (success) {
        setMicHardwareError(false);
        setMicErrorMessage(null);
        notificationManager.showToast(
          t("voice.micReclaimedTitle", "Micrófono Restablecido"),
          t("voice.micReclaimedDesc", "Se ha reactivado la captura de micrófono."),
          "success"
        );
      } else {
        const errDesc = managerRef.current?.micErrorMessage || t("voice.micRetryFailed", "No se pudo acceder al micrófono aún.");
        const isPermissionError =
          managerRef.current?.micErrorName === "NotAllowedError" ||
          managerRef.current?.micErrorName === "PermissionDeniedError";
        setMicHardwareError(true);
        setMicErrorMessage(errDesc);
        notificationManager.showToast(
          t("voice.listenOnlyNotice", "Solo escuchar (Mic ocupado)"),
          errDesc,
          "warning",
          9000,
          {
            type: "open_os_audio_settings",
            section: isPermissionError ? "privacy-mic" : "sound",
          }
        );
        return;
      }
    }

    const next = !muted;

    setMuted(next);
    managerRef.current?.setMuted(next);

    notificationManager.trigger("LOCAL_MUTE", { isMuted: next });

    let nextDeafened = deafened;
    if (!next && deafened) {
      nextDeafened = false;
      setDeafened(false);
      managerRef.current?.setDeafened(false);
      await window.electronAPI?.setVoiceDeafened?.(false);
    }

    await window.electronAPI?.setVoiceMuted?.(next);
    // NOTE: setVoiceMuted on the backend already emits voice:state -> onVoiceState -> refreshState().
    // Manual getVoiceState() call removed to prevent double render.
  }, [muted, deafened, micHardwareError, t]);

  const toggleDeafen = useCallback(async () => {
    const next = !deafened;

    setDeafened(next);
    managerRef.current?.setDeafened(next);

    notificationManager.trigger("LOCAL_DEAFEN", { isDeafened: next });

    // Deafening always forces mute; undeafening releases the mute lock.
    const nextMute = next; // 'next' is already boolean (result of !deafened)
    setMuted(nextMute);
    managerRef.current?.setMuted(nextMute);

    await window.electronAPI?.setVoiceMuted?.(nextMute);
    await window.electronAPI?.setVoiceDeafened?.(next);
    // NOTE: setVoiceDeafened on the backend already emits voice:state -> onVoiceState -> refreshState().
    // Manual getVoiceState() call removed to prevent double render.
  }, [muted, deafened]);

  const currentSessionKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeVoiceChannelId) {
      currentSessionKeyRef.current = null;
      isJoiningChannelRef.current = null;
      setSessionReadyKey(null);
      setVoiceConnectionState("idle");
      return;
    }
    setVoiceConnectionState("connecting");
    const api = window.electronAPI;
    if (!api) return;

    const sessionKey = `${serverId || ""}:${activeVoiceChannelId}`;
    if (isJoiningChannelRef.current === sessionKey) return;

    let cancelled = false;

    (async () => {
      try {
        isJoiningChannelRef.current = sessionKey;
        setSessionReadyKey(null);

        if (
          inVoice ||
          managerRef.current ||
          (currentSessionKeyRef.current && currentSessionKeyRef.current !== sessionKey)
        ) {
          managerRef.current?.destroy();
          managerRef.current = null;
          managerSessionKeyRef.current = null;
          window.voiceManager = undefined;
          await api.leaveVoice();
        }

        if (!cancelled) {
          const res = await api.joinVoice(activeVoiceChannelId, {
            muted: mutedRef.current,
            deafened: deafenedRef.current,
            roomCode: serverId,
          });
          if (res?.error) {
            console.warn("[Voice Connection] Could not join voice:", res.error);
            setError(res.error);
            return;
          }

          currentSessionKeyRef.current = sessionKey;
          notificationManager.trigger("LOCAL_JOIN_VOICE");
          triggerVoiceFlame(serverId);

          await refreshState();
          if (!cancelled) {
            setSessionReadyKey(sessionKey);
          }
        }
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (isJoiningChannelRef.current === sessionKey) {
          isJoiningChannelRef.current = null;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeVoiceChannelId, serverId]);

  useEffect(() => {
    const handleSpeakingChange = (e: Event) => {
      const { peerId, isSpeaking, volumeLevel } = (
        e as CustomEvent<{ peerId?: string; isSpeaking?: boolean; volumeLevel?: number }>
      ).detail || {};

      if (peerId === "self" || peerId === localPeerId) {
        if (isSpeaking) {
          triggerVoiceFlame();
        }
        window.electronAPI?.sendSpeakingState?.(
          isSpeaking,
          Math.round(volumeLevel || 0),
        );

        const boolSpeaking = Boolean(isSpeaking);
        useVoiceStore.getState().setPeerSpeaking("self", boolSpeaking, volumeLevel);
        if (localPeerId) {
          useVoiceStore.getState().setPeerSpeaking(localPeerId, boolSpeaking, volumeLevel);
        }
        setMembers((prev) => {
          const selfMember = prev.find((m) => m.isSelf);
          if (!selfMember || Boolean(selfMember.isSpeaking) === boolSpeaking) {
            return prev;
          }
          return prev.map((m) =>
            m.isSelf ? { ...m, isSpeaking: boolSpeaking } : m,
          );
        });
      }
    };

    window.addEventListener("peer-speaking-change", handleSpeakingChange);
    return () => {
      window.removeEventListener("peer-speaking-change", handleSpeakingChange);
    };
  }, [localPeerId]);

  const lastVideoUpdateRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const handleVideoReady = (e: Event) => {
      const { peerId, stream } = (
        e as CustomEvent<{ peerId?: string; stream?: MediaStream | null }>
      ).detail || {};
      if (!peerId) return;
      const now = Date.now();
      const prevTime = lastVideoUpdateRef.current.get(peerId) || 0;
      if (stream && now - prevTime < 200) {
        return;
      }
      lastVideoUpdateRef.current.set(peerId, now);

      if (stream) {
        console.log(
          `[WebRTC] Video track detected and ready for peer: ${peerId}`,
        );
      }

      setMembers((prev) =>
        prev.map((m) =>
          m.peerId === peerId || m.id === peerId
            ? { ...m, _videoTrigger: now } 
            : m,
        ),
      );
    };

    window.addEventListener("peer-video-update", handleVideoReady);

    return () => {
      window.removeEventListener("peer-video-update", handleVideoReady);
    };
  }, []);

  const reclaimMicrophoneAccess = useCallback(async () => {
    if (!managerRef.current || !inVoice) return;
    console.log("[Voice Hardware] Forzando re-adquisición y reclamo de micrófono...");

    try {
      const success = await managerRef.current.reclaimMicrophone();
      if (success) {
        setMicHardwareError(false);
        setMicErrorMessage(null);
        notificationManager.showToast(
          t("voice.micReclaimedTitle", "Micrófono Restablecido"),
          t("voice.micReclaimedDesc", "Se ha reactivado la captura de micrófono."),
          "success"
        );
      } else {
        const errDesc = managerRef.current.micErrorMessage || t("voice.micRetryFailed", "No se pudo acceder al micrófono aún.");
        const isPermissionError =
          managerRef.current?.micErrorName === "NotAllowedError" ||
          managerRef.current?.micErrorName === "PermissionDeniedError";
        setMicHardwareError(true);
        setMicErrorMessage(errDesc);
        notificationManager.showToast(
          t("voice.listenOnlyNotice", "Solo escuchar (Mic ocupado)"),
          errDesc,
          "warning",
          9000,
          {
            type: "open_os_audio_settings",
            section: isPermissionError ? "privacy-mic" : "sound",
          }
        );
      }
    } catch (err) {
      console.error("[Voice Hardware] Error al reclamar micrófono:", err);
    }
  }, [inVoice, t]);

  const forceVoiceReconnect = useCallback(() => {
    const manager = managerRef.current;
    if (!manager || !inVoice) return;
    console.log("[Voice] Forzando reconexión ICE con todos los pares...");
    setVoiceConnectionState("reconnecting");
    manager.forceIceRestart?.();
    if (voiceChannelId) {
      syncPeerConnections(manager, voiceChannelId).catch(console.error);
    }
  }, [inVoice, voiceChannelId, syncPeerConnections]);

  return useMemo(
    () => ({
      inVoice,
      voiceChannelId,
      muted,
      deafened,
      isStreaming,
      members,
      error,
      micHardwareError,
      micErrorMessage,
      voiceConnectionState,
      leaveVoice,
      toggleMute,
      toggleDeafen,
      getPeerVolume,
      setPeerVolume,
      getRemoteStream,
      setLocalVideoStream,
      setIsStreaming,
      reclaimMicrophoneAccess,
      forceVoiceReconnect,
      managerRef,
      networkTopology,
      sfuHostId,
      localPeerId,
      alwaysRelay,
    }),
    [
      inVoice,
      voiceChannelId,
      muted,
      deafened,
      isStreaming,
      members,
      error,
      micHardwareError,
      micErrorMessage,
      voiceConnectionState,
      leaveVoice,
      toggleMute,
      toggleDeafen,
      getPeerVolume,
      setPeerVolume,
      getRemoteStream,
      setLocalVideoStream,
      setIsStreaming,
      reclaimMicrophoneAccess,
      forceVoiceReconnect,
      networkTopology,
      sfuHostId,
      localPeerId,
      alwaysRelay,
    ]
  );
}

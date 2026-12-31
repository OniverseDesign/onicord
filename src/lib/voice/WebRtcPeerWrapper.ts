/**
 * WebRtcPeerWrapper.ts
 * Native RTCPeerConnection wrapper implementing W3C Perfect Negotiation,
 * ICE batching, and LAN mDNS candidate rewriting.
 */

import { getAdaptiveAudioBitrate } from "./VoiceBitrateAdapter";

type PeerEventHandler = (...args: unknown[]) => void;

export interface SignalPayload {
  type?: RTCSdpType | "ice-batch";
  sdp?: string;
  candidate?: string | RTCIceCandidateInit | null;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
  candidates?: Array<string | RTCIceCandidateInit | null | undefined>;
}

export interface CreateNativePeerOptions {
  localPeerId?: string | null;
  remotePeerId: string;
  initiator?: boolean;
  iceServers: RTCIceServer[];
  iceTransportPolicy?: RTCIceTransportPolicy;
  isLan?: boolean;
  peerCount?: number;
  lanPeerIPs?: Map<string, string[]> | null;
  sameHostPeers?: Set<string> | null;
  getLanPeerIPs?: (() => Map<string, string[]> | null | undefined) | null;
  getSameHostPeers?: (() => Set<string> | null | undefined) | null;
  onRemoteVideoUpdate?: (peerId: string, stream: MediaStream | null) => void;
}

export interface NativePeerWrapper {
  _pc: RTCPeerConnection;
  peerCount: number;
  isGameMode?: boolean;
  readonly connected: boolean;
  readonly destroyed: boolean;
  on: (event: string, handler: PeerEventHandler) => NativePeerWrapper;
  removeAllListeners: () => void;
  signal: (data: SignalPayload | null | undefined) => void;
  _rewriteRemoteSdp: (sdpObj: RTCSessionDescriptionInit) => RTCSessionDescriptionInit;
  _rewriteRemoteCandidate: (candObj: string | RTCIceCandidateInit | SignalPayload | null | undefined) => RTCIceCandidateInit[];
  _transformSdp: (sessionDesc: RTCSessionDescriptionInit) => RTCSessionDescription;
  addTrack: (track: MediaStreamTrack | null | undefined, stream: MediaStream) => RTCRtpSender | null;
  removeTrack: (track: MediaStreamTrack | "video" | null | undefined, stream?: MediaStream) => void;
  replaceTrack: (oldTrack: MediaStreamTrack | null | undefined, newTrack: MediaStreamTrack | null, stream?: MediaStream) => void;
  destroy: () => void;
}

export function createNativePeer({
  localPeerId,
  remotePeerId,
  initiator,
  iceServers,
  iceTransportPolicy = "all",
  isLan = false,
  peerCount = 2,
  lanPeerIPs,
  sameHostPeers = null,
  getLanPeerIPs = null,
  getSameHostPeers = null,
  onRemoteVideoUpdate,
}: CreateNativePeerOptions): NativePeerWrapper {
  const effectivePolicy: RTCIceTransportPolicy = iceTransportPolicy === "relay" ? "relay" : "all";
  const resolveLanPeerIPs = () => (typeof getLanPeerIPs === "function" ? getLanPeerIPs() : lanPeerIPs);
  const resolveSameHostPeers = () => (typeof getSameHostPeers === "function" ? getSameHostPeers() : sameHostPeers);
  const isLanRewriteEnabled = () =>
    effectivePolicy !== "relay" &&
    (Boolean(isLan) || (resolveLanPeerIPs()?.get(remotePeerId) || []).length > 0);
  const pc = new RTCPeerConnection({ iceServers, iceTransportPolicy: effectivePolicy });
  const listeners: Record<string, PeerEventHandler[]> = {};
  let destroyed = false;
  let makingOffer = false;
  let ignoreOffer = false;
  let isRemoteDescriptionSet = false;
  const remoteCandidateQueue: RTCIceCandidate[] = [];
  let hasConnected = false;
  let signalQueue: Promise<void> = Promise.resolve();
  let negotiationAllowed = Boolean(initiator);
  let skippedNegotiation = false;
  let iceDisconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // Deterministic politeness: peer with higher lexicographical ID is polite and yields on offer collisions
  const isPolite = localPeerId ? localPeerId > remotePeerId : !initiator;

  const emit = (event: string, ...args: unknown[]) => {
    if (!listeners[event]) return;
    for (const handler of listeners[event]) {
      try {
        handler(...args);
      } catch (e) {
        console.error(`[WebRTC peer] Error in '${event}' handler:`, e);
      }
    }
  };

  const wrapper: NativePeerWrapper = {
    _pc: pc,
    peerCount,
    get connected() {
      return !destroyed && pc.connectionState === "connected";
    },
    get destroyed() {
      return destroyed;
    },

    on(event, handler) {
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(handler);
      return wrapper;
    },

    removeAllListeners() {
      for (const key of Object.keys(listeners)) {
        listeners[key] = [];
      }
    },

    signal(data) {
      if (destroyed || !data) return;
      signalQueue = signalQueue
        .then(async () => {
          if (destroyed) return;
          await handleSignal(data);
        })
        .catch((err: unknown) => {
          console.error(
            `[WebRTC] signal() processing error from ${remotePeerId}:`,
            err instanceof Error ? err.message : String(err),
          );
        });
    },

    _rewriteRemoteSdp(sdpObj) {
      if (!sdpObj || !sdpObj.sdp) return sdpObj;
      if (!isLanRewriteEnabled()) return sdpObj;
      const ips = (resolveLanPeerIPs()?.get(remotePeerId) || []).filter(Boolean);
      const ipv4 = ips.find((ip) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip));
      if (!ipv4) return sdpObj;

      let newSdp = sdpObj.sdp;
      const mdnsRegex = /[a-zA-Z0-9-]+\.local/gi;
      if (mdnsRegex.test(newSdp)) {
        newSdp = newSdp.replace(mdnsRegex, ipv4);
        console.log(
          `[WebRTC LAN SDP Rewriter] Swapped mDNS hostnames in remote SDP with IP: ${ipv4} for peer ${remotePeerId}`,
        );
      }
      return { type: sdpObj.type, sdp: newSdp };
    },

    _rewriteRemoteCandidate(candObj) {
      if (!candObj) return [];
      let candidateStr = "";
      let sdpMid: string | undefined = typeof candObj === "string" ? undefined : (candObj.sdpMid ?? undefined);
      let sdpMLineIndex: number | undefined =
        typeof candObj === "string" ? undefined : (candObj.sdpMLineIndex ?? undefined);
      const usernameFragment: string | undefined =
        typeof candObj === "string" ? undefined : (candObj.usernameFragment ?? undefined);

      if (typeof candObj === "string") {
        candidateStr = candObj;
      } else if (typeof candObj.candidate === "string") {
        candidateStr = candObj.candidate;
      } else if (candObj.candidate && typeof candObj.candidate.candidate === "string") {
        candidateStr = candObj.candidate.candidate;
        sdpMid = candObj.candidate.sdpMid ?? sdpMid;
        sdpMLineIndex = candObj.candidate.sdpMLineIndex ?? sdpMLineIndex;
      }

      if (!candidateStr) {
        return [typeof candObj === "string" ? { candidate: candObj } : (candObj as RTCIceCandidateInit)];
      }

      const baseCandidate: RTCIceCandidateInit = {
        candidate: candidateStr,
        sdpMid,
        sdpMLineIndex,
        usernameFragment,
      };

      if (!isLanRewriteEnabled()) {
        return [baseCandidate];
      }

      const ips = (resolveLanPeerIPs()?.get(remotePeerId) || []).filter(Boolean);
      const mdnsRegex = /[a-zA-Z0-9-]+\.local/gi;

      if (!mdnsRegex.test(candidateStr)) {
        return [baseCandidate];
      }

      const targetIPs = resolveSameHostPeers()?.has(remotePeerId)
        ? [...new Set([...ips, "127.0.0.1"])]
        : [...new Set(ips)];
      if (targetIPs.length === 0) {
        return [baseCandidate];
      }

      const results: RTCIceCandidateInit[] = [baseCandidate];
      for (const ip of targetIPs) {
        const rewrittenStr = candidateStr.replace(mdnsRegex, ip);
        results.push({
          ...baseCandidate,
          candidate: rewrittenStr,
        });
      }
      return results;
    },

    _transformSdp(sessionDesc) {
      return new RTCSessionDescription({ type: sessionDesc.type!, sdp: sessionDesc.sdp });
    },

    addTrack(track, stream) {
      if (destroyed || !track) return null;
      try {
        const senders = pc.getSenders();
        const alreadyExists = senders.some((s) => s.track === track);
        if (alreadyExists) return null;
        return pc.addTrack(track, stream);
      } catch (err: unknown) {
        console.warn(
          `[WebRTC] addTrack error for ${remotePeerId}:`,
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    },

    removeTrack(track, _stream) {
      if (destroyed) return;
      try {
        const senders = pc.getSenders();
        const sender = senders.find(
          (s) =>
            s.track === track ||
            (track && typeof track !== "string" && s.track?.id === track.id) ||
            (track === "video" && s.track?.kind === "video"),
        );
        if (sender) pc.removeTrack(sender);
      } catch (err: unknown) {
        console.warn(
          `[WebRTC] removeTrack error for ${remotePeerId}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    },

    replaceTrack(oldTrack, newTrack, _stream) {
      if (destroyed) return;
      try {
        const senders = pc.getSenders();
        const sender = senders.find((s) => s.track === oldTrack);
        if (sender) sender.replaceTrack(newTrack);
      } catch (err: unknown) {
        console.warn(
          `[WebRTC] replaceTrack error for ${remotePeerId}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (iceBatchTimer) {
        clearTimeout(iceBatchTimer);
        iceBatchTimer = null;
      }
      if (gatheringTimeout) {
        clearTimeout(gatheringTimeout);
        gatheringTimeout = null;
      }
      if (iceDisconnectTimer) {
        clearTimeout(iceDisconnectTimer);
        iceDisconnectTimer = null;
      }
      try {
        pc.close();
      } catch {}
    },
  };

  // Bind the SDP transform method onto the wrapper for use in signal()
  wrapper.peerCount = peerCount;
  wrapper._transformSdp = (sessionDesc) => {
    if (!sessionDesc?.sdp) return new RTCSessionDescription({ type: sessionDesc.type!, sdp: sessionDesc.sdp });
    let sdp = sessionDesc.sdp;
    const isGame = Boolean(wrapper.isGameMode);
    const currentPeerCount = wrapper.peerCount || 2;
    const audioPolicy = getAdaptiveAudioBitrate(currentPeerCount, {
      isGame,
      isLan,
    });
    const targetBitrate = audioPolicy.bitrate;
    const targetLabel = audioPolicy.label;
    const stereoParams = audioPolicy.stereo ? "stereo=1;sprop-stereo=1" : "stereo=0";
    const dtxParam = `usedtx=${audioPolicy.dtx}`;

    const opusMatch = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000/i);
    if (opusMatch) {
      const pt = opusMatch[1];
      const fmtpRegex = new RegExp(`a=fmtp:${pt}\\s+(.*)`, "g");
      if (sdp.match(fmtpRegex)) {
        sdp = sdp.replace(
          fmtpRegex,
          `a=fmtp:${pt} $1;${dtxParam};maxaveragebitrate=${targetBitrate};${stereoParams}`,
        );
      } else {
        const rtpmapRegex = new RegExp(
          `(a=rtpmap:${pt}\\s+opus/48000(?:/2)?)`,
          "gi",
        );
        sdp = sdp.replace(
          rtpmapRegex,
          `$1\r\na=fmtp:${pt} ${dtxParam};maxaveragebitrate=${targetBitrate};${stereoParams}`,
        );
      }
      console.log(
        `[WebRTC SDP] Opus bitrate set to ${targetBitrate}bps (${targetLabel} mode, DTX=${audioPolicy.dtx}) for ${remotePeerId}`,
      );
    }
    return new RTCSessionDescription({ type: sessionDesc.type!, sdp });
  };

  // — ICE candidate gathering with debounced batching —
  let iceCandidateQueue: RTCIceCandidateInit[] = [];
  let iceBatchTimer: ReturnType<typeof setTimeout> | null = null;
  let gatheringTimeout: ReturnType<typeof setTimeout> | null = null;

  pc.onicecandidate = ({ candidate }) => {
    if (candidate) {
      const candObj = candidate.toJSON
        ? candidate.toJSON()
        : {
            candidate: candidate.candidate,
            sdpMid: candidate.sdpMid,
            sdpMLineIndex: candidate.sdpMLineIndex,
            usernameFragment: candidate.usernameFragment,
          };
      iceCandidateQueue.push(candObj);
      if (!iceBatchTimer) {
        iceBatchTimer = setTimeout(() => {
          if (iceCandidateQueue.length > 0) {
            emit("signal", {
              type: "ice-batch",
              candidates: [...iceCandidateQueue],
            });
            iceCandidateQueue = [];
          }
          iceBatchTimer = null;
        }, 80);
      }
    }
  };

  pc.onicegatheringstatechange = () => {
    console.log(
      `[WebRTC] ICE gathering state with ${remotePeerId}: ${pc.iceGatheringState}`,
    );
    if (pc.iceGatheringState === "gathering" && !gatheringTimeout) {
      gatheringTimeout = setTimeout(() => {
        gatheringTimeout = null;
        if (pc.iceGatheringState === "gathering") {
          console.warn(
            `[WebRTC] ICE gathering timeout (10s) for ${remotePeerId}. Proceeding with available candidates.`,
          );
          emit("signal", { candidate: null });
        }
      }, 10000);
    } else if (pc.iceGatheringState === "complete") {
      if (gatheringTimeout) {
        clearTimeout(gatheringTimeout);
        gatheringTimeout = null;
      }
      if (iceDisconnectTimer) {
        clearTimeout(iceDisconnectTimer);
        iceDisconnectTimer = null;
      }
    }
  };

  pc.oniceconnectionstatechange = () => {
    console.log(
      `[WebRTC] ICE connection state with ${remotePeerId}: ${pc.iceConnectionState}`,
    );
    if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
      negotiationAllowed = true;
      if (iceDisconnectTimer) {
        clearTimeout(iceDisconnectTimer);
        iceDisconnectTimer = null;
      }
    }
    if (pc.iceConnectionState === "failed") {
      if (iceDisconnectTimer) {
        clearTimeout(iceDisconnectTimer);
        iceDisconnectTimer = null;
      }
      console.warn(
        `[WebRTC] ICE failed for ${remotePeerId}, triggering restart...`,
      );
      try {
        negotiationAllowed = true;
        pc.restartIce();
      } catch {}
    } else if (pc.iceConnectionState === "disconnected") {
      console.warn(`[WebRTC] ICE disconnected for ${remotePeerId}`);
      if (!iceDisconnectTimer) {
        iceDisconnectTimer = setTimeout(() => {
          iceDisconnectTimer = null;
          if (!destroyed && pc.iceConnectionState === "disconnected") {
            console.warn(`[WebRTC] ICE stuck in disconnected for ${remotePeerId}, triggering restartIce...`);
            try {
              negotiationAllowed = true;
              pc.restartIce?.();
            } catch {}
          }
        }, 4000);
      }
    }
  };

  // — Connection state —
  pc.onconnectionstatechange = () => {
    console.log(
      `[WebRTC] Connection state with ${remotePeerId}: ${pc.connectionState}`,
    );
    emit("connection-state", pc.connectionState);
    if (pc.connectionState === "connected") {
      negotiationAllowed = true;
      if (!hasConnected) {
        hasConnected = true;
        emit("connect");
      }
      const hasUnnegotiatedTracks = pc.getTransceivers().some(
        (t) => t.mid === null && t.sender.track,
      );
      if (skippedNegotiation || hasUnnegotiatedTracks) {
        console.log(`[WebRTC] Renegociacion diferida ejecutada al conectar con ${remotePeerId}`);
        skippedNegotiation = false;
        queueMicrotask(() => {
          makeOffer();
        });
      }
    } else if (
      pc.connectionState === "failed" ||
      pc.connectionState === "closed"
    ) {
      if (!destroyed) {
        emit("close");
      }
    }
  };

  // — Remote tracks / streams —
  pc.ontrack = ({ track, streams }) => {
    const allReceiverTracks = pc
      .getReceivers()
      .map((r) => r.track)
      .filter(Boolean);
    const remoteStream = streams[0] || new MediaStream(allReceiverTracks);

    const notifyVideoUpdate = (targetStream: MediaStream | null) => {
      if (track.kind === "video") {
        onRemoteVideoUpdate?.(remotePeerId, targetStream || null);
        window.dispatchEvent(
          new CustomEvent("peer-video-update", {
            detail: { peerId: remotePeerId, stream: targetStream || null },
          }),
        );
      }
    };

    track.onunmute = () => {
      console.log(
        `[WebRTC] Track unmuted from ${remotePeerId}: ${track.kind}`,
      );
      notifyVideoUpdate(remoteStream);
      emit("track-unmuted", track, remoteStream);
    };

    track.onended = () => {
      console.log(
        `[WebRTC] Track ended from ${remotePeerId}: ${track.kind}`,
      );
      notifyVideoUpdate(null);
      emit("track-ended", track, remoteStream);
    };

    emit("track", track, remoteStream);
    emit("stream", remoteStream);
  };

  async function handleSignal(data: SignalPayload): Promise<void> {
    if (destroyed || !data) return;

    if (data.type === "offer") {
      const offerCollision = makingOffer || pc.signalingState !== "stable";
      ignoreOffer = !isPolite && offerCollision;

      if (ignoreOffer) {
        console.warn(`[WebRTC] Offer collision with ${remotePeerId} - ignoring as impolite peer`);
        return;
      }

      if (offerCollision && pc.signalingState !== "stable") {
        console.log(`[WebRTC] Offer collision with ${remotePeerId} - applying rollback as polite peer`);
        try {
          await pc.setLocalDescription({ type: "rollback" });
        } catch {
          // Benign rollback error if state already rolled back
        }
      }

      const prevRemoteDescSet = isRemoteDescriptionSet;
      isRemoteDescriptionSet = false;
      const remoteSdp = wrapper._rewriteRemoteSdp({ type: "offer", sdp: data.sdp });
      let appliedRemote = false;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(remoteSdp as RTCSessionDescriptionInit));
        appliedRemote = true;
      } finally {
        isRemoteDescriptionSet = appliedRemote ? true : prevRemoteDescSet;
      }

      while (remoteCandidateQueue.length > 0) {
        const cand = remoteCandidateQueue.shift();
        await pc.addIceCandidate(cand).catch(() => {});
      }

      if (pc.signalingState !== "have-remote-offer") {
        console.warn(
          `[WebRTC] Unexpected signaling state (${pc.signalingState}) after setRemoteDescription from ${remotePeerId}`,
        );
        return;
      }

      const answer = await pc.createAnswer();
      const sdp = wrapper._transformSdp(answer);
      await pc.setLocalDescription(sdp);

      const localDesc = {
        type: pc.localDescription!.type,
        sdp: pc.localDescription!.sdp,
      };
      emit("signal", localDesc);

      if (skippedNegotiation && negotiationAllowed && !destroyed && (pc.signalingState as RTCSignalingState) === "stable") {
        skippedNegotiation = false;
        queueMicrotask(() => makeOffer());
      }
    } else if (data.type === "answer") {
      if (pc.signalingState !== "have-local-offer") {
        console.warn(
          `[WebRTC] Received answer in unexpected state (${pc.signalingState}) from ${remotePeerId}`,
        );
        return;
      }
      const prevRemoteDescSet = isRemoteDescriptionSet;
      isRemoteDescriptionSet = false;
      const remoteSdp = wrapper._rewriteRemoteSdp({ type: "answer", sdp: data.sdp });
      let appliedRemote = false;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(remoteSdp as RTCSessionDescriptionInit));
        appliedRemote = true;
      } finally {
        isRemoteDescriptionSet = appliedRemote ? true : prevRemoteDescSet;
      }

      while (remoteCandidateQueue.length > 0) {
        const cand = remoteCandidateQueue.shift();
        await pc.addIceCandidate(cand).catch(() => {});
      }

      if (skippedNegotiation && negotiationAllowed && !destroyed && (pc.signalingState as RTCSignalingState) === "stable") {
        skippedNegotiation = false;
        queueMicrotask(() => makeOffer());
      }
    } else if (data.type === "ice-batch" && Array.isArray(data.candidates)) {
      if (ignoreOffer) return;
      for (const cand of data.candidates) {
        if (!cand) continue;
        try {
          const candidates = wrapper._rewriteRemoteCandidate(cand);
          for (const c of candidates) {
            const rtcCand = new RTCIceCandidate(c);
            if (!isRemoteDescriptionSet) {
              remoteCandidateQueue.push(rtcCand);
            } else {
              await pc.addIceCandidate(rtcCand);
            }
          }
        } catch {
          // Benign ICE candidate timing
        }
      }
    } else if (data.candidate) {
      if (ignoreOffer) return;
      try {
        const candidates = wrapper._rewriteRemoteCandidate(data);
        for (const cand of candidates) {
          const rtcCand = new RTCIceCandidate(cand);
          if (!isRemoteDescriptionSet) {
            remoteCandidateQueue.push(rtcCand);
          } else {
            await pc.addIceCandidate(rtcCand);
          }
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        if (!msg?.includes("ICE")) {
          console.warn(
            `[WebRTC] addIceCandidate error for ${remotePeerId}:`,
            msg,
          );
        }
      }
    }
  }

  // — W3C Perfect Negotiation offer generator —
  async function makeOffer(): Promise<void> {
    if (!negotiationAllowed) {
      skippedNegotiation = true;
      return;
    }
    if (makingOffer || pc.signalingState !== "stable") {
      skippedNegotiation = true;
      return;
    }
    try {
      makingOffer = true;
      const rawOffer = await pc.createOffer();
      if (pc.signalingState !== "stable") {
        skippedNegotiation = true;
        return;
      }
      const offer = wrapper._transformSdp(rawOffer);
      if (pc.signalingState !== "stable") {
        skippedNegotiation = true;
        return;
      }
      await pc.setLocalDescription(offer);
      const localDesc = {
        type: pc.localDescription!.type,
        sdp: pc.localDescription!.sdp,
      };
      emit("signal", localDesc);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg?.includes("wrong state") ||
        msg?.includes("have-remote-offer")
      ) {
        skippedNegotiation = true;
        console.warn(
          `[WebRTC] Negotiation glare absorbed gracefully for ${remotePeerId}: ${msg}`,
        );
      } else {
        console.error(
          `[WebRTC] onnegotiationneeded offer error for ${remotePeerId}:`,
          msg,
        );
        emit("error", err);
      }
    } finally {
      makingOffer = false;
      if (skippedNegotiation && negotiationAllowed && !destroyed && pc.signalingState === "stable") {
        skippedNegotiation = false;
        queueMicrotask(() => makeOffer());
      }
    }
  }

  pc.onnegotiationneeded = () => {
    makeOffer();
  };

  return wrapper;
}

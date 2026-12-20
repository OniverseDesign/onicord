const os = require("os");
const { encodeMessage, getLocalIPs, isSameSubnet, safeWriteSocket } = require("./p2pService.cjs");

class VoiceService {
  constructor(p2pService) {
    this.p2p = p2pService;
    this.localVoice = null;
    this.initialMuted = false;
    this.initialDeafened = false;
    this.networkTopology = "mesh";
    this.currentSfuHostId = null;
    this._pendingSignals = new Map();
    this.activeFollowSession = null; // { sessionId, ephemeralChannelId, originChannelId, participantPeerIds: Set<string> }
  }

  setActiveFollowSession(session) {
    if (!session) {
      this.activeFollowSession = null;
      return;
    }
    this.activeFollowSession = {
      sessionId: session.sessionId,
      ephemeralChannelId: session.ephemeralChannelId,
      originChannelId: session.originChannelId || null,
      participantPeerIds: new Set(Array.isArray(session.participantPeerIds) ? session.participantPeerIds : []),
    };
  }

  _isFollowChannel(channelId) {
    return typeof channelId === "string" && channelId.startsWith("follow:");
  }

  getVoiceSnapshot(profile) {
    const localId = this.p2p._resolveLocalPeerId();
    const localUserId = profile?.id || this.p2p?.profile?.id || null;
    const members = [];
    if (this.localVoice?.channelId) {
      members.push({
        id: localUserId || localId,
        userId: localUserId,
        peerId: localId,
        channelId: this.localVoice.channelId,
        roomCode: this.localVoice.roomCode || null,
        nickname: profile?.nickname ?? "You",
        avatar: profile?.avatar ?? null,
        muted: Boolean(this.localVoice.muted),
        deafened: Boolean(this.localVoice.deafened),
        isSelf: true,
        isStreaming: Boolean(this.localVoice.isStreaming),
        audioStreamId: this.localVoice.audioStreamId || null,
        videoStreamId: this.localVoice.videoStreamId || null,
        sfuScore: this.localVoice.sfuScore || 0,
        ping: 0,
        bandwidth: this.localVoice.bandwidth || 0,
        connectionType: null, // Self has no remote connection type
        joinedAt: this.localVoice.joinedAt || Date.now(),
      });
    }
    const alwaysRelay = Boolean(this.p2p?.profile?.general?.alwaysRelayVoice);
    for (const p of this.p2p.peers.values()) {
      if (p.voiceState?.channelId) {
        // Hide ephemeral follow channels from non-participants
        if (this._isFollowChannel(p.voiceState.channelId)) {
          const localCh = this.localVoice?.channelId;
          if (localCh !== p.voiceState.channelId) {
            continue;
          }
        }
        const peerId = p.id;
        const isVerifiedLan = alwaysRelay
          ? false
          : (typeof this.p2p.isVerifiedLan === "function" ? this.p2p.isVerifiedLan(p.id) : false);
        const matchedLanIPs = !alwaysRelay && typeof this.p2p.getMatchingLanIPs === "function"
          ? this.p2p.getMatchingLanIPs(p.id)
          : (isVerifiedLan ? (p.localIPs || []) : []);
        const isSameHost = !alwaysRelay && typeof this.p2p.isSameHostPeer === "function"
          ? this.p2p.isSameHostPeer(p.id)
          : false;
        members.push({
          id: p?.userId || p?.profile?.id || peerId,
          userId: p?.userId || p?.profile?.id || null,
          peerId,
          channelId: p.voiceState.channelId,
          roomCode: p.voiceState.roomCode || null,
          nickname: p.nickname,
          avatar: p.avatar,
          muted: Boolean(p.voiceState.muted),
          deafened: Boolean(p.voiceState.deafened),
          isSelf: false,
          isStreaming: Boolean(p.voiceState.isStreaming),
          audioStreamId: p.voiceState.audioStreamId || null,
          videoStreamId: p.voiceState.videoStreamId || null,
          sfuScore: p.voiceState.sfuScore || 0,
          ping: p.ping !== undefined ? Math.round(p.ping) : 999,
          bandwidth: p.voiceState.bandwidth || 0,
          connectionType: this.p2p.getConnectionType(p.id),
          isVerifiedLan,
          isSameHost,
          localIPs: matchedLanIPs,
          lanIPs: matchedLanIPs,
          joinedAt: p.voiceState.joinedAt || Date.now(),
        });
      }
    }
    return {
      localPeerId: localId,
      members,
      networkTopology: this.networkTopology || "mesh",
      sfuHostId: this.currentSfuHostId || null,
      selfMuted: this.localVoice ? Boolean(this.localVoice.muted) : Boolean(this.initialMuted),
      selfDeafened: this.localVoice ? Boolean(this.localVoice.deafened) : Boolean(this.initialDeafened),
    };
  }

  _broadcastLocalVoiceState(profile, targetRoomOverride = null) {
    const localId = this.p2p._resolveLocalPeerId();
    if (!localId) return;
    const targetRoom = targetRoomOverride || this.localVoice?.roomCode || this.p2p.roomCode || null;
    const realChannelId = this.localVoice?.channelId ?? null;
    const basePayload = {
      peerId: localId,
      roomCode: targetRoom,
      muted: Boolean(this.localVoice?.muted),
      deafened: Boolean(this.localVoice?.deafened),
      nickname: profile?.nickname,
      avatar: profile?.avatar,
      isStreaming: Boolean(this.localVoice?.isStreaming),
      audioStreamId: this.localVoice?.audioStreamId ?? null,
      videoStreamId: this.localVoice?.videoStreamId ?? null,
      sfuScore: this.localVoice?.sfuScore ?? 0,
      bandwidth: this.localVoice?.bandwidth ?? 0,
      joinedAt: this.localVoice?.joinedAt ?? null,
    };

    // Strict invisibility for ephemeral follow channels:
    // non-participants only see channelId: null (as if the user left voice),
    // while authorized follow participants receive the real follow:<uuid> channelId.
    if (this._isFollowChannel(realChannelId)) {
      const allowedPeers = this.activeFollowSession?.participantPeerIds || new Set();
      for (const peer of this.p2p.peers.values()) {
        if (!peer?.id || peer.id === localId) continue;
        const visibleChannelId = allowedPeers.has(peer.id) ? realChannelId : null;
        if (typeof this.p2p._sendToPeer === "function") {
          this.p2p._sendToPeer(peer.id, "voice-state", {
            ...basePayload,
            channelId: visibleChannelId,
          }, targetRoom);
        }
      }
      return;
    }

    this.p2p._broadcast("voice-state", {
      ...basePayload,
      channelId: realChannelId,
    }, targetRoom);
  }

  joinVoice(channelId, profile, emitVoiceState, options = {}) {
    if (!channelId) throw new Error("Invalid voice channel");
    const targetRoom = options.roomCode ? String(options.roomCode).trim().toUpperCase() : (this.p2p.roomCode || null);
    console.log(`\n[Voice Service] 🟢 ENTRANDO A CANAL DE VOZ: ${channelId} (Sala: ${targetRoom || "desconocida"})`);
    const isMuted = options.muted !== undefined ? Boolean(options.muted) : Boolean(this.initialMuted);
    const isDeafened = options.deafened !== undefined ? Boolean(options.deafened) : Boolean(this.initialDeafened);
    this.localVoice = {
      channelId,
      roomCode: targetRoom,
      muted: isDeafened || isMuted,
      deafened: isDeafened,
      joinedAt: Date.now(),
    };
    this.initialMuted = this.localVoice.muted;
    this.initialDeafened = this.localVoice.deafened;
    this._broadcastLocalVoiceState(profile, targetRoom);
    if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
  }

  leaveVoice(profile, emitVoiceState) {
    console.log(`\n[Voice Service] 🔴 SALIENDO DEL CANAL DE VOZ`);
    const prevRoom = this.localVoice?.roomCode || this.p2p.roomCode || null;
    if (this.localVoice) {
      this.initialMuted = Boolean(this.localVoice.muted);
      this.initialDeafened = Boolean(this.localVoice.deafened);
    }
    this.localVoice = null;
    this.networkTopology = "mesh";
    this.currentSfuHostId = null;
    this._pendingSignals.clear();
    this._broadcastLocalVoiceState(profile, prevRoom);
    if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
  }

  setVoiceMuted(muted, profile, emitVoiceState) {
    this.initialMuted = Boolean(muted);
    if (!this.localVoice) {
      if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
      return;
    }
    this.localVoice.muted = Boolean(muted);
    this._broadcastLocalVoiceState(profile);
    if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
  }

  setVoiceDeafened(deafened, profile, emitVoiceState) {
    this.initialDeafened = Boolean(deafened);
    if (deafened) this.initialMuted = true;
    if (!this.localVoice) {
      if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
      return;
    }
    this.localVoice.deafened = Boolean(deafened);
    if (deafened) this.localVoice.muted = true;
    this._broadcastLocalVoiceState(profile);
    if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
  }

  setStreamingState(isStreaming, profile, emitVoiceState) {
    if (!this.localVoice?.channelId) {
      console.warn("[VoiceService] Ignoring setStreamingState: not in an active voice channel.");
      return;
    }
    this.localVoice.isStreaming = Boolean(isStreaming);
    this._broadcastLocalVoiceState(profile);
    if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
  }

  relayVoiceSignal(toPeerId, channelId, signal) {
    const fromPeerId = this.p2p._resolveLocalPeerId();
    if (!fromPeerId || !toPeerId) return;
    const peer = this.p2p.peers.get(toPeerId);
    if (peer?.socket && !peer.socket.destroyed) {
      this._flushPendingSignals(toPeerId);
      this.p2p._sendToPeer(toPeerId, "webrtc-signal", {
        fromPeerId,
        channelId,
        signal,
      });
    } else {
      if (!this._pendingSignals.has(toPeerId)) {
        this._pendingSignals.set(toPeerId, []);
      }
      const queue = this._pendingSignals.get(toPeerId);
      if (queue.length < 50) {
        queue.push({ channelId, signal, timestamp: Date.now() });
        console.log(
          `[Voice Signal Queue] Señal encolada para ${toPeerId} (${queue.length} pendientes). Socket no disponible aún.`
        );
      }

      setTimeout(() => {
        const q = this._pendingSignals.get(toPeerId);
        if (q) {
          const now = Date.now();
          const filtered = q.filter((s) => now - s.timestamp < 15000);
          if (filtered.length === 0) {
            this._pendingSignals.delete(toPeerId);
          } else {
            this._pendingSignals.set(toPeerId, filtered);
          }
        }
      }, 15000);
    }
  }

  _flushPendingSignals(toPeerId) {
    const queue = this._pendingSignals.get(toPeerId);
    if (!queue || queue.length === 0) return;

    const fromPeerId = this.p2p._resolveLocalPeerId();
    if (!fromPeerId) return;

    const now = Date.now();
    let sent = 0;
    for (const { channelId, signal, timestamp } of queue) {
      if (now - timestamp < 15000) {
        this.p2p._sendToPeer(toPeerId, "webrtc-signal", {
          fromPeerId,
          channelId,
          signal,
        });
        sent++;
      }
    }

    this._pendingSignals.delete(toPeerId);
    if (sent > 0) {
      console.log(
        `[Voice Signal Queue] ✅ Dispatched ${sent} pending signals to ${toPeerId}`
      );
    }
  }

  /**
   * Claims SFU hosting duties for the local client.
   * Promotes the current node to be the central voice stream forwarder,
   * switching the network topology from mesh to SFU to conserve upload bandwidth.
   * 
   * @param {function} emitVoiceState - Callback to broadcast the updated state.
   * @returns {void}
   */
  claimVoiceHost(emitVoiceState) {
    const localId = this.p2p._resolveLocalPeerId();
    if (!localId) return;

    this.currentSfuHostId = localId;
    this.networkTopology = "sfu";
    console.log(`[SFU Service] Auto-promocionando mi PC a Servidor Central de Voz...`);

    this.p2p._broadcast("sfu-host-claim", { peerId: localId }, this.p2p.roomCode);

    global.mainWindow?.webContents.send("voice:sfu-migrated", {
      newHostId: localId,
      topology: "sfu",
    });

    if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
  }

  updateVoiceStreamIds(audioStreamId, videoStreamId, bandwidth, profile, emitVoiceState) {
    if (!this.localVoice) {
      return;
    }
    this.localVoice.audioStreamId = audioStreamId || null;
    this.localVoice.videoStreamId = videoStreamId || null;
    if (bandwidth !== undefined) {
      this.localVoice.bandwidth = Number(bandwidth);
    }
    this._recalculateLocalSfuScore();
    this._broadcastLocalVoiceState(profile);
    if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
  }

  _recalculateLocalSfuScore() {
    if (!this.localVoice) return;
    if (Boolean(this.p2p?.profile?.general?.alwaysRelayVoice)) {
      this.localVoice.sfuScore = -1000000;
      return;
    }
    const cpuCount = os.cpus()?.length || 2;
    const totalRamGb = Math.round(os.totalmem() / (1024 * 1024 * 1024)) || 8;
    const hwScore = (cpuCount * 2) + totalRamGb;

    let totalPing = 0;
    let peerCount = 0;
    const localChannelId = this.localVoice.channelId;

    let hasLanGatewayPeer = false;
    if (localChannelId) {
      for (const peer of this.p2p.peers.values()) {
        if (peer.voiceState?.channelId === localChannelId) {
          const pingVal = peer.averagePing !== undefined ? peer.averagePing : (peer.ping || 100);
          totalPing += pingVal;
          peerCount++;

          const peerIsLAN = typeof this.p2p.isVerifiedLan === "function" ? this.p2p.isVerifiedLan(peer.id) : false;

          if (peerIsLAN) {
            const peerIsSfuHost = this.currentSfuHostId === peer.id;
            const peerHasHigherScore = (peer.voiceState?.sfuScore || 0) > (hwScore * 1000);
            if (peerIsSfuHost || peerHasHigherScore) {
              hasLanGatewayPeer = true;
            }
          }
        }
      }
    }

    const avgPing = peerCount > 0 ? (totalPing / peerCount) : 0;
    const bandwidth = this.localVoice.bandwidth || 10;

    let baseScore = (hwScore * 1000) + (bandwidth * 10) - avgPing;
    if (hasLanGatewayPeer) {
      baseScore -= 5000; // Penalty to avoid election collisions on the same LAN
    }
    this.localVoice.sfuScore = Math.round(baseScore);
  }

  /**
   * Resets SFU state on voice disconnect (ping is handled by RoomManager's unified interval).
   */
  stopPingInterval() {
    this.networkTopology = "mesh";
    this.currentSfuHostId = null;
  }

  /**
   * Processes voice state updates broadcast by a specific remote peer.
   * Tracks mute/deafened options and media streams, and detects if the current
   * SFU Host left our voice channel, triggering automatic mesh fallback.
   * 
   * @param {string} fromPeerId - The unique network identifier of the remote peer.
   * @param {Object} payload - The updated voice status and streams payload.
   * @param {function} emitVoiceState - Callback to broadcast the change to local subscribers.
   * @returns {void}
   */
  handleVoiceState(fromPeerId, payload, emitVoiceState) {
    const peer = this.p2p.peers.get(fromPeerId);
    if (!peer) return;

    const voiceRoom = payload?.roomCode
      ? String(payload.roomCode).trim().toUpperCase()
      : null;

    if (!payload?.channelId) {
      delete peer.voiceState;
    } else {
      const peerRoomSet = this.p2p.peerRooms?.get(fromPeerId);
      if (voiceRoom && peerRoomSet && !peerRoomSet.has(voiceRoom)) {
        return;
      }
      peer.voiceState = {
        channelId: payload.channelId,
        roomCode: voiceRoom,
        muted: Boolean(payload.muted),
        deafened: Boolean(payload.deafened),
        isStreaming: Boolean(payload.isStreaming),
        audioStreamId: payload.audioStreamId || null,
        videoStreamId: payload.videoStreamId || null,
        sfuScore: payload.sfuScore || 0,
        bandwidth: payload.bandwidth || 0,
        joinedAt: payload.joinedAt || Date.now(),
      };
      if (payload.nickname) peer.nickname = payload.nickname;
      if (payload.avatar !== undefined) peer.avatar = payload.avatar;
    }

    if (this.currentSfuHostId === fromPeerId && (!payload?.channelId || payload.channelId !== this.localVoice?.channelId)) {
      console.log(`[SFU Service] El Host SFU (${fromPeerId}) dejó nuestro canal de voz. Revirtiendo a Malla (Mesh)...`);
      this.currentSfuHostId = null;
      this.networkTopology = "mesh";
      global.mainWindow?.webContents.send("voice:sfu-migrated", {
        newHostId: null,
        topology: "mesh",
      });
    }

    if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
  }

  handleSfuHostClaim(fromPeerId, payload) {
    if (!this.localVoice?.channelId) {
      console.warn(`[SFU Service] Rechazado sfu-host-claim de ${fromPeerId}: no estamos en un canal de voz.`);
      return false;
    }
    const localId = this.p2p._resolveLocalPeerId();
    const claimedHostId = payload?.peerId || fromPeerId;
    const activeRoom = this.localVoice.roomCode ? String(this.localVoice.roomCode).trim().toUpperCase() : null;

    if (claimedHostId !== localId) {
      const claimedPeer = this.p2p.peers.get(claimedHostId);
      if (!claimedPeer || claimedPeer.voiceState?.channelId !== this.localVoice.channelId) {
        console.warn(`[SFU Service] Rechazado sfu-host-claim para ${claimedHostId}: no pertenece al canal de voz activo (${this.localVoice.channelId}).`);
        return false;
      }
      const claimedRooms = this.p2p.peerRooms?.get(claimedHostId);
      if (activeRoom && claimedRooms && !claimedRooms.has(activeRoom)) {
        console.warn(`[SFU Service] Rechazado sfu-host-claim para ${claimedHostId}: el peer no pertenece a la sala ${activeRoom}.`);
        return false;
      }
    }

    const senderPeer = this.p2p.peers.get(fromPeerId);
    const senderRooms = this.p2p.peerRooms?.get(fromPeerId);
    if (!senderPeer || (activeRoom && senderRooms && !senderRooms.has(activeRoom))) {
      console.warn(`[SFU Service] Rechazado sfu-host-claim de ${fromPeerId}: remitente no autorizado en sala ${activeRoom}.`);
      return false;
    }

    console.log(`\n👑 [SFU Service] El peer ${claimedHostId} reclama ser el Servidor Central de Voz.`);
    this.currentSfuHostId = claimedHostId;
    this.networkTopology = "sfu";
    global.mainWindow?.webContents.send("voice:sfu-migrated", {
      newHostId: claimedHostId,
      topology: "sfu",
    });
    return true;
  }

  handlePing(fromPeerId, payload) {
    this.p2p._sendToPeer(fromPeerId, "pong", { timestamp: payload.timestamp });
  }

  handlePong(fromPeerId, payload, profile, emitVoiceState) {
    const rtt = Date.now() - payload.timestamp;
    const peer = this.p2p.peers.get(fromPeerId);
    if (peer) {
      peer.ping = rtt;
      peer.lastPingAck = Date.now();
      if (peer.averagePing === undefined) {
        peer.averagePing = rtt;
      } else {
        peer.averagePing = peer.averagePing * 0.7 + rtt * 0.3;
      }
      if (this.localVoice?.channelId && this.networkTopology === "sfu") {
        const oldScore = this.localVoice.sfuScore || 0;
        this._recalculateLocalSfuScore();
        if (Math.abs((this.localVoice.sfuScore || 0) - oldScore) > 5) {
          this._broadcastLocalVoiceState(profile);
          if (typeof emitVoiceState === "function") {
            emitVoiceState();
          }
        }
      }
    }
  }

  handlePeerLeft(peerId, emitVoiceState) {
    this._pendingSignals.delete(peerId);
    const peer = this.p2p.peers.get(peerId);
    if (peer) {
      delete peer.voiceState;
    }
    if (this.currentSfuHostId === peerId) {
      console.log(`[SFU Service] El Host SFU (${peerId}) se ha desconectado. Revirtiendo a mesh...`);
      this.currentSfuHostId = null;
      this.networkTopology = "mesh";

      global.mainWindow?.webContents.send("voice:sfu-migrated", {
        newHostId: null,
        topology: "mesh",
      });
    }
    if (typeof emitVoiceState === "function") {
      emitVoiceState();
    }
  }

  handlePeerJoined(peerId, socket) {
    this._flushPendingSignals(peerId);
  }
}

module.exports = { VoiceService };

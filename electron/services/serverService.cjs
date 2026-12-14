const { app } = require("electron");
const crypto = require("crypto");
const { ServerStore, safeSliceUnicode } = require("../p2p/serverStore.cjs");
const { RoomMetaStore } = require("../p2p/roomMetaStore.cjs");

/**
 * High-level service managing P2P server lifecycles, background peer discovery,
 * room join procedures, and channel synchronization.
 */
class ServerService {
  getServerStore() {
    return new ServerStore(app.getPath("userData"));
  }

  _getLocalKeyPair() {
    if (global.roomManager?.p2pService?.swarm?.keyPair) {
      return global.roomManager.p2pService.swarm.keyPair;
    }
    try {
      const SecretStream = require("@hyperswarm/secret-stream");
      const { DbManager } = require("../storage/dbManager.cjs");
      const userDataPath = app?.getPath?.("userData");
      if (!userDataPath) return null;
      const db = DbManager.getInstance(userDataPath).getGlobalDb("app_config");
      const row = db.prepare("SELECT value_json FROM app_settings WHERE key = ?").get("p2p_node_seed");
      let seedBuf = null;
      if (row && row.value_json) {
        const parsed = JSON.parse(row.value_json);
        if (parsed?.seedHex) {
          seedBuf = Buffer.from(parsed.seedHex, "hex");
        }
      }
      if (!seedBuf) {
        seedBuf = crypto.randomBytes(32);
        db.prepare("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(
          "p2p_node_seed",
          JSON.stringify({ seedHex: seedBuf.toString("hex") }),
          Date.now()
        );
      }
      return SecretStream.keyPair(seedBuf);
    } catch {
      return null;
    }
  }

  /**
   * Joins an active P2P server room, initializes local user profile state,
   * establishes network connections via RoomManager, and touches last active timestamp.
   *
   * @param {string} serverId - Server identifier or room code
   * @param {Object} profile - User profile data (name, avatar, publicKey, etc.)
   * @param {Object} roomManager - Active RoomManager coordinator instance
   * @param {Function} [startLocalStreamServer] - Callback to start local media streaming proxy
   * @returns {Promise<Object>} Joined server metadata record
   */
  async enterServer(serverId, profile, roomManager, startLocalStreamServer) {
    if (!serverId) throw new Error("Server ID is required");
    const cleanId = String(serverId).trim();
    const store = this.getServerStore();
    let server = await store.get(cleanId);
    if (!server) {
      server = await store.getByRoomCode(cleanId.toUpperCase());
    }
    if (!server) {
      console.warn(`[ServerService] enterServer: Server ${cleanId} not found in store, attempting recovery...`);
      const servers = await store.list();
      const upperId = cleanId.toUpperCase();
      server =
        servers.find(
          (s) => s.id === cleanId || s.id === upperId || String(s.roomCode || "").toUpperCase() === upperId
        ) || null;
    }
    if (!server) throw new Error("Server not found");

    if (profile) {
      try {
        const profileService = require("./profileService.cjs");
        profileService.saveProfileToDisk(profile).catch?.((err) => {
          console.warn("[ServerService] Background saveProfileToDisk warning:", err.message);
        });
      } catch (_) {}
    }

    roomManager.setProfile(profile);
    await roomManager.connectToRoom(server.roomCode, server.isOwner, profile);

    store.touch(serverId).catch?.(() => {});
    if (typeof store.setLastActive === "function") {
      store.setLastActive(serverId).catch?.(() => {});
    }

    if (startLocalStreamServer) {
      try {
        startLocalStreamServer();
      } catch (_) {}
    }

    return server;
  }

  /**
   * Connects to all other registered servers in the background to listen for incoming
   * notifications, direct messages, and peer state updates without switching the active UI view.
   *
   * @param {Object} profile - Local user profile
   * @param {string} excludeServerId - Current active server ID to exclude from background boot
   * @param {Object} roomManager - Active RoomManager coordinator instance
   */
  async bootBackgroundServers(profile, excludeServerId, roomManager) {
    if (!roomManager) return;
    if (profile) {
      roomManager.setProfile(profile);
    }
    try {
      await roomManager.p2pService?.ensureSwarm();
    } catch (err) {
      console.error("[ServerService] Error ensuring global discovery swarm:", err.message);
    }
    const store = this.getServerStore();
    const servers = await store.list();
    const targetRooms = servers.filter(
      (s) => s.id !== excludeServerId && s.roomCode
    );

    // Boot all background rooms concurrently instead of a sequential blocking loop
    await Promise.allSettled(
      targetRooms.map((server) =>
        roomManager
          .connectToRoom(server.roomCode, server.isOwner, profile, { isBackground: true })
          .catch((err) => {
            console.error(`[ServerService] Error booting background room ${server.roomCode}:`, err.message);
          })
      )
    );
  }

  async createServer(name, profile, icon = null) {
    const profileService = require("./profileService.cjs");
    await profileService.saveProfileToDisk(profile);

    const code = crypto.randomBytes(4).toString("hex").toUpperCase();
    const roomSecret = crypto.randomBytes(32).toString("base64url");
    const kp = this._getLocalKeyPair();
    const ownerPublicKey = kp?.publicKey ? Buffer.from(kp.publicKey).toString("hex").toLowerCase() : null;
    let roomSecretMigration = null;
    if (kp?.secretKey && ownerPublicKey) {
      const cryptoService = require("./cryptoService.cjs");
      const migratedAt = Date.now();
      roomSecretMigration = {
        roomCode: code,
        roomSecret,
        migratedAt,
        signedByPublicKey: ownerPublicKey,
        signature: cryptoService.signPayload({ roomCode: code, roomSecret, migratedAt }, kp.secretKey),
      };
    }

    const server = await this.getServerStore().add({
      name: name || "My Server",
      roomCode: code,
      isOwner: true,
      ownerId: profile.id,
      creatorId: profile.id,
      creatorID: profile.id,
      icon: icon || null,
      roomSecret,
      currentKeyEpoch: 1,
      keyRing: { "1": roomSecret },
      keyEnvelopes: [],
    });

    const { buildSignableActiveInvite } = require("../p2p/roomMetaStore.cjs");
    const inviteNow = Date.now();
    const initialInvite = {
      inviteId: crypto.randomUUID(),
      inviteSecret: crypto.randomBytes(32).toString("base64url"),
      createdAt: inviteNow,
      expiresAt: inviteNow + 24 * 60 * 60 * 1000,
      createdBy: profile.id,
      createdByNickname: profile.nickname || "Owner",
      revoked: false,
      revokedAt: null,
      signedByPublicKey: ownerPublicKey,
    };
    if (kp?.secretKey && ownerPublicKey) {
      const cryptoService = require("./cryptoService.cjs");
      initialInvite.signature = cryptoService.signPayload(buildSignableActiveInvite(code, initialInvite), kp.secretKey);
    }

    const roomMetaStore = new RoomMetaStore(app.getPath("userData"));
    await roomMetaStore.bump(
      code,
      {
        name: server.name,
        icon: server.icon || icon || null,
        channels: server.channels,
        ownerId: profile.id,
        creatorId: profile.id,
        creatorID: profile.id,
        ownerPublicKey,
        adminPublicKeys: {},
        roomSecretMigration,
        currentKeyEpoch: 1,
        lastKeyRotationAt: null,
        lastKeyRotationBy: null,
        activeInvite: initialInvite,
      },
      "local",
      kp
    );

    return server;
  }

  /**
   * Creates a new P2P server populated with channels, roles, and settings
   * imported from a Discord Server Template.
   *
   * @param {Object} importData - Normalized template preview + user selection
   * @param {Object} profile - User profile data
   * @returns {Promise<Object>} Newly created server metadata record
   */
  async createServerFromDiscordTemplate(importData, profile) {
    const profileService = require("./profileService.cjs");
    const discordImportService = require("./discordImportService.cjs");
    await profileService.saveProfileToDisk(profile);

    const payload = discordImportService.buildServerImportPayload(importData);
    const code = crypto.randomBytes(4).toString("hex").toUpperCase();
    const roomSecret = crypto.randomBytes(32).toString("base64url");
    const kp = this._getLocalKeyPair();
    const ownerPublicKey = kp?.publicKey ? Buffer.from(kp.publicKey).toString("hex").toLowerCase() : null;
    let roomSecretMigration = null;
    if (kp?.secretKey && ownerPublicKey) {
      const cryptoService = require("./cryptoService.cjs");
      const migratedAt = Date.now();
      roomSecretMigration = {
        roomCode: code,
        roomSecret,
        migratedAt,
        signedByPublicKey: ownerPublicKey,
        signature: cryptoService.signPayload({ roomCode: code, roomSecret, migratedAt }, kp.secretKey),
      };
    }

    const store = this.getServerStore();
    const ownerId = profile?.id || null;

    const server = await store.add({
      name: payload.name,
      roomCode: code,
      isOwner: true,
      ownerId,
      creatorId: ownerId,
      creatorID: ownerId,
      icon: payload.icon || null,
      roomSecret,
      currentKeyEpoch: 1,
      keyRing: { "1": roomSecret },
      keyEnvelopes: [],
    });

    const { buildSignableActiveInvite } = require("../p2p/roomMetaStore.cjs");
    const inviteNow = Date.now();
    const initialInvite = {
      inviteId: crypto.randomUUID(),
      inviteSecret: crypto.randomBytes(32).toString("base64url"),
      createdAt: inviteNow,
      expiresAt: inviteNow + 24 * 60 * 60 * 1000,
      createdBy: ownerId,
      createdByNickname: profile?.nickname || "Owner",
      revoked: false,
      revokedAt: null,
      signedByPublicKey: ownerPublicKey,
    };
    if (kp?.secretKey && ownerPublicKey) {
      const cryptoService = require("./cryptoService.cjs");
      initialInvite.signature = cryptoService.signPayload(buildSignableActiveInvite(code, initialInvite), kp.secretKey);
    }

    const roomMetaStore = new RoomMetaStore(app.getPath("userData"));
    await roomMetaStore.bump(
      code,
      {
        name: server.name,
        icon: server.icon || payload.icon || null,
        channels: payload.channels,
        roles: payload.roles,
        afkSettings: payload.afkSettings,
        groupByRoles: payload.groupByRoles,
        ownerId,
        creatorId: ownerId,
        creatorID: ownerId,
        ownerPublicKey,
        adminPublicKeys: {},
        roomSecretMigration,
        currentKeyEpoch: 1,
        lastKeyRotationAt: null,
        lastKeyRotationBy: null,
        activeInvite: initialInvite,
      },
      "local",
      kp
    );

    const firstTextOrForum =
      payload.channels.find((c) => c.type === "text" || c.type === "forum") ||
      payload.channels.find((c) => c.type !== "category");
    if (firstTextOrForum?.id) {
      await store.touch(code, { lastChannelId: firstTextOrForum.id });
    }

    return (await store.get(code)) || server;
  }

  async leaveRoom(roomManager) {
    console.log(
      "\n============= [SERVICE COMMAND] EXECUTING ROOM: LEAVE (VIEW DEACTIVATE) ============="
    );
    if (roomManager) {
      try {
        roomManager.leaveVoice();
        roomManager.voiceService?.stopPingInterval();
        roomManager.fileService?.setRoomCode(null);
        roomManager.roomCode = null;
        roomManager.isHost = false;
        roomManager._moderationCache = null;
      } catch (err) {
        console.error(
          "[ONICORD P2P Error] Failed to deactivate current room view:",
          err.message
        );
      }
    }
  }

  async removeServer(serverId, roomManager) {
    console.log(
      `\n============= [SERVICE COMMAND] DELETING SERVER: ${serverId} =============`
    );
    const store = this.getServerStore();
    const server = (await store.get(serverId)) || (await store.getByRoomCode(serverId));
    const code = (server?.roomCode || serverId) ? String(server?.roomCode || serverId).trim().toUpperCase() : null;

    const localProfileId =
      roomManager?.p2pService?.profile?.id ||
      roomManager?.profile?.id ||
      store._getLocalProfileId?.() ||
      null;

    if (code && localProfileId && roomManager?.p2pService) {
      try {
        roomManager.p2pService._broadcast("member-leave", { roomCode: code, userId: localProfileId }, code);
        console.log(`[ServerService] Broadcasted member-leave for user ${localProfileId} in room ${code}`);
      } catch (err) {
        console.warn("[ServerService] Failed to broadcast member-leave:", err.message);
      }
    }

    const roomMetaStore = roomManager?.roomMetaStore || new RoomMetaStore(app.getPath("userData"));
    let meta = null;
    if (code) {
      try {
        meta = await roomMetaStore.load(code);
      } catch (_) {}
    }

    const otherMembers = Object.values(meta?.savedMembers || {}).filter(
      (m) => m && m.id && m.id !== localProfileId
    );
    const liveOtherPeers = (code && roomManager?.getPeersForRoom ? roomManager.getPeersForRoom(code) : []).filter(
      (p) => p && p.userId && p.userId !== localProfileId
    );
    const hasOtherMembers = otherMembers.length > 0 || liveOtherPeers.length > 0;

    const isCurrentlyActiveRoom =
      code &&
      roomManager &&
      (
        (roomManager.rooms && roomManager.rooms.has(code)) ||
        (roomManager.chatService && roomManager.chatService._isActiveRoom?.(code)) ||
        (roomManager.roomCode && String(roomManager.roomCode).toUpperCase() === code)
      );

    if (isCurrentlyActiveRoom) {
      try {
        if (roomMetaStore && code) {
          if (meta && localProfileId && (meta.ownerId === localProfileId || server?.isOwner) && otherMembers.length > 0) {
            otherMembers.sort((a, b) => {
              const ta = a.joinedAt || a.updatedAt || Date.now();
              const tb = b.joinedAt || b.updatedAt || Date.now();
              return ta - tb;
            });

            const resolveMemberPublicKey = (memberId) => {
              try {
                const peersMap = roomManager.p2pService?.peers;
                if (peersMap) {
                  for (const [pId, pObj] of peersMap.entries()) {
                    if (pObj?.userId === memberId) return pId;
                  }
                }
                const peerTrustService = require("./peerTrustService.cjs");
                const info = peerTrustService.getPeerVerification(app.getPath("userData"), { userId: memberId });
                if (info?.peerPublicKey) return info.peerPublicKey;
              } catch (_) {}
              return null;
            };

            let successor = null;
            let newOwnerPublicKey = null;
            for (const candidate of otherMembers) {
              const pub = resolveMemberPublicKey(candidate.id);
              if (pub) {
                successor = candidate;
                newOwnerPublicKey = pub;
                break;
              }
            }

            if (meta.ownerPublicKey && !successor) {
              console.warn(`[Owner Inheritance] No remaining member has a known Ed25519 publicKey for ${code}; skipping transfer to avoid locking governance.`);
            } else {
              const newOwnerId = (successor || otherMembers[0]).id;
              console.log(`[Owner Inheritance] Transferring ownership of server ${code} from ${meta.ownerId} to member: ${newOwnerId}`);

              const updatedSavedMembers = { ...(meta.savedMembers || {}) };
              delete updatedSavedMembers[localProfileId];

              const transferPatch = {
                ownerId: newOwnerId,
                savedMembers: updatedSavedMembers,
                ...(newOwnerPublicKey ? { ownerPublicKey: String(newOwnerPublicKey).toLowerCase() } : {}),
              };

              await roomManager.publishServerMeta(transferPatch, code).catch(() => {});
            }
          }
          if (localProfileId) {
            await roomMetaStore.removeSavedMember(code, localProfileId);
          }
        }
      } catch (err) {
        console.error("[Owner Inheritance] Error transferring ownership on leave:", err.message);
      }

      try {
        await roomManager.leaveSingleRoom(code);
        console.log(
          `[ONICORD P2P] Sala ${code} desconectada limpiamente sin afectar otros servidores.`
        );
      } catch (e) {
        console.error(
          "[ONICORD P2P] Error leaving single room on removal:",
          e.message
        );
      }
    }

    if (code && !hasOtherMembers) {
      try {
        const discoverService = require("./discoverService.cjs");
        if (
          server?.discoverConfig?.enabled ||
          meta?.discoverConfig?.enabled ||
          discoverService.discoveredServers?.has(code)
        ) {
          await discoverService.unannounceServer(code, {
            ownerPublicKey: meta?.ownerPublicKey || server?.ownerPublicKey || null,
            allowUnsignedFallback: true,
          });
        }
      } catch (err) {
        console.warn("[ServerService] Failed to unannounce empty server from Discover:", err.message);
      }
    }

    return await store.remove(server?.id || serverId);
  }

  async joinServer(code, name, profile, explicitRoomSecret = null, keyData = null) {
    const profileService = require("./profileService.cjs");
    await profileService.saveProfileToDisk(profile);

    const rawStr = String(code || "").trim();
    const hashIdx = rawStr.indexOf("#");
    const rawCode = hashIdx >= 0 ? rawStr.slice(0, hashIdx) : rawStr;
    let rawSecretFromCode = hashIdx >= 0 ? rawStr.slice(hashIdx + 1).trim() : null;
    if (rawSecretFromCode && rawSecretFromCode.startsWith("I:")) {
      rawSecretFromCode = null;
    }

    const normalized = rawCode.trim().toUpperCase();
    if (!/^[A-F0-9]{8}$/.test(normalized))
      throw new Error("Código de invitación inválido");

    let discovered = null;
    try {
      const discoverService = require("./discoverService.cjs");
      discovered = discoverService.discoveredServers?.get(normalized);
    } catch (_) {}

    const cryptoService = require("./cryptoService.cjs");
    const candidateSecret = explicitRoomSecret || rawSecretFromCode || discovered?.roomSecret || null;
    const roomSecret =
      candidateSecret && cryptoService.isValidRoomSecret(candidateSecret)
        ? candidateSecret.trim()
        : null;

    return await this.getServerStore().add({
      name: name || discovered?.name || `Servidor ${normalized}`,
      roomCode: normalized,
      isOwner: false,
      icon: discovered?.icon || null,
      banner: discovered?.banner || null,
      roomSecret,
      currentKeyEpoch: keyData?.currentKeyEpoch || null,
      keyRing: keyData?.keyRing || null,
      keyEnvelopes: keyData?.keyEnvelopes || null,
    });
  }

  async listServers() {
    return await this.getServerStore().list();
  }

  async updateServer(serverId, data, roomManager) {
    const store = this.getServerStore();
    const beforeObj = await store.get(serverId);
    const before = beforeObj ? JSON.parse(JSON.stringify(beforeObj)) : null;
    const updated = await store.updateSettings(serverId, data);
    if (!updated) return null;

    const targetServerRoomCode =
      before?.roomCode || before?.id || updated?.roomCode || updated?.id || roomManager?.roomCode;
    const metaStore = roomManager?.roomMetaStore || new RoomMetaStore(app.getPath("userData"));
    let preloadedMeta = null;
    if (targetServerRoomCode) {
      try {
        preloadedMeta = await metaStore.load(targetServerRoomCode, true);
      } catch (_) {}
    }

    const auditLogs = [];
    if (before && roomManager?.profile) {
      const profileService = require("./profileService.cjs");
      const baseProfile =
        profileService.activeProfile?.id === roomManager.profile.id
          ? profileService.activeProfile
          : roomManager.profile;
      const effectiveProfile =
        profileService.getEffectiveProfile(baseProfile, targetServerRoomCode) || baseProfile;
      const savedSelf =
        preloadedMeta?.savedMembers?.[baseProfile.id] ||
        before.savedMembers?.[baseProfile.id];
      const editorInfo = {
        userId: baseProfile.id,
        nickname:
          effectiveProfile?.nickname ||
          savedSelf?.nickname ||
          baseProfile.nickname ||
          "Usuario",
        avatar:
          effectiveProfile?.avatar ??
          savedSelf?.avatar ??
          baseProfile.avatar ??
          null,
      };

      const log = (action, target, details) => {
        auditLogs.push({
          id: crypto.randomUUID(),
          userId: editorInfo.userId,
          nickname: editorInfo.nickname,
          avatar: editorInfo.avatar,
          action,
          target: safeSliceUnicode(String(target || ""), 100),
          timestamp: Date.now(),
          details: safeSliceUnicode(String(details || ""), 300),
        });
      };

      // Pre-build O(1) lookup Maps for channels, roles, and members
      const oldChannels = new Map((before.channels || []).filter(Boolean).map((c) => [c.id, c]));
      const newChannels = new Map((data.channels || []).filter(Boolean).map((c) => [c.id, c]));
      const oldRoles = new Map((before.roles || []).filter(Boolean).map((r, idx) => [r.id, { ...r, _index: idx }]));
      const newRoles = new Map((data.roles || []).filter(Boolean).map((r, idx) => [r.id, { ...r, _index: idx }]));
      const oldMembers = new Map(
        Object.entries(preloadedMeta?.savedMembers || before.savedMembers || {})
      );
      const getRoleNameById = (id) => {
        if (id === "@everyone") return "@everyone";
        return newRoles.get(id)?.name || oldRoles.get(id)?.name || id;
      };
      const getChannelNameById = (id) => {
        return newChannels.get(id)?.name || oldChannels.get(id)?.name || id;
      };
      const getMemberNameById = (uId) => {
        if (uId === baseProfile.id) return editorInfo.nickname;
        return oldMembers.get(uId)?.nickname || uId;
      };

      if (data.name !== undefined && before.name !== data.name) {
        log("update_settings", data.name, `Changed server name to "${data.name}"`);
      }
      if (data.icon !== undefined && before.icon !== data.icon) {
        log("update_settings", "Icon", "Updated server icon");
      }
      if (data.banner !== undefined && before.banner !== data.banner) {
        log("update_settings", "Banner", "Updated server banner");
      }
      if (data.disableFlameSystem !== undefined && before.disableFlameSystem !== data.disableFlameSystem) {
        log("update_settings", "Flame Settings", data.disableFlameSystem ? "Disabled Flame system" : "Enabled Flame system");
      }
      if (data.groupByRoles !== undefined && before.groupByRoles !== data.groupByRoles) {
        log("update_settings", "Member Settings", data.groupByRoles ? "Enabled grouping by user rank groups in sidebar" : "Disabled grouping by user rank groups in sidebar");
      }
      if (data.allowExecutableFiles !== undefined && before.allowExecutableFiles !== data.allowExecutableFiles) {
        log("update_settings", "File Security", data.allowExecutableFiles ? "Allowed executable files sending and downloading" : "Restricted executable files sending");
      }

      if (data.defaultRoleSettings !== undefined) {
        const bDef = before.defaultRoleSettings || {};
        const nDef = data.defaultRoleSettings || {};
        if (Boolean(bDef.enabled) !== Boolean(nDef.enabled)) {
          log("update_settings", "Default Role", nDef.enabled ? "Enabled automatic default role assignment for new members" : "Disabled automatic default role assignment");
        }
        if (nDef.roleId && bDef.roleId !== nDef.roleId) {
          const rName = getRoleNameById(nDef.roleId);
          log("update_settings", "Default Role", `Set default member role to "${rName}"`);
        }
      }

      if (data.welcomeSettings !== undefined) {
        const bWel = before.welcomeSettings || {};
        const nWel = data.welcomeSettings || {};
        if (Boolean(bWel.enabled) !== Boolean(nWel.enabled)) {
          log("update_settings", "Welcome Messages", nWel.enabled ? "Enabled welcome messages for new members" : "Disabled welcome messages");
        }
        if (nWel.channelId && bWel.channelId !== nWel.channelId) {
          const chName = getChannelNameById(nWel.channelId);
          log("update_settings", "Welcome Messages", `Set welcome channel to "#${chName}"`);
        }
        if (nWel.template && bWel.template !== nWel.template) {
          log("update_settings", "Welcome Messages", `Updated welcome message template to: "${safeSliceUnicode(nWel.template, 100)}"`);
        }
      }

      if (data.afkSettings !== undefined) {
        const bAfk = before.afkSettings || {};
        const nAfk = data.afkSettings || {};
        if (bAfk.channelId !== nAfk.channelId || bAfk.timeout !== nAfk.timeout) {
          const chName = nAfk.channelId ? getChannelNameById(nAfk.channelId) : "None";
          log("update_settings", "AFK Channel", `Set AFK channel to "${chName}" with timeout ${nAfk.timeout || 300}s`);
        }
      }

      if (Array.isArray(data.channels)) {
        const beforeChs = before.channels || [];
        const newChs = data.channels || [];

        for (const bc of beforeChs) {
          if (!newChannels.has(bc.id)) {
            const isCat = bc.type === "category" || String(bc.id).startsWith("cat-");
            const chTypeLabel = isCat ? "category" : bc.type === "voice" ? "voice channel" : bc.type === "forum" ? "forum channel" : bc.type === "whiteboard" ? "whiteboard channel" : "text channel";
            log("delete_channel", bc.name, `Deleted ${chTypeLabel} "${bc.name}"`);
          }
        }

        for (const nc of newChs) {
          const bc = oldChannels.get(nc.id);
          const isCat = nc.type === "category" || String(nc.id).startsWith("cat-");
          const chTypeLabel = isCat ? "category" : nc.type === "voice" ? "voice channel" : nc.type === "forum" ? "forum channel" : nc.type === "whiteboard" ? "whiteboard channel" : "text channel";

          if (!bc) {
            log("create_channel", nc.name, `Created ${chTypeLabel} "${nc.name}"`);
          } else {
            if (bc.name !== nc.name) {
              if (isCat) {
                log("update_category", nc.name, `Renamed category "${bc.name}" to "${nc.name}"`);
              } else {
                log("update_channel", nc.name, `Renamed ${chTypeLabel} "${bc.name}" to "${nc.name}"`);
              }
            }
            if (bc.parentId !== nc.parentId) {
              const oldCatName = bc.parentId ? (oldChannels.get(bc.parentId)?.name || "Category") : "Uncategorized";
              const newCatName = nc.parentId ? (newChannels.get(nc.parentId)?.name || "Category") : "Uncategorized";
              log("update_channel", nc.name, `Moved channel "${nc.name}" from category "${oldCatName}" to "${newCatName}"`);
            }
            if (Boolean(bc.isPrivate) !== Boolean(nc.isPrivate)) {
              log("update_channel", nc.name, nc.isPrivate ? `Changed channel "${nc.name}" to private` : `Changed channel "${nc.name}" to public`);
            }
            if (Boolean(bc.nsfw) !== Boolean(nc.nsfw)) {
              log("update_channel", nc.name, nc.nsfw ? `Enabled NSFW content on "${nc.name}"` : `Disabled NSFW content on "${nc.name}"`);
            }

            const beforeAllowed = Array.isArray(bc.allowedRoles) ? bc.allowedRoles : [];
            const newAllowed = Array.isArray(nc.allowedRoles) ? nc.allowedRoles : [];
            if (JSON.stringify(beforeAllowed) !== JSON.stringify(newAllowed)) {
              const beforeAllowedSet = new Set(beforeAllowed);
              const newAllowedSet = new Set(newAllowed);
              const added = newAllowed.filter((id) => !beforeAllowedSet.has(id)).map(getRoleNameById);
              const removed = beforeAllowed.filter((id) => !newAllowedSet.has(id)).map(getRoleNameById);
              if (added.length > 0) {
                log("update_channel", nc.name, `Granted private access in "${nc.name}" to: ${added.join(", ")}`);
              }
              if (removed.length > 0) {
                log("update_channel", nc.name, `Removed private access in "${nc.name}" from: ${removed.join(", ")}`);
              }
            }

            if (Boolean(bc.hasSpeakRestrictions) !== Boolean(nc.hasSpeakRestrictions)) {
              const modeLabel = nc.type === "voice" ? "speak restrictions (listeners-only mode)" : "writing restrictions (read-only mode)";
              log("update_channel", nc.name, nc.hasSpeakRestrictions ? `Enabled ${modeLabel} on "${nc.name}"` : `Disabled ${modeLabel} on "${nc.name}"`);
            }

            const beforeDisallowed = Array.isArray(bc.disallowedSpeakRoles) ? bc.disallowedSpeakRoles : [];
            const newDisallowed = Array.isArray(nc.disallowedSpeakRoles) ? nc.disallowedSpeakRoles : [];
            if (JSON.stringify(beforeDisallowed) !== JSON.stringify(newDisallowed)) {
              const beforeDisallowedSet = new Set(beforeDisallowed);
              const newDisallowedSet = new Set(newDisallowed);
              const newlyRestricted = newDisallowed.filter((id) => !beforeDisallowedSet.has(id)).map(getRoleNameById);
              const newlyUnrestricted = beforeDisallowed.filter((id) => !newDisallowedSet.has(id)).map(getRoleNameById);
              if (newlyRestricted.length > 0) {
                log("update_channel", nc.name, `Restricted communication in "${nc.name}" for: ${newlyRestricted.join(", ")}`);
              }
              if (newlyUnrestricted.length > 0) {
                log("update_channel", nc.name, `Authorized communication in "${nc.name}" for: ${newlyUnrestricted.join(", ")}`);
              }
            }
          }
        }
      }

      if (Array.isArray(data.roles)) {
        const beforeRoles = before.roles || [];
        const newRolesList = data.roles || [];

        for (const br of beforeRoles) {
          if (!newRoles.has(br.id)) {
            log("update_role", br.name, `Deleted role "${br.name}"`);
          }
        }

        for (let i = 0; i < newRolesList.length; i++) {
          const nr = newRolesList[i];
          const br = oldRoles.get(nr.id);
          if (!br) {
            log("update_role", nr.name, `Created role "${nr.name}"`);
          } else {
            if (br.name !== nr.name) {
              log("update_role", nr.name, `Renamed role "${br.name}" to "${nr.name}"`);
            }
            if (br.color && nr.color && br.color !== nr.color) {
              log("update_role", nr.name, `Changed role palette "${nr.name}" to ${nr.color}`);
            }

            const oldIndex = br._index;
            if (oldIndex !== undefined && oldIndex !== i) {
              log("update_role", nr.name, `Reordered role position for "${nr.name}"`);
            }

            const permLabels = {
              admin: "Administrator",
              send_messages: "Send Messages",
              connect_voice: "Connect Voice",
              share_video: "Share Video",
              view_advanced_settings: "View Advanced Settings",
            };

            const changedPerms = [];
            for (const [pk, label] of Object.entries(permLabels)) {
              const beforeVal = br.permissions?.[pk] ?? (pk !== "admin" && pk !== "view_advanced_settings");
              const newVal = nr.permissions?.[pk] ?? (pk !== "admin" && pk !== "view_advanced_settings");
              if (beforeVal !== newVal) {
                changedPerms.push(`${label}: ${newVal ? "Allowed" : "Denied"}`);
              }
            }
            if (changedPerms.length > 0) {
              log("update_role", nr.name, `Modified permissions for role "${nr.name}": ${changedPerms.join(", ")}`);
            }
          }
        }
      }

      if (Array.isArray(data.bannedUsers)) {
        const beforeBanned = Array.isArray(before.bannedUsers) ? before.bannedUsers : [];
        const beforeBannedSet = new Set(beforeBanned);
        const newBanned = data.bannedUsers;
        const newBannedSet = new Set(newBanned);

        const newlyBanned = newBanned.filter((u) => !beforeBannedSet.has(u));
        const newlyUnbanned = beforeBanned.filter((u) => !newBannedSet.has(u));

        for (const uId of newlyBanned) {
          const memberName = getMemberNameById(uId);
          log("update_settings", memberName, `Banned user "${memberName}" from server`);
        }

        for (const uId of newlyUnbanned) {
          const memberName = getMemberNameById(uId);
          log("update_settings", memberName, `Unbanned user "${memberName}" from server`);
        }
      }

      if (data.kickedUsers) {
        const beforeKicked = before.kickedUsers || {};
        const newKicked = data.kickedUsers;

        for (const [uId, kickTime] of Object.entries(newKicked)) {
          if (!beforeKicked[uId] || beforeKicked[uId] !== kickTime) {
            const memberName = getMemberNameById(uId);
            log("update_settings", memberName, `Kicked user "${memberName}" from server`);
          }
        }
      }

      if (Array.isArray(data.plugins)) {
        const beforePlugins = before.plugins || [];
        const newPlugins = data.plugins || [];
        const oldPluginsMap = new Map(beforePlugins.filter(Boolean).map((p) => [p.id, p]));
        const newPluginsMap = new Map(newPlugins.filter(Boolean).map((p) => [p.id, p]));

        for (const bp of beforePlugins) {
          if (!newPluginsMap.has(bp.id)) {
            const pName = bp.name || bp.id;
            log("update_plugin", pName, `Removed plugin "${pName}" from server`);
          }
        }

        for (const np of newPlugins) {
          const bp = oldPluginsMap.get(np.id);
          const pName = np.name || bp?.name || np.id;

          if (!bp) {
            log("update_plugin", pName, `Added plugin "${pName}" to server`);
          } else {
            if (bp.enabled !== false && np.enabled === false) {
              log("update_plugin", pName, `Disabled plugin "${pName}" on server`);
            } else if (bp.enabled === false && np.enabled !== false) {
              log("update_plugin", pName, `Enabled plugin "${pName}" on server`);
            }

            const oldConfig = bp.config || {};
            const newConfig = np.config || {};
            const keys = Array.from(new Set([...Object.keys(oldConfig), ...Object.keys(newConfig)]));
            const changedKeys = [];

            for (const k of keys) {
              if (JSON.stringify(oldConfig[k]) !== JSON.stringify(newConfig[k])) {
                changedKeys.push(`${k}: ${JSON.stringify(newConfig[k])}`);
              }
            }

            if (changedKeys.length > 0) {
              log("update_plugin", pName, `Modified configuration for "${pName}": ${changedKeys.join(", ")}`);
            }
          }
        }
      }

      if (data.directConnectionEnabled !== undefined && before.directConnectionEnabled !== data.directConnectionEnabled) {
        log("update_settings", "Direct Connection", data.directConnectionEnabled ? "Enabled direct P2P connection" : "Disabled direct P2P connection");
      }
      if (Array.isArray(data.iceServers) && JSON.stringify(before.iceServers) !== JSON.stringify(data.iceServers)) {
        log("update_settings", "ICE/STUN Servers", `Updated ICE/STUN servers (${data.iceServers.length} configured)`);
      }

      if (data.userRoles && before.userRoles) {
        const beforeUserIds = Object.keys(before.userRoles || {});
        const newUserIds = Object.keys(data.userRoles || {});
        const allUserIds = Array.from(new Set([...beforeUserIds, ...newUserIds]));

        for (const uId of allUserIds) {
          const bRoles = Array.isArray(before.userRoles[uId]) ? before.userRoles[uId] : (before.userRoles[uId] ? [before.userRoles[uId]] : []);
          const nRoles = Array.isArray(data.userRoles[uId]) ? data.userRoles[uId] : (data.userRoles[uId] ? [data.userRoles[uId]] : []);
          const bRolesSet = new Set(bRoles);
          const nRolesSet = new Set(nRoles);

          const addedRoles = nRoles.filter((r) => !bRolesSet.has(r));
          const removedRoles = bRoles.filter((r) => !nRolesSet.has(r));

          const memberName = getMemberNameById(uId);

          for (const ar of addedRoles) {
            const roleName = getRoleNameById(ar);
            log("assign_role", memberName, `Assigned role "${roleName}" to "${memberName}"`);
          }
          for (const rr of removedRoles) {
            const roleName = getRoleNameById(rr);
            log("assign_role", memberName, `Removed role "${roleName}" from "${memberName}"`);
          }
        }
      }
    }

    let mergedAuditLog = [];
    if (targetServerRoomCode) {
      try {
        const meta = preloadedMeta || (await metaStore.load(targetServerRoomCode, true));
        const existingLog = Array.isArray(meta.auditLog) ? meta.auditLog : [];
        const logMap = new Map();
        for (const entry of [...existingLog, ...auditLogs]) {
          if (entry && entry.id) logMap.set(entry.id, entry);
        }
        mergedAuditLog = Array.from(logMap.values())
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 100);
      } catch (err) {
        mergedAuditLog = auditLogs;
      }

      // Detect newly banned or kicked users BEFORE publishing metadata
      const newlyPenalizedIds = new Set();
      const newlyBannedIds = [];
      if (Array.isArray(data.bannedUsers)) {
        const beforeBanned = Array.isArray(before?.bannedUsers) ? before.bannedUsers : [];
        for (const id of data.bannedUsers) {
          if (!beforeBanned.includes(id)) {
            newlyPenalizedIds.add(id);
            newlyBannedIds.push(id);
          }
        }
      }
      if (data.kickedUsers) {
        const beforeKicked = before?.kickedUsers || {};
        for (const [id, kickTime] of Object.entries(data.kickedUsers)) {
          if (!beforeKicked[id] || beforeKicked[id] !== kickTime) newlyPenalizedIds.add(id);
        }
      }

      let cleanedSavedMembers = null;
      let latestMetaSnapshot = preloadedMeta;
      if (!latestMetaSnapshot) {
        try {
          latestMetaSnapshot = await metaStore.load(targetServerRoomCode);
        } catch (_) {}
      }

      if (newlyPenalizedIds.size > 0) {
        try {
          for (const id of newlyPenalizedIds) {
            latestMetaSnapshot = await metaStore.removeSavedMember(targetServerRoomCode, id);
          }
          if (latestMetaSnapshot?.savedMembers) {
            cleanedSavedMembers = { ...latestMetaSnapshot.savedMembers };
          }
        } catch (_) {}

        // Send lightweight "evict" message FIRST before queueing multi-MB publishServerMeta
        if (roomManager && roomManager.p2pService) {
          const normalizedTargetRoom = String(targetServerRoomCode || "").trim().toUpperCase();
          const isViewingTargetRoom = Boolean(
            roomManager.roomCode &&
            String(roomManager.roomCode).trim().toUpperCase() === normalizedTargetRoom
          );

          for (const penalizedId of newlyPenalizedIds) {
            const isBanned = Array.isArray(updated.bannedUsers) && updated.bannedUsers.includes(penalizedId);
            const matchingPeers = Array.from(roomManager.p2pService.peers.values()).filter(
              (p) => p.userId === penalizedId || p.id === penalizedId || p.peerId === penalizedId
            );
            for (const peer of matchingPeers) {
              const targetPeerId = peer.id || peer.peerId;
              console.log(`[ServerService Moderation] Evicting peer ${targetPeerId} (userId: ${penalizedId}) from ${normalizedTargetRoom} due to ${isBanned ? "ban" : "kick"}`);
              try {
                const { safeWriteSocket, encodeMessage } = require("../network/p2pService.cjs");
                const cryptoService = require("./cryptoService.cjs");
                const kp = this._getLocalKeyPair();
                const evictTs = Date.now();
                const evictType = isBanned ? "banned" : "kicked";
                const evictPayload = {
                  type: evictType,
                  roomCode: normalizedTargetRoom,
                  name: updated.name,
                  targetUserId: penalizedId,
                  timestamp: evictTs,
                };
                if (kp?.secretKey && kp?.publicKey) {
                  const pubHex = Buffer.from(kp.publicKey).toString("hex").toLowerCase();
                  evictPayload.signedByPublicKey = pubHex;
                  evictPayload.signature = cryptoService.signPayload(
                    { type: evictType, roomCode: normalizedTargetRoom, targetUserId: penalizedId, timestamp: evictTs },
                    kp.secretKey
                  );
                }
                safeWriteSocket(peer.socket, encodeMessage("evict", evictPayload));
              } catch (e) {
                console.error("[ServerService Moderation] Error sending evict socket message:", e);
              }

              // Isolate ONLY this room from peerRooms without destroying shared sockets for other servers
              const peerRoomSet = roomManager.p2pService.peerRooms.get(targetPeerId);
              if (peerRoomSet) {
                peerRoomSet.delete(normalizedTargetRoom);
              }
              peer.syncRequestedRooms?.delete(normalizedTargetRoom);

              if (isViewingTargetRoom) {
                roomManager._callbacks?.onPeerLeft?.({
                  id: penalizedId,
                  peerId: targetPeerId,
                  roomCode: normalizedTargetRoom,
                });
                roomManager.voiceService?.handlePeerLeft(targetPeerId, () => roomManager._emitVoiceState?.());
              }
            }

            // Broadcast member-leave to remaining room peers so they immediately drop the evicted user
            try {
              roomManager.p2pService._broadcast(
                "member-leave",
                { roomCode: normalizedTargetRoom, userId: penalizedId },
                normalizedTargetRoom
              );
            } catch (_) {}

            // Even if peer wasn't actively connected, notify local UI if viewing this room
            if (matchingPeers.length === 0 && isViewingTargetRoom) {
              roomManager._callbacks?.onPeerLeft?.({
                id: penalizedId,
                peerId: penalizedId,
                roomCode: normalizedTargetRoom,
              });
            }
          }
        }
      }

      let updatedAdminKeys = { ...(latestMetaSnapshot?.adminPublicKeys || {}) };
      if (data.userRoles || data.roles) {
        try {
          const peersMap = roomManager?.p2pService?.peers;
          const peerTrustService = require("./peerTrustService.cjs");
          const userDataDir = app?.getPath?.("userData");
          const targetRolesList = Array.isArray(updated.roles) ? updated.roles : [];
          const targetUserRoles = updated.userRoles || {};
          const nextAdmins = {};
          for (const [uId, rList] of Object.entries(targetUserRoles)) {
            const arr = Array.isArray(rList) ? rList : [rList];
            const hasAdmin = arr.some((rid) => targetRolesList.find((r) => r.id === rid)?.permissions?.admin === true);
            if (!hasAdmin) continue;
            if (updatedAdminKeys[uId]) {
              nextAdmins[uId] = updatedAdminKeys[uId];
              continue;
            }
            let foundKey = null;
            if (peersMap) {
              for (const [pId, pObj] of peersMap.entries()) {
                if (pObj.userId === uId) { foundKey = pId; break; }
              }
            }
            if (!foundKey && userDataDir) {
              const info = peerTrustService.getPeerVerification(userDataDir, { userId: uId });
              if (info?.peerPublicKey) foundKey = info.peerPublicKey;
            }
            if (foundKey) nextAdmins[uId] = String(foundKey).toLowerCase();
          }
          updatedAdminKeys = nextAdmins;
        } catch {}
      }

      const metaPayload = {
        name: updated.name,
        icon: updated.icon,
        banner: updated.banner ?? null,
        channels: updated.channels,
        roles: updated.roles || [],
        userRoles: updated.userRoles || {},
        adminPublicKeys: updatedAdminKeys,
        enforceV2Encryption: Boolean(updated.enforceV2Encryption),
        plugins: updated.plugins || [],
        iceServers: updated.iceServers || [],
        bannedUsers: updated.bannedUsers || [],
        kickedUsers: updated.kickedUsers || {},
        disableFlameSystem: updated.disableFlameSystem || false,
        groupByRoles: updated.groupByRoles || false,
        allowExecutableFiles: updated.allowExecutableFiles || false,
        directConnectionEnabled: updated.directConnectionEnabled || false,
        directIP: updated.directIP || "",
        directPort: updated.directPort || 7777,
        auditLog: mergedAuditLog,
        discoverConfig: updated.discoverConfig || null,
        defaultRoleSettings: updated.defaultRoleSettings ?? { enabled: false, roleId: null },
        welcomeSettings: updated.welcomeSettings ?? { enabled: false, channelId: null, template: "¡Bienvenido {user} a {server}! 🎉" },
        afkSettings: updated.afkSettings ?? { channelId: null, timeout: 300 },
        ...(cleanedSavedMembers ? { savedMembers: cleanedSavedMembers } : {}),
      };

      if (roomManager) {
        const normalizedTargetRoom = String(targetServerRoomCode || "").trim().toUpperCase();
        if (roomManager.roomCode === normalizedTargetRoom) {
          roomManager._moderationCache = {
            bannedUsers: metaPayload.bannedUsers,
            kickedUsers: metaPayload.kickedUsers,
          };
        }
        const roomEntry = roomManager.rooms?.get(normalizedTargetRoom);
        if (roomEntry) {
          roomEntry.moderationCache = {
            bannedUsers: metaPayload.bannedUsers,
            kickedUsers: metaPayload.kickedUsers,
          };
        }
      }

      if (roomManager?.publishServerMeta) {
        try {
          latestMetaSnapshot = await roomManager.publishServerMeta(metaPayload, targetServerRoomCode);
        } catch (err) {
          console.warn("[ServerService] publishServerMeta fallback to metaStore.bump:", err.message);
          latestMetaSnapshot = await metaStore.bump(targetServerRoomCode, metaPayload, roomManager?.profile?.id || "local").catch(() => latestMetaSnapshot);
        }
      } else {
        latestMetaSnapshot = await metaStore.bump(targetServerRoomCode, metaPayload, "local").catch(() => latestMetaSnapshot);
      }

      // Automatic room encryption key rotation when one or more users are banned
      if (newlyBannedIds.length > 0 && roomManager?.rotateRoomKey) {
        try {
          await roomManager.rotateRoomKey(String(targetServerRoomCode).trim().toUpperCase(), {
            reason: "user_banned",
            actorId: roomManager.profile?.id || null,
          });
          latestMetaSnapshot = await metaStore.load(targetServerRoomCode).catch(() => latestMetaSnapshot);
        } catch (rotErr) {
          console.warn("[ServerService] Auto key rotation after ban skipped:", rotErr.message);
        }
      }

      const freshServer = (await store.get(serverId)) || updated;

      try {
        const discoverService = require("./discoverService.cjs");
        if (before?.discoverConfig?.enabled && !updated?.discoverConfig?.enabled && targetServerRoomCode) {
          await discoverService.unannounceServer(targetServerRoomCode, {
            ownerPublicKey:
              updated?.ownerPublicKey ||
              latestMetaSnapshot?.ownerPublicKey ||
              before?.ownerPublicKey ||
              null,
            allowUnsignedFallback: true,
          }).catch(() => {});
        }
        discoverService.syncAndAnnounceLocalServers().catch(() => {});
      } catch (_) {}

      return {
        ...freshServer,
        savedMembers: cleanedSavedMembers || latestMetaSnapshot?.savedMembers || {},
        auditLog: mergedAuditLog,
      };
    }
    try {
      const discoverService = require("./discoverService.cjs");
      if (before?.discoverConfig?.enabled && !updated?.discoverConfig?.enabled && targetServerRoomCode) {
        await discoverService.unannounceServer(targetServerRoomCode, {
          ownerPublicKey:
            updated?.ownerPublicKey ||
            preloadedMeta?.ownerPublicKey ||
            before?.ownerPublicKey ||
            null,
          allowUnsignedFallback: true,
        }).catch(() => {});
      }
      discoverService.syncAndAnnounceLocalServers().catch(() => {});
    } catch (_) {}
    return { ...updated, auditLog: mergedAuditLog };
  }

  async setChannel(serverId, channelId) {
    return await this.getServerStore().touch(serverId, { lastChannelId: channelId });
  }

  async getLastActive() {
    try {
      const store = this.getServerStore();
      const lastId = await store.getLastActive();
      if (!lastId) return null;
      const server = await store.get(lastId);
      return server || { id: lastId };
    } catch (err) {
      console.error("[ServerService] Error getting last active server:", err);
      return null;
    }
  }

  async setLastActive(serverId) {
    try {
      const store = this.getServerStore();
      if (typeof store.setLastActive === "function")
        await store.setLastActive(serverId);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
}

module.exports = new ServerService();

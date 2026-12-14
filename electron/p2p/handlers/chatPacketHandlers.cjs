"use strict";

/**
 * Chat and real-time canvas packet handler.
 * Dispatches: 'chat', 'chat-delete', 'delete-msg', 'typing-state', 'sketch-draw'.
 */
async function handleChatPacket(roomManager, peerId, type, payload) {
  if (type === "typing-state" && payload) {
    const activeRoom = roomManager.roomCode ? String(roomManager.roomCode).trim().toUpperCase() : null;
    const msgRoom = payload.roomCode ? String(payload.roomCode).trim().toUpperCase() : null;
    if (msgRoom && !roomManager.isPeerInRoom?.(peerId, msgRoom)) return true;
    if (msgRoom && activeRoom && msgRoom !== activeRoom) return true;
    roomManager._callbacks.onUserTyping?.({
      userId: payload.userId,
      channelId: payload.channelId,
      nickname: payload.nickname,
    });
    return true;
  }

  if (type === "chat" && payload) {
    roomManager.chatService.handleIncomingChat(payload, peerId).catch((err) =>
      console.error("[p2p] chat error", err.message)
    );
    return true;
  }

  if ((type === "chat-delete" || type === "delete-msg") && payload) {
    roomManager.chatService.handleIncomingChatDelete(payload, peerId).catch((err) =>
      console.error("[p2p] chat-delete error", err.message)
    );
    return true;
  }

  if (type === "sketch-draw" && payload) {
    const activeRoom = roomManager.roomCode ? String(roomManager.roomCode).trim().toUpperCase() : null;
    const msgRoom = payload.roomCode ? String(payload.roomCode).trim().toUpperCase() : null;
    if (msgRoom && !roomManager.isPeerInRoom?.(peerId, msgRoom)) return true;
    if (msgRoom && activeRoom && msgRoom !== activeRoom) return true;
    global.mainWindow?.webContents.send("sketch:draw", payload);
    return true;
  }

  if (type === "whiteboard-event" && payload) {
    const targetRoom = payload.roomCode || roomManager.roomCode;
    if (!targetRoom || !roomManager.isPeerInRoom?.(peerId, targetRoom)) return true;
    roomManager.persistWhiteboardPayload?.(payload, targetRoom);
    if (payload.type === "sync:request" && payload.channelId) {
      const store = roomManager._getWhiteboardStore?.();
      if (store) {
        const snap = store.loadChannel(targetRoom, payload.channelId);
        if (snap.elements.length > 0 || snap.clearedAt > 0) {
          roomManager.p2pService?._sendToPeer?.(peerId, "whiteboard-event", {
            type: "sync:state",
            roomCode: targetRoom,
            channelId: payload.channelId,
            userId: payload.userId ? `sqlite-${roomManager.p2pService?._resolveLocalPeerId() || "host"}` : "sqlite-host",
            targetUserId: payload.userId,
            elements: snap.elements,
            clearedAt: snap.clearedAt,
          });
        }
      }
    }
    global.mainWindow?.webContents.send("whiteboard:event", {
      ...payload,
      fromPeerId: peerId,
    });
    return true;
  }

  return false;
}

module.exports = { handleChatPacket };

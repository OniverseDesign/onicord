import { create } from "zustand";
import type { TFunction } from "i18next";
import i18n from "../i18n/config";
import { soundEngine } from "../lib/soundEngine";
import type {
  BinDownloadProgress,
  GamingGlobalPermissions,
  GamingRequirementsResult,
  LanStatus,
  RemotePlayStatus,
} from "../types/electronAPI";

export interface GamingChannelSessionEntry {
  lan?: LanStatus;
  lanOffer?: { gameName?: string; [key: string]: unknown };
  remotePlay?: RemotePlayStatus;
  remotePlayOffer?: { gameName?: string; [key: string]: unknown };
}

export interface GamingSetupModalState {
  mode: "lan" | "remotePlay";
  role: "host" | "guest";
  payload: Record<string, unknown>;
  requirements: GamingRequirementsResult;
}

export interface GamingActionOptions {
  skipSetupCheck?: boolean;
}

export interface GamingSessionStoreState {
  lanStatus: LanStatus;
  remotePlayStatus: RemotePlayStatus;
  lanBusy: boolean;
  remotePlayBusy: boolean;
  activeChannelSessions: Record<string, GamingChannelSessionEntry>;
  currentVoiceChannelId: string | null;
  stageOpen: boolean;
  setupModal: GamingSetupModalState | null;
  binDownload: Record<string, BinDownloadProgress>;
  setCurrentVoiceChannelId: (channelId: string | null | undefined) => void;
  closeSetupModal: () => void;
  installSetupRequirement: (id: string) => Promise<GamingRequirementsResult | null>;
  installAllSetupRequirements: () => Promise<GamingRequirementsResult | null>;
  confirmSetupAndProceed: () => Promise<LanStatus | RemotePlayStatus | null>;
  initListeners: () => void;
  disposeListeners: () => void;
  openStage: () => void;
  closeStage: () => void;
  notifyVoiceChannelJoined: (channelId: string | null | undefined) => void;
  startLanHost: (payload: Record<string, unknown>, options?: GamingActionOptions) => Promise<LanStatus | null>;
  joinLanSession: (payload: Record<string, unknown>, options?: GamingActionOptions) => Promise<LanStatus | null>;
  leaveLanSession: (reason?: string) => Promise<LanStatus | null>;
  startRemotePlayHost: (payload: Record<string, unknown>, options?: GamingActionOptions) => Promise<RemotePlayStatus | null>;
  joinRemotePlaySession: (payload: Record<string, unknown>, options?: GamingActionOptions) => Promise<RemotePlayStatus | null>;
  leaveRemotePlaySession: (reason?: string) => Promise<RemotePlayStatus | null>;
  setGlobalPermissions: (perms: Partial<GamingGlobalPermissions>) => Promise<RemotePlayStatus | null>;
  revokeAllInput: () => Promise<RemotePlayStatus | null>;
  launchNativeMoonlight: (payload?: { hostIp?: string | null; appName?: string }) => Promise<unknown>;
}

const DEFAULT_LAN_STATUS: LanStatus = {
  active: false,
  sessionId: null,
  roomCode: null,
  voiceChannelId: null,
  gameName: null,
  mode: null,
  virtualIp: null,
  coordinatorPeerId: null,
  isCoordinator: false,
  playerCount: 0,
  participants: [],
  defaultPorts: [],
  fallbackReason: null,
};

const DEFAULT_REMOTE_PLAY_STATUS: RemotePlayStatus = {
  active: false,
  sessionId: null,
  roomCode: null,
  voiceChannelId: null,
  gameName: null,
  hostPeerId: null,
  isHost: false,
  hostIp: null,
  maxLocalPlayers: 4,
  playerCount: 0,
  globalPermissions: { gamepad: false, mouse: false, keyboard: false },
  guests: [],
  driver: null,
};

function updateChannelSessionsMap(
  prevMap: Record<string, GamingChannelSessionEntry>,
  kind: "lan" | "remotePlay",
  status: LanStatus | RemotePlayStatus | null | undefined
): Record<string, GamingChannelSessionEntry> {
  const next: Record<string, GamingChannelSessionEntry> = { ...prevMap };
  for (const [chId, entry] of Object.entries(next)) {
    if (entry?.[kind] && (!status?.active || status.voiceChannelId !== chId)) {
      const updated = { ...entry };
      delete updated[kind];
      if (!updated.lan && !updated.remotePlay) {
        delete next[chId];
      } else {
        next[chId] = updated;
      }
    }
  }
  if (status?.active && status.voiceChannelId) {
    const chId = status.voiceChannelId;
    next[chId] = {
      ...(next[chId] || {}),
      [kind]: status,
    };
  }
  return next;
}

export function dispatchGamingJoinToast({
  type,
  gameName,
  onJoin,
  t,
}: {
  type: "lan" | "remotePlay";
  gameName?: string | null;
  onJoin: () => void;
  t: TFunction;
}): void {
  const label = type === "remotePlay" ? "Remote Play" : "LAN";
  window.dispatchEvent(
    new CustomEvent("onicord:toast", {
      detail: {
        id: `gaming-join-${type}-${gameName || "session"}`,
        type: "info",
        icon: type === "remotePlay" ? "sports_esports" : "lan",
        title: t("gaming.sessionActiveTitle", {
          mode: label,
          defaultValue: `Sesión ${label} activa`,
        }),
        message: t("gaming.sessionActiveMessage", {
          game: gameName || label,
          defaultValue: `Hay una sesión de ${gameName || label} en este canal.`,
        }),
        duration: 12000,
        buttons: [
          {
            label: t("common.ignore", "Ignorar"),
            onClick: () => {},
          },
          {
            label: t("gaming.join", "Unirse"),
            variant: "primary",
            onClick: onJoin,
          },
        ],
      },
    })
  );
}

let listenersInitialized = false;
let cleanupFns: Array<() => void> = [];

export const useGamingSessionStore = create<GamingSessionStoreState>()((set, get) => ({
  lanStatus: { ...DEFAULT_LAN_STATUS },
  remotePlayStatus: { ...DEFAULT_REMOTE_PLAY_STATUS },
  lanBusy: false,
  remotePlayBusy: false,
  activeChannelSessions: {},
  currentVoiceChannelId: null,
  stageOpen: false,
  setupModal: null,
  binDownload: {},

  setCurrentVoiceChannelId: (channelId) => set({ currentVoiceChannelId: channelId || null }),
  closeSetupModal: () => set({ setupModal: null }),

  installSetupRequirement: async (id) => {
    const api = window.electronAPI;
    const modal = get().setupModal;
    if (!modal) return null;
    const mode = modal.mode || "remotePlay";
    const req =
      mode === "lan"
        ? await api?.lanInstallRequirement?.(id)
        : await api?.remotePlayInstallRequirement?.({ id, role: modal.role });
    if (req) {
      set((state) => ({
        setupModal: state.setupModal ? { ...state.setupModal, requirements: req } : null,
      }));
    }
    return req ?? null;
  },

  installAllSetupRequirements: async () => {
    const modal = get().setupModal;
    if (!modal) return null;
    const pending = (modal.requirements?.items || []).filter((i) => !i.ready);
    let latest: GamingRequirementsResult | null = modal.requirements;
    for (const item of pending) {
      latest = await get().installSetupRequirement(item.id);
    }
    return latest;
  },

  confirmSetupAndProceed: async () => {
    const modal = get().setupModal;
    if (!modal) return null;
    const mode = modal.mode || "remotePlay";
    set({ setupModal: null });
    if (mode === "lan") {
      return modal.role === "host"
        ? get().startLanHost(modal.payload, { skipSetupCheck: true })
        : get().joinLanSession(modal.payload, { skipSetupCheck: true });
    }
    if (modal.role === "host") {
      return get().startRemotePlayHost(modal.payload, { skipSetupCheck: true });
    }
    return get().joinRemotePlaySession(modal.payload, { skipSetupCheck: true });
  },

  initListeners: () => {
    if (listenersInitialized || typeof window === "undefined") return;
    const api = window.electronAPI;
    if (!api) return;
    listenersInitialized = true;

    if (api.lanGetStatus) {
      api.lanGetStatus().then((st) => {
        if (st) {
          set((state) => ({
            lanStatus: st,
            activeChannelSessions: updateChannelSessionsMap(state.activeChannelSessions, "lan", st),
          }));
        }
      }).catch(() => {});
    }

    if (api.remotePlayGetStatus) {
      api.remotePlayGetStatus().then((st) => {
        if (st) {
          set((state) => ({
            remotePlayStatus: st,
            activeChannelSessions: updateChannelSessionsMap(state.activeChannelSessions, "remotePlay", st),
          }));
        }
      }).catch(() => {});
    }

    const unsubLan = api.onLanStatusChanged?.((st) => {
      if (!st) return;
      set((state) => ({
        lanStatus: st,
        activeChannelSessions: updateChannelSessionsMap(state.activeChannelSessions, "lan", st),
      }));
    });

    const unsubRp = api.onRemotePlayStatusChanged?.((st) => {
      if (!st) return;
      set((state) => ({
        remotePlayStatus: st,
        activeChannelSessions: updateChannelSessionsMap(state.activeChannelSessions, "remotePlay", st),
        stageOpen: st.active ? state.stageOpen : false,
      }));
    });

    const unsubBin = api.onBinDownloadProgress?.((payload) => {
      if (!payload?.tool) return;
      set((state) => ({
        binDownload: {
          ...state.binDownload,
          [payload.tool]: payload,
        },
      }));

      // Gaming tools use the unified setup checklist modal for progress (UX1)
      const isErr = payload.phase === "error";
      const gamingTools = new Set(["easytier", "sunshine", "moonlightWeb", "moonlight", "vigembus"]);
      if (gamingTools.has(payload.tool)) {
        if (!isErr || get().setupModal) return;
      }

      const isDone = payload.phase === "ready";
      if (get().setupModal && !isErr) {
        return;
      }
      window.dispatchEvent(
        new CustomEvent("onicord:toast", {
          detail: {
            id: `bin-download-${payload.tool}`,
            type: isErr ? "danger" : isDone ? "success" : "info",
            icon: isErr ? "error" : isDone ? "check_circle" : "download",
            title: isDone
              ? i18n.t("gaming.downloadReady", {
                  tool: payload.tool,
                  defaultValue: `${payload.tool} listo`,
                })
              : isErr
                ? i18n.t("gaming.downloadError", {
                    tool: payload.tool,
                    defaultValue: `Error descargando ${payload.tool}`,
                  })
                : i18n.t("gaming.downloadingTool", {
                    tool: payload.tool,
                    percent: payload.percent ?? 0,
                    defaultValue: `Descargando ${payload.tool}... ${payload.percent ?? 0}%`,
                  }),
            message: isErr ? payload.error || "" : undefined,
            persistent: !isDone && !isErr,
            duration: isDone ? 3500 : isErr ? 6000 : 0,
          },
        })
      );
    });

    const handleRevokeKeybind = () => {
      const rp = get().remotePlayStatus;
      if (rp?.active && rp.isHost) {
        get().revokeAllInput();
        soundEngine.playCue("error");
        window.dispatchEvent(
          new CustomEvent("onicord:toast", {
            detail: {
              id: "remote-play-input-revoked",
              type: "warning",
              icon: "block",
              title: i18n.t("remotePlay.inputRevokedToast"),
              duration: 3000,
            },
          })
        );
      }
    };
    window.addEventListener("onicord:keybind:remote_play_revoke_input", handleRevokeKeybind);

    const unsubP2p = api.onGamingP2PEvent?.(({ type, payload }) => {
      if (!type || !payload) return;
      const chId = payload.voiceChannelId;
      if (type === "lan:join-credentials" && payload.offer) {
        // Received private LAN secrets from coordinator via directed P2P message (S3)
        if (!get().lanStatus.active) {
          get().joinLanSession({ offer: payload.offer }, { skipSetupCheck: true });
        }
      } else if (type === "lan:session-offer" && chId) {
        set((state) => ({
          activeChannelSessions: {
            ...state.activeChannelSessions,
            [chId]: {
              ...(state.activeChannelSessions[chId] || {}),
              lan: {
                active: true,
                gameName: payload.gameName,
                voiceChannelId: chId,
                playerCount: Array.isArray(payload.participants) ? payload.participants.length : 1,
              },
              lanOffer: payload,
            },
          },
        }));
        const cur = get();
        if (cur.currentVoiceChannelId === chId && !cur.lanStatus.active) {
          dispatchGamingJoinToast({
            type: "lan",
            gameName: payload.gameName,
            t: i18n.t.bind(i18n),
            onJoin: () => get().joinLanSession({ offer: payload }),
          });
        }
      } else if (type === "lan:session-close" && chId) {
        set((state) => {
          const prevEntry = state.activeChannelSessions[chId];
          if (!prevEntry) return state;
          const nextEntry = { ...prevEntry };
          delete nextEntry.lan;
          delete nextEntry.lanOffer;
          const nextMap = { ...state.activeChannelSessions };
          if (!nextEntry.lan && !nextEntry.remotePlay) delete nextMap[chId];
          else nextMap[chId] = nextEntry;
          return { activeChannelSessions: nextMap };
        });
      } else if (type === "remote-play:session-offer" && chId) {
        set((state) => ({
          activeChannelSessions: {
            ...state.activeChannelSessions,
            [chId]: {
              ...(state.activeChannelSessions[chId] || {}),
              remotePlay: {
                active: true,
                gameName: payload.gameName,
                voiceChannelId: chId,
                playerCount: 1,
              },
              remotePlayOffer: payload,
            },
          },
        }));
        const cur = get();
        if (cur.currentVoiceChannelId === chId && !cur.remotePlayStatus.active) {
          dispatchGamingJoinToast({
            type: "remotePlay",
            gameName: payload.gameName,
            t: i18n.t.bind(i18n),
            onJoin: () => get().joinRemotePlaySession({ offer: payload }),
          });
        }
      } else if (type === "remote-play:session-close" && chId) {
        set((state) => {
          const prevEntry = state.activeChannelSessions[chId];
          if (!prevEntry) return state;
          const nextEntry = { ...prevEntry };
          delete nextEntry.remotePlay;
          delete nextEntry.remotePlayOffer;
          const nextMap = { ...state.activeChannelSessions };
          if (!nextEntry.lan && !nextEntry.remotePlay) delete nextMap[chId];
          else nextMap[chId] = nextEntry;
          return { activeChannelSessions: nextMap };
        });
      }
    });

    cleanupFns = [
      unsubLan,
      unsubRp,
      unsubBin,
      unsubP2p,
      () => window.removeEventListener("onicord:keybind:remote_play_revoke_input", handleRevokeKeybind),
    ].filter((fn): fn is () => void => typeof fn === "function");
  },

  disposeListeners: () => {
    cleanupFns.forEach((fn) => {
      try {
        fn();
      } catch (_) {}
    });
    cleanupFns = [];
    listenersInitialized = false;
  },

  openStage: () => set({ stageOpen: true }),
  closeStage: () => set({ stageOpen: false }),

  notifyVoiceChannelJoined: (channelId) => {
    if (!channelId) return;
    const state = get();
    const entry = state.activeChannelSessions?.[channelId];
    if (!entry) return;
    if (entry.remotePlayOffer && !state.remotePlayStatus.active) {
      dispatchGamingJoinToast({
        type: "remotePlay",
        gameName: entry.remotePlayOffer.gameName,
        t: i18n.t.bind(i18n),
        onJoin: () => state.joinRemotePlaySession({ offer: entry.remotePlayOffer }),
      });
    } else if (entry.lanOffer && !state.lanStatus.active) {
      dispatchGamingJoinToast({
        type: "lan",
        gameName: entry.lanOffer.gameName,
        t: i18n.t.bind(i18n),
        onJoin: () => state.joinLanSession({ offer: entry.lanOffer }),
      });
    }
  },

  startLanHost: async (payload, { skipSetupCheck = false } = {}) => {
    const api = window.electronAPI;
    if (!api?.lanStartHost || get().lanBusy) return null;
    set({ lanBusy: true });
    try {
      if (!skipSetupCheck && api.lanGetRequirements) {
        const req = await api.lanGetRequirements();
        if (req && !req.allReady) {
          set({ setupModal: { mode: "lan", role: "host", payload, requirements: req } });
          return null;
        }
      }
      const status = await api.lanStartHost(payload);
      if (status) {
        set((state) => ({
          lanStatus: status,
          activeChannelSessions: updateChannelSessionsMap(state.activeChannelSessions, "lan", status),
        }));
        if (status.active) soundEngine.playCue("success");
      }
      return status;
    } finally {
      set({ lanBusy: false });
    }
  },

  joinLanSession: async (payload, { skipSetupCheck = false } = {}) => {
    const api = window.electronAPI;
    if (!api?.lanJoinSession || get().lanBusy) return null;
    set({ lanBusy: true });
    try {
      if (!skipSetupCheck && api.lanGetRequirements) {
        const req = await api.lanGetRequirements();
        if (req && !req.allReady) {
          set({ setupModal: { mode: "lan", role: "guest", payload, requirements: req } });
          return null;
        }
      }
      // If the public offer omits networkSecret, ask coordinator privately first (S3)
      const offer = payload?.offer as
        | { networkName?: string; networkSecret?: string; coordinatorPeerId?: string; sessionId?: string }
        | undefined;
      if (offer && (!offer.networkName || !offer.networkSecret) && offer.coordinatorPeerId && api.lanRequestJoinCredentials) {
        await api.lanRequestJoinCredentials({
          coordinatorPeerId: offer.coordinatorPeerId,
          sessionId: offer.sessionId,
        });
        return null;
      }
      const status = await api.lanJoinSession(payload);
      if (status) {
        set((state) => ({
          lanStatus: status,
          activeChannelSessions: updateChannelSessionsMap(state.activeChannelSessions, "lan", status),
        }));
      }
      return status;
    } finally {
      set({ lanBusy: false });
    }
  },

  leaveLanSession: async (reason = "manual") => {
    const api = window.electronAPI;
    if (!api?.lanLeaveSession) return null;
    const status = await api.lanLeaveSession(reason);
    if (status) {
      set((state) => ({
        lanStatus: status,
        activeChannelSessions: updateChannelSessionsMap(state.activeChannelSessions, "lan", status),
      }));
    }
    return status;
  },

  startRemotePlayHost: async (payload, { skipSetupCheck = false } = {}) => {
    const api = window.electronAPI;
    if (!api?.remotePlayStartHost || get().remotePlayBusy) return null;
    set({ remotePlayBusy: true });
    try {
      if (!skipSetupCheck && api.remotePlayGetRequirements) {
        const req = await api.remotePlayGetRequirements("host");
        if (req && !req.allReady) {
          set({ setupModal: { mode: "remotePlay", role: "host", payload, requirements: req } });
          return null;
        }
      }
      const status = await api.remotePlayStartHost(payload);
      if (status) {
        set((state) => ({
          remotePlayStatus: status,
          stageOpen: false,
          activeChannelSessions: updateChannelSessionsMap(state.activeChannelSessions, "remotePlay", status),
        }));
        if (status.active) soundEngine.playCue("success");
      }
      return status;
    } finally {
      set({ remotePlayBusy: false });
    }
  },

  joinRemotePlaySession: async (payload, { skipSetupCheck = false } = {}) => {
    const api = window.electronAPI;
    if (!api?.remotePlayJoinSession || get().remotePlayBusy) return null;
    set({ remotePlayBusy: true });
    try {
      if (!skipSetupCheck && api.remotePlayGetRequirements) {
        const req = await api.remotePlayGetRequirements("guest");
        if (req && !req.allReady) {
          set({ setupModal: { mode: "remotePlay", role: "guest", payload, requirements: req } });
          return null;
        }
      }
      const status = await api.remotePlayJoinSession(payload);
      if (status) {
        set((state) => ({
          remotePlayStatus: status,
          stageOpen: Boolean(status.active),
          activeChannelSessions: updateChannelSessionsMap(state.activeChannelSessions, "remotePlay", status),
        }));
      }
      return status;
    } finally {
      set({ remotePlayBusy: false });
    }
  },

  leaveRemotePlaySession: async (reason = "manual") => {
    const api = window.electronAPI;
    if (!api?.remotePlayLeaveSession) return null;
    const status = await api.remotePlayLeaveSession(reason);
    set((state) => ({
      remotePlayStatus: status || { ...DEFAULT_REMOTE_PLAY_STATUS },
      stageOpen: false,
      activeChannelSessions: updateChannelSessionsMap(
        state.activeChannelSessions,
        "remotePlay",
        status || DEFAULT_REMOTE_PLAY_STATUS
      ),
    }));
    return status;
  },

  setGlobalPermissions: async (perms) => {
    const api = window.electronAPI;
    if (!api?.remotePlaySetGlobalPermissions) return null;
    const status = await api.remotePlaySetGlobalPermissions(perms);
    if (status) set({ remotePlayStatus: status });
    return status;
  },

  revokeAllInput: async () => {
    const api = window.electronAPI;
    if (!api?.remotePlayRevokeAllInput) return null;
    const status = await api.remotePlayRevokeAllInput();
    if (status) set({ remotePlayStatus: status });
    return status;
  },

  launchNativeMoonlight: async (payload) => {
    const api = window.electronAPI;
    if (!api?.remotePlayLaunchMoonlight) return null;
    const st = get().remotePlayStatus;
    return api.remotePlayLaunchMoonlight({
      hostIp: payload?.hostIp || st.hostIp,
      appName: payload?.appName || st.gameName || "Desktop",
    });
  },
}));

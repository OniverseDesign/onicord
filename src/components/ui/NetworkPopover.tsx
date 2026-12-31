import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";

const POPOVER_FALLBACK_WIDTH = 304;
const POPOVER_FALLBACK_HEIGHT = 180;

interface NetworkPeerStats {
  ping?: number;
  packetLoss?: number;
  connectionType?: string;
  protocol?: string;
  routeKind?: string;
  rxKbps?: number;
  txKbps?: number;
  jitterMs?: number;
}

interface NetworkVoiceMember {
  peerId: string;
  nickname?: string;
  isSelf?: boolean;
  connectionType?: string;
}

interface VoiceManagerLike {
  getLivePeerStats?: () => Record<string, NetworkPeerStats>;
  subscribePeerStats?: (cb: (snapshot: Record<string, NetworkPeerStats>) => void) => () => void;
  pollPeerStatsNow?: () => void;
  peers?: Map<string, { _pc?: { connectionState?: string } }>;
}

export interface NetworkPopoverProps {
  rect?: DOMRect | { left: number; top: number; bottom: number; width: number; height: number } | null;
  networkTopology?: "mesh" | "sfu" | string;
  sfuHostId?: string | null;
  localPeerId?: string | null;
  voiceMembers?: NetworkVoiceMember[];
  managerRef?: React.RefObject<VoiceManagerLike | null> | null;
  alwaysRelay?: boolean;
  interactive?: boolean;
  onClose?: (() => void) | null;
  onReconnectVoice?: (() => void) | null;
  onOpenAudioSettings?: (() => void) | null;
}

const calculateNetworkCoords = (
  rect: NetworkPopoverProps["rect"],
  measuredEl: HTMLElement | null = null
): { top: number; left: number } => {
  if (!rect) return { top: 0, left: 0 };

  const popoverWidth = measuredEl?.offsetWidth || POPOVER_FALLBACK_WIDTH;
  const popoverHeight = measuredEl?.offsetHeight || POPOVER_FALLBACK_HEIGHT;
  const windowWidth = window.innerWidth;
  const windowHeight = window.innerHeight;

  // Left-aligned with the trigger icon, clamped inside viewport
  let left = rect.left;
  if (left + popoverWidth > windowWidth - 10) {
    left = windowWidth - popoverWidth - 10;
  }
  if (left < 10) left = 10;

  let top = rect.top - popoverHeight - 10;
  if (top < 10) {
    top = Math.min(rect.bottom + 10, windowHeight - popoverHeight - 10);
  }

  return { top, left };
};

function getRouteBadgeMeta(routeKind: string | null | undefined, isIndirectViaSfu: boolean): string {
  if (isIndirectViaSfu) {
    return "bg-onicord-accent/15 text-onicord-accent border-onicord-accent/30";
  }
  switch (routeKind) {
    case "lan":
      return "bg-onicord-success/15 text-onicord-success border-onicord-success/30";
    case "relay":
      return "bg-onicord-accent/15 text-onicord-accent border-onicord-accent/30";
    case "direct":
      return "bg-onicord-warning/15 text-onicord-warning border-onicord-warning/30";
    default:
      return "bg-onicord-tint/10 text-onicord-muted border-onicord-border";
  }
}

export default function NetworkPopover({
  rect,
  networkTopology = "mesh",
  sfuHostId = null,
  localPeerId = null,
  voiceMembers = [],
  managerRef = null,
  alwaysRelay = false,
  interactive = false,
  onClose = null,
  onReconnectVoice = null,
  onOpenAudioSettings = null,
}: NetworkPopoverProps) {
  const { t } = useTranslation();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState(() => calculateNetworkCoords(rect));
  const [peerStats, setPeerStats] = useState<Record<string, NetworkPeerStats>>(
    () => managerRef?.current?.getLivePeerStats?.() || {},
  );

  // Close pinned interactive popover on outside click or Escape
  useEffect(() => {
    if (!interactive || !onClose) return undefined;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (popoverRef.current && target && popoverRef.current.contains(target)) return;
      onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const timer = setTimeout(() => {
      window.addEventListener("pointerdown", handlePointerDown);
      window.addEventListener("keydown", handleKeyDown);
    }, 10);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [interactive, onClose]);

  // 1. Left-aligned position calculation using actual rendered dimensions
  useLayoutEffect(() => {
    if (!rect) return;
    setCoords(calculateNetworkCoords(rect, popoverRef.current));
  }, [rect, voiceMembers.length, alwaysRelay, peerStats, interactive]);

  // 2. Subscribe to unified VoiceStatsMonitor telemetry (immediate snapshot + 1.5s refresh while open)
  useEffect(() => {
    const manager = managerRef?.current;
    if (!manager) return undefined;

    const initial = manager.getLivePeerStats?.();
    if (initial) {
      setPeerStats(initial);
    }

    const unsubscribe = manager.subscribePeerStats?.((snapshot) => {
      setPeerStats(snapshot || {});
    });

    manager.pollPeerStatsNow?.();
    const intervalId = setInterval(() => {
      manager.pollPeerStatsNow?.();
    }, 1500);

    return () => {
      clearInterval(intervalId);
      unsubscribe?.();
    };
  }, [managerRef]);

  if (!rect) return null;

  const otherMembers = voiceMembers.filter((m) => !m.isSelf);
  const sfuHostMember = sfuHostId
    ? voiceMembers.find((m) => m.peerId === sfuHostId)
    : null;
  const isSfuClient =
    networkTopology === "sfu" && Boolean(sfuHostId) && sfuHostId !== localPeerId;

  // Overall health indicator color from active peer stats
  let maxPing = 0;
  let maxLoss = 0;
  let hasMeasuredStats = false;
  for (const s of Object.values(peerStats)) {
    if (typeof s?.ping === "number") {
      hasMeasuredStats = true;
      if (s.ping > maxPing) maxPing = s.ping;
    }
    if (typeof s?.packetLoss === "number" && s.packetLoss > maxLoss) {
      maxLoss = s.packetLoss;
    }
  }
  const healthDotClass = !hasMeasuredStats
    ? otherMembers.length > 0
      ? "bg-onicord-warning"
      : "bg-onicord-success"
    : maxLoss >= 5 || maxPing >= 180
      ? "bg-onicord-danger"
      : maxLoss >= 2 || maxPing >= 80
        ? "bg-onicord-warning"
        : "bg-onicord-success";

  const shortPeerId =
    localPeerId && localPeerId.length > 14
      ? `${localPeerId.slice(0, 6)}…${localPeerId.slice(-4)}`
      : localPeerId;

  return createPortal(
    <div
      ref={popoverRef}
      style={{
        position: "fixed",
        top: `${coords.top}px`,
        left: `${coords.left}px`,
      }}
      className={`onicord-popover-card w-[304px] p-3 text-left ${
        interactive ? "pointer-events-auto" : "pointer-events-none"
      }`}
    >
      <div className="flex items-center gap-2 mb-2 pb-2 border-b border-onicord-border">
        <div className={`w-2.5 h-2.5 rounded-full shrink-0 shadow-sm animate-pulse ${healthDotClass}`} />
        <div className="flex flex-col min-w-0">
          <h4 className="text-xs font-bold truncate leading-tight text-onicord-text">
            {t("network.title")}
          </h4>
          <span className="text-2xs font-medium text-onicord-accent">
            {networkTopology === "sfu" ? t("network.sfu") : t("network.mesh")}
          </span>
        </div>
        {alwaysRelay && (
          <span className="ml-auto shrink-0 px-1.5 py-0.5 rounded-md bg-onicord-accent/15 text-onicord-accent border border-onicord-accent/30 text-2xs font-bold">
            {t("network.alwaysRelayBadge", "Always Relay")}
          </span>
        )}
      </div>

      <div className="space-y-1.5 mb-2.5 max-h-[164px] overflow-y-auto minimal-scrollbar">
        {otherMembers.length === 0 ? (
          <p className="text-xs text-onicord-muted italic py-1">
            {t("network.noPeersConnected")}
          </p>
        ) : (
          otherMembers.map((m) => {
            const isIndirectViaSfu = isSfuClient && m.peerId !== sfuHostId;
            const stats = isIndirectViaSfu
              ? (sfuHostId ? peerStats[sfuHostId] || null : null)
              : peerStats[m.peerId] || null;

            const voiceLabel = isIndirectViaSfu
              ? t("network.viaSfu", "Vía SFU ({{host}})", {
                  host: sfuHostMember?.nickname || "Host",
                })
              : stats?.connectionType
                ? `${stats.connectionType}${stats.protocol ? ` · ${stats.protocol}` : ""}`
                : t("network.connectingVoice", "Negociando WebRTC…");

            const routeKind = isIndirectViaSfu ? "relay" : stats?.routeKind || null;
            const badgeClass = getRouteBadgeMeta(routeKind, isIndirectViaSfu);

            const hasPing = typeof stats?.ping === "number";
            const peerPing = stats?.ping ?? 0;
            const targetPeerId = isIndirectViaSfu ? sfuHostId : m.peerId;
            const peerConnState = targetPeerId
              ? managerRef?.current?.peers?.get?.(targetPeerId)?._pc?.connectionState
              : undefined;
            const isPeerConnected = peerConnState === "connected" || Boolean(stats?.connectionType);
            const peerDotClass = !isPeerConnected
              ? "bg-onicord-warning animate-pulse"
              : (stats?.packetLoss ?? 0) >= 5 || (hasPing && peerPing >= 180)
                ? "bg-onicord-danger"
                : (stats?.packetLoss ?? 0) >= 2 || (hasPing && peerPing >= 80)
                  ? "bg-onicord-warning"
                  : "bg-onicord-success";

            const pingColor = !hasPing
              ? "text-onicord-muted"
              : peerPing < 60 && (stats?.packetLoss ?? 0) < 2
                ? "text-onicord-success"
                : peerPing < 140 && (stats?.packetLoss ?? 0) < 5
                  ? "text-onicord-warning"
                  : "text-onicord-danger";

            const pingText = hasPing
              ? `${peerPing === 0 ? "<1ms" : `${peerPing}ms`} • ${stats?.packetLoss ?? 0}%`
              : "—";

            const hasThroughput =
              !isIndirectViaSfu &&
              (typeof stats?.rxKbps === "number" || typeof stats?.txKbps === "number");

            return (
              <div
                key={m.peerId}
                className="rounded-lg bg-onicord-mantle/70 border border-onicord-border px-2 py-1.5 space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${peerDotClass}`} />
                    <span className="text-onicord-text font-semibold truncate max-w-[140px]">
                      {m.nickname}
                    </span>
                  </div>
                  <span className={`font-mono text-2xs font-bold shrink-0 ${pingColor}`}>
                    {pingText}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`inline-flex items-center px-1.5 py-0.5 rounded border text-2xs font-semibold leading-none ${badgeClass}`}
                  >
                    {voiceLabel}
                  </span>
                  {hasThroughput && (
                    <span className="font-mono text-2xs text-onicord-muted shrink-0">
                      ↓{stats?.rxKbps ?? 0} ↑{stats?.txKbps ?? 0} kbps
                      {typeof stats?.jitterMs === "number" ? ` · ${stats.jitterMs}ms jit` : ""}
                    </span>
                  )}
                </div>

                {m.connectionType && (
                  <div className="text-2xs text-onicord-muted/80 leading-none pt-0.5">
                    {t("network.dataPlane", "P2P")}: {m.connectionType}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between gap-2 text-2xs font-mono bg-onicord-mantle px-2 py-1.5 rounded-lg border border-onicord-border text-onicord-faded">
        <span>
          <span className="text-onicord-accent font-bold">{t("network.topology")}:</span>{" "}
          {networkTopology.toUpperCase()}
        </span>
        {shortPeerId && (
          <span className="truncate" title={localPeerId ?? undefined}>
            <span className="text-onicord-accent font-bold">ID:</span> {shortPeerId}
          </span>
        )}
      </div>

      {interactive && (onReconnectVoice || onOpenAudioSettings) && (
        <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-onicord-border">
          {onReconnectVoice && (
            <button
              type="button"
              onClick={() => {
                onReconnectVoice();
                onClose?.();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 h-7 px-2 rounded-lg bg-onicord-surface hover:bg-onicord-overlay border border-onicord-border text-xs font-medium text-onicord-text transition-colors duration-fast cursor-pointer"
            >
              <MaterialIcon name="refresh" size="sm" />
              <span className="truncate">{t("network.reconnectVoice")}</span>
            </button>
          )}
          {onOpenAudioSettings && (
            <button
              type="button"
              onClick={() => {
                onOpenAudioSettings();
                onClose?.();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 h-7 px-2 rounded-lg bg-onicord-surface hover:bg-onicord-overlay border border-onicord-border text-xs font-medium text-onicord-text transition-colors duration-fast cursor-pointer"
            >
              <MaterialIcon name="tune" size="sm" />
              <span className="truncate">{t("network.audioSettings")}</span>
            </button>
          )}
        </div>
      )}
    </div>,
    document.body
  );
}

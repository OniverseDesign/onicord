/**
 * VoiceBitrateAdapter.js
 * Adaptive bitrate computation and WebRTC statistics monitoring.
 */

export interface AdaptiveAudioBitrateOptions {
  isGame?: boolean;
  isLan?: boolean;
  packetLoss?: number;
}

export interface AdaptiveAudioBitratePolicy {
  bitrate: number;
  label: string;
  stereo: boolean;
  dtx: number;
}

export interface IceClassification {
  connectionType: string | null;
  routeKind: "relay" | "lan" | "direct" | null;
  protocol: string;
}

interface RtcStatsCandidateLike {
  candidateType?: string;
  address?: string;
  ip?: string;
  protocol?: string;
}

interface RtcStatsReportLike {
  type?: string;
  kind?: string;
  selectedCandidatePairId?: string;
  selected?: boolean;
  nominated?: boolean;
  state?: string;
  bytesReceived?: number;
  bytesSent?: number;
  packetsReceived?: number;
  packetsLost?: number;
  jitter?: number;
  currentRoundTripTime?: number;
  localCandidateId?: string;
  remoteCandidateId?: string;
}

export interface PeerLiveStats {
  connected: boolean;
  connectionState: string;
  iceState: string;
  ping: number | null;
  packetLoss: number;
  jitterMs: number | null;
  rxKbps: number | null;
  txKbps: number | null;
  connectionType: string | null;
  routeKind: "relay" | "lan" | "direct" | null;
  protocol: string;
  localCandidateType: string | null;
  remoteCandidateType: string | null;
  inboundAudioBytes: number;
  inboundAudioPackets: number;
  outboundAudioBytes: number;
  packetsLost: number;
  roundTripTime: number | null;
  timestamp: number;
}

interface PrevAudioCounter {
  packetsReceived: number;
  packetsLost: number;
  totalInboundBytes: number;
  totalOutboundBytes: number;
  timestamp: number;
}

export interface VoiceStatsPeerLike {
  destroyed?: boolean;
  _pc?: RTCPeerConnection | null;
  liveStats?: PeerLiveStats;
}

export interface VoiceStatsContext {
  lanPeerIPs?: Set<string>;
  alwaysRelay?: boolean;
}

export function getAdaptiveVideoBitrate(peerCount = 1, isRealStream = true): number {
  if (peerCount <= 2) {
    return isRealStream ? 2500000 : 1500000;
  } else if (peerCount <= 4) {
    return isRealStream ? 1800000 : 1000000;
  } else if (peerCount <= 8) {
    return isRealStream ? 1200000 : 700000;
  } else {
    return isRealStream ? 800000 : 500000;
  }
}

/**
 * Adaptive Audio Bitrate Policy.
 */
export function getAdaptiveAudioBitrate(
  peerCount = 1,
  options: AdaptiveAudioBitrateOptions = {}
): AdaptiveAudioBitratePolicy {
  const { isGame = false, isLan = false, packetLoss = 0 } = options;
  if (isGame) {
    return { bitrate: 192000, label: "GAMING STEREO", stereo: true, dtx: 0 };
  }
  if (isLan) {
    return { bitrate: 128000, label: "LAN HQ", stereo: false, dtx: 1 };
  }
  // High packet loss fallback: reduce to 64 kbps with DTX to protect stability
  if (packetLoss > 4) {
    return { bitrate: 64000, label: "WAN CONSERVE", stereo: false, dtx: 1 };
  }
  // Small calls (1-4 participants) -> Studio quality 128 kbps (user's preferred quality!)
  if (peerCount <= 4) {
    return { bitrate: 128000, label: "WAN STUDIO", stereo: false, dtx: 1 };
  }
  // Medium calls (5-8 participants) -> High fidelity 96 kbps
  if (peerCount <= 8) {
    return { bitrate: 96000, label: "WAN HI-FI", stereo: false, dtx: 1 };
  }
  // Large calls (9+ participants) -> Efficient 64 kbps
  return { bitrate: 64000, label: "WAN STANDARD", stereo: false, dtx: 1 };
}

export function isPrivateCandidateIP(ip?: string | null): boolean {
  if (!ip || typeof ip !== "string") return false;
  let clean = ip.trim().toLowerCase();
  const zoneIdx = clean.indexOf("%");
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx);
  if (clean.startsWith("::ffff:")) clean = clean.slice(7);
  if (!clean) return false;
  if (clean === "::1" || clean === "127.0.0.1" || clean === "localhost") return true;
  if (clean.endsWith(".local")) return true;
  if (clean.startsWith("10.")) return true;
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(clean)) return true;
  if (clean.startsWith("192.168.")) return true;
  if (clean.startsWith("169.254.")) return true;
  if (clean.startsWith("127.")) return true;
  if (/^fe[89ab][0-9a-f]:/i.test(clean)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(clean)) return true;
  return false;
}

export function extractActiveCandidatePair(reports?: RTCStatsReport | null): RtcStatsReportLike | null {
  if (!reports || typeof reports.forEach !== "function") return null;

  let selectedPairFromTransport: RtcStatsReportLike | null = null;
  let selectedFlagPair: RtcStatsReportLike | null = null;
  let nominatedPair: RtcStatsReportLike | null = null;
  let highestBytesPair: RtcStatsReportLike | null = null;
  let maxBytes = -1;

  reports.forEach((rawReport) => {
    const report = rawReport as RtcStatsReportLike;
    if (!report) return;
    if (report.type === "transport" && report.selectedCandidatePairId && typeof reports.get === "function") {
      const candidatePair = reports.get(report.selectedCandidatePairId) as RtcStatsReportLike | undefined;
      if (candidatePair && !selectedPairFromTransport) {
        selectedPairFromTransport = candidatePair;
      }
      return;
    }
    if (report.type !== "candidate-pair") return;

    if (report.selected === true && !selectedFlagPair) {
      selectedFlagPair = report;
    }
    if (report.nominated === true && report.state === "succeeded" && !nominatedPair) {
      nominatedPair = report;
    }
    if (report.state === "succeeded") {
      const totalBytes = (report.bytesReceived || 0) + (report.bytesSent || 0);
      if (totalBytes > maxBytes) {
        maxBytes = totalBytes;
        highestBytesPair = report;
      }
    }
  });

  return selectedPairFromTransport || selectedFlagPair || nominatedPair || highestBytesPair;
}

function getIpv6Prefix64(ip: string): string | null {
  if (typeof ip !== "string" || !ip.includes(":")) return null;
  let clean = ip.trim().toLowerCase();
  const zoneIdx = clean.indexOf("%");
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx);
  if (clean.startsWith("::ffff:")) return null;
  const [head, tail] = clean.split("::");
  const headParts = head ? head.split(":").filter(Boolean) : [];
  const tailParts = tail !== undefined ? tail.split(":").filter(Boolean) : [];
  const missing = 8 - (headParts.length + tailParts.length);
  if (missing < 0) return null;
  const full =
    tail !== undefined
      ? [...headParts, ...Array(missing).fill("0"), ...tailParts]
      : headParts;
  if (full.length !== 8) return null;
  return full.slice(0, 4).map((p) => p.padStart(4, "0")).join(":");
}

export function isSameSubnetCandidate(ipA?: string | null, ipB?: string | null): boolean {
  if (!ipA || !ipB) return false;
  const cleanA = String(ipA).trim().toLowerCase().replace(/^::ffff:/, "");
  const cleanB = String(ipB).trim().toLowerCase().replace(/^::ffff:/, "");
  if (!cleanA || !cleanB) return false;
  if (cleanA === cleanB) return true;
  if (cleanA.includes(":") && cleanB.includes(":")) {
    const pA = getIpv6Prefix64(cleanA);
    const pB = getIpv6Prefix64(cleanB);
    return Boolean(pA && pB && pA === pB);
  }
  return false;
}

export function classifyIceConnection(
  localCand?: RtcStatsCandidateLike | null,
  remoteCand?: RtcStatsCandidateLike | null,
  { isVerifiedLan = false, rttMs = null }: { isVerifiedLan?: boolean; rttMs?: number | null } = {}
): IceClassification {
  if (!localCand || !remoteCand) {
    return { connectionType: null, routeKind: null, protocol: "" };
  }
  const lType = localCand.candidateType;
  const rType = remoteCand.candidateType;
  const lAddr = localCand.address || localCand.ip || "";
  const rAddr = remoteCand.address || remoteCand.ip || "";
  const protocol = String(localCand.protocol || remoteCand.protocol || "").toUpperCase();

  if (lType === "relay" || rType === "relay") {
    return { connectionType: "Relay (TURN)", routeKind: "relay", protocol };
  }
  if (lType === "host" && rType === "host") {
    if (
      isVerifiedLan ||
      !lAddr ||
      !rAddr ||
      isPrivateCandidateIP(lAddr) ||
      isPrivateCandidateIP(rAddr) ||
      isSameSubnetCandidate(lAddr, rAddr) ||
      (typeof rttMs === "number" && rttMs <= 2)
    ) {
      return { connectionType: "LAN (Direct)", routeKind: "lan", protocol };
    }
    return { connectionType: "P2P Direct (WAN)", routeKind: "direct", protocol };
  }
  if ((lType === "host" || lType === "prflx") && (rType === "host" || rType === "prflx")) {
    if (
      (isPrivateCandidateIP(lAddr) && isPrivateCandidateIP(rAddr)) ||
      (isVerifiedLan && (isPrivateCandidateIP(lAddr) || isPrivateCandidateIP(rAddr)))
    ) {
      return { connectionType: "LAN (Direct)", routeKind: "lan", protocol };
    }
    return { connectionType: "P2P Direct (STUN)", routeKind: "direct", protocol };
  }
  if (lType === "srflx" || rType === "srflx" || lType === "prflx" || rType === "prflx") {
    return { connectionType: "P2P Direct (STUN)", routeKind: "direct", protocol };
  }
  return { connectionType: "P2P Direct", routeKind: "direct", protocol };
}

export class VoiceStatsMonitor {
  _statsInterval: ReturnType<typeof setInterval> | null;
  latestStats: Map<string, PeerLiveStats>;
  _prevAudioCounters: Map<string, PrevAudioCounter>;
  _listeners: Set<(snapshot: Record<string, PeerLiveStats>) => void>;
  _polling: boolean;
  _peersMap: Map<string, VoiceStatsPeerLike> | null;
  _contextGetter: (() => VoiceStatsContext) | null;

  constructor() {
    this._statsInterval = null;
    this.latestStats = new Map();
    this._prevAudioCounters = new Map();
    this._listeners = new Set();
    this._polling = false;
    this._peersMap = null;
    this._contextGetter = null;
  }

  start(
    peersMap: Map<string, VoiceStatsPeerLike>,
    intervalMs = 3000,
    contextGetter: (() => VoiceStatsContext) | null = null
  ): void {
    this.stop();
    this._peersMap = peersMap;
    this._contextGetter = typeof contextGetter === "function" ? contextGetter : null;
    this._statsInterval = setInterval(() => {
      this.pollOnce();
    }, intervalMs);
  }

  async pollOnce() {
    if (this._polling || !this._peersMap) return;
    this._polling = true;

    try {
      const ctx = this._contextGetter ? this._contextGetter() : {};
      const activeIds = new Set(this._peersMap.keys());

      for (const staleId of this.latestStats.keys()) {
        if (!activeIds.has(staleId)) this.latestStats.delete(staleId);
      }
      for (const staleId of this._prevAudioCounters.keys()) {
        if (!activeIds.has(staleId)) this._prevAudioCounters.delete(staleId);
      }

      const promises = Array.from(this._peersMap.entries()).map(async ([peerId, peer]) => {
        if (!peer || peer.destroyed || !peer._pc) return;

        try {
          const reports = await peer._pc.getStats();
          let inboundAudioBytes = 0;
          let inboundAudioPackets = 0;
          let outboundAudioBytes = 0;
          let totalInboundBytes = 0;
          let totalOutboundBytes = 0;
          let totalLost = 0;
          let maxJitterSec: number | null = null;

          reports.forEach((rawReport) => {
            const report = rawReport as RtcStatsReportLike;
            if (report.type === "inbound-rtp") {
              totalInboundBytes += report.bytesReceived || 0;
              if (report.kind === "audio") {
                inboundAudioBytes += report.bytesReceived || 0;
                inboundAudioPackets += report.packetsReceived || 0;
                totalLost += Math.max(0, report.packetsLost || 0);
                if (typeof report.jitter === "number") {
                  maxJitterSec = maxJitterSec === null ? report.jitter : Math.max(maxJitterSec, report.jitter);
                }
              }
            } else if (report.type === "outbound-rtp") {
              totalOutboundBytes += report.bytesSent || 0;
              if (report.kind === "audio") {
                outboundAudioBytes += report.bytesSent || 0;
              }
            }
          });

          const now = Date.now();
          const prev = this._prevAudioCounters.get(peerId);
          let packetLoss = 0;
          let rxKbps: number | null = null;
          let txKbps: number | null = null;
          if (prev) {
            const deltaRecv = Math.max(0, inboundAudioPackets - prev.packetsReceived);
            const deltaLost = Math.max(0, totalLost - prev.packetsLost);
            const deltaTotal = deltaRecv + deltaLost;
            if (deltaTotal > 0) {
              packetLoss = Math.min(100, Math.max(0, Math.round((deltaLost / deltaTotal) * 100)));
            }
            const elapsedSec = (now - prev.timestamp) / 1000;
            if (elapsedSec >= 0.25) {
              const deltaRxBytes = Math.max(0, totalInboundBytes - prev.totalInboundBytes);
              const deltaTxBytes = Math.max(0, totalOutboundBytes - prev.totalOutboundBytes);
              rxKbps = Math.round((deltaRxBytes * 8) / (elapsedSec * 1000));
              txKbps = Math.round((deltaTxBytes * 8) / (elapsedSec * 1000));
              if (deltaRxBytes + deltaTxBytes > 0) {
                window.electronAPI?.reportNetworkBytes?.(deltaRxBytes + deltaTxBytes);
              }
            }
          } else {
            const total = inboundAudioPackets + totalLost;
            if (total > 0) {
              packetLoss = Math.min(100, Math.max(0, Math.round((totalLost / total) * 100)));
            }
          }
          this._prevAudioCounters.set(peerId, {
            packetsReceived: inboundAudioPackets,
            packetsLost: totalLost,
            totalInboundBytes,
            totalOutboundBytes,
            timestamp: now,
          });

          const activePair = extractActiveCandidatePair(reports);
          const ping =
            typeof activePair?.currentRoundTripTime === "number"
              ? Math.round(activePair.currentRoundTripTime * 1000)
              : null;

          const localCand =
            activePair?.localCandidateId && typeof reports.get === "function"
              ? (reports.get(activePair.localCandidateId) as RtcStatsCandidateLike | undefined) || null
              : null;
          const remoteCand =
            activePair?.remoteCandidateId && typeof reports.get === "function"
              ? (reports.get(activePair.remoteCandidateId) as RtcStatsCandidateLike | undefined) || null
              : null;

          const isVerifiedLan = Boolean(ctx?.lanPeerIPs?.has(peerId)) && !ctx?.alwaysRelay;
          const { connectionType, routeKind, protocol } = classifyIceConnection(
            localCand,
            remoteCand,
            { isVerifiedLan, rttMs: ping },
          );

          const entry: PeerLiveStats = {
            connected: peer._pc.connectionState === "connected",
            connectionState: peer._pc.connectionState || "new",
            iceState: peer._pc.iceConnectionState || "new",
            ping,
            packetLoss,
            jitterMs: maxJitterSec !== null ? Math.round(maxJitterSec * 1000) : null,
            rxKbps,
            txKbps,
            connectionType,
            routeKind,
            protocol,
            localCandidateType: localCand?.candidateType || null,
            remoteCandidateType: remoteCand?.candidateType || null,
            inboundAudioBytes,
            inboundAudioPackets,
            outboundAudioBytes,
            packetsLost: totalLost,
            roundTripTime: activePair?.currentRoundTripTime ?? null,
            timestamp: Date.now(),
          };

          this.latestStats.set(peerId, entry);
          peer.liveStats = entry;
        } catch {
          // Ignore stats errors during peer renegotiation
        }
      });

      await Promise.all(promises);

      if (this._listeners.size > 0) {
        const snapshot = this.getSnapshot();
        for (const listener of this._listeners) {
          try {
            listener(snapshot);
          } catch {}
        }
      }
    } finally {
      this._polling = false;
    }
  }

  removePeer(peerId: string): void {
    this.latestStats.delete(peerId);
    this._prevAudioCounters.delete(peerId);
  }

  stop(): void {
    if (this._statsInterval) {
      clearInterval(this._statsInterval);
      this._statsInterval = null;
    }
    this._peersMap = null;
    this._contextGetter = null;
    this._polling = false;
    this.latestStats.clear();
    this._prevAudioCounters.clear();
  }

  getPeerStats(peerId: string): PeerLiveStats | null {
    return this.latestStats.get(peerId) || null;
  }

  getSnapshot(): Record<string, PeerLiveStats> {
    return Object.fromEntries(this.latestStats.entries());
  }

  subscribe(listener: (snapshot: Record<string, PeerLiveStats>) => void): () => void {
    if (typeof listener !== "function") return () => {};
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }
}

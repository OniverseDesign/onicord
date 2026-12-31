/**
 * FigJam-style smart connector routing (orthogonal 90-degree bends & smooth curves)
 * with obstacle avoidance around shapes/stickies.
 */

export type ConnectorSide = "top" | "right" | "bottom" | "left" | string | null | undefined;

export interface Point2D {
  x: number;
  y: number;
}

export interface Rect2D {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ConnectorElement {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  fromId?: string | null;
  toId?: string | null;
  fromSide?: ConnectorSide;
  toSide?: ConnectorSide;
  style?: {
    connectorKind?: string;
    strokeWidth?: number;
    [key: string]: unknown;
  };
}

export interface BoardObstacleElement {
  id?: string;
  type?: string;
  deleted?: boolean;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface ConnectorGeometry {
  d: string;
  labelPos: Point2D;
}

function getSideNormal(side: ConnectorSide): Point2D {
  if (side === "top") return { x: 0, y: -1 };
  if (side === "right") return { x: 1, y: 0 };
  if (side === "bottom") return { x: 0, y: 1 };
  if (side === "left") return { x: -1, y: 0 };
  return { x: 0, y: 0 };
}

function segmentIntersectsRect(x1: number, y1: number, x2: number, y2: number, r: Rect2D): boolean {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);

  if (maxX < r.x || minX > r.x + r.w || maxY < r.y || minY > r.y + r.h) {
    return false;
  }
  // Axis-aligned segments
  if (Math.abs(x1 - x2) < 0.5 || Math.abs(y1 - y2) < 0.5) {
    return true;
  }
  // Diagonal sample check
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;
    if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) {
      return true;
    }
  }
  return false;
}

function buildOrthogonalPoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  fromSide: ConnectorSide,
  toSide: ConnectorSide,
  obstacles: Rect2D[]
): Point2D[] {
  const stub = 26;
  const n1 = getSideNormal(fromSide);
  const n2 = getSideNormal(toSide);

  const sx = x1 + n1.x * stub;
  const sy = y1 + n1.y * stub;
  const ex = x2 + n2.x * stub;
  const ey = y2 + n2.y * stub;

  // Candidate 1: horizontal-first midX
  const midX = (sx + ex) / 2;
  const cand1: Point2D[] = [
    { x: x1, y: y1 },
    { x: sx, y: sy },
    { x: midX, y: sy },
    { x: midX, y: ey },
    { x: ex, y: ey },
    { x: x2, y: y2 },
  ];

  // Candidate 2: vertical-first midY
  const midY = (sy + ey) / 2;
  const cand2: Point2D[] = [
    { x: x1, y: y1 },
    { x: sx, y: sy },
    { x: sx, y: midY },
    { x: ex, y: midY },
    { x: ex, y: ey },
    { x: x2, y: y2 },
  ];

  const countHits = (pts: Point2D[]): number => {
    let hits = 0;
    for (let i = 1; i < pts.length - 2; i++) {
      for (const ob of obstacles) {
        if (segmentIntersectsRect(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, ob)) {
          hits++;
        }
      }
    }
    return hits;
  };

  const preferHFirst =
    fromSide === "left" || fromSide === "right" || (!fromSide && Math.abs(ex - sx) >= Math.abs(ey - sy));
  const primary = preferHFirst ? cand1 : cand2;
  const secondary = preferHFirst ? cand2 : cand1;

  if (countHits(primary) === 0) return primary;
  if (countHits(secondary) === 0) return secondary;

  // Detour around the first blocking obstacle
  const blocker = obstacles.find((ob) => {
    for (let i = 1; i < primary.length - 2; i++) {
      if (segmentIntersectsRect(primary[i].x, primary[i].y, primary[i + 1].x, primary[i + 1].y, ob)) {
        return true;
      }
    }
    return false;
  });

  if (!blocker) return primary;

  const pad = 20;
  const topY = blocker.y - pad;
  const botY = blocker.y + blocker.h + pad;
  const leftX = blocker.x - pad;
  const rightX = blocker.x + blocker.w + pad;

  const detours: Point2D[][] = [
    [
      { x: x1, y: y1 },
      { x: sx, y: sy },
      { x: sx, y: topY },
      { x: ex, y: topY },
      { x: ex, y: ey },
      { x: x2, y: y2 },
    ],
    [
      { x: x1, y: y1 },
      { x: sx, y: sy },
      { x: sx, y: botY },
      { x: ex, y: botY },
      { x: ex, y: ey },
      { x: x2, y: y2 },
    ],
    [
      { x: x1, y: y1 },
      { x: sx, y: sy },
      { x: leftX, y: sy },
      { x: leftX, y: ey },
      { x: ex, y: ey },
      { x: x2, y: y2 },
    ],
    [
      { x: x1, y: y1 },
      { x: sx, y: sy },
      { x: rightX, y: sy },
      { x: rightX, y: ey },
      { x: ex, y: ey },
      { x: x2, y: y2 },
    ],
  ];

  let best = primary;
  let bestScore = Infinity;
  for (const d of detours) {
    const hits = countHits(d);
    let len = 0;
    for (let i = 0; i < d.length - 1; i++) {
      len += Math.hypot(d[i + 1].x - d[i].x, d[i + 1].y - d[i].y);
    }
    const score = hits * 100000 + len;
    if (score < bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

function pointsToRoundedOrthoSvg(pts: Point2D[], cornerRadius = 8): string {
  if (pts.length < 2) return "";
  // Deduplicate consecutive identical points
  const clean: Point2D[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = clean[clean.length - 1];
    if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) > 0.5) {
      clean.push(pts[i]);
    }
  }
  if (clean.length < 2) return "";
  if (clean.length === 2) {
    return `M ${clean[0].x} ${clean[0].y} L ${clean[1].x} ${clean[1].y}`;
  }

  let d = `M ${clean[0].x} ${clean[0].y} `;
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const next = clean[i + 1];
    const v1 = { x: prev.x - curr.x, y: prev.y - curr.y };
    const v2 = { x: next.x - curr.x, y: next.y - curr.y };
    const l1 = Math.hypot(v1.x, v1.y);
    const l2 = Math.hypot(v2.x, v2.y);
    const r = Math.min(cornerRadius, l1 * 0.4, l2 * 0.4);
    const p1 = { x: curr.x + (v1.x / l1) * r, y: curr.y + (v1.y / l1) * r };
    const p2 = { x: curr.x + (v2.x / l2) * r, y: curr.y + (v2.y / l2) * r };
    d += `L ${p1.x} ${p1.y} Q ${curr.x} ${curr.y} ${p2.x} ${p2.y} `;
  }
  const last = clean[clean.length - 1];
  d += `L ${last.x} ${last.y}`;
  return d;
}

function getPolylineMidpoint(pts: Point2D[], arrowOffset = 0): Point2D {
  if (!Array.isArray(pts) || pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return { x: pts[0].x, y: pts[0].y };

  let totalLen = 0;
  const segLens: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segLens.push(len);
    totalLen += len;
  }

  if (totalLen <= 0.001) {
    return {
      x: (pts[0].x + pts[pts.length - 1].x) / 2,
      y: (pts[0].y + pts[pts.length - 1].y) / 2,
    };
  }

  const effectiveArrow = Math.min(totalLen * 0.45, Math.max(0, arrowOffset));
  const half = (totalLen - effectiveArrow) / 2;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const len = segLens[i];
    if (acc + len >= half && len > 0) {
      const t = (half - acc) / len;
      return {
        x: pts[i].x + (pts[i + 1].x - pts[i].x) * t,
        y: pts[i].y + (pts[i + 1].y - pts[i].y) * t,
      };
    }
    acc += len;
  }

  const last = pts[pts.length - 1];
  return { x: last.x, y: last.y };
}

function getCubicBezierMidpoint(
  x1: number,
  y1: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  x2: number,
  y2: number,
  arrowOffset = 0
): Point2D {
  if (arrowOffset <= 0) {
    return {
      x: 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2,
      y: 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2,
    };
  }

  const steps = 24;
  const pts: Point2D[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    pts.push({
      x: mt2 * mt * x1 + 3 * mt2 * t * c1x + 3 * mt * t2 * c2x + t2 * t * x2,
      y: mt2 * mt * y1 + 3 * mt2 * t * c1y + 3 * mt * t2 * c2y + t2 * t * y2,
    });
  }
  return getPolylineMidpoint(pts, arrowOffset);
}

export function buildSmartConnectorGeometry(
  c: ConnectorElement,
  elementsMap?: Map<string, BoardObstacleElement> | null
): ConnectorGeometry {
  const { x1, y1, x2, y2, fromId, toId, fromSide, toSide } = c;
  const kind = c.style?.connectorKind || "arrow";
  const hasArrowhead = kind !== "line";
  const arrowOffset = hasArrowhead ? (c.style?.strokeWidth || 2.5) * 9 : 0;

  // Collect obstacles (shapes, stickies & images).
  // For endpoints (fromId/toId), shrink box slightly inward (-2px) so outward stubs on facing edges
  // are not flagged, while any path cutting THROUGH either connected shape IS flagged and routed around.
  const obstacles: Rect2D[] = [];
  if (elementsMap) {
    elementsMap.forEach((el) => {
      if (
        !el ||
        el.deleted ||
        (el.type !== "shape" &&
          el.type !== "sticky" &&
          el.type !== "image" &&
          el.type !== "table")
      ) {
        return;
      }
      const isEndpoint = el.id === fromId || el.id === toId;
      const pad = isEndpoint ? -2 : 8;
      obstacles.push({
        x: (el.x || 0) - pad,
        y: (el.y || 0) - pad,
        w: Math.max(2, (el.w || 0) + pad * 2),
        h: Math.max(2, (el.h || 0) + pad * 2),
      });
    });
  }

  const directBlocked = obstacles.some((ob) =>
    segmentIntersectsRect(x1, y1, x2, y2, ob)
  );

  if (kind === "elbow") {
    if (!directBlocked) {
      const n1 = getSideNormal(fromSide);
      const n2 = getSideNormal(toSide);
      const dist = Math.max(40, Math.hypot(x2 - x1, y2 - y1) * 0.4);
      const c1x = fromSide ? x1 + n1.x * dist : (x1 + x2) / 2;
      const c1y = fromSide ? y1 + n1.y * dist : y1;
      const c2x = toSide ? x2 + n2.x * dist : (x1 + x2) / 2;
      const c2y = toSide ? y2 + n2.y * dist : y2;
      return {
        d: `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`,
        labelPos: getCubicBezierMidpoint(x1, y1, c1x, c1y, c2x, c2y, x2, y2, arrowOffset),
      };
    }
    // Curved detour around obstacle using smooth quadratic spline
    const pts = buildOrthogonalPoints(x1, y1, x2, y2, fromSide, toSide, obstacles);
    return {
      d: pointsToRoundedOrthoSvg(pts, 40),
      labelPos: getPolylineMidpoint(pts, arrowOffset),
    };
  }

  // Straight / Arrow: if direct path is clear and no anchor normals force a bend, keep straight;
  // if blocked by an obstacle (or connected to sides), bend in 90-degree FigJam angles!
  if (!directBlocked && !fromSide && !toSide) {
    return {
      d: `M ${x1} ${y1} L ${x2} ${y2}`,
      labelPos: getPolylineMidpoint([{ x: x1, y: y1 }, { x: x2, y: y2 }], arrowOffset),
    };
  }
  const pts = buildOrthogonalPoints(x1, y1, x2, y2, fromSide, toSide, obstacles);
  return {
    d: pointsToRoundedOrthoSvg(pts, 8),
    labelPos: getPolylineMidpoint(pts, arrowOffset),
  };
}

export function buildSmartConnectorPath(
  c: ConnectorElement,
  elementsMap?: Map<string, BoardObstacleElement> | null
): string {
  return buildSmartConnectorGeometry(c, elementsMap).d;
}

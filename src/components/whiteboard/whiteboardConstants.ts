export interface WbColorTheme {
  id: string;
  fill: string;
  stroke: string;
  label: string;
}

export interface WbShapeOption {
  kind: string;
  label: string;
  icon: string;
}

export interface WbConnectorOption {
  kind: string;
  label: string;
  icon: string;
}

export interface WbTextSizeOption {
  id: string;
  label: string;
  short: string;
  fontSize: number;
  lineHeight: number;
  cssVar: string;
  lhVar: string;
}

export interface WbTextWeightOption {
  value: number;
  label: string;
}

export interface WbBrushWidthOption {
  value: number;
  label: string;
  isHighlighter?: boolean;
}

export interface WbElementStyle {
  fontSizeToken?: string;
  fontSize?: number;
  [key: string]: unknown;
}

export interface WbPoint {
  x: number;
  y: number;
}

export interface WbElementLike {
  id: string;
  updatedAt?: number;
  [key: string]: unknown;
}

export const WB_COLORS: WbColorTheme[] = [
  { id: "lavender", fill: "#D8B4FE", stroke: "#6B21A8", label: "Lavanda" },
  { id: "yellow", fill: "#FEF08A", stroke: "#854D0E", label: "Amarillo" },
  { id: "coral", fill: "#FCA5A5", stroke: "#991B1B", label: "Coral" },
  { id: "mint", fill: "#86EFAC", stroke: "#166534", label: "Menta" },
  { id: "sky", fill: "#7DD3FC", stroke: "#075985", label: "Cielo" },
  { id: "peach", fill: "#FDBA74", stroke: "#9A3412", label: "Durazno" },
  { id: "white", fill: "#F4F4F5", stroke: "#3F3F46", label: "Blanco" },
  { id: "slate", fill: "#27272A", stroke: "#71717A", label: "Oscuro" },
];

export const WB_PEN_COLORS: string[] = [
  "#FFFFFF",
  "#38BDF8",
  "#A78BFA",
  "#F472B6",
  "#FACC15",
  "#4ADE80",
  "#FB923C",
  "#EF4444",
];

export const WB_SHAPES: WbShapeOption[] = [
  { kind: "rect", label: "Rectangle", icon: "crop_square" },
  { kind: "circle", label: "Circle", icon: "circle" },
  { kind: "diamond", label: "Diamond", icon: "diamond" },
  { kind: "triangle", label: "Triangle", icon: "change_history" },
  { kind: "pill", label: "Pill", icon: "rounded_corner" },
  { kind: "cylinder", label: "Database", icon: "database" },
];

export const WB_CONNECTORS: WbConnectorOption[] = [
  { kind: "arrow", label: "Straight arrow", icon: "north_east" },
  { kind: "line", label: "Straight line", icon: "horizontal_rule" },
  { kind: "elbow", label: "Elbow connector", icon: "turn_right" },
];

export const WB_STAMPS: string[] = ["👍", "❤️", "🔥", "🎉", "⭐", "👀"];

export const WB_TEXT_SIZES: WbTextSizeOption[] = [
  {
    id: "xs",
    label: "Extra small",
    short: "XS",
    fontSize: 12,
    lineHeight: 16,
    cssVar: "var(--font-size-xs, 12px)",
    lhVar: "var(--line-height-xs, 16px)",
  },
  {
    id: "sm",
    label: "Small",
    short: "S",
    fontSize: 14,
    lineHeight: 20,
    cssVar: "var(--font-size-sm, 14px)",
    lhVar: "var(--line-height-sm, 20px)",
  },
  {
    id: "base",
    label: "Medium",
    short: "M",
    fontSize: 15,
    lineHeight: 22,
    cssVar: "var(--font-size-base, 15px)",
    lhVar: "var(--line-height-base, 22px)",
  },
  {
    id: "lg",
    label: "Large",
    short: "L",
    fontSize: 18,
    lineHeight: 24,
    cssVar: "var(--font-size-lg, 18px)",
    lhVar: "var(--line-height-lg, 24px)",
  },
  {
    id: "2xl",
    label: "Extra large",
    short: "XL",
    fontSize: 24,
    lineHeight: 30,
    cssVar: "var(--font-size-2xl, 24px)",
    lhVar: "var(--line-height-2xl, 30px)",
  },
  {
    id: "3xl",
    label: "Huge",
    short: "2XL",
    fontSize: 30,
    lineHeight: 36,
    cssVar: "var(--font-size-3xl, 30px)",
    lhVar: "var(--line-height-3xl, 36px)",
  },
];

export const WB_TEXT_WEIGHTS: WbTextWeightOption[] = [
  { value: 300, label: "Light" },
  { value: 400, label: "Regular" },
  { value: 700, label: "Bold" },
];

export function resolveWbTextSize(
  style: WbElementStyle | null | undefined,
  fallbackId = "sm"
): WbTextSizeOption {
  if (style?.fontSizeToken) {
    const byToken = WB_TEXT_SIZES.find((s) => s.id === style.fontSizeToken);
    if (byToken) return byToken;
  }
  if (typeof style?.fontSize === "number") {
    const byPx = WB_TEXT_SIZES.find((s) => s.fontSize === style.fontSize);
    if (byPx) return byPx;
  }
  return WB_TEXT_SIZES.find((s) => s.id === fallbackId) || WB_TEXT_SIZES[1];
}

/**
 * Deterministic per-user color theme from WB_COLORS (excluding white/slate)
 */
export function getUserColorTheme(userId: string | number | null | undefined): WbColorTheme {
  const palette = WB_COLORS.filter((c) => c.id !== "white" && c.id !== "slate");
  if (!userId) return palette[0];
  let hash = 0;
  const str = String(userId);
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

export const WB_BRUSH_WIDTHS: WbBrushWidthOption[] = [
  { value: 2, label: "Fino" },
  { value: 4, label: "Normal" },
  { value: 8, label: "Grueso" },
  { value: 18, label: "Resaltador", isHighlighter: true },
];

export function createWbId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `wb_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function screenToWorld(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number },
  pan: WbPoint,
  zoom: number
): WbPoint {
  return {
    x: (clientX - rect.left - pan.x) / zoom,
    y: (clientY - rect.top - pan.y) / zoom,
  };
}

export function worldToScreen(wx: number, wy: number, pan: WbPoint, zoom: number): WbPoint {
  return {
    x: wx * zoom + pan.x,
    y: wy * zoom + pan.y,
  };
}

/**
 * Computes distance from point (px, py) to segment (x1, y1)-(x2, y2)
 */
export function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/**
 * Merges remote whiteboard element map with local elements using LWW (updatedAt).
 */
export function mergeWhiteboardElements<T extends WbElementLike>(
  localMap: Map<string, T>,
  remoteList: T[] | null | undefined
): Map<string, T> {
  if (!Array.isArray(remoteList) || remoteList.length === 0) return localMap;
  const next = new Map(localMap);
  let changed = false;
  for (const item of remoteList) {
    if (!item || !item.id) continue;
    const existing = next.get(item.id);
    if (!existing || (item.updatedAt || 0) >= (existing.updatedAt || 0)) {
      next.set(item.id, item);
      changed = true;
    }
  }
  return changed ? next : localMap;
}

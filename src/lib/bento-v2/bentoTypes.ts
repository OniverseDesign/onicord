export interface BentoConstraints {
  minW: number;
  minH: number;
  maxW: number;
  maxH: number;
}

export interface BentoGeo {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type BentoSizeMode = "micro" | "strip" | "pillar" | "compact" | "expanded" | "standard";

export interface SurfaceOption {
  id: string;
  label: string;
  swatchClass?: string;
  accentToken?: string;
  cssVar?: string;
  isDarkSurface: boolean;
  isDuotone?: boolean;
  group: "solid" | "duotone";
}

export const GRID_COLS = 12;
export const MIN_VISIBLE_ROWS = 6;
export const GRID_GAP_PX = 10;

export const DEFAULT_CONSTRAINTS: BentoConstraints = {
  minW: 1,
  minH: 1,
  maxW: 12,
  maxH: 8,
};

const MOCHA_ACCENTS = [
  { token: "accent", label: "Accent", cssVar: "--onicord-accent-rgb" },
  { token: "rosewater", label: "Rosewater", cssVar: "--onicord-rosewater" },
  { token: "flamingo", label: "Flamingo", cssVar: "--onicord-flamingo" },
  { token: "pink", label: "Pink", cssVar: "--onicord-pink" },
  { token: "mauve", label: "Mauve", cssVar: "--onicord-mauve" },
  { token: "red", label: "Red", cssVar: "--onicord-red" },
  { token: "maroon", label: "Maroon", cssVar: "--onicord-maroon" },
  { token: "peach", label: "Peach", cssVar: "--onicord-peach" },
  { token: "yellow", label: "Yellow", cssVar: "--onicord-yellow" },
  { token: "success", label: "Green", cssVar: "--onicord-success" },
  { token: "teal", label: "Teal", cssVar: "--onicord-teal" },
  { token: "sky", label: "Sky", cssVar: "--onicord-sky" },
  { token: "sapphire", label: "Sapphire", cssVar: "--onicord-sapphire" },
  { token: "blue", label: "Blue", cssVar: "--onicord-blue" },
];

export const SOLID_SURFACE_OPTIONS: SurfaceOption[] = [
  { id: "dark", label: "Mocha Base", swatchClass: "bg-onicord-base border-onicord-border-strong", isDarkSurface: true, group: "solid" },
  { id: "obsidian", label: "Mocha Crust", swatchClass: "bg-onicord-dark border-onicord-border-strong", isDarkSurface: true, group: "solid" },
  ...MOCHA_ACCENTS.map((c) => ({
    id: c.token,
    label: c.label,
    swatchClass: `bg-onicord-${c.token}`,
    isDarkSurface: false,
    group: "solid" as const,
  })),
];

export const DUOTONE_SURFACE_OPTIONS: SurfaceOption[] = MOCHA_ACCENTS.map((c) => ({
  id: `duo-${c.token}`,
  label: `${c.label} · Duotone`,
  accentToken: c.token,
  cssVar: c.cssVar,
  isDarkSurface: true,
  isDuotone: true,
  group: "duotone" as const,
}));

export const SURFACE_OPTIONS: SurfaceOption[] = [...SOLID_SURFACE_OPTIONS, ...DUOTONE_SURFACE_OPTIONS];

const DUOTONE_CSS_VAR_MAP: Record<string, string | undefined> = Object.fromEntries(
  DUOTONE_SURFACE_OPTIONS.map((opt) => [opt.id, opt.cssVar])
);

export function getDuotoneCssVar(surfaceId: string): string | null {
  return DUOTONE_CSS_VAR_MAP[surfaceId] || null;
}

export function isDarkSurfaceId(surfaceId?: string | null): boolean {
  return (
    !surfaceId ||
    surfaceId === "dark" ||
    surfaceId === "obsidian" ||
    surfaceId.startsWith("duo-")
  );
}

export function clampGeo(
  geo?: Partial<BentoGeo> | null,
  constraints: Partial<BentoConstraints> = DEFAULT_CONSTRAINTS
): BentoGeo {
  const minW = Math.max(1, Math.min(GRID_COLS, constraints?.minW ?? DEFAULT_CONSTRAINTS.minW));
  const minH = Math.max(1, constraints?.minH ?? DEFAULT_CONSTRAINTS.minH);
  const maxW = Math.max(minW, Math.min(GRID_COLS, constraints?.maxW ?? DEFAULT_CONSTRAINTS.maxW));
  const maxH = Math.max(minH, constraints?.maxH ?? DEFAULT_CONSTRAINTS.maxH);

  const rawW = Number(geo?.w);
  const rawH = Number(geo?.h);
  const rawX = Number(geo?.x);
  const rawY = Number(geo?.y);

  const w = Math.round(Math.max(minW, Math.min(maxW, Number.isFinite(rawW) ? rawW : minW)));
  const h = Math.round(Math.max(minH, Math.min(maxH, Number.isFinite(rawH) ? rawH : minH)));
  const x = Math.round(Math.max(1, Math.min(GRID_COLS - w + 1, Number.isFinite(rawX) ? rawX : 1)));
  const y = Math.round(Math.max(1, Math.min(200, Number.isFinite(rawY) ? rawY : 1)));

  return { x, y, w, h };
}

export function computeSizeMode(cols: number, rows: number, widthPx = 0, heightPx = 0): BentoSizeMode {
  const safeCols = Math.max(1, cols || 1);
  const safeRows = Math.max(1, rows || 1);
  const area = safeCols * safeRows;
  const aspectRatio = heightPx > 0 ? widthPx / heightPx : safeCols / safeRows;

  if (area <= 2) return "micro";
  if ((safeRows === 1 && safeCols >= 3) || (aspectRatio >= 1.85 && safeRows <= 2)) {
    return "strip";
  }
  if ((safeCols === 1 && safeRows >= 3) || (aspectRatio <= 0.62 && safeCols <= 2)) {
    return "pillar";
  }
  if (area <= 6) return "compact";
  if (area >= 15) return "expanded";
  return "standard";
}

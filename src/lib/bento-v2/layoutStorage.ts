import { clampGeo, DEFAULT_CONSTRAINTS, GRID_COLS, type BentoConstraints, type BentoGeo } from "./bentoTypes";
import {
  cloneLayout,
  compactVertical,
  findOpenSlot,
  pushDownCascading,
  type BentoConstraintsMap,
  type BentoLayout,
} from "./collisionSolver";

export interface BentoWidgetConfigLike extends Partial<BentoConstraints> {
  id: string;
  defaultHidden?: boolean;
  defaultGeo?: Partial<BentoGeo>;
}

export interface BentoV2State {
  layout: BentoLayout;
  styles: Record<string, string>;
  hiddenIds: string[];
}

export const DEFAULT_V2_LAYOUT: BentoLayout = {
  hora: { x: 1, y: 1, w: 3, h: 3 },
  weather: { x: 4, y: 1, w: 3, h: 2 },
  hardware: { x: 4, y: 3, w: 3, h: 1 },
  ares: { x: 7, y: 1, w: 3, h: 3 },
  sketchpad: { x: 10, y: 1, w: 3, h: 6 },
  "music-player": { x: 1, y: 4, w: 3, h: 3 },
  gaming_stats: { x: 4, y: 4, w: 3, h: 3 },
  conexion: { x: 7, y: 4, w: 3, h: 3 },
};

export const V2_LAYOUT_STORAGE_KEY = "onicord_dashboard_v2_layout";
export const V2_STYLES_STORAGE_KEY = "onicord_dashboard_v2_styles";
export const V2_HIDDEN_STORAGE_KEY = "onicord_dashboard_v2_hidden";
export const V2_GRID_META_KEY = "onicord_dashboard_v2_grid_cols";

function safeParseJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return (parsed as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export function buildConstraintsMap(configs: BentoWidgetConfigLike[] = []): BentoConstraintsMap {
  const map: BentoConstraintsMap = {};
  configs.forEach((cfg) => {
    map[cfg.id] = {
      minW: cfg.minW ?? DEFAULT_CONSTRAINTS.minW,
      minH: cfg.minH ?? DEFAULT_CONSTRAINTS.minH,
      maxW: cfg.maxW ?? DEFAULT_CONSTRAINTS.maxW,
      maxH: cfg.maxH ?? DEFAULT_CONSTRAINTS.maxH,
    };
  });
  return map;
}

export function loadV2State(configs: BentoWidgetConfigLike[] = []): BentoV2State {
  const savedLayout = safeParseJson<BentoLayout | null>(V2_LAYOUT_STORAGE_KEY, null);
  const savedStyles = safeParseJson<Record<string, unknown>>(V2_STYLES_STORAGE_KEY, {});
  const savedHidden = safeParseJson<unknown[]>(V2_HIDDEN_STORAGE_KEY, []);

  const hiddenSet = new Set<string>(
    Array.isArray(savedHidden) ? savedHidden.filter((id): id is string => typeof id === "string") : []
  );
  const constraintsMap = buildConstraintsMap(configs);

  let layout: BentoLayout = {};
  const hasSavedLayout = Boolean(savedLayout && typeof savedLayout === "object");
  let savedCols: string | null = null;
  try {
    savedCols = localStorage.getItem(V2_GRID_META_KEY);
  } catch {}
  const needsScaleMigration = hasSavedLayout && savedCols === "24";

  let sourceLayout: BentoLayout = hasSavedLayout && savedLayout ? savedLayout : DEFAULT_V2_LAYOUT;
  if (needsScaleMigration && savedLayout) {
    const migrated: BentoLayout = {};
    Object.keys(savedLayout).forEach((key) => {
      const g = savedLayout[key];
      if (!g || typeof g !== "object") return;
      migrated[key] = {
        x: Math.floor((Math.max(1, Number(g.x) || 1) - 1) / 2) + 1,
        y: Math.floor((Math.max(1, Number(g.y) || 1) - 1) / 2) + 1,
        w: Math.max(1, Math.round((Number(g.w) || 2) / 2)),
        h: Math.max(1, Math.round((Number(g.h) || 2) / 2)),
      };
    });
    sourceLayout = migrated;
  }

  configs.forEach((cfg) => {
    if (hiddenSet.has(cfg.id)) return;
    if (!sourceLayout[cfg.id] && cfg.defaultHidden) {
      hiddenSet.add(cfg.id);
      return;
    }
    const candidate = sourceLayout[cfg.id] || cfg.defaultGeo || DEFAULT_V2_LAYOUT[cfg.id];
    if (candidate) {
      layout[cfg.id] = clampGeo(candidate, constraintsMap[cfg.id]);
    }
  });

  // Resolve any overlaps cleanly first
  layout = pushDownCascading(layout);

  // Place any newly discovered widgets (e.g. plugins) that were not in sourceLayout
  configs.forEach((cfg) => {
    if (hiddenSet.has(cfg.id) || layout[cfg.id]) return;
    const baseGeo = clampGeo(cfg.defaultGeo || { x: 1, y: 1, w: 3, h: 3 }, constraintsMap[cfg.id]);
    layout[cfg.id] = findOpenSlot(layout, baseGeo.w, baseGeo.h);
  });

  layout = compactVertical(layout);

  if (needsScaleMigration) {
    saveV2Layout(layout);
  }

  const styles: Record<string, string> = {};
  if (savedStyles && typeof savedStyles === "object") {
    Object.keys(savedStyles).forEach((k) => {
      if (typeof savedStyles[k] === "string") {
        styles[k] = savedStyles[k] as string;
      }
    });
  }

  return {
    layout,
    styles,
    hiddenIds: Array.from(hiddenSet),
  };
}

export function saveV2Layout(layout: BentoLayout): void {
  try {
    localStorage.setItem(V2_LAYOUT_STORAGE_KEY, JSON.stringify(cloneLayout(layout)));
    localStorage.setItem(V2_GRID_META_KEY, String(GRID_COLS));
  } catch {}
}

export function saveV2Styles(styles?: Record<string, string> | null): void {
  try {
    localStorage.setItem(V2_STYLES_STORAGE_KEY, JSON.stringify(styles || {}));
  } catch {}
}

export function saveV2Hidden(hiddenIds?: string[] | null): void {
  try {
    localStorage.setItem(V2_HIDDEN_STORAGE_KEY, JSON.stringify(Array.isArray(hiddenIds) ? hiddenIds : []));
  } catch {}
}

export function resetV2All(): void {
  try {
    localStorage.removeItem(V2_LAYOUT_STORAGE_KEY);
    localStorage.removeItem(V2_STYLES_STORAGE_KEY);
    localStorage.removeItem(V2_HIDDEN_STORAGE_KEY);
    localStorage.removeItem(V2_GRID_META_KEY);
  } catch {}
}

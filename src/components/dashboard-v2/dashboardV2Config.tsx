import type { ComponentType } from "react";
import HoraWidgetV2 from "./widgets/HoraWidgetV2";
import WeatherWidgetV2 from "./widgets/WeatherWidgetV2";
import HardwareWidgetV2 from "./widgets/HardwareWidgetV2";
import MusicPlayerWidgetV2 from "./widgets/MusicPlayerWidgetV2";
import ActivityWidgetV2 from "./widgets/ActivityWidgetV2";
import ConexionWidgetV2 from "./widgets/ConexionWidgetV2";
import FilesWidgetV2 from "./widgets/FilesWidgetV2";
import SketchpadWidgetV2 from "./widgets/SketchpadWidgetV2";
import NewsWidgetV2 from "./widgets/NewsWidgetV2";
import PluginWidgetAdapterV2 from "./widgets/PluginWidgetAdapterV2";

export interface V2WidgetGeo {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PluginWidgetMeta {
  fullId: string;
  title?: string;
  badgeText?: string;
  description?: string;
  bgVariant?: string;
  defaultGeo?: V2WidgetGeo;
  minW?: number;
  minH?: number;
  maxW?: number;
  maxH?: number;
  [key: string]: unknown;
}

export interface V2WidgetConfig {
  id: string;
  title: string;
  description: string;
  icon: string;
  defaultSurface: string;
  defaultGeo: V2WidgetGeo;
  minW: number;
  minH: number;
  maxW: number;
  maxH: number;
  isV2Native: boolean;
  defaultHidden?: boolean;
  isPlugin?: boolean;
  pluginMeta?: PluginWidgetMeta;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  component: ComponentType<any>;
}

export const V2_WIDGET_REGISTRY: V2WidgetConfig[] = [
  {
    id: "hora",
    title: "Hora",
    description: "Reloj adaptable Swiss, LED Matrix y Analógico",
    icon: "schedule",
    defaultSurface: "pink",
    defaultGeo: { x: 1, y: 1, w: 3, h: 3 },
    minW: 1,
    minH: 1,
    maxW: 12,
    maxH: 6,
    isV2Native: true,
    component: HoraWidgetV2,
  },
  {
    id: "weather",
    title: "Clima",
    description: "Temperatura actual, min/max y pronóstico por hora",
    icon: "partly_cloudy_day",
    defaultSurface: "sky",
    defaultGeo: { x: 4, y: 1, w: 3, h: 2 },
    minW: 1,
    minH: 1,
    maxW: 12,
    maxH: 6,
    isV2Native: true,
    component: WeatherWidgetV2,
  },
  {
    id: "hardware",
    title: "Rendimiento",
    description: "CPU, RAM, Red y Ping con anillos y barras interactivas",
    icon: "memory",
    defaultSurface: "dark",
    defaultGeo: { x: 4, y: 3, w: 3, h: 1 },
    minW: 1,
    minH: 1,
    maxW: 12,
    maxH: 6,
    isV2Native: true,
    component: HardwareWidgetV2,
  },
  {
    id: "music-player",
    title: "Música",
    description: "Reproductor full-bleed, cola e historial",
    icon: "music_note",
    defaultSurface: "dark",
    defaultGeo: { x: 1, y: 4, w: 3, h: 3 },
    minW: 1,
    minH: 1,
    maxW: 12,
    maxH: 6,
    isV2Native: true,
    component: MusicPlayerWidgetV2,
  },
  {
    id: "gaming_stats",
    title: "Actividad",
    description: "Presencia en vivo y barras proporcionales de uso",
    icon: "sports_esports",
    defaultSurface: "dark",
    defaultGeo: { x: 4, y: 4, w: 3, h: 3 },
    minW: 1,
    minH: 1,
    maxW: 12,
    maxH: 6,
    isV2Native: true,
    component: ActivityWidgetV2,
  },
  {
    id: "conexion",
    title: "Conexión Mesh",
    description: "Radar P2P adaptativo y salud del enjambre",
    icon: "hub",
    defaultSurface: "sapphire",
    defaultGeo: { x: 7, y: 4, w: 3, h: 3 },
    minW: 1,
    minH: 1,
    maxW: 12,
    maxH: 6,
    isV2Native: true,
    component: ConexionWidgetV2,
  },
  {
    id: "ares",
    title: "Archivos P2P",
    description: "Split enviados/recibidos e índice de archivos",
    icon: "folder_shared",
    defaultSurface: "success",
    defaultGeo: { x: 7, y: 1, w: 3, h: 3 },
    minW: 1,
    minH: 1,
    maxW: 12,
    maxH: 6,
    isV2Native: true,
    component: FilesWidgetV2,
  },
  {
    id: "sketchpad",
    title: "Pizarra",
    description: "Canvas colaborativo con dot-grid y dock flotante",
    icon: "draw",
    defaultSurface: "dark",
    defaultGeo: { x: 10, y: 1, w: 3, h: 6 },
    minW: 2,
    minH: 1,
    maxW: 12,
    maxH: 8,
    isV2Native: true,
    component: SketchpadWidgetV2,
  },
  {
    id: "news",
    title: "Noticias",
    description: "Feed estilo Discover con tus topics y fuentes RSS",
    icon: "newspaper",
    defaultSurface: "dark",
    defaultGeo: { x: 1, y: 1, w: 3, h: 3 },
    minW: 1,
    minH: 1,
    maxW: 12,
    maxH: 6,
    isV2Native: true,
    defaultHidden: true,
    component: NewsWidgetV2,
  },
];

export function buildCombinedV2Configs(
  pluginWidgets: PluginWidgetMeta[] = []
): V2WidgetConfig[] {
  const pluginConfigs: V2WidgetConfig[] = (pluginWidgets || []).map((pw) => ({
    id: pw.fullId,
    title: pw.title || pw.badgeText || "Addon",
    description: pw.description || "Widget de complemento",
    icon: "extension",
    defaultSurface: pw.bgVariant || "dark",
    defaultGeo: pw.defaultGeo || { x: 1, y: 1, w: 3, h: 3 },
    minW: pw.minW || 2,
    minH: pw.minH || 2,
    maxW: pw.maxW || 12,
    maxH: pw.maxH || 8,
    isV2Native: false,
    isPlugin: true,
    pluginMeta: pw,
    component: PluginWidgetAdapterV2,
  }));

  return [...V2_WIDGET_REGISTRY, ...pluginConfigs];
}

/**
 * Onicord Plugin Utilities & Classification Engine
 */

import type { TFunction } from "i18next";

export type PluginScope = "server" | "client" | "hybrid";

export interface PluginLocalizedEntry {
  name?: string;
  description?: string;
  commands?: Record<string, unknown>;
}

export interface PluginLike {
  id?: string;
  name?: string;
  description?: string;
  scope?: string;
  permissions?: string[];
  commands?: unknown;
  dashboardWidgets?: unknown;
  locales?: Record<string, PluginLocalizedEntry | undefined>;
}

export interface PluginLocalizedMeta {
  name: string;
  description: string;
  commands?: Record<string, unknown>;
}

export interface ScopeBadgeInfo {
  key: PluginScope;
  label: string;
  description: string;
  icon: string;
  badgeClass: string;
}

/**
 * Compares two semantic version strings (e.g. v1.0.0 vs v1.0.1).
 * Returns true if catalogVer is strictly newer than installedVer.
 */
export function isNewerVersion(catalogVer?: string | null, installedVer?: string | null): boolean {
  if (!catalogVer || !installedVer) return false;
  const clean = (v: string): number[] =>
    String(v)
      .replace(/^v/i, "")
      .trim()
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  const v1 = clean(catalogVer);
  const v2 = clean(installedVer);
  for (let i = 0; i < Math.max(v1.length, v2.length); i++) {
    const num1 = v1[i] || 0;
    const num2 = v2[i] || 0;
    if (num1 > num2) return true;
    if (num1 < num2) return false;
  }
  return false;
}

export function getPluginLocalizedMeta(
  plugin: PluginLike | null | undefined,
  language = "es"
): PluginLocalizedMeta {
  if (!plugin) return { name: "", description: "" };
  const langKey = String(language || "en").substring(0, 2).toLowerCase();
  const localized = plugin.locales?.[langKey];

  return {
    name: localized?.name || plugin.name || plugin.id || "",
    description: localized?.description || plugin.description || "",
    commands: localized?.commands || {},
  };
}

/**
 * Determines the operational scope of an addon/plugin.
 */
export function getPluginScope(manifest?: PluginLike | null): PluginScope {
  if (!manifest) return "client";

  // 1. Explicit declaration if present in manifest or catalog
  if (
    manifest.scope === "server" ||
    manifest.scope === "client" ||
    manifest.scope === "hybrid"
  ) {
    return manifest.scope;
  }

  const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  const hasServerCapabilities =
    perms.includes("ui.plugin_island") ||
    perms.includes("p2p.network") ||
    perms.includes("chat.read") ||
    perms.includes("chat.send") ||
    (Array.isArray(manifest.commands) && manifest.commands.length > 0) ||
    Boolean(manifest.commands);

  const hasDashboardCapabilities =
    (Array.isArray(manifest.dashboardWidgets) && manifest.dashboardWidgets.length > 0) ||
    Boolean(manifest.dashboardWidgets) ||
    perms.includes("ui.custom_widget");

  if (hasServerCapabilities && hasDashboardCapabilities) {
    return "hybrid";
  }
  if (hasServerCapabilities) {
    return "server";
  }
  return "client";
}

/**
 * Returns visual metadata for the scope badge to render in UI components.
 */
export function getScopeBadgeInfo(
  scope?: string | null,
  t: TFunction | ((key: string, fallback: string) => string) = (_key: string, fallback: string) => fallback
): ScopeBadgeInfo {
  switch (scope) {
    case "server":
      return {
        key: "server",
        label: t("plugins.scope.server", "Servidor"),
        description: t("plugins.scope.serverDesc", "Pensado para salas y servidores colaborativos"),
        icon: "groups",
        badgeClass: "bg-onicord-info/15 border-onicord-info/30 text-onicord-info",
      };
    case "hybrid":
      return {
        key: "hybrid",
        label: t("plugins.scope.hybrid", "Híbrido"),
        description: t("plugins.scope.hybridDesc", "Combina widgets personales con funciones para servidores"),
        icon: "hub",
        badgeClass: "bg-onicord-warning/15 border-onicord-warning/30 text-onicord-warning",
      };
    case "client":
    default:
      return {
        key: "client",
        label: t("plugins.scope.client", "Personal"),
        description: t("plugins.scope.clientDesc", "Funciona de forma local e independiente en tu equipo"),
        icon: "dashboard",
        badgeClass: "bg-onicord-accent/15 border-onicord-accent/30 text-onicord-accent",
      };
  }
}

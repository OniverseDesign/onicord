import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";

export type ServerPluginRef = string | { id?: string; [key: string]: unknown };

export interface PluginBannerNoticeProps {
  serverPlugins?: ServerPluginRef[];
}

export default function PluginBannerNotice({ serverPlugins = [] }: PluginBannerNoticeProps) {
  const { t } = useTranslation();
  const [missingPlugins, setMissingPlugins] = useState<ServerPluginRef[]>([]);
  const [dismissed, setDismissed] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (!serverPlugins || serverPlugins.length === 0 || dismissed) return;

    if (window.electronAPI?.listPlugins) {
      window.electronAPI.listPlugins().then((rawLocal) => {
        const localPlugins = (Array.isArray(rawLocal) ? rawLocal : []) as Array<{ id?: string }>;
        const localIds = new Set(localPlugins.map((p) => p.id));
        const missing = serverPlugins.filter((sp) => {
          const spId = typeof sp === "string" ? sp : sp?.id;
          return !localIds.has(spId);
        });
        setMissingPlugins(missing);
      });
    }
  }, [serverPlugins, dismissed]);

  if (dismissed || missingPlugins.length === 0) {
    return null;
  }

  const handleInstallClick = async () => {
    setInstalling(true);
    let remoteFailed = false;

    try {
      // 1. Attempt unattended download and install from GitHub with 5s timeout
      for (const plugin of missingPlugins) {
        const pluginId = typeof plugin === "string" ? plugin : plugin?.id;
        if (pluginId && window.electronAPI?.downloadAndInstallPlugin) {
          await window.electronAPI.downloadAndInstallPlugin(pluginId);
        }
      }
    } catch (err) {
      console.warn("⚠️ Descarga remota desde GitHub falló o expiró el tiempo límite. Activando selector local...", err);
      remoteFailed = true;
    }

    // 2. Fallback: If remote download failed/timed out, open local file installer dialog
    if (remoteFailed) {
      try {
        if (window.electronAPI?.installPluginDialog) {
          await window.electronAPI.installPluginDialog();
        }
      } catch (dialogErr) {
        console.error("Error abriendo diálogo de instalación local:", dialogErr);
      }
    }

    // 3. Reload local plugin registry after installation
    try {
      if (window.electronAPI?.listPlugins) {
        const rawLocal = await window.electronAPI.listPlugins();
        const localPlugins = (Array.isArray(rawLocal) ? rawLocal : []) as Array<{ id?: string }>;
        const localIds = new Set(localPlugins.map((p) => p.id));
        const missing = serverPlugins.filter((sp) => {
          const spId = typeof sp === "string" ? sp : sp?.id;
          return !localIds.has(spId);
        });
        setMissingPlugins(missing);
      }
    } catch (reloadErr) {
      console.error("Error recargando complementos locales:", reloadErr);
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="mx-4 my-2.5 p-3.5 rounded-onicord-button bg-onicord-mantle/80 backdrop-blur-onicord-popover border border-onicord-accent/30 shadow-onicord-elevated flex items-center justify-between gap-4 text-xs animate-fade-in select-none">
      <div className="flex items-center gap-3.5 min-w-0">
        {/* Addon icon badge */}
        <div className="w-10 h-10 rounded-xl bg-onicord-accent/15 border border-onicord-accent/25 text-onicord-accent flex items-center justify-center shrink-0 shadow-inner">
          <MaterialIcon name="extension" size={22} className="animate-pulse" />
        </div>

        {/* Notice description */}
        <div className="flex flex-col min-w-0">
          <h4 className="font-bold text-sm text-onicord-text flex items-center gap-1.5 truncate leading-snug">
            Este servidor sugiere {missingPlugins.length} complemento{missingPlugins.length > 1 ? "s" : ""}
          </h4>
          <p className="text-onicord-subtext text-xs leading-relaxed truncate">
            Puedes ingresar libremente. Instálalos si deseas acceder a sus funciones y widgets especiales.
          </p>
        </div>
      </div>

      {/* Acciones */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={handleInstallClick}
          disabled={installing}
          className="px-3.5 py-1.5 rounded-onicord-button bg-onicord-accent text-onicord-on-accent font-semibold text-xs hover:opacity-90 transition-all flex items-center gap-1.5 shadow-sm active:scale-95 disabled:opacity-50 cursor-pointer"
        >
          <MaterialIcon name={installing ? "sync" : "download"} size={16} className={installing ? "animate-spin" : ""} />
          <span>{installing ? t("plugins.installing", "Instalando...") : t("plugins.installPlugin", "Instalar complemento")}</span>
        </button>

        <button
          onClick={() => setDismissed(true)}
          className="w-7 h-7 rounded-full flex items-center justify-center text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover transition-colors cursor-pointer"
          title={t("common.dismissNotice", "Descartar aviso")}
        >
          <MaterialIcon name="close" size={18} />
        </button>
      </div>
    </div>
  );
}

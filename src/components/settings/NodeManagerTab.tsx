import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import { notificationManager } from "../../lib/notificationManager";
import { soundEngine } from "../../lib/soundEngine";

interface NodeServerItem {
  id: string;
  roomCode: string;
  roomSecret?: string | null;
  name?: string;
  [key: string]: unknown;
}

interface NodeStatusInfo {
  version?: string;
  roomCount?: number;
  totalPeers?: number;
  memoryMB?: number;
  [key: string]: unknown;
}

interface NodeRoomInfo {
  roomCode: string;
  name?: string;
  [key: string]: unknown;
}

export interface NodeManagerTabProps {
  servers?: NodeServerItem[];
}

function formatNodeError(
  err: unknown,
  t: (key: string, defaultValue: string) => string,
  fallbackKey: string,
  fallbackText: string
) {
  const raw = String(err instanceof Error ? err.message : err || "");
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|network/i.test(raw)) {
    return t(
      "settings.node.offlineError",
      "No se pudo conectar con el nodo. Verifica que esté encendido y que la URL y el puerto sean correctos.",
    );
  }
  if (/401|Unauthorized/i.test(raw)) {
    return t(
      "settings.node.unauthorizedError",
      "Token de administración inválido. Verifica el token en node-admin.json o en los logs del nodo.",
    );
  }
  return t(fallbackKey, fallbackText);
}

export default function NodeManagerTab({ servers = [] }: NodeManagerTabProps) {
  const { t } = useTranslation();
  const [url, setUrl] = useState("http://127.0.0.1:47820");
  const [token, setToken] = useState("");
  const [hasSavedToken, setHasSavedToken] = useState(false);
  const [loading, setLoading] = useState(false);
  const [nodeStatus, setNodeStatus] = useState<NodeStatusInfo | null>(null);
  const [nodeRooms, setNodeRooms] = useState<NodeRoomInfo[]>([]);
  const [errorMsg, setErrorMsg] = useState("");

  const loadConfig = useCallback(async () => {
    if (!window.electronAPI?.nodeAdminGetConfig) return;
    try {
      const cfg = (await window.electronAPI.nodeAdminGetConfig()) as {
        url?: string;
        hasToken?: boolean;
      } | null;
      if (cfg?.url) setUrl(cfg.url);
      setHasSavedToken(Boolean(cfg?.hasToken));
    } catch {}
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!window.electronAPI?.nodeAdminGetStatus) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const res = (await window.electronAPI.nodeAdminGetStatus()) as {
        status?: NodeStatusInfo | null;
        rooms?: NodeRoomInfo[];
      } | null;
      setNodeStatus(res?.status || null);
      setNodeRooms(Array.isArray(res?.rooms) ? res.rooms : []);
    } catch (err) {
      setNodeStatus(null);
      setNodeRooms([]);
      setErrorMsg(
        formatNodeError(err, (k, d) => t(k, d), "settings.node.connectError", "No se pudo conectar con el nodo."),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleSaveAndConnect = async () => {
    if (!window.electronAPI?.nodeAdminSaveConfig) return;
    setErrorMsg("");
    try {
      const res = (await window.electronAPI.nodeAdminSaveConfig({ url, token })) as {
        hasToken?: boolean;
      } | null;
      if (res?.hasToken || token.trim()) setHasSavedToken(true);
      setToken("");
      soundEngine.playCue?.("success");
      await refreshStatus();
    } catch (err) {
      setErrorMsg(
        formatNodeError(err, (k, d) => t(k, d), "settings.node.saveError", "Error al guardar la configuración."),
      );
    }
  };

  const handleSendServer = async (server: NodeServerItem) => {
    if (!server?.roomCode || !window.electronAPI?.nodeAdminAddRoom) return;
    try {
      await window.electronAPI.nodeAdminAddRoom({
        roomCode: server.roomCode,
        roomSecret: server.roomSecret || null,
        name: server.name || server.roomCode,
      });
      soundEngine.playCue?.("success");
      notificationManager.showToast?.(
        t("settings.node.serverSent", "Servidor enviado al nodo 24/7."),
        "success",
      );
      await refreshStatus();
    } catch (err) {
      setErrorMsg(
        formatNodeError(err, (k, d) => t(k, d), "settings.node.actionError", "Error al actualizar el nodo."),
      );
    }
  };

  const handleRemoveRoom = async (roomCode: string) => {
    if (!window.electronAPI?.nodeAdminRemoveRoom) return;
    try {
      await window.electronAPI.nodeAdminRemoveRoom(roomCode);
      soundEngine.playNav?.("select");
      await refreshStatus();
    } catch (err) {
      setErrorMsg(
        formatNodeError(err, (k, d) => t(k, d), "settings.node.actionError", "Error al actualizar el nodo."),
      );
    }
  };

  const handlePruneCas = async () => {
    if (!window.electronAPI?.nodeAdminPruneCas) return;
    try {
      await window.electronAPI.nodeAdminPruneCas();
      soundEngine.playCue?.("success");
      notificationManager.showToast?.(
        t("settings.node.casPruned", "Caché CAS del nodo limpiada."),
        "success",
      );
    } catch (err) {
      setErrorMsg(
        formatNodeError(err, (k, d) => t(k, d), "settings.node.actionError", "Error al actualizar el nodo."),
      );
    }
  };

  const nodeRoomCodes = new Set(nodeRooms.map((r) => String(r.roomCode || "").toUpperCase()));

  return (
    <div className="onicord-settings-container">
      {/* CARD 1: Connection */}
      <div className="onicord-settings-card" data-setting-id="nodeConnection">
        <div className="flex items-center justify-between gap-2 mb-1">
          <h3 className="onicord-settings-section-title !mb-0">
            <span>{t("settings.node.title", "Nodo Standalone (onicord-node)")}</span>
          </h3>
          {nodeStatus && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-2xs font-semibold border bg-onicord-success/15 text-onicord-success border-onicord-success/30">
              <span className="w-1.5 h-1.5 rounded-full bg-onicord-success-vivid" />
              {`v${nodeStatus.version || "0.0.0"}`}
            </span>
          )}
        </div>

        <p className="onicord-settings-row-desc mb-2">
          {t("settings.node.subtitle", "Mantén tus salas e historial sincronizados 24/7 en otra PC, VPS o Raspberry Pi.")}
        </p>

        <div className="onicord-settings-input-row">
          <div className="min-w-0 pr-4">
            <p className="onicord-settings-row-title">
              {t("settings.node.urlLabel", "URL del nodo")}
            </p>
            <p className="onicord-settings-row-desc">
              {t("settings.node.urlDesc", "Dirección local, LAN o VPN donde corre onicord-node.")}
            </p>
          </div>
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={t("settings.node.urlPlaceholder", "http://127.0.0.1:47820")}
            className="onicord-input-base onicord-input-md w-60 shrink-0 font-mono font-tabular"
          />
        </div>

        <div className="onicord-settings-input-row">
          <div className="min-w-0 pr-4">
            <p className="onicord-settings-row-title">
              {t("settings.node.tokenLabel", "Token de administración")}
            </p>
            <p className="onicord-settings-row-desc">
              {hasSavedToken
                ? t("settings.node.tokenSaved", "Token guardado de forma segura. Déjalo vacío para mantenerlo.")
                : t("settings.node.tokenDesc", "Se muestra en los logs al iniciar onicord-node por primera vez.")}
            </p>
          </div>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={hasSavedToken ? "••••••••••••" : "Bearer token"}
            className="onicord-input-base onicord-input-md w-60 shrink-0 font-mono"
          />
        </div>

        <div className="pt-3 flex items-center justify-end gap-2">
          {nodeStatus && (
            <button
              type="button"
              onClick={refreshStatus}
              disabled={loading}
              className="onicord-btn-secondary gap-1.5"
            >
              <MaterialIcon name="refresh" size={16} />
              <span>{t("settings.node.refresh", "Actualizar")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleSaveAndConnect}
            disabled={loading}
            className="onicord-btn-primary gap-2"
          >
            <MaterialIcon name={loading ? "sync" : "link"} size={16} className={loading ? "animate-spin-reverse" : ""} />
            <span>{t("settings.node.connectBtn", "Guardar y conectar")}</span>
          </button>
        </div>

        {errorMsg && (
          <div className="mt-3 rounded-xl px-3.5 py-2.5 text-xs border border-onicord-danger/30 bg-onicord-danger/10 text-onicord-danger flex items-center gap-2">
            <MaterialIcon name="error" size={16} className="shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* CARD 2: Live Status & Rooms */}
      {nodeStatus && (
        <div className="onicord-settings-card" data-setting-id="nodeStatus">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="onicord-settings-section-title !mb-0">
              <span>{t("settings.node.statusTitle", "Estado del nodo")}</span>
            </h3>
            <button
              type="button"
              onClick={handlePruneCas}
              className="onicord-btn-secondary onicord-btn-sm gap-1.5"
            >
              <MaterialIcon name="cleaning_services" size={14} />
              <span>{t("settings.node.pruneCas", "Limpiar caché CAS")}</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2.5 pb-1">
            <div className="p-3 rounded-xl bg-onicord-base/60 border border-onicord-border">
              <p className="text-2xs font-bold text-onicord-muted uppercase tracking-wider">
                {t("settings.node.roomsCount", "Salas")}
              </p>
              <p className="text-lg font-bold font-mono font-tabular text-onicord-text mt-0.5">
                {nodeStatus.roomCount ?? 0}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-onicord-base/60 border border-onicord-border">
              <p className="text-2xs font-bold text-onicord-muted uppercase tracking-wider">
                {t("settings.node.peersCount", "Peers")}
              </p>
              <p className="text-lg font-bold font-mono font-tabular text-onicord-text mt-0.5">
                {nodeStatus.totalPeers ?? 0}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-onicord-base/60 border border-onicord-border">
              <p className="text-2xs font-bold text-onicord-muted uppercase tracking-wider">
                {t("settings.node.memory", "Memoria")}
              </p>
              <p className="text-lg font-bold font-mono font-tabular text-onicord-text mt-0.5">
                {`${nodeStatus.memoryMB ?? 0} MB`}
              </p>
            </div>
          </div>

          {nodeRooms.length > 0 && (
            <>
              <div className="onicord-settings-divider" />
              <div>
                {nodeRooms.map((room) => (
                  <div key={room.roomCode} className="onicord-settings-input-row">
                    <div className="min-w-0 pr-4">
                      <p className="onicord-settings-row-title truncate">
                        {room.name || room.roomCode}
                      </p>
                      <p className="onicord-settings-row-desc font-mono font-tabular">
                        {room.roomCode}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveRoom(room.roomCode)}
                      className="onicord-btn-danger-soft onicord-btn-sm gap-1.5 shrink-0"
                    >
                      <MaterialIcon name="delete" size={14} />
                      <span>{t("settings.node.remove", "Quitar")}</span>
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {servers.length > 0 && (
            <>
              <div className="onicord-settings-divider" />
              <h3 className="onicord-settings-section-title pt-1">
                <span>{t("settings.node.sendServersTitle", "Enviar servidores locales a este nodo")}</span>
              </h3>
              <div>
                {servers.map((srv) => {
                  const alreadyInNode = nodeRoomCodes.has(String(srv.roomCode || "").toUpperCase());
                  return (
                    <div key={srv.id} className="onicord-settings-input-row">
                      <div className="min-w-0 pr-4">
                        <p className="onicord-settings-row-title truncate">
                          {srv.name || srv.roomCode}
                        </p>
                        <p className="onicord-settings-row-desc font-mono font-tabular">
                          {srv.roomCode}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={alreadyInNode}
                        onClick={() => handleSendServer(srv)}
                        className={
                          alreadyInNode
                            ? "onicord-btn-secondary onicord-btn-sm gap-1.5 opacity-60 shrink-0"
                            : "onicord-btn-primary onicord-btn-sm gap-1.5 shrink-0"
                        }
                      >
                        <MaterialIcon name={alreadyInNode ? "check" : "cloud_upload"} size={14} />
                        <span>
                          {alreadyInNode
                            ? t("settings.node.synced", "En el nodo")
                            : t("settings.node.sendBtn", "Enviar al nodo")}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* Privacy note matching onicord-design-system recipe */}
      <div className="p-2.5 rounded-xl bg-onicord-base/40 border border-onicord-border flex items-start gap-2 text-xs text-onicord-muted">
        <MaterialIcon name="shield" size={15} className="shrink-0 mt-0.5 text-onicord-info" />
        <span>
          {t(
            "settings.node.securityHint",
            "El token se guarda cifrado localmente mediante el sistema operativo cuando está disponible. El nodo nunca devuelve claves de sala por su API.",
          )}
        </span>
      </div>
    </div>
  );
}

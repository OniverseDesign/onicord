import React, {
  useState,
  useEffect,
  useMemo,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import { getPlaytimeData, formatPlaytime, formatRelativeDate } from "../../lib/playtimeTracker";

interface MultiplayerFlags {
  lan?: boolean;
  remotePlay?: boolean;
  [key: string]: unknown;
}

export interface CustomGameEntry {
  id: string;
  exe?: string | null;
  title?: string;
  name?: string;
  type?: string;
  cover?: string | null;
  enabled?: boolean;
  priority?: number;
  isDetectedOverride?: boolean;
  multiplayer?: MultiplayerFlags | null;
  [key: string]: unknown;
}

interface ActiveGameState {
  name?: string | null;
  title?: string | null;
  cover?: string | null;
  smallCover?: string | null;
  type?: string | null;
  startTime?: number | null;
  state?: string | null;
  details?: string | null;
  exe?: string | null;
  source?: string | null;
  isCatalog?: boolean;
  multiplayer?: MultiplayerFlags | null;
  lastPlayed?: number;
  totalSeconds?: number;
  [key: string]: unknown;
}

export interface GamesActivityTabProps {
  showRichPresence: boolean;
  setShowRichPresence: (val: boolean) => void;
  customGames?: CustomGameEntry[];
  setCustomGames: Dispatch<SetStateAction<CustomGameEntry[]>>;
}

export default function GamesActivityTab({
  showRichPresence,
  setShowRichPresence,
  customGames = [],
  setCustomGames,
}: GamesActivityTabProps) {
  const { t } = useTranslation();
  const [activeGame, setActiveGame] = useState<ActiveGameState>({
    name: null,
    cover: null,
    type: "game",
    startTime: null,
  });
  const [isBrowsing, setIsBrowsing] = useState(false);
  const [notification, setNotification] = useState<{
    type: "success" | "warning" | "error";
    text: string;
  } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [playtimeMap, setPlaytimeMap] = useState<Record<string, ActiveGameState>>(
    () => getPlaytimeData() as Record<string, ActiveGameState>
  );

  // Subscribe to playtime updates for automatically detected games list
  useEffect(() => {
    const handlePlaytimeUpdate = (e: Event) => {
      const detail = (e as CustomEvent<Record<string, ActiveGameState> | undefined>).detail;
      if (detail) setPlaytimeMap(detail);
      else setPlaytimeMap(getPlaytimeData() as Record<string, ActiveGameState>);
    };
    window.addEventListener("onicord-playtime-updated", handlePlaytimeUpdate);
    return () => window.removeEventListener("onicord-playtime-updated", handlePlaytimeUpdate);
  }, []);

  // Subscribe to local client activity
  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    if (api.getCurrentGame) {
      api.getCurrentGame().then((st) => {
        if (st) setActiveGame(st as ActiveGameState);
      });
    }

    const unsub = api.onGameActivityChanged?.((st) => {
      if (st) setActiveGame(st as ActiveGameState);
    });

    return () => unsub?.();
  }, []);

  // Automatically add game or software using native file explorer
  const handleAddProgram = async () => {
    const api = window.electronAPI;
    if (!api?.openExecutableDialog) return;

    setIsBrowsing(true);
    setNotification(null);

    try {
      const result = (await api.openExecutableDialog()) as {
        fileName?: string;
        title?: string;
        type?: string;
        icon?: string | null;
      } | null;
      if (!result || !result.fileName) {
        setIsBrowsing(false);
        return;
      }

      const cleanExe = result.fileName.trim();
      const finalTitle = result.title || cleanExe.replace(/\.exe$/i, "");
      const finalType = result.type || "game";

      // Verify if executable already exists in registered list
      const exists = customGames.some(
        (g) => (g.exe || "").toLowerCase() === cleanExe.toLowerCase()
      );

      if (exists) {
        setNotification({
          type: "warning",
          text: t("gamesTab.alreadyRegistered", `"${finalTitle}" ya está en tu lista de actividad.`),
        });
        setIsBrowsing(false);
        return;
      }

      const newEntry = {
        id: crypto.randomUUID(),
        exe: cleanExe,
        title: finalTitle,
        type: finalType,
        cover: result.icon || null,
        enabled: true,
        priority: 85,
      };

      setCustomGames((prev) => [...prev, newEntry]);

      setNotification({
        type: "success",
        text: t("gamesTab.addedSuccess", `"${finalTitle}" añadido automáticamente como ${finalType === "app" ? "Software" : "Videojuego"}.`),
      });

      setTimeout(() => setNotification(null), 4000);
    } catch (err) {
      console.warn("Error al agregar juego o software:", err);
      setNotification({
        type: "error",
        text: t("gamesTab.errorBrowse", "No se pudo leer el archivo seleccionado."),
      });
    } finally {
      setIsBrowsing(false);
    }
  };

  const handleToggleGame = (id: string) => {
    setCustomGames((prev) =>
      prev.map((g) => (g.id === id ? { ...g, enabled: !g.enabled } : g))
    );
  };

  const handleToggleMultiplayer = (id: string, key: "lan" | "remotePlay") => {
    setCustomGames((prev) =>
      prev.map((g) => {
        if (g.id !== id) return g;
        const currentMp = g.multiplayer || {};
        return {
          ...g,
          multiplayer: {
            ...currentMp,
            [key]: !currentMp[key],
          },
        };
      })
    );
  };

  const findOverrideForDetected = (item: ActiveGameState) => {
    const targetExe = item?.exe ? String(item.exe).toLowerCase() : null;
    const targetTitle = String(item?.name || item?.title || "").trim().toLowerCase();
    return customGames.find(
      (g) =>
        (targetExe && g.exe && String(g.exe).toLowerCase() === targetExe) ||
        (targetTitle && g.title && String(g.title).trim().toLowerCase() === targetTitle)
    );
  };

  const getEffectiveMultiplayer = (item: ActiveGameState): MultiplayerFlags => {
    const override = findOverrideForDetected(item);
    return {
      ...(item?.multiplayer || {}),
      ...(override?.multiplayer || {}),
    };
  };

  const handleToggleDetectedMultiplayer = (item: ActiveGameState, key: "lan" | "remotePlay") => {
    const targetExe = item?.exe ? String(item.exe).toLowerCase() : null;
    const targetTitle = String(item?.name || item?.title || "").trim();
    const targetTitleLower = targetTitle.toLowerCase();
    if (!targetTitle && !targetExe) return;

    setCustomGames((prev) => {
      const idx = prev.findIndex(
        (g) =>
          (targetExe && g.exe && String(g.exe).toLowerCase() === targetExe) ||
          (targetTitleLower && g.title && String(g.title).trim().toLowerCase() === targetTitleLower)
      );
      if (idx >= 0) {
        const current = prev[idx];
        const baseMp = { ...(item?.multiplayer || {}), ...(current.multiplayer || {}) };
        const updated = {
          ...current,
          exe: current.exe || item?.exe || null,
          multiplayer: {
            ...baseMp,
            [key]: !baseMp[key],
          },
        };
        return prev.map((g, i) => (i === idx ? updated : g));
      }
      const baseMp = { ...(item?.multiplayer || {}) };
      return [
        ...prev,
        {
          id: crypto.randomUUID(),
          exe: item?.exe || null,
          title: targetTitle || item?.exe || undefined,
          type: item?.type || "game",
          cover: item?.cover || null,
          enabled: true,
          priority: 85,
          isDetectedOverride: true,
          multiplayer: {
            ...baseMp,
            [key]: !baseMp[key],
          },
        },
      ];
    });
  };

  const manualCustomGames = useMemo(
    () => customGames.filter((g) => !g.isDetectedOverride),
    [customGames]
  );

  const isDetectableGame = (item: ActiveGameState | null | undefined) => {
    if (!item?.name || item.isCatalog) return false;
    const rawType = typeof item.type === "string" ? item.type.trim().toLowerCase() : "game";
    if (rawType !== "game" && rawType !== "playing" && rawType !== "client") return false;
    const nameLower = String(item.name).trim().toLowerCase();
    if (nameLower === "cinema" || item.source === "addon:onicord-cinema") return false;
    return true;
  };

  const detectedGamesList = useMemo<ActiveGameState[]>(() => {
    const byKey = new Map<string, ActiveGameState>();
    for (const entry of Object.values(playtimeMap || {})) {
      if (!isDetectableGame(entry) || !entry.name) continue;
      byKey.set(entry.name.toLowerCase(), entry);
    }
    if (isDetectableGame(activeGame) && activeGame.name) {
      const key = activeGame.name.toLowerCase();
      const prev = byKey.get(key) || {};
      byKey.set(key, {
        ...prev,
        name: activeGame.name,
        cover: activeGame.cover || prev.cover || null,
        type: activeGame.type || prev.type || "game",
        exe: activeGame.exe || prev.exe || null,
        multiplayer: activeGame.multiplayer || prev.multiplayer || null,
        lastPlayed: Date.now(),
        totalSeconds: prev.totalSeconds || 0,
      });
    }
    return Array.from(byKey.values()).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
  }, [playtimeMap, activeGame]);

  const handleToggleType = (id: string) => {
    setCustomGames((prev) =>
      prev.map((g) => {
        if (g.id !== id) return g;
        const nextType = g.type === "app" ? "game" : "app";
        return { ...g, type: nextType };
      })
    );
  };

  const handleDeleteGame = (id: string) => {
    setCustomGames((prev) => prev.filter((g) => g.id !== id));
  };

  const handleStartRename = (game: CustomGameEntry) => {
    setEditingId(game.id);
    setEditTitle(game.title || "");
  };

  const handleSaveRename = (id: string) => {
    if (editTitle.trim()) {
      setCustomGames((prev) =>
        prev.map((g) => (g.id === id ? { ...g, title: editTitle.trim() } : g))
      );
    }
    setEditingId(null);
  };

  return (
    <div className="onicord-settings-container space-y-5 animate-fade-in">
      {/* Current status and active game */}
      <div className="onicord-settings-card">
        <h3 className="onicord-settings-section-title">
          <span>{t("gamesTab.masterTitle", "Actividad y Presencia")}</span>
        </h3>

        <div className="onicord-settings-row">
          <div className="min-w-0 pr-4">
            <p className="onicord-settings-row-title">
              {t("gamesTab.showRichPresence", "Mostrar a qué estás jugando o qué aplicación usas")}
            </p>
            <p className="onicord-settings-row-desc">
              {t(
                "gamesTab.showRichPresenceDesc",
                "Permite que tus amigos en salas y canales de voz vean tu actividad en tiempo real. Protegido mediante lista blanca estricta (Allowlist)."
              )}
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
            <input
              type="checkbox"
              checked={showRichPresence}
              onChange={(e) => setShowRichPresence(e.target.checked)}
              className="sr-only peer"
            />
            <div className="onicord-toggle-slider" />
          </label>
        </div>

        {/* CURRENT GAME */}
        {showRichPresence && (
          <div className="mt-4 pt-4 border-t border-onicord-border">
            <span className="text-xs font-bold uppercase tracking-wider text-onicord-muted block mb-2.5">
              {t("gamesTab.currentGame", "Juego actual")}
            </span>

            <div className="flex items-center gap-3.5 p-3 rounded-xl bg-onicord-surface/30 border border-onicord-border">
              <div className="relative w-12 h-12 shrink-0">
                <div className="w-full h-full rounded-lg bg-onicord-base border border-onicord-border-strong flex items-center justify-center overflow-hidden">
                  {activeGame?.cover ? (
                    <img src={activeGame.cover} alt={activeGame.name || ""} className="w-full h-full object-cover" />
                  ) : (
                    <MaterialIcon
                      name={activeGame?.type === "app" ? "apps" : activeGame?.type === "music" ? "music_note" : "sports_esports"}
                      size={24}
                      className="text-onicord-muted"
                    />
                  )}
                </div>

                {activeGame?.smallCover && (
                  <div className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full overflow-hidden border border-onicord-base bg-onicord-surface shadow-sm flex items-center justify-center">
                    <img src={activeGame.smallCover} alt="" className="w-full h-full object-cover" />
                  </div>
                )}
              </div>

              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-onicord-text truncate">
                  {activeGame?.name || t("gamesTab.noActiveGame", "Ningún juego o aplicación detectada")}
                </p>
                <div className="flex items-center gap-2 mt-0.5 text-xs text-onicord-subtext flex-wrap">
                  <span className="flex items-center gap-1">
                    <MaterialIcon
                      name={activeGame?.type === "app" ? "apps" : activeGame?.type === "music" ? "headphones" : "sports_esports"}
                      size={13}
                    />
                    <span>
                      {activeGame?.type === "app"
                        ? t("gamesTab.typeApp", "Software / Aplicación")
                        : activeGame?.type === "music"
                        ? t("gamesTab.typeMusic", "Música")
                        : t("gamesTab.typeGame", "Videojuego")}
                    </span>
                  </span>

                  {(activeGame?.state || activeGame?.details) && (
                    <>
                      <span>•</span>
                      <span className="text-onicord-text/80 truncate">
                        {activeGame.state || activeGame.details}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {isDetectableGame(activeGame) && (() => {
                const effMp = getEffectiveMultiplayer(activeGame);
                return (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleDetectedMultiplayer(activeGame, "lan")}
                      className={`inline-flex items-center gap-1 text-2xs font-bold px-2 py-1 rounded border cursor-pointer transition-colors duration-fast ${
                        effMp.lan
                          ? "bg-onicord-accent/20 text-onicord-accent border-onicord-accent/40"
                          : "bg-onicord-tint/5 text-onicord-muted border-onicord-border hover:text-onicord-text"
                      }`}
                      title={t("gamesTab.toggleLanTooltip", "Marcar compatible con LAN Virtual")}
                    >
                      <MaterialIcon name="lan" size={12} />
                      <span>{t("gamesTab.lanShort", "LAN")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleDetectedMultiplayer(activeGame, "remotePlay")}
                      className={`inline-flex items-center gap-1 text-2xs font-bold px-2 py-1 rounded border cursor-pointer transition-colors duration-fast ${
                        effMp.remotePlay
                          ? "bg-onicord-accent/20 text-onicord-accent border-onicord-accent/40"
                          : "bg-onicord-tint/5 text-onicord-muted border-onicord-border hover:text-onicord-text"
                      }`}
                      title={t("gamesTab.toggleRemotePlayTooltip", "Marcar compatible con Remote Play")}
                    >
                      <MaterialIcon name="sports_esports" size={12} />
                      <span>{t("gamesTab.remotePlayShort", "Remote")}</span>
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </div>

      {/* CARD 2: ADD AND MANAGE GAMES / SOFTWARE */}
      <div className="onicord-settings-card">
        <div className="flex items-center justify-between border-b border-onicord-border pb-3">
          <div>
            <h3 className="onicord-settings-section-title !m-0">
              <span>{t("gamesTab.customGamesTitle", "Tus Juegos y Software Registrados")}</span>
            </h3>
            <p className="text-xs text-onicord-muted mt-1 leading-relaxed">
              {t(
                "gamesTab.customGamesDescShort",
                "Selecciona cualquier ejecutable o acceso directo (.lnk/.exe) y Onicord configurará automáticamente su nombre e icono."
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={handleAddProgram}
            disabled={isBrowsing}
            className="px-4 py-2 text-xs font-bold rounded-lg bg-onicord-accent text-onicord-on-accent hover:opacity-90 transition-opacity cursor-pointer flex items-center gap-1.5 shadow-sm shrink-0"
          >
            <MaterialIcon name="add" size={16} weight={700} />
            <span>{isBrowsing ? t("common.loading", "Procesando...") : t("gamesTab.addProgramBtn", "Agregar juego o software")}</span>
          </button>
        </div>

        {/* STATUS NOTIFICATION */}
        {notification && (
          <div
            className={`mt-3.5 p-3 rounded-lg text-xs flex items-center gap-2 border animate-fade-in ${
              notification.type === "success"
                ? "bg-onicord-success/10 border-onicord-success/20 text-onicord-success"
                : notification.type === "warning"
                ? "bg-onicord-warning/10 border-onicord-warning/20 text-onicord-warning"
                : "bg-onicord-danger/10 border-onicord-danger/20 text-onicord-danger"
            }`}
          >
            <MaterialIcon
              name={notification.type === "success" ? "check_circle" : notification.type === "warning" ? "info" : "error"}
              size={16}
            />
            <span className="flex-1">{notification.text}</span>
            <button
              type="button"
              onClick={() => setNotification(null)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              <MaterialIcon name="close" size={14} />
            </button>
          </div>
        )}

        {/* Registered games and applications list */}
        {manualCustomGames.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center text-onicord-muted space-y-2">
            <MaterialIcon name="sports_esports" size={38} className="opacity-40" />
            <p className="text-xs font-semibold">{t("profileTab.noCustomGames", "No tienes juegos o software registrados.")}</p>
            <p className="text-2xs text-onicord-muted/70 max-w-sm">
              {t(
                "gamesTab.emptyHintSimple",
                "Haz clic en 'Agregar juego o software' arriba para añadir cualquier juego o programa desde tu escritorio o disco."
              )}
            </p>
          </div>
        ) : (
          <div className="pt-2 divide-y divide-onicord-border">
            {manualCustomGames.map((game) => {
              const isEditing = editingId === game.id;
              return (
                <div key={game.id || game.exe} className="flex items-center justify-between py-3 gap-3.5 group">
                  {/* Icon, title and executable */}
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-10 h-10 rounded-lg bg-onicord-base border border-onicord-border-strong flex items-center justify-center shrink-0 overflow-hidden">
                      {game.cover ? (
                        <img src={game.cover} alt={game.title} className="w-full h-full object-cover" />
                      ) : (
                        <MaterialIcon
                          name={game.type === "app" ? "apps" : "sports_esports"}
                          size={20}
                          className="text-onicord-muted"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div className="flex items-center gap-1.5 max-w-xs">
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            placeholder={t("gamesTab.gameTitlePlaceholder", "Nombre del juego o software")}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleSaveRename(game.id);
                              if (e.key === "Escape") setEditingId(null);
                            }}
                            autoFocus
                            className="onicord-input text-xs py-1 px-2 w-full"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveRename(game.id)}
                            className="p-1 text-onicord-success hover:bg-onicord-hover rounded cursor-pointer"
                          >
                            <MaterialIcon name="check" size={16} />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <p
                            onClick={() => handleStartRename(game)}
                            className="text-xs font-bold text-onicord-text truncate cursor-pointer hover:underline"
                            title={t("gamesTab.clickToRename", "Clic para editar nombre")}
                          >
                            {game.title}
                          </p>
                          {/* Interactive badge to toggle type with 1 click */}
                          <button
                            type="button"
                            onClick={() => handleToggleType(game.id)}
                            className="text-2xs font-bold px-2 py-0.5 rounded uppercase tracking-wider bg-onicord-tint/5 hover:bg-onicord-hover text-onicord-subtext hover:text-onicord-text border border-onicord-border cursor-pointer transition-colors"
                            title={t("gamesTab.clickToToggleType", "Clic para alternar entre Juego y Software")}
                          >
                            {game.type === "app" ? t("gamesTab.badgeApp", "App") : t("gamesTab.badgeGame", "Juego")}
                          </button>
                        </div>
                      )}
                      <p className="text-2xs font-mono text-onicord-muted/70 truncate">{game.exe}</p>
                    </div>
                  </div>

                  {/* Multiplayer capabilities, active toggle and delete action */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleMultiplayer(game.id, "lan")}
                      className={`inline-flex items-center gap-1 text-2xs font-bold px-2 py-1 rounded border cursor-pointer transition-colors duration-fast ${
                        game.multiplayer?.lan
                          ? "bg-onicord-accent/20 text-onicord-accent border-onicord-accent/40"
                          : "bg-onicord-tint/5 text-onicord-muted border-onicord-border hover:text-onicord-text"
                      }`}
                      title={t("gamesTab.toggleLanTooltip", "Marcar compatible con LAN Virtual")}
                    >
                      <MaterialIcon name="lan" size={12} />
                      <span>{t("gamesTab.lanShort", "LAN")}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleMultiplayer(game.id, "remotePlay")}
                      className={`inline-flex items-center gap-1 text-2xs font-bold px-2 py-1 rounded border cursor-pointer transition-colors duration-fast ${
                        game.multiplayer?.remotePlay
                          ? "bg-onicord-accent/20 text-onicord-accent border-onicord-accent/40"
                          : "bg-onicord-tint/5 text-onicord-muted border-onicord-border hover:text-onicord-text"
                      }`}
                      title={t("gamesTab.toggleRemotePlayTooltip", "Marcar compatible con Remote Play")}
                    >
                      <MaterialIcon name="sports_esports" size={12} />
                      <span>{t("gamesTab.remotePlayShort", "Remote")}</span>
                    </button>

                    <label className="relative inline-flex items-center cursor-pointer select-none ml-1" title={t("gamesTab.toggleTooltip", "Activar o pausar detección")}>
                      <input
                        type="checkbox"
                        checked={game.enabled !== false}
                        onChange={() => handleToggleGame(game.id)}
                        className="sr-only peer"
                      />
                      <div className="onicord-toggle-slider" />
                    </label>

                    <button
                      type="button"
                      onClick={() => handleDeleteGame(game.id)}
                      className="p-1.5 text-onicord-muted hover:text-onicord-danger transition-colors cursor-pointer rounded-lg hover:bg-onicord-danger/10"
                      title={t("common.delete", "Eliminar")}
                    >
                      <MaterialIcon name="delete" size="sm" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* CARD 3: AUTOMATICALLY DETECTED GAMES (Discord-style history) */}
      <div className="onicord-settings-card">
        <div className="border-b border-onicord-border pb-3">
          <h3 className="onicord-settings-section-title !m-0">
            <span>{t("gamesTab.detectedGamesTitle", "Juegos y actividades detectados")}</span>
          </h3>
          <p className="text-xs text-onicord-muted mt-1 leading-relaxed">
            {t(
              "gamesTab.detectedGamesDesc",
              "Juegos que Onicord detectó al menos una vez en tu equipo. Activa o desactiva LAN Virtual y Remote Play directamente."
            )}
          </p>
        </div>

        {detectedGamesList.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center text-onicord-muted space-y-2">
            <MaterialIcon name="history" size={28} />
            <p className="text-xs">
              {t("gamesTab.noDetectedGames", "Todavía no se detectaron juegos automáticamente. Abre un juego para verlo aquí.")}
            </p>
          </div>
        ) : (
          <div className="pt-2 divide-y divide-onicord-border">
            {detectedGamesList.map((item) => {
              const effMp = getEffectiveMultiplayer(item);
              return (
                <div key={item.exe || item.name} className="flex items-center justify-between py-3 gap-3.5">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-10 h-10 rounded-lg bg-onicord-base border border-onicord-border-strong flex items-center justify-center shrink-0 overflow-hidden">
                      {item.cover ? (
                        <img src={item.cover} alt={item.name || ""} className="w-full h-full object-cover" />
                      ) : (
                        <MaterialIcon
                          name={item.type === "app" ? "apps" : "sports_esports"}
                          size={20}
                          className="text-onicord-muted"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-onicord-text truncate">{item.name}</p>
                      <p className="text-2xs text-onicord-muted truncate">
                        {(item.totalSeconds ?? 0) > 0
                          ? `${formatPlaytime(item.totalSeconds ?? 0)} • ${formatRelativeDate(item.lastPlayed, t)}`
                          : formatRelativeDate(item.lastPlayed, t)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleDetectedMultiplayer(item, "lan")}
                      className={`inline-flex items-center gap-1 text-2xs font-bold px-2 py-1 rounded border cursor-pointer transition-colors duration-fast ${
                        effMp.lan
                          ? "bg-onicord-accent/20 text-onicord-accent border-onicord-accent/40"
                          : "bg-onicord-tint/5 text-onicord-muted border-onicord-border hover:text-onicord-text"
                      }`}
                      title={t("gamesTab.toggleLanTooltip", "Marcar compatible con LAN Virtual")}
                    >
                      <MaterialIcon name="lan" size={12} />
                      <span>{t("gamesTab.lanShort", "LAN")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleDetectedMultiplayer(item, "remotePlay")}
                      className={`inline-flex items-center gap-1 text-2xs font-bold px-2 py-1 rounded border cursor-pointer transition-colors duration-fast ${
                        effMp.remotePlay
                          ? "bg-onicord-accent/20 text-onicord-accent border-onicord-accent/40"
                          : "bg-onicord-tint/5 text-onicord-muted border-onicord-border hover:text-onicord-text"
                      }`}
                      title={t("gamesTab.toggleRemotePlayTooltip", "Marcar compatible con Remote Play")}
                    >
                      <MaterialIcon name="sports_esports" size={12} />
                      <span>{t("gamesTab.remotePlayShort", "Remote")}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

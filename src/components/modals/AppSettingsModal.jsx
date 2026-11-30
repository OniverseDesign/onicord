import { useState, useRef, useEffect, useMemo, useCallback, lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import ModalShell, {
  ModalButton,
} from "../ui/ModalShell";
import MaterialIcon from "../icons/MaterialIcon";
import SegmentedControl from "../ui/SegmentedControl";
import { normalizeAudioSettings, DEFAULT_AUDIO } from "../../lib/audioSettings";
import ConfirmDialogModal from "./ConfirmDialogModal";
import { CONFIG_ISLAS, STORAGE_KEY, WIDGET_COMPONENTS, getCombinedConfigs, getWidgetComponent } from "../dashboard/dashboardConfig";
import { useMicTest } from "../../hooks/useMicTest";
import { useAudioDevices } from "../../hooks/useAudioDevices";
import { normalizeKeybindings } from "../../lib/defaultKeybindings";
import { normalizeGeneralSettings, DEFAULT_GENERAL } from "../../lib/generalSettings";
import { soundEngine } from "../../lib/soundEngine";

const StickerManagerTab = lazy(() => import("../settings/StickerManagerTab"));
const EmojiManagerTab = lazy(() => import("../settings/EmojiManagerTab"));
const ThemeManagerTab = lazy(() => import("../settings/ThemeManagerTab"));
const ProfileTab = lazy(() => import("../settings/ProfileTab"));
const AudioTab = lazy(() => import("../settings/AudioTab"));
const WidgetsTab = lazy(() => import("../settings/WidgetsTab"));
const GeneralTab = lazy(() => import("../settings/GeneralTab"));
const DevSandboxTab = lazy(() => import("../settings/DevSandboxTab"));
const AboutTab = lazy(() => import("../settings/AboutTab"));
const PluginsTab = lazy(() => import("../settings/PluginsTab"));
const KeybindingsTab = lazy(() => import("../settings/KeybindingsTab"));
const BackupTab = lazy(() => import("../settings/BackupTab"));
const OverlayTab = lazy(() => import("../settings/OverlayTab"));
const GamesActivityTab = lazy(() => import("../settings/GamesActivityTab"));

export default function AppSettingsModal({
  profile,
  onClose,
  onSaved,
  currentLayout,
  onUpdateLayout,
  servers = [],
  currentServer = null,
  activeServerId = null,
  onDeleteAccount,
  initialSection = "general",
  initialServerScope = null,
}) {
  const { t, i18n } = useTranslation();
  const initialLanguageRef = useRef(i18n.language || "es");
  const initialZoomRef = useRef(profile?.general?.zoomLevel ?? 100);
  const isSavedRef = useRef(false);
  const [isLegacyDashboardV1, setIsLegacyDashboardV1] = useState(() => {
    if (!import.meta.env.DEV) return false;
    try {
      return localStorage.getItem("onicord_dev_dashboard_version") === "v1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const handleSwitch = (e) => {
      const next = e?.detail?.version || localStorage.getItem("onicord_dev_dashboard_version") || "v2";
      setIsLegacyDashboardV1(next === "v1");
    };
    const handleStorage = (e) => {
      if (e.key === "onicord_dev_dashboard_version") {
        setIsLegacyDashboardV1((e.newValue || "v2") === "v1");
      }
    };
    window.addEventListener("onicord:dev-dashboard-changed", handleSwitch);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("onicord:dev-dashboard-changed", handleSwitch);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const sections = useMemo(() => {
    const list = [
      {
        id: "general",
        label: t("settings.tabs.general"),
        icon: "settings",
        keywords: ["general", "opciones", "sistema", "configuracion"],
        features: [
          { id: "language", label: t("settings.general.language", "Idioma de la Aplicación"), keywords: ["idioma", "lenguaje", "language", "español", "ingles", "portugues"] },
          { id: "zoomLevel", label: t("settings.general.zoom", "Escala de la Interfaz (Zoom)"), keywords: ["zoom", "tamaño", "fuente", "escala", "interfaz"] },
          { id: "lineSpacing", label: t("settings.theme.lineSpacing", "Interlineado del Chat"), keywords: ["espacio", "lineas", "chat", "interlineado", "texto"] },
          { id: "startup", label: t("settings.general.openAtLogin", "Iniciar al encender el sistema"), keywords: ["inicio", "arrancar", "windows", "sistema", "autostart", "login"] },
          { id: "minimizeTray", label: t("settings.general.minimizeToTray", "Minimizar a la bandeja del sistema"), keywords: ["tray", "bandeja", "segundo plano", "cerrar", "minimizar"] },
          { id: "confirmExit", label: t("settings.general.confirmOnExit", "Confirmar antes de salir"), keywords: ["confirmar", "salir", "cerrar", "pregunta"] },
          { id: "openGraph", label: t("settings.general.enableOpenGraph", "Vistas previas de enlaces (OpenGraph)"), keywords: ["og", "embeds", "enlaces", "links", "videos", "spotify", "tarjetas"] },
          { id: "clearCache", label: t("settings.general.clearCache", "Limpiar caché de medios y archivos"), keywords: ["cache", "espacio", "limpiar", "disco", "memoria"] },
          { id: "blurNsfw", label: t("settings.general.blurNsfwTitle", "Desenfocar automáticamente contenido NSFW"), keywords: ["nsfw", "blur", "desenfocar", "censura", "privacidad", "+18"] },
          { id: "alwaysRelayVoice", label: t("settings.general.alwaysRelayVoiceTitle", "Forzar Relay TURN en llamadas (Always Relay)"), keywords: ["relay", "turn", "ip", "privacidad", "webrtc", "vpn", "seguridad", "always relay"] },
          { id: "streamerMode", label: t("settings.general.streamerMode", "Modo Streamer (Protección OBS)"), keywords: ["stream", "streamer", "obs", "ocultar", "directo", "twitch", "privacidad"] },
        ],
      },
      {
        id: "profile",
        label: t("settings.tabs.profile"),
        icon: "person",
        keywords: ["perfil", "usuario", "cuenta", "avatar", "apodo"],
        features: [
          { id: "nickname", label: t("settings.profile.nickname", "Nombre de usuario y apodo"), keywords: ["apodo", "nombre", "nickname", "usuario", "identidad"] },
          { id: "avatar", label: t("settings.profile.avatar", "Foto de perfil / Avatar"), keywords: ["avatar", "foto", "imagen", "icono", "perfil"] },
          { id: "banner", label: t("settings.profile.banner", "Portada de perfil"), keywords: ["portada", "banner", "cabecera", "fondo", "cover", "imagen"] },
          { id: "customStatus", label: t("settings.profile.customStatus", "Mensaje de estado personalizado"), keywords: ["estado", "status", "frase", "custom status"] },
          { id: "profileColor", label: t("settings.profile.profileColor", "Color de acento del perfil"), keywords: ["color", "tarjeta", "banner", "perfil", "acento"] },
          { id: "customLink", label: t("settings.profile.customLink", "Red social o enlace personalizado"), keywords: ["link", "web", "twitter", "enlace", "redes"] },
          { id: "identityFingerprint", label: t("profileTab.identityFingerprintTitle", "Huella criptográfica de identidad"), keywords: ["huella", "fingerprint", "clave", "seguridad", "safety number", "ed25519", "identidad"] },
          { id: "accountDanger", label: t("settings.profile.deleteAccount", "Eliminar o resetear cuenta local"), keywords: ["cuenta", "borrar", "eliminar", "resetear", "cerrar"] },
        ],
      },
      {
        id: "audio",
        label: t("settings.tabs.voiceVideo"),
        icon: "mic",
        keywords: ["audio", "voz", "video", "microfono", "sonido", "ducking", "sfx"],
        features: [
          { id: "inputDevice", label: t("settings.voiceVideo.inputDevice", "Dispositivo de entrada (Micrófono)"), keywords: ["micro", "microfono", "input", "grabar", "dispositivo"] },
          { id: "outputDevice", label: t("settings.voiceVideo.outputDevice", "Dispositivo de salida (Altavoces)"), keywords: ["auriculares", "altavoz", "auricular", "parlante", "sonido", "output"] },
          { id: "videoDevice", label: t("settings.voiceVideo.cameraDevice", "Cámara de Video (Webcam)"), keywords: ["camara", "webcam", "video", "camera", "dispositivo"] },
          { id: "inputVolume", label: t("settings.voiceVideo.inputVolume", "Volumen del micrófono"), keywords: ["volumen", "ganancia", "nivel", "micro"] },
          { id: "outputVolume", label: t("settings.voiceVideo.outputVolume", "Volumen de salida"), keywords: ["volumen", "master", "altavoces", "auriculares"] },
          { id: "micTest", label: t("settings.voiceVideo.micTest", "Prueba de micrófono"), keywords: ["test", "probar", "barra", "onda", "microfono", "escuchar"] },
          { id: "vadSensitivity", label: t("settings.voiceVideo.vadSensitivity", "Sensibilidad de entrada y VAD"), keywords: ["sensibilidad", "umbral", "ruido ambiental", "activacion", "vad"] },
          { id: "noiseSuppression", label: t("settings.voiceVideo.noiseSuppression", "Supresión de Ruido"), keywords: ["ruido", "filtrar", "teclado", "fondo", "noise"] },
          { id: "echoCancellation", label: t("settings.voiceVideo.echoCancellation", "Cancelación de Eco"), keywords: ["eco", "acople", "altavoces", "retroalimentacion"] },
          { id: "autoGainControl", label: t("settings.voiceVideo.autoGainControl", "Control Automático de Ganancia"), keywords: ["ganancia", "nivelar", "volumen automatico", "gain"] },
          { id: "dynamicsCompression", label: t("settings.voiceVideo.dynamicsCompression", "Limitador Master Anti-Clipping"), keywords: ["limitador", "compresor", "clipping", "distorsion", "master", "gritos"] },
          { id: "autoDucking", label: t("settings.voiceVideo.autoDucking", "Atenuación inteligente (Auto-Ducking)"), keywords: ["ducking", "atenuacion", "bajar volumen al hablar", "pantalla compartida", "juego"] },
          { id: "sfxSettings", label: t("settings.voiceVideo.sfxSettings", "Efectos de sonido de la interfaz (SFX)"), keywords: ["sfx", "sonidos", "clicks", "notificaciones", "tonos", "uisfx", "pack"] },
        ],
      },
      {
        id: "keybindings",
        label: t("settings.tabs.keybindings", "Atajos de Teclado"),
        icon: "keyboard",
        keywords: ["teclado", "atajos", "shortcuts", "hotkeys", "teclas"],
        features: [
          { id: "toggleMute", label: t("settings.keybindings.mute", "Atajo: Silenciar micrófono (Toggle Mute)"), keywords: ["mute", "silenciar", "micro", "tecla", "shortcut"] },
          { id: "toggleDeafen", label: t("settings.keybindings.deafen", "Atajo: Ensordecer audio (Toggle Deafen)"), keywords: ["deafen", "ensordecer", "auriculares", "callar", "tecla"] },
          { id: "disconnectVoice", label: t("settings.keybindings.disconnect", "Atajo: Desconectar de la llamada"), keywords: ["desconectar", "salir", "colgar", "llamada"] },
          { id: "toggleOverlay", label: t("settings.keybindings.overlay", "Atajo: Abrir / Cerrar In-Game Overlay"), keywords: ["overlay", "juego", "hud", "abrir"] },
        ],
      },
      {
        id: "overlay",
        label: t("settings.tabs.overlay", "Overlay"),
        icon: "layers",
        keywords: ["overlay", "juegos", "pantalla", "hud", "en juego", "gaming"],
        features: [
          { id: "overlayEnable", label: t("settings.overlay.enable", "Activar Overlay en juegos"), keywords: ["overlay", "juegos", "pantalla", "hud", "en juego"] },
          { id: "overlayPosition", label: t("settings.overlay.position", "Posición del Overlay en pantalla"), keywords: ["posicion", "esquina", "arriba", "abajo", "derecha", "izquierda"] },
          { id: "overlayOpacity", label: t("settings.overlay.opacity", "Opacidad del Overlay"), keywords: ["opacidad", "transparencia", "fondo", "alfa"] },
          { id: "overlayAutoHide", label: t("settings.overlay.autoHide", "Ocultar automáticamente si no hablan"), keywords: ["ocultar", "auto", "hablar", "silencio", "avatares"] },
          { id: "overlayAvatarOnly", label: t("settings.overlay.avatarOnly", "Mostrar solo avatares sin apodos"), keywords: ["solo avatares", "nombres", "compacto"] },
        ],
      },
      {
        id: "games",
        label: t("settings.tabs.games", "Actividad"),
        icon: "sports_esports",
        keywords: ["juegos", "actividad", "rpc", "discord", "ejecutables", "jugando"],
        features: [
          { id: "gameDetection", label: t("settings.games.detection", "Detección de videojuegos y programas"), keywords: ["juegos", "programas", "actividad", "jugando", "detectar", "exe"] },
          { id: "richPresence", label: t("settings.games.rpc", "Servidor local Discord RPC"), keywords: ["rpc", "discord", "rich presence", "emuladores", "port"] },
          { id: "customGames", label: t("settings.games.custom", "Añadir programa o juego personalizado"), keywords: ["añadir juego", "personalizado", "ejecutable", "whitelist"] },
          { id: "playtime", label: t("settings.games.playtime", "Horas y estadísticas de juego"), keywords: ["tiempo", "horas", "playtime", "tracker", "estadisticas"] },
        ],
      },
      {
        id: "appearance",
        label: t("settings.tabs.appearance"),
        icon: "palette",
        keywords: ["temas", "apariencia", "diseño", "colores", "dark", "interfaz"],
        features: [
          { id: "themeSelect", label: t("settings.theme.select", "Temas visuales instalados (.onipkg)"), keywords: ["temas", "skins", "apariencia", "diseño", "onipkg"] },
          { id: "accentColor", label: t("settings.theme.accent", "Color de acento de la aplicación"), keywords: ["color", "acento", "cyan", "magenta", "azul", "verde", "paleta"] },
          { id: "themePreview", label: t("settings.theme.preview", "Previsualización interactiva en vivo"), keywords: ["preview", "vista previa", "mockup", "chat"] },
        ],
      },
      ...(isLegacyDashboardV1
        ? [
            {
              id: "widgets",
              label: t("settings.tabs.widgets", "Dashboard"),
              icon: "dashboard",
              keywords: ["dashboard", "widgets", "inicio", "panel", "cuadricula"],
              features: [
                { id: "widgetLayout", label: t("settings.widgets.layout", "Organización de la cuadrícula del Dashboard"), keywords: ["grid", "cuadricula", "dashboard", "widgets", "inicio"] },
                { id: "musicWidget", label: t("settings.widgets.music", "Widget de Música P2P"), keywords: ["musica", "reproductor", "cancion", "yt-dlp", "dj"] },
                { id: "sketchpadWidget", label: t("settings.widgets.sketchpad", "Widget de Pizarra / Sketchpad"), keywords: ["dibujo", "pizarra", "sketchpad", "notas", "lienzo"] },
              ],
            },
          ]
        : []),
      {
        id: "stickers",
        label: t("settings.tabs.stickersAndEmojis", "Stickers y Emojis"),
        icon: "sticky_note_2",
        keywords: ["stickers", "emojis", "pegatinas", "paquetes", "emotes"],
        features: [
          { id: "stickerPacks", label: t("settings.stickers.packs", "Colección de packs de stickers"), keywords: ["stickers", "packs", "pegatinas", "onipkg"] },
          { id: "importStickers", label: t("settings.stickers.import", "Importar paquete de stickers (.onipkg)"), keywords: ["importar", "cargar", "instalar", "subir", "stickers"] },
          { id: "emojiPacks", label: t("settings.emojis.packsFeature", "Colección de packs de emojis"), keywords: ["emojis", "packs", "emotes", "shortcode", "onipkg"] },
          { id: "importEmojis", label: t("settings.emojis.importFeature", "Importar paquete de emojis (.onipkg, .zip) o imágenes"), keywords: ["importar", "cargar", "instalar", "subir", "emojis", "zip", "emoji.gg"] },
        ],
      },
      {
        id: "plugins",
        label: t("settings.tabs.plugins", "Complementos"),
        icon: "extension",
        keywords: ["plugins", "complementos", "addons", "comunidad", "extensiones"],
        features: [
          { id: "installedPlugins", label: t("settings.plugins.installed", "Complementos y Addons instalados"), keywords: ["addons", "complementos", "plugins", "extensiones"] },
          { id: "pluginCommunity", label: t("settings.plugins.community", "Explorar catálogo de la comunidad"), keywords: ["catalogo", "descargar", "comunidad", "buscar"] },
        ],
      },
      {
        id: "backup",
        label: t("settings.tabs.backup", "Copias de Seguridad"),
        icon: "settings_backup_restore",
        keywords: ["backup", "copia", "respaldo", "onipkg", "restaurar", "exportar", "seguridad"],
        features: [
          { id: "exportBackup", label: t("settings.backup.exportTitle", "Exportar copia en formato .onipkg"), keywords: ["exportar", "guardar", "onipkg", "backup"] },
          { id: "importBackup", label: t("settings.backup.importTitle", "Restaurar desde paquete .onipkg"), keywords: ["importar", "restaurar", "cargar", "backup"] },
          { id: "vaultBackup", label: t("settings.backup.vaultTitle", "Bóveda local y copias automáticas"), keywords: ["boveda", "auto", "programacion", "frecuencia"] },
        ],
      },
      {
        id: "about",
        label: t("settings.tabs.about", "Acerca de"),
        icon: "info",
        keywords: ["acerca de", "version", "actualizaciones", "diagnostico", "info"],
        features: [
          { id: "appVersion", label: t("settings.about.version", "Versión de Onicord y Actualizaciones"), keywords: ["version", "actualizar", "update", "github", "releases"] },
          { id: "oniDiag", label: t("settings.about.diag", "Diagnósticos de red P2P y WebRTC"), keywords: ["diagnostico", "onidiag", "red", "hyperswarm", "webrtc"] },
          { id: "credits", label: t("settings.about.credits", "Créditos y licencias de código abierto"), keywords: ["creditos", "licencias", "github", "autores"] },
        ],
      },
    ];
    if (import.meta.env.DEV) {
      list.push({
        id: "dev",
        label: t("settings.tabs.developer"),
        icon: "developer_mode",
        keywords: ["dev", "desarrollo", "sandbox", "debug"],
        features: [
          { id: "sandboxDev", label: "Sandbox de desarrollo de complementos", keywords: ["sandbox", "devtools", "test"] },
        ],
      });
    }
    return list;
  }, [t, isLegacyDashboardV1]);

  const [section, setSection] = useState(() =>
    initialSection === "widgets" && !isLegacyDashboardV1 ? "general" : initialSection || "general"
  );
  const [expressionsSubTab, setExpressionsSubTab] = useState("stickers");

  const handleSectionChange = (nextSection, featureId = null) => {
    setSection(nextSection);
    if (featureId === "emojiPacks" || featureId === "importEmojis") {
      setExpressionsSubTab("emojis");
    } else if (featureId === "stickerPacks" || featureId === "importStickers") {
      setExpressionsSubTab("stickers");
    }
  };

  useEffect(() => {
    if (initialSection) {
      setSection(initialSection === "widgets" && !isLegacyDashboardV1 ? "general" : initialSection);
    }
  }, [initialSection, isLegacyDashboardV1]);

  useEffect(() => {
    if (!isLegacyDashboardV1 && section === "widgets") {
      setSection("general");
    }
  }, [isLegacyDashboardV1, section]);

  const [nickname, setNickname] = useState(profile?.nickname ?? "");
  const [avatar, setAvatar] = useState(profile?.avatar ?? null);
  const [banner, setBanner] = useState(profile?.banner ?? null);
  const [audio, setAudio] = useState(() => normalizeAudioSettings(profile?.audio));
  const [healedAudioBaseline, setHealedAudioBaseline] = useState({});
  const handleAutoHealAudio = useCallback((patch) => {
    setAudio((a) => ({ ...a, ...patch }));
    setHealedAudioBaseline((prev) => ({ ...prev, ...patch }));
  }, []);
  const [general, setGeneral] = useState(() => normalizeGeneralSettings(profile?.general));
  const initialKeybindingsRef = useRef(null);
  if (initialKeybindingsRef.current === null) {
    initialKeybindingsRef.current = normalizeKeybindings(profile?.keybindings);
  }
  const [keybindings, setKeybindings] = useState(() => initialKeybindingsRef.current);

  const [overlay, setOverlay] = useState(() => ({
    enabled: profile?.overlay?.enabled ?? true,
    position: profile?.overlay?.position ?? "top-left",
    opacity: profile?.overlay?.opacity ?? 0.6,
    autoHideWhenQuiet: profile?.overlay?.autoHideWhenQuiet ?? false,
    avatarOnly: profile?.overlay?.avatarOnly ?? false,
    showNameOnlyWhenSpeaking: profile?.overlay?.showNameOnlyWhenSpeaking ?? false,
  }));

  const [customLink, setCustomLink] = useState(profile?.customLink ?? "");
  const [profileColor, setProfileColor] = useState(profile?.profileColor ?? "");
  const [showRichPresence, setShowRichPresence] = useState(profile?.showRichPresence ?? true);
  const [customStatus, setCustomStatus] = useState(profile?.customStatus ?? "");
  const [customGames, setCustomGames] = useState(() => (Array.isArray(profile?.customGames) ? profile.customGames : []));

  const resolvedCurrentServer = useMemo(() => {
    if (currentServer) return currentServer;
    if (activeServerId && servers.length > 0) {
      return servers.find((s) => s.id === activeServerId || s.roomCode === activeServerId) || null;
    }
    return null;
  }, [currentServer, activeServerId, servers]);

  const [serverProfiles, setServerProfiles] = useState(() => ({
    ...(profile?.serverProfiles || {}),
  }));
  const [selectedServerScope, setSelectedServerScope] = useState(() => {
    if (initialServerScope) {
      const match = servers.find((s) => s.id === initialServerScope || s.roomCode === initialServerScope);
      return (match?.roomCode || initialServerScope).toUpperCase();
    }
    return "global";
  });

  useEffect(() => {
    if (initialServerScope) {
      const match = servers.find((s) => s.id === initialServerScope || s.roomCode === initialServerScope);
      setSelectedServerScope((match?.roomCode || initialServerScope).toUpperCase());
    }
  }, [initialServerScope, servers]);

  const handleUpdateServerProfile = (scope, patch) => {
    const safeKey = String(scope).trim().toUpperCase();
    setServerProfiles((prev) => {
      const existing = prev[safeKey] || prev[scope] || {};
      return {
        ...prev,
        [safeKey]: {
          ...existing,
          ...patch,
          updatedAt: Date.now(),
        },
      };
    });
  };

  const handleResetServerProfile = (scope) => {
    const safeKey = String(scope).trim().toUpperCase();
    setServerProfiles((prev) => {
      const next = { ...prev };
      delete next[safeKey];
      delete next[scope];
      return next;
    });
  };

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const {
    isTestingMic,
    micLevel,
    isGateOpen,
    isMonitoring,
    toggleMicTest,
    toggleMonitoring,
  } = useMicTest(audio);
  const { inputs, outputs, videoInputs, devicesLoading, refreshDevices } = useAudioDevices(section === "audio");

  const [visibilidadWidgets, setVisibilidadWidgets] = useState(() => {
    const layoutActual = currentLayout || {};
    return getCombinedConfigs().reduce((acc, curr) => {
      acc[curr.id] = Object.prototype.hasOwnProperty.call(
        layoutActual,
        curr.id,
      );
      return acc;
    }, {});
  });

  const profileReady = nickname.trim().length >= 2;
  const userId = profile?.id;

  const handleToggleWidget = (widgetId) => {
    setVisibilidadWidgets((prev) => {
      const nuevoEstado = { ...prev, [widgetId]: !prev[widgetId] };
      let nuevoLayout = {};

      const celdaEstaOcupada = (x, y, w, h, elLayout) => {
        return Object.values(elLayout).some(
          (o) =>
            x < o.x + o.w &&
            x + w > o.x &&
            y < o.y + o.h &&
            y + h > o.y
        );
      };

      const reubicarEnEspacioVacio = (targetGeo, elLayout) => {
        for (let y = 1; y <= 6; y++) {
          for (let x = 1; x <= 12; x++) {
            if (x + targetGeo.w - 1 <= 12 && y + targetGeo.h - 1 <= 6) {
              if (!celdaEstaOcupada(x, y, targetGeo.w, targetGeo.h, elLayout)) {
                return { x, y, w: targetGeo.w, h: targetGeo.h };
              }
            }
          }
        }
        return null;
      };

      const packLayout = (estadoDeVisibilidad) => {
        let packed = {};
        getCombinedConfigs().forEach((meta) => {
          if (estadoDeVisibilidad[meta.id]) {
            const Comp = getWidgetComponent(meta.id);
            const w = Comp?.minW || meta.defaultGeo?.w || 1;
            const h = Comp?.minH || meta.defaultGeo?.h || 1;
            let targetGeo = { w, h };
            let slot = reubicarEnEspacioVacio(targetGeo, packed);
            if (!slot) {
              slot = { x: 1, y: 1, w, h };
            }
            packed[meta.id] = slot;
          }
        });
        return packed;
      };

      getCombinedConfigs().forEach((meta) => {
        if (nuevoEstado[meta.id]) {
          if (currentLayout[meta.id]) {
            nuevoLayout[meta.id] = { ...currentLayout[meta.id] };
          }
        }
      });

      if (nuevoEstado[widgetId] && !currentLayout[widgetId]) {
        const meta = getCombinedConfigs().find((m) => m.id === widgetId);
        if (meta) {
          const Comp = getWidgetComponent(widgetId);
          const minW = Comp?.minW || meta.defaultGeo?.w || 1;
          const minH = Comp?.minH || meta.defaultGeo?.h || 1;

          let slot = reubicarEnEspacioVacio(meta.defaultGeo || { w: 2, h: 2 }, nuevoLayout);
          if (slot) {
            nuevoLayout[widgetId] = slot;
          } else {
            slot = reubicarEnEspacioVacio({ w: minW, h: minH }, nuevoLayout);
            if (slot) {
              nuevoLayout[widgetId] = slot;
            } else {
              let conseguido = false;

              while (true) {
                const shrinkable = Object.keys(nuevoLayout).map((k) => {
                  const C = getWidgetComponent(k);
                  const mW = C?.minW || 1;
                  const mH = C?.minH || 1;
                  const geo = nuevoLayout[k];
                  return {
                    key: k,
                    w: geo.w,
                    h: geo.h,
                    minW: mW,
                    minH: mH,
                    area: geo.w * geo.h,
                    excessW: geo.w - mW,
                    excessH: geo.h - mH,
                  };
                }).filter((item) => item.excessW > 0 || item.excessH > 0);

                if (shrinkable.length === 0) {
                  break;
                }

                shrinkable.sort((a, b) => b.area - a.area);
                const target = shrinkable[0];

                if (target.excessW > target.excessH) {
                  nuevoLayout[target.key].w -= 1;
                } else {
                  nuevoLayout[target.key].h -= 1;
                }

                slot = reubicarEnEspacioVacio({ w: minW, h: minH }, nuevoLayout);
                if (slot) {
                  nuevoLayout[widgetId] = slot;
                  conseguido = true;
                  break;
                }
              }

              if (!conseguido) {
                nuevoLayout = packLayout(nuevoEstado);
              }
            }
          }
        }
      }

      localStorage.setItem(STORAGE_KEY, JSON.stringify(nuevoLayout));
      if (onUpdateLayout) onUpdateLayout(nuevoLayout);

      return nuevoEstado;
    });
  };

  const handleResetBento = () => {
    setShowResetConfirm(true);
  };

  const hasUnsavedChanges = useMemo(() => {
    const origNickname = (profile?.nickname ?? "").trim();
    const origAvatar = profile?.avatar ?? null;
    const origBanner = profile?.banner ?? null;
    const origCustomLink = (profile?.customLink ?? "").trim();
    const origProfileColor = profile?.profileColor ?? "";
    const origShowRichPresence = profile?.showRichPresence ?? true;
    const origCustomStatus = (profile?.customStatus ?? "").trim();

    if (nickname.trim() !== origNickname) return true;
    if (avatar !== origAvatar) return true;
    if (banner !== origBanner) return true;
    if (customLink.trim() !== origCustomLink) return true;
    if (profileColor !== origProfileColor) return true;
    if (showRichPresence !== origShowRichPresence) return true;
    if (customStatus.trim() !== origCustomStatus) return true;

    const currentAudio = normalizeAudioSettings(audio);
    const originalAudio = normalizeAudioSettings({
      ...(profile?.audio || {}),
      ...healedAudioBaseline,
    });

    if (currentAudio.inputDeviceId !== originalAudio.inputDeviceId) return true;
    if (currentAudio.outputDeviceId !== originalAudio.outputDeviceId) return true;
    if (currentAudio.videoDeviceId !== originalAudio.videoDeviceId) return true;
    if (currentAudio.inputDeviceLabel !== originalAudio.inputDeviceLabel) return true;
    if (currentAudio.outputDeviceLabel !== originalAudio.outputDeviceLabel) return true;
    if (currentAudio.videoDeviceLabel !== originalAudio.videoDeviceLabel) return true;
    if (currentAudio.inputVolume !== originalAudio.inputVolume) return true;
    if (currentAudio.outputVolume !== originalAudio.outputVolume) return true;
    if (currentAudio.autoVad !== originalAudio.autoVad) return true;
    if (currentAudio.vadThreshold !== originalAudio.vadThreshold) return true;
    if (currentAudio.noiseSuppression !== originalAudio.noiseSuppression) return true;
    if (currentAudio.noiseSuppressionMode !== originalAudio.noiseSuppressionMode) return true;
    if (currentAudio.echoCancellation !== originalAudio.echoCancellation) return true;
    if (currentAudio.autoGainControl !== originalAudio.autoGainControl) return true;
    if (currentAudio.inputMode !== originalAudio.inputMode) return true;
    if (currentAudio.pttHotkey !== originalAudio.pttHotkey) return true;
    if (currentAudio.dynamicsCompression !== originalAudio.dynamicsCompression) return true;
    if (currentAudio.autoDucking !== originalAudio.autoDucking) return true;
    if (currentAudio.autoDuckingAmount !== originalAudio.autoDuckingAmount) return true;

    const currentGeneral = normalizeGeneralSettings(general);
    const originalGeneral = normalizeGeneralSettings(profile?.general);

    if (currentGeneral.openAtLogin !== originalGeneral.openAtLogin) return true;
    if (currentGeneral.minimizeToTray !== originalGeneral.minimizeToTray) return true;
    if (currentGeneral.closeBehavior !== originalGeneral.closeBehavior) return true;
    if (currentGeneral.startMinimized !== originalGeneral.startMinimized) return true;
    if (currentGeneral.enableNotifications !== originalGeneral.enableNotifications) return true;
    if (currentGeneral.enableSoundEffects !== originalGeneral.enableSoundEffects) return true;
    if (currentGeneral.sfxLevel !== originalGeneral.sfxLevel) return true;
    if (currentGeneral.disableHardwareAcceleration !== originalGeneral.disableHardwareAcceleration) return true;
    if (currentGeneral.language !== originalGeneral.language) return true;
    if (currentGeneral.zoomLevel !== originalGeneral.zoomLevel) return true;
    if (currentGeneral.enableQuickSuggestions !== originalGeneral.enableQuickSuggestions) return true;
    if (currentGeneral.enableContinuousAnimations !== originalGeneral.enableContinuousAnimations) return true;
    if (currentGeneral.enableOpenGraph !== originalGeneral.enableOpenGraph) return true;
    if (currentGeneral.autoDownloadAppUpdates !== originalGeneral.autoDownloadAppUpdates) return true;
    if (currentGeneral.autoUpdatePlugins !== originalGeneral.autoUpdatePlugins) return true;
    if (currentGeneral.autoDownloadFiles !== originalGeneral.autoDownloadFiles) return true;
    if (currentGeneral.autoDownloadMaxSizeMB !== originalGeneral.autoDownloadMaxSizeMB) return true;
    if (currentGeneral.downloadDirectory !== originalGeneral.downloadDirectory) return true;
    if (currentGeneral.blurNsfwContent !== originalGeneral.blurNsfwContent) return true;

    const originalKeybindings = initialKeybindingsRef.current || [];
    if (keybindings.length !== originalKeybindings.length) return true;
    for (let i = 0; i < keybindings.length; i++) {
      const kb = keybindings[i];
      const orig = originalKeybindings.find((o) => o.id === kb.id);
      if (!orig) return true;
      if (kb.action !== orig.action) return true;
      if (kb.shortcut !== orig.shortcut) return true;
    }

    const origOverlay = {
      enabled: profile?.overlay?.enabled ?? true,
      position: profile?.overlay?.position ?? "top-left",
      opacity: profile?.overlay?.opacity ?? 0.6,
      autoHideWhenQuiet: profile?.overlay?.autoHideWhenQuiet ?? false,
      avatarOnly: profile?.overlay?.avatarOnly ?? false,
      showNameOnlyWhenSpeaking: profile?.overlay?.showNameOnlyWhenSpeaking ?? false,
    };
    if (overlay.enabled !== origOverlay.enabled) return true;
    if (overlay.position !== origOverlay.position) return true;
    if (overlay.opacity !== origOverlay.opacity) return true;
    if (overlay.autoHideWhenQuiet !== origOverlay.autoHideWhenQuiet) return true;
    if (overlay.avatarOnly !== origOverlay.avatarOnly) return true;
    if (overlay.showNameOnlyWhenSpeaking !== origOverlay.showNameOnlyWhenSpeaking) return true;

    const origCustomGames = Array.isArray(profile?.customGames) ? profile.customGames : [];
    if (customGames.length !== origCustomGames.length) return true;
    for (let i = 0; i < customGames.length; i++) {
      const cg = customGames[i];
      const orig = origCustomGames.find((o) => (o.id && o.id === cg.id) || o.exe === cg.exe);
      if (!orig) return true;
      if (
        cg.title !== orig.title ||
        cg.enabled !== orig.enabled ||
        cg.type !== orig.type ||
        cg.cover !== orig.cover
      )
        return true;
    }

    if (JSON.stringify(serverProfiles) !== JSON.stringify(profile?.serverProfiles || {})) return true;
    return false;
  }, [
    profile,
    nickname,
    avatar,
    banner,
    customLink,
    profileColor,
    showRichPresence,
    customStatus,
    audio,
    healedAudioBaseline,
    general,
    keybindings,
    overlay,
    customGames,
    serverProfiles,
  ]);

  const handleRevertChanges = () => {
    if (i18n.language !== initialLanguageRef.current) {
      i18n.changeLanguage(initialLanguageRef.current);
      localStorage.setItem("onicord_language", initialLanguageRef.current);
    }
    if (initialZoomRef.current !== undefined) {
      document.documentElement.style.zoom = Number(initialZoomRef.current) / 100;
      document.body.style.zoom = "";
      localStorage.setItem("onicord_zoom_level", String(initialZoomRef.current));
    }
  };
  const handleRevertLanguage = handleRevertChanges;

  useEffect(() => {
    return () => {
      if (!isSavedRef.current && initialZoomRef.current !== undefined) {
        document.documentElement.style.zoom = Number(initialZoomRef.current) / 100;
        document.body.style.zoom = "";
        localStorage.setItem("onicord_zoom_level", String(initialZoomRef.current));
      }
    };
  }, []);

  const handleCloseAttempt = () => {
    if (hasUnsavedChanges) {
      setShowCloseConfirm(true);
    } else {
      onClose();
    }
  };

  const handleSubmitProfile = async () => {
    if (!profileReady || busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await window.electronAPI.saveProfile({
        id: userId,
        nickname: nickname.trim(),
        avatar,
        banner,
        audio: normalizeAudioSettings(audio),
        general: normalizeGeneralSettings(general),
        customLink: customLink.trim(),
        profileColor,
        showRichPresence,
        customStatus: customStatus.trim(),
        keybindings,
        overlay,
        customGames,
        serverProfiles,
      });
      if (window.electronAPI?.setOverlaySettings) {
        await window.electronAPI.setOverlaySettings(overlay);
      }
      onSaved(saved);
      if (saved?.audio) {
        localStorage.setItem("onicord_preferred_webcam", saved.audio.videoDeviceId || "");
      }
      if (saved?.general) {
        localStorage.setItem("onicord_general_settings", JSON.stringify(saved.general));
        const isContinuous = saved.general.enableContinuousAnimations !== false;
        document.documentElement.setAttribute("data-continuous-animations", isContinuous ? "true" : "false");
        window.dispatchEvent(
          new CustomEvent("onicord:general-settings-updated", { detail: saved.general })
        );
      }
      isSavedRef.current = true;
      soundEngine.playCue("success");
      onClose();
    } catch (err) {
      setError(err.message || "No se pudo guardar el perfil.");
    } finally {
      setBusy(false);
    }
  };

  const renderFooter = () => {
    if (hasUnsavedChanges) {
      return (
        <>
          <ModalButton key="btn-cancel" variant="secondary" onClick={handleCloseAttempt} disabled={busy}>
            {t("common.cancel")}
          </ModalButton>
          <ModalButton
            key="btn-save"
            variant="primary"
            disabled={!profileReady || busy}
            onClick={handleSubmitProfile}
          >
            {busy ? t("common.saving") || "Guardando…" : t("common.save")}
          </ModalButton>
        </>
      );
    }
    return (
      <ModalButton key="btn-ready" variant="primary" onClick={onClose}>
        {t("common.confirm")}
      </ModalButton>
    );
  };

  return (
    <ModalShell
      title="Onicord"
      subtitle={t("settings.title")}
      sections={sections}
      activeSection={section}
      onSectionChange={handleSectionChange}
      onClose={handleCloseAttempt}
      footer={renderFooter()}
      sidebarFooter={
        <button
          type="button"
          onClick={() => setShowDeleteConfirm(true)}
          className="onicord-modal-nav-item flex items-center gap-2.5 w-full !text-onicord-danger hover:!bg-onicord-danger/10 font-semibold cursor-pointer border border-transparent"
        >
          <MaterialIcon
            name="delete_forever"
            size="sm"
            className="shrink-0 opacity-80"
          />
          <span>{t("settings.deleteAccount", "Eliminar cuenta")}</span>
        </button>
      }
    >
      <Suspense
        fallback={
          <div className="space-y-4 py-2">
            <div className="h-24 rounded-onicord-inner onicord-skeleton-breath" />
            <div className="h-36 rounded-onicord-inner onicord-skeleton-breath onicord-skeleton-stagger-2" />
          </div>
        }
      >
      {section === "general" && (
        <GeneralTab general={general} setGeneral={setGeneral} />
      )}

      {section === "profile" && (
        <ProfileTab
          nickname={nickname}
          setNickname={setNickname}
          avatar={avatar}
          setAvatar={setAvatar}
          banner={banner}
          setBanner={setBanner}
          customLink={customLink}
          setCustomLink={setCustomLink}
          profileColor={profileColor}
          setProfileColor={setProfileColor}
          showRichPresence={showRichPresence}
          setShowRichPresence={setShowRichPresence}
          customStatus={customStatus}
          setCustomStatus={setCustomStatus}
          setError={setError}
          servers={servers}
          currentServer={resolvedCurrentServer}
          serverProfiles={serverProfiles}
          selectedScope={selectedServerScope}
          onScopeChange={setSelectedServerScope}
          onUpdateServerProfile={handleUpdateServerProfile}
          onResetServerProfile={handleResetServerProfile}
        />
      )}

      {section === "audio" && (
        <AudioTab
          audio={audio}
          setAudio={setAudio}
          onAutoHealAudio={handleAutoHealAudio}
          inputs={inputs}
          outputs={outputs}
          videoInputs={videoInputs}
          refreshDevices={refreshDevices}
          isTestingMic={isTestingMic}
          micLevel={micLevel}
          isGateOpen={isGateOpen}
          isMonitoring={isMonitoring}
          toggleMicTest={toggleMicTest}
          toggleMonitoring={toggleMonitoring}
        />
      )}

      {section === "keybindings" && (
        <KeybindingsTab keybindings={keybindings} setKeybindings={setKeybindings} />
      )}

      {section === "overlay" && (
        <OverlayTab overlay={overlay} setOverlay={setOverlay} />
      )}

      {section === "games" && (
        <GamesActivityTab
          showRichPresence={showRichPresence}
          setShowRichPresence={setShowRichPresence}
          customGames={customGames}
          setCustomGames={setCustomGames}
        />
      )}

      {section === "appearance" && <ThemeManagerTab profile={profile} />}

      {isLegacyDashboardV1 && section === "widgets" && (
        <WidgetsTab
          visibilidadWidgets={visibilidadWidgets}
          handleToggleWidget={handleToggleWidget}
          handleResetBento={handleResetBento}
        />
      )}

      {section === "stickers" && (
        <div className="space-y-4">
          <div className="onicord-settings-row flex-col items-stretch gap-2.5">
            <SegmentedControl
              role="tablist"
              playSound
              value={expressionsSubTab}
              onChange={setExpressionsSubTab}
              options={[
                { value: "stickers", label: t("settings.tabs.stickers", "Stickers") },
                { value: "emojis", label: t("settings.tabs.emojis", "Emojis") },
              ]}
            />
          </div>
          {expressionsSubTab === "stickers" ? (
            <StickerManagerTab
              profile={profile}
              currentLayout={currentLayout}
              onUpdateLayout={onUpdateLayout}
            />
          ) : (
            <EmojiManagerTab profile={profile} />
          )}
        </div>
      )}

      {section === "plugins" && (
        <PluginsTab profile={profile} onSaved={onSaved} />
      )}

      {section === "backup" && <BackupTab />}

      {section === "about" && <AboutTab />}

      {section === "dev" && (
        <DevSandboxTab profile={profile} onProfileChange={onSaved} servers={servers} activeServerId={activeServerId} />
      )}
      </Suspense>

      {error && (
        <p className="onicord-error-banner mt-4 animate-fade-in">{error}</p>
      )}

      {showResetConfirm && (
        <ConfirmDialogModal
          isOpen={showResetConfirm}
          title={t("settings.resetBento")}
          message={t("settings.resetBento")}
          confirmLabel={t("common.confirm")}
          cancelLabel={t("common.cancel")}
          onConfirm={() => {
            localStorage.removeItem(STORAGE_KEY);
            const baseGeometrias = getCombinedConfigs().reduce((acc, curr) => {
              acc[curr.id] = { ...curr.defaultGeo };
              return acc;
            }, {});
            onUpdateLayout(baseGeometrias);
            soundEngine.playCue("undo");
            setShowResetConfirm(false);
          }}
          onCancel={() => setShowResetConfirm(false)}
        />
      )}

      {showCloseConfirm && (
        <ConfirmDialogModal
          isOpen={showCloseConfirm}
          title={t("settings.unsavedChangesTitle", "Unsaved Changes")}
          message={t("settings.unsavedChangesPrompt", "You have unsaved changes. Are you sure you want to discard them?")}
          confirmLabel={t("settings.discardChanges", "Discard Changes")}
          cancelLabel={t("settings.keepEditing", "Keep Editing")}
          onConfirm={() => {
            setShowCloseConfirm(false);
            handleRevertChanges();
            onClose();
          }}
          onCancel={() => setShowCloseConfirm(false)}
        />
      )}

      {showDeleteConfirm && (
        <ConfirmDialogModal
          isOpen={showDeleteConfirm}
          title={t("profileTab.deleteAccount", "Eliminar Cuenta")}
          message={t("settings.deleteAccountConfirmMessage", "¿Estás seguro de que deseas eliminar tu cuenta? Esto borrará tu perfil, servidores y chats de forma permanente.")}
          confirmLabel={t("common.confirm")}
          cancelLabel={t("common.cancel")}
          onConfirm={() => {
            setShowDeleteConfirm(false);
            onDeleteAccount();
          }}
          onCancel={() => setShowDeleteConfirm(false)}
        />
      )}
    </ModalShell>
  );
}

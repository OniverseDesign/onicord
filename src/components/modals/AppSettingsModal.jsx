import { useState, useRef, useEffect, useMemo, useCallback, lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import ModalShell, {
  ModalButton,
} from "../ui/ModalShell";
import MaterialIcon from "../icons/MaterialIcon";
import SegmentedControl from "../ui/SegmentedControl";
import { normalizeAudioSettings, DEFAULT_AUDIO } from "../../lib/audioSettings";
import ConfirmDialogModal from "./ConfirmDialogModal";
import { useMicTest } from "../../hooks/useMicTest";
import { useAudioDevices } from "../../hooks/useAudioDevices";
import { normalizeKeybindings } from "../../lib/defaultKeybindings";
import { normalizeGeneralSettings, DEFAULT_GENERAL } from "../../lib/generalSettings";
import { soundEngine } from "../../lib/soundEngine";
import { useAiCopilotStore } from "../../stores/useAiCopilotStore";

const StickerManagerTab = lazy(() => import("../settings/StickerManagerTab"));
const EmojiManagerTab = lazy(() => import("../settings/EmojiManagerTab"));
const ThemeManagerTab = lazy(() => import("../settings/ThemeManagerTab"));
const ProfileTab = lazy(() => import("../settings/ProfileTab"));
const AudioTab = lazy(() => import("../settings/AudioTab"));
const GeneralTab = lazy(() => import("../settings/GeneralTab"));
const DevSandboxTab = lazy(() => import("../settings/DevSandboxTab"));
const AboutTab = lazy(() => import("../settings/AboutTab"));
const PluginsTab = lazy(() => import("../settings/PluginsTab"));
const AiCopilotTab = lazy(() => import("../settings/AiCopilotTab"));
const KeybindingsTab = lazy(() => import("../settings/KeybindingsTab"));
const BackupTab = lazy(() => import("../settings/BackupTab"));
const NodeManagerTab = lazy(() => import("../settings/NodeManagerTab"));
const MobileAppTab = lazy(() => import("../settings/MobileAppTab"));
const OverlayTab = lazy(() => import("../settings/OverlayTab"));
const GamesActivityTab = lazy(() => import("../settings/GamesActivityTab"));

export default function AppSettingsModal({
  profile,
  onClose,
  onSaved,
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
        id: "aiCopilot",
        label: t("settings.tabs.aiCopilot", "Onicord Agent"),
        icon: "auto_awesome",
        keywords: [
          "ia",
          "ai",
          "agent",
          "onicord agent",
          "copiloto",
          "copilot",
          "ollama",
          "lm studio",
          "llama.cpp",
          "bigmoe",
          "gemini",
          "claude",
          "openai",
          "meta",
          "chatbot",
          "llm",
          "modelo",
        ],
        features: [
          { id: "aiEnable", label: t("settings.aiCopilot.enableTitle", "Activar Onicord Agent en canales"), keywords: ["ia", "agent", "activar", "privado"] },
          { id: "aiProvider", label: t("settings.aiCopilot.providerTitle", "Proveedor y Conexión"), keywords: ["ollama", "lm studio", "llamacpp", "bigmoe", "gemini", "claude", "openai", "meta", "api", "endpoint"] },
          { id: "aiBehavior", label: t("settings.aiCopilot.behaviorTitle", "Comportamiento y Permisos"), keywords: ["prompt", "temperatura", "herramientas", "reacciones"] },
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
        id: "node",
        label: t("settings.tabs.node", "Nodo Standalone"),
        icon: "dns",
        keywords: ["nodo", "node", "docker", "vps", "raspberry", "headless", "archivo", "24/7"],
        features: [
          { id: "nodeConnection", label: t("settings.node.title", "Nodo Standalone (onicord-node)"), keywords: ["nodo", "docker", "vps", "token", "archivo"] },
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
        id: "mobileApp",
        label: t("settings.tabs.mobileApp", "App Móvil"),
        icon: "smartphone",
        keywords: ["movil", "mobile", "android", "qr", "vincular", "telefono", "pairing", "sincronizar"],
        features: [
          { id: "pairQr", label: t("settings.mobileApp.pairTitle", "Vincular Onicord Android (QR P2P)"), keywords: ["qr", "vincular", "android", "mobile", "movil", "sas"] },
        ],
      });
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
  }, [t]);

  const [section, setSection] = useState(() =>
    initialSection &&
    initialSection !== "widgets" &&
    (import.meta.env.DEV || initialSection !== "mobileApp")
      ? initialSection
      : "general"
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
      const next =
        initialSection === "widgets" ||
        (!import.meta.env.DEV && initialSection === "mobileApp")
          ? "general"
          : initialSection;
      setSection(next);
    }
  }, [initialSection]);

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

  const storeAiConfig = useAiCopilotStore((s) => s.config);
  const isAiConfigLoaded = useAiCopilotStore((s) => s.isConfigLoaded);
  const loadAiConfig = useAiCopilotStore((s) => s.loadConfig);
  const saveAiConfig = useAiCopilotStore((s) => s.saveConfig);
  const [aiCopilot, setAiCopilot] = useState(() => ({ ...storeAiConfig }));
  const [aiCopilotBaseline, setAiCopilotBaseline] = useState(() => ({ ...storeAiConfig }));
  const aiSyncedRef = useRef(isAiConfigLoaded);

  useEffect(() => {
    if (!isAiConfigLoaded) {
      loadAiConfig();
    }
  }, [isAiConfigLoaded, loadAiConfig]);

  useEffect(() => {
    if (isAiConfigLoaded && !aiSyncedRef.current) {
      aiSyncedRef.current = true;
      setAiCopilot({ ...storeAiConfig });
      setAiCopilotBaseline({ ...storeAiConfig });
    }
  }, [isAiConfigLoaded, storeAiConfig]);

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

  const profileReady = nickname.trim().length >= 2;
  const userId = profile?.id;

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
    if (JSON.stringify(aiCopilot) !== JSON.stringify(aiCopilotBaseline)) return true;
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
    aiCopilot,
    aiCopilotBaseline,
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
      if (JSON.stringify(aiCopilot) !== JSON.stringify(aiCopilotBaseline)) {
        const savedAi = await saveAiConfig(aiCopilot);
        setAiCopilot({ ...savedAi });
        setAiCopilotBaseline({ ...savedAi });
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
            <StickerManagerTab profile={profile} />
          ) : (
            <EmojiManagerTab profile={profile} />
          )}
        </div>
      )}

      {section === "plugins" && (
        <PluginsTab profile={profile} onSaved={onSaved} />
      )}

      {section === "aiCopilot" && (
        <AiCopilotTab aiCopilot={aiCopilot} setAiCopilot={setAiCopilot} />
      )}

      {section === "backup" && <BackupTab />}

      {section === "node" && <NodeManagerTab servers={servers} />}

      {import.meta.env.DEV && section === "mobileApp" && <MobileAppTab />}

      {section === "about" && <AboutTab />}

      {section === "dev" && (
        <DevSandboxTab profile={profile} onProfileChange={onSaved} servers={servers} activeServerId={activeServerId} />
      )}
      </Suspense>

      {error && (
        <p className="onicord-error-banner mt-4 animate-fade-in">{error}</p>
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

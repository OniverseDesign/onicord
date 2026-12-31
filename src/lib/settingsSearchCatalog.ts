/**
 * Shared catalog of App Settings sections and searchable features.
 * Used by both AppSettingsModal and QuickSwitcherModal so setting labels,
 * keywords, and target IDs stay in a single source of truth.
 */

import type { TFunction } from "i18next";

export interface SettingsSectionTarget {
  section: string;
  gamingSubTab?: string;
  dataNetworkSubTab?: string;
  expressionsSubTab?: string;
}

export interface SettingsFeatureEntry {
  id: string;
  label: string;
  keywords: string[];
}

export interface SettingsSectionEntry {
  id: string;
  group: string;
  label: string;
  icon: string;
  keywords: string[];
  features: SettingsFeatureEntry[];
}

export function resolveSettingsSectionTarget(rawSection?: string | null): SettingsSectionTarget {
  if (
    !rawSection ||
    rawSection === "widgets" ||
    (!import.meta.env.DEV && rawSection === "mobileApp")
  ) {
    return { section: "general" };
  }
  if (rawSection === "overlay" || rawSection === "games") {
    return { section: "gaming", gamingSubTab: rawSection };
  }
  if (rawSection === "backup" || rawSection === "node") {
    return { section: "dataAndNetwork", dataNetworkSubTab: rawSection };
  }
  if (rawSection === "emojis") {
    return { section: "stickers", expressionsSubTab: "emojis" };
  }
  return { section: rawSection };
}

export function resolveFeatureSubTabPatch(featureId?: string | null): Partial<SettingsSectionTarget> {
  if (featureId === "emojiPacks" || featureId === "importEmojis") {
    return { expressionsSubTab: "emojis" };
  }
  if (featureId === "stickerPacks" || featureId === "importStickers") {
    return { expressionsSubTab: "stickers" };
  }
  if (
    featureId === "overlayEnable" ||
    featureId === "overlayPosition" ||
    featureId === "overlayOpacity" ||
    featureId === "overlayAutoHide" ||
    featureId === "overlayAvatarOnly"
  ) {
    return { gamingSubTab: "overlay" };
  }
  if (
    featureId === "gameDetection" ||
    featureId === "richPresence" ||
    featureId === "customGames" ||
    featureId === "playtime"
  ) {
    return { gamingSubTab: "games" };
  }
  if (
    featureId === "exportBackup" ||
    featureId === "importBackup" ||
    featureId === "vaultBackup"
  ) {
    return { dataNetworkSubTab: "backup" };
  }
  if (featureId === "nodeConnection") {
    return { dataNetworkSubTab: "node" };
  }
  return {};
}

export function buildSettingsSections(t: TFunction): SettingsSectionEntry[] {
  const groupUser = t("settings.groups.user", "Usuario");
  const groupVoiceGames = t("settings.groups.voiceGames", "Voz, Controles y Juegos");
  const groupPersonalization = t("settings.groups.personalization", "Personalización");
  const groupExtensions = t("settings.groups.extensions", "Extensiones");
  const groupSystem = t("settings.groups.system", "Sistema y Red");
  const groupDev = t("settings.groups.development", "Desarrollo");

  const list = [
    {
      id: "profile",
      group: groupUser,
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
      id: "general",
      group: groupUser,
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
      id: "audio",
      group: groupVoiceGames,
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
      group: groupVoiceGames,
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
      id: "gaming",
      group: groupVoiceGames,
      label: t("settings.tabs.gaming", "Gaming"),
      icon: "sports_esports",
      keywords: ["gaming", "juegos", "overlay", "actividad", "rpc", "discord", "hud", "ejecutables", "jugando"],
      features: [
        { id: "overlayEnable", label: t("settings.overlay.enable", "Activar Overlay en juegos"), keywords: ["overlay", "juegos", "pantalla", "hud", "en juego"] },
        { id: "overlayPosition", label: t("settings.overlay.position", "Posición del Overlay en pantalla"), keywords: ["posicion", "esquina", "arriba", "abajo", "derecha", "izquierda"] },
        { id: "overlayOpacity", label: t("settings.overlay.opacity", "Opacidad del Overlay"), keywords: ["opacidad", "transparencia", "fondo", "alfa"] },
        { id: "overlayAutoHide", label: t("settings.overlay.autoHide", "Ocultar automáticamente si no hablan"), keywords: ["ocultar", "auto", "hablar", "silencio", "avatares"] },
        { id: "overlayAvatarOnly", label: t("settings.overlay.avatarOnly", "Mostrar solo avatares sin apodos"), keywords: ["solo avatares", "nombres", "compacto"] },
        { id: "gameDetection", label: t("settings.games.detection", "Detección de videojuegos y programas"), keywords: ["juegos", "programas", "actividad", "jugando", "detectar", "exe"] },
        { id: "richPresence", label: t("settings.games.rpc", "Servidor local Discord RPC"), keywords: ["rpc", "discord", "rich presence", "emuladores", "port"] },
        { id: "customGames", label: t("settings.games.custom", "Añadir programa o juego personalizado"), keywords: ["añadir juego", "personalizado", "ejecutable", "whitelist"] },
        { id: "playtime", label: t("settings.games.playtime", "Horas y estadísticas de juego"), keywords: ["tiempo", "horas", "playtime", "tracker", "estadisticas"] },
      ],
    },
    {
      id: "appearance",
      group: groupPersonalization,
      label: t("settings.tabs.appearance"),
      icon: "palette",
      keywords: ["temas", "apariencia", "diseno", "colores", "dark", "interfaz"],
      features: [
        { id: "themeSelect", label: t("settings.theme.select", "Temas visuales instalados (.onipkg)"), keywords: ["temas", "skins", "apariencia", "diseño", "onipkg"] },
        { id: "accentColor", label: t("settings.theme.accent", "Color de acento de la aplicación"), keywords: ["color", "acento", "cyan", "magenta", "azul", "verde", "paleta"] },
        { id: "themePreview", label: t("settings.theme.preview", "Previsualización interactiva en vivo"), keywords: ["preview", "vista previa", "mockup", "chat"] },
      ],
    },
    {
      id: "stickers",
      group: groupPersonalization,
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
      group: groupExtensions,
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
      group: groupExtensions,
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
      id: "dataAndNetwork",
      group: groupSystem,
      label: t("settings.tabs.dataAndNetwork", "Datos y Red"),
      icon: "dns",
      keywords: ["backup", "copia", "respaldo", "onipkg", "restaurar", "exportar", "seguridad", "nodo", "node", "docker", "vps", "raspberry", "headless", "archivo", "24/7"],
      features: [
        { id: "exportBackup", label: t("settings.backup.exportTitle", "Exportar copia en formato .onipkg"), keywords: ["exportar", "guardar", "onipkg", "backup"] },
        { id: "importBackup", label: t("settings.backup.importTitle", "Restaurar desde paquete .onipkg"), keywords: ["importar", "restaurar", "cargar", "backup"] },
        { id: "vaultBackup", label: t("settings.backup.vaultTitle", "Bóveda local y copias automáticas"), keywords: ["boveda", "auto", "programacion", "frecuencia"] },
        { id: "nodeConnection", label: t("settings.node.title", "Nodo Standalone (onicord-node)"), keywords: ["nodo", "docker", "vps", "token", "archivo"] },
      ],
    },
    {
      id: "about",
      group: groupSystem,
      label: t("settings.tabs.about", "Acerca de"),
      icon: "info",
      keywords: ["acerca", "version", "actualizaciones", "diagnostico", "info"],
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
      group: groupDev,
      label: t("settings.tabs.mobileApp", "App Móvil"),
      icon: "smartphone",
      keywords: ["movil", "mobile", "android", "qr", "vincular", "telefono", "pairing", "sincronizar"],
      features: [
        { id: "pairQr", label: t("settings.mobileApp.pairTitle", "Vincular Onicord Android (QR P2P)"), keywords: ["qr", "vincular", "android", "mobile", "movil", "sas"] },
      ],
    });
    list.push({
      id: "dev",
      group: groupDev,
      label: t("settings.tabs.developer"),
      icon: "developer_mode",
      keywords: ["dev", "desarrollo", "sandbox", "debug"],
      features: [
        { id: "sandboxDev", label: t("settings.tabs.developer"), keywords: ["sandbox", "devtools", "test"] },
      ],
    });
  }

  return list;
}

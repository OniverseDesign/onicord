import React, {
  useRef,
  useMemo,
  useState,
  useEffect,
  type ChangeEvent,
} from "react";
import { useTranslation } from "react-i18next";
import UserProfilePopout from "../ui/UserProfilePopout";
import Select from "../ui/Select";
import RichPresenceCard from "../ui/RichPresenceCard";
import MaterialIcon from "../icons/MaterialIcon";
import ColorPicker from "../ui/ColorPicker";
import { APP_COLORS } from "../../lib/colors";
import { ModalInput } from "../ui/ModalShell";
import { copyTextToClipboard } from "../../lib/clipboard";

const MAX_AVATAR_SIZE = 8 * 1024 * 1024;

interface ServerProfileOverride {
  nickname?: string;
  avatar?: string | null;
  banner?: string | null;
  customLink?: string;
  profileColor?: string;
  customStatus?: string;
  [key: string]: unknown;
}

interface ProfileTabServer {
  id?: string;
  roomCode?: string;
  [key: string]: unknown;
}

interface LocalSecurityIdentity {
  fingerprint?: string;
  [key: string]: unknown;
}

export interface ProfileTabProps {
  nickname: string;
  setNickname: (val: string) => void;
  avatar: string | null;
  setAvatar: (val: string | null) => void;
  banner: string | null;
  setBanner: (val: string | null) => void;
  customLink: string;
  setCustomLink: (val: string) => void;
  profileColor: string;
  setProfileColor: (val: string) => void;
  showRichPresence: boolean;
  setShowRichPresence: (val: boolean) => void;
  customStatus: string;
  setCustomStatus: (val: string) => void;
  setError: (err: string | null) => void;
  servers?: ProfileTabServer[];
  currentServer?: ProfileTabServer | null;
  serverProfiles?: Record<string, ServerProfileOverride>;
  selectedScope?: string;
  onScopeChange?: (scope: string) => void;
  onUpdateServerProfile?: (scopeKey: string, patch: Partial<ServerProfileOverride>) => void;
  onResetServerProfile?: (scopeKey: string | null) => void;
}

export default function ProfileTab({
  nickname,
  setNickname,
  avatar,
  setAvatar,
  banner,
  setBanner,
  customLink,
  setCustomLink,
  profileColor,
  setProfileColor,
  showRichPresence,
  setShowRichPresence,
  customStatus,
  setCustomStatus,
  setError,
  servers = [],
  currentServer = null,
  serverProfiles = {},
  selectedScope = "global",
  onScopeChange,
  onUpdateServerProfile,
  onResetServerProfile,
}: ProfileTabProps) {
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const bannerFileRef = useRef<HTMLInputElement | null>(null);
  const [localIdentity, setLocalIdentity] = useState<LocalSecurityIdentity | null>(null);
  const [copiedFingerprint, setCopiedFingerprint] = useState(false);

  useEffect(() => {
    let active = true;
    window.electronAPI
      ?.getLocalSecurityIdentity?.()
      .then((res) => {
        if (active && res) setLocalIdentity(res as LocalSecurityIdentity);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Canonical key for the server we are currently in (uppercase roomCode preferred)
  const currentServerKey = useMemo(() => {
    if (!currentServer) return null;
    return String(currentServer.roomCode || currentServer.id || "")
      .trim()
      .toUpperCase();
  }, [currentServer]);

  const isServerScope = Boolean(selectedScope && selectedScope !== "global");
  const activeScopeKey = isServerScope
    ? selectedScope || currentServerKey
    : null;
  const currentServerOverride = activeScopeKey
    ? serverProfiles[activeScopeKey] ||
      serverProfiles[activeScopeKey.toUpperCase()] ||
      {}
    : {};

  const currentNick = isServerScope
    ? (currentServerOverride.nickname ?? "")
    : nickname;
  const currentAvatar = isServerScope
    ? currentServerOverride.avatar !== undefined
      ? currentServerOverride.avatar
      : null
    : avatar;
  const currentBanner = isServerScope
    ? currentServerOverride.banner !== undefined
      ? currentServerOverride.banner
      : null
    : banner;
  const currentLink = isServerScope
    ? (currentServerOverride.customLink ?? "")
    : customLink;
  const currentColor = isServerScope
    ? (currentServerOverride.profileColor ?? "")
    : profileColor;
  const currentStatus = isServerScope
    ? (currentServerOverride.customStatus ?? "")
    : customStatus;

  const handleScopeSelectChange = (e: { target: { value?: string | number } }) => {
    const val = String(e.target.value ?? "");
    if (val === "global") {
      onScopeChange?.("global");
    } else {
      if (currentServerKey) {
        onScopeChange?.(currentServerKey);
      }
    }
  };

  const scopeOptions = useMemo(
    () => [
      {
        value: "global",
        label: t("profileTab.mainProfile", "Perfil Principal"),
      },
      {
        value: "server",
        label: t("profileTab.serverProfile", "Perfil del Servidor"),
        disabled: !currentServerKey,
      },
    ],
    [t, currentServerKey],
  );

  const handleNickChange = (val: string) => {
    if (isServerScope && activeScopeKey) {
      onUpdateServerProfile?.(activeScopeKey, { nickname: val });
    } else {
      setNickname(val);
    }
  };

  const handleStatusChange = (val: string) => {
    if (isServerScope && activeScopeKey) {
      onUpdateServerProfile?.(activeScopeKey, { customStatus: val });
    } else {
      setCustomStatus(val);
    }
  };

  const handleLinkChange = (val: string) => {
    if (isServerScope && activeScopeKey) {
      onUpdateServerProfile?.(activeScopeKey, { customLink: val });
    } else {
      setCustomLink(val);
    }
  };

  const handleColorChange = (val: string) => {
    if (isServerScope && activeScopeKey) {
      onUpdateServerProfile?.(activeScopeKey, { profileColor: val });
    } else {
      setProfileColor(val);
    }
  };

  const handleAvatarChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError(t("profileTab.invalidImage", "Selecciona una imagen válida."));
      e.target.value = "";
      return;
    }
    if (file.size > MAX_AVATAR_SIZE) {
      setError(
        t("profileTab.imageTooLarge", "La imagen no debe superar los 8 MB."),
      );
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      if (isServerScope && activeScopeKey) {
        onUpdateServerProfile?.(activeScopeKey, { avatar: dataUrl });
      } else {
        setAvatar(dataUrl);
      }
      setError(null);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleRemoveAvatar = () => {
    if (isServerScope && activeScopeKey) {
      onUpdateServerProfile?.(activeScopeKey, { avatar: null });
    } else {
      setAvatar(null);
    }
  };

  const handleBannerChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ALLOWED = [
      "image/jpeg",
      "image/png",
      "image/gif",
      "image/webp",
      "image/svg+xml",
      "image/avif",
    ];
    if (!ALLOWED.includes(file.type) && !file.type.startsWith("image/")) {
      setError(
        t(
          "profileTab.bannerTypeError",
          "Formato no soportado. Usa JPG, PNG, GIF o WebP.",
        ),
      );
      e.target.value = "";
      return;
    }
    if (file.size > MAX_AVATAR_SIZE) {
      setError(
        t(
          "profileTab.bannerSizeError",
          "La imagen de portada no puede superar 8 MB.",
        ),
      );
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      if (isServerScope && activeScopeKey) {
        onUpdateServerProfile?.(activeScopeKey, { banner: dataUrl });
      } else {
        setBanner(dataUrl);
      }
      setError(null);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleRemoveBanner = () => {
    if (isServerScope && activeScopeKey) {
      onUpdateServerProfile?.(activeScopeKey, { banner: null });
    } else {
      setBanner(null);
    }
  };

  const previewNickname = isServerScope
    ? currentNick.trim() ||
      nickname ||
      t("profileTab.yourNamePlaceholder", "Tu Apodo")
    : nickname || t("profileTab.yourNamePlaceholder", "Tu Apodo");

  const previewAvatar = isServerScope
    ? currentAvatar !== null && currentAvatar !== undefined
      ? currentAvatar
      : avatar
    : avatar;

  const previewBanner = isServerScope
    ? currentBanner !== null &&
      currentBanner !== undefined &&
      currentBanner !== ""
      ? currentBanner
      : banner
    : banner;

  const previewCustomStatus = isServerScope ? currentStatus : customStatus;

  const previewCustomLink = isServerScope ? currentLink : customLink;

  const previewProfileColor = isServerScope
    ? currentColor || profileColor
    : profileColor;

  return (
    <div className="onicord-settings-container">
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
        {/* Left column: Profile controls */}
        <div className="md:col-span-6 space-y-4">
          {/* Personal profile info */}
          <div className="onicord-settings-card">
            <h3 className="onicord-settings-section-title">
              <span>{t("profileTab.title", "Información Personal")}</span>
            </h3>

            <div className="space-y-3.5 pt-1">
              {/* Apodo */}
              <div>
                <label className="text-xs font-semibold text-onicord-text block mb-1.5">
                  {isServerScope
                    ? t(
                        "profileTab.serverNicknameLabel",
                        "Apodo en este Servidor",
                      )
                    : t(
                        "profileTab.nicknameLabel",
                        "Apodo o Nombre de Usuario",
                      )}
                </label>
                <ModalInput
                  value={currentNick}
                  onChange={(e) => handleNickChange(e.target.value)}
                  maxLength={32}
                  placeholder={
                    isServerScope
                      ? nickname ||
                        t("profileTab.yourNamePlaceholder", "Tu Apodo")
                      : t("profileTab.yourNamePlaceholder", "Tu Apodo")
                  }
                  className="h-10 text-xs"
                />
              </div>

              {/* Estado Personalizado */}
              <div>
                <label className="text-xs font-semibold text-onicord-text block mb-1.5">
                  {t("profileTab.statusLabel", "Estado Personalizado")}
                </label>
                <ModalInput
                  value={currentStatus}
                  onChange={(e) => handleStatusChange(e.target.value)}
                  maxLength={64}
                  placeholder={t(
                    "profileTab.statusPlaceholder",
                    "Ej. En llamada de voz / Programando...",
                  )}
                  className="h-10 text-xs"
                />
              </div>

              {/* Enlace Personalizado */}
              <div>
                <label className="text-xs font-semibold text-onicord-text block mb-1.5">
                  {t("profileTab.linkLabel", "Enlace o Red Social")}
                </label>
                <ModalInput
                  value={currentLink}
                  onChange={(e) => handleLinkChange(e.target.value)}
                  placeholder={
                    isServerScope
                      ? customLink ||
                        t("profileTab.addLinkPlaceholder", "https://...")
                      : t("profileTab.addLinkPlaceholder", "https://...")
                  }
                  className="h-10 text-xs"
                />
              </div>
            </div>
          </div>

          {/* Activity and presence visibility (solo en global) */}

          <div className="onicord-settings-card">
            <h3 className="onicord-settings-section-title">
              <span>
                {t("profileTab.activitySettings", "Actividad y Presencia")}
              </span>
            </h3>

            <div className="onicord-settings-row">
              <div className="min-w-0 pr-4">
                <p className="onicord-settings-row-title">
                  {t("profileTab.currentActivity", "Mostrar Actividad Actual")}
                </p>
                <p className="onicord-settings-row-desc">
                  {t(
                    "profileTab.showGameStatusTitle",
                    "Muestra tu estado en canales de voz o juegos en tiempo real.",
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
          </div>

          {/* Profile background color */}
          <div className="onicord-settings-card">
            <h3 className="onicord-settings-section-title">
              <span>
                {isServerScope
                  ? t(
                      "profileTab.serverBackgroundColor",
                      "Color de Perfil para este Servidor",
                    )
                  : t(
                      "profileTab.backgroundColor",
                      "Color de Fondo del Perfil",
                    )}
              </span>
            </h3>
            <div className="pt-1 flex justify-start">
              <ColorPicker
                selectedColor={currentColor || "default"}
                onSelectColor={(key, info) => {
                  if (key === "default") {
                    handleColorChange("");
                  } else if (info.isStructure) {
                    handleColorChange(`rgb(${info.rawRgb})`);
                  } else {
                    handleColorChange(info.colorVar);
                  }
                }}
                showStructures={true}
              />
            </div>
          </div>

          {/* Local Cryptographic Identity Fingerprint (global profile) */}
          {!isServerScope && (
            <div
              data-setting-id="identityFingerprint"
              className="onicord-settings-card space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="onicord-settings-section-title flex items-center gap-1.5 m-0">
                  <span>
                    {t(
                      "profileTab.identityFingerprintTitle",
                      "Huella Criptográfica de Identidad",
                    )}
                  </span>
                </h3>
              </div>
              <p className="onicord-settings-row-desc">
                {t(
                  "profileTab.identityFingerprintDesc",
                  "Identificador único derivado de tu clave pública Ed25519 persistente. Compártelo fuera de banda para que tus contactos verifiquen que hablan contigo.",
                )}
              </p>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center justify-center min-h-9 w-full bg-onicord-base/60 border border-onicord-border rounded-xl font-mono text-xs font-bold text-onicord-text tracking-wider select-all break-all">
                  {localIdentity?.fingerprint ||
                    t("common.loading", "Cargando...")}
                </div>
                {localIdentity?.fingerprint && (
                  <button
                    type="button"
                    onClick={() => {
                      copyTextToClipboard(localIdentity.fingerprint!);
                      setCopiedFingerprint(true);
                      setTimeout(() => setCopiedFingerprint(false), 2000);
                    }}
                    className="h-9 w-9 flex items-center justify-center rounded-lg bg-onicord-base hover:bg-onicord-overlay border-onicord-border-strong text-onicord-text shrink-0"
                  >
                    <MaterialIcon
                      name={copiedFingerprint ? "check" : "content_copy"}
                      size={13}
                    />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: SCOPE SELECTOR & LIVE PREVIEW */}
        <div className="md:col-span-6 space-y-4">
          {/* Scope Selector Card using custom Select */}
          <div className="onicord-settings-card space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-onicord-text">
                {t("profileTab.scopeLabel", "Ámbito de Edición")}
              </label>
              {isServerScope && (
                <button
                  type="button"
                  onClick={() => onResetServerProfile?.(activeScopeKey)}
                  className="onicord-btn-reset-inline"
                >
                  {t(
                    "profileTab.resetToServerDefault",
                    "Restablecer al perfil principal",
                  )}
                </button>
              )}
            </div>

            <Select
              className="w-full"
              value={isServerScope ? "server" : "global"}
              onChange={handleScopeSelectChange}
              options={scopeOptions}
            />
          </div>

          {/* Live Preview Card */}
          <div className="onicord-settings-card flex flex-col items-center">
            <span className="text-2xs font-bold uppercase tracking-wider text-onicord-muted mb-3 flex items-center gap-1.5 self-start">
              <MaterialIcon name="visibility" size={14} />
              <span>
                {isServerScope
                  ? t(
                      "settings.theme.previewServer",
                      "Vista Previa en Servidor",
                    )
                  : t("settings.theme.preview", "Vista Previa en Vivo")}
              </span>
            </span>

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleAvatarChange}
            />
            <input
              ref={bannerFileRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp,image/avif,image/*"
              className="hidden"
              onChange={handleBannerChange}
            />

            <UserProfilePopout
              isInlinePreview={true}
              member={{
                id: "preview-user",
                nickname: previewNickname,
                globalNickname:
                  isServerScope &&
                  currentNick.trim() &&
                  currentNick.trim() !== nickname
                    ? nickname
                    : undefined,
                avatar: previewAvatar,
                banner: previewBanner,
                customStatus: previewCustomStatus,
                customLink: previewCustomLink,
                profileColor: previewProfileColor,
                flame: {
                  currentStreak: 5,
                  highestStreak: 12,
                  interactedToday: true,
                },
                activity: showRichPresence
                  ? {
                      name: "Spotify - In the End",
                      type: "music",
                      startTime: Date.now() - 3600000,
                    }
                  : null,
                showRichPresence: showRichPresence,
                online: true,
                isSelf: true,
              }}
              userRolesList={[
                {
                  id: "owner",
                  name: t("common.owner", "Propietario"),
                  color: "#FFD700",
                },
                {
                  id: "role-1",
                  name: t("settings.profile.vipMember", "Miembro VIP"),
                  color: "#89b4fa",
                },
              ]}
              onAvatarClick={() => fileRef.current?.click()}
              onRemoveAvatar={handleRemoveAvatar}
              onBannerClick={() => bannerFileRef.current?.click()}
              onRemoveBanner={
                !isServerScope || Boolean(currentBanner)
                  ? handleRemoveBanner
                  : undefined
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}

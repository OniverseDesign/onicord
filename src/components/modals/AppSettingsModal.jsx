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
import {
  buildSettingsSections,
  resolveSettingsSectionTarget,
  resolveFeatureSubTabPatch,
} from "../../lib/settingsSearchCatalog";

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
  initialFeatureId = null,
  initialServerScope = null,
}) {
  const { t, i18n } = useTranslation();
  const initialLanguageRef = useRef(i18n.language || "es");
  const initialZoomRef = useRef(profile?.general?.zoomLevel ?? 100);
  const isSavedRef = useRef(false);

  const resolveSectionTarget = useCallback((rawSection) => resolveSettingsSectionTarget(rawSection), []);

  const sections = useMemo(() => buildSettingsSections(t), [t]);

  const [section, setSection] = useState(() => resolveSectionTarget(initialSection).section);
  const [expressionsSubTab, setExpressionsSubTab] = useState(
    () =>
      resolveFeatureSubTabPatch(initialFeatureId).expressionsSubTab ||
      resolveSectionTarget(initialSection).expressionsSubTab ||
      "stickers"
  );
  const [gamingSubTab, setGamingSubTab] = useState(
    () =>
      resolveFeatureSubTabPatch(initialFeatureId).gamingSubTab ||
      resolveSectionTarget(initialSection).gamingSubTab ||
      "overlay"
  );
  const [dataNetworkSubTab, setDataNetworkSubTab] = useState(
    () =>
      resolveFeatureSubTabPatch(initialFeatureId).dataNetworkSubTab ||
      resolveSectionTarget(initialSection).dataNetworkSubTab ||
      "backup"
  );

  const handleSectionChange = (nextSection, featureId = null) => {
    const resolved = resolveSectionTarget(nextSection);
    const subPatch = resolveFeatureSubTabPatch(featureId);
    setSection(resolved.section);
    if (subPatch.expressionsSubTab || resolved.expressionsSubTab) {
      setExpressionsSubTab(subPatch.expressionsSubTab || resolved.expressionsSubTab);
    }
    if (subPatch.gamingSubTab || resolved.gamingSubTab) {
      setGamingSubTab(subPatch.gamingSubTab || resolved.gamingSubTab);
    }
    if (subPatch.dataNetworkSubTab || resolved.dataNetworkSubTab) {
      setDataNetworkSubTab(subPatch.dataNetworkSubTab || resolved.dataNetworkSubTab);
    }
  };

  useEffect(() => {
    if (initialSection || initialFeatureId) {
      const resolved = resolveSectionTarget(initialSection);
      const subPatch = resolveFeatureSubTabPatch(initialFeatureId);
      setSection(resolved.section);
      if (subPatch.expressionsSubTab || resolved.expressionsSubTab) {
        setExpressionsSubTab(subPatch.expressionsSubTab || resolved.expressionsSubTab);
      }
      if (subPatch.gamingSubTab || resolved.gamingSubTab) {
        setGamingSubTab(subPatch.gamingSubTab || resolved.gamingSubTab);
      }
      if (subPatch.dataNetworkSubTab || resolved.dataNetworkSubTab) {
        setDataNetworkSubTab(subPatch.dataNetworkSubTab || resolved.dataNetworkSubTab);
      }
    }
  }, [initialSection, initialFeatureId, resolveSectionTarget]);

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
      const orig = origCustomGames.find(
        (o) => (o.id && o.id === cg.id) || (o.exe && cg.exe && o.exe === cg.exe) || (o.title && cg.title && o.title === cg.title)
      );
      if (!orig) return true;
      if (
        cg.title !== orig.title ||
        cg.enabled !== orig.enabled ||
        cg.type !== orig.type ||
        cg.cover !== orig.cover ||
        Boolean(cg.multiplayer?.lan) !== Boolean(orig.multiplayer?.lan) ||
        Boolean(cg.multiplayer?.remotePlay) !== Boolean(orig.multiplayer?.remotePlay)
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
    if (!hasUnsavedChanges) return null;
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
  };

  return (
    <ModalShell
      title="Onicord"
      subtitle={t("settings.title")}
      sections={sections}
      activeSection={section}
      initialFeatureId={initialFeatureId}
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

      {section === "gaming" && (
        <div className="space-y-4">
          <div className="onicord-settings-row flex-col items-stretch gap-2.5">
            <SegmentedControl
              role="tablist"
              playSound
              value={gamingSubTab}
              onChange={setGamingSubTab}
              options={[
                { value: "overlay", label: t("settings.tabs.overlay", "Overlay") },
                { value: "games", label: t("settings.tabs.games", "Actividad") },
              ]}
            />
          </div>
          {gamingSubTab === "overlay" ? (
            <OverlayTab overlay={overlay} setOverlay={setOverlay} />
          ) : (
            <GamesActivityTab
              showRichPresence={showRichPresence}
              setShowRichPresence={setShowRichPresence}
              customGames={customGames}
              setCustomGames={setCustomGames}
            />
          )}
        </div>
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

      {section === "dataAndNetwork" && (
        <div className="space-y-4">
          <div className="onicord-settings-row flex-col items-stretch gap-2.5">
            <SegmentedControl
              role="tablist"
              playSound
              value={dataNetworkSubTab}
              onChange={setDataNetworkSubTab}
              options={[
                { value: "backup", label: t("settings.tabs.backup", "Copias de Seguridad") },
                { value: "node", label: t("settings.tabs.node", "Nodo Standalone") },
              ]}
            />
          </div>
          {dataNetworkSubTab === "backup" ? (
            <BackupTab />
          ) : (
            <NodeManagerTab servers={servers} />
          )}
        </div>
      )}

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

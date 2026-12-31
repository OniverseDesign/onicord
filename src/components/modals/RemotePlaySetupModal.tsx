import React, { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/cn";
import { useAnimatedMount } from "../../hooks/useAnimatedMount";
import { useGamingSessionStore } from "../../stores/useGamingSessionStore";
import { soundEngine } from "../../lib/soundEngine";
import Heading from "../ui/Heading";
import Text from "../ui/Text";
import MaterialIcon from "../icons/MaterialIcon";

export default function RemotePlaySetupModal() {
  const { t } = useTranslation();
  const setupModal = useGamingSessionStore((s) => s.setupModal);
  const binDownload = useGamingSessionStore((s) => s.binDownload);
  const closeSetupModal = useGamingSessionStore((s) => s.closeSetupModal);
  const installSetupRequirement = useGamingSessionStore((s) => s.installSetupRequirement);
  const installAllSetupRequirements = useGamingSessionStore((s) => s.installAllSetupRequirements);
  const confirmSetupAndProceed = useGamingSessionStore((s) => s.confirmSetupAndProceed);

  const isOpen = Boolean(setupModal);
  const { shouldRender, isAnimatingOut } = useAnimatedMount(isOpen, 140);
  const [installingIds, setInstallingIds] = useState<Record<string, boolean>>({});
  const [isInstallingAll, setIsInstallingAll] = useState(false);

  const handleClose = useCallback(() => {
    soundEngine.playNav("close");
    closeSetupModal();
  }, [closeSetupModal]);

  useEffect(() => {
    if (!isOpen) return;
    soundEngine.playNav("open");
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, handleClose]);

  if (!shouldRender || !setupModal) return null;

  const { role, requirements } = setupModal;
  const isLanMode = setupModal.mode === "lan";
  const items = Array.isArray(requirements?.items) ? requirements.items : [];
  const completedCount = Number(requirements?.completedCount ?? items.filter((i) => i.ready).length);
  const totalCount = Number(requirements?.totalCount ?? items.length);
  const allReady = Boolean(requirements?.allReady);
  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  const handleInstallItem = async (id: string) => {
    if (installingIds[id]) return;
    soundEngine.playNav("select");
    setInstallingIds((prev) => ({ ...prev, [id]: true }));
    try {
      await installSetupRequirement(id);
      soundEngine.playCue("success");
    } catch {
      soundEngine.playCue("error");
    } finally {
      setInstallingIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const handleInstallAll = async () => {
    if (isInstallingAll) return;
    soundEngine.playNav("select");
    setIsInstallingAll(true);
    try {
      await installAllSetupRequirements();
      soundEngine.playCue("success");
    } catch {
      soundEngine.playCue("error");
    } finally {
      setIsInstallingAll(false);
    }
  };

  const handleProceed = async () => {
    soundEngine.playCue("success");
    await confirmSetupAndProceed();
  };

  return createPortal(
    <div
      onClick={handleClose}
      className={cn(
        "onicord-modal-backdrop !z-modal-nested",
        isAnimatingOut && "onicord-animate-backdrop-out"
      )}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "onicord-modal-card !z-modal-nested-card w-full max-w-md",
          isAnimatingOut && "onicord-animate-modal-out"
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <Heading level={2} size="lg" className="leading-tight truncate">
              {isLanMode
                ? t("lanSetup.title", "Preparar LAN Virtual")
                : t("remotePlaySetup.title", "Preparar Remote Play")}
            </Heading>
            <Text as="span" variant="xs" color="muted" className="font-tabular shrink-0">
              {t("remotePlaySetup.progressCount", {
                done: completedCount,
                total: totalCount,
                defaultValue: `${completedCount} de ${totalCount} listos`,
              })}
            </Text>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label={t("common.close", "Cerrar")}
            className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-onicord-surface text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover border border-onicord-border cursor-pointer transition-colors duration-fast shrink-0"
          >
            <MaterialIcon name="close" size={16} />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="h-2 w-full rounded-full bg-onicord-surface overflow-hidden mb-4">
          <div
            style={{ width: `${progressPct}%` }}
            className={cn(
              "h-full rounded-full transition-all duration-normal",
              allReady ? "bg-onicord-success" : "bg-onicord-accent"
            )}
          />
        </div>

        {/* Checklist */}
        <div className="rounded-onicord-inner border border-onicord-border divide-y divide-onicord-border bg-onicord-mantle/50 overflow-hidden">
          {items.map((item) => {
            const isBusy = Boolean(installingIds[item.id]) || (isInstallingAll && !item.ready);
            const dl = binDownload?.[item.id];
            const showPercent =
              !item.ready &&
              dl &&
              (dl.phase === "downloading" || dl.phase === "extracting" || dl.phase === "resolving");

            return (
              <button
                key={item.id}
                type="button"
                disabled={item.ready || isBusy}
                onClick={() => handleInstallItem(item.id)}
                className={cn(
                  "w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors duration-fast",
                  item.ready
                    ? "bg-transparent cursor-default"
                    : "hover:bg-onicord-hover cursor-pointer disabled:cursor-wait"
                )}
              >
                <div className="flex items-center gap-3 min-w-0">
                  {item.ready ? (
                    <MaterialIcon
                      name="check_circle"
                      size={20}
                      className="text-onicord-success shrink-0"
                    />
                  ) : isBusy ? (
                    <MaterialIcon
                      name="progress_activity"
                      size={20}
                      className="text-onicord-accent animate-spin shrink-0"
                    />
                  ) : (
                    <span className="w-5 h-5 rounded-full border-2 border-onicord-border-strong shrink-0" />
                  )}

                  <span
                    className={cn(
                      "text-sm font-medium truncate",
                      item.ready ? "text-onicord-text" : "text-onicord-subtext"
                    )}
                  >
                    {t(`remotePlaySetup.items.${item.id}.title`, item.id)}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {showPercent && (
                    <span className="text-xs font-mono font-tabular text-onicord-accent">
                      {dl.percent ?? 0}%
                    </span>
                  )}
                  {!item.ready && !isBusy && (
                    <MaterialIcon
                      name="download"
                      size={18}
                      className="text-onicord-muted"
                    />
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Footer */}
        <div className="mt-4">
          {allReady ? (
            <button
              type="button"
              onClick={handleProceed}
              className="onicord-btn-primary w-full justify-center gap-2"
            >
              <MaterialIcon
                name={isLanMode ? (role === "host" ? "lan" : "login") : role === "host" ? "sports_esports" : "login"}
                size={16}
              />
              <span>
                {isLanMode
                  ? role === "host"
                    ? t("lanSetup.createSession", "Crear red LAN")
                    : t("lanSetup.joinSession", "Unirse a LAN")
                  : role === "host"
                    ? t("remotePlaySetup.createSession", "Crear sesión de Remote Play")
                    : t("remotePlaySetup.joinSession", "Unirse a Remote Play")}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isInstallingAll}
              onClick={handleInstallAll}
              className="onicord-btn-secondary w-full justify-center gap-2 disabled:opacity-50"
            >
              <MaterialIcon
                name={isInstallingAll ? "progress_activity" : "download"}
                size={16}
                className={isInstallingAll ? "animate-spin" : ""}
              />
              <span>
                {isInstallingAll
                  ? t("remotePlaySetup.installing", "Instalando...")
                  : t("remotePlaySetup.installAll", "Instalar todo")}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

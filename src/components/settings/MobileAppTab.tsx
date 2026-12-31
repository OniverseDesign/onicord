import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import { notificationManager } from "../../lib/notificationManager";
import { copyTextToClipboard } from "../../lib/clipboard";
import { soundEngine } from "../../lib/soundEngine";

const PAIRING_TTL_MS = 120_000;

function formatRemaining(ms: number) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatSas(sas: unknown) {
  return String(sas || "").replace(/^(\d{3})(\d{3})$/, "$1 $2");
}

type TranslateFn = (key: string, defaultValue: string) => string;

interface MobilePairingSession {
  active?: boolean;
  state?: string;
  exp?: number;
  qrDataUrl?: string;
  sas?: string;
  payloadJson?: string;
  serversCount?: number;
  message?: string;
  [key: string]: unknown;
}

function getStatusMeta(state: string, t: TranslateFn) {
  switch (state) {
    case "waiting":
      return {
        label: t("settings.mobileApp.states.waiting", "Iniciando..."),
        badgeClass: "bg-onicord-info/15 text-onicord-info border-onicord-info/30",
        dotClass: "bg-onicord-info-vivid",
        pulse: true,
      };
    case "ready":
      return {
        label: t("settings.mobileApp.states.ready", "Listo para escanear"),
        badgeClass: "bg-onicord-accent/15 text-onicord-accent border-onicord-accent/30",
        dotClass: "bg-onicord-accent-vivid",
        pulse: true,
      };
    case "sas":
      return {
        label: t("settings.mobileApp.states.sas", "Confirma el código"),
        badgeClass: "bg-onicord-warning/15 text-onicord-warning border-onicord-warning/30",
        dotClass: "bg-onicord-warning-vivid",
        pulse: true,
      };
    case "transferring":
      return {
        label: t("settings.mobileApp.states.transferring", "Transfiriendo..."),
        badgeClass: "bg-onicord-info/15 text-onicord-info border-onicord-info/30",
        dotClass: "bg-onicord-info-vivid",
        pulse: true,
      };
    case "completed":
      return {
        label: t("settings.mobileApp.states.completed", "Vinculado"),
        badgeClass: "bg-onicord-success/15 text-onicord-success border-onicord-success/30",
        dotClass: "bg-onicord-success-vivid",
        pulse: false,
      };
    case "expired":
      return {
        label: t("settings.mobileApp.states.expired", "Expirado"),
        badgeClass: "bg-onicord-warning/15 text-onicord-warning border-onicord-warning/30",
        dotClass: "bg-onicord-warning-vivid",
        pulse: false,
      };
    case "cancelled":
      return {
        label: t("settings.mobileApp.states.cancelled", "Cancelado"),
        badgeClass: "bg-onicord-overlay text-onicord-muted border-onicord-border",
        dotClass: "bg-onicord-offline-vivid",
        pulse: false,
      };
    case "rejected":
      return {
        label: t("settings.mobileApp.states.rejected", "Rechazado"),
        badgeClass: "bg-onicord-danger/15 text-onicord-danger border-onicord-danger/30",
        dotClass: "bg-onicord-danger-vivid",
        pulse: false,
      };
    case "error":
      return {
        label: t("settings.mobileApp.states.error", "Error"),
        badgeClass: "bg-onicord-danger/15 text-onicord-danger border-onicord-danger/30",
        dotClass: "bg-onicord-danger-vivid",
        pulse: false,
      };
    default:
      return {
        label: t("settings.mobileApp.states.idle", "Inactivo"),
        badgeClass: "bg-onicord-overlay text-onicord-muted border-onicord-border",
        dotClass: "bg-onicord-offline-vivid",
        pulse: false,
      };
  }
}

function resolveStatusMessage(
  rawMessage: string,
  state: string,
  serversCount: number,
  t: ReturnType<typeof useTranslation>["t"]
) {
  if (rawMessage === "PAIRING_OK" || (state === "completed" && !rawMessage)) {
    if (serversCount > 0) {
      return t("settings.mobileApp.messages.completedWithCount", {
        count: serversCount,
        defaultValue: `Dispositivo vinculado correctamente (${serversCount} servidores transferidos).`,
      });
    }
    return t("settings.mobileApp.pairedToast", "Dispositivo móvil vinculado correctamente");
  }
  if (rawMessage === "PAIRING_REJECTED") {
    return t(
      "settings.mobileApp.messages.rejected",
      "Emparejamiento rechazado desde el teléfono."
    );
  }
  if (state === "expired" && !rawMessage) {
    return t(
      "settings.mobileApp.messages.expired",
      "El código QR ha expirado. Genera uno nuevo para intentarlo de nuevo."
    );
  }
  return rawMessage || "";
}

export default function MobileAppTab() {
  const { t } = useTranslation();
  const [session, setSession] = useState<MobilePairingSession | null>(null);
  const [state, setState] = useState("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const [serversCount, setServersCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now());
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canPair = Boolean(window.electronAPI?.startMobilePairing);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.onMobilePairingEvent) return undefined;

    api
      .getMobilePairingStatus?.()
      .then((res) => {
        const typed = res as MobilePairingSession | null | undefined;
        if (typed?.active) {
          setSession(typed);
          setState(typed.state || "waiting");
        }
      })
      .catch(() => {});

    const off = api.onMobilePairingEvent((rawPayload: unknown) => {
      const payload = rawPayload as MobilePairingSession | null | undefined;
      if (!payload) return;
      if (payload.state) setState(payload.state);
      if (typeof payload.serversCount === "number") {
        setServersCount(payload.serversCount);
      }
      if (payload.message) {
        setStatusMessage(payload.message);
      } else if (payload.state === "expired") {
        setStatusMessage("");
      }
      if (payload.state === "expired" || payload.state === "cancelled") {
        setSession(null);
      }
      if (payload.state === "completed") {
        soundEngine.playCue("success");
        notificationManager?.showToast?.(
          t("settings.mobileApp.pairedToast", "Dispositivo móvil vinculado correctamente"),
          "success"
        );
      }
    });

    return () => {
      if (typeof off === "function") off();
    };
  }, [t]);

  useEffect(() => {
    if (!session?.exp) return undefined;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [session?.exp]);

  const handleGenerate = useCallback(async () => {
    if (!window.electronAPI?.startMobilePairing) return;
    setBusy(true);
    setStatusMessage("");
    setServersCount(0);
    setCopied(false);
    try {
      const res = (await window.electronAPI.startMobilePairing()) as MobilePairingSession | null;
      setSession(res);
      setState(res?.state || "waiting");
      setNow(Date.now());
    } catch (err: unknown) {
      setState("error");
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const handleCancel = useCallback(async () => {
    if (!window.electronAPI?.cancelMobilePairing) return;
    await window.electronAPI.cancelMobilePairing();
    setSession(null);
    setState("idle");
    setStatusMessage("");
    setServersCount(0);
    setCopied(false);
  }, []);

  const handleCopyPayload = useCallback(async () => {
    if (!session?.payloadJson) return;
    const ok = await copyTextToClipboard(session.payloadJson);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
      notificationManager?.showToast?.(
        t("settings.mobileApp.copiedToast", "Payload QR copiado al portapapeles"),
        "info"
      );
    }
  }, [session?.payloadJson, t]);

  const remainingMs = session?.exp ? Math.max(0, session.exp - now) : 0;
  const remainingPercent = session?.exp
    ? Math.max(0, Math.min(100, (remainingMs / PAIRING_TTL_MS) * 100))
    : 0;

  const statusMeta = useMemo(() => getStatusMeta(state, (k, d) => t(k, d)), [state, t]);
  const resolvedMessage = useMemo(
    () => resolveStatusMessage(statusMessage, state, serversCount, t),
    [statusMessage, state, serversCount, t]
  );

  const headerIconName =
    state === "completed"
      ? "check_circle"
      : state === "sas"
        ? "verified_user"
        : state === "transferring"
          ? "sync"
          : state === "error" || state === "rejected"
            ? "error"
            : "smartphone";

  const headerIconBoxClass =
    state === "completed"
      ? "bg-onicord-success/15 border-onicord-success/30 text-onicord-success"
      : state === "error" || state === "rejected"
        ? "bg-onicord-danger/15 border-onicord-danger/30 text-onicord-danger"
        : state === "sas"
          ? "bg-onicord-warning/15 border-onicord-warning/30 text-onicord-warning"
          : "bg-onicord-accent/15 border-onicord-accent/30 text-onicord-accent";

  const timerTextClass =
    remainingMs <= 10_000
      ? "text-onicord-danger"
      : remainingMs <= 30_000
        ? "text-onicord-warning"
        : "text-onicord-text";

  const timerBarClass =
    remainingMs <= 10_000
      ? "bg-onicord-danger"
      : remainingMs <= 30_000
        ? "bg-onicord-warning"
        : "bg-onicord-accent";

  const sasBoxClass =
    state === "sas"
      ? "border-onicord-warning/50 text-onicord-warning"
      : state === "completed"
        ? "border-onicord-success/40 text-onicord-success"
        : "border-onicord-border text-onicord-accent";

  const messageBannerClass =
    state === "completed"
      ? "border-onicord-success/30 bg-onicord-success/10 text-onicord-success"
      : state === "error" || state === "rejected"
        ? "border-onicord-danger/30 bg-onicord-danger/10 text-onicord-danger"
        : state === "expired"
          ? "border-onicord-warning/30 bg-onicord-warning/10 text-onicord-warning"
          : "border-onicord-border bg-onicord-base/40 text-onicord-muted";

  const messageIconName =
    state === "completed"
      ? "check_circle"
      : state === "error" || state === "rejected"
        ? "error"
        : state === "expired"
          ? "schedule"
          : "info";

  const setupSteps = [
    {
      num: "1",
      title: t("settings.mobileApp.steps.step1Title", "Abre Onicord Android"),
      desc: t("settings.mobileApp.steps.step1Desc", "Selecciona vincular dispositivo en el inicio."),
    },
    {
      num: "2",
      title: t("settings.mobileApp.steps.step2Title", "Escanea el código QR"),
      desc: t("settings.mobileApp.steps.step2Desc", "Apunta la cámara al QR generado en pantalla."),
    },
    {
      num: "3",
      title: t("settings.mobileApp.steps.step3Title", "Verifica el código SAS"),
      desc: t("settings.mobileApp.steps.step3Desc", "Confirma que los 6 dígitos coincidan."),
    },
  ];

  const upcomingFeatures = [
    {
      id: "devices",
      icon: "devices",
      title: t("settings.mobileApp.upcoming.devicesTitle", "Dispositivos vinculados"),
      desc: t(
        "settings.mobileApp.upcoming.devicesDesc",
        "Consulta y revoca sesiones móviles autorizadas en cualquier momento."
      ),
    },
    {
      id: "autoSync",
      icon: "sync",
      title: t("settings.mobileApp.upcoming.autoSyncTitle", "Sincronización automática"),
      desc: t(
        "settings.mobileApp.upcoming.autoSyncDesc",
        "Envía nuevos servidores y cambios de perfil a tus teléfonos vinculados."
      ),
    },
    {
      id: "lanPriority",
      icon: "lan",
      title: t("settings.mobileApp.upcoming.lanPriorityTitle", "Prioridad de conexión LAN"),
      desc: t(
        "settings.mobileApp.upcoming.lanPriorityDesc",
        "Prefiere la red local para emparejamiento y transferencias más rápidas."
      ),
    },
  ];

  return (
    <div className="onicord-settings-container">
      {/* CARD 1: QR P2P PAIRING */}
      <div data-setting-id="pairQr" className="onicord-settings-card">
        <h3 className="onicord-settings-section-title">
          <span>{t("settings.mobileApp.sectionTitle", "Vinculación P2P")}</span>
        </h3>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-bold text-onicord-text">
                  {t("settings.mobileApp.pairTitle", "Vincular Onicord Android (QR P2P)")}
                </h4>
                {(session || state !== "idle") && (
                  <span
                    className={`onicord-badge border rounded-full px-2 py-0.5 normal-case tracking-normal font-semibold ${statusMeta.badgeClass}`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusMeta.dotClass} ${
                        statusMeta.pulse ? "animate-pulse" : ""
                      }`}
                    />
                    {statusMeta.label}
                  </span>
                )}
              </div>
              <p className="onicord-settings-row-desc">
                {t(
                  "settings.mobileApp.pairDesc",
                  "Transfiere tu perfil y servidores directamente al teléfono por Hyperswarm DHT cifrado, sin archivos ni servidores centrales."
                )}
              </p>
            </div>
          </div>

          {session && (
            <button
              type="button"
              onClick={handleCancel}
              className="onicord-btn-danger-soft onicord-btn-sm gap-1.5 shrink-0"
            >
              <MaterialIcon name="close" size={15} />
              <span>{t("common.cancel", "Cancelar")}</span>
            </button>
          )}
        </div>
        {!session ? (
          <div className="space-y-3">
            <div className="border border-dashed border-onicord-border-strong hover:border-onicord-accent/40 rounded-onicord-inner p-6 flex flex-col items-center justify-center gap-3 bg-onicord-base/30 transition-colors duration-normal text-center">
              <div className="onicord-icon-badge">
                <MaterialIcon name="qr_code_2" size={22} />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-onicord-text">
                  {t("settings.mobileApp.emptyTitle", "Conecta tu teléfono de forma directa")}
                </p>
                <p className="text-xs text-onicord-muted max-w-md leading-relaxed">
                  {t(
                    "settings.mobileApp.emptyHint",
                    "Genera un código QR temporal válido por 2 minutos para emparejar tu perfil y tus servidores mediante un canal cifrado."
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={busy || !canPair}
                onClick={handleGenerate}
                className="onicord-btn-primary gap-2 mt-1"
              >
                <MaterialIcon
                  name={busy ? "sync" : "qr_code_2"}
                  size={16}
                  className={busy ? "animate-spin-reverse" : ""}
                />
                <span>
                  {busy
                    ? t("settings.mobileApp.generating", "Generando...")
                    : t("settings.mobileApp.generateQr", "Generar QR")}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
              {setupSteps.map((step) => (
                <div
                  key={step.num}
                  className="rounded-xl border border-onicord-border bg-onicord-base/40 p-3 flex items-start gap-2.5"
                >
                  <span className="w-5 h-5 rounded-full bg-onicord-accent/15 text-onicord-accent text-2xs font-mono font-bold flex items-center justify-center shrink-0 mt-0.5">
                    {step.num}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-onicord-text leading-snug">
                      {step.title}
                    </p>
                    <p className="text-micro text-onicord-muted mt-0.5 leading-snug">
                      {step.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-onicord-inner border border-onicord-border bg-onicord-base/40 p-4">
            <div className="flex flex-col sm:flex-row items-center sm:items-stretch gap-5">
              {/* Left column: QR + Expiration Bar */}
              <div className="flex flex-col items-center shrink-0">
                <div className="bg-onicord-on-scrim p-2.5 rounded-onicord-inner border border-onicord-border-strong shadow-sm shrink-0">
                  {session.qrDataUrl ? (
                    <img
                      src={session.qrDataUrl}
                      alt={t("settings.mobileApp.pairTitle", "Vincular Onicord Android (QR P2P)")}
                      className="w-44 h-44 block rounded-lg"
                    />
                  ) : (
                    <div className="w-44 h-44 rounded-lg bg-onicord-overlay/20 flex items-center justify-center text-onicord-muted">
                      <MaterialIcon name="qr_code_2" size={40} />
                    </div>
                  )}
                </div>

                <div className="w-full max-w-[196px] space-y-1.5 mt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-micro text-onicord-muted">
                      {t("settings.mobileApp.expiresIn", "Expira en")}
                    </span>
                    <span className={`text-xs font-mono font-tabular font-bold ${timerTextClass}`}>
                      {formatRemaining(remainingMs)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-onicord-base/60 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-relaxed ${timerBarClass}`}
                      style={{ width: `${remainingPercent}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Right column: SAS Code + Actions */}
              <div className="flex-1 min-w-0 flex flex-col justify-between gap-4 text-center sm:text-left">
                <div className="space-y-2.5">
                  <div className="text-micro uppercase tracking-wider font-bold text-onicord-muted flex items-center justify-center sm:justify-start gap-1.5">
                    <MaterialIcon name="verified_user" size={14} className="text-onicord-accent" />
                    <span>{t("settings.mobileApp.sasLabel", "Código de verificación (SAS)")}</span>
                  </div>

                  <div
                    className={`rounded-xl border px-4 py-3 text-center sm:text-left font-mono font-tabular text-2xl font-extrabold tracking-[0.2em] select-all bg-onicord-base/70 transition-colors duration-normal ${sasBoxClass}`}
                  >
                    {formatSas(session.sas)}
                  </div>

                  <p className="text-micro text-onicord-muted leading-relaxed">
                    {t(
                      "settings.mobileApp.sasHint",
                      "Comprueba que este código coincida exactamente con el que aparece en tu teléfono antes de aprobar."
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleCopyPayload}
                    className="onicord-btn-secondary-outline onicord-btn-sm !flex-none gap-1.5"
                  >
                    <MaterialIcon name={copied ? "check" : "content_copy"} size={14} />
                    <span>
                      {copied
                        ? t("settings.mobileApp.copied", "Copiado")
                        : t("settings.mobileApp.copyPayload", "Copiar JSON")}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleGenerate}
                    className="onicord-btn-secondary-outline onicord-btn-sm !flex-none gap-1.5"
                  >
                    <MaterialIcon
                      name="refresh"
                      size={14}
                      className={busy ? "animate-spin-reverse" : ""}
                    />
                    <span>{t("settings.mobileApp.regenerate", "Regenerar")}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {resolvedMessage && (
          <div
            className={`mt-3 rounded-xl px-3.5 py-2.5 text-xs border flex items-start gap-2.5 leading-relaxed ${messageBannerClass}`}
          >
            <MaterialIcon name={messageIconName} size={16} className="shrink-0 mt-0.5" />
            <span>{resolvedMessage}</span>
          </div>
        )}

        <div className="mt-4 p-2.5 rounded-xl bg-onicord-base/40 border border-onicord-border flex items-start gap-2 text-xs text-onicord-muted">
          <MaterialIcon name="shield" size={15} className="text-onicord-accent shrink-0 mt-0.5" />
          <span>
            {t(
              "settings.mobileApp.privacyNote",
              "Cifrado de extremo a extremo: la clave temporal de un solo uso protege tu perfil y tus servidores durante la transferencia directa P2P."
            )}
          </span>
        </div>
      </div>

      {/* CARD 2: SYNC OPTIONS (COMING SOON) */}
      <div className="onicord-settings-card">
        <div className="flex items-center justify-between gap-2 mb-1">
          <h3 className="onicord-settings-section-title mb-0">
            <span>{t("settings.mobileApp.futureTitle", "Opciones de sincronización")}</span>
          </h3>
          <span className="onicord-badge bg-onicord-accent/15 text-onicord-accent border border-onicord-accent/30 rounded-full px-2 py-0.5">
            {t("settings.mobileApp.comingSoonBadge", "Próximamente")}
          </span>
        </div>

        <p className="onicord-settings-row-desc">
          {t(
            "settings.mobileApp.futureDesc",
            "Aquí se agregarán la lista de dispositivos vinculados, sincronización automática de servidores nuevos y prioridad de conexión LAN."
          )}
        </p>

        <div className="divide-y divide-onicord-border mt-2 opacity-65">
          {upcomingFeatures.map((item) => (
            <div key={item.id} className="flex items-start gap-3 py-3">
              <div className="w-8 h-8 rounded-lg bg-onicord-base border border-onicord-border flex items-center justify-center text-onicord-muted shrink-0 mt-0.5">
                <MaterialIcon name={item.icon} size={16} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="onicord-settings-row-title">{item.title}</p>
                <p className="onicord-settings-row-desc">{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

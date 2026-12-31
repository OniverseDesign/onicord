import React, { useState, useMemo, type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import Select from "../ui/Select";
import SegmentedControl from "../ui/SegmentedControl";
import { ModalInput, ModalButton } from "../ui/ModalShell";
import { soundEngine } from "../../lib/soundEngine";
import { mergeAutomodDefaults } from "../../lib/automod/automodEngine";

export type AutomodConfig = ReturnType<typeof mergeAutomodDefaults>;

interface RoleItem {
  id: string;
  name?: string;
}

interface ChannelItem {
  id: string;
  name?: string;
  type?: string;
}

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
}

interface ServerAutomodTabProps {
  automodSettings: Partial<AutomodConfig> | null | undefined;
  setAutomodSettings: Dispatch<SetStateAction<AutomodConfig>>;
  roles?: RoleItem[];
  channels?: ChannelItem[];
}

function ToggleSwitch({ checked, onChange, ariaLabel }: ToggleSwitchProps) {
  return (
    <label className="relative inline-flex items-center select-none shrink-0 cursor-pointer">
      <input
        type="checkbox"
        checked={Boolean(checked)}
        aria-label={ariaLabel}
        onChange={(e) => {
          const next = e.target.checked;
          soundEngine.playNav(next ? "toggle-on" : "toggle-off");
          onChange(next);
        }}
        className="sr-only peer"
      />
      <div className="onicord-toggle-slider" />
    </label>
  );
}

export default function ServerAutomodTab({
  automodSettings,
  setAutomodSettings,
  roles = [],
  channels = [],
}: ServerAutomodTabProps) {
  const { t } = useTranslation();
  const cfg = useMemo(() => mergeAutomodDefaults(automodSettings), [automodSettings]);
  const [newWord, setNewWord] = useState<string>("");
  const [newDomain, setNewDomain] = useState<string>("");

  const actionOptions = useMemo(
    () => [
      {
        value: "censor",
        label: t("serverSettings.automod.actionCensor", "Censurar (****)"),
        icon: "visibility_off",
      },
      {
        value: "delete",
        label: t("serverSettings.automod.actionDelete", "Eliminar mensaje"),
        icon: "delete_sweep",
      },
      {
        value: "warn",
        label: t("serverSettings.automod.actionWarn", "Advertir al autor"),
        icon: "warning",
      },
    ],
    [t]
  );

  const linkModeOptions = useMemo(
    () => [
      { value: "blacklist", label: t("serverSettings.automod.linksBlacklist", "Lista negra") },
      { value: "whitelist", label: t("serverSettings.automod.linksWhitelist", "Lista blanca") },
      { value: "all", label: t("serverSettings.automod.linksAll", "Bloquear todos") },
    ],
    [t]
  );

  const updateCfg = (updater: Partial<AutomodConfig> | ((base: AutomodConfig) => AutomodConfig)) => {
    setAutomodSettings((prev) => {
      const base = mergeAutomodDefaults(prev);
      return typeof updater === "function" ? updater(base) : { ...base, ...updater };
    });
  };

  const updateRule = <K extends keyof AutomodConfig["rules"]>(
    ruleKey: K,
    patch: Partial<AutomodConfig["rules"][K]>
  ) => {
    updateCfg((base) => ({
      ...base,
      rules: {
        ...base.rules,
        [ruleKey]: { ...base.rules[ruleKey], ...patch },
      },
    }));
  };

  const handleAddWord = () => {
    const parts = newWord
      .split(",")
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean);
    if (parts.length === 0) return;
    soundEngine.playNav("select");
    updateCfg((base) => {
      const next = [...base.customWords];
      for (const p of parts) {
        if (!next.includes(p)) next.push(p);
      }
      return { ...base, customWords: next };
    });
    setNewWord("");
  };

  const handleRemoveWord = (word: string) => {
    soundEngine.playNav("toggle-off");
    updateCfg((base) => ({
      ...base,
      customWords: base.customWords.filter((w) => w !== word),
    }));
  };

  const handleAddDomain = () => {
    const cleaned = newDomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .split("/")[0];
    if (!cleaned) return;
    soundEngine.playNav("select");
    const current = cfg.rules.links.domains || [];
    if (!current.includes(cleaned)) {
      updateRule("links", { domains: [...current, cleaned] });
    }
    setNewDomain("");
  };

  const handleRemoveDomain = (domain: string) => {
    soundEngine.playNav("toggle-off");
    updateRule("links", {
      domains: (cfg.rules.links.domains || []).filter((d) => d !== domain),
    });
  };

  const toggleExempt = (field: "exemptRoleIds" | "exemptChannelIds", id: string) => {
    updateCfg((base) => {
      const list = base[field] || [];
      const active = list.includes(id);
      soundEngine.playNav(active ? "toggle-off" : "toggle-on");
      return {
        ...base,
        [field]: active ? list.filter((x) => x !== id) : [...list, id],
      };
    });
  };

  const textChannels = useMemo(
    () => (channels || []).filter((c) => c.type !== "voice"),
    [channels]
  );

  return (
    <div className="onicord-settings-container space-y-4">
      {/* CARD 1: MASTER TOGGLE */}
      <div className="onicord-settings-card">
        <h3 className="onicord-settings-section-title">
          <span>{t("serverSettings.automod.title", "AutoMod")}</span>
        </h3>

        <div className="onicord-settings-row">
          <div className="min-w-0 pr-4">
            <p className="onicord-settings-row-title">
              {t("serverSettings.automod.enableRowTitle", "Activar Moderación Automática")}
            </p>
            <p className="onicord-settings-row-desc">
              {t(
                "serverSettings.automod.subtitle",
                "Filtra automáticamente palabras prohibidas, spam, enlaces, menciones y mayúsculas. Los administradores del servidor están exentos."
              )}
            </p>
          </div>
          <ToggleSwitch
            checked={cfg.enabled}
            onChange={(val) => updateCfg({ enabled: val })}
            ariaLabel={t("serverSettings.automod.enableRowTitle", "Activar Moderación Automática")}
          />
        </div>
      </div>

      {cfg.enabled && (
        <div className="space-y-4 animate-fade-in">
          {/* CARD 2: FORBIDDEN WORDS */}
          <div className="onicord-settings-card space-y-4">
            <div className="onicord-settings-row !py-0">
              <div className="min-w-0 pr-4">
                <h3 className="onicord-settings-section-title !mb-1">
                  <span>{t("serverSettings.automod.wordsTitle", "Filtro de Palabras Prohibidas")}</span>
                </h3>
                <p className="onicord-settings-row-desc">
                  {t(
                    "serverSettings.automod.wordsDesc",
                    "Detecta palabras bloqueadas incluyendo variantes con acentos, letras repetidas y leetspeak."
                  )}
                </p>
              </div>
              <ToggleSwitch
                checked={cfg.rules.words.enabled}
                onChange={(val) => updateRule("words", { enabled: val })}
                ariaLabel={t("serverSettings.automod.wordsTitle", "Filtro de Palabras Prohibidas")}
              />
            </div>

            {cfg.rules.words.enabled && (
              <div className="space-y-4 pt-1">
                <div className="onicord-settings-row !py-0">
                  <div className="min-w-0 pr-4">
                    <p className="onicord-settings-row-title">
                      {t("serverSettings.automod.actionLabel", "Acción al detectar")}
                    </p>
                    <p className="onicord-settings-row-desc">
                      {t(
                        "serverSettings.automod.wordsActionDesc",
                        "Censurar oculta la palabra detrás de asteriscos (revelable al pasar el cursor)."
                      )}
                    </p>
                  </div>
                  <Select
                    value={cfg.rules.words.action}
                    options={actionOptions}
                    onChange={(e) => updateRule("words", { action: String(e.target.value) as AutomodConfig["rules"]["words"]["action"] })}
                    align="right"
                    className="w-[170px] shrink-0"
                  />
                </div>

                {/* Preset word lists */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-onicord-base/40 border border-onicord-border">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-onicord-text">
                        {t("serverSettings.automod.presetEs", "Lista en Español")}
                      </p>
                      <p className="text-2xs text-onicord-muted">
                        {t("serverSettings.automod.presetEsDesc", "Insultos y groserías comunes (ES)")}
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={cfg.presets.es}
                      onChange={(val) =>
                        updateCfg((b) => ({ ...b, presets: { ...b.presets, es: val } }))
                      }
                      ariaLabel="Lista en Español"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-onicord-base/40 border border-onicord-border">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-onicord-text">
                        {t("serverSettings.automod.presetEn", "Lista en Inglés")}
                      </p>
                      <p className="text-2xs text-onicord-muted">
                        {t("serverSettings.automod.presetEnDesc", "Profanity list (EN)")}
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={cfg.presets.en}
                      onChange={(val) =>
                        updateCfg((b) => ({ ...b, presets: { ...b.presets, en: val } }))
                      }
                      ariaLabel="Lista en Inglés"
                    />
                  </div>
                </div>

                {/* Custom words */}
                <div className="space-y-2">
                  <p className="text-xs font-bold text-onicord-text">
                    {t("serverSettings.automod.customWordsLabel", "Palabras personalizadas")}
                  </p>
                  <div className="flex items-center gap-2">
                    <ModalInput
                      value={newWord}
                      onChange={(e) => setNewWord(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddWord();
                        }
                      }}
                      placeholder={t(
                        "serverSettings.automod.addWordPlaceholder",
                        "Escribe una o varias palabras separadas por coma..."
                      )}
                      className="flex-1"
                    />
                    <ModalButton variant="primary" onClick={handleAddWord}>
                      {t("common.add", "Agregar")}
                    </ModalButton>
                  </div>

                  {cfg.customWords.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {cfg.customWords.map((w) => (
                        <span
                          key={w}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-onicord-base/70 border border-onicord-border text-xs font-medium text-onicord-text"
                        >
                          <span>{w}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveWord(w)}
                            className="text-onicord-muted hover:text-onicord-danger transition-colors cursor-pointer leading-none"
                            title={t("common.remove", "Quitar")}
                          >
                            <MaterialIcon name="close" size={13} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* CARD 3: ANTI-SPAM */}
          <div className="onicord-settings-card space-y-4">
            <div className="onicord-settings-row !py-0">
              <div className="min-w-0 pr-4">
                <h3 className="onicord-settings-section-title !mb-1">
                  <span>{t("serverSettings.automod.spamTitle", "Anti-Spam")}</span>
                </h3>
                <p className="onicord-settings-row-desc">
                  {t(
                    "serverSettings.automod.spamDesc",
                    "Limita ráfagas de mensajes rápidos y mensajes repetidos consecutivos."
                  )}
                </p>
              </div>
              <ToggleSwitch
                checked={cfg.rules.spam.enabled}
                onChange={(val) => updateRule("spam", { enabled: val })}
                ariaLabel={t("serverSettings.automod.spamTitle", "Anti-Spam")}
              />
            </div>

            {cfg.rules.spam.enabled && (
              <div className="space-y-4 pt-1">
                <div className="onicord-settings-row !py-0">
                  <p className="onicord-settings-row-title">
                    {t("serverSettings.automod.actionLabel", "Acción al detectar")}
                  </p>
                  <Select
                    value={cfg.rules.spam.action}
                    options={actionOptions}
                    onChange={(e) => updateRule("spam", { action: String(e.target.value) as AutomodConfig["rules"]["spam"]["action"] })}
                    align="right"
                    className="w-[170px] shrink-0"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-onicord-muted">
                      {t("serverSettings.automod.maxMessages", "Máximo de mensajes")}
                    </label>
                    <ModalInput
                      type="number"
                      min={2}
                      max={20}
                      value={cfg.rules.spam.maxMessages}
                      onChange={(e) =>
                        updateRule("spam", { maxMessages: Math.max(2, Number(e.target.value) || 5) })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-onicord-muted">
                      {t("serverSettings.automod.windowSec", "Ventana de tiempo (segundos)")}
                    </label>
                    <ModalInput
                      type="number"
                      min={1}
                      max={60}
                      value={cfg.rules.spam.windowSec}
                      onChange={(e) =>
                        updateRule("spam", { windowSec: Math.max(1, Number(e.target.value) || 5) })
                      }
                    />
                  </div>
                </div>

                <div className="onicord-settings-row !py-0 pt-1">
                  <div className="min-w-0 pr-4">
                    <p className="onicord-settings-row-title">
                      {t("serverSettings.automod.blockDuplicates", "Bloquear mensajes repetidos")}
                    </p>
                    <p className="onicord-settings-row-desc">
                      {t(
                        "serverSettings.automod.blockDuplicatesDesc",
                        "Activa la regla si el mismo usuario envía el mismo texto 3 veces seguidas."
                      )}
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={cfg.rules.spam.blockDuplicates}
                    onChange={(val) => updateRule("spam", { blockDuplicates: val })}
                    ariaLabel="Bloquear mensajes repetidos"
                  />
                </div>
              </div>
            )}
          </div>

          {/* CARD 4: LINKS */}
          <div className="onicord-settings-card space-y-4">
            <div className="onicord-settings-row !py-0">
              <div className="min-w-0 pr-4">
                <h3 className="onicord-settings-section-title !mb-1">
                  <span>{t("serverSettings.automod.linksTitle", "Control de Enlaces")}</span>
                </h3>
                <p className="onicord-settings-row-desc">
                  {t(
                    "serverSettings.automod.linksDesc",
                    "Bloquea todos los enlaces o restringe dominios específicos mediante lista negra o blanca."
                  )}
                </p>
              </div>
              <ToggleSwitch
                checked={cfg.rules.links.enabled}
                onChange={(val) => updateRule("links", { enabled: val })}
                ariaLabel={t("serverSettings.automod.linksTitle", "Control de Enlaces")}
              />
            </div>

            {cfg.rules.links.enabled && (
              <div className="space-y-4 pt-1">
                <div className="onicord-settings-row !py-0">
                  <p className="onicord-settings-row-title">
                    {t("serverSettings.automod.actionLabel", "Acción al detectar")}
                  </p>
                  <Select
                    value={cfg.rules.links.action}
                    options={actionOptions}
                    onChange={(e) => updateRule("links", { action: String(e.target.value) as AutomodConfig["rules"]["links"]["action"] })}
                    align="right"
                    className="w-[170px] shrink-0"
                  />
                </div>

                <SegmentedControl
                  size="sm"
                  playSound
                  value={cfg.rules.links.mode}
                  options={linkModeOptions}
                  onChange={(mode) => updateRule("links", { mode: mode as AutomodConfig["rules"]["links"]["mode"] })}
                />

                {cfg.rules.links.mode !== "all" && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <ModalInput
                        value={newDomain}
                        onChange={(e) => setNewDomain(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddDomain();
                          }
                        }}
                        placeholder={t("automod.domainPlaceholder", "example.com")}
                        className="flex-1"
                      />
                      <ModalButton variant="primary" onClick={handleAddDomain}>
                        {t("common.add", "Agregar")}
                      </ModalButton>
                    </div>

                    {(cfg.rules.links.domains || []).length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {cfg.rules.links.domains.map((d) => (
                          <span
                            key={d}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-onicord-base/70 border border-onicord-border text-xs font-mono text-onicord-text"
                          >
                            <span>{d}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveDomain(d)}
                              className="text-onicord-muted hover:text-onicord-danger transition-colors cursor-pointer leading-none"
                            >
                              <MaterialIcon name="close" size={13} />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* CARD 5: MENTIONS & CAPS */}
          <div className="onicord-settings-card space-y-4">
            <h3 className="onicord-settings-section-title">
              <span>{t("serverSettings.automod.formatRulesTitle", "Menciones y Mayúsculas")}</span>
            </h3>

            {/* Mentions row */}
            <div className="space-y-3">
              <div className="onicord-settings-row !py-0">
                <div className="min-w-0 pr-4">
                  <p className="onicord-settings-row-title">
                    {t("serverSettings.automod.mentionsTitle", "Exceso de menciones")}
                  </p>
                  <p className="onicord-settings-row-desc">
                    {t(
                      "serverSettings.automod.mentionsDesc",
                      "Evita menciones masivas (@usuario / @rol) en un mismo mensaje."
                    )}
                  </p>
                </div>
                <ToggleSwitch
                  checked={cfg.rules.mentions.enabled}
                  onChange={(val) => updateRule("mentions", { enabled: val })}
                  ariaLabel="Exceso de menciones"
                />
              </div>

              {cfg.rules.mentions.enabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-3 border-l-2 border-onicord-accent/40">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-onicord-muted">
                      {t("serverSettings.automod.maxMentions", "Máximo @menciones")}
                    </label>
                    <ModalInput
                      type="number"
                      min={1}
                      max={30}
                      value={cfg.rules.mentions.maxMentions}
                      onChange={(e) =>
                        updateRule("mentions", { maxMentions: Math.max(1, Number(e.target.value) || 5) })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-onicord-muted">
                      {t("serverSettings.automod.actionLabel", "Acción")}
                    </label>
                    <Select
                      value={cfg.rules.mentions.action}
                      options={actionOptions}
                      onChange={(e) => updateRule("mentions", { action: String(e.target.value) as AutomodConfig["rules"]["mentions"]["action"] })}
                      align="right"
                      className="w-full"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Caps row */}
            <div className="space-y-3 pt-2">
              <div className="onicord-settings-row !py-0">
                <div className="min-w-0 pr-4">
                  <p className="onicord-settings-row-title">
                    {t("serverSettings.automod.capsTitle", "Exceso de mayúsculas")}
                  </p>
                  <p className="onicord-settings-row-desc">
                    {t(
                      "serverSettings.automod.capsDesc",
                      "Detecta mensajes largos escritos mayoritariamente en mayúsculas."
                    )}
                  </p>
                </div>
                <ToggleSwitch
                  checked={cfg.rules.caps.enabled}
                  onChange={(val) => updateRule("caps", { enabled: val })}
                  ariaLabel="Exceso de mayúsculas"
                />
              </div>

              {cfg.rules.caps.enabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-3 border-l-2 border-onicord-accent/40">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-onicord-muted">
                      {t("serverSettings.automod.capsThreshold", "Umbral de mayúsculas (%)")}
                    </label>
                    <ModalInput
                      type="number"
                      min={50}
                      max={100}
                      value={cfg.rules.caps.thresholdPercent}
                      onChange={(e) =>
                        updateRule("caps", {
                          thresholdPercent: Math.min(100, Math.max(50, Number(e.target.value) || 75)),
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-onicord-muted">
                      {t("serverSettings.automod.actionLabel", "Acción")}
                    </label>
                    <Select
                      value={cfg.rules.caps.action}
                      options={actionOptions}
                      onChange={(e) => updateRule("caps", { action: String(e.target.value) as AutomodConfig["rules"]["caps"]["action"] })}
                      align="right"
                      className="w-full"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* CARD 6: EXEMPTIONS */}
          {(roles.length > 0 || textChannels.length > 0) && (
            <div className="onicord-settings-card space-y-4">
              <div>
                <h3 className="onicord-settings-section-title !mb-1">
                  <span>{t("serverSettings.automod.exemptions", "Exenciones")}</span>
                </h3>
                <p className="onicord-settings-row-desc">
                  {t(
                    "serverSettings.automod.exemptionsDesc",
                    "Selecciona roles o canales en los que AutoMod no aplicará sus reglas."
                  )}
                </p>
              </div>

              {roles.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-bold text-onicord-text">
                    {t("serverSettings.automod.exemptRoles", "Roles exentos")}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {roles.map((r) => {
                      const active = cfg.exemptRoleIds.includes(r.id);
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => toggleExempt("exemptRoleIds", r.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                            active
                              ? "bg-onicord-accent/15 text-onicord-text border-onicord-accent/50"
                              : "bg-onicord-base/40 text-onicord-muted border-onicord-border hover:border-onicord-border-strong hover:text-onicord-text"
                          }`}
                        >
                          <MaterialIcon
                            name={active ? "check_circle" : "radio_button_unchecked"}
                            size={14}
                            className={active ? "text-onicord-accent" : "text-onicord-muted"}
                          />
                          <span>{r.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {textChannels.length > 0 && (
                <div className="space-y-2 pt-1">
                  <p className="text-xs font-bold text-onicord-text">
                    {t("serverSettings.automod.exemptChannels", "Canales exentos")}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {textChannels.map((ch) => {
                      const active = cfg.exemptChannelIds.includes(ch.id);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => toggleExempt("exemptChannelIds", ch.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                            active
                              ? "bg-onicord-accent/15 text-onicord-text border-onicord-accent/50"
                              : "bg-onicord-base/40 text-onicord-muted border-onicord-border hover:border-onicord-border-strong hover:text-onicord-text"
                          }`}
                        >
                          <MaterialIcon
                            name={active ? "check_circle" : "tag"}
                            size={14}
                            className={active ? "text-onicord-accent" : "text-onicord-muted"}
                          />
                          <span>{ch.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

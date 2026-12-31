import {
  useState,
  useMemo,
  useEffect,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import Select from "../ui/Select";
import SegmentedControl from "../ui/SegmentedControl";
import Tooltip from "../ui/Tooltip";
import { AI_PROVIDER_PRESETS } from "../../stores/useAiCopilotStore";

interface AiProviderProfileEntry {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  models?: string[];
  updatedAt?: number;
}

export interface AiCopilotConfigState {
  enabled?: boolean;
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  systemPrompt?: string;
  contextMessageLimit?: number;
  temperature?: number;
  approvalMode?: string;
  autoApproveTools?: Record<string, boolean>;
  providerProfiles?: Record<string, AiProviderProfileEntry>;
  [key: string]: unknown;
}

interface AiTestConnectionResult {
  ok?: boolean;
  models?: string[];
  latencyMs?: number;
  error?: string;
}

export interface AiCopilotTabProps {
  aiCopilot: AiCopilotConfigState;
  setAiCopilot: Dispatch<SetStateAction<AiCopilotConfigState>>;
}

export default function AiCopilotTab({ aiCopilot, setAiCopilot }: AiCopilotTabProps) {
  const { t } = useTranslation();
  const [showApiKey, setShowApiKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<AiTestConnectionResult | null>(null);
  const activeProvider = aiCopilot?.provider || "ollama";
  const [detectedModels, setDetectedModels] = useState<string[]>(
    () => aiCopilot?.providerProfiles?.[activeProvider]?.models || []
  );

  useEffect(() => {
    const savedModels = aiCopilot?.providerProfiles?.[activeProvider]?.models;
    setDetectedModels(Array.isArray(savedModels) ? savedModels : []);
  }, [activeProvider, aiCopilot?.providerProfiles]);

  const providerOptions = useMemo(
    () =>
      Object.values(AI_PROVIDER_PRESETS).map((p) => ({
        value: p.id,
        label: p.id === "custom" ? t("settings.aiCopilot.presetCustom", "Custom / API") : p.label,
        description: p.baseUrl || t("settings.aiCopilot.customUrlHint", "URL personalizada"),
      })),
    [t]
  );

  const detectedModelOptions = useMemo(() => {
    if (detectedModels.length === 0) return [];
    return detectedModels.map((modelId) => ({
      value: modelId,
      label: modelId,
    }));
  }, [detectedModels]);

  const savedProfileEntries = useMemo(() => {
    const profiles = aiCopilot?.providerProfiles || {};
    return Object.entries(profiles)
      .filter(([, entry]) => entry && (entry.model || entry.apiKey || entry.baseUrl))
      .sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
  }, [aiCopilot?.providerProfiles]);

  const approvalModeOptions = useMemo(
    () => [
      { value: "request", label: t("settings.aiCopilot.approvalModeRequest", "Request") },
      { value: "auto", label: t("settings.aiCopilot.approvalModeAuto", "Auto") },
      { value: "turbo", label: t("settings.aiCopilot.approvalModeTurbo", "Turbo") },
    ],
    [t]
  );

  const approvalMode = aiCopilot?.approvalMode || "auto";

  const handleSelectApprovalMode = (mode: string | undefined) => {
    const resolved = mode || "auto";
    const presetTools =
      resolved === "turbo"
        ? { read_channel_history: true, send_chat_message: true, react_to_message: true }
        : resolved === "request"
          ? { read_channel_history: false, send_chat_message: false, react_to_message: false }
          : { read_channel_history: true, send_chat_message: false, react_to_message: false };

    setAiCopilot((prev) => ({
      ...prev,
      approvalMode: resolved,
      autoApproveTools: presetTools,
    }));
  };

  const upsertActiveProfile = (
    prev: AiCopilotConfigState,
    patch: Partial<AiCopilotConfigState> & { models?: string[] }
  ): AiCopilotConfigState => {
    const pid = prev?.provider || "ollama";
    const preset = AI_PROVIDER_PRESETS[pid] || AI_PROVIDER_PRESETS.custom;
    const prevProfiles = prev?.providerProfiles || {};
    const prevEntry = prevProfiles[pid] || {};
    const nextBaseUrl = patch.baseUrl !== undefined ? patch.baseUrl : prev?.baseUrl ?? prevEntry.baseUrl ?? preset.baseUrl;
    const nextApiKey = patch.apiKey !== undefined ? patch.apiKey : prev?.apiKey ?? prevEntry.apiKey ?? "";
    const nextModel = patch.model !== undefined ? patch.model : prev?.model ?? prevEntry.model ?? "";
    const baseModels = Array.isArray(patch.models)
      ? patch.models
      : Array.isArray(prevEntry.models)
        ? prevEntry.models
        : [];
    const nextModels = nextModel
      ? Array.from(new Set([...baseModels, nextModel]))
      : baseModels;

    return {
      ...prev,
      ...patch,
      providerProfiles: {
        ...prevProfiles,
        [pid]: {
          baseUrl: nextBaseUrl,
          apiKey: nextApiKey,
          model: nextModel,
          models: nextModels,
          updatedAt: Date.now(),
        },
      },
    };
  };

  const updateField = (field: string, value: unknown) => {
    if (field === "baseUrl" || field === "apiKey" || field === "model") {
      setAiCopilot((prev) => upsertActiveProfile(prev, { [field]: value }));
      return;
    }
    setAiCopilot((prev) => ({ ...prev, [field]: value }));
  };

  const handleSelectProvider = (nextProviderId: string | { target?: { value?: string | number } }) => {
    const raw = typeof nextProviderId === "string" ? nextProviderId : nextProviderId?.target?.value;
    const pid = raw !== undefined ? String(raw) : "";
    if (!pid) return;
    const preset = AI_PROVIDER_PRESETS[pid] || AI_PROVIDER_PRESETS.custom;

    setAiCopilot((prev) => {
      const currentPid = prev?.provider || "ollama";
      if (currentPid === pid) return prev;

      const nextProfiles = { ...(prev?.providerProfiles || {}) };
      const hadExisting = Boolean(nextProfiles[currentPid]);
      const currentModel = String(prev?.model || "").trim();
      const currentApiKey = String(prev?.apiKey || "");
      const currentBaseUrl = String(prev?.baseUrl || "").trim();

      if (currentModel || currentApiKey || (hadExisting && currentBaseUrl)) {
        const existingModels: string[] = Array.isArray(nextProfiles[currentPid]?.models)
          ? (nextProfiles[currentPid].models ?? [])
          : [];
        const mergedModels = currentModel
          ? Array.from(new Set([...existingModels, currentModel]))
          : existingModels;
        nextProfiles[currentPid] = {
          baseUrl: currentBaseUrl,
          apiKey: currentApiKey,
          model: currentModel,
          models: mergedModels,
          updatedAt: nextProfiles[currentPid]?.updatedAt || Date.now(),
        };
      }

      const saved = nextProfiles[pid];
      const nextUrl = saved?.baseUrl !== undefined ? saved.baseUrl : preset.baseUrl;
      const nextKey = saved?.apiKey !== undefined ? saved.apiKey : "";
      const nextModel = saved?.model !== undefined ? saved.model : "";
      setDetectedModels(Array.isArray(saved?.models) ? saved.models : []);

      return {
        ...prev,
        provider: preset.id,
        baseUrl: nextUrl,
        apiKey: nextKey,
        model: nextModel,
        providerProfiles: nextProfiles,
      };
    });
    setTestResult(null);
  };

  const handleDeleteSavedProfile = (profileId: string) => {
    setAiCopilot((prev) => {
      const nextProfiles = { ...(prev?.providerProfiles || {}) };
      delete nextProfiles[profileId];

      if (prev?.provider === profileId) {
        const preset = AI_PROVIDER_PRESETS[profileId] || AI_PROVIDER_PRESETS.custom;
        setDetectedModels([]);
        setTestResult(null);
        return {
          ...prev,
          baseUrl: preset.baseUrl,
          apiKey: "",
          model: "",
          providerProfiles: nextProfiles,
        };
      }

      return {
        ...prev,
        providerProfiles: nextProfiles,
      };
    });
  };

  const handleTestConnection = async () => {
    if (!window.electronAPI?.aiTestConnection) {
      setTestResult({
        ok: false,
        models: [],
        latencyMs: 0,
        error: t(
          "settings.aiCopilot.restartRequired",
          "Reinicia Onicord para activar el servicio local de IA."
        ),
      });
      return;
    }
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = (await window.electronAPI.aiTestConnection({
        provider: aiCopilot?.provider,
        baseUrl: aiCopilot?.baseUrl,
        apiKey: aiCopilot?.apiKey,
      })) as AiTestConnectionResult;
      setTestResult(res);
      if (res?.ok && Array.isArray(res.models)) {
        const models = res.models;
        setDetectedModels(models);
        setAiCopilot((prev) => {
          const autoModel = !prev?.model && models.length > 0 ? models[0] : prev?.model;
          return upsertActiveProfile(prev, {
            model: autoModel,
            models,
          });
        });
      }
    } catch (err: unknown) {
      setTestResult({
        ok: false,
        models: [],
        latencyMs: 0,
        error: (err instanceof Error ? err.message : "") || "Connection error",
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleToggleAutoApprove = (toolName: string, checked: boolean) => {
    setAiCopilot((prev) => ({
      ...prev,
      autoApproveTools: {
        ...(prev?.autoApproveTools || {}),
        [toolName]: checked,
      },
    }));
  };

  const enabled = Boolean(aiCopilot?.enabled);

  return (
    <div className="onicord-settings-container">
      {/* SECTION 1: ONICORD AGENT GENERAL STATUS */}
      <div className="onicord-settings-card">
        <h3 className="onicord-settings-section-title">
          <span>{t("settings.aiCopilot.title", "Onicord Agent")}</span>
        </h3>

        <div className="onicord-settings-row">
          <div className="min-w-0 pr-4">
            <p className="onicord-settings-row-title">
              {t("settings.aiCopilot.enableTitle", "Activar Onicord Agent en canales")}
            </p>
            <p className="onicord-settings-row-desc">
              {t(
                "settings.aiCopilot.enableDesc",
                "Muestra un panel lateral privado para resumir conversaciones, responder en el chat y dibujar diagramas en la pizarra usando tus modelos locales o APIs."
              )}
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => updateField("enabled", e.target.checked)}
              className="sr-only peer"
            />
            <div className="onicord-toggle-slider" />
          </label>
        </div>

        <div className="mt-3 p-2.5 rounded-xl bg-onicord-base/40 border border-onicord-border flex items-start gap-2 text-xs text-onicord-muted">
          <MaterialIcon
            name="shield"
            size={15}
            className="text-onicord-accent shrink-0 mt-0.5"
          />
          <span>
            {t(
              "settings.aiCopilot.privacyNote",
              "Privacidad local: tus chats con Onicord Agent y tus API keys permanecen en tu equipo y nunca se comparten con otros usuarios de la red P2P."
            )}
          </span>
        </div>
      </div>

      {/* SECTION 2: PROVIDER & CONNECTION */}
      <div className={`onicord-settings-card transition-opacity ${!enabled ? "opacity-40 pointer-events-none" : ""}`}>
        <h3 className="onicord-settings-section-title">
          <span>{t("settings.aiCopilot.providerTitle", "Proveedor y Conexión")}</span>
        </h3>

        <div>
          {/* Motor o proveedor */}
          <div className="onicord-settings-input-row">
            <div className="min-w-0 pr-4">
              <p className="onicord-settings-row-title">
                {t("settings.aiCopilot.presetLabel", "Motor o proveedor")}
              </p>
              <p className="onicord-settings-row-desc">
                {t(
                  "settings.aiCopilot.presetDesc",
                  "Selecciona un servidor local o servicio en la nube compatible con OpenAI para autocompletar su endpoint."
                )}
              </p>
            </div>
            <Select
              size="md"
              value={activeProvider}
              onChange={handleSelectProvider}
              options={providerOptions}
              align="right"
              className="w-[240px] shrink-0"
            />
          </div>

          {/* URL del Endpoint */}
          <div className="onicord-settings-slider-row">
            <div className="min-w-0">
              <p className="onicord-settings-row-title">
                {t("settings.aiCopilot.baseUrlLabel", "URL del Endpoint")}
              </p>
              <p className="onicord-settings-row-desc">
                {t(
                  "settings.aiCopilot.baseUrlDesc",
                  "Dirección base compatible con la API de OpenAI (/v1)."
                )}
              </p>
            </div>
            <input
              type="text"
              value={aiCopilot?.baseUrl || ""}
              onChange={(e) => updateField("baseUrl", e.target.value)}
              placeholder={t("settings.aiCopilot.baseUrlPlaceholder", "http://127.0.0.1:11434/v1")}
              className="onicord-input font-mono"
            />
          </div>

          {/* API Key */}
          <div className="onicord-settings-slider-row">
            <div className="min-w-0">
              <p className="onicord-settings-row-title">
                {t("settings.aiCopilot.apiKeyLabel", "API Key")}
              </p>
              <p className="onicord-settings-row-desc">
                {t(
                  "settings.aiCopilot.apiKeyDesc",
                  "Obligatoria para servicios en la nube; opcional si ejecutas un servidor local."
                )}
              </p>
            </div>
            <div className="relative flex items-center">
              <input
                type={showApiKey ? "text" : "password"}
                value={aiCopilot?.apiKey || ""}
                onChange={(e) => updateField("apiKey", e.target.value)}
                placeholder={
                  AI_PROVIDER_PRESETS[activeProvider]?.requiresApiKey
                    ? "sk-..."
                    : t("settings.aiCopilot.apiKeyOptionalPlaceholder", "Opcional en servidores locales")
                }
                className="onicord-input pr-10 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                className="absolute right-1 w-8 h-8 rounded-full flex items-center justify-center text-onicord-muted hover:text-onicord-text hover:bg-onicord-hover transition-colors duration-fast cursor-pointer"
                aria-label={showApiKey ? "Hide API key" : "Show API key"}
              >
                <MaterialIcon name={showApiKey ? "visibility_off" : "visibility"} size={18} />
              </button>
            </div>
          </div>

          {/* Verificar conexión */}
          <div className="onicord-settings-input-row">
            <div className="min-w-0 pr-4">
              <p className="onicord-settings-row-title">
                {t("settings.aiCopilot.verifyConnectionTitle", "Verificar conexión")}
              </p>
              {testResult ? (
                <p
                  className={`text-xs font-medium mt-0.5 flex items-center gap-1.5 ${
                    testResult.ok ? "text-onicord-success" : "text-onicord-danger"
                  }`}
                >
                  <MaterialIcon
                    name={testResult.ok ? "check_circle" : "error"}
                    size={15}
                    className="shrink-0"
                  />
                  <span className="truncate">
                    {testResult.ok
                      ? t("settings.aiCopilot.connectionOk", {
                          count: testResult.models?.length || 0,
                          ms: testResult.latencyMs || 0,
                          defaultValue: `Conectado (${testResult.models?.length || 0} modelos · ${testResult.latencyMs || 0} ms)`,
                        })
                      : testResult.error}
                  </span>
                </p>
              ) : (
                <p className="onicord-settings-row-desc">
                  {t(
                    "settings.aiCopilot.verifyConnectionDesc",
                    "Comprueba que el servidor responda y carga los modelos disponibles."
                  )}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={isTesting || !aiCopilot?.baseUrl?.trim()}
              className="onicord-btn-secondary-outline !flex-none gap-2 shrink-0"
            >
              <MaterialIcon
                name={isTesting ? "sync" : "cable"}
                size={16}
                className={isTesting ? "animate-spin text-onicord-accent" : "text-onicord-accent"}
              />
              <span>
                {isTesting
                  ? t("settings.aiCopilot.testingConnection", "Probando...")
                  : t("settings.aiCopilot.testConnection", "Probar conexión")}
              </span>
            </button>
          </div>

          {/* Modelo activo */}
          <div className="onicord-settings-slider-row">
            <div className="min-w-0">
              <p className="onicord-settings-row-title">
                {t("settings.aiCopilot.modelLabel", "Modelo activo")}
              </p>
              <p className="onicord-settings-row-desc">
                {t(
                  "settings.aiCopilot.modelDesc",
                  "Escribe el identificador del modelo o elige uno de los detectados."
                )}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={aiCopilot?.model || ""}
                onChange={(e) => updateField("model", e.target.value)}
                placeholder={t(
                  "settings.aiCopilot.modelPlaceholder",
                  "Ej: qwen2.5:7b, gemini-2.5-flash, gpt-4o-mini"
                )}
                className="onicord-input font-mono"
              />
              <Select
                size="md"
                value={aiCopilot?.model && detectedModels.includes(aiCopilot.model) ? aiCopilot.model : ""}
                options={detectedModelOptions}
                disabled={detectedModels.length === 0}
                placeholder={
                  detectedModels.length > 0
                    ? t("settings.aiCopilot.selectDetectedModel", "Elegir modelo detectado...")
                    : t("settings.aiCopilot.noDetectedModels", "Detecta modelos para listar aquí")
                }
                onChange={(e) => {
                  const selected = e?.target?.value ?? e;
                  if (selected) {
                    updateField("model", selected);
                  }
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 3: SAVED PROVIDERS */}
      {savedProfileEntries.length > 0 && (
        <div className={`onicord-settings-card transition-opacity ${!enabled ? "opacity-40 pointer-events-none" : ""}`}>
          <h3 className="onicord-settings-section-title">
            <span>{t("settings.aiCopilot.savedProvidersTitle", "Proveedores guardados")}</span>
          </h3>

          <p className="onicord-settings-row-desc mb-3">
            {t(
              "settings.aiCopilot.savedProvidersDesc",
              "Cada proveedor conserva su endpoint, clave y modelos detectados para alternarlos rápidamente desde el panel de Onicord Agent."
            )}
          </p>

          <div className="space-y-2">
            {savedProfileEntries.map(([pid, entry]) => {
              const preset = AI_PROVIDER_PRESETS[pid] || AI_PROVIDER_PRESETS.custom;
              const isCurrent = pid === activeProvider;
              const label =
                pid === "custom"
                  ? t("settings.aiCopilot.presetCustom", "Custom / API")
                  : preset.label;
              return (
                <div
                  key={pid}
                  className={`group flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border transition-colors duration-fast ${
                    isCurrent
                      ? "bg-onicord-accent/10 border-onicord-accent/40"
                      : "bg-onicord-base/40 border-onicord-border hover:bg-onicord-hover"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectProvider(pid)}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-semibold text-onicord-text truncate">
                        {label}
                      </span>
                      {isCurrent && (
                        <span className="px-1.5 py-0.5 rounded bg-onicord-accent/15 text-onicord-accent border border-onicord-accent/30 text-2xs font-semibold shrink-0">
                          {t("settings.aiCopilot.activeProviderBadge", "Activo")}
                        </span>
                      )}
                    </div>
                    <div className="text-2xs text-onicord-muted font-mono truncate mt-0.5">
                      {entry.model || entry.baseUrl || "—"}
                    </div>
                  </button>

                  <Tooltip
                    content={t("settings.aiCopilot.removeSavedProvider", "Eliminar configuración")}
                    side="left"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteSavedProfile(pid);
                      }}
                      className="w-7 h-7 rounded-md flex items-center justify-center shrink-0 text-onicord-muted opacity-70 hover:opacity-100 hover:text-onicord-danger hover:bg-onicord-danger/10 transition-all duration-fast cursor-pointer"
                      aria-label={t("settings.aiCopilot.removeSavedProvider", "Eliminar configuración")}
                    >
                      <MaterialIcon name="delete_outline" size={16} />
                    </button>
                  </Tooltip>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 4: BEHAVIOR & PERMISSIONS */}
      <div className={`onicord-settings-card transition-opacity ${!enabled ? "opacity-40 pointer-events-none" : ""}`}>
        <h3 className="onicord-settings-section-title">
          <span>{t("settings.aiCopilot.behaviorTitle", "Comportamiento y Permisos")}</span>
        </h3>

        <div>
          {/* Instrucciones personalizadas */}
          <div className="onicord-settings-slider-row">
            <div className="min-w-0">
              <p className="onicord-settings-row-title">
                {t("settings.aiCopilot.systemPromptLabel", "Instrucciones personalizadas")}
              </p>
              <p className="onicord-settings-row-desc">
                {t(
                  "settings.aiCopilot.systemPromptDesc",
                  "Define el tono, idioma o reglas adicionales que seguirá Onicord Agent en cada respuesta."
                )}
              </p>
            </div>
            <textarea
              rows={3}
              value={aiCopilot?.systemPrompt || ""}
              onChange={(e) => updateField("systemPrompt", e.target.value)}
              placeholder={t(
                "settings.aiCopilot.systemPromptPlaceholder",
                "Ej: Responde siempre en español de forma breve y clara."
              )}
              className="onicord-input-base w-full !h-auto py-2.5 resize-y"
            />
          </div>

          {/* Mensajes de contexto */}
          <div className="onicord-settings-slider-row">
            <div className="min-w-0">
              <p className="onicord-settings-row-title">
                {t("settings.aiCopilot.contextLimitLabel", "Mensajes de contexto")}
              </p>
              <p className="onicord-settings-row-desc">
                {t(
                  "settings.aiCopilot.contextLimitDesc",
                  "Cantidad máxima de mensajes recientes del canal que Onicord Agent leerá por consulta."
                )}
              </p>
            </div>
            <div className="flex items-center gap-3 bg-onicord-base/40 p-2.5 rounded-xl border border-onicord-border mt-1">
              <span className="text-xs text-onicord-muted font-mono font-bold select-none min-w-[32px]">
                5
              </span>
              <input
                type="range"
                min={5}
                max={100}
                step={5}
                value={aiCopilot?.contextMessageLimit ?? 25}
                onChange={(e) => updateField("contextMessageLimit", Number(e.target.value))}
                className="onicord-range-input flex-1"
              />
              <span className="text-xs text-onicord-accent font-mono font-bold select-none min-w-[36px] text-right">
                {aiCopilot?.contextMessageLimit ?? 25}
              </span>
            </div>
          </div>

          {/* Creatividad (Temperatura) */}
          <div className="onicord-settings-slider-row">
            <div className="min-w-0">
              <p className="onicord-settings-row-title">
                {t("settings.aiCopilot.temperatureLabel", "Creatividad (Temperatura)")}
              </p>
              <p className="onicord-settings-row-desc">
                {t(
                  "settings.aiCopilot.temperatureDesc",
                  "Valores bajos generan respuestas más precisas; valores altos permiten mayor variación."
                )}
              </p>
            </div>
            <div className="flex items-center gap-3 bg-onicord-base/40 p-2.5 rounded-xl border border-onicord-border mt-1">
              <span className="text-xs text-onicord-muted font-mono font-bold select-none min-w-[32px]">
                0.0
              </span>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.1}
                value={aiCopilot?.temperature ?? 0.7}
                onChange={(e) => updateField("temperature", Number(e.target.value))}
                className="onicord-range-input flex-1"
              />
              <span className="text-xs text-onicord-accent font-mono font-bold select-none min-w-[36px] text-right">
                {Number(aiCopilot?.temperature ?? 0.7).toFixed(1)}
              </span>
            </div>
          </div>

          {/* Modo de aprobación */}
          <div className="onicord-settings-input-row">
            <div className="min-w-0 pr-4">
              <p className="onicord-settings-row-title">
                {t("settings.aiCopilot.approvalModeLabel", "Modo de aprobación")}
              </p>
              <p className="onicord-settings-row-desc">
                {approvalMode === "turbo"
                  ? t(
                      "settings.aiCopilot.approvalModeTurboDesc",
                      "Turbo: ejecuta automáticamente todas las acciones en el canal sin pedir confirmación."
                    )
                  : approvalMode === "request"
                    ? t(
                        "settings.aiCopilot.approvalModeRequestDesc",
                        "Request: solicita tu confirmación antes de ejecutar cualquier herramienta."
                      )
                    : t(
                        "settings.aiCopilot.approvalModeAutoDesc",
                        "Auto: lee el contexto libremente y pide confirmación antes de enviar mensajes o reaccionar."
                      )}
              </p>
            </div>
            <div className="shrink-0">
              <SegmentedControl
                playSound
                size="sm"
                value={approvalMode}
                onChange={handleSelectApprovalMode}
                options={approvalModeOptions}
              />
            </div>
          </div>

          {/* Permisos granulares en modo Auto */}
          <div className={`transition-opacity ${approvalMode !== "auto" ? "opacity-40 pointer-events-none" : ""}`}>
            <div className="onicord-settings-input-row">
              <div className="min-w-0 pr-4">
                <p className="onicord-settings-row-title">
                  {t("settings.aiCopilot.toolReadHistory", "Leer historial del canal")}
                </p>
                <p className="onicord-settings-row-desc">
                  {t(
                    "settings.aiCopilot.toolReadHistoryDesc",
                    "Permite que Onicord Agent consulte mensajes recientes del canal sin pedir permiso."
                  )}
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
                <input
                  type="checkbox"
                  checked={
                    approvalMode === "turbo"
                      ? true
                      : approvalMode === "request"
                        ? false
                        : Boolean(aiCopilot?.autoApproveTools?.read_channel_history)
                  }
                  onChange={(e) => handleToggleAutoApprove("read_channel_history", e.target.checked)}
                  className="sr-only peer"
                />
                <div className="onicord-toggle-slider" />
              </label>
            </div>

            <div className="onicord-settings-input-row">
              <div className="min-w-0 pr-4">
                <p className="onicord-settings-row-title">
                  {t("settings.aiCopilot.toolSendMessage", "Enviar mensajes al canal")}
                </p>
                <p className="onicord-settings-row-desc">
                  {t(
                    "settings.aiCopilot.toolSendMessageDesc",
                    "Si está desactivado (recomendado), podrás revisar y aprobar el mensaje antes de enviarlo."
                  )}
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
                <input
                  type="checkbox"
                  checked={
                    approvalMode === "turbo"
                      ? true
                      : approvalMode === "request"
                        ? false
                        : Boolean(aiCopilot?.autoApproveTools?.send_chat_message)
                  }
                  onChange={(e) => handleToggleAutoApprove("send_chat_message", e.target.checked)}
                  className="sr-only peer"
                />
                <div className="onicord-toggle-slider" />
              </label>
            </div>

            <div className="onicord-settings-input-row">
              <div className="min-w-0 pr-4">
                <p className="onicord-settings-row-title">
                  {t("settings.aiCopilot.toolReact", "Reaccionar a mensajes")}
                </p>
                <p className="onicord-settings-row-desc">
                  {t(
                    "settings.aiCopilot.toolReactDesc",
                    "Si está desactivado, podrás confirmar qué reacción añadir y sobre qué mensaje."
                  )}
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
                <input
                  type="checkbox"
                  checked={
                    approvalMode === "turbo"
                      ? true
                      : approvalMode === "request"
                        ? false
                        : Boolean(aiCopilot?.autoApproveTools?.react_to_message)
                  }
                  onChange={(e) => handleToggleAutoApprove("react_to_message", e.target.checked)}
                  className="sr-only peer"
                />
                <div className="onicord-toggle-slider" />
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

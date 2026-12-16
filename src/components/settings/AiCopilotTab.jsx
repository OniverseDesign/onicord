import { useState, useMemo } from "react";
import { useTranslation } from "react-i18next";
import MaterialIcon from "../icons/MaterialIcon";
import Select from "../ui/Select";
import SegmentedControl from "../ui/SegmentedControl";
import { AI_PROVIDER_PRESETS } from "../../stores/useAiCopilotStore";

export default function AiCopilotTab({ aiCopilot, setAiCopilot }) {
  const { t } = useTranslation();
  const [showApiKey, setShowApiKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [detectedModels, setDetectedModels] = useState([]);

  const providerOptions = useMemo(
    () => [
      { value: AI_PROVIDER_PRESETS.ollama.id, label: AI_PROVIDER_PRESETS.ollama.label },
      { value: AI_PROVIDER_PRESETS.lmstudio.id, label: AI_PROVIDER_PRESETS.lmstudio.label },
      { value: AI_PROVIDER_PRESETS.llamacpp.id, label: AI_PROVIDER_PRESETS.llamacpp.label },
      {
        value: AI_PROVIDER_PRESETS.custom.id,
        label: t("settings.aiCopilot.presetCustom", "Custom / API"),
      },
    ],
    [t]
  );

  const detectedModelOptions = useMemo(() => {
    if (detectedModels.length === 0) return [];
    return detectedModels.map((modelId) => ({
      value: modelId,
      label: modelId,
    }));
  }, [detectedModels]);

  const approvalModeOptions = useMemo(
    () => [
      { value: "request", label: t("settings.aiCopilot.approvalModeRequest", "Request") },
      { value: "auto", label: t("settings.aiCopilot.approvalModeAuto", "Auto") },
      { value: "turbo", label: t("settings.aiCopilot.approvalModeTurbo", "Turbo") },
    ],
    [t]
  );

  const approvalMode = aiCopilot?.approvalMode || "auto";

  const handleSelectApprovalMode = (mode) => {
    const presetTools =
      mode === "turbo"
        ? { read_channel_history: true, send_chat_message: true, react_to_message: true }
        : mode === "request"
          ? { read_channel_history: false, send_chat_message: false, react_to_message: false }
          : { read_channel_history: true, send_chat_message: false, react_to_message: false };

    setAiCopilot((prev) => ({
      ...prev,
      approvalMode: mode,
      autoApproveTools: presetTools,
    }));
  };

  const updateField = (field, value) => {
    setAiCopilot((prev) => ({ ...prev, [field]: value }));
  };

  const handleSelectProvider = (providerId) => {
    const preset = AI_PROVIDER_PRESETS[providerId] || AI_PROVIDER_PRESETS.custom;
    const nextUrl = preset.id === "custom" ? aiCopilot?.baseUrl || "" : preset.baseUrl;
    setAiCopilot((prev) => ({
      ...prev,
      provider: preset.id,
      baseUrl: nextUrl,
    }));
    setTestResult(null);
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
      const res = await window.electronAPI.aiTestConnection({
        provider: aiCopilot?.provider,
        baseUrl: aiCopilot?.baseUrl,
        apiKey: aiCopilot?.apiKey,
      });
      setTestResult(res);
      if (res?.ok && Array.isArray(res.models)) {
        setDetectedModels(res.models);
        if (!aiCopilot?.model && res.models.length > 0) {
          updateField("model", res.models[0]);
        }
      }
    } catch (err) {
      setTestResult({
        ok: false,
        models: [],
        latencyMs: 0,
        error: err?.message || "Connection error",
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleToggleAutoApprove = (toolName, checked) => {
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
      {/* SECTION 1: GENERAL STATUS */}
      <div className="onicord-settings-card">
        <h3 className="onicord-settings-section-title">
          <span>{t("settings.aiCopilot.title", "Copiloto IA Privado")}</span>
        </h3>

        <div className="onicord-settings-row">
          <div className="min-w-0 pr-4">
            <p className="onicord-settings-row-title">
              {t("settings.aiCopilot.enableTitle", "Habilitar Copiloto IA en Salas")}
            </p>
            <p className="onicord-settings-row-desc">
              {t(
                "settings.aiCopilot.enableDesc",
                "Añade un panel lateral privado en los canales de texto para resumir conversaciones, redactar mensajes y sugerir reacciones con tus modelos locales o APIs."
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

        <div className="mt-3 p-3 rounded-onicord-inner bg-onicord-base/40 border border-onicord-border flex items-start gap-2.5 text-xs text-onicord-muted">
          <MaterialIcon
            name="shield"
            size={16}
            className="text-onicord-accent shrink-0 mt-0.5"
          />
          <span>
            {t(
              "settings.aiCopilot.privacyNote",
              "100% privado en tu cliente: las conversaciones del copiloto y tus claves locales nunca se envían a otros usuarios de la red P2P. Solo escribe o reacciona en el chat si lo apruebas."
            )}
          </span>
        </div>
      </div>

      {/* SECTION 2: PROVIDER & CONNECTION */}
      <div className={`onicord-settings-card transition-opacity duration-fast ${!enabled ? "opacity-55" : ""}`}>
        <h3 className="onicord-settings-section-title">
          <span>{t("settings.aiCopilot.providerTitle", "Proveedor y Conexión")}</span>
        </h3>

        <div className="pt-2 space-y-2">
          <p className="onicord-settings-row-title">
            {t("settings.aiCopilot.presetLabel", "Motor / Servidor compatible con OpenAI")}
          </p>
          <SegmentedControl
            playSound
            size="md"
            value={aiCopilot?.provider || "ollama"}
            onChange={handleSelectProvider}
            options={providerOptions}
          />
        </div>

        <div className="onicord-settings-divider" />

        <div className="space-y-3">
          <div>
            <label className="block onicord-settings-row-title mb-1.5">
              {t("settings.aiCopilot.baseUrlLabel", "URL del Endpoint (OpenAI-compatible /v1)")}
            </label>
            <input
              type="text"
              value={aiCopilot?.baseUrl || ""}
              onChange={(e) => updateField("baseUrl", e.target.value)}
              placeholder={t("settings.aiCopilot.baseUrlPlaceholder", "http://127.0.0.1:11434/v1")}
              className="onicord-input font-mono"
            />
          </div>

          <div>
            <label className="block onicord-settings-row-title mb-1.5">
              {t("settings.aiCopilot.apiKeyLabel", "API Key (opcional para servidores locales)")}
            </label>
            <div className="relative flex items-center">
              <input
                type={showApiKey ? "text" : "password"}
                value={aiCopilot?.apiKey || ""}
                onChange={(e) => updateField("apiKey", e.target.value)}
                placeholder={
                  aiCopilot?.provider === "custom"
                    ? "sk-..."
                    : t("settings.aiCopilot.apiKeyOptionalPlaceholder", "Opcional en local")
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

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={isTesting || !aiCopilot?.baseUrl?.trim()}
              className="onicord-btn-secondary-outline !flex-none gap-2"
            >
              <MaterialIcon
                name={isTesting ? "sync" : "cable"}
                size={18}
                className={isTesting ? "animate-spin text-onicord-accent" : "text-onicord-accent"}
              />
              <span>
                {isTesting
                  ? t("settings.aiCopilot.testingConnection", "Probando conexión...")
                  : t("settings.aiCopilot.testConnection", "Probar conexión y detectar modelos")}
              </span>
            </button>

            {testResult && (
              <div
                className={`h-9 px-3 rounded-onicord-button border text-xs font-medium flex items-center gap-2 ${
                  testResult.ok
                    ? "bg-onicord-success/10 border-onicord-success/30 text-onicord-success"
                    : "bg-onicord-danger/10 border-onicord-danger/30 text-onicord-danger"
                }`}
              >
                <MaterialIcon name={testResult.ok ? "check_circle" : "error"} size={16} />
                <span>
                  {testResult.ok
                    ? t("settings.aiCopilot.connectionOk", {
                        count: testResult.models?.length || 0,
                        ms: testResult.latencyMs || 0,
                        defaultValue: `Conectado (${testResult.models?.length || 0} modelos · ${testResult.latencyMs || 0} ms)`,
                      })
                    : testResult.error}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="onicord-settings-divider" />

        <div>
          <label className="block onicord-settings-row-title mb-1.5">
            {t("settings.aiCopilot.modelLabel", "Modelo activo")}
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={aiCopilot?.model || ""}
              onChange={(e) => updateField("model", e.target.value)}
              placeholder={t(
                "settings.aiCopilot.modelPlaceholder",
                "Ej: qwen2.5:7b, llama3.2, gpt-4o-mini"
              )}
              className="onicord-input font-mono"
            />
            <Select
              size="md"
              value={detectedModels.includes(aiCopilot?.model) ? aiCopilot.model : ""}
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

      {/* SECTION 3: BEHAVIOR & AGENT TOOLS */}
      <div className={`onicord-settings-card transition-opacity duration-fast ${!enabled ? "opacity-55" : ""}`}>
        <h3 className="onicord-settings-section-title">
          <span>{t("settings.aiCopilot.behaviorTitle", "Comportamiento y Permisos del Agente")}</span>
        </h3>

        <div className="pt-2 pb-1">
          <label className="block onicord-settings-row-title mb-1.5">
            {t("settings.aiCopilot.systemPromptLabel", "Instrucciones personalizadas (System Prompt)")}
          </label>
          <textarea
            rows={3}
            value={aiCopilot?.systemPrompt || ""}
            onChange={(e) => updateField("systemPrompt", e.target.value)}
            placeholder={t(
              "settings.aiCopilot.systemPromptPlaceholder",
              "Ej: Responde siempre en español de forma breve y técnica."
            )}
            className="onicord-input-base w-full !h-auto py-2.5 resize-y"
          />
        </div>

        <div className="onicord-settings-divider" />

        <div>
          <div className="onicord-settings-slider-row">
            <div className="flex items-center justify-between gap-4">
              <span className="onicord-settings-row-title">
                {t("settings.aiCopilot.contextLimitLabel", "Mensajes de contexto")}
              </span>
              <span className="text-xs font-mono font-bold text-onicord-accent">
                {aiCopilot?.contextMessageLimit ?? 25}
              </span>
            </div>
            <input
              type="range"
              min={5}
              max={100}
              step={5}
              value={aiCopilot?.contextMessageLimit ?? 25}
              onChange={(e) => updateField("contextMessageLimit", Number(e.target.value))}
              className="onicord-range-input"
            />
          </div>

          <div className="onicord-settings-slider-row">
            <div className="flex items-center justify-between gap-4">
              <span className="onicord-settings-row-title">
                {t("settings.aiCopilot.temperatureLabel", "Temperatura")}
              </span>
              <span className="text-xs font-mono font-bold text-onicord-accent">
                {Number(aiCopilot?.temperature ?? 0.7).toFixed(1)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.1}
              value={aiCopilot?.temperature ?? 0.7}
              onChange={(e) => updateField("temperature", Number(e.target.value))}
              className="onicord-range-input"
            />
          </div>
        </div>

        <div className="onicord-settings-divider" />

        <div className="space-y-3">
          <div>
            <p className="onicord-settings-row-title mb-2">
              {t("settings.aiCopilot.approvalModeLabel", "Modo de aprobación")}
            </p>
            <SegmentedControl
              playSound
              size="md"
              value={approvalMode}
              onChange={handleSelectApprovalMode}
              options={approvalModeOptions}
            />
            <p className="onicord-settings-row-desc mt-2">
              {approvalMode === "turbo"
                ? t(
                    "settings.aiCopilot.approvalModeTurboDesc",
                    "Turbo: ejecuta automáticamente todas las herramientas (leer historial, enviar mensajes y reaccionar) sin pedir confirmación."
                  )
                : approvalMode === "request"
                  ? t(
                      "settings.aiCopilot.approvalModeRequestDesc",
                      "Request: pide confirmación manual antes de ejecutar cualquier herramienta en el canal."
                    )
                  : t(
                      "settings.aiCopilot.approvalModeAutoDesc",
                      "Auto: ejecuta automáticamente lecturas de contexto y pide confirmación antes de escribir o reaccionar (personalizable abajo)."
                    )}
            </p>
          </div>

          <div
            className={`space-y-1 transition-opacity duration-fast ${
              approvalMode !== "auto" ? "opacity-45 pointer-events-none" : ""
            }`}
          >
            <div className="onicord-settings-row">
              <div className="min-w-0 pr-4">
                <p className="onicord-settings-row-title">
                  {t("settings.aiCopilot.toolReadHistory", "Leer historial reciente del canal")}
                </p>
                <p className="onicord-settings-row-desc">
                  {t(
                    "settings.aiCopilot.toolReadHistoryDesc",
                    "Permite al copiloto consultar mensajes anteriores del canal activo sin pedir confirmación."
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

            <div className="onicord-settings-row">
              <div className="min-w-0 pr-4">
                <p className="onicord-settings-row-title">
                  {t("settings.aiCopilot.toolSendMessage", "Enviar mensajes al canal automáticamente")}
                </p>
                <p className="onicord-settings-row-desc">
                  {t(
                    "settings.aiCopilot.toolSendMessageDesc",
                    "Si está desactivado (recomendado), verás una tarjeta para aprobar o rechazar antes de publicar en la sala."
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

            <div className="onicord-settings-row">
              <div className="min-w-0 pr-4">
                <p className="onicord-settings-row-title">
                  {t("settings.aiCopilot.toolReact", "Reaccionar a mensajes automáticamente")}
                </p>
                <p className="onicord-settings-row-desc">
                  {t(
                    "settings.aiCopilot.toolReactDesc",
                    "Si está desactivado, podrás confirmar qué emoji añadir y sobre qué mensaje antes de enviarlo."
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

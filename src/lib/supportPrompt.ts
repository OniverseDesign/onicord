import i18n from "../i18n/config";
import { notificationManager } from "./notificationManager";
import { useVoiceStore } from "../stores/useVoiceStore";

export const KOFI_URL = "https://ko-fi.com/oniversedesign";
export const SUPPORT_PROMPT_STORAGE_KEY = "onicord_support_prompt_v1";

export const MIN_DAYS_SINCE_FIRST_SEEN = 7;
export const MIN_SESSIONS = 5;
export const COOLDOWN_DAYS = 30;
export const MAX_DISMISSALS = 2;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

declare global {
  interface Window {
    __ONICORD_STREAMER_MODE__?: boolean;
  }
}

export interface SupportPromptState {
  firstSeenAt: number | null;
  sessionsCount: number;
  lastShownAt: number | null;
  dismissCount: number;
  dismissedPermanently: boolean;
  supportedAt: number | null;
}

const DEFAULT_STATE: SupportPromptState = {
  firstSeenAt: null,
  sessionsCount: 0,
  lastShownAt: null,
  dismissCount: 0,
  dismissedPermanently: false,
  supportedAt: null,
};

export function getSupportPromptState(): SupportPromptState {
  try {
    const raw = localStorage.getItem(SUPPORT_PROMPT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<SupportPromptState>;
    return { ...DEFAULT_STATE, ...(parsed && typeof parsed === "object" ? parsed : {}) };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function saveSupportPromptState(state: SupportPromptState): SupportPromptState {
  try {
    localStorage.setItem(SUPPORT_PROMPT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private mode errors
  }
  return state;
}

export function recordAppSession(now = Date.now()): SupportPromptState {
  const state = getSupportPromptState();
  const next = {
    ...state,
    firstSeenAt: state.firstSeenAt ?? now,
    sessionsCount: (state.sessionsCount || 0) + 1,
  };
  return saveSupportPromptState(next);
}

export function shouldShowSupportPrompt(now = Date.now()) {
  const state = getSupportPromptState();
  if (state.dismissedPermanently || state.supportedAt) return false;
  if (!state.firstSeenAt) return false;

  const daysSinceFirstSeen = (now - state.firstSeenAt) / MS_PER_DAY;
  if (daysSinceFirstSeen < MIN_DAYS_SINCE_FIRST_SEEN) return false;
  if ((state.sessionsCount || 0) < MIN_SESSIONS) return false;

  if (state.lastShownAt) {
    const daysSinceLastShown = (now - state.lastShownAt) / MS_PER_DAY;
    if (daysSinceLastShown < COOLDOWN_DAYS) return false;
  }

  return true;
}

export function markPromptShown(now = Date.now()) {
  const state = getSupportPromptState();
  return saveSupportPromptState({ ...state, lastShownAt: now });
}

export function markPromptDismissed() {
  const state = getSupportPromptState();
  const nextDismissCount = (state.dismissCount || 0) + 1;
  return saveSupportPromptState({
    ...state,
    dismissCount: nextDismissCount,
    dismissedPermanently: state.dismissedPermanently || nextDismissCount >= MAX_DISMISSALS,
  });
}

export function markPromptMutedForever() {
  const state = getSupportPromptState();
  return saveSupportPromptState({
    ...state,
    dismissedPermanently: true,
  });
}

export function markSupportClicked(now = Date.now()) {
  const state = getSupportPromptState();
  return saveSupportPromptState({
    ...state,
    supportedAt: state.supportedAt ?? now,
  });
}

export function resetSupportPromptState() {
  try {
    localStorage.removeItem(SUPPORT_PROMPT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return { ...DEFAULT_STATE };
}

export function openSupportUrl(url = KOFI_URL) {
  if (window.electronAPI?.openExternalLink) {
    window.electronAPI.openExternalLink(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export function canShowSupportPromptInContext(): boolean {
  const voiceState = useVoiceStore.getState();
  if (voiceState.activeVoiceChannelId || voiceState.isScreenSharing) return false;
  if (window.__ONICORD_STREAMER_MODE__) return false;
  if (notificationManager.isDoNotDisturb()) return false;
  if (notificationManager.settings?.enableNotifications === false) return false;
  return true;
}

export function triggerSupportToast({ force = false }: { force?: boolean } = {}): boolean {
  const now = Date.now();
  if (!force) {
    if (!shouldShowSupportPrompt(now)) return false;
    if (!canShowSupportPromptInContext()) return false;
    markPromptShown(now);
  }

  const title = i18n.t("notifications.supportPrompt.title", "¿Estás disfrutando de Onicord?");
  const message = i18n.t(
    "notifications.supportPrompt.message",
    "Onicord es gratuito e independiente. Si te resulta útil, puedes apoyar su desarrollo."
  );

  notificationManager.showToast(
    title,
    message,
    "support",
    15000,
    null,
    null,
    null,
    {
      silent: true,
      icon: "coffee",
      buttons: [
        {
          label: i18n.t("notifications.supportPrompt.supportBtn", "Apoyar"),
          variant: "support",
          onClick: () => {
            markSupportClicked();
            openSupportUrl(KOFI_URL);
          },
        },
        {
          label: i18n.t("notifications.supportPrompt.neverShowBtn", "No volver a mostrar"),
          variant: "ghost",
          onClick: () => {
            markPromptMutedForever();
          },
        },
      ],
      onDismiss: () => {
        if (!force) {
          markPromptDismissed();
        }
      },
    }
  );

  return true;
}

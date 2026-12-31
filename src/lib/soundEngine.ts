/**
 * soundEngine.js
 * Centralized sound engine for Onicord using uisfx with gradual sound levels.
 */

import { createUISFX } from "uisfx";

export const SFX_LEVEL = {
  MUTED: 0,
  ESSENTIAL: 1,
  COMMUNICATION: 2,
  ALL: 3,
} as const;

const CUE_MIN_LEVEL: Record<string, number> = {
  // Level 1: Essential (Voice, Stream, Calls, Critical alerts)
  connect: 1,
  disconnect: 1,
  "toggle-on": 1,
  "toggle-off": 1,
  lock: 1,
  unlock: 1,
  start: 1,
  stop: 1,
  notification: 1,
  mention: 1,
  leave: 1,
  wake: 1,

  // Level 2: Communication (Chat, Messages, Typing, Reactions)
  send: 2,
  receive: 2,
  typing: 2,
  reaction: 2,
  delete: 2,
  drop: 2,

  // Level 3: Complete (Navigation, Widgets, Actions, UI Feedback)
  open: 3,
  close: 3,
  select: 3,
  expand: 3,
  collapse: 3,
  snap: 3,
  "volume-change": 3,
  copy: 3,
  reward: 3,
  success: 3,
  warning: 3,
  undo: 3,
  press: 3,
  "drag-start": 3,
  release: 3,
};

type UISfxPlayer = ReturnType<typeof createUISFX> & {
  unlock?: () => Promise<boolean>;
  setEnabled?: (enabled: boolean) => void;
  setVolume?: (volume: number) => void;
  setPack?: (pack: string) => void;
  stopAll?: () => void;
  play: (cue: string, options?: Record<string, unknown>) => unknown;
};

class SoundEngine {
  pack: string;
  volume: number;
  level: number;
  enabled: boolean;
  typingSoundsEnabled: boolean;
  widgetSoundsEnabled: boolean;
  navSoundsEnabled: boolean;
  _unlocked: boolean;
  _lastTypingPlay: number;
  _lastSnapPlay: number;
  _lastVolumePlay: number;
  player: UISfxPlayer | null;

  constructor() {
    this.pack = "minimal";
    this.volume = 1.0;
    this.level = SFX_LEVEL.COMMUNICATION;
    this.enabled = true;
    this.typingSoundsEnabled = true;
    this.widgetSoundsEnabled = true;
    this.navSoundsEnabled = true;

    this._unlocked = false;
    this._lastTypingPlay = 0;
    this._lastSnapPlay = 0;
    this._lastVolumePlay = 0;

    // Load persisted settings
    this._loadSettings();

    // Create uisfx instance
    try {
      type UISfxPack = NonNullable<Parameters<typeof createUISFX>[0]>["pack"];
      this.player = createUISFX({
        pack: this.pack as UISfxPack,
        volume: this.volume,
        enabled: this.enabled,
        maxVoices: 8,
      }) as UISfxPlayer;
    } catch (err) {
      console.warn("[SoundEngine] Error initializing uisfx:", err);
      this.player = null;
    }

    this._setupUnlockListeners();
  }

  _loadSettings() {
    try {
      const savedVolume = localStorage.getItem("onicord_sfx_volume");
      if (savedVolume !== null) {
        const parsed = parseFloat(savedVolume);
        if (!isNaN(parsed) && parsed >= 0 && parsed <= 1) {
          this.volume = parsed;
        }
      }

      const savedPack = localStorage.getItem("onicord_sfx_pack");
      if (savedPack) {
        this.pack = savedPack;
      }

      const savedLevel = localStorage.getItem("onicord_sfx_level");
      if (savedLevel !== null) {
        const parsed = parseInt(savedLevel, 10);
        if (!isNaN(parsed) && parsed >= 0 && parsed <= 3) {
          this.level = parsed;
        }
      } else {
        // Retroactive legacy migration
        const savedEnabled = localStorage.getItem("onicord_sfx_enabled");
        if (savedEnabled === "false") {
          this.level = SFX_LEVEL.MUTED;
        } else {
          const savedNav = localStorage.getItem("onicord_sfx_nav");
          if (savedNav === "true") {
            this.level = SFX_LEVEL.ALL;
          } else {
            this.level = SFX_LEVEL.COMMUNICATION;
          }
        }
      }

      this.enabled = this.level > 0;
    } catch { }
  }

  _setupUnlockListeners() {
    if (typeof window === "undefined") return;

    const unlockHandler = async () => {
      if (this._unlocked) return;
      try {
        if (this.player && typeof this.player.unlock === "function") {
          const ok = await this.player.unlock();
          if (ok) this._unlocked = true;
        } else {
          this._unlocked = true;
        }
      } catch (err) {
        console.warn("[SoundEngine] Error unlocking audio context:", err);
      }

      window.removeEventListener("pointerdown", unlockHandler);
      window.removeEventListener("click", unlockHandler);
      window.removeEventListener("keydown", unlockHandler);
    };

    window.addEventListener("pointerdown", unlockHandler, { once: true });
    window.addEventListener("click", unlockHandler, { once: true });
    window.addEventListener("keydown", unlockHandler, { once: true });
  }

  async unlock() {
    if (this._unlocked) return true;
    try {
      if (this.player?.unlock) {
        const ok = await this.player.unlock();
        if (ok) this._unlocked = true;
        return ok;
      }
    } catch { }
    this._unlocked = true;
    return true;
  }

  setLevel(newLevel: number | string, playPreview = false): void {
    const clamped = Math.max(0, Math.min(3, parseInt(String(newLevel), 10) || 0));
    this.level = clamped;
    this.enabled = clamped > 0;

    try {
      localStorage.setItem("onicord_sfx_level", String(clamped));
      localStorage.setItem("onicord_sfx_enabled", String(this.enabled));
    } catch { }

    if (this.player && typeof this.player.setEnabled === "function") {
      this.player.setEnabled(this.enabled);
    }

    if (playPreview && this.enabled && this.player) {
      this.unlock().catch(() => {});
      try {
        if (clamped === 1) {
          this.player.play("toggle-on", { volume: this.volume });
        } else if (clamped === 2) {
          this.player.play("receive", { volume: this.volume });
        } else if (clamped === 3) {
          this.player.play("select", { volume: this.volume });
        }
      } catch (_) { }
    }
  }

  getLevel() {
    return this.level;
  }

  setVolume(newVol: number): void {
    const clamped = Math.max(0, Math.min(1, newVol));
    this.volume = clamped;
    try {
      localStorage.setItem("onicord_sfx_volume", String(clamped));
    } catch { }
    if (this.player) {
      this.player.setVolume?.(clamped);
    }
  }

  getVolume(): number {
    return this.volume;
  }

  setPack(packName: string): void {
    this.pack = packName;
    try {
      localStorage.setItem("onicord_sfx_pack", packName);
    } catch { }
    if (this.player && typeof this.player.setPack === "function") {
      this.player.setPack(packName);
    }
  }

  getPack(): string {
    return this.pack;
  }

  // Compatibilidad legacy
  setEnabled(enabled: boolean): void {
    if (!enabled) {
      this.setLevel(SFX_LEVEL.MUTED);
    } else if (this.level === SFX_LEVEL.MUTED) {
      this.setLevel(SFX_LEVEL.COMMUNICATION);
    }
  }

  isEnabled(): boolean {
    return this.level > 0;
  }

  setTypingEnabled(enabled: boolean): void {
    this.typingSoundsEnabled = Boolean(enabled);
  }

  setTypingSoundsEnabled(enabled: boolean): void {
    this.typingSoundsEnabled = Boolean(enabled);
  }

  isTypingEnabled(): boolean {
    return Boolean(this.enabled && this.level >= SFX_LEVEL.COMMUNICATION);
  }

  isTypingSoundsEnabled(): boolean {
    return Boolean(this.enabled && this.level >= SFX_LEVEL.COMMUNICATION);
  }

  setWidgetSoundsEnabled(enabled: boolean): void {
    this.widgetSoundsEnabled = Boolean(enabled);
  }

  isWidgetSoundsEnabled(): boolean {
    return Boolean(this.enabled && this.level >= SFX_LEVEL.ALL);
  }

  setNavSoundsEnabled(enabled: boolean): void {
    this.navSoundsEnabled = Boolean(enabled);
  }

  isNavSoundsEnabled(): boolean {
    return Boolean(this.enabled && this.level >= SFX_LEVEL.ALL);
  }

  playCue(cueName: string, options: Record<string, unknown> = {}): unknown {
    if (this.level <= 0 || !this.player) return null;

    const CUE_ALIASES: Record<string, string> = {
      leave: "disconnect",
      join: "connect",
    };
    const resolvedCue = CUE_ALIASES[cueName] || cueName;

    const minLevel = CUE_MIN_LEVEL[resolvedCue] ?? CUE_MIN_LEVEL[cueName] ?? 3;
    if (this.level < minLevel) return null;

    try {
      return this.player.play(resolvedCue, options);
    } catch (err) {
      console.warn(`[SoundEngine] Failed to play cue "${cueName}":`, err);
      return null;
    }
  }

  // Rate-limited typing sound for chat
  playTyping() {
    if (this.level < SFX_LEVEL.COMMUNICATION || !this.player) return;

    // Suppress if window is not focused
    if (typeof document !== "undefined" && !document.hasFocus()) return;

    const now = Date.now();
    if (now - this._lastTypingPlay < 1800) return;
    this._lastTypingPlay = now;

    this.playCue("typing", { volume: 0.35 });
  }

  // Rate-limited snap sound for widget grid movement
  playWidgetSnap() {
    if (this.level < SFX_LEVEL.ALL || !this.player) return;

    const now = Date.now();
    if (now - this._lastSnapPlay < 120) return;
    this._lastSnapPlay = now;

    this.playCue("snap", { volume: 0.4 });
  }

  // Rate-limited volume slider change
  playVolumeChange() {
    if (this.level < SFX_LEVEL.ALL || !this.player) return;

    const now = Date.now();
    if (now - this._lastVolumePlay < 60) return;
    this._lastVolumePlay = now;

    this.playCue("volume-change", { volume: 0.3 });
  }

  playNav(cueName: string, options: Record<string, unknown> = {}): unknown {
    if (this.level < SFX_LEVEL.ALL || !this.player) return null;
    return this.playCue(cueName, options);
  }

  stopAll() {
    this.player?.stopAll?.();
  }
}

export const soundEngine = new SoundEngine();

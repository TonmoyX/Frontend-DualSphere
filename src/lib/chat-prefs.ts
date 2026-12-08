"use client";

import { useSyncExternalStore } from "react";

/**
 * This browser's chat sound settings (Settings → Notifications). Sound on, vibration off by default.
 * Vibration only works on phones' browsers that support it (navigator.vibrate).
 */
export interface ChatPrefs {
  msgSound: boolean;
  msgVibrate: boolean;
  callSound: boolean;
  callVibrate: boolean;
  /** Pop-up when a message arrives in another chat */
  inApp: boolean;
}

const KEY = "ds_chat_prefs";
export const DEFAULT_CHAT_PREFS: ChatPrefs = { msgSound: true, msgVibrate: false, callSound: true, callVibrate: false, inApp: true };

let prefs: ChatPrefs | null = null;
const listeners = new Set<() => void>();

export function getChatPrefs(): ChatPrefs {
  if (prefs) return prefs;
  if (typeof window === "undefined") return DEFAULT_CHAT_PREFS;
  try {
    const raw = window.localStorage.getItem(KEY);
    prefs = raw ? { ...DEFAULT_CHAT_PREFS, ...(JSON.parse(raw) as Partial<ChatPrefs>) } : DEFAULT_CHAT_PREFS;
  } catch {
    prefs = DEFAULT_CHAT_PREFS;
  }
  return prefs;
}

export function setChatPrefs(patch: Partial<ChatPrefs>) {
  prefs = { ...getChatPrefs(), ...patch };
  try { window.localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}

export function useChatPrefs(): ChatPrefs {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getChatPrefs, () => DEFAULT_CHAT_PREFS);
}

export const canVibrate = () => typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
const vibrate = (p: number | number[]) => { if (canVibrate()) try { navigator.vibrate(p); } catch { /* not allowed yet */ } };

let lastChime = 0;
/** Short two-note chime (generated, no audio file) and / or a buzz for a new message. */
export function messageAlert(sound = getChatPrefs().msgSound, buzz = getChatPrefs().msgVibrate) {
  if (Date.now() - lastChime < 1000) return;
  lastChime = Date.now();
  if (buzz) vibrate([180, 100, 180]);
  if (!sound) return;
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  try {
    const ctx = new Ctx();
    const note = (freq: number, at: number, dur: number) => {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + dur);
      g.connect(ctx.destination);
      const o = ctx.createOscillator();
      o.frequency.value = freq;
      o.connect(g);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + dur);
    };
    note(880, 0, 0.14);
    note(1318.5, 0.1, 0.27);
    setTimeout(() => void ctx.close().catch(() => {}), 600);
  } catch { /* audio blocked until the user interacts with the page */ }
}

/** Vibrate while a call rings (repeats until stop). */
export function startRingVibration(): () => void {
  if (!canVibrate()) return () => {};
  vibrate([700, 900]);
  const t = setInterval(() => vibrate([700, 900]), 1600);
  return () => { clearInterval(t); vibrate(0); };
}

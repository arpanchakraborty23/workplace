import { useRef, useCallback, useEffect, useState } from "react";

const STORAGE_KEY_SOUND = "mk_notif_sound";
const STORAGE_KEY_RINGTONE = "mk_notif_ringtone";

export function getSoundEnabled(): boolean {
  return localStorage.getItem(STORAGE_KEY_SOUND) !== "false";
}

export function getRingtoneEnabled(): boolean {
  return localStorage.getItem(STORAGE_KEY_RINGTONE) !== "false";
}

export function setSoundEnabled(v: boolean) {
  localStorage.setItem(STORAGE_KEY_SOUND, String(v));
}

export function setRingtoneEnabled(v: boolean) {
  localStorage.setItem(STORAGE_KEY_RINGTONE, String(v));
}

/** Two-tone chime via Web Audio — no external files needed. */
function playChime() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const now = ctx.currentTime;

    // Tone 1 — high
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.value = 880;
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    gain1.gain.setValueAtTime(0.15, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc1.start(now);
    osc1.stop(now + 0.3);

    // Tone 2 — low, delayed
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "sine";
    osc2.frequency.value = 660;
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    gain2.gain.setValueAtTime(0, now);
    gain2.gain.setValueAtTime(0.15, now + 0.15);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc2.start(now + 0.15);
    osc2.stop(now + 0.45);

    setTimeout(() => ctx.close(), 600);
  } catch { /* no-op if AudioContext unavailable */ }
}

/** Continuous ringtone for incoming calls — returns a stop function. */
function startRingtoneLoop(): () => void {
  let stopped = false;
  let ctx: AudioContext | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const playOnce = () => {
    if (stopped) return;
    try {
      ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.setValueAtTime(523, now + 0.2);
      osc.frequency.setValueAtTime(440, now + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      osc.start(now);
      osc.stop(now + 0.6);
      setTimeout(() => { try { ctx?.close(); } catch {} }, 800);
    } catch {}
    if (!stopped) timeoutId = setTimeout(playOnce, 1200);
  };

  playOnce();
  return () => {
    stopped = true;
    if (timeoutId) clearTimeout(timeoutId);
    try { ctx?.close(); } catch {}
  };
}

/** Hook — call `play()` when a new notification arrives. */
export function useNotificationSound() {
  const lastIdRef = useRef<string | null>(null);

  const play = useCallback((notifId: string) => {
    if (notifId === lastIdRef.current) return; // already played for this one
    lastIdRef.current = notifId;
    if (getSoundEnabled()) playChime();
  }, []);

  return { play };
}

/** Hook — manages ringtone state for incoming calls. */
export function useCallRingtone() {
  const stopRef = useRef<(() => void) | null>(null);

  const start = useCallback(() => {
    stop(); // clean up any prior
    if (getRingtoneEnabled()) {
      stopRef.current = startRingtoneLoop();
    }
  }, []);

  const stop = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
  }, []);

  useEffect(() => () => stop(), [stop]);

  return { start, stop };
}

/** Reactively read sound/ringtone prefs (re-renders on localStorage change). */
export function useNotificationPrefs() {
  const [sound, setSound] = useState(getSoundEnabled);
  const [ringtone, setRingtone] = useState(getRingtoneEnabled);

  const updateSound = useCallback((v: boolean) => { setSoundEnabled(v); setSound(v); }, []);
  const updateRingtone = useCallback((v: boolean) => { setRingtoneEnabled(v); setRingtone(v); }, []);

  return { sound, ringtone, updateSound, updateRingtone };
}

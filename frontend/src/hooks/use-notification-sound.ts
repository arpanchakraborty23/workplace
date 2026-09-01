import { useRef, useCallback, useEffect, useState } from "react";

const STORAGE_KEY_SOUND = "mk_notif_sound";
const STORAGE_KEY_RINGTONE = "mk_notif_ringtone";
const STORAGE_KEY_MEETING_TONE = "mk_notif_meeting_tone";

export function getSoundEnabled(): boolean {
  return localStorage.getItem(STORAGE_KEY_SOUND) !== "false";
}

export function getRingtoneEnabled(): boolean {
  return localStorage.getItem(STORAGE_KEY_RINGTONE) !== "false";
}

export function getMeetingToneEnabled(): boolean {
  return localStorage.getItem(STORAGE_KEY_MEETING_TONE) !== "false";
}

export function setSoundEnabled(v: boolean) {
  localStorage.setItem(STORAGE_KEY_SOUND, String(v));
}

export function setRingtoneEnabled(v: boolean) {
  localStorage.setItem(STORAGE_KEY_RINGTONE, String(v));
}

export function setMeetingToneEnabled(v: boolean) {
  localStorage.setItem(STORAGE_KEY_MEETING_TONE, String(v));
}

// ─── Web Audio helpers ──────────────────────────────────────────────

function createContext(): AudioContext | null {
  try {
    return new (window.AudioContext || (window as any).webkitAudioContext)();
  } catch {
    return null;
  }
}

/** Play a single tone with exponential decay. */
function playTone(
  ctx: AudioContext,
  freq: number,
  start: number,
  duration: number,
  gain: number,
  type: OscillatorType = "sine",
) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  osc.connect(g);
  g.connect(ctx.destination);
  g.gain.setValueAtTime(gain, start);
  g.gain.exponentialRampToValueAtTime(0.001, start + duration);
  osc.start(start);
  osc.stop(start + duration);
}

/** Play a harmonic tone (fundamental + overtone). */
function playHarmonic(
  ctx: AudioContext,
  freq: number,
  start: number,
  duration: number,
  gain: number,
) {
  // Fundamental
  playTone(ctx, freq, start, duration, gain, "sine");
  // Soft overtone for richness
  playTone(ctx, freq * 2, start, duration * 0.6, gain * 0.25, "sine");
  // Very subtle triangle body
  playTone(ctx, freq, start, duration, gain * 0.15, "triangle");
}

// ─── Notification Chime ─────────────────────────────────────────────
// Pleasant3-note ascending chime (C5 → E5 → G5) — like a modern app notification.
// Each note uses harmonic layering for a warm, rich sound.

function playChime() {
  const ctx = createContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  // C5 → E5 → G5 ascending triad — bright and positive
  const notes = [
    { freq: 523.25, delay: 0 },    // C5
    { freq: 659.25, delay: 0.1 },  // E5
    { freq: 783.99, delay: 0.2 },  // G5
  ];

  for (const n of notes) {
    playHarmonic(ctx, n.freq, now + n.delay, 0.35, 0.12);
  }

  // Gentle reverb tail — third note rings longer
  playTone(ctx, 783.99, now + 0.2, 0.6, 0.06, "sine");

  setTimeout(() => { try { ctx.close(); } catch {} }, 1000);
}

// ─── Call Ringtone ──────────────────────────────────────────────────
// Dual-tone phone ring pattern: two alternating bursts with a pause.
// Uses440+480 Hz (US phone standard) for each burst.

function startRingtoneLoop(): () => void {
  let stopped = false;
  let ctx: AudioContext | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const playRing = () => {
    if (stopped) return;
    ctx = createContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Ring burst 1: dual-tone440+480 Hz, 0.4s on, 0.2s off, 0.4s on
    // ——— BURST ———
    playTone(ctx, 440, now, 0.4, 0.1, "sine");
    playTone(ctx, 480, now, 0.4, 0.08, "sine");
    // slight harmonic warmth
    playTone(ctx, 880, now, 0.4, 0.02, "sine");
    playTone(ctx, 960, now, 0.4, 0.015, "sine");

    // ——— PAUSE ———
    // (silence from 0.4s to 0.6s)

    // ——— BURST ———
    playTone(ctx, 440, now + 0.6, 0.4, 0.1, "sine");
    playTone(ctx, 480, now + 0.6, 0.4, 0.08, "sine");
    playTone(ctx, 880, now + 0.6, 0.4, 0.02, "sine");
    playTone(ctx, 960, now + 0.6, 0.4, 0.015, "sine");

    setTimeout(() => { try { ctx?.close(); } catch {} }, 1200);

    // Ring-pause pattern: ring 1s, pause 2s → 3s total cycle
    if (!stopped) timeoutId = setTimeout(playRing, 3000);
  };

  playRing();
  return () => {
    stopped = true;
    if (timeoutId) clearTimeout(timeoutId);
    try { ctx?.close(); } catch {}
  };
}

// ─── Meeting Admin Tone ─────────────────────────────────────────────
// Short2-note descending chime (G5 → C5) — authoritative, distinct from notification.
// Used when: recording starts, meeting is scheduled, host actions.

function playMeetingTone() {
  const ctx = createContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Descending major third — authoritative "announcement" feel
  playHarmonic(ctx, 783.99, now, 0.25, 0.1);       // G5
  playHarmonic(ctx, 523.25, now + 0.15, 0.4, 0.12); // C5

  // Sustain the second note with a soft tail
  playTone(ctx, 523.25, now + 0.15, 0.55, 0.05, "sine");

  setTimeout(() => { try { ctx.close(); } catch {} }, 900);
}

// ─── Hooks ──────────────────────────────────────────────────────────

/** Hook — call `play()` when a new notification arrives. */
export function useNotificationSound() {
  const lastIdRef = useRef<string | null>(null);

  const play = useCallback((notifId: string) => {
    if (notifId === lastIdRef.current) return;
    lastIdRef.current = notifId;
    if (getSoundEnabled()) playChime();
  }, []);

  return { play };
}

/** Hook — manages ringtone state for incoming calls. */
export function useCallRingtone() {
  const stopRef = useRef<(() => void) | null>(null);

  const start = useCallback(() => {
    stop();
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

/** Play the meeting admin tone (one-shot). */
export function playMeetingAdminTone() {
  if (getMeetingToneEnabled()) playMeetingTone();
}

/** Reactively read sound/ringtone/meeting prefs. */
export function useNotificationPrefs() {
  const [sound, setSound] = useState(getSoundEnabled);
  const [ringtone, setRingtone] = useState(getRingtoneEnabled);
  const [meetingTone, setMeetingTone] = useState(getMeetingToneEnabled);

  const updateSound = useCallback((v: boolean) => { setSoundEnabled(v); setSound(v); }, []);
  const updateRingtone = useCallback((v: boolean) => { setRingtoneEnabled(v); setRingtone(v); }, []);
  const updateMeetingTone = useCallback((v: boolean) => { setMeetingToneEnabled(v); setMeetingTone(v); }, []);

  return { sound, ringtone, meetingTone, updateSound, updateRingtone, updateMeetingTone };
}

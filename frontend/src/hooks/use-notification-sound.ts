import { useRef, useCallback, useEffect, useState } from "react";

const STORAGE_KEY_SOUND = "mk_notif_sound";
const STORAGE_KEY_RINGTONE = "mk_notif_ringtone";
const STORAGE_KEY_MEETING_TONE = "mk_notif_meeting_tone";
const STORAGE_KEY_NOTIF_TONE = "mk_notif_tone";

export interface NotificationTone {
  id: string;
  name: string;
  description: string;
}

export const AVAILABLE_TONES: NotificationTone[] = [
  { id: "chime", name: "Chime (Classic)", description: "Bright 3-note ascending melodic triad" },
  { id: "ping", name: "Ping (Digital)", description: "Crisp, crystal-clear high frequency tap" },
  { id: "bell", name: "Bell (Resonant)", description: "Warm dual-harmonic chime with smooth resonance" },
  { id: "pop", name: "Pop (Bubble)", description: "Playful, light and bouncy bubble sweep" },
  { id: "cosmic", name: "Cosmic (Shimmer)", description: "Futuristic celestial 4-note shimmer" },
  { id: "subtle", name: "Subtle (Minimal)", description: "Soft muted tap for quiet environments" },
];

export function getSoundEnabled(): boolean {
  return localStorage.getItem(STORAGE_KEY_SOUND) !== "false";
}

export function getRingtoneEnabled(): boolean {
  return localStorage.getItem(STORAGE_KEY_RINGTONE) !== "false";
}

export function getMeetingToneEnabled(): boolean {
  return localStorage.getItem(STORAGE_KEY_MEETING_TONE) !== "false";
}

export function getSelectedTone(): string {
  return localStorage.getItem(STORAGE_KEY_NOTIF_TONE) || "chime";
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

export function setSelectedTone(toneId: string) {
  localStorage.setItem(STORAGE_KEY_NOTIF_TONE, toneId);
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

// ─── Notification Tone Synthesizers ──────────────────────────────────

/** 1. Classic 3-note ascending chime (C5 → E5 → G5) */
export function playChime() {
  const ctx = createContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = [
    { freq: 523.25, delay: 0 },    // C5
    { freq: 659.25, delay: 0.09 }, // E5
    { freq: 783.99, delay: 0.18 }, // G5
  ];
  for (const n of notes) {
    playHarmonic(ctx, n.freq, now + n.delay, 0.32, 0.12);
  }
  playTone(ctx, 783.99, now + 0.18, 0.55, 0.05, "sine");
  setTimeout(() => { try { ctx.close(); } catch {} }, 900);
}

/** 2. Crisp digital ping (high-frequency glassy tap) */
export function playPing() {
  const ctx = createContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, 1174.66, now, 0.25, 0.14, "sine"); // D6
  playTone(ctx, 1760.00, now + 0.03, 0.20, 0.08, "sine"); // A6
  playTone(ctx, 2349.32, now + 0.05, 0.16, 0.03, "sine"); // D7 sparkle
  setTimeout(() => { try { ctx.close(); } catch {} }, 500);
}

/** 3. Resonant dual-harmonic bell */
export function playBell() {
  const ctx = createContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, 659.25, now, 0.65, 0.13, "sine"); // E5
  playTone(ctx, 1318.51, now, 0.50, 0.07, "sine"); // E6
  playTone(ctx, 1864.66, now, 0.35, 0.03, "sine"); // strike overtone
  setTimeout(() => { try { ctx.close(); } catch {} }, 850);
}

/** 4. Playful bubble pop frequency sweep */
export function playPop() {
  const ctx = createContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(320, now);
  osc.frequency.exponentialRampToValueAtTime(760, now + 0.08);
  gain.gain.setValueAtTime(0.18, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.15);
  setTimeout(() => { try { ctx.close(); } catch {} }, 300);
}

/** 5. Futuristic cosmic shimmer arpeggio */
export function playCosmic() {
  const ctx = createContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = [
    { freq: 440.00, delay: 0 },    // A4
    { freq: 554.37, delay: 0.06 }, // C#5
    { freq: 659.25, delay: 0.12 }, // E5
    { freq: 880.00, delay: 0.18 }, // A5
  ];
  for (const n of notes) {
    playTone(ctx, n.freq, now + n.delay, 0.35, 0.09, "sine");
    playTone(ctx, n.freq * 1.5, now + n.delay, 0.25, 0.03, "triangle");
  }
  setTimeout(() => { try { ctx.close(); } catch {} }, 800);
}

/** 6. Subtle gentle blip for quiet offices */
export function playSubtle() {
  const ctx = createContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, 523.25, now, 0.15, 0.08, "sine"); // C5
  playTone(ctx, 659.25, now + 0.04, 0.12, 0.05, "sine"); // E5
  setTimeout(() => { try { ctx.close(); } catch {} }, 350);
}

/** Dispatch sound playback by tone ID */
export function playToneById(toneId: string) {
  switch (toneId) {
    case "ping":
      playPing();
      break;
    case "bell":
      playBell();
      break;
    case "pop":
      playPop();
      break;
    case "cosmic":
      playCosmic();
      break;
    case "subtle":
      playSubtle();
      break;
    case "chime":
    default:
      playChime();
      break;
  }
}

// ─── Call Ringtone ──────────────────────────────────────────────────
// Dual-tone phone ring pattern: two alternating bursts with a pause.
// Uses 440+480 Hz (US phone standard) for each burst.

function startRingtoneLoop(): () => void {
  let stopped = false;
  let ctx: AudioContext | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const playRing = () => {
    if (stopped) return;
    ctx = createContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Ring burst 1: dual-tone 440+480 Hz, 0.4s on, 0.2s off, 0.4s on
    playTone(ctx, 440, now, 0.4, 0.1, "sine");
    playTone(ctx, 480, now, 0.4, 0.08, "sine");
    playTone(ctx, 880, now, 0.4, 0.02, "sine");
    playTone(ctx, 960, now, 0.4, 0.015, "sine");

    // Ring burst 2:
    playTone(ctx, 440, now + 0.6, 0.4, 0.1, "sine");
    playTone(ctx, 480, now + 0.6, 0.4, 0.08, "sine");
    playTone(ctx, 880, now + 0.6, 0.4, 0.02, "sine");
    playTone(ctx, 960, now + 0.6, 0.4, 0.015, "sine");

    setTimeout(() => { try { ctx?.close(); } catch {} }, 1200);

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

function playMeetingTone() {
  const ctx = createContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  playHarmonic(ctx, 783.99, now, 0.25, 0.1);       // G5
  playHarmonic(ctx, 523.25, now + 0.15, 0.4, 0.12); // C5
  playTone(ctx, 523.25, now + 0.15, 0.55, 0.05, "sine");
  setTimeout(() => { try { ctx.close(); } catch {} }, 900);
}

// ─── Hooks ──────────────────────────────────────────────────────────

/** Hook — call `play()` when a new notification arrives. */
export function useNotificationSound() {
  const lastIdRef = useRef<string | null>(null);

  const play = useCallback((notifId?: string) => {
    if (notifId && notifId === lastIdRef.current) return;
    if (notifId) lastIdRef.current = notifId;
    if (getSoundEnabled()) {
      const tone = getSelectedTone();
      playToneById(tone);
    }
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

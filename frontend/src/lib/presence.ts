import { useCallback, useEffect, useRef, useState } from "react";

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

function headers(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return {
    "Content-Type": "application/json",
    ...(t ? { Authorization: `Bearer ${t}` } : {}),
  };
}

export type PresenceStatus =
  | "available"
  | "busy"
  | "do_not_disturb"
  | "be_right_back"
  | "away"
  | "offline"
  | "in_meeting"
  | "on_leave";

export interface Presence {
  user_id: string;
  status: string;
  effective_status: PresenceStatus;
  message: string | null;
  source: string;
  last_active: string | null;
  updated_at: string | null;
  user_email?: string | null;
  user_name?: string | null;
}

export const PRESENCE_META: Record<PresenceStatus, { label: string; dot: string; ring: string }> = {
  available: { label: "Available", dot: "bg-emerald-500", ring: "ring-emerald-500/30" },
  busy: { label: "Busy", dot: "bg-red-500", ring: "ring-red-500/30" },
  do_not_disturb: { label: "Do not disturb", dot: "bg-red-600", ring: "ring-red-600/30" },
  be_right_back: { label: "Be right back", dot: "bg-amber-400", ring: "ring-amber-400/30" },
  away: { label: "Away", dot: "bg-amber-400", ring: "ring-amber-400/30" },
  offline: { label: "Offline", dot: "bg-gray-400", ring: "ring-gray-400/30" },
  in_meeting: { label: "In a meeting", dot: "bg-red-500", ring: "ring-red-500/30" },
  on_leave: { label: "On leave", dot: "bg-orange-500", ring: "ring-orange-500/30" },
};

export const MANUAL_STATUSES: { value: string; label: string }[] = [
  { value: "available", label: "Available" },
  { value: "busy", label: "Busy" },
  { value: "do_not_disturb", label: "Do not disturb" },
  { value: "be_right_back", label: "Be right back" },
  { value: "offline", label: "Appear offline" },
];

export function presenceMeta(status?: string | null): { label: string; dot: string; ring: string } {
  return PRESENCE_META[(status as PresenceStatus) || "offline"] || PRESENCE_META.offline;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: headers(), ...init });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Presence request failed");
  return res.json();
}

export const getMyPresence = () => req<Presence>("/api/presence/me");

export const setMyPresence = (status: string, message?: string | null, dnd_minutes?: number | null) =>
  req<Presence>("/api/presence/me", {
    method: "PUT",
    body: JSON.stringify({ status, message: message || null, dnd_minutes: dnd_minutes ?? null }),
  });

export const sendHeartbeat = (inCall = false) =>
  req<Presence>("/api/presence/heartbeat", {
    method: "POST",
    body: JSON.stringify({ in_call: inCall, in_meeting: inCall }),
  }).catch(() => null);

export const getTeamPresence = () => req<Presence[]>("/api/presence/team");

/**
 * Tracks activity and heartbeats the server every 60s (plus on
 * focus/visibility/click/keypress, throttled). Returns live presence.
 */
export function usePresence(pollMs = 60000) {
  const [presence, setPresence] = useState<Presence | null>(null);
  const lastBeat = useRef(0);
  const inCallRef = useRef(false);

  const beat = useCallback(async (force = false) => {
    const token = localStorage.getItem("mk_token");
    if (!token) return;
    const now = Date.now();
    if (!force && now - lastBeat.current < 30000) return;
    lastBeat.current = now;
    const p = await sendHeartbeat(inCallRef.current);
    if (p) setPresence(p);
  }, []);

  const refresh = useCallback(async () => {
    try {
      setPresence(await getMyPresence());
    } catch {
      /* backend may be cold — keep last known */
    }
  }, []);

  const setInCall = useCallback((v: boolean) => {
    inCallRef.current = v;
    lastBeat.current = 0;
    void beat(true);
  }, [beat]);

  useEffect(() => {
    if (!localStorage.getItem("mk_token")) return;
    void refresh();
    void beat(true);
    const iv = setInterval(() => void beat(), pollMs);
    const onActive = () => void beat();
    const onVis = () => {
      if (document.visibilityState === "visible") void beat();
    };
    window.addEventListener("focus", onActive);
    window.addEventListener("click", onActive);
    window.addEventListener("keydown", onActive);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(iv);
      window.removeEventListener("focus", onActive);
      window.removeEventListener("click", onActive);
      window.removeEventListener("keydown", onActive);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [beat, refresh, pollMs]);

  return { presence, refresh, beat: () => beat(true), setInCall };
}

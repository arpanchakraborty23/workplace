import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import type { Tables } from "@/integrations/supabase/types";
import { todayISO, nowIST } from "./use-workplace";
import { toast } from "sonner";

export type AttendanceRow = Tables<"attendance">;

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
const LATE_HOUR = 10;

function authHeaders(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export function useAttendance() {
  const { user } = useAuth();
  const [today, setToday] = useState<AttendanceRow | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const res = await fetch(`${API}/api/g/attendance?user_id=${user.id}&work_date=${todayISO()}`, { headers: authHeaders() });
      if (!res.ok) throw new Error("Failed to load attendance");
      const data = (await res.json()) as AttendanceRow[];
      setToday((data && data[0]) || null);
    } catch (e: any) {
      // keep empty
      setToday(null);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const checkIn = async (workMode: string = "office") => {
    if (!user) return;
    const istHour = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }));
    const status = istHour >= LATE_HOUR ? "late" : "present";
    try {
      const res = await fetch(`${API}/api/g/attendance`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          work_date: todayISO(),
          check_in: nowIST(),
          status,
          work_mode: workMode,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).detail || "Check-in failed");
      toast.success(`Checked in at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST`);
    } catch (e: any) {
      toast.error(e.message);
    }
    load();
  };

  const checkOut = async () => {
    if (!user || !today) return;
    try {
      const res = await fetch(`${API}/api/g/attendance?id=${today.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ check_out: nowIST() }),
      });
      if (!res.ok) throw new Error((await res.json()).detail || "Check-out failed");
      toast.success("Checked out");
    } catch (e: any) {
      toast.error(e.message);
    }
    load();
  };

  return { today, loading, checkIn, checkOut, reload: load };
}

export { LATE_HOUR };

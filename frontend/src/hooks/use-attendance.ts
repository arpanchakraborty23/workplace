import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import type { Tables } from "@/lib/db-types";
import { todayISO } from "./use-workplace";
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
  const queryClient = useQueryClient();

  const { data: today = null, isLoading } = useQuery<AttendanceRow | null>({
    queryKey: ["attendance", user?.id ?? "none", todayISO()],
    queryFn: async () => {
      if (!user) return null;
      const res = await fetch(`${API}/api/g/attendance?user_id=${user.id}&work_date=${todayISO()}`, { headers: authHeaders() });
      if (!res.ok) throw new Error("Failed to load attendance");
      const data = (await res.json()) as AttendanceRow[];
      return (data && data[0]) || null;
    },
    enabled: !!user,
  });

  const reload = useCallback(() => {
    if (!user) return;
    queryClient.invalidateQueries({ queryKey: ["attendance"], exact: false });
  }, [queryClient, user]);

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
          check_in: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30",
          status,
          work_mode: workMode,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).detail || "Check-in failed");
      toast.success(`Checked in at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST`);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const checkOut = async () => {
    if (!user || !today) return;
    try {
      const res = await fetch(`${API}/api/g/attendance?id=${today.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ check_out: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30" }),
      });
      if (!res.ok) throw new Error((await res.json()).detail || "Check-out failed");
      toast.success("Checked out");
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return { today, loading: isLoading, checkIn, checkOut, reload };
}

export { LATE_HOUR };

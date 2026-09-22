import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import type { Tables } from "@/lib/db-types";
import { todayISO } from "./use-workplace";
import { toast } from "sonner";

export type AttendanceRow = Tables<"attendance">;

export interface CompanySettingsRow {
  id?: string;
  work_start_time?: string;
  work_end_time?: string;
  late_threshold?: string;
  required_hours?: number;
  auto_checkout_time?: string;
}

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

function authHeaders(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export function useAttendance() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: companySettings = null } = useQuery<CompanySettingsRow | null>({
    queryKey: ["company_settings"],
    queryFn: async () => {
      try {
        const res = await fetch(`${API}/api/g/company_settings`, { headers: authHeaders() });
        if (!res.ok) return null;
        const data = await res.json();
        return (Array.isArray(data) ? data[0] : data) || null;
      } catch {
        return null;
      }
    },
    staleTime: 5 * 60 * 1000,
  });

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

  const { data: holidays = [] } = useQuery<Tables<"company_holidays">[]>({
    queryKey: ["company_holidays"],
    queryFn: async () => {
      try {
        const res = await fetch(`${API}/api/g/company_holidays`, { headers: authHeaders() });
        if (!res.ok) return [];
        return (await res.json()) || [];
      } catch {
        return [];
      }
    },
    staleTime: 10 * 60 * 1000,
  });

  const isDateOffDay = useCallback(
    (dateStr: string) => {
      const d = new Date(dateStr + "T00:00:00");
      const day = d.getDay(); // 0 is Sunday, 6 is Saturday
      const isWeekend = day === 0 || day === 6;
      const holiday = (holidays || []).find((h) => h.date === dateStr);
      return {
        isOffDay: isWeekend || !!holiday,
        isWeekend,
        holidayName: holiday?.name || (isWeekend ? (day === 6 ? "Saturday Off" : "Sunday Off") : null),
      };
    },
    [holidays],
  );

  const todayOffInfo = isDateOffDay(todayISO());

  const reload = useCallback(() => {
    if (!user) return;
    queryClient.invalidateQueries({ queryKey: ["attendance"], exact: false });
  }, [queryClient, user]);

  const checkIn = async (workMode: string = "office") => {
    if (!user) return;

    if (todayOffInfo.isOffDay) {
      toast.error(
        `Cannot check in: ${todayOffInfo.holidayName || "Weekend / Holiday"} (Office Off). Check-ins are not permitted on office off days.`
      );
      return;
    }

    if (today?.check_in) {
      toast.error("You are already checked in for today. Multiple check-ins are not allowed.");
      return;
    }

    const lateCutoff = companySettings?.late_threshold || "10:00";
    const istTimeStr = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
    const isLate = istTimeStr > lateCutoff;
    const status = isLate ? "late" : "present";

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
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || "Check-in failed");
      }
      toast.success(`Checked in at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST${isLate ? " (Late Arrival)" : ""}`);
      reload();
    } catch (e: any) {
      toast.error(e.message || "Check-in failed");
    }
  };

  const checkOut = async () => {
    if (!user || !today) return;
    if (today.check_out) {
      toast.error("Check-out has already been recorded for today.");
      return;
    }

    const coIso = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30";
    const istTimeStr = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
    const workEnd = companySettings?.work_end_time || "18:30";
    const reqHours = Number(companySettings?.required_hours) || 8.0;

    let totalHours = 0;
    if (today.check_in) {
      const ciMs = new Date(today.check_in).getTime();
      const coMs = new Date(coIso).getTime();
      totalHours = (coMs - ciMs) / 3600000;
    }

    const isEarly = istTimeStr < workEnd || (totalHours > 0 && totalHours < reqHours);
    const newStatus = isEarly && today.status !== "half-day" ? "early_leave" : today.status || "present";

    try {
      const res = await fetch(`${API}/api/g/attendance?id=${today.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          check_out: coIso,
          status: newStatus,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || "Check-out failed");
      }
      if (isEarly) {
        toast.warning(`Checked out at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST (Early Leave recorded)`);
      } else {
        toast.success("Checked out successfully");
      }
      reload();
    } catch (e: any) {
      toast.error(e.message || "Check-out failed");
    }
  };

  return {
    today,
    companySettings,
    loading: isLoading,
    checkIn,
    checkOut,
    reload,
    todayOffInfo,
    isDateOffDay,
    holidays,
  };
}


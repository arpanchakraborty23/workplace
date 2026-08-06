import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Tables } from "@/integrations/supabase/types";
import { todayISO } from "./use-workplace";
import { toast } from "sonner";

export type AttendanceRow = Tables<"attendance">;

const LATE_HOUR = 10; // check-in after 10:00 local is flagged late

export function useAttendance() {
  const { user } = useAuth();
  const [today, setToday] = useState<AttendanceRow | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from("attendance")
      .select("*")
      .eq("user_id", user.id)
      .eq("work_date", todayISO())
      .maybeSingle();
    setToday(data);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const checkIn = async (workMode: string = "office") => {
    if (!user) return;
    const now = new Date();
    const status = now.getHours() >= LATE_HOUR ? "late" : "present";
    const { error } = await supabase.from("attendance").insert({
      user_id: user.id,
      work_date: todayISO(),
      check_in: now.toISOString(),
      status,
      work_mode: workMode,
    });
    if (error) toast.error(error.message);
    else toast.success(`Checked in at ${now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
    load();
  };

  const checkOut = async () => {
    if (!user || !today) return;
    const { error } = await supabase
      .from("attendance")
      .update({ check_out: new Date().toISOString() })
      .eq("id", today.id);
    if (error) toast.error(error.message);
    else toast.success("Checked out");
    load();
  };

  return { today, loading, checkIn, checkOut, reload: load };
}

export { LATE_HOUR };

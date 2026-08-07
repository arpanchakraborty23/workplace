import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export type Profile = Tables<"profiles">;

/** Directory of all employee profiles + a lookup map by user_id. */
export function useDirectory() {
  const [people, setPeople] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("profiles")
      .select("*")
      .order("full_name", { ascending: true });
    setPeople(data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const byId: Record<string, Profile> = Object.fromEntries(
    people.map((p) => [p.user_id, p])
  );

  const nameOf = (id?: string | null) =>
    (id && byId[id]?.full_name) || (id ? "Unknown" : "Unassigned");

  return { people, byId, nameOf, loading, reload: load };
}

export function initials(name?: string | null) {
  if (!name) return "U";
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export const TASK_STATUSES = ["todo", "in_progress", "blocked", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABELS: Record<string, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  blocked: "Blocked",
  done: "Done",
};

export const TASK_STATUS_COLORS: Record<string, string> = {
  todo: "hsl(var(--muted-foreground))",
  in_progress: "hsl(var(--info))",
  blocked: "hsl(var(--destructive))",
  done: "hsl(var(--success))",
};

export const TASK_TYPES = ["engineering", "design", "marketing", "sales", "hr", "operations"] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export const TASK_TYPE_LABELS: Record<string, string> = {
  engineering: "Engineering",
  design: "Design",
  marketing: "Marketing",
  sales: "Sales",
  hr: "HR / Admin",
  operations: "Operations",
};

export const TASK_TYPE_COLORS: Record<string, string> = {
  engineering: "hsl(var(--info))",
  design: "hsl(280, 60%, 55%)",
  marketing: "hsl(25, 95%, 53%)",
  sales: "hsl(142, 70%, 40%)",
  hr: "hsl(234, 55%, 60%)",
  operations: "hsl(38, 92%, 50%)",
};

export const PRIORITIES = ["low", "medium", "high"] as const;
export const PRIORITY_LABELS: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

export const LEAVE_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
};

export const todayISO = () => new Date().toISOString().slice(0, 10);

export function fmtTime(ts?: string | null) {
  if (!ts) return "--:--";
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function daysBetween(from: string, to: string) {
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}

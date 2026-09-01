import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiList, buildQuery } from "@/lib/api";
import type { Tables } from "@/lib/db-types";

export type Profile = Tables<"profiles">;

/** Directory of all employee profiles + a lookup map by user_id. Shared
 *  ["profiles"] query key means every consumer shares one cache entry that the
 *  realtime SSE bridge invalidates when a profile changes. */
export function useDirectory() {
  const queryClient = useQueryClient();
  const { data: people = [], isLoading } = useQuery<Profile[]>({
    queryKey: ["profiles"],
    queryFn: async () => {
      const data = await apiList<Profile>("profiles", buildQuery({ order: "full_name.asc" }));
      // Filter out blocked users — nobody should see them
      return (data || []).filter((p: any) => !p.is_blocked);
    },
    staleTime: 10 * 60 * 1000,
  });

  const load = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["profiles"], exact: false });
  }, [queryClient]);

  const byId: Record<string, Profile> = Object.fromEntries(
    people.map((p) => [p.user_id, p])
  );

  const nameOf = (id?: string | null) =>
    (id && byId[id]?.full_name) || (id ? "Unknown" : "Unassigned");

  return { people, byId, nameOf, loading: isLoading, reload: load };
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

export const TASK_STATUSES = ["todo", "in_progress", "in_review", "issue_found", "completed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABELS: Record<string, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  in_review: "In Review",
  issue_found: "Issue Found",
  completed: "Completed",
};

export const TASK_STATUS_COLORS: Record<string, string> = {
  todo: "hsl(var(--muted-foreground))",
  in_progress: "hsl(var(--info))",
  in_review: "hsl(38, 92%, 50%)",
  issue_found: "hsl(var(--destructive))",
  completed: "hsl(var(--success))",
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

export type ChipTone = "muted" | "primary" | "success" | "warning" | "destructive" | "info";

export const PRIORITY_TONE: Record<string, ChipTone> = {
  low: "muted",
  medium: "warning",
  high: "destructive",
};

export const PRIORITY_HEX: Record<string, string> = {
  low: "#8a919c",
  medium: "#e8850b",
  high: "#d13438",
};

export const STATUS_TONE: Record<string, ChipTone> = {
  todo: "muted",
  in_progress: "info",
  in_review: "warning",
  issue_found: "destructive",
  completed: "success",
};

export function isOverdue(due?: string | null) {
  if (!due) return false;
  return due < todayISO();
}

/** Whole days a due date is late (0 if not late). */
export function overdueDays(due?: string | null): number {
  if (!due) return 0;
  const diff = Math.floor((Date.now() - new Date(due + "T23:59:59").getTime()) / 86400000);
  return diff > 0 ? diff : 0;
}

/** Due-date styling helper for Planner-like badges: 'overdue' | 'today' | 'upcoming' | null. */
export function dueState(due?: string | null): "overdue" | "today" | null {
  if (!due) return null;
  const today = todayISO();
  if (due < today) return "overdue";
  if (due === today) return "today";
  return null;
}

export const LEAVE_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

export const todayISO = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export const nowIST = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30";

export function fmtTime(ts?: string | null) {
  if (!ts) return "--:--";
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export function daysBetween(from: string, to: string) {
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}

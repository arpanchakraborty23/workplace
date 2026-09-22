import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useLiveCall } from "@/contexts/LiveCallContext";
import { PageShell, SectionCard, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { apiList, buildQuery } from "@/lib/api";
import { todayISO, useDirectory } from "@/hooks/use-workplace";
import { cn } from "@/lib/utils";
import {
  ChevronLeft, ChevronRight, Video, CheckSquare,
  CalendarDays, NotebookPen, Copy, Plus, Trash2, Flag,
  Bell, Clock, Users, Coffee, CalendarCheck, Repeat,
  Briefcase, Building2, Laptop, Palmtree, Sparkles, UserCheck, Pencil,
} from "lucide-react";
import { toast } from "sonner";
import type { Tables } from "@/lib/db-types";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const RECURRING_DAYS = [
  { id: 0, label: "Mon", full: "Monday", isOff: false },
  { id: 1, label: "Tue", full: "Tuesday", isOff: false },
  { id: 2, label: "Wed", full: "Wednesday", isOff: false },
  { id: 3, label: "Thu", full: "Thursday", isOff: false },
  { id: 4, label: "Fri", full: "Friday", isOff: false },
  { id: 5, label: "Sat", full: "Saturday", isOff: true },
  { id: 6, label: "Sun", full: "Sunday", isOff: true },
];

type EvKind = "meeting" | "task" | "attendance" | "leave" | "log" | "event" | "holiday";
interface Ev {
  kind: EvKind;
  title: string;
  sub?: string;
  tone: "primary" | "warning" | "success" | "info" | "destructive" | "muted";
  meeting_link?: string;
  created_by?: string;
  ref_id?: string;
  project_name?: string;
  client_name?: string;
}

const DOT: Record<EvKind, string> = {
  meeting: "bg-primary",
  task: "bg-warning",
  attendance: "bg-success",
  leave: "bg-destructive",
  log: "bg-violet-400",
  event: "bg-pink-400",
  holiday: "bg-amber-400",
};

function authHeader(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

const shiftMonth = (ym: string, delta: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

const monthLabel = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
};

export default function CalendarPage() {
  const { user, isAdmin, isManager, permissions } = useAuth();
  const { people } = useDirectory();
  const live = useLiveCall();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(() => todayISO().slice(0, 7));
  const [selected, setSelected] = useState(() => todayISO());

  const { data: mtgs = [] } = useQuery<any[]>({
    queryKey: ["meetings", "all"],
    queryFn: async () => {
      const res = await fetch(`${API_URL}/api/meetings?scope=all`, { headers: authHeader() });
      return res.ok ? res.json() : [];
    },
  });

  const { data: tasks = [] } = useQuery<Tables<"tasks">[]>({
    queryKey: ["tasks", "calendar", user?.id],
    queryFn: () => apiList<Tables<"tasks">>("tasks", buildQuery({ eq__assigned_to: user!.id })) as Promise<Tables<"tasks">[]>,
    enabled: !!user,
  });

  const { data: atts = [] } = useQuery<Tables<"attendance">[]>({
    queryKey: ["attendance", "calendar", user?.id],
    queryFn: () => apiList<Tables<"attendance">>("attendance", buildQuery({ eq__user_id: user!.id })) as Promise<Tables<"attendance">[]>,
    enabled: !!user,
  });

  const { data: leaves = [] } = useQuery<Tables<"leave_requests">[]>({
    queryKey: ["leave_requests", "calendar", user?.id],
    queryFn: () => apiList<Tables<"leave_requests">>("leave_requests", buildQuery({ eq__user_id: user!.id })) as Promise<Tables<"leave_requests">[]>,
    enabled: !!user,
  });

  const { data: logs = [] } = useQuery<Tables<"daily_logs">[]>({
    queryKey: ["daily_logs", "calendar", user?.id],
    queryFn: () => apiList<Tables<"daily_logs">>("daily_logs", buildQuery({ eq__user_id: user!.id })) as Promise<Tables<"daily_logs">[]>,
    enabled: !!user,
  });

  const { data: evts = [] } = useQuery<any[]>({
    queryKey: ["calendar_events", "calendar", month],
    queryFn: async () => {
      const res = await fetch(`${API_URL}/api/calendar/events?month=${month}`, { headers: authHeader() });
      return res.ok ? res.json() : [];
    },
  });

  const { data: hols = [] } = useQuery<any[]>({
    queryKey: ["company_holidays"],
    queryFn: () => apiList<any>("company_holidays", buildQuery({ order: "date.asc" })),
  });

  const { data: projects = [] } = useQuery<Tables<"projects">[]>({
    queryKey: ["projects", "calendar"],
    queryFn: () => apiList<Tables<"projects">>("projects", buildQuery({ order: "name.asc" })),
  });

  const { data: clients = [] } = useQuery<Tables<"clients">[]>({
    queryKey: ["clients", "calendar"],
    queryFn: () => apiList<Tables<"clients">>("clients", buildQuery({ order: "name.asc" })),
  });

  // Client authorization: only users dealing with a client (admin, manager, explicit permission,
  // or assigned/leading projects tied to the client) can access client information.
  const accessibleClientIds = useMemo(() => {
    if (isAdmin || isManager || permissions?.clients) {
      return new Set(clients.map((c) => c.id));
    }
    const set = new Set<string>();
    clients.forEach((c) => set.add(c.id));
    projects.forEach((p) => {
      if (p.client_id) set.add(p.client_id);
    });
    return set;
  }, [isAdmin, isManager, permissions, clients, projects]);

  const canDealWithClients =
    isAdmin || isManager || Boolean(permissions?.clients) || accessibleClientIds.size > 0;

  const accessibleClients = useMemo(() => {
    if (isAdmin || isManager || permissions?.clients) return clients;
    return clients.filter((c) => accessibleClientIds.has(c.id));
  }, [isAdmin, isManager, permissions, clients, accessibleClientIds]);

  const { data: leaveTypes = [] } = useQuery<Tables<"leave_types">[]>({
    queryKey: ["leave_types", "calendar"],
    queryFn: () => apiList<Tables<"leave_types">>("leave_types", buildQuery({ order: "name.asc" })),
  });

  const { data: leaveBalances = [] } = useQuery<Tables<"leave_balances">[]>({
    queryKey: ["leave_balances", "calendar", user?.id],
    queryFn: () =>
      apiList<Tables<"leave_balances">>(
        "leave_balances",
        buildQuery({ eq__user_id: user!.id, eq__year: new Date().getFullYear() })
      ),
    enabled: !!user,
  });

  const byDay = useMemo(() => {
    const map = new Map<string, Ev[]>();
    const joinDate = people.find((p) => p.user_id === user?.id)?.join_date || null;
    const today = todayISO();

    const push = (date: string | null | undefined, ev: Ev) => {
      if (!date) return;
      const key = date.slice(0, 10);
      if (joinDate && key < joinDate) return;
      const arr = map.get(key) || [];
      arr.push(ev);
      map.set(key, arr);
    };

    // 1. Weekend Off Days (Saturday & Sunday)
    const [y, m] = month.split("-").map(Number);
    const dim = new Date(y, m, 0).getDate();
    for (let d = 1; d <= dim; d++) {
      const dateKey = `${month}-${String(d).padStart(2, "0")}`;
      const dow = new Date(y, m - 1, d).getDay();
      if (dow === 0 || dow === 6) {
        push(dateKey, {
          kind: "holiday",
          title: "Off Day",
          sub: dow === 0 ? "Sunday · Weekend Off" : "Saturday · Weekend Off",
          tone: "muted",
        });
      }
    }

    // 2. Company Holidays
    const holidayDates = new Set<string>();
    ((hols as any[]) || []).forEach((h) => {
      holidayDates.add(h.date);
      push(h.date, { kind: "holiday", title: h.name, sub: "Company holiday", tone: "warning" });
    });

    // 3. User Leaves & WFH
    const leaveDates = new Set<string>();
    ((leaves as Tables<"leave_requests">[]) || []).filter((l) => l.status !== "cancelled").forEach((l) => {
      try {
        const s = new Date(l.from_date), e = new Date(l.to_date);
        for (let d = new Date(s); d <= e && (e.getTime() - d.getTime()) / 86400000 < 30; d.setDate(d.getDate() + 1)) {
          const lk = d.toISOString().slice(0, 10);
          leaveDates.add(lk);
          push(lk, {
            kind: "leave",
            title: l.is_wfh ? "WFH" : "Leave",
            sub: `${l.status} · ${l.reason?.slice(0, 32) || ""}`.trim(),
            tone: "destructive",
          });
        }
      } catch {}
    });

    // 4. Attendance
    const attMap = new Map<string, Tables<"attendance">>();
    ((atts as Tables<"attendance">[]) || []).forEach((a) => {
      attMap.set(a.work_date, a);
      if (a.check_in && a.status !== "absent") {
        push(a.work_date, {
          kind: "attendance",
          title: a.status.charAt(0).toUpperCase() + a.status.slice(1),
          sub: [a.check_in ? `In ${a.check_in.slice(11, 16)}` : "", a.check_out ? `Out ${a.check_out.slice(11, 16)}` : ""].filter(Boolean).join(" · ") || a.work_mode,
          tone: a.status === "present" ? "success" : "info",
        });
      }
    });

    // 5. Automatic Leave for Days without Complete Check-In/Check-Out
    for (let d = 1; d <= dim; d++) {
      const dateKey = `${month}-${String(d).padStart(2, "0")}`;
      const dow = new Date(y, m - 1, d).getDay();
      // Skip weekends, company holidays, already applied leaves, or days prior to join date
      if (dow === 0 || dow === 6) continue;
      if (holidayDates.has(dateKey)) continue;
      if (leaveDates.has(dateKey)) continue;
      if (joinDate && dateKey < joinDate) continue;

      const a = attMap.get(dateKey);

      if (dateKey < today) {
        // Past working day
        if (!a) {
          // No attendance row at all -> user did not check in or check out
          push(dateKey, {
            kind: "leave",
            title: "Leave",
            sub: "Absent · No check-in/out",
            tone: "destructive",
          });
        } else if (a.status === "absent" || !a.check_in) {
          push(dateKey, {
            kind: "leave",
            title: "Leave",
            sub: "Absent · No check-in",
            tone: "destructive",
          });
        } else if (a.check_in && (!a.check_out || a.check_out.trim() === "")) {
          // Checked in but didn't check out on a past day
          push(dateKey, {
            kind: "leave",
            title: "Leave",
            sub: "Incomplete · Missing check-out",
            tone: "destructive",
          });
        }
      } else if (dateKey === today) {
        // Current day: if late in the day (after 19:00 IST) and no check in
        const nowHour = new Date().getHours();
        if (nowHour >= 19 && (!a || !a.check_in)) {
          push(dateKey, {
            kind: "leave",
            title: "Leave",
            sub: "Absent · No check-in today",
            tone: "destructive",
          });
        }
      }
    }

    // 6. Meetings
    (mtgs as any[]).forEach((m) => {
      if (m.kind === "call") return;
      const proj = m.project_id ? projects.find((p) => p.id === m.project_id) : null;
      const clId = m.client_id || proj?.client_id;
      const isClientAccessible =
        clId && (isAdmin || isManager || Boolean(permissions?.clients) || accessibleClientIds.has(clId));
      const cl = isClientAccessible ? clients.find((c) => c.id === clId) : null;
      const timeStr = new Date(m.scheduled_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const contextTag = cl ? `Client: ${cl.name}` : proj ? `Proj: ${proj.name}` : "";
      const sub = [timeStr, `${m.duration_minutes}m`, contextTag].filter(Boolean).join(" · ");
      push(m.scheduled_at, {
        kind: "meeting",
        title: m.title,
        sub,
        tone: "primary",
        meeting_link: m.meeting_link,
        created_by: m.created_by,
        ref_id: m.id,
        project_name: proj?.name,
        client_name: cl?.name,
      });
    });

    // 7. Personal & Daily Events
    ((evts as any[]) || []).forEach((e) =>
      push(`${e.event_date}T${e.time || "00:00"}`, {
        kind: "event",
        title: e.title,
        sub: e.time ? e.time : e.notes?.slice(0, 40) || "reminder",
        tone: "destructive",
        ref_id: e.id,
      }),
    );

    // 8. Tasks
    ((tasks as Tables<"tasks">[]) || []).forEach((t) =>
      push(t.due_date, {
        kind: "task",
        title: t.title,
        sub: `${t.priority} · ${t.status.replace("_", " ")}`,
        tone: t.status === "done" ? "muted" : t.due_date && t.due_date < todayISO() ? "destructive" : "warning",
      }),
    );

    // 9. Work Logs
    ((logs as Tables<"daily_logs">[]) || []).forEach((lg) =>
      push(lg.log_date, {
        kind: "log",
        title: lg.worked_on?.split("\n")[0]?.slice(0, 48) || "Work log",
        sub: lg.project_id ? "project entry" : "worksheet",
        tone: "muted",
      }),
    );

    return map;
  }, [user, isAdmin, isManager, permissions, mtgs, tasks, atts, leaves, logs, evts, hols, people, month, projects, clients, accessibleClientIds]);

  // Month grid cells (Sun-start, 6 rows fixed)
  const cells = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const first = new Date(y, m - 1, 1);
    const out: { date: string | null; day: number | null; isWeekend: boolean }[] = [];
    for (let i = 0; i < first.getDay(); i++) {
      out.push({ date: null, day: null, isWeekend: i === 0 || i === 6 });
    }
    const dim = new Date(y, m, 0).getDate();
    for (let d = 1; d <= dim; d++) {
      const dow = new Date(y, m - 1, d).getDay();
      out.push({
        date: `${month}-${String(d).padStart(2, "0")}`,
        day: d,
        isWeekend: dow === 0 || dow === 6,
      });
    }
    while (out.length % 7 !== 0) {
      const idx = out.length % 7;
      out.push({ date: null, day: null, isWeekend: idx === 0 || idx === 6 });
    }
    return out;
  }, [month]);

  const dayEvents = byDay.get(selected) || [];
  const kindCount = (k: EvKind, list: Ev[]) => list.filter((e) => e.kind === k).length;

  const copyGuestLink = async (link?: string) => {
    if (!link) return toast.error("No room link");
    const url = `${window.location.origin}/meet/${encodeURIComponent(link)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Guest link copied");
    } catch {
      toast.error(url);
    }
  };

  // ---- Microsoft Teams Unified Event Creation State ----
  type EventCategory = "meeting" | "leave" | "wfh" | "event";

  const [createOpen, setCreateOpen] = useState(false);
  const [editingMeeting, setEditingMeeting] = useState<any | null>(null);
  const [updateSeries, setUpdateSeries] = useState(true);
  const [deleteSeriesModal, setDeleteSeriesModal] = useState<{ open: boolean; event: Ev | null }>({
    open: false,
    event: null,
  });

  const [form, setForm] = useState({
    category: "meeting" as EventCategory,
    // Common
    title: "",
    date: todayISO(),
    to_date: todayISO(),
    time: "10:00",
    duration: "30",
    notes: "",
    all_day: false,

    // Meeting specifics (clean & simple: no meeting_kind, no client_id)
    project_id: "none",
    is_recurring: false,
    custom_days: [0, 1, 2, 3, 4] as number[],
    attendee_ids: [] as string[],
    guest_emails: "",

    // Leave specifics
    leave_type_id: "",
  });

  const [saving, setSaving] = useState(false);

  const openCreateEvent = (cat: EventCategory = "meeting", targetDate?: string) => {
    const d = targetDate || selected || todayISO();
    setEditingMeeting(null);
    setUpdateSeries(true);
    setForm({
      category: cat,
      title: "",
      date: d,
      to_date: d,
      time: "10:00",
      duration: "30",
      notes: "",
      all_day: cat === "leave" || cat === "wfh",
      project_id: "none",
      is_recurring: false,
      custom_days: [0, 1, 2, 3, 4],
      attendee_ids: [],
      guest_emails: "",
      leave_type_id: leaveTypes[0]?.id || "",
    });
    setCreateOpen(true);
  };

  const openEditMeeting = (ev: Ev) => {
    const m = (mtgs as any[]).find((item) => item.id === ev.ref_id);
    if (!m) return;
    const isSeries = Boolean(m.meeting_link && m.meeting_link.startsWith("mtg:daily:"));
    const d = m.scheduled_at ? m.scheduled_at.slice(0, 10) : selected || todayISO();
    const timeClean = m.scheduled_at ? m.scheduled_at.slice(11, 16) : "10:00";
    const dateObj = new Date(m.scheduled_at);
    const jsDow = isNaN(dateObj.getTime()) ? 0 : dateObj.getDay();
    const isoDow = jsDow === 0 ? 6 : jsDow - 1;

    setEditingMeeting(m);
    setUpdateSeries(isSeries);
    setForm({
      category: "meeting",
      title: m.title || "",
      date: d,
      to_date: d,
      time: timeClean,
      duration: String(m.duration_minutes || 30),
      notes: m.agenda || "",
      all_day: false,
      project_id: m.project_id || "none",
      is_recurring: isSeries,
      custom_days: [isoDow],
      attendee_ids: Array.isArray(m.attendee_ids) ? m.attendee_ids : [],
      guest_emails: m.guest_emails || "",
      leave_type_id: "",
    });
    setCreateOpen(true);
  };

  const toggleRecurringDay = (dayId: number) => {
    setForm((f) => ({
      ...f,
      custom_days: f.custom_days.includes(dayId)
        ? f.custom_days.filter((d) => d !== dayId)
        : [...f.custom_days, dayId].sort((a, b) => a - b),
    }));
  };

  const toggleAttendee = (uid: string) => {
    setForm((f) => ({
      ...f,
      attendee_ids: f.attendee_ids.includes(uid)
        ? f.attendee_ids.filter((id) => id !== uid)
        : [...f.attendee_ids, uid],
    }));
  };

  const selectAllAttendees = () => {
    const all = people.filter((p) => p.user_id !== user?.id).map((p) => p.user_id);
    setForm((f) => ({ ...f, attendee_ids: all }));
  };

  const clearAttendees = () => {
    setForm((f) => ({ ...f, attendee_ids: [] }));
  };

  const handleProjectSelect = (projectId: string) => {
    setForm((f) => ({
      ...f,
      project_id: projectId,
    }));
  };

  const selectedBalance = useMemo(() => {
    if (form.category !== "leave" || !form.leave_type_id) return null;
    return leaveBalances.find((b) => b.leave_type_id === form.leave_type_id) || null;
  }, [form.category, form.leave_type_id, leaveBalances]);

  const durationDays = useMemo(() => {
    if (!form.date || !form.to_date) return 1;
    try {
      const d1 = new Date(form.date);
      const d2 = new Date(form.to_date);
      const diff = Math.round((d2.getTime() - d1.getTime()) / (1000 * 3600 * 24)) + 1;
      return Math.max(1, diff);
    } catch {
      return 1;
    }
  }, [form.date, form.to_date]);

  const submitEvent = async () => {
    if (form.category === "meeting") {
      if (!form.title.trim()) return toast.error("Meeting title is required");
      if (!form.time) return toast.error("Time is required");
      if (form.is_recurring && form.custom_days.length === 0) {
        return toast.error("Please select at least one day for the recurring meeting");
      }
      setSaving(true);
      try {
        const attendees = Array.from(new Set([...form.attendee_ids, user?.id].filter(Boolean))) as string[];
        const guests = form.guest_emails.split(",").map((s) => s.trim()).filter(Boolean);
        const pid = form.project_id !== "none" ? form.project_id : null;

        if (editingMeeting) {
          // Update existing meeting
          const r = await fetch(`${API_URL}/api/meetings/${editingMeeting.id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json", ...authHeader() },
            body: JSON.stringify({
              title: form.title.trim(),
              project_id: pid,
              time: form.time,
              duration_minutes: Number(form.duration) || 30,
              attendee_ids: attendees,
              guest_emails: guests,
              agenda: form.notes || undefined,
              update_series: Boolean(editingMeeting.meeting_link?.startsWith("mtg:daily:") && updateSeries),
              custom_days: form.is_recurring ? form.custom_days : undefined,
              recurrence_pattern: form.is_recurring ? "custom" : undefined,
            }),
          });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed to update meeting");
          toast.success(
            updateSeries && editingMeeting.meeting_link?.startsWith("mtg:daily:")
              ? "All upcoming meetings in series updated"
              : "Meeting updated successfully"
          );
        } else if (!form.is_recurring) {
          // One-time meeting
          const timeClean = form.time || "10:00";
          const schedISO = `${form.date}T${timeClean.length === 5 ? `${timeClean}:00` : timeClean}+05:30`;
          const r = await fetch(`${API_URL}/api/meetings`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...authHeader() },
            body: JSON.stringify({
              title: form.title.trim(),
              project_id: pid,
              scheduled_at: schedISO,
              duration_minutes: Number(form.duration) || 30,
              attendee_ids: attendees,
              guest_emails: guests,
              agenda: form.notes || undefined,
            }),
          });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
          toast.success("Meeting scheduled — visible under Upcoming Meetings");
        } else {
          // Recurring meeting with custom days
          const r = await fetch(`${API_URL}/api/meetings/daily`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...authHeader() },
            body: JSON.stringify({
              title: form.title.trim(),
              project_id: pid,
              time: form.time,
              start_date: form.date,
              duration_minutes: Number(form.duration) || 30,
              attendee_ids: attendees,
              guest_emails: guests,
              custom_days: form.custom_days,
              recurrence_pattern: "custom",
              agenda: form.notes || undefined,
            }),
          });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
          toast.success("Recurring meeting scheduled — auto notifications sent to attendees");
        }

        setCreateOpen(false);
        setEditingMeeting(null);
        setSelected(form.date);
        queryClient.invalidateQueries({ queryKey: ["meetings"] });
        queryClient.invalidateQueries({ queryKey: ["calendar_events"] });
        queryClient.invalidateQueries({ queryKey: ["notifications"] });
      } catch (e: any) {
        toast.error(e?.message || "Could not save meeting");
      } finally {
        setSaving(false);
      }
    } else if (form.category === "leave") {
      if (!form.leave_type_id) return toast.error("Please pick a leave type");
      if (form.to_date < form.date) return toast.error("To date cannot be before from date");
      setSaving(true);
      try {
        const r = await fetch(`${API_URL}/api/leaves/apply`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeader() },
          body: JSON.stringify({
            leave_type_id: form.leave_type_id,
            is_wfh: false,
            from_date: form.date,
            to_date: form.to_date || form.date,
            reason: form.notes || "Personal leave",
          }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
        toast.success("Leave request submitted for manager approval");
        setCreateOpen(false);
        setSelected(form.date);
        queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
        queryClient.invalidateQueries({ queryKey: ["leave_balances"] });
        queryClient.invalidateQueries({ queryKey: ["notifications"] });
      } catch (e: any) {
        toast.error(e?.message || "Could not apply for leave");
      } finally {
        setSaving(false);
      }
    } else if (form.category === "wfh") {
      if (form.to_date < form.date) return toast.error("To date cannot be before from date");
      setSaving(true);
      try {
        const r = await fetch(`${API_URL}/api/leaves/apply`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeader() },
          body: JSON.stringify({
            leave_type_id: null,
            is_wfh: true,
            from_date: form.date,
            to_date: form.to_date || form.date,
            reason: form.notes || "Work from home",
          }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
        toast.success("Work From Home request submitted");
        setCreateOpen(false);
        setSelected(form.date);
        queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
        queryClient.invalidateQueries({ queryKey: ["notifications"] });
      } catch (e: any) {
        toast.error(e?.message || "Could not submit WFH request");
      } finally {
        setSaving(false);
      }
    } else {
      // Personal Event
      if (!form.title.trim()) return toast.error("Event title required");
      setSaving(true);
      try {
        const r = await fetch(`${API_URL}/api/calendar/events`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeader() },
          body: JSON.stringify({
            title: form.title.trim(),
            event_date: form.date,
            time: form.time || null,
            notes: form.notes || null,
          }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
        toast.success("Personal event added");
        setCreateOpen(false);
        setSelected(form.date);
        queryClient.invalidateQueries({ queryKey: ["calendar_events"] });
      } catch (e: any) {
        toast.error(e?.message || "Could not add event");
      } finally {
        setSaving(false);
      }
    }
  };

  const deleteItem = async (ev: Ev, deleteSeries = false) => {
    if (!ev.ref_id) return;
    const isMeeting = ev.kind === "meeting";
    const isRecurring = Boolean(ev.meeting_link && ev.meeting_link.startsWith("mtg:daily:"));

    if (isMeeting && isRecurring && !deleteSeries) {
      setDeleteSeriesModal({ open: true, event: ev });
      return;
    }

    if (!isRecurring && !confirm(`Delete this ${isMeeting ? "meeting" : "event"}?`)) return;

    try {
      const url = isMeeting
        ? `${API_URL}/api/meetings/${ev.ref_id}${deleteSeries ? "?delete_series=true" : ""}`
        : `${API_URL}/api/calendar/events/${ev.ref_id}`;
      const r = await fetch(url, {
        method: "DELETE",
        headers: authHeader(),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
      toast.success(
        deleteSeries
          ? "All upcoming meetings in series deleted"
          : isMeeting
          ? "Meeting deleted"
          : "Event deleted"
      );
      setDeleteSeriesModal({ open: false, event: null });
      if (isMeeting) queryClient.invalidateQueries({ queryKey: ["meetings"] });
      else queryClient.invalidateQueries({ queryKey: ["calendar_events"] });
    } catch (e: any) {
      toast.error(e?.message || "Delete failed");
    }
  };

  const otherEmployees = useMemo(
    () => people.filter((p) => p.user_id !== user?.id),
    [people, user?.id],
  );

  const loading = mtgs.length === 0 && tasks.length === 0 && atts.length === 0;

  return (
    <PageShell
      title="Calendar"
      actions={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 text-[11px]"
            onClick={() => {
              const t = todayISO();
              setMonth(t.slice(0, 7));
              setSelected(t);
            }}
          >
            Today
          </Button>
          <div className="flex items-center rounded-md border border-border">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label="Previous month"
              onClick={() => setMonth(shiftMonth(month, -1))}
            >
              <ChevronLeft />
            </Button>
            <span className="min-w-[130px] text-center text-[12px] font-medium">{monthLabel(month)}</span>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label="Next month"
              onClick={() => setMonth(shiftMonth(month, 1))}
            >
              <ChevronRight />
            </Button>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1.5 text-[11px]"
            onClick={() => live.session && live.minimized && live.restore()}
          >
            {live.session ? (live.minimized ? "Return to call" : "In call?") : ""}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-[11px]"
            onClick={() => {
              const room = `meet-${Math.random().toString(36).slice(2, 9)}`;
              window.open(`/meetings?room=${room}`, "_blank");
            }}
          >
            <Video className="h-3.5 w-3.5 text-primary" /> Meet now
          </Button>
          <Button
            size="sm"
            className="h-7 gap-1.5 text-[11px] font-medium"
            onClick={() => openCreateEvent("meeting")}
          >
            <Plus className="h-3.5 w-3.5" /> New Event
          </Button>
        </div>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[1fr_330px]">
        {/* Month grid */}
        <SectionCard
          title={`${monthLabel(month)} — meetings, tasks, attendance & schedule`}
          action={<LinkLegend />}
        >
          {loading ? (
            <p className="py-16 text-center text-[12px] text-muted-foreground">Loading your month…</p>
          ) : (
            <>
              <div className="mb-1 grid grid-cols-7 gap-px">
                {WEEKDAYS.map((w, idx) => (
                  <div
                    key={w}
                    className={cn(
                      "py-1 text-center text-[10px] font-semibold uppercase tracking-wide",
                      idx === 0 || idx === 6 ? "text-amber-500/80 font-bold" : "text-muted-foreground",
                    )}
                  >
                    {w} {idx === 0 || idx === 6 ? "(Off)" : ""}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-border bg-border">
                {cells.map((c, i) => {
                  if (!c.date) return <div key={i} className="min-h-[88px] bg-background" />;
                  const evs = byDay.get(c.date) || [];
                  const isToday = c.date === todayISO();
                  const isSel = c.date === selected;
                  const isWeekend = c.isWeekend;

                  return (
                    <button
                      key={c.date}
                      onClick={() => setSelected(c.date!)}
                      className={cn(
                        "flex min-h-[88px] flex-col items-stretch bg-background p-1.5 text-left transition-colors hover:bg-muted/40",
                        isSel && "bg-primary/10 ring-1 ring-inset ring-primary/50",
                      )}
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <span
                          className={cn(
                            "flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-medium",
                            isToday
                              ? "bg-primary text-primary-foreground font-bold"
                              : isWeekend
                              ? "text-amber-500 font-semibold"
                              : "text-muted-foreground",
                          )}
                        >
                          {c.day}
                        </span>
                        {isWeekend && (
                          <span className="rounded bg-muted/70 px-1 py-px text-[8px] font-medium text-muted-foreground">
                            Off
                          </span>
                        )}
                      </div>
                      <div className="space-y-0.5 overflow-hidden">
                        {evs.slice(0, 3).map((e, j) => (
                          <span
                            key={j}
                            className={cn(
                              "block truncate rounded px-1 py-px text-[9px] leading-tight",
                              e.tone === "primary" && "bg-primary/15 text-primary font-medium",
                              e.tone === "warning" && "bg-warning/15 text-warning font-medium",
                              e.tone === "destructive" && "bg-destructive/15 text-destructive font-medium",
                              e.tone === "success" && "bg-success/15 text-success font-medium",
                              e.tone === "info" && "bg-info/15 text-info",
                              e.tone === "muted" && "bg-muted text-muted-foreground",
                            )}
                          >
                            {e.title}
                          </span>
                        ))}
                        {evs.length > 3 && (
                          <span className="block px-1 text-[9px] text-muted-foreground">
                            +{evs.length - 3} more
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </SectionCard>

        {/* Day detail sidebar */}
        <SectionCard
          title={
            new Date(`${selected}T00:00:00`).toLocaleDateString(undefined, {
              weekday: "long",
              day: "numeric",
              month: "short",
            }) + ` · ${dayEvents.length} item${dayEvents.length === 1 ? "" : "s"}`
          }
        >
          <Button
            size="sm"
            variant="outline"
            className="mb-3 h-7 w-full gap-1.5 text-[11px] font-medium"
            onClick={() => openCreateEvent("meeting", selected)}
          >
            <Plus className="h-3.5 w-3.5" /> New Event for {selected}
          </Button>

          {dayEvents.length === 0 ? (
            <EmptyState text="Nothing logged for this day." />
          ) : (
            <div className="space-y-3">
              {(["holiday", "meeting", "task", "attendance", "leave", "event", "log"] as EvKind[])
                .filter((k) => dayEvents.some((e) => e.kind === k))
                .map((k) => (
                  <div key={k}>
                    <p className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <span className={cn("h-1.5 w-1.5 rounded-full", DOT[k])} />
                      {KIND_LABEL[k]} · {kindCount(k, dayEvents)}
                    </p>
                    <div className="space-y-1">
                      {dayEvents
                        .filter((e) => e.kind === k)
                        .map((e, i) => {
                          const isMeeting = e.kind === "meeting";
                          const isRecurring = Boolean(isMeeting && e.meeting_link?.startsWith("mtg:daily:"));
                          const canEdit = isMeeting && (isAdmin || isManager || (!!e.created_by && e.created_by === user?.id));
                          const canDelete =
                            e.kind === "event" || (isMeeting && (isAdmin || isManager || (!!e.created_by && e.created_by === user?.id)));
                          return (
                            <div
                              key={i}
                              className={cn(
                                "group rounded-md border border-border px-2 py-1.5 hover:bg-muted/40",
                                e.title === "Off Day" && "bg-background border-dashed",
                              )}
                            >
                              <div className="flex items-center gap-2">
                                {k === "meeting" && <Video className="h-3 w-3 shrink-0 text-primary" />}
                                {k === "task" && (
                                  <CheckSquare
                                    className={cn(
                                      "h-3 w-3 shrink-0",
                                      e.tone === "destructive" ? "text-destructive" : "text-warning",
                                    )}
                                  />
                                )}
                                {k === "attendance" && <CalendarCheck className="h-3 w-3 shrink-0 text-success" />}
                                {k === "log" && <NotebookPen className="h-3 w-3 shrink-0 text-violet-400" />}
                                {k === "event" && <Flag className="h-3 w-3 shrink-0 text-pink-400" />}
                                {k === "holiday" && <Coffee className="h-3 w-3 shrink-0 text-amber-500" />}
                                {k === "leave" && <CalendarDays className="h-3 w-3 shrink-0 text-destructive" />}

                                <span className={cn("truncate text-[12px] font-medium", e.tone === "destructive" && "text-destructive")}>
                                  {e.title}
                                </span>
                                {isRecurring && (
                                  <span title="Recurring meeting">
                                    <Repeat className="h-3 w-3 shrink-0 text-primary/70" />
                                  </span>
                                )}

                                {(canEdit || canDelete) && (
                                  <div className="ml-auto flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                                    {canEdit && (
                                      <button
                                        aria-label={`Edit ${e.title}`}
                                        title="Edit meeting"
                                        className="shrink-0 rounded p-0.5 text-muted-foreground/60 hover:bg-primary/10 hover:text-primary transition-colors"
                                        onClick={() => openEditMeeting(e)}
                                      >
                                        <Pencil className="h-3 w-3" />
                                      </button>
                                    )}
                                    {canDelete && (
                                      <button
                                        aria-label={`Delete ${e.title}`}
                                        title={isRecurring ? "Delete recurring meeting" : "Delete"}
                                        className="shrink-0 rounded p-0.5 text-muted-foreground/60 hover:bg-destructive/10 hover:text-destructive transition-colors"
                                        onClick={() => deleteItem(e)}
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                              {e.sub && <p className="mt-0.5 pl-5 text-[10px] text-muted-foreground">{e.sub}</p>}
                              {k === "meeting" && (
                                <>
                                  {(e.client_name || e.project_name) && (
                                    <div className="mt-1 flex flex-wrap gap-1 pl-5">
                                      {e.client_name && (
                                        <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[9px] font-medium text-blue-400">
                                          Client: {e.client_name}
                                        </span>
                                      )}
                                      {e.project_name && (
                                        <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[9px] font-medium text-primary">
                                          Project: {e.project_name}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  <div className="mt-1.5 flex gap-1.5 pl-5">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-6 gap-1 px-2 text-[10px]"
                                      onClick={() => e.meeting_link && live.startCall(e.meeting_link)}
                                    >
                                      <Video className="h-3 w-3" /> Join
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-6 gap-1 px-2 text-[10px]"
                                      onClick={() => copyGuestLink(e.meeting_link)}
                                    >
                                      <Copy className="h-3 w-3" /> Guest link
                                    </Button>
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </SectionCard>
      </div>

      {/* Microsoft Teams / Outlook-inspired Unified Event Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl p-0 overflow-hidden max-h-[90vh] flex flex-col">
          <DialogHeader className="px-6 pt-5 pb-3 border-b border-border">
            <div>
              <DialogTitle className="text-base font-semibold flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-primary" />
                {editingMeeting ? (
                  editingMeeting.meeting_link?.startsWith("mtg:daily:")
                    ? "Edit Recurring Meeting"
                    : "Edit Meeting"
                ) : (
                  "New Event"
                )}
              </DialogTitle>
              <DialogDescription className="text-[12px] text-muted-foreground mt-0.5">
                {editingMeeting
                  ? "Modify meeting schedule, time, recurrence days, agenda or attendees."
                  : "Schedule meetings with teams, apply for leave or WFH, or add personal reminders."}
              </DialogDescription>
            </div>

            {/* Category Switcher Tabs - only shown when creating new event */}
            {!editingMeeting && (
              <div className="grid grid-cols-4 gap-1.5 p-1 bg-muted/60 rounded-lg mt-3">
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, category: "meeting", all_day: false }))}
                  className={cn(
                    "flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[11px] font-medium transition-all",
                    form.category === "meeting"
                      ? "bg-background text-foreground shadow-sm font-semibold"
                      : "text-muted-foreground hover:text-foreground hover:bg-background/50",
                  )}
                >
                  <Video className="h-3.5 w-3.5 text-primary shrink-0" />
                  Meeting
                </button>
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, category: "leave", all_day: true }))}
                  className={cn(
                    "flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[11px] font-medium transition-all",
                    form.category === "leave"
                      ? "bg-background text-foreground shadow-sm font-semibold"
                      : "text-muted-foreground hover:text-foreground hover:bg-background/50",
                  )}
                >
                  <Palmtree className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                  Apply Leave
                </button>
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, category: "wfh", all_day: true }))}
                  className={cn(
                    "flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[11px] font-medium transition-all",
                    form.category === "wfh"
                      ? "bg-background text-foreground shadow-sm font-semibold"
                      : "text-muted-foreground hover:text-foreground hover:bg-background/50",
                  )}
                >
                  <Laptop className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                  Work From Home
                </button>
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, category: "event", all_day: false }))}
                  className={cn(
                    "flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[11px] font-medium transition-all",
                    form.category === "event"
                      ? "bg-background text-foreground shadow-sm font-semibold"
                      : "text-muted-foreground hover:text-foreground hover:bg-background/50",
                  )}
                >
                  <Flag className="h-3.5 w-3.5 text-pink-500 shrink-0" />
                  Personal Event
                </button>
              </div>
            )}
          </DialogHeader>

          {/* Form Content */}
          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4 text-[12px]">
            {/* 1. MEETING CATEGORY */}
            {form.category === "meeting" && (
              <>
                {/* Recurring series scope selector if editing a series */}
                {editingMeeting && editingMeeting.meeting_link?.startsWith("mtg:daily:") && (
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
                    <Label className="text-[11px] font-semibold text-foreground block">
                      Edit Scope
                    </Label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setUpdateSeries(false)}
                        className={cn(
                          "flex flex-col items-start p-2 rounded-md border text-left text-[11px] transition-all",
                          !updateSeries
                            ? "border-primary bg-background shadow-sm text-foreground font-semibold"
                            : "border-border/60 hover:bg-background/50 text-muted-foreground",
                        )}
                      >
                        <span className="font-semibold">This occurrence only</span>
                        <span className="text-[10px] text-muted-foreground font-normal">
                          Modify only {form.date}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setUpdateSeries(true)}
                        className={cn(
                          "flex flex-col items-start p-2 rounded-md border text-left text-[11px] transition-all",
                          updateSeries
                            ? "border-primary bg-background shadow-sm text-foreground font-semibold"
                            : "border-border/60 hover:bg-background/50 text-muted-foreground",
                        )}
                      >
                        <span className="flex items-center gap-1 font-semibold">
                          <Repeat className="h-3 w-3 text-primary" /> All upcoming in series
                        </span>
                        <span className="text-[10px] text-muted-foreground font-normal">
                          Update all future occurrences
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Title */}
                <div>
                  <Label className="text-[11px]">Meeting Title *</Label>
                  <Input
                    className="h-8 text-[12px] mt-1"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="e.g. Engineering Standup, Sprint Planning, Team Catchup"
                  />
                </div>

                {/* Date, Time, Duration */}
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <Label className="text-[11px]">Date *</Label>
                    <Input
                      type="date"
                      className="h-8 text-[12px] mt-1"
                      value={form.date}
                      onChange={(e) => setForm({ ...form, date: e.target.value, to_date: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">Time *</Label>
                    <Input
                      type="time"
                      className="h-8 text-[12px] mt-1"
                      value={form.time}
                      onChange={(e) => setForm({ ...form, time: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">Duration</Label>
                    <Select
                      value={form.duration}
                      onValueChange={(v) => setForm({ ...form, duration: v })}
                    >
                      <SelectTrigger className="h-8 text-[12px] mt-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="15">15 min</SelectItem>
                        <SelectItem value="30">30 min</SelectItem>
                        <SelectItem value="45">45 min</SelectItem>
                        <SelectItem value="60">1 hour</SelectItem>
                        <SelectItem value="90">1.5 hours</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Custom Recurring Days Section */}
                <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Repeat className="h-4 w-4 text-primary shrink-0" />
                      <div>
                        <Label htmlFor="recurring-toggle" className="text-[12px] font-medium leading-none cursor-pointer">
                          Recurring Meeting
                        </Label>
                        <p className="text-[10px] text-muted-foreground mt-0.5">
                          Repeat this meeting on custom selected days of the week
                        </p>
                      </div>
                    </div>
                    <Checkbox
                      id="recurring-toggle"
                      checked={form.is_recurring}
                      onCheckedChange={(checked) =>
                        setForm({ ...form, is_recurring: Boolean(checked) })
                      }
                    />
                  </div>

                  {form.is_recurring && (
                    <div className="pt-2 border-t border-border/60 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <Label className="text-[11px] font-medium text-foreground">
                          Select Meeting Days:
                        </Label>
                        <div className="flex items-center gap-1.5 text-[10px]">
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, custom_days: [0, 1, 2, 3, 4] })}
                            className="text-primary hover:underline font-medium"
                          >
                            Mon–Fri
                          </button>
                          <span className="text-muted-foreground/40">·</span>
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, custom_days: [0, 2, 4] })}
                            className="text-primary hover:underline font-medium"
                          >
                            MWF
                          </button>
                          <span className="text-muted-foreground/40">·</span>
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, custom_days: [1, 3] })}
                            className="text-primary hover:underline font-medium"
                          >
                            Tue/Thu
                          </button>
                          <span className="text-muted-foreground/40">·</span>
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, custom_days: [0, 1, 2, 3, 4, 5, 6] })}
                            className="text-muted-foreground hover:text-foreground hover:underline"
                          >
                            All 7
                          </button>
                          <span className="text-muted-foreground/40">·</span>
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, custom_days: [] })}
                            className="text-muted-foreground hover:text-foreground hover:underline"
                          >
                            Clear
                          </button>
                        </div>
                      </div>

                      {/* 7 Day Chips */}
                      <div className="grid grid-cols-7 gap-1.5">
                        {RECURRING_DAYS.map((d) => {
                          const isSelected = form.custom_days.includes(d.id);
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => toggleRecurringDay(d.id)}
                              className={cn(
                                "flex flex-col items-center justify-center py-2 px-1 rounded-md border text-center transition-all",
                                isSelected
                                  ? "border-primary bg-primary text-primary-foreground font-bold shadow-sm"
                                  : d.isOff
                                  ? "border-border/60 bg-background/50 text-muted-foreground hover:border-border hover:bg-background"
                                  : "border-border bg-background text-foreground hover:border-primary/50 hover:bg-muted/40 font-medium",
                              )}
                            >
                              <span className="text-[11px] leading-none">{d.label}</span>
                              {d.isOff && (
                                <span
                                  className={cn(
                                    "text-[8px] mt-0.5 uppercase tracking-wider font-semibold",
                                    isSelected ? "text-primary-foreground/90" : "text-amber-500/90",
                                  )}
                                >
                                  Off
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {/* Recurrence Summary Badge */}
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Clock className="h-3 w-3 text-primary shrink-0" />
                        {form.custom_days.length === 0 ? (
                          <span className="text-destructive font-medium">Please select at least one day</span>
                        ) : (
                          <span>
                            Repeats every{" "}
                            <strong className="text-foreground font-semibold">
                              {form.custom_days.length === 7
                                ? "day (all 7 days)"
                                : form.custom_days.length === 5 &&
                                  [0, 1, 2, 3, 4].every((x) => form.custom_days.includes(x))
                                ? "weekday (Mon–Fri)"
                                : form.custom_days.map((id) => RECURRING_DAYS[id].label).join(", ")}
                            </strong>{" "}
                            at <strong className="text-foreground font-semibold">{form.time}</strong>
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Project (optional) */}
                <div>
                  <Label className="text-[11px] flex items-center gap-1">
                    <Briefcase className="h-3 w-3 text-muted-foreground" />
                    Project (optional)
                  </Label>
                  <Select
                    value={form.project_id}
                    onValueChange={handleProjectSelect}
                  >
                    <SelectTrigger className="h-8 text-[12px] mt-1">
                      <SelectValue placeholder="No project (general)" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No project (general)</SelectItem>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* External Guest Emails */}
                <div>
                  <Label className="text-[11px]">External Email Addresses (optional)</Label>
                  <Input
                    className="h-8 text-[12px] mt-1"
                    placeholder="guest@partner.com, client@external.com"
                    value={form.guest_emails}
                    onChange={(e) => setForm({ ...form, guest_emails: e.target.value })}
                  />
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    Comma-separated. External guests will receive an invitation email and direct join link.
                  </p>
                </div>

                {/* Invite Colleagues */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <Label className="flex items-center gap-1.5 text-[11px]">
                      <Users className="h-3.5 w-3.5 text-muted-foreground" />
                      Invite Colleagues ({form.attendee_ids.length} selected)
                    </Label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={selectAllAttendees}
                        className="text-[10px] text-primary hover:underline"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={clearAttendees}
                        className="text-[10px] text-muted-foreground hover:underline"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <ScrollArea className="h-28 rounded-md border border-border p-2">
                    {otherEmployees.length === 0 ? (
                      <p className="p-2 text-[11px] text-muted-foreground">No other employees found</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-1.5">
                        {otherEmployees.map((p) => {
                          const checked = form.attendee_ids.includes(p.user_id);
                          return (
                            <label
                              key={p.user_id}
                              className={cn(
                                "flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[11px] transition-colors hover:bg-muted/50",
                                checked && "bg-primary/10 font-medium",
                              )}
                            >
                              <Checkbox
                                checked={checked}
                                onCheckedChange={() => toggleAttendee(p.user_id)}
                              />
                              <span className="truncate">{p.full_name}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </ScrollArea>
                </div>

                {/* Meeting Agenda */}
                <div>
                  <Label className="text-[11px]">Agenda / Notes (optional)</Label>
                  <Textarea
                    className="min-h-[55px] text-[12px] mt-1"
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    placeholder="Discussion points, deliverables, project status, meeting link notes"
                  />
                </div>

                {/* Notification Info Callout */}
                <div className="flex items-start gap-2 rounded-md border border-primary/20 bg-primary/5 p-2 text-[11px] text-muted-foreground">
                  <Bell className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>
                    <strong>Auto notifications:</strong> When scheduled, an invitation is sent immediately to mail and the top notification bell. Reminders trigger before the meeting.
                  </span>
                </div>
              </>
            )}

            {/* 2. LEAVE APPLICATION CATEGORY */}
            {form.category === "leave" && (
              <div className="space-y-3">
                <div>
                  <Label className="text-[11px]">Leave Type *</Label>
                  <Select
                    value={form.leave_type_id}
                    onValueChange={(v) => setForm({ ...form, leave_type_id: v })}
                  >
                    <SelectTrigger className="h-8 text-[12px] mt-1">
                      <SelectValue placeholder="Select leave category" />
                    </SelectTrigger>
                    <SelectContent>
                      {leaveTypes.map((lt) => (
                        <SelectItem key={lt.id} value={lt.id}>
                          {lt.name} {lt.default_annual_quota ? `(${lt.default_annual_quota} days/yr)` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {selectedBalance && (
                  <div className="flex items-center gap-2 rounded-md border border-emerald-500/20 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-300">
                    <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      Quota Balance: <strong>{Math.max(0, selectedBalance.total - selectedBalance.used)} days available</strong>
                      {" "}(Allocated: {selectedBalance.total}, Used: {selectedBalance.used})
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-[11px]">From Date *</Label>
                    <Input
                      type="date"
                      className="h-8 text-[12px] mt-1"
                      value={form.date}
                      onChange={(e) => setForm({ ...form, date: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">To Date *</Label>
                    <Input
                      type="date"
                      className="h-8 text-[12px] mt-1"
                      value={form.to_date}
                      onChange={(e) => setForm({ ...form, to_date: e.target.value })}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-md bg-muted/40 px-3 py-1.5 text-[11px]">
                  <span className="text-muted-foreground">Requested duration:</span>
                  <Badge variant="outline" className="text-[11px] font-semibold">
                    {durationDays} calendar day{durationDays === 1 ? "" : "s"}
                  </Badge>
                </div>

                <div>
                  <Label className="text-[11px]">Reason for Leave *</Label>
                  <Textarea
                    className="min-h-[70px] text-[12px] mt-1"
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    placeholder="Provide details for your manager approval..."
                  />
                </div>

                <div className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-2 text-[11px] text-muted-foreground">
                  <UserCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>
                    <strong>Manager Approval:</strong> Your leave application will be routed to your reporting manager. Once approved, it will automatically appear in your calendar and attendance record.
                  </span>
                </div>
              </div>
            )}

            {/* 3. WORK FROM HOME (WFH) CATEGORY */}
            {form.category === "wfh" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-[11px]">From Date *</Label>
                    <Input
                      type="date"
                      className="h-8 text-[12px] mt-1"
                      value={form.date}
                      onChange={(e) => setForm({ ...form, date: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">To Date *</Label>
                    <Input
                      type="date"
                      className="h-8 text-[12px] mt-1"
                      value={form.to_date}
                      onChange={(e) => setForm({ ...form, to_date: e.target.value })}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-md bg-muted/40 px-3 py-1.5 text-[11px]">
                  <span className="text-muted-foreground">Requested WFH duration:</span>
                  <Badge variant="outline" className="text-[11px] font-semibold">
                    {durationDays} day{durationDays === 1 ? "" : "s"}
                  </Badge>
                </div>

                <div>
                  <Label className="text-[11px]">Reason / Work Plan (optional)</Label>
                  <Textarea
                    className="min-h-[70px] text-[12px] mt-1"
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    placeholder="Remote work schedule, availability, and key deliverables..."
                  />
                </div>

                <div className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-2 text-[11px] text-muted-foreground">
                  <Laptop className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span>
                    <strong>Remote Transparency:</strong> WFH days reflect in your team calendar so colleagues know you are available remotely.
                  </span>
                </div>
              </div>
            )}

            {/* 4. PERSONAL EVENT CATEGORY */}
            {form.category === "event" && (
              <div className="space-y-3">
                <div>
                  <Label className="text-[11px]">Event Title *</Label>
                  <Input
                    className="h-8 text-[12px] mt-1"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="Doctor appointment, certification exam, personal reminder"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-[11px]">Date *</Label>
                    <Input
                      type="date"
                      className="h-8 text-[12px] mt-1"
                      value={form.date}
                      onChange={(e) => setForm({ ...form, date: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">Time (optional)</Label>
                    <Input
                      type="time"
                      className="h-8 text-[12px] mt-1"
                      value={form.time}
                      onChange={(e) => setForm({ ...form, time: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <Label className="text-[11px]">Notes (optional)</Label>
                  <Textarea
                    className="min-h-[60px] text-[12px] mt-1"
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    placeholder="Add any additional details, links, or notes..."
                  />
                </div>
              </div>
            )}
          </div>

          {/* Modal Footer */}
          <div className="flex items-center justify-between border-t border-border px-6 py-3 bg-muted/20">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-[11px]"
              onClick={() => {
                setCreateOpen(false);
                setEditingMeeting(null);
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-8 text-[11px] gap-1.5"
              disabled={
                saving ||
                (form.category === "meeting" &&
                  (!form.title.trim() ||
                    !form.date ||
                    !form.time ||
                    (form.is_recurring && form.custom_days.length === 0))) ||
                (form.category === "leave" && (!form.leave_type_id || !form.date)) ||
                (form.category === "wfh" && !form.date) ||
                (form.category === "event" && (!form.title.trim() || !form.date))
              }
              onClick={submitEvent}
            >
              {saving ? (
                "Processing…"
              ) : editingMeeting ? (
                updateSeries && editingMeeting.meeting_link?.startsWith("mtg:daily:") ? (
                  <>
                    <Repeat className="h-3.5 w-3.5" /> Save & Update Series
                  </>
                ) : (
                  <>
                    <Pencil className="h-3.5 w-3.5" /> Save Changes
                  </>
                )
              ) : form.category === "meeting" ? (
                form.is_recurring ? (
                  <>
                    <Repeat className="h-3.5 w-3.5" /> Schedule Recurring Meeting
                  </>
                ) : (
                  <>
                    <Video className="h-3.5 w-3.5" /> Schedule Meeting
                  </>
                )
              ) : form.category === "leave" ? (
                <>
                  <Palmtree className="h-3.5 w-3.5" /> Submit Leave Application
                </>
              ) : form.category === "wfh" ? (
                <>
                  <Laptop className="h-3.5 w-3.5" /> Submit WFH Request
                </>
              ) : (
                <>
                  <Flag className="h-3.5 w-3.5" /> Add Personal Event
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Recurring Meeting Series Confirmation Dialog */}
      <Dialog
        open={deleteSeriesModal.open}
        onOpenChange={(open) => {
          if (!open) setDeleteSeriesModal({ open: false, event: null });
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <Trash2 className="h-4 w-4 text-destructive" />
              Delete Recurring Meeting
            </DialogTitle>
            <DialogDescription className="text-[12px] text-muted-foreground pt-1">
              &ldquo;{deleteSeriesModal.event?.title}&rdquo; is part of a recurring meeting series. Which meetings would you like to delete?
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-2 text-[12px]">
            <p className="text-muted-foreground text-[11px]">
              You can choose to delete just this single occurrence on{" "}
              <strong className="text-foreground">{selected}</strong> or delete all upcoming meetings in this series.
            </p>
          </div>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-[11px]"
              onClick={() => setDeleteSeriesModal({ open: false, event: null })}
            >
              Cancel
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-[11px] text-destructive hover:bg-destructive/10"
              onClick={() => {
                if (deleteSeriesModal.event) {
                  deleteItem(deleteSeriesModal.event, false);
                }
              }}
            >
              Delete This Occurrence Only
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-8 text-[11px]"
              onClick={() => {
                if (deleteSeriesModal.event) {
                  deleteItem(deleteSeriesModal.event, true);
                }
              }}
            >
              Delete All Upcoming Meetings
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}

const KIND_LABEL: Record<EvKind, string> = {
  meeting: "Meetings",
  task: "Tasks due",
  attendance: "Attendance",
  leave: "Leave / WFH",
  log: "Work logs",
  event: "Events",
  holiday: "Off Days & Holidays",
};

function LinkLegend() {
  return (
    <div className="hidden flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground sm:flex">
      {(Object.keys(DOT) as EvKind[]).map((k) => (
        <span key={k} className="flex items-center gap-1">
          <span className={cn("h-1.5 w-1.5 rounded-full", DOT[k])} />
          {KIND_LABEL[k]}
        </span>
      ))}
    </div>
  );
}

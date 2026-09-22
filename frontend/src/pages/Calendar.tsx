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
} from "lucide-react";
import { toast } from "sonner";
import type { Tables } from "@/lib/db-types";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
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

type EvKind = "meeting" | "task" | "attendance" | "leave" | "log" | "event" | "holiday";
interface Ev {
  kind: EvKind;
  title: string;
  sub?: string;
  tone: "primary" | "warning" | "success" | "info" | "destructive" | "muted";
  meeting_link?: string;
  created_by?: string;
  ref_id?: string;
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
  const { user } = useAuth();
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
    (mtgs as any[]).forEach((m) =>
      push(m.scheduled_at, {
        kind: "meeting",
        title: m.title,
        sub: `${new Date(m.scheduled_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${m.duration_minutes}m`,
        tone: "primary",
        meeting_link: m.meeting_link,
        created_by: m.created_by,
        ref_id: m.id,
      }),
    );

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
  }, [user, mtgs, tasks, atts, leaves, logs, evts, hols, people, month]);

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

  // ---- Create dialogs state ----
  const [createOpen, setCreateOpen] = useState<null | "event" | "meeting">(null);
  const [mForm, setMForm] = useState({
    title: "",
    project_id: "none",
    date: todayISO(),
    time: "10:00",
    duration: "30",
    attendee_ids: [] as string[],
    guest_emails: "",
  });

  const [eForm, setEForm] = useState({
    type: "event" as "event" | "daily_meeting",
    title: "",
    project_id: "none",
    date: todayISO(),
    time: "10:00",
    duration: "30",
    weekdays_only: true,
    attendee_ids: [] as string[],
    guest_emails: "",
    notes: "",
  });

  const [saving, setSaving] = useState(false);

  const openCreate = (kind: "event" | "meeting") => {
    setMForm({
      title: "",
      project_id: "none",
      date: selected,
      time: "10:00",
      duration: "30",
      attendee_ids: [],
      guest_emails: "",
    });
    setEForm({
      type: "event",
      title: "",
      project_id: "none",
      date: selected,
      time: "10:00",
      duration: "30",
      weekdays_only: true,
      attendee_ids: [],
      guest_emails: "",
      notes: "",
    });
    setCreateOpen(kind);
  };

  const toggleAttendee = (formType: "meeting" | "event", uid: string) => {
    if (formType === "meeting") {
      setMForm((f) => ({
        ...f,
        attendee_ids: f.attendee_ids.includes(uid)
          ? f.attendee_ids.filter((id) => id !== uid)
          : [...f.attendee_ids, uid],
      }));
    } else {
      setEForm((f) => ({
        ...f,
        attendee_ids: f.attendee_ids.includes(uid)
          ? f.attendee_ids.filter((id) => id !== uid)
          : [...f.attendee_ids, uid],
      }));
    }
  };

  const selectAllAttendees = (formType: "meeting" | "event") => {
    const all = people.filter((p) => p.user_id !== user?.id).map((p) => p.user_id);
    if (formType === "meeting") {
      setMForm((f) => ({ ...f, attendee_ids: all }));
    } else {
      setEForm((f) => ({ ...f, attendee_ids: all }));
    }
  };

  const clearAttendees = (formType: "meeting" | "event") => {
    if (formType === "meeting") {
      setMForm((f) => ({ ...f, attendee_ids: [] }));
    } else {
      setEForm((f) => ({ ...f, attendee_ids: [] }));
    }
  };

  const createMeeting = async () => {
    if (!mForm.title.trim()) return toast.error("Title required");
    setSaving(true);
    try {
      const attendees = Array.from(new Set([...mForm.attendee_ids, user?.id].filter(Boolean))) as string[];
      const timeClean = mForm.time || "10:00";
      const schedISO = `${mForm.date}T${timeClean.length === 5 ? `${timeClean}:00` : timeClean}+05:30`;
      const guests = mForm.guest_emails.split(",").map((s) => s.trim()).filter(Boolean);

      const r = await fetch(`${API_URL}/api/meetings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({
          title: mForm.title.trim(),
          project_id: mForm.project_id === "none" ? null : mForm.project_id,
          scheduled_at: schedISO,
          duration_minutes: Number(mForm.duration) || 30,
          attendee_ids: attendees,
          guest_emails: guests,
        }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
      toast.success("Meeting scheduled — visible under Upcoming Meetings");
      setCreateOpen(null);
      setSelected(mForm.date);
      queryClient.invalidateQueries({ queryKey: ["meetings"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    } catch (e: any) {
      toast.error(e?.message || "Could not schedule meeting");
    } finally {
      setSaving(false);
    }
  };

  const createEvent = async () => {
    if (!eForm.title.trim() || !eForm.date) return toast.error("Title and date required");
    setSaving(true);
    try {
      if (eForm.type === "daily_meeting") {
        if (!eForm.time) return toast.error("Time is required for daily meeting");
        const attendees = Array.from(new Set([...eForm.attendee_ids, user?.id].filter(Boolean))) as string[];
        const guests = eForm.guest_emails.split(",").map((s) => s.trim()).filter(Boolean);
        const r = await fetch(`${API_URL}/api/meetings/daily`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeader() },
          body: JSON.stringify({
            title: eForm.title.trim(),
            project_id: eForm.project_id === "none" ? null : eForm.project_id,
            time: eForm.time,
            start_date: eForm.date,
            duration_minutes: Number(eForm.duration) || 30,
            attendee_ids: attendees,
            guest_emails: guests,
            weekdays_only: eForm.weekdays_only,
            agenda: eForm.notes || undefined,
          }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
        toast.success("Daily meeting scheduled — auto notifications sent to mail & top notification icon");
        setCreateOpen(null);
        setSelected(eForm.date);
        queryClient.invalidateQueries({ queryKey: ["meetings"] });
        queryClient.invalidateQueries({ queryKey: ["calendar_events"] });
        queryClient.invalidateQueries({ queryKey: ["notifications"] });
      } else {
        const r = await fetch(`${API_URL}/api/calendar/events`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeader() },
          body: JSON.stringify({
            title: eForm.title.trim(),
            event_date: eForm.date,
            time: eForm.time || null,
            notes: eForm.notes || null,
          }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
        toast.success("Event added");
        setCreateOpen(null);
        setSelected(eForm.date);
        queryClient.invalidateQueries({ queryKey: ["calendar_events"] });
      }
    } catch (e: any) {
      toast.error(e?.message || "Could not add event");
    } finally {
      setSaving(false);
    }
  };

  const deleteItem = async (ev: Ev) => {
    if (!ev.ref_id) return;
    const isMeeting = ev.kind === "meeting";
    if (!confirm(`Delete this ${isMeeting ? "meeting" : "event"}?`)) return;
    try {
      const r = await fetch(
        isMeeting ? `${API_URL}/api/meetings/${ev.ref_id}` : `${API_URL}/api/calendar/events/${ev.ref_id}`,
        {
          method: "DELETE",
          headers: authHeader(),
        },
      );
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
      toast.success(isMeeting ? "Meeting deleted" : "Event deleted");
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
            className="h-7 gap-1 text-[11px]"
            onClick={() => openCreate("meeting")}
          >
            <Plus className="h-3 w-3" /> Meeting
          </Button>
          <Button
            size="sm"
            className="h-7 gap-1 text-[11px]"
            onClick={() => openCreate("event")}
          >
            <Plus className="h-3 w-3" /> Event / Daily Meeting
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
                          const canDelete =
                            e.kind === "event" || (e.kind === "meeting" && !!e.created_by && e.created_by === user?.id);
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
                                {canDelete && (
                                  <button
                                    aria-label={`Delete ${e.title}`}
                                    className="ml-auto shrink-0 rounded p-0.5 text-muted-foreground/50 opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
                                    onClick={() => deleteItem(e)}
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                              {e.sub && <p className="mt-0.5 pl-5 text-[10px] text-muted-foreground">{e.sub}</p>}
                              {k === "meeting" && (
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

      {/* Schedule meeting dialog (reflects on Upcoming Meetings) */}
      <Dialog open={createOpen === "meeting"} onOpenChange={(v) => !v && setCreateOpen(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[14px]">Schedule Meeting</DialogTitle>
            <DialogDescription className="text-[11px]">
              Scheduled meetings reflect automatically under Upcoming Meetings for you and all invited colleagues.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-[11px]">Title *</Label>
              <Input
                className="h-8 text-[12px]"
                value={mForm.title}
                onChange={(e) => setMForm({ ...mForm, title: e.target.value })}
                placeholder="Product design review"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <Label className="text-[11px]">Date</Label>
                <Input
                  type="date"
                  className="h-8 text-[12px]"
                  value={mForm.date}
                  onChange={(e) => setMForm({ ...mForm, date: e.target.value })}
                />
              </div>
              <div>
                <Label className="text-[11px]">Time (IST)</Label>
                <Input
                  type="time"
                  className="h-8 text-[12px]"
                  value={mForm.time}
                  onChange={(e) => setMForm({ ...mForm, time: e.target.value })}
                />
              </div>
              <div>
                <Label className="text-[11px]">Duration</Label>
                <Select value={mForm.duration} onValueChange={(v) => setMForm({ ...mForm, duration: v })}>
                  <SelectTrigger className="h-8 text-[12px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="15">15 min</SelectItem>
                    <SelectItem value="30">30 min</SelectItem>
                    <SelectItem value="45">45 min</SelectItem>
                    <SelectItem value="60">1 hour</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label className="text-[11px]">Project (optional)</Label>
              <Select value={mForm.project_id} onValueChange={(v) => setMForm({ ...mForm, project_id: v })}>
                <SelectTrigger className="h-8 text-[12px]">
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

            <div>
              <Label className="text-[11px]">External Email Addresses (optional)</Label>
              <Input
                className="h-8 text-[12px]"
                placeholder="client@acme.com, vendor@partner.com"
                value={mForm.guest_emails}
                onChange={(e) => setMForm({ ...mForm, guest_emails: e.target.value })}
              />
              <p className="mt-1 text-[10px] text-muted-foreground">
                Comma-separated. External guests can join via guest room link.
              </p>
            </div>

            {/* Invite Teammates */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <Label className="flex items-center gap-1.5 text-[11px]">
                  <Users className="h-3.5 w-3.5 text-muted-foreground" />
                  Invite Colleagues ({mForm.attendee_ids.length} selected)
                </Label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => selectAllAttendees("meeting")}
                    className="text-[10px] text-primary hover:underline"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => clearAttendees("meeting")}
                    className="text-[10px] text-muted-foreground hover:underline"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <ScrollArea className="h-32 rounded-md border border-border p-2">
                {otherEmployees.length === 0 ? (
                  <p className="p-2 text-[11px] text-muted-foreground">No other employees found</p>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5">
                    {otherEmployees.map((p) => {
                      const checked = mForm.attendee_ids.includes(p.user_id);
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
                            onCheckedChange={() => toggleAttendee("meeting", p.user_id)}
                          />
                          <span className="truncate">{p.full_name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </ScrollArea>
            </div>

            <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
              <Bell className="h-3 w-3 text-primary" />
              Invited teammates will receive an automatic email and top notification bell alert.
            </p>
          </div>
          <Button
            className="mt-1 h-8 w-full text-[12px]"
            disabled={saving || !mForm.title.trim()}
            onClick={createMeeting}
          >
            {saving ? "Scheduling…" : "Schedule Meeting"}
          </Button>
        </DialogContent>
      </Dialog>

      {/* Create Event / Daily Meeting Dialog */}
      <Dialog open={createOpen === "event"} onOpenChange={(v) => !v && setCreateOpen(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[14px]">Create Event or Daily Meeting</DialogTitle>
            <DialogDescription className="text-[11px]">
              Set up a personal reminder or configure a recurring daily meeting with automatic mail and top icon alerts.
            </DialogDescription>
          </DialogHeader>

          <Tabs
            value={eForm.type}
            onValueChange={(val: any) => setEForm((f) => ({ ...f, type: val }))}
            className="w-full"
          >
            <TabsList className="grid h-8 w-full grid-cols-2 text-[11px]">
              <TabsTrigger value="event" className="text-[11px]">
                <Flag className="mr-1.5 h-3 w-3 text-pink-400" /> Personal Event
              </TabsTrigger>
              <TabsTrigger value="daily_meeting" className="text-[11px]">
                <Repeat className="mr-1.5 h-3 w-3 text-primary" /> Daily Meeting
              </TabsTrigger>
            </TabsList>

            {/* Personal Event Tab */}
            <TabsContent value="event" className="mt-3 space-y-3">
              <div>
                <Label className="text-[11px]">Event Title *</Label>
                <Input
                  className="h-8 text-[12px]"
                  value={eForm.title}
                  onChange={(e) => setEForm({ ...eForm, title: e.target.value })}
                  placeholder="Dentist appointment, personal reminder"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-[11px]">Date</Label>
                  <Input
                    type="date"
                    className="h-8 text-[12px]"
                    value={eForm.date}
                    onChange={(e) => setEForm({ ...eForm, date: e.target.value })}
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Time (optional)</Label>
                  <Input
                    type="time"
                    className="h-8 text-[12px]"
                    value={eForm.time}
                    onChange={(e) => setEForm({ ...eForm, time: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <Label className="text-[11px]">Notes (optional)</Label>
                <Textarea
                  className="min-h-[60px] text-[12px]"
                  value={eForm.notes}
                  onChange={(e) => setEForm({ ...eForm, notes: e.target.value })}
                  placeholder="Add any additional details or notes"
                />
              </div>
              <Button
                className="mt-1 h-8 w-full text-[12px]"
                disabled={saving || !eForm.title.trim() || !eForm.date}
                onClick={createEvent}
              >
                {saving ? "Adding…" : "Add Personal Event"}
              </Button>
            </TabsContent>

            {/* Daily Meeting Tab */}
            <TabsContent value="daily_meeting" className="mt-3 space-y-3">
              <div>
                <Label className="text-[11px]">Meeting Title *</Label>
                <Input
                  className="h-8 text-[12px]"
                  value={eForm.title}
                  onChange={(e) => setEForm({ ...eForm, title: e.target.value })}
                  placeholder="Daily Engineering Standup, Morning Sync"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <Label className="text-[11px]">Start Date</Label>
                  <Input
                    type="date"
                    className="h-8 text-[12px]"
                    value={eForm.date}
                    onChange={(e) => setEForm({ ...eForm, date: e.target.value })}
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Meeting Time *</Label>
                  <Input
                    type="time"
                    className="h-8 text-[12px]"
                    value={eForm.time}
                    onChange={(e) => setEForm({ ...eForm, time: e.target.value })}
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Duration</Label>
                  <Select
                    value={eForm.duration}
                    onValueChange={(v) => setEForm({ ...eForm, duration: v })}
                  >
                    <SelectTrigger className="h-8 text-[12px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="15">15 min</SelectItem>
                      <SelectItem value="30">30 min</SelectItem>
                      <SelectItem value="45">45 min</SelectItem>
                      <SelectItem value="60">1 hour</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div>
                <Label className="text-[11px]">Recurrence Days</Label>
                <Select
                  value={eForm.weekdays_only ? "weekdays" : "all"}
                  onValueChange={(v) => setEForm((f) => ({ ...f, weekdays_only: v === "weekdays" }))}
                >
                  <SelectTrigger className="h-8 text-[12px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weekdays">Weekdays only (Mon–Fri · Sat & Sun Off)</SelectItem>
                    <SelectItem value="all">Every day (All 7 days)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-[11px]">Project (optional)</Label>
                <Select
                  value={eForm.project_id}
                  onValueChange={(v) => setEForm({ ...eForm, project_id: v })}
                >
                  <SelectTrigger className="h-8 text-[12px]">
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

              <div>
                <Label className="text-[11px]">External Email Addresses (optional)</Label>
                <Input
                  className="h-8 text-[12px]"
                  placeholder="client@acme.com, vendor@partner.com"
                  value={eForm.guest_emails}
                  onChange={(e) => setEForm({ ...eForm, guest_emails: e.target.value })}
                />
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Comma-separated. External guests will receive an invitation email.
                </p>
              </div>

              {/* Invite Colleagues */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <Label className="flex items-center gap-1.5 text-[11px]">
                    <Users className="h-3.5 w-3.5 text-muted-foreground" />
                    Invite Colleagues ({eForm.attendee_ids.length} selected)
                  </Label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => selectAllAttendees("event")}
                      className="text-[10px] text-primary hover:underline"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => clearAttendees("event")}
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
                        const checked = eForm.attendee_ids.includes(p.user_id);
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
                              onCheckedChange={() => toggleAttendee("event", p.user_id)}
                            />
                            <span className="truncate">{p.full_name}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </ScrollArea>
              </div>

              <div>
                <Label className="text-[11px]">Meeting Agenda / Notes (optional)</Label>
                <Textarea
                  className="min-h-[50px] text-[12px]"
                  value={eForm.notes}
                  onChange={(e) => setEForm({ ...eForm, notes: e.target.value })}
                  placeholder="Daily updates, blockers, priorities"
                />
              </div>

              <div className="flex items-start gap-2 rounded-md border border-primary/20 bg-primary/5 p-2 text-[10px] text-muted-foreground">
                <Bell className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                <span>
                  <strong>Auto notification:</strong> When scheduled, an invitation is sent immediately to mail and the top notification bell. Reminders will also trigger daily before the meeting.
                </span>
              </div>

              <Button
                className="mt-1 h-8 w-full text-[12px]"
                disabled={saving || !eForm.title.trim() || !eForm.time}
                onClick={createEvent}
              >
                {saving ? "Setting up Daily Meeting…" : "Setup Daily Meeting"}
              </Button>
            </TabsContent>
          </Tabs>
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

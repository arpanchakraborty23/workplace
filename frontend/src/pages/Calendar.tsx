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
} from "lucide-react";
import { toast } from "sonner";
import type { Tables } from "@/lib/db-types";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  holiday: "bg-warning",
};

// Cell background colors for special dates (priority: holiday > leave/wfh > attendance)
const CELL_BG: Record<string, string> = {
  holiday: "bg-amber-500/10 border-l-2 border-l-amber-500",
  leave: "bg-red-500/10 border-l-2 border-l-red-500",
  wfh: "bg-sky-500/10 border-l-2 border-l-sky-500",
  attendance: "bg-emerald-500/10 border-l-2 border-l-emerald-500",
};

function cellBg(evs: Ev[]): string {
  if (evs.some((e) => e.kind === "holiday")) return CELL_BG.holiday;
  if (evs.some((e) => e.kind === "leave" && e.title === "Leave")) return CELL_BG.leave;
  if (evs.some((e) => e.kind === "leave" && e.title === "WFH")) return CELL_BG.wfh;
  if (evs.some((e) => e.kind === "attendance")) return CELL_BG.attendance;
  return "";
}

function authHeader(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

const monthBounds = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  const nm = m === 12 ? 1 : m + 1;
  const ny = m === 12 ? y + 1 : y;
  return { start, end: `${ny}-${String(nm).padStart(2, "0")}-01` };
};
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

  const byDay = useMemo(() => {
    const map = new Map<string, Ev[]>();
    const joinDate = people.find((p) => p.user_id === user?.id)?.join_date || null;
    const push = (date: string | null | undefined, ev: Ev) => {
      if (!date) return;
      const key = date.slice(0, 10);
      if (joinDate && key < joinDate) return;
      const arr = map.get(key) || [];
      arr.push(ev);
      map.set(key, arr);
    };
    (mtgs as any[]).forEach((m) =>
      push(m.scheduled_at, { kind: "meeting", title: m.title, sub: `${new Date(m.scheduled_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} \u00b7 ${m.duration_minutes}m`, tone: "primary", meeting_link: m.meeting_link, created_by: m.created_by, ref_id: m.id }),
    );
    ((evts as any[]) || []).forEach((e) =>
      push(`${e.event_date}T${e.time || "00:00"}`, { kind: "event", title: e.title, sub: e.time ? e.time : e.notes?.slice(0, 40) || "reminder", tone: "destructive", ref_id: e.id }),
    );
    ((tasks as Tables<"tasks">[]) || []).forEach((t) =>
      push(t.due_date, {
        kind: "task",
        title: t.title,
        sub: `${t.priority} \u00b7 ${t.status.replace("_", " ")}`,
        tone: t.status === "done" ? "muted" : t.due_date && t.due_date < todayISO() ? "destructive" : "warning",
      }),
    );
    ((atts as Tables<"attendance">[]) || []).forEach((a) =>
      push(a.work_date, {
        kind: "attendance",
        title: a.status.charAt(0).toUpperCase() + a.status.slice(1),
        sub: [a.check_in ? `In ${a.check_in.slice(11, 16)}` : "", a.check_out ? `Out ${a.check_out.slice(11, 16)}` : ""].filter(Boolean).join(" \u00b7 ") || a.work_mode,
        tone: a.status === "present" ? "success" : "info",
      }),
    );
    ((leaves as Tables<"leave_requests">[]) || []).forEach((l) => {
      try {
        const s = new Date(l.from_date), e = new Date(l.to_date);
        for (let d = new Date(s); d <= e && (e.getTime() - d.getTime()) / 86400000 < 30; d.setDate(d.getDate() + 1)) {
          push(d.toISOString().slice(0, 10), { kind: "leave", title: l.is_wfh ? "WFH" : "Leave", sub: `${l.status} \u00b7 ${l.reason?.slice(0, 32) || ""}`.trim(), tone: "destructive" });
        }
      } catch {}
    });
    ((hols as any[]) || []).forEach((h) =>
      push(h.date, { kind: "holiday", title: h.name, sub: "Company holiday", tone: "warning" }),
    );
    ((logs as Tables<"daily_logs">[]) || []).forEach((lg) =>
      push(lg.log_date, { kind: "log", title: lg.worked_on?.split("\n")[0]?.slice(0, 48) || "Work log", sub: lg.project_id ? "project entry" : "worksheet", tone: "muted" }),
    );
    return map;
  }, [user, mtgs, tasks, atts, leaves, logs, evts, hols, people]);

  // Month grid cells (Sun-start, 6 rows fixed)
  const cells = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const first = new Date(y, m - 1, 1);
    const out: { date: string | null; day: number | null }[] = [];
    for (let i = 0; i < first.getDay(); i++) out.push({ date: null, day: null });
    const dim = new Date(y, m, 0).getDate();
    for (let d = 1; d <= dim; d++) out.push({ date: `${month}-${String(d).padStart(2, "0")}`, day: d });
    while (out.length % 7 !== 0) out.push({ date: null, day: null });
    return out;
  }, [month]);

  const dayEvents = byDay.get(selected) || [];
  const kindCount = (k: EvKind, list: Ev[]) => list.filter((e) => e.kind === k).length;

  const copyGuestLink = async (link?: string) => {
    if (!link) return toast.error("No room link");
    const url = `${window.location.origin}/meet/${encodeURIComponent(link)}`;
    try { await navigator.clipboard.writeText(url); toast.success("Guest link copied"); } catch { toast.error(url); }
  };

  // ---- create / delete ----
  const [createOpen, setCreateOpen] = useState<null | "event" | "meeting">(null);
  const [mForm, setMForm] = useState({ title: "", date: todayISO(), time: "10:00", duration: "30" });
  const [eForm, setEForm] = useState({ title: "", date: todayISO(), time: "" });
  const [saving, setSaving] = useState(false);

  const openCreate = (kind: "event" | "meeting") => {
    setMForm((f) => ({ ...f, date: selected }));
    setEForm((f) => ({ ...f, date: selected }));
    setCreateOpen(kind);
  };

  const createMeeting = async () => {
    if (!mForm.title.trim()) return toast.error("Title required");
    setSaving(true);
    try {
      const r = await fetch(`${API_URL}/api/meetings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({
          title: mForm.title.trim(),
          scheduled_at: new Date(`${mForm.date}T${mForm.time || "10:00"}`).toISOString(),
          duration_minutes: Number(mForm.duration) || 30,
          attendee_ids: user ? [user.id] : [],
          guest_emails: [],
        }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
      toast.success("Meeting scheduled");
      setCreateOpen(null);
      setSelected(mForm.date);
      queryClient.invalidateQueries({ queryKey: ["meetings"] });
    } catch (e: any) {
      toast.error(e?.message || "Could not schedule meeting");
    } finally { setSaving(false); }
  };

  const createEvent = async () => {
    if (!eForm.title.trim() || !eForm.date) return toast.error("Title and date required");
    setSaving(true);
    try {
      const r = await fetch(`${API_URL}/api/calendar/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ title: eForm.title.trim(), event_date: eForm.date, time: eForm.time || null }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
      toast.success("Event added");
      setCreateOpen(null);
      setSelected(eForm.date);
      queryClient.invalidateQueries({ queryKey: ["calendar_events"] });
    } catch (e: any) {
      toast.error(e?.message || "Could not add event");
    } finally { setSaving(false); }
  };

  const deleteItem = async (ev: Ev) => {
    if (!ev.ref_id) return;
    const isMeeting = ev.kind === "meeting";
    if (!confirm(`Delete this ${isMeeting ? "meeting" : "event"}?`)) return;
    try {
      const r = await fetch(isMeeting ? `${API_URL}/api/meetings/${ev.ref_id}` : `${API_URL}/api/calendar/events/${ev.ref_id}`, {
        method: "DELETE",
        headers: authHeader(),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
      toast.success(isMeeting ? "Meeting deleted" : "Event deleted");
      if (isMeeting) queryClient.invalidateQueries({ queryKey: ["meetings"] });
      else queryClient.invalidateQueries({ queryKey: ["calendar_events"] });
    } catch (e: any) {
      toast.error(e?.message || "Delete failed");
    }
  };

  const loading = mtgs.length === 0 && tasks.length === 0 && atts.length === 0;

  return (
    <PageShell
      title="Calendar"
      actions={
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => { const t = todayISO(); setMonth(t.slice(0, 7)); setSelected(t); }}>Today</Button>
          <div className="flex items-center rounded-md border border-border">
            <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft /></Button>
            <span className="min-w-[130px] text-center text-[12px] font-medium">{monthLabel(month)}</span>
            <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight /></Button>
          </div>
          <Button variant="ghost" size="sm" className="h-7 gap-1.5 text-[11px]" onClick={() => live.session && live.minimized && live.restore()}>
            {live.session ? (live.minimized ? "Return to call" : "In call?") : ""}
          </Button>
          <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => openCreate("meeting")}><Plus className="h-3 w-3" /> Meeting</Button>
          <Button size="sm" className="h-7 gap-1 text-[11px]" onClick={() => openCreate("event")}><Plus className="h-3 w-3" /> Event</Button>
        </div>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[1fr_330px]">
        {/* Month grid */}
        <SectionCard title={`${monthLabel(month)} ?" my meetings, tasks, attendance & logs`} action={<LinkLegend />}>
          {loading ? (
            <p className="py-16 text-center text-[12px] text-muted-foreground">Loading your month…</p>
          ) : (
            <>
              <div className="mb-1 grid grid-cols-7 gap-px">
                {WEEKDAYS.map((w) => <div key={w} className="py-1 text-center text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{w}</div>)}
              </div>
              <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-border bg-border">
                {cells.map((c, i) => {
                  if (!c.date) return <div key={i} className="min-h-[88px] bg-muted/20" />;
                  const evs = byDay.get(c.date) || [];
                  const isToday = c.date === todayISO();
                  const isSel = c.date === selected;
                  return (
                    <button
                      key={c.date}
                      onClick={() => setSelected(c.date)}
                      className={cn(
                        "flex min-h-[88px] flex-col items-stretch bg-background p-1.5 text-left transition-colors hover:bg-muted/60",
                        isSel && "bg-primary/10 ring-1 ring-inset ring-primary/50",
                        cellBg(evs),
                      )}
                    >
                      <span className={cn(
                        "mb-1 flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-medium",
                        isToday ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                      )}>{c.day}</span>
                      <div className="space-y-0.5 overflow-hidden">
                        {evs.slice(0, 3).map((e, j) => (
                          <span key={j} className={cn("block truncate rounded px-1 py-px text-[9px] leading-tight",
                            e.tone === "primary" && "bg-primary/15 text-primary",
                            e.tone === "warning" && "bg-warning/15 text-warning",
                            e.tone === "destructive" && "bg-destructive/15 text-destructive",
                            e.tone === "success" && "bg-success/15 text-success",
                            e.tone === "info" && "bg-info/15 text-info",
                            e.tone === "muted" && "bg-muted text-muted-foreground",
                          )}>{e.title}</span>
                        ))}
                        {evs.length > 3 && <span className="block px-1 text-[9px] text-muted-foreground">+{evs.length - 3} more</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </SectionCard>

        {/* Day detail */}
        <SectionCard
          title={
            new Date(`${selected}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" }) +
            ` · ${dayEvents.length} item${dayEvents.length === 1 ? "" : "s"}`
          }
        >
          {dayEvents.length === 0 ? (
            <EmptyState text="Nothing logged for this day." />
          ) : (
            <div className="space-y-3">
                {(["meeting", "task", "attendance", "leave", "holiday", "event", "log"] as EvKind[])
                .filter((k) => dayEvents.some((e) => e.kind === k))
                .map((k) => (
                  <div key={k}>
                    <p className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <span className={cn("h-1.5 w-1.5 rounded-full", DOT[k])} />
                      {KIND_LABEL[k]} · {kindCount(k, dayEvents)}
                    </p>
                    <div className="space-y-1">
                      {dayEvents.filter((e) => e.kind === k).map((e, i) => {
                        const canDelete = e.kind === "event" || (e.kind === "meeting" && !!e.created_by && e.created_by === user?.id);
                        return (                        <div key={i} className="group rounded-md border border-border px-2 py-1.5 hover:bg-muted/40">
                          <div className="flex items-center gap-2">
                            {k === "meeting" && <Video className="h-3 w-3 shrink-0 text-primary" />}
                            {k === "task" && <CheckSquare className={cn("h-3 w-3 shrink-0", e.tone === "destructive" ? "text-destructive" : "text-warning")} />}
                            {k === "attendance" && <CalendarDays className="h-3 w-3 shrink-0 text-success" />}
                            {k === "log" && <NotebookPen className="h-3 w-3 shrink-0 text-violet-400" />}
                            {k === "event" && <Flag className="h-3 w-3 shrink-0 text-pink-400" />}
                            <span className="truncate text-[12px] font-medium">{e.title}</span>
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
                              <Button size="sm" variant="outline" className="h-6 gap-1 px-2 text-[10px]" onClick={() => e.meeting_link && live.startCall(e.meeting_link)}>
                                <Video className="h-3 w-3" /> Join
                              </Button>
                              <Button size="sm" variant="ghost" className="h-6 gap-1 px-2 text-[10px]" onClick={() => copyGuestLink(e.meeting_link)}>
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

      {/* Create meeting dialog */}
      <Dialog open={createOpen === "meeting"} onOpenChange={(v) => !v && setCreateOpen(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle className="text-[14px]">Schedule meeting ?" host is you</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label className="text-[11px]">Title *</Label>
              <Input className="h-8 text-[12px]" value={mForm.title} onChange={(e) => setMForm({ ...mForm, title: e.target.value })} placeholder="Client sync" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div><Label className="text-[11px]">Date</Label>
                <Input type="date" className="h-8 text-[12px]" value={mForm.date} onChange={(e) => setMForm({ ...mForm, date: e.target.value })} />
              </div>
              <div><Label className="text-[11px]">Time</Label>
                <Input type="time" className="h-8 text-[12px]" value={mForm.time} onChange={(e) => setMForm({ ...mForm, time: e.target.value })} />
              </div>
              <div><Label className="text-[11px]">Duration</Label>
                <Select value={mForm.duration} onValueChange={(v) => setMForm({ ...mForm, duration: v })}>
                  <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="15">15 min</SelectItem><SelectItem value="30">30 min</SelectItem><SelectItem value="60">1 hour</SelectItem></SelectContent>
                </Select>
              </div>
            </div>
            <p className="text-[10px] text-muted-foreground">Invite teammates & guests from the Meetings page after scheduling.</p>
          </div>
          <Button className="mt-1 h-8 w-full text-[12px]" disabled={saving || !mForm.title.trim()} onClick={createMeeting}>{saving ? "Scheduling…" : "Schedule"}</Button>
        </DialogContent>
      </Dialog>

      {/* Create personal event dialog */}
      <Dialog open={createOpen === "event"} onOpenChange={(v) => !v && setCreateOpen(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle className="text-[14px]">New event (only you see this)</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label className="text-[11px]">Title *</Label>
              <Input className="h-8 text-[12px]" value={eForm.title} onChange={(e) => setEForm({ ...eForm, title: e.target.value })} placeholder="Dentist appointment" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label className="text-[11px]">Date</Label>
                <Input type="date" className="h-8 text-[12px]" value={eForm.date} onChange={(e) => setEForm({ ...eForm, date: e.target.value })} />
              </div>
              <div><Label className="text-[11px]">Time (optional)</Label>
                <Input type="time" className="h-8 text-[12px]" value={eForm.time} onChange={(e) => setEForm({ ...eForm, time: e.target.value })} />
              </div>
            </div>
          </div>
          <Button className="mt-1 h-8 w-full text-[12px]" disabled={saving || !eForm.title.trim() || !eForm.date} onClick={createEvent}>{saving ? "Adding…" : "Add event"}</Button>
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
  holiday: "Holidays",
};

function LinkLegend() {
  return (
    <div className="hidden flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground sm:flex">
      {(Object.keys(DOT) as EvKind[]).map((k) => (
        <span key={k} className="flex items-center gap-1"><span className={cn("h-1.5 w-1.5 rounded-full", DOT[k])} />{KIND_LABEL[k]}</span>
      ))}
      <span className="ml-2 border-l border-border pl-2 flex items-center gap-1.5">
        <span className="h-2.5 w-3 rounded-sm bg-amber-500/20 border-l-2 border-l-amber-500" /> Holiday
        <span className="h-2.5 w-3 rounded-sm bg-red-500/20 border-l-2 border-l-red-500" /> Leave
        <span className="h-2.5 w-3 rounded-sm bg-sky-500/20 border-l-2 border-l-sky-500" /> WFH
        <span className="h-2.5 w-3 rounded-sm bg-emerald-500/20 border-l-2 border-l-emerald-500" /> Present
      </span>
    </div>
  );
}

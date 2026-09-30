import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiList, buildQuery, getToken } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { FilePreview } from "@/components/FilePreview";
import { useAttendance } from "@/hooks/use-attendance";
import { useDirectory, todayISO, fmtTime, TASK_STATUS_LABELS } from "@/hooks/use-workplace";
import { PageShell, StatCard, KpiStrip, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Table, TableHeader, TableBody, TableRow, TableHead, TableCell,
} from "@/components/ui/table";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import { subDays, format } from "date-fns";
import {
  CheckSquare,
  Clock,
  CalendarDays,
  Users,
  Video,
  FileText,
  LogIn,
  LogOut,
  Plus,
  Check,
  X,
  Laptop,
} from "lucide-react";
import type { Tables } from "@/lib/db-types";

function parseDurationToMinutes(time: string | null | undefined): number {
  if (!time) return 0;
  const m = /^(\d{1,3}):(\d{2})$/.exec(time.trim());
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

export default function Home() {
  const { user, profile, isManager, isAdmin } = useAuth();
  const { today, checkIn, checkOut, todayOffInfo } = useAttendance();
  const { nameOf, people } = useDirectory();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [previewRecording, setPreviewRecording] = useState<{ file_path: string; file_name?: string; mime_type?: string } | null>(null);
  const [recordingOpen, setRecordingOpen] = useState(false);

  const { data: tasks = [] } = useQuery<Tables<"tasks">[]>({
    queryKey: ["tasks", "home"],
    queryFn: async () => {
      if (!user) return [];
      const t = await apiList<Tables<"tasks">>("tasks", buildQuery({ eq__assigned_to: user.id, order: "due_date.asc" }));
      return (t as Tables<"tasks">[]) || [];
    },
    enabled: !!user,
  });

  const openTasks = useMemo(() => tasks.filter((t) => t.status !== "done"), [tasks]);
  const doneTasks = useMemo(() => tasks.filter((t) => t.status === "done"), [tasks]);

  const { data: myLogs = [] } = useQuery<Tables<"daily_logs">[]>({
    queryKey: ["daily_logs", "home", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const l = await apiList<Tables<"daily_logs">>("daily_logs", buildQuery({ eq__user_id: user.id, order: "log_date.desc", limit: 30 }));
      return (l as Tables<"daily_logs">[]) || [];
    },
    enabled: !!user,
  });

  const { data: logEntries = [] } = useQuery<Tables<"log_entries">[]>({
    queryKey: ["log_entries", "home"],
    queryFn: async () => {
      const e = await apiList<Tables<"log_entries">>("log_entries");
      return (e as Tables<"log_entries">[]) || [];
    },
    enabled: !!user,
  });

  const { data: meetings = [] } = useQuery<Tables<"meetings">[]>({
    queryKey: ["meetings", "home-upcoming"],
    queryFn: async () => {
      const m = await apiList<Tables<"meetings">>("meetings", buildQuery({ gte__scheduled_at: new Date().toISOString(), order: "scheduled_at.asc", limit: 5 }));
      return (m as Tables<"meetings">[]) || [];
    },
  });

  const { data: allPending = [] } = useQuery<Tables<"leave_requests">[]>({
    queryKey: ["leave_requests", "pending"],
    queryFn: async () => {
      const p = await apiList<Tables<"leave_requests">>("leave_requests", buildQuery({ eq__status: "pending" }));
      return (p as Tables<"leave_requests">[]) || [];
    },
  });

  const { data: balances = [] } = useQuery<Tables<"leave_balances">[]>({
    queryKey: ["leave_balances", "mine"],
    queryFn: async () => {
      if (!user) return [];
      const b = await apiList<Tables<"leave_balances">>("leave_balances", buildQuery({ eq__user_id: user.id }));
      return (b as Tables<"leave_balances">[]) || [];
    },
    enabled: !!user,
  });

  const { data: presentToday = 0 } = useQuery<number>({
    queryKey: ["attendance", "today-count"],
    queryFn: async () => {
      const a = await apiList<Tables<"attendance">>("attendance", buildQuery({ eq__work_date: todayISO() }));
      return (a as Tables<"attendance">[] | null)?.length || 0;
    },
  });

  const { data: projects = [] } = useQuery<Tables<"projects">[]>({
    queryKey: ["projects", "home-active"],
    queryFn: async () => {
      const pr = await apiList<Tables<"projects">>("projects", buildQuery({ eq__status: "active" }));
      return (pr as Tables<"projects">[]) || [];
    },
  });

  const { data: myAttendance = [] } = useQuery<Tables<"attendance">[]>({
    queryKey: ["attendance", "mine"],
    queryFn: async () => {
      if (!user) return [];
      const ah = await apiList<Tables<"attendance">>("attendance", buildQuery({ eq__user_id: user.id, order: "work_date.desc", limit: 14 }));
      return ((ah as Tables<"attendance">[]) || []).reverse();
    },
    enabled: !!user,
  });

  const { data: recordings = [] } = useQuery<Tables<"meetings">[]>({
    // Shared cache key with the Meetings page — same scope=recordings source,
    // so Home only lists recordings the Meetings page lists (server filters
    // empty URLs, in-progress egress placeholders, and private recordings).
    queryKey: ["meetings", "recordings"],
    queryFn: async () => {
      try {
        const t = getToken();
        const r = await fetch(`${API_URL}/api/meetings?scope=recordings`, {
          headers: { ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        });
        if (r.ok) {
          const data = await r.json();
          return (Array.isArray(data) ? data : []) as Tables<"meetings">[];
        }
      } catch {}
      return [];
    },
  });

  const pending = useMemo(() => {
    if (isManager && user) {
      const direct = new Set(people.filter((pe) => pe.manager_id === user.id).map((pe) => pe.user_id));
      return allPending.filter((r) => direct.has(r.user_id) || !people.find((pe) => pe.user_id === r.user_id)?.manager_id);
    }
    return allPending;
  }, [allPending, isManager, user, people]);

  const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

  const decide = async (r: Tables<"leave_requests">, status: "approved" | "rejected") => {
    if (!user || !isManager) return;
    try {
      const t = getToken();
      const res = await fetch(`${API_URL}/api/leaves/${r.id}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Update failed");
    } catch (err: any) {
      return toast.error(err?.message || "Failed to update request");
    }
    toast.success(`Request ${status}`);
    queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
    queryClient.invalidateQueries({ queryKey: ["leave_balances"] });
  };

  const canApproveHome = (r: Tables<"leave_requests">) => {
    if (!user) return false;
    const boss = people.find((pe) => pe.user_id === r.user_id)?.manager_id ?? null;
    if (user.id === boss) return true;
    if (!boss && isAdmin) return true; // sysadmin fallback for top-of-org reports
    return false;
  };

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 12) return "Good morning";
    if (h < 17) return "Good afternoon";
    return "Good evening";
  }, []);

  const dueToday = openTasks.filter((t) => t.due_date && t.due_date <= todayISO()).length;
  const leaveLeft = balances.reduce((s, b) => s + (Number(b.total) - Number(b.used)), 0);
  const completionRate = tasks.length ? Math.round((doneTasks.length / tasks.length) * 100) : 0;

  // --- My Analytics (personal, last 14 days) ---
  const last14Keys = useMemo(() => {
    const keys: string[] = [];
    for (let i = 13; i >= 0; i--) keys.push(format(subDays(new Date(), i), "yyyy-MM-dd"));
    return keys;
  }, []);

  const taskStatusMix = useMemo(() => {
    const counts: Record<string, number> = {};
    openTasks.forEach((t) => {
      counts[t.status] = (counts[t.status] || 0) + 1;
    });
    return Object.entries(TASK_STATUS_LABELS)
      .filter(([key]) => key !== "done")
      .map(([key, label]) => ({ status: label, count: counts[key] || 0 }));
  }, [openTasks]);

  const completionTrend = useMemo(() => {
    return last14Keys.map((day) => ({
      date: day.slice(5),
      count: doneTasks.filter((t) => t.completed_at && t.completed_at.slice(0, 10) === day).length,
    }));
  }, [last14Keys, doneTasks]);

  const worksheetTrend = useMemo(() => {
    const myLogIds = new Set(myLogs.map((l) => l.id));
    const minsByLog: Record<string, number> = {};
    logEntries.forEach((e) => {
      if (!myLogIds.has(e.log_id)) return;
      const mins = typeof e.duration_minutes === "number" && e.duration_minutes > 0
        ? e.duration_minutes
        : parseDurationToMinutes(e.time);
      minsByLog[e.log_id] = (minsByLog[e.log_id] || 0) + mins;
    });
    return last14Keys.map((day) => {
      let mins = 0;
      myLogs.filter((l) => l.log_date === day).forEach((l) => { mins += minsByLog[l.id] || 0; });
      return { date: day.slice(5), hours: Math.round((mins / 60) * 10) / 10 };
    });
  }, [last14Keys, myLogs, logEntries]);

  const worksheetTotal = useMemo(
    () => Math.round(worksheetTrend.reduce((s, d) => s + d.hours, 0) * 10) / 10,
    [worksheetTrend]
  );

  const attendanceTrend = useMemo(() => {
    return myAttendance.map((a) => ({
      date: a.work_date ? a.work_date.slice(5) : "—",
      check_in: a.check_in ? fmtTime(a.check_in) : "—",
      hours: a.check_in && a.check_out
        ? Math.round(((new Date(a.check_out).getTime() - new Date(a.check_in).getTime()) / 3600000) * 10) / 10
        : 0,
    }));
  }, [myAttendance]);

  const attendanceChartConfig: ChartConfig = {
    hours: { label: "Hours", color: "hsl(var(--primary))" },
  };

  const completionChartConfig: ChartConfig = {
    count: { label: "Completed", color: "hsl(var(--primary))" },
  };

  const worksheetChartConfig: ChartConfig = {
    hours: { label: "Hours", color: "hsl(var(--primary))" },
  };

  return (
    <PageShell title="Home">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-medium">
            {greeting}, {profile?.full_name?.split(" ")[0] || "there"}
          </h2>
          <p className="text-[12px] text-muted-foreground">Here's what's happening in your workplace today.</p>
        </div>
        <div className="flex flex-wrap gap-2">
        {todayOffInfo?.isOffDay && !today?.check_in ? (
          <div className="flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[12px] font-medium text-amber-500">
            <CalendarDays className="h-3.5 w-3.5" /> Office Off ({todayOffInfo.holidayName})
          </div>
        ) : today?.check_in && !today?.check_out ? (
          <Button size="sm" variant="outline" className="h-9 text-[12px] gap-1.5" onClick={checkOut}>
            <LogOut className="h-3.5 w-3.5" /> Check Out
          </Button>
        ) : today?.check_out ? (
          <Button size="sm" variant="outline" className="h-9 text-[12px] gap-1.5" disabled>
            <Clock className="h-3.5 w-3.5" /> {today.status === "early_leave" || today.status === "early-leave" ? "Early Leave • Done" : "Day complete"}
          </Button>
        ) : (
          <Button size="sm" className="h-9 text-[12px] gap-1.5" onClick={() => checkIn("office")}>
            <LogIn className="h-3.5 w-3.5" /> Check In
          </Button>
        )}
        <Button asChild size="sm" variant="outline" className="h-9 text-[12px] gap-1.5">
          <Link to="/work?tab=tasks"><Plus className="h-3.5 w-3.5" /> Log Task</Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-9 text-[12px] gap-1.5">
          <Link to="/leaves?apply=leave"><CalendarDays className="h-3.5 w-3.5" /> Apply Leave</Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-9 text-[12px] gap-1.5">
          <Link to="/leaves?apply=wfh"><Laptop className="h-3.5 w-3.5" /> Work From Home</Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-9 text-[12px] gap-1.5">
          <Link to="/daily-log"><FileText className="h-3.5 w-3.5" /> Daily Log</Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-9 text-[12px] gap-1.5">
          <Link to="/meetings"><Video className="h-3.5 w-3.5" /> Start Meeting</Link>
        </Button>
        </div>
      </div>

      {/* KPI strip */}
      <KpiStrip
        cells={[
          <StatCard label="Tasks Due Today" value={dueToday} hint={`${openTasks.length} open · ${doneTasks.length} done (${completionRate}%)`} icon={CheckSquare} tone="warning" />,
          <StatCard
            label="Attendance"
            value={
              today?.check_in
                ? fmtTime(today.check_in)
                : todayOffInfo?.isOffDay
                ? "Office Off"
                : "Not in"
            }
            hint={
              todayOffInfo?.isOffDay && !today?.check_in
                ? `${todayOffInfo.holidayName} (Closed)`
                : today?.check_out
                ? today.status === "early_leave" || today.status === "early-leave"
                  ? `Early leave (Out ${fmtTime(today.check_out)})`
                  : `Out ${fmtTime(today.check_out)}`
                : today?.status
                ? `Status: ${today.status}`
                : "Check in to start"
            }
            icon={Clock}
            tone={
              today?.check_in
                ? today.status === "early_leave" || today.status === "early-leave"
                  ? "warning"
                  : "success"
                : todayOffInfo?.isOffDay
                ? "warning"
                : "primary"
            }
          />,
          <StatCard label="Leave Balance" value={leaveLeft} hint="days remaining" icon={CalendarDays} tone="info" />,
          <StatCard
            label={isManager ? "Pending Approvals" : "Team Present"}
            value={isManager ? pending.length : presentToday}
            hint={isManager ? "awaiting your action" : "checked in today"}
            icon={Users}
            tone="primary"
          />,
        ]}
      />

      {/* My Analytics — personal cards, merged from the retired Analytics page */}
      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard
          title={`Open tasks · ${openTasks.length}`}
          action={<Link to="/work?tab=tasks" className="text-[11px] text-primary hover:underline">View all</Link>}
        >
          {openTasks.length === 0 ? (
            <EmptyState text="No open tasks. Nice." />
          ) : (
            <div className="space-y-2">
              {taskStatusMix.map((s) => (
                <div key={s.status}>
                  <div className="mb-0.5 flex items-center justify-between text-[11px]">
                    <span className="text-muted-foreground">{s.status}</span>
                    <span className="font-medium">{s.count}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${openTasks.length ? Math.round((s.count / openTasks.length) * 100) : 0}%` }}
                    />
                  </div>
                </div>
              ))}
              <p className="pt-1 text-[11px] text-muted-foreground">
                {doneTasks.length} completed · {completionRate}% completion rate
              </p>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Tasks completed"
          action={<span className="text-[11px] text-muted-foreground">last 14 days</span>}
        >
          <ChartContainer config={completionChartConfig} className="h-44 w-full">
            <LineChart data={completionTrend}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={3} stroke="hsl(var(--muted-foreground))" />
              <YAxis allowDecimals={false} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" width={24} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Line type="monotone" dataKey="count" stroke="hsl(var(--primary))" strokeWidth={1.5} dot={{ r: 2 }} />
            </LineChart>
          </ChartContainer>
        </SectionCard>

        <SectionCard
          title={`Worksheet hours · ${worksheetTotal}h`}
          action={<Link to="/work?tab=worksheet" className="text-[11px] text-primary hover:underline">Open worksheet</Link>}
        >
          <ChartContainer config={worksheetChartConfig} className="h-44 w-full">
            <BarChart data={worksheetTrend}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={3} stroke="hsl(var(--muted-foreground))" />
              <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" width={28} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="hours" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} maxBarSize={14} />
            </BarChart>
          </ChartContainer>
        </SectionCard>
      </div>

      {/* Charts row */}
      <SectionCard title="My attendance hours" action={<span className="text-[11px] text-muted-foreground">last {attendanceTrend.length} days</span>}>
        {attendanceTrend.length === 0 ? (
          <EmptyState text="No attendance records yet." />
        ) : (
          <ChartContainer config={attendanceChartConfig} className="h-44 w-full">
            <LineChart data={attendanceTrend}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={2} stroke="hsl(var(--muted-foreground))" />
              <YAxis allowDecimals tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Line type="monotone" dataKey="hours" stroke="hsl(var(--primary))" strokeWidth={1.5} dot={{ r: 2 }} />
            </LineChart>
          </ChartContainer>
        )}
      </SectionCard>

      {/* Meeting recordings */}
      <SectionCard
        title="Meeting Recordings"
        action={<Link to="/meetings" className="text-[11px] text-primary hover:underline">Meetings</Link>}
      >
        {recordings.length === 0 ? (
          <EmptyState text="No recordings yet — start a recording from inside any meeting." />
        ) : (
          <div className="space-y-1">
            {recordings.slice(0, 6).map((mt) => {
              const processing = (mt.recording_url || "").startsWith("egress:");
              return (
                <div key={mt.id} className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-muted/60">
                  <Video className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-medium">{mt.title}</p>
                    <p className="text-[10px] text-muted-foreground">{new Date(mt.scheduled_at).toLocaleString()} · {mt.duration_minutes}m</p>
                  </div>
                  {processing ? (
                    <Chip tone="warning">processing…</Chip>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 text-[10px]"
                      onClick={() => {
                        setPreviewRecording({
                          file_path: mt.recording_url,
                          file_name: `${mt.title || "Meeting Recording"}.mp4`,
                          mime_type: "video/mp4",
                        });
                        setRecordingOpen(true);
                      }}
                    >
                      Play
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard
          title="My Tasks"
          action={<Link to="/work?tab=tasks" className="text-[11px] text-primary hover:underline">View all</Link>}
        >
          {openTasks.length === 0 ? (
            <EmptyState text="No open tasks. Nice." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[11px]">Task</TableHead>
                  <TableHead className="text-[11px]">Status</TableHead>
                  <TableHead className="text-[11px]">Due</TableHead>
                  <TableHead className="text-[11px] w-20">Priority</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {openTasks.slice(0, 6).map((t) => (
                  <TableRow key={t.id} className="cursor-pointer" onClick={() => navigate("/work?tab=tasks")}>
                    <TableCell className="text-[12px]">{t.title}</TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{TASK_STATUS_LABELS[t.status]}</TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{t.due_date || "—"}</TableCell>
                    <TableCell>
                      <Chip tone={t.priority === "high" ? "destructive" : t.priority === "medium" ? "warning" : "muted"}>
                        {t.priority}
                      </Chip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </SectionCard>

        <SectionCard
          title="Upcoming Meetings"
          action={<Link to="/meetings" className="text-[11px] text-primary hover:underline">View all</Link>}
        >
          {meetings.length === 0 ? (
            <EmptyState text="Nothing scheduled." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[11px]">Meeting</TableHead>
                  <TableHead className="text-[11px]">When</TableHead>
                  <TableHead className="text-[11px]">Host</TableHead>
                  <TableHead className="text-[11px] w-12"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {meetings.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="text-[12px]">{m.title}</TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleString()}</TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{nameOf(m.created_by)}</TableCell>
                    <TableCell>
                      {m.meeting_link && (
                        <a href={m.meeting_link} target="_blank" rel="noreferrer" className="text-[11px] text-primary hover:underline">Join</a>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </SectionCard>

        <SectionCard
          title="Active Projects"
          action={<Link to="/projects" className="text-[11px] text-primary hover:underline">View all</Link>}
        >
          {projects.length === 0 ? (
            <EmptyState text="No active projects yet." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[11px]">Project</TableHead>
                  <TableHead className="text-[11px]">Client</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {projects.slice(0, 6).map((p) => (
                  <TableRow key={p.id} className="cursor-pointer" onClick={() => navigate(`/projects/${p.id}`)}>
                    <TableCell className="text-[12px]">{p.name}</TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{p.client_name || "Internal"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </SectionCard>

        <SectionCard
          title={isManager ? "Approvals Waiting" : "My Leave Requests"}
          action={<Link to="/leaves" className="text-[11px] text-primary hover:underline">Open inbox</Link>}
        >
          {(isManager ? pending : pending.filter((r) => r.user_id === user?.id)).length === 0 ? (
            <EmptyState text="Nothing pending." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[11px]">Request</TableHead>
                  <TableHead className="text-[11px]">Dates</TableHead>
                  {isManager && <TableHead className="text-[11px] w-28"></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {(isManager ? pending : pending.filter((r) => r.user_id === user?.id))
                  .slice(0, 6)
                  .map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="text-[12px]">{nameOf(r.user_id)} · {r.is_wfh ? "WFH" : "Leave"}</TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">{r.from_date} → {r.to_date}</TableCell>
                      {isManager && canApproveHome(r) && (
                        <TableCell>
                          <div className="flex gap-1">
                            <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={() => decide(r, "approved")}><Check className="h-3 w-3" /> Approve</Button>
                            <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={() => decide(r, "rejected")}><X className="h-3 w-3" /> Reject</Button>
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          )}
        </SectionCard>
      </div>

      <FilePreview file={previewRecording as any} open={recordingOpen} onOpenChange={setRecordingOpen} />
    </PageShell>
  );
}

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { AppLayout } from "@/components/AppLayout";
import { ChartContainer, ChartTooltip, ChartTooltipContent, ChartLegend, ChartLegendContent, type ChartConfig } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { apiList } from "@/lib/api";
import { format, subDays, parseISO, startOfDay } from "date-fns";
import type { Tables } from "@/lib/db-types";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  PieChart, Pie, Cell,
  LineChart, Line,
  AreaChart, Area,
} from "recharts";

type TaskRow = Tables<"tasks">;
type IssueRow = Tables<"issues">;
type ProjectRow = Tables<"projects">;
type AttendanceRow = Tables<"attendance">;
type DailyLogRow = Tables<"daily_logs">;

const TASK_STATUS_LABELS: Record<string, string> = { todo: "To Do", in_progress: "In Progress", blocked: "Blocked", done: "Done" };
const TASK_STATUS_COLORS: Record<string, string> = {
  todo: "hsl(234, 55%, 60%)", in_progress: "hsl(38, 92%, 50%)",
  blocked: "hsl(0, 72%, 51%)", done: "hsl(142, 70%, 40%)",
};
const ISSUE_STATUS_LABELS: Record<string, string> = { open: "Open", in_progress: "In Progress", resolved: "Resolved" };
const ISSUE_STATUS_COLORS: Record<string, string> = {
  open: "hsl(0, 72%, 51%)", in_progress: "hsl(38, 92%, 50%)", resolved: "hsl(142, 70%, 40%)",
};
const SEVERITY_LABELS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
const SEVERITY_COLORS: Record<string, string> = {
  low: "hsl(142, 70%, 40%)", medium: "hsl(38, 92%, 50%)",
  high: "hsl(25, 95%, 53%)", critical: "hsl(0, 72%, 51%)",
};
const PROJECT_STATUS_COLORS: Record<string, string> = {
  active: "hsl(142, 70%, 40%)", "on-hold": "hsl(38, 92%, 50%)", completed: "hsl(234, 55%, 60%)",
};

export default function Analytics() {
  const { data: tasks = [], isLoading: tLoading } = useQuery<TaskRow[]>({
    queryKey: ["tasks"],
    queryFn: () => apiList<TaskRow>("tasks") as Promise<TaskRow[]>,
  });

  const { data: issues = [], isLoading: iLoading } = useQuery<IssueRow[]>({
    queryKey: ["issues"],
    queryFn: () => apiList<IssueRow>("issues") as Promise<IssueRow[]>,
  });

  const { data: projects = [], isLoading: pLoading } = useQuery<ProjectRow[]>({
    queryKey: ["projects"],
    queryFn: () => apiList<ProjectRow>("projects") as Promise<ProjectRow[]>,
  });

  const { data: attendance = [], isLoading: aLoading } = useQuery<AttendanceRow[]>({
    queryKey: ["attendance"],
    queryFn: () => apiList<AttendanceRow>("attendance") as Promise<AttendanceRow[]>,
  });

  const { data: dailyLogs = [], isLoading: dLoading } = useQuery<DailyLogRow[]>({
    queryKey: ["daily_logs"],
    queryFn: () => apiList<DailyLogRow>("daily_logs") as Promise<DailyLogRow[]>,
  });

  const loading = tLoading || iLoading || pLoading || aLoading || dLoading;

  const stats = useMemo(() => {
    const total = tasks.length;
    const done = tasks.filter((t) => t.status === "done").length;
    const completionRate = total ? Math.round((done / total) * 100) : 0;
    const openIssues = issues.filter((i) => i.status !== "resolved").length;
    const activeProjects = projects.filter((p) => p.status === "active").length;
    const present = attendance.filter((a) => a.status === "present").length;
    const attendanceRate = attendance.length ? Math.round((present / attendance.length) * 100) : 0;
    return { totalTasks: total, completionRate, openIssues, activeProjects, attendanceRate };
  }, [tasks, issues, projects, attendance]);

  const taskStatusData = useMemo(() => {
    const counts: Record<string, number> = {};
    tasks.forEach((t) => { counts[t.status] = (counts[t.status] || 0) + 1; });
    return Object.entries(TASK_STATUS_LABELS).map(([key, label]) => ({ status: label, count: counts[key] || 0, fill: TASK_STATUS_COLORS[key] }));
  }, [tasks]);
  const taskStatusConfig: ChartConfig = Object.fromEntries(Object.entries(TASK_STATUS_LABELS).map(([k, label]) => [k, { label, color: TASK_STATUS_COLORS[k] }]));

  const issueSeverityData = useMemo(() => {
    const counts: Record<string, number> = {};
    issues.forEach((i) => { counts[i.severity] = (counts[i.severity] || 0) + 1; });
    return Object.entries(SEVERITY_LABELS).map(([key, label]) => ({ name: label, value: counts[key] || 0, fill: SEVERITY_COLORS[key] }));
  }, [issues]);
  const issueSeverityConfig: ChartConfig = Object.fromEntries(Object.entries(SEVERITY_LABELS).map(([k, label]) => [k, { label, color: SEVERITY_COLORS[k] }]));

  const issueStatusData = useMemo(() => {
    const counts: Record<string, number> = {};
    issues.forEach((i) => { counts[i.status] = (counts[i.status] || 0) + 1; });
    return Object.entries(ISSUE_STATUS_LABELS).map(([key, label]) => ({ status: label, count: counts[key] || 0, fill: ISSUE_STATUS_COLORS[key] }));
  }, [issues]);
  const issueStatusConfig: ChartConfig = Object.fromEntries(Object.entries(ISSUE_STATUS_LABELS).map(([k, label]) => [k, { label, color: ISSUE_STATUS_COLORS[k] }]));

  const completionTrend = useMemo(() => {
    const days: Record<string, number> = {};
    for (let i = 29; i >= 0; i--) days[format(subDays(new Date(), i), "MMM dd")] = 0;
    tasks.forEach((t) => {
      if (!t.completed_at) return;
      const key = format(parseISO(t.completed_at), "MMM dd");
      if (key in days) days[key]++;
    });
    return Object.entries(days).map(([date, count]) => ({ date, count }));
  }, [tasks]);
  const completionTrendConfig: ChartConfig = { count: { label: "Tasks completed", color: "hsl(142, 70%, 40%)" } };

  const attendanceTrend = useMemo(() => {
    const days: Record<string, { present: number; late: number; total: number }> = {};
    attendance.forEach((a) => {
      const key = format(parseISO(a.work_date + "T00:00:00"), "MMM dd");
      if (!days[key]) days[key] = { present: 0, late: 0, total: 0 };
      days[key].total++;
      if (a.status === "present") days[key].present++;
      else if (a.status === "late") days[key].late++;
    });
    const entries = Object.entries(days).sort(([a], [b]) => parseISO(a).getTime() - parseISO(b).getTime());
    return entries.map(([date, v]) => ({ date, present: v.present, late: v.late, absent: Math.max(0, v.total - v.present - v.late) }));
  }, [attendance]);
  const attendanceConfig: ChartConfig = {
    present: { label: "Present", color: "hsl(142, 70%, 40%)" },
    late: { label: "Late", color: "hsl(38, 92%, 50%)" },
  };

  const projectHealth = useMemo(() => {
    const doneByProject: Record<string, number> = {};
    const totalByProject: Record<string, number> = {};
    tasks.forEach((t) => {
      if (!t.project_id) return;
      totalByProject[t.project_id] = (totalByProject[t.project_id] || 0) + 1;
      if (t.status === "done") doneByProject[t.project_id] = (doneByProject[t.project_id] || 0) + 1;
    });
    return projects.map((p) => {
      const total = totalByProject[p.id] || 0;
      const done = doneByProject[p.id] || 0;
      return { name: p.name, completion: total ? Math.round((done / total) * 100) : 0, fill: PROJECT_STATUS_COLORS[p.status] || "hsl(234, 55%, 60%)" };
    }).filter((p) => p.completion > 0 || projects.some((pr) => pr.name === p.name));
  }, [tasks, projects]);
  const projectHealthConfig: ChartConfig = { completion: { label: "Completion %", color: "hsl(142, 70%, 40%)" } };

  const openVsResolved = useMemo(() => {
    const result: { date: string; open: number; resolved: number }[] = [];
    for (let i = 29; i >= 0; i--) {
      const day = startOfDay(subDays(new Date(), i));
      let open = 0, resolved = 0;
      issues.forEach((iss) => {
        if (parseISO(iss.created_at) <= day) {
          if (iss.status === "resolved") resolved++;
          else open++;
        }
      });
      result.push({ date: format(day, "MMM dd"), open, resolved });
    }
    return result;
  }, [issues]);
  const openVsResolvedConfig: ChartConfig = { open: { label: "Open", color: "hsl(0, 72%, 51%)" }, resolved: { label: "Resolved", color: "hsl(142, 70%, 40%)" } };

  const logActivity = useMemo(() => {
    const days: { date: string; label: string; logs: number; blockers: number }[] = [];
    for (let i = 29; i >= 0; i--) {
      const d = format(subDays(new Date(), i), "yyyy-MM-dd");
      days.push({ date: d, label: d.slice(5), logs: 0, blockers: 0 });
    }
    dailyLogs.forEach((l) => {
      const found = days.find((d) => d.date === l.log_date);
      if (found) {
        found.logs += 1;
        if (l.blockers?.trim()) found.blockers += 1;
      }
    });
    return days;
  }, [dailyLogs]);
  const logActivityConfig: ChartConfig = {
    logs: { label: "Logs", color: "hsl(234, 55%, 60%)" },
    blockers: { label: "Blockers", color: "hsl(0, 72%, 51%)" },
  };

  if (loading) {
    return (
      <AppLayout>
        <div className="flex flex-col h-full">
          <div className="px-4 md:px-6 h-11 border-b border-border flex items-center">
            <Skeleton className="h-4 w-24" />
          </div>
          <div className="p-4 md:p-6 space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-px bg-border rounded-md overflow-hidden">
              {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 mt-4">
              <Skeleton className="h-[220px] w-full rounded-md animate-pulse" />
              <Skeleton className="h-[220px] w-full rounded-md animate-pulse" />
              <Skeleton className="h-[260px] w-full rounded-md animate-pulse" />
              <Skeleton className="h-[220px] w-full rounded-md animate-pulse" />
              <Skeleton className="h-[220px] w-full rounded-md animate-pulse" />
              <Skeleton className="h-[220px] w-full rounded-md animate-pulse" />
              <Skeleton className="h-[220px] w-full rounded-md animate-pulse" />
              <Skeleton className="h-[260px] w-full rounded-md animate-pulse" />
            </div>
          </div>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="flex flex-col h-full">
        <div className="px-4 md:px-6 h-11 border-b border-border flex items-center shrink-0">
          <h1 className="text-[13px] font-medium">Analytics</h1>
        </div>

        <div className="flex-1 overflow-auto">
          <div className="p-4 md:p-6 space-y-4 max-w-[1400px]">
            {/* Stats */}
            <div className="overflow-hidden rounded-md border border-border bg-card">
              <div className="grid grid-cols-2 lg:grid-cols-5 divide-x divide-y lg:divide-y-0 divide-border">
                {[
                  { label: "Tasks", value: stats.totalTasks },
                  { label: "Task completion", value: `${stats.completionRate}%` },
                  { label: "Open issues", value: stats.openIssues },
                  { label: "Active projects", value: stats.activeProjects },
                  { label: "Attendance rate", value: `${stats.attendanceRate}%` },
                ].map((stat) => (
                  <div key={stat.label} className="px-4 py-3">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{stat.label}</p>
                    <p className="text-[22px] font-medium mt-1.5 leading-none">{stat.value}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Charts grid */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Task status Bar */}
              <div className="overflow-hidden rounded-md border border-border bg-card group">
                <div className="border-b border-border bg-muted/30 px-3 h-9 flex items-center justify-between">
                  <p className="text-[12px] font-medium">Task status</p>
                  <p className="text-[10px] text-muted-foreground">across workflow stages</p>
                </div>
                <div className="p-3">
                  <ChartContainer config={taskStatusConfig} className="h-[220px] w-full group-hover:bg-muted/50 transition-colors">
                    <BarChart data={taskStatusData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="status" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} width={28} />
                      <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "hsl(var(--muted)/0.3)" }} />
                      <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={42}>
                        {taskStatusData.map((e, i) => <Cell key={i} fill={e.fill} />)}
                      </Bar>
                    </BarChart>
                  </ChartContainer>
                </div>
              </div>

              {/* Issue severity Pie */}
              <div className="overflow-hidden rounded-md border border-border bg-card group">
                <div className="border-b border-border bg-muted/30 px-3 h-9 flex items-center justify-between">
                  <p className="text-sm font-medium">Issue severity</p>
                  <p className="text-[10px] text-muted-foreground">by reported issues</p>
                </div>
                <div className="p-3">
                  <ChartContainer config={issueSeverityConfig} className="h-[220px] w-full group-hover:bg-muted/50 transition-colors">
                    <PieChart>
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <Pie data={issueSeverityData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={52} outerRadius={84} paddingAngle={3}>
                        {issueSeverityData.map((e, i) => <Cell key={i} fill={e.fill} stroke="hsl(var(--card))" strokeWidth={2} />)}
                      </Pie>
                      <ChartLegend content={<ChartLegendContent nameKey="name" className="text-[11px] flex-wrap" />} verticalAlign="bottom" />
                    </PieChart>
                  </ChartContainer>
                </div>
              </div>

              {/* Completion trend Line */}
              <div className="overflow-hidden rounded-md border border-border bg-card group">
                <div className="border-b border-border bg-muted/30 px-3 h-2 flex items-center justify-between">
                  <p className="text-[12px] font-medium">Task completion trend</p>
                  <p className="text-[10px] text-muted-foreground">last 30 days</p>
                </div>
                <div className="p-3">
                  <ChartContainer config={completionTrendConfig} className="h-[220px] w-full group-hover:bg-muted/50 transition-colors">
                    <LineChart data={completionTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={4} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} width={28} />
                      <ChartTooltip content={<ChartTooltipContent />} cursor={{ stroke: "hsl(var(--border))" }} />
                      <Line type="monotone" dataKey="count" stroke="hsl(142, 70%, 40%)" strokeWidth={2} dot={{ r: 2, fill: "hsl(142, 70%, 40%)", strokeWidth: 0 }} activeDot={{ r: 4 }} />
                    </LineChart>
                  </ChartContainer>
                </div>
              </div>

              {/* Attendance trend */}
              <div className="overflow-hidden rounded-md border border-border bg-card group">
                <div className="border-b border-border bg-muted/30 px-3 h-2 flex items-center justify-between">
                  <p className="text-[12px] font-medium">Attendance trend</p>
                  <p className="text-[10px] text-muted-foreground">present vs late</p>
                </div>
                <div className="p-3">
                  <ChartContainer config={attendanceConfig} className="h-[220px] w-full group-hover:bg-muted/50 transition-colors">
                    <AreaChart data={attendanceTrend}>
                      <defs>
                        <linearGradient id="fillPresent" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="hsl(142, 70%, 40%)" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="hsl(142, 70%, 40%)" stopOpacity={0.02} />
                        </linearGradient>
                        <linearGradient id="fillLate" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="hsl(38, 92%, 50%)" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="hsl(38, 92%, 50%)" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={1} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} width={28} />
                      <ChartTooltip content={<ChartTooltipContent />} cursor={{ stroke: "hsl(var(--border))" }} />
                      <Area type="monotone" dataKey="present" stackId="1" stroke="hsl(142, 70%, 40%)" fill="url(#fillPresent)" strokeWidth={2} />
                      <Area type="monotone" dataKey="late" stackId="1" stroke="hsl(38, 92%, 50%)" fill="url(#fillLate)" strokeWidth={2} />
                      <ChartLegend content={<ChartLegendContent nameKey="name" className="text-[12px]" />} verticalAlign="bottom" />
                    </AreaChart>
                  </ChartContainer>
                </div>
              </div>

              {/* Project health */}
              <div className="overflow-hidden rounded-md border border-border bg-card group">
                <div className="border-b border-border bg-muted/30 px-3 h-2 flex items-center justify-between">
                  <p className="text-[12px] font-medium">Project health</p>
                  <p className="text-[10px] text-muted-foreground">completion per project</p>
                </div>
                <div className="p-3">
                  <ChartContainer config={projectHealthConfig} className="h-[260px] w-full group-hover:bg-muted/50 transition-colors">
                    <BarChart data={projectHealth} layout="vertical" margin={{ left: 8, right: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                      <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                      <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "hsl(var(--muted))" }} />
                      <Bar dataKey="completion" radius={[0, 4, 4, 0]} maxBarSize={16}>
                        {projectHealth.map((e, i) => <Cell key={i} fill={e.fill} />)}
                      </Bar>
                    </BarChart>
                  </ChartContainer>
                </div>
              </div>

              {/* Open vs resolved */}
              <div className="overflow-hidden rounded-md border border-border bg-card group">
                <div className="border-b border-border bg-muted/30 px-3 h-2 flex items-center justify-between">
                  <p className="text-[12px] font-medium">Issue open vs resolved</p>
                  <p className="text-[10px] text-muted-foreground">last 30 days</p>
                </div>
                <div className="p-3">
                  <ChartContainer config={openVsResolvedConfig} className="h-[220px] w-full group-hover:bg-muted/50 transition-colors">
                    <AreaChart data={openVsResolved}>
                      <defs>
                        <linearGradient id="fillOpen" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="hsl(0, 72%, 51%)" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="hsl(0, 72%, 51%)" stopOpacity={0.02} />
                        </linearGradient>
                        <linearGradient id="fillResolved" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="hsl(142, 70%, 40%)" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="hsl(142, 70%, 40%)" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={4} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} width={28} />
                      <ChartTooltip content={<ChartTooltipContent />} cursor={{ stroke: "hsl(var(--border))" }} />
                      <Area type="monotone" dataKey="open" stackId="1" stroke="hsl(0, 72%, 51%)" fill="url(#fillOpen)" strokeWidth={2} />
                      <Area type="monotone" dataKey="resolved" stackId="1" stroke="hsl(142, 70%, 40%)" fill="url(#fillResolved)" strokeWidth={2} />
                    </AreaChart>
                  </ChartContainer>
                </div>
              </div>

              {/* Issue status */}
              <div className="overflow-hidden rounded-md border border-border bg-card group">
                <div className="border-b border-border bg-muted/30 px-3 h-2 flex items-center justify-between">
                  <p className="text-[12px] font-medium">Issues by status</p>
                  <p className="text-[10px] text-muted-foreground">across the lifecycle</p>
                </div>
                <div className="p-3">
                  <ChartContainer config={issueStatusConfig} className="h-[220px] w-full group-hover:bg-muted/50 transition-colors">
                    <BarChart data={issueStatusData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="status" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} width={28} />
                      <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "hsl(var(--muted))" }} />
                      <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={42}>
                        {issueStatusData.map((e, i) => <Cell key={i} fill={e.fill} />)}
                      </Bar>
                    </BarChart>
                  </ChartContainer>
                </div>
              </div>

              {/* Daily log activity */}
              <div className="overflow-hidden rounded-md border border-border bg-card group">
                <div className="border-b border-border bg-muted/30 px-3 h-2 flex items-center justify-between">
                  <p className="text-[12px] font-medium">Daily log activity</p>
                  <p className="text-[10px] text-muted-foreground">last 30 days Â· logs vs blockers</p>
                </div>
                <div className="p-3">
                  <ChartContainer config={logActivityConfig} className="h-[220px] w-full group-hover:bg-muted/50 transition-colors">
                    <BarChart data={logActivity} margin={{ left: 8, right: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={4} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} width={28} />
                      <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "hsl(var(--muted))" }} />
                      <ChartLegend content={<ChartLegendContent nameKey="name" className="text-[12px]" />} verticalAlign="bottom" />
                      <Bar dataKey="logs" fill="hsl(234, 55%, 60%)" radius={[4, 4, 0, 0]} maxBarSize={16} />
                      <Bar dataKey="blockers" fill="hsl(0, 72%, 51%)" radius={[4, 4, 0, 0]} maxBarSize={16} />
                    </BarChart>
                  </ChartContainer>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}

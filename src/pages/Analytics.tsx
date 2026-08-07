import { useEffect, useMemo, useState } from "react";
import { AppLayout } from "@/components/AppLayout";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { format, subDays, parseISO, startOfDay } from "date-fns";
import type { Tables } from "@/integrations/supabase/types";
import { useNeonCharts } from "@/hooks/use-neon-charts";
import { NeonPatternDefs, neonPatternId } from "@/components/NeonPatternDefs";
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

const NEON_COLORS = [
  ...Object.values(TASK_STATUS_COLORS),
  ...Object.values(ISSUE_STATUS_COLORS),
  ...Object.values(SEVERITY_COLORS),
  ...Object.values(PROJECT_STATUS_COLORS),
  "hsl(280, 60%, 55%)",
];

export default function Analytics() {
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [issues, setIssues] = useState<IssueRow[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const { getFill } = useNeonCharts();

  useEffect(() => {
    Promise.all([
      supabase.from("tasks").select("*"),
      supabase.from("issues").select("*"),
      supabase.from("projects").select("*"),
      supabase.from("attendance").select("*"),
    ]).then(([t, i, p, a]) => {
      setTasks(t.data ?? []);
      setIssues(i.data ?? []);
      setProjects(p.data ?? []);
      setAttendance(a.data ?? []);
      setLoading(false);
    });
  }, []);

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
          <NeonPatternDefs colors={NEON_COLORS} />
          <div className="p-4 md:p-6 space-y-6 max-w-[1400px]">
            {/* Stats */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-px bg-border rounded-md overflow-hidden">
              {[
                { label: "Tasks", value: stats.totalTasks },
                { label: "Task completion", value: `${stats.completionRate}%` },
                { label: "Open issues", value: stats.openIssues },
                { label: "Active projects", value: stats.activeProjects },
                { label: "Attendance rate", value: `${stats.attendanceRate}%` },
              ].map((stat) => (
                <div key={stat.label} className="bg-background p-4">
                  <p className="text-[12px] text-muted-foreground">{stat.label}</p>
                  <p className="text-2xl font-medium mt-1">{stat.value}</p>
                </div>
              ))}
            </div>

            {/* Charts grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-border rounded-md overflow-hidden">
              {/* Task status Bar */}
              <div className="bg-background p-4">
                <p className="text-[13px] font-medium mb-1">Task status</p>
                <p className="text-[12px] text-muted-foreground mb-4">Distribution across workflow stages</p>
                <ChartContainer config={taskStatusConfig} className="h-[220px] w-full">
                  <BarChart data={taskStatusData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="status" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar dataKey="count" radius={0}>
                      {taskStatusData.map((e, i) => <Cell key={i} {...getFill(e.fill)} />)}
                    </Bar>
                  </BarChart>
                </ChartContainer>
              </div>

              {/* Issue severity Pie */}
              <div className="bg-background p-4">
                <p className="text-[13px] font-medium mb-1">Issue severity</p>
                <p className="text-[12px] text-muted-foreground mb-4">Breakdown of reported issues by severity</p>
                <ChartContainer config={issueSeverityConfig} className="h-[220px] w-full">
                  <PieChart>
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Pie data={issueSeverityData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={50} outerRadius={80} paddingAngle={2}>
                      {issueSeverityData.map((e, i) => <Cell key={i} {...getFill(e.fill)} />)}
                    </Pie>
                  </PieChart>
                </ChartContainer>
              </div>

              {/* Completion trend Line */}
              <div className="bg-background p-4">
                <p className="text-[13px] font-medium mb-1">Task completion trend</p>
                <p className="text-[12px] text-muted-foreground mb-4">Tasks completed per day (last 30 days)</p>
                <ChartContainer config={completionTrendConfig} className="h-[220px] w-full">
                  <LineChart data={completionTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={4} stroke="hsl(var(--muted-foreground))" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Line type="monotone" dataKey="count" stroke="hsl(142, 70%, 40%)" strokeWidth={1.5} dot={{ r: 2 }} />
                  </LineChart>
                </ChartContainer>
              </div>

              {/* Attendance trend */}
              <div className="bg-background p-4">
                <p className="text-[13px] font-medium mb-1">Attendance trend</p>
                <p className="text-[12px] text-muted-foreground mb-4">Present vs late over the last 14 working days</p>
                <ChartContainer config={attendanceConfig} className="h-[220px] w-full">
                  <AreaChart data={attendanceTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={1} stroke="hsl(var(--muted-foreground))" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Area type="monotone" dataKey="present" stackId="1" stroke="hsl(142, 70%, 40%)" fill={`url(#${neonPatternId("hsl(142, 70%, 40%)")})`} fillOpacity={1} strokeWidth={1.5} />
                    <Area type="monotone" dataKey="late" stackId="1" stroke="hsl(38, 92%, 50%)" fill={`url(#${neonPatternId("hsl(38, 92%, 50%)")})`} fillOpacity={1} strokeWidth={1.5} />
                  </AreaChart>
                </ChartContainer>
              </div>

              {/* Project health */}
              <div className="bg-background p-4">
                <p className="text-[13px] font-medium mb-1">Project health</p>
                <p className="text-[12px] text-muted-foreground mb-4">Task completion rate per project</p>
                <ChartContainer config={projectHealthConfig} className="h-[220px] w-full">
                  <BarChart data={projectHealth} layout="vertical" margin={{ left: 8, right: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                    <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar dataKey="completion" radius={0}>
                      {projectHealth.map((e, i) => <Cell key={i} {...getFill(e.fill)} />)}
                    </Bar>
                  </BarChart>
                </ChartContainer>
              </div>

              {/* Open vs resolved */}
              <div className="bg-background p-4">
                <p className="text-[13px] font-medium mb-1">Issue open vs resolved</p>
                <p className="text-[12px] text-muted-foreground mb-4">Cumulative counts over the last 30 days</p>
                <ChartContainer config={openVsResolvedConfig} className="h-[220px] w-full">
                  <AreaChart data={openVsResolved}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={4} stroke="hsl(var(--muted-foreground))" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Area type="monotone" dataKey="open" stackId="1" stroke="hsl(0, 72%, 51%)" fill={`url(#${neonPatternId("hsl(0, 72%, 51%)")})`} fillOpacity={1} strokeWidth={1.5} />
                    <Area type="monotone" dataKey="resolved" stackId="1" stroke="hsl(142, 70%, 40%)" fill={`url(#${neonPatternId("hsl(142, 70%, 40%)")})`} fillOpacity={1} strokeWidth={1.5} />
                  </AreaChart>
                </ChartContainer>
              </div>

              {/* Issue status */}
              <div className="bg-background p-4 lg:col-span-2">
                <p className="text-[13px] font-medium mb-1">Issues by status</p>
                <p className="text-[12px] text-muted-foreground mb-4">Distribution across the issue lifecycle</p>
                <ChartContainer config={issueStatusConfig} className="h-[220px] w-full">
                  <BarChart data={issueStatusData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="status" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar dataKey="count" radius={0}>
                      {issueStatusData.map((e, i) => <Cell key={i} {...getFill(e.fill)} />)}
                    </Bar>
                  </BarChart>
                </ChartContainer>
              </div>
            </div>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}

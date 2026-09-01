import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { apiList } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory } from "@/hooks/use-workplace";
import {
  TASK_STATUS_LABELS,
  PRIORITY_LABELS,
  PRIORITY_HEX,
  isOverdue,
  overdueDays,
  todayISO,
} from "@/hooks/use-workplace";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  PieChart, Pie, Cell,
  AreaChart, Area,
} from "recharts";
import { format, subDays, parseISO, differenceInDays } from "date-fns";
import type { Tables } from "@/lib/db-types";
import { PageShell, Chip } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import {
  Loader2, ArrowLeft, Printer, Download, Clock,
  AlertTriangle, CheckCircle2, TrendingUp, TrendingDown,
  PenLine, Save, Activity, FileText,
} from "lucide-react";

type Project = Tables<"projects">;
type TaskRow = Tables<"tasks">;

const S: Record<string, string> = {
  todo: "#64748b", in_progress: "#38bdf8",
  in_review: "#f59e0b", issue_found: "#ef4444", completed: "#22c55e",
};

const NOTES_KEY = (pid: string) => `mk_report_notes_${pid}`;

// ═══════════════════════════════════════════════════════════════
export default function ProjectReport() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { nameOf } = useDirectory();
  const docRef = useRef<HTMLDivElement>(null);

  const [project, setProject] = useState<Project | null>(null);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [members, setMembers] = useState<Tables<"project_members">[]>([]);
  const [files, setFiles] = useState<Tables<"workplace_files">[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  // ── Manual notes ──
  const [notes, setNotes] = useState("");
  const [notesSaved, setNotesSaved] = useState(true);

  useEffect(() => {
    if (!id) return;
    const saved = localStorage.getItem(NOTES_KEY(id));
    if (saved) setNotes(saved);
  }, [id]);

  const handleNotesChange = useCallback((v: string) => {
    setNotes(v);
    setNotesSaved(false);
  }, []);

  const saveNotes = useCallback(() => {
    if (id) {
      localStorage.setItem(NOTES_KEY(id), notes);
      setNotesSaved(true);
    }
  }, [id, notes]);

  // ── Data ──
  useEffect(() => {
    (async () => {
      try {
        const [projRes, taskRes, memRes, fileRes] = await Promise.all([
          apiList("projects", `?eq=${id}`, true),
          apiList("tasks", `?eq__project_id=${id}`),
          apiList("project_members", `?eq__project_id=${id}`),
          apiList("workplace_files", `?eq__project_id=${id}`),
        ]);
        setProject(projRes ?? null);
        setTasks(taskRes);
        setMembers(memRes);
        setFiles(fileRes);
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  // ── Stats ──
  const s = useMemo(() => {
    const total = tasks.length;
    const completed = tasks.filter((t) => t.status === "completed").length;
    const inProgress = tasks.filter((t) => t.status === "in_progress").length;
    const inReview = tasks.filter((t) => t.status === "in_review").length;
    const issueFound = tasks.filter((t) => t.status === "issue_found").length;
    const todo = tasks.filter((t) => t.status === "todo").length;
    const progress = total > 0 ? Math.round((completed / total) * 100) : 0;

    const overdue = tasks.filter((t) => t.status !== "completed" && isOverdue(t.due_date));
    const overdueTotal = overdue.length;
    const maxDelay = overdueTotal ? Math.max(...overdue.map((t) => overdueDays(t.due_date))) : 0;
    const avgDelay = overdueTotal ? Math.round(overdue.reduce((s, t) => s + overdueDays(t.due_date), 0) / overdueTotal) : 0;

    const startStr = project?.start_date;
    const endStr = project?.end_date;
    let projectDays = 0, elapsedDays = 0, timelinePct = 0;
    if (startStr) {
      const start = new Date(startStr);
      const end = endStr ? new Date(endStr) : new Date();
      projectDays = differenceInDays(end, start) + 1;
      elapsedDays = differenceInDays(new Date(), start) + 1;
      timelinePct = Math.min(100, Math.round((elapsedDays / projectDays) * 100));
    }

    const byMember: Record<string, { total: number; completed: number; inProgress: number; overdue: number }> = {};
    tasks.forEach((t) => {
      const uid = t.assigned_to || "unassigned";
      if (!byMember[uid]) byMember[uid] = { total: 0, completed: 0, inProgress: 0, overdue: 0 };
      byMember[uid].total++;
      if (t.status === "completed") byMember[uid].completed++;
      if (t.status === "in_progress") byMember[uid].inProgress++;
      if (t.status !== "completed" && isOverdue(t.due_date)) byMember[uid].overdue++;
    });

    const byType: Record<string, number> = {};
    tasks.forEach((t) => {
      const tp = (t as any).task_type || "engineering";
      byType[tp] = (byType[tp] || 0) + 1;
    });

    return { total, completed, inProgress, inReview, issueFound, todo, progress, overdue, overdueTotal, maxDelay, avgDelay, projectDays, elapsedDays, timelinePct, byMember, byType };
  }, [tasks, project]);

  // ── Activity feed (what's going on) ──
  const activityFeed = useMemo(() => {
    const events: { time: string; text: string; type: "done" | "progress" | "issue" | "created" | "file" }[] = [];
    tasks.forEach((t) => {
      if (t.completed_at) {
        events.push({ time: t.completed_at, text: `"${t.title}" marked completed`, type: "done" });
      } else if (t.status === "in_progress") {
        events.push({ time: t.updated_at || t.created_at || "", text: `"${t.title}" is in progress`, type: "progress" });
      } else if (t.status === "issue_found") {
        events.push({ time: t.updated_at || t.created_at || "", text: `Issue found on "${t.title}"`, type: "issue" });
      }
    });
    files.forEach((f) => {
      if (f.created_at) {
        events.push({ time: f.created_at, text: `File "${f.file_name}" uploaded`, type: "file" });
      }
    });
    events.sort((a, b) => (b.time > a.time ? 1 : -1));
    return events.slice(0, 20);
  }, [tasks, files]);

  // ── Chart data ──
  const statusData = useMemo(() => {
    const c: Record<string, number> = {};
    tasks.forEach((t) => { c[t.status] = (c[t.status] || 0) + 1; });
    return Object.keys(TASK_STATUS_LABELS).map((k) => ({ status: TASK_STATUS_LABELS[k], count: c[k] || 0, fill: S[k] })).filter((d) => d.count > 0);
  }, [tasks]);

  const priorityData = useMemo(() => {
    const c: Record<string, number> = {};
    tasks.forEach((t) => { c[t.priority] = (c[t.priority] || 0) + 1; });
    return Object.keys(PRIORITY_LABELS).map((k) => ({ name: PRIORITY_LABELS[k], value: c[k] || 0, fill: PRIORITY_HEX[k] })).filter((d) => d.value > 0);
  }, [tasks]);

  const trendData = useMemo(() => {
    const days: Record<string, { done: number; created: number }> = {};
    for (let i = 13; i >= 0; i--) days[format(subDays(new Date(), i), "MMM dd")] = { done: 0, created: 0 };
    tasks.forEach((t) => {
      if (t.completed_at) { try { const k = format(parseISO(t.completed_at), "MMM dd"); if (k in days) days[k].done++; } catch {} }
      if (t.created_at) { try { const k = format(parseISO(t.created_at), "MMM dd"); if (k in days) days[k].created++; } catch {} }
    });
    return Object.entries(days).map(([date, v]) => ({ date, completed: v.done, created: v.created }));
  }, [tasks]);

  const memberData = useMemo(() => {
    return Object.entries(s.byMember)
      .map(([uid, v]) => ({ uid, name: nameOf(uid), ...v, pct: v.total > 0 ? Math.round((v.completed / v.total) * 100) : 0 }))
      .sort((a, b) => b.total - a.total);
  }, [s.byMember, nameOf]);

  const typeData = useMemo(() => {
    const labels: Record<string, string> = { engineering: "Engineering", design: "Design", marketing: "Marketing", sales: "Sales", hr: "HR", operations: "Operations" };
    return Object.entries(s.byType).map(([k, v]) => ({ name: labels[k] || k, count: v })).sort((a, b) => b.count - a.count);
  }, [s.byType]);

  const statusConfig: ChartConfig = Object.fromEntries(Object.entries(TASK_STATUS_LABELS).map(([k, l]) => [k, { label: l, color: S[k] }]));
  const trendConfig: ChartConfig = { completed: { label: "Completed", color: "#22c55e" }, created: { label: "Created", color: "#38bdf8" } };

  // ── Exports ──
  const handlePDF = () => window.print();

  const handleDOC = async () => {
    setExporting(true);
    try {
      const { saveAs } = await import("file-saver");
      const el = docRef.current;
      if (!el) return;
      const html = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<title>${project?.name || "Project"} Report</title>
<style>
  body{font-family:'Calibri',Arial,sans-serif;margin:25px;color:#1a1a1a;font-size:11px;line-height:1.5}
  h1{font-size:20px;margin:0 0 4px}
  h2{font-size:13px;border-bottom:2pt solid #1a1a1a;padding-bottom:3pt;margin:18pt 0 8pt;text-transform:uppercase;letter-spacing:1px}
  table{width:100%;border-collapse:collapse;margin:6pt 0;font-size:10px}
  th{text-align:left;padding:3pt 6pt;border-bottom:2pt solid #ccc;background:#f2f2f2;font-weight:bold;text-transform:uppercase;font-size:8pt}
  td{padding:3pt 6pt;border-bottom:1pt solid #e0e0e0}
  .footer{border-top:1pt solid #ccc;padding-top:6pt;margin-top:16pt;text-align:center;color:#999;font-size:8pt}
</style></head><body>${el.innerHTML}</body></html>`;
      saveAs(new Blob([html], { type: "application/msword;charset=utf-8" }), `${project?.name || "Project"}_Report_${todayISO()}.doc`);
    } catch (e) { console.error("DOC export failed:", e); }
    finally { setExporting(false); }
  };

  if (loading) return <PageShell title="Project Report"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></PageShell>;
  if (!project) return <PageShell title="Project Report"><div className="text-center text-muted-foreground py-12">Project not found.</div></PageShell>;

  const memberNames = members.map((m) => nameOf(m.user_id));
  const today = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

  // ═══════════════════════════════════════════════════════════════
  return (
    <PageShell
      title="Project Report"
      actions={
        <div className="flex items-center gap-2 no-print">
          <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={() => navigate(`/projects/${id}`)}>
            <ArrowLeft className="h-3 w-3" /> Back
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={handlePDF}>
            <Printer className="h-3 w-3" /> PDF
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={handleDOC} disabled={exporting}>
            {exporting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />} DOC
          </Button>
        </div>
      }
    >
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .rpt, .rpt * { visibility: visible !important; }
          .rpt { position: absolute; inset: 0; width: 100%; background: #0f1117 !important; color: #e2e8f0 !important; padding: 24px 32px; font-size: 11px; }
          .rpt .no-print { display: none !important; }
          @page { margin: 12mm; size: A4; }
        }
      `}</style>

      <div ref={docRef} className="rpt max-w-[1100px] mx-auto">

        {/* ══════ DARK HEADER ══════ */}
        <header className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-5 mb-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-[9px] uppercase tracking-[2px] text-white/30">MarKom Workplace</span>
                <span className="text-white/10">·</span>
                <span className="text-[9px] uppercase tracking-[2px] text-white/30">Project Report</span>
              </div>
              <h1 className="text-[22px] font-bold text-white tracking-tight leading-tight">{project.name}</h1>
              {project.description && <p className="text-[11px] text-white/40 mt-1.5 max-w-2xl leading-relaxed">{project.description}</p>}
            </div>
            <div className="text-right shrink-0">
              <div className="text-[36px] font-bold text-white leading-none">{s.progress}%</div>
              <div className="text-[10px] text-white/30 mt-1">{s.completed} / {s.total} tasks done</div>
              <div className="mt-2">
                <span className={`inline-block px-2 py-0.5 text-[10px] rounded font-medium ${project.status === "active" ? "bg-emerald-500/20 text-emerald-400" : "bg-white/5 text-white/40"}`}>
                  {project.status?.toUpperCase()}
                </span>
              </div>
            </div>
          </div>

          {/* Progress bar */}
          <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
            {statusData.map((d) => d.count > 0 ? (
              <div key={d.status} className="h-full float-left transition-all" style={{ width: `${(d.count / s.total) * 100}%`, backgroundColor: d.fill }} title={`${d.status}: ${d.count}`} />
            ) : null)}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-white/40">
            {statusData.map((d) => (
              <span key={d.status} className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: d.fill }} />
                {TASK_STATUS_LABELS[d.status]} <span className="font-medium text-white/70">{d.count}</span>
              </span>
            ))}
          </div>

          {/* Quick meta */}
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[10px]">
            {[
              { label: "Client", value: project.client_name || "Internal" },
              { label: "Lead", value: nameOf(project.created_by) },
              { label: "Timeline", value: project.start_date && project.end_date ? `${project.start_date} → ${project.end_date}` : "Open-ended" },
              { label: "Team", value: memberNames.length > 0 ? `${memberNames.length} members` : "Unassigned" },
            ].map((m) => (
              <div key={m.label} className="bg-white/[0.03] rounded-lg px-3 py-2 border border-white/[0.04]">
                <div className="text-white/30 uppercase text-[8px] tracking-wider">{m.label}</div>
                <div className="text-white/80 font-medium mt-0.5 truncate">{m.value}</div>
              </div>
            ))}
          </div>
        </header>

        {/* ══════ KPI STRIP ══════ */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-4">
          {[
            { label: "Completed", value: s.completed, color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/20" },
            { label: "In Progress", value: s.inProgress, color: "text-sky-400", bg: "bg-sky-500/10 border-sky-500/20" },
            { label: "In Review", value: s.inReview, color: "text-amber-400", bg: "bg-amber-500/10 border-amber-500/20" },
            { label: "Issues", value: s.issueFound, color: "text-red-400", bg: "bg-red-500/10 border-red-500/20" },
            { label: "Overdue", value: s.overdueTotal, color: "text-red-400", bg: "bg-red-500/10 border-red-500/20" },
          ].map((k) => (
            <div key={k.label} className={`rounded-lg border p-2.5 ${k.bg}`}>
              <div className="text-[8px] uppercase tracking-wider text-white/40">{k.label}</div>
              <div className={`text-[22px] font-bold leading-none mt-1 ${k.color}`}>{k.value}</div>
            </div>
          ))}
        </div>

        {/* ══════ TIMELINE / PROGRESS ══════ */}
        {project.end_date && (
          <div className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-4 mb-4">
            <h3 className="text-[11px] font-medium text-white/50 mb-3">Project Timeline</h3>
            <div className="flex items-center gap-3 text-[10px] text-white/40 mb-1">
              <span>{project.start_date || "Start"}</span>
              <span className="flex-1" />
              <span className="text-white/60 font-medium">{s.elapsedDays} of {s.projectDays} days</span>
              <span className="flex-1" />
              <span>{project.end_date}</span>
            </div>
            <div className="relative h-3 w-full rounded-full bg-white/[0.06] overflow-hidden">
              {/* Timeline elapsed */}
              <div className="absolute inset-y-0 left-0 rounded-full bg-white/[0.08]" style={{ width: `${s.timelinePct}%` }} />
              {/* Progress fill */}
              <div className="absolute inset-y-0 left-0 rounded-full" style={{
                width: `${s.progress}%`,
                background: s.progress >= s.timelinePct ? "linear-gradient(90deg, #22c55e, #16a34a)" : "linear-gradient(90deg, #f59e0b, #d97706)",
              }} />
            </div>
            <div className="flex items-center justify-between mt-1.5 text-[9px]">
              <span className="text-white/30">Progress: {s.progress}%</span>
              <span className={s.progress >= s.timelinePct ? "text-emerald-400" : "text-amber-400"}>
                {s.progress >= s.timelinePct ? "✓ On track" : `⚠ ${s.timelinePct - s.progress}% behind`}
              </span>
              <span className="text-white/30">Timeline: {s.timelinePct}%</span>
            </div>
          </div>
        )}

        {/* ══════ CHARTS ══════ */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 mb-4">
          {/* Status bar */}
          <div className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-3">
            <h3 className="text-[11px] font-medium text-white/50 mb-2">Task Status</h3>
            <ChartContainer config={statusConfig} className="h-[160px] w-full">
              <BarChart data={statusData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="status" tick={{ fontSize: 8, fill: "rgba(255,255,255,0.3)" }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 9, fill: "rgba(255,255,255,0.3)" }} axisLine={false} tickLine={false} width={18} />
                <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "rgba(255,255,255,0.03)" }} />
                <Bar dataKey="count" radius={[3, 3, 0, 0]} maxBarSize={28}>
                  {statusData.map((e, i) => <Cell key={i} fill={e.fill} />)}
                </Bar>
              </BarChart>
            </ChartContainer>
          </div>

          {/* Priority donut */}
          <div className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-3">
            <h3 className="text-[11px] font-medium text-white/50 mb-2">Priority</h3>
            {priorityData.length > 0 ? (
              <ChartContainer config={{ value: { label: "Tasks", color: "#64748b" } }} className="h-[160px] w-full">
                <PieChart>
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Pie data={priorityData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={38} outerRadius={58} paddingAngle={3}>
                    {priorityData.map((e, i) => <Cell key={i} fill={e.fill} stroke="#0f1117" strokeWidth={2} />)}
                  </Pie>
                  <ChartLegend content={<ChartLegendContent nameKey="name" className="text-[9px] !fill-white/50" />} verticalAlign="bottom" />
                </PieChart>
              </ChartContainer>
            ) : <div className="h-[160px] flex items-center justify-center text-[10px] text-white/20">No tasks</div>}
          </div>

          {/* Trend */}
          <div className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-3">
            <h3 className="text-[11px] font-medium text-white/50 mb-2">14-Day Trend</h3>
            <ChartContainer config={trendConfig} className="h-[160px] w-full">
              <AreaChart data={trendData}>
                <defs>
                  <linearGradient id="gD" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22c55e" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gC" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#38bdf8" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 7, fill: "rgba(255,255,255,0.25)" }} tickFormatter={(d: string) => d.slice(5)} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 9, fill: "rgba(255,255,255,0.25)" }} axisLine={false} tickLine={false} width={16} />
                <ChartTooltip content={<ChartTooltipContent />} cursor={{ stroke: "rgba(255,255,255,0.1)" }} />
                <Area type="monotone" dataKey="completed" stroke="#22c55e" fill="url(#gD)" strokeWidth={2} />
                <Area type="monotone" dataKey="created" stroke="#38bdf8" fill="url(#gC)" strokeWidth={1.5} strokeDasharray="4 2" />
              </AreaChart>
            </ChartContainer>
          </div>
        </div>

        {/* ══════ TWO-COL: TEAM + ACTIVITY ══════ */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mb-4">
          {/* Team workload */}
          {memberData.length > 0 && (
            <div className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-4">
              <h3 className="text-[11px] font-medium text-white/50 mb-3">Team Workload</h3>
              <div className="space-y-2.5">
                {memberData.map((m) => (
                  <div key={m.uid}>
                    <div className="flex items-center justify-between text-[10px] mb-1">
                      <span className="text-white/70 font-medium">{m.name}</span>
                      <span className="text-white/30">{m.completed}/{m.total} · {m.pct}%{m.overdue > 0 ? ` · ${m.overdue} overdue` : ""}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                      <div className="h-full rounded-full transition-all" style={{ width: `${m.pct}%`, background: m.pct >= 80 ? "#22c55e" : m.pct >= 50 ? "#f59e0b" : "#ef4444" }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Activity feed */}
          <div className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-4">
            <h3 className="text-[11px] font-medium text-white/50 mb-3 flex items-center gap-1.5">
              <Activity className="h-3 w-3" /> What's Going On
            </h3>
            {activityFeed.length > 0 ? (
              <div className="space-y-2 max-h-[260px] overflow-auto pr-1">
                {activityFeed.map((ev, i) => {
                  const icon = ev.type === "done" ? "✓" : ev.type === "issue" ? "!" : ev.type === "file" ? "↑" : "●";
                  const col = ev.type === "done" ? "text-emerald-400" : ev.type === "issue" ? "text-red-400" : ev.type === "file" ? "text-sky-400" : "text-amber-400";
                  return (
                    <div key={i} className="flex items-start gap-2 text-[10px]">
                      <span className={`mt-0.5 shrink-0 ${col}`}>{icon}</span>
                      <div className="flex-1 min-w-0">
                        <span className="text-white/60">{ev.text}</span>
                        <span className="text-white/20 ml-1.5">{ev.time ? format(parseISO(ev.time), "dd MMM, HH:mm") : ""}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-[10px] text-white/20 py-6 text-center">No recent activity</div>
            )}
          </div>
        </div>

        {/* ══════ DEPARTMENT / TYPE ══════ */}
        {typeData.length > 1 && (
          <div className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-4 mb-4">
            <h3 className="text-[11px] font-medium text-white/50 mb-3">Department / Work Type</h3>
            <div className="flex gap-3 flex-wrap">
              {typeData.map((t) => (
                <div key={t.name} className="bg-white/[0.03] border border-white/[0.06] rounded-lg px-4 py-2.5 text-center min-w-[80px]">
                  <div className="text-[20px] font-bold text-white">{t.count}</div>
                  <div className="text-[8px] text-white/30 uppercase tracking-wider">{t.name}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ══════ MANUAL REPORT NOTES ══════ */}
        <div className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-4 mb-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[11px] font-medium text-white/50 flex items-center gap-1.5">
              <PenLine className="h-3 w-3" /> Report Notes
              <span className="text-[9px] text-white/20 font-normal ml-2">Write your manual report here</span>
            </h3>
            <Button size="sm" variant="outline" className="h-6 text-[10px] gap-1 border-white/[0.08] text-white/50 hover:text-white/80" onClick={saveNotes} disabled={notesSaved}>
              <Save className="h-3 w-3" /> {notesSaved ? "Saved" : "Save"}
            </Button>
          </div>
          <textarea
            value={notes}
            onChange={(e) => handleNotesChange(e.target.value)}
            placeholder={`Write your project report here...\n\nExample:\n- This week we completed the API integration for user management.\n- The frontend design review is pending client approval.\n- Next sprint we will focus on payment gateway integration.\n- Blocker: waiting for SSL certificate from DevOps.`}
            className="w-full min-h-[180px] bg-white/[0.02] border border-white/[0.06] rounded-lg p-3 text-[12px] text-white/70 placeholder:text-white/15 resize-y focus:outline-none focus:border-white/[0.12] transition-colors leading-relaxed"
          />
          <div className="mt-1.5 text-[9px] text-white/20">
            Your notes are saved locally and will be included in the PDF/DOC export. Press Ctrl+S to save.
          </div>
        </div>

        {/* ══════ OVERDUE / RISK ══════ */}
        {s.overdue.length > 0 && (
          <div className="bg-red-500/[0.04] rounded-xl border border-red-500/20 p-4 mb-4">
            <h3 className="text-[12px] font-medium text-red-400 flex items-center gap-1.5 mb-3">
              <AlertTriangle className="h-3.5 w-3.5" />
              Overdue Tasks — Risk Assessment
              <span className="text-[10px] text-white/30 font-normal ml-auto">
                Avg: {s.avgDelay}d · Max: {s.maxDelay}d late
              </span>
            </h3>
            <table className="w-full text-[10px]">
              <thead>
                <tr className="border-b border-red-500/10">
                  <th className="text-left py-1 font-medium text-white/40">Task</th>
                  <th className="text-left py-1 font-medium text-white/40">Assignee</th>
                  <th className="text-left py-1 font-medium text-white/40">Due</th>
                  <th className="text-right py-1 font-medium text-white/40">Late</th>
                </tr>
              </thead>
              <tbody>
                {s.overdue.map((t) => (
                  <tr key={t.id} className="border-b border-red-500/5">
                    <td className="py-1 max-w-[260px] truncate text-white/60">{t.title}</td>
                    <td className="py-1 text-white/40">{t.assigned_to ? nameOf(t.assigned_to) : "—"}</td>
                    <td className="py-1 text-red-400/80">{t.due_date}</td>
                    <td className="py-1 text-right font-semibold text-red-400">{overdueDays(t.due_date)}d</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ══════ FULL TASK TABLE ══════ */}
        {tasks.length > 0 && (
          <div className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-4 mb-4">
            <h3 className="text-[11px] font-medium text-white/50 mb-3">Complete Task Register ({s.total})</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-[10px]">
                <thead>
                  <tr className="border-b border-white/[0.08]">
                    <th className="text-left py-1.5 font-medium text-white/30">#</th>
                    <th className="text-left py-1.5 font-medium text-white/30">Task</th>
                    <th className="text-left py-1.5 font-medium text-white/30">Status</th>
                    <th className="text-left py-1.5 font-medium text-white/30">Priority</th>
                    <th className="text-left py-1.5 font-medium text-white/30">Assignee</th>
                    <th className="text-left py-1.5 font-medium text-white/30">Due</th>
                    <th className="text-right py-1.5 font-medium text-white/30">Delay</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((t, i) => {
                    const delay = t.status !== "completed" ? overdueDays(t.due_date) : 0;
                    return (
                      <tr key={t.id} className="border-b border-white/[0.03]">
                        <td className="py-1.5 text-white/20">{i + 1}</td>
                        <td className="py-1.5 text-white/70 font-medium max-w-[260px] truncate">{t.title}</td>
                        <td className="py-1.5">
                          <span className="inline-flex items-center gap-1" style={{ color: S[t.status] || "#64748b" }}>
                            <span className="h-1.5 w-1.5 rounded-full inline-block" style={{ backgroundColor: S[t.status] }} />
                            {TASK_STATUS_LABELS[t.status] || t.status}
                          </span>
                        </td>
                        <td className="py-1.5 text-white/50 capitalize">{t.priority || "—"}</td>
                        <td className="py-1.5 text-white/40">{t.assigned_to ? nameOf(t.assigned_to) : "—"}</td>
                        <td className="py-1.5 text-white/40">{t.due_date || "—"}</td>
                        <td className="py-1.5 text-right">
                          {delay > 0 ? <span className="text-red-400 font-semibold">+{delay}d</span>
                            : t.status === "completed" ? <span className="text-emerald-400">✓</span>
                              : <span className="text-white/15">—</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ══════ ATTACHMENTS ══════ */}
        {files.length > 0 && (
          <div className="bg-[#0f1117] rounded-xl border border-white/[0.06] p-4 mb-4">
            <h3 className="text-[11px] font-medium text-white/50 mb-2 flex items-center gap-1.5">
              <FileText className="h-3 w-3" /> Attachments ({files.length})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
              {files.map((f) => (
                <div key={f.id} className="flex items-center gap-2 text-[10px] text-white/40">
                  <span className="truncate text-white/60">{f.file_name}</span>
                  <span className="shrink-0">({(f.file_size / 1024).toFixed(0)} KB)</span>
                  <span className="shrink-0 text-white/20">{f.uploaded_by ? nameOf(f.uploaded_by) : ""}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ══════ FOOTER ══════ */}
        <footer className="text-center py-4 border-t border-white/[0.06]">
          <div className="text-[10px] font-medium text-white/20">MarKom Workplace — Project Progress Report</div>
          <div className="text-[9px] text-white/10 mt-0.5">Generated on {today} · Confidential</div>
        </footer>
      </div>
    </PageShell>
  );
}

import { useMemo, useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDirectory, PRIORITIES, todayISO, isOverdue } from "@/hooks/use-workplace";
import { useTasksBundle } from "@/hooks/use-tasks-bundle";
import { useProjectMemberships } from "@/hooks/use-project-memberships";
import { apiList, apiCreate, apiUpdate, apiDelete, apiUpload, buildQuery, apiUploadTaskFile, openSignedFile } from "@/lib/api";
import { PageShell, StatCard, KpiStrip, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import { BoardView } from "@/components/tasks/BoardView";
import { GridView } from "@/components/tasks/GridView";
import { ListView } from "@/components/tasks/ListView";
import { ChartsView } from "@/components/tasks/ChartsView";
import { TaskDetailPane, type TaskDetailCallbacks } from "@/components/tasks/TaskDetailPane";
import { ViewSwitcher, type TaskView } from "@/components/tasks/ViewSwitcher";
import { Plus, Loader2, CalendarClock, AlertTriangle, Users, NotebookPen, Clock, CalendarCheck2, FolderKanban, CheckSquare, Pencil, Trash2 } from "lucide-react";
import type { Task, TaskCallbacks } from "@/components/tasks/types";
import type { Tables } from "@/lib/db-types";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { format, subDays, parseISO, isValid } from "date-fns";

// ─── Worksheet helpers ─────────────────────────────────────────────────────────
type Log = Tables<"daily_logs">;
type Entry = Tables<"log_entries">;
type DraftEntry = { key: string; time: string; description: string; duration: string; files: File[]; task_id?: string };

function minutesOf(t?: string | null): number {
  if (!t) return 0;
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}
function fmtMinutes(n: number): string {
  if (n <= 0) return "0m";
  const h = Math.floor(n / 60); const m = n % 60;
  return h > 0 ? `${h}h${m > 0 ? ` ${m}m` : ""}` : `${m}m`;
}
function shortDate(d: string): string {
  const p = parseISO(d); return isValid(p) ? format(p, "MMM d") : d;
}
function emptyEntry(): DraftEntry {
  return { key: crypto.randomUUID(), time: "", description: "", duration: "", files: [] };
}

// ─── Empty form states ─────────────────────────────────────────────────────────
const EMPTY_TASK_FORM = {
  title: "", description: "", priority: "medium", status: "todo",
  task_type: "engineering", due_date: "", project_id: "none", assigned_to: "none",
};

type Scope = "mine" | "team" | "all";
type QuickFilter = "none" | "today" | "overdue";

export default function MyWork() {
  const [searchParams, setSearchParams] = useSearchParams();
  const mainTab = (searchParams.get("tab") || "tasks") as "tasks" | "worksheet" | "projects";

  const setMainTab = (t: string) => setSearchParams({ tab: t }, { replace: true });

  const navigate = useNavigate();
  const { user, isManager, isAdmin, isTeamLead, roles } = useAuth();
  const { people, nameOf } = useDirectory();
  const qc = useQueryClient();

  // ── Task state ─────────────────────────────────────────────────────────────
  const { bundle, loading: tasksLoading, reload: reloadTasks, projects } = useTasksBundle();
  const { myProjectIds } = useProjectMemberships(user?.id);
  const [taskView, setTaskView] = useState<TaskView>("board");
  const [taskGroupBy, setTaskGroupBy] = useState<"none" | "status" | "priority" | "assignee" | "project">("none");
  const [taskScope, setTaskScope] = useState<Scope>("mine");
  const [filterProject, setFilterProject] = useState("all");
  const [filterAssignee, setFilterAssignee] = useState("all");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("none");
  const [taskOpen, setTaskOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState(EMPTY_TASK_FORM);

  const isEmployee = !roles.includes("admin") && !roles.includes("manager") && !roles.includes("team_lead");
  const canSeeTeam = isTeamLead || isManager || isAdmin;
  const canSeeAll = isManager || isAdmin;
  const effectiveScope: Scope = isEmployee ? "mine" : taskScope;
  const today = todayISO();

  const filteredTasks = useMemo(() => {
    return bundle.tasks.filter((t: any) => {
      if (effectiveScope === "mine") {
        const isMine = t.created_by === user?.id || t.assigned_to === user?.id ||
          (Array.isArray(t.assignees) && t.assignees.some((a: any) => (a.user_id ?? a) === user?.id));
        if (!isMine) return false;
      }
      if (effectiveScope === "team" && !canSeeAll) {
        if (!myProjectIds.includes(t.project_id)) return false;
      }
      if (quickFilter === "today" && t.due_date !== today) return false;
      if (quickFilter === "overdue" && !isOverdue(t.due_date)) return false;
      if (filterProject !== "all" && t.project_id !== filterProject) return false;
      if (filterAssignee !== "all" && t.assigned_to !== filterAssignee) return false;
      return true;
    });
  }, [bundle.tasks, effectiveScope, filterProject, filterAssignee, quickFilter, user, myProjectIds, canSeeAll, today]);

  const overdueCount = useMemo(() => bundle.tasks.filter((t) => isOverdue(t.due_date) &&
    (effectiveScope !== "mine" || t.assigned_to === user?.id || t.created_by === user?.id)).length,
    [bundle.tasks, effectiveScope, user]);
  const dueTodayCount = useMemo(() => bundle.tasks.filter((t) => t.due_date === today &&
    (effectiveScope !== "mine" || t.assigned_to === user?.id || t.created_by === user?.id)).length,
    [bundle.tasks, effectiveScope, user, today]);

  const visibleBundle = useMemo(() => ({ ...bundle, tasks: filteredTasks }), [bundle, filteredTasks]);
  const activeTask = useMemo(() => filteredTasks.find((t) => t.id === activeId) ?? null, [filteredTasks, activeId]);

  // ── Worksheet state ─────────────────────────────────────────────────────────
  const [wsScope, setWsScope] = useState<"mine" | "team">("mine");
  const [wsOpen, setWsOpen] = useState(false);
  const [editingLogId, setEditingLogId] = useState<string | null>(null);
  const [wsForm, setWsForm] = useState({ log_date: todayISO(), project_id: "none", blockers: "", plan_tomorrow: "" });
  const [draftEntries, setDraftEntries] = useState<DraftEntry[]>([emptyEntry()]);

  const { data: logs = [] } = useQuery<Log[]>({
    queryKey: ["daily_logs", wsScope, user?.id],
    queryFn: () => {
      if (wsScope === "team" && canSeeTeam)
        return apiList<Log>("daily_logs", buildQuery({ order: "log_date.desc", limit: 200 })) as Promise<Log[]>;
      return apiList<Log>("daily_logs", buildQuery({ eq__user_id: user!.id, order: "log_date.desc", limit: 60 })) as Promise<Log[]>;
    },
    enabled: !!user,
  });
  const { data: entries = [] } = useQuery<Entry[]>({
    queryKey: ["log_entries"],
    queryFn: () => apiList<Entry>("log_entries") as Promise<Entry[]>,
  });
  const entriesByLog = useMemo(() => {
    const map: Record<string, Entry[]> = {};
    entries.forEach((e) => (map[e.log_id] = map[e.log_id] || []).push(e));
    return map;
  }, [entries]);

  const todayLogs = useMemo(() => logs.filter((l) => l.log_date === today), [logs, today]);
  const timeToday = useMemo(() => {
    let m = 0;
    todayLogs.forEach((l) => (entriesByLog[l.id] || []).forEach((e) => (m += minutesOf(e.time))));
    return m;
  }, [todayLogs, entriesByLog]);
  const logsLast7 = useMemo(() => {
    const cutoff = subDays(new Date(), 6);
    const base = wsScope === "team" ? logs : logs.filter(l => l.user_id === user?.id);
    return base.filter((l) => isValid(parseISO(l.log_date)) && parseISO(l.log_date) >= cutoff).length;
  }, [logs, wsScope, user]);
  const blockersCount = useMemo(() => logs.filter((l) => l.blockers?.trim()).length, [logs]);
  const projectName = (id?: string | null) => projects.find((p) => p.id === id)?.name || "General";

  const projectTimeData = useMemo(() => {
    const cutoff = subDays(new Date(), 6);
    const recentLogs = logs.filter((l) => isValid(parseISO(l.log_date)) && parseISO(l.log_date) >= cutoff);
    const byProject: Record<string, number> = {};
    recentLogs.forEach((l) => {
      const key = l.project_id || "general";
      const mins = (entriesByLog[l.id] || []).reduce((s, e) => s + minutesOf(e.time), 0);
      byProject[key] = (byProject[key] || 0) + mins;
    });
    return Object.entries(byProject).map(([pid, mins]) => ({
      name: pid === "general" ? "General" : (projects.find(p => p.id === pid)?.name || "Unknown"),
      hours: Math.round((mins / 60) * 10) / 10,
    })).sort((a, b) => b.hours - a.hours).slice(0, 6);
  }, [logs, entriesByLog, projects]);

  const chartConfig: ChartConfig = { hours: { label: "Hours", color: "hsl(var(--primary))" } };

  const openWsNew = () => {
    setEditingLogId(null);
    setWsForm({ log_date: todayISO(), project_id: "none", blockers: "", plan_tomorrow: "" });
    setDraftEntries([emptyEntry()]);
    setWsOpen(true);
  };
  const openWsEdit = (l: Log) => {
    setEditingLogId(l.id);
    setWsForm({ log_date: l.log_date, project_id: l.project_id || "none", blockers: l.blockers, plan_tomorrow: l.plan_tomorrow });
    const ex = entriesByLog[l.id] || [];
    setDraftEntries(ex.length ? ex.map((e) => ({ key: e.id, time: e.time, description: e.description, duration: "", files: [], task_id: e.task_id || undefined })) : [emptyEntry()]);
    setWsOpen(true);
  };
  const openWsForTask = (taskId: string) => {
    const task = bundle.tasks.find(t => t.id === taskId);
    if (!task) return;
    setMainTab("worksheet");
    setEditingLogId(null);
    setWsForm({ log_date: todayISO(), project_id: task.project_id || "none", blockers: "", plan_tomorrow: "" });
    setDraftEntries([{ ...emptyEntry(), task_id: task.id, description: `Worked on: ${task.title}` }]);
    setWsOpen(true);
  };
  const updateEntry = (key: string, patch: Partial<DraftEntry>) =>
    setDraftEntries((prev) => prev.map((e) => (e.key === key ? { ...e, ...patch } : e)));

  useEffect(() => {
    const tid = searchParams.get("taskId");
    if (tid && !tasksLoading && bundle.tasks.length > 0) {
      openWsForTask(tid);
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        next.delete("taskId");
        return next;
      }, { replace: true });
    }
  }, [searchParams, tasksLoading, bundle.tasks, setSearchParams]);

  const saveWs = async () => {
    if (!user) return;
    const valid = draftEntries.filter((e) => e.description.trim());
    if (!valid.length) return toast.error("Add at least one worked-on entry");
    if (valid.some((e) => !/^\d{1,2}:\d{2}$/.test(e.time))) return toast.error("Every entry needs a time (HH:mm)");
    const worked_on = valid.map((e) => `${e.time} ${e.description.trim()}`).join("\n");
    const parent: Partial<Log> = { user_id: user.id, log_date: wsForm.log_date, project_id: wsForm.project_id === "none" ? null : wsForm.project_id, worked_on, blockers: wsForm.blockers, plan_tomorrow: wsForm.plan_tomorrow };
    let logId = editingLogId ?? "";
    try {
      if (editingLogId) { await apiUpdate("daily_logs", `eq__id=${editingLogId}`, parent); logId = editingLogId; }
      else {
        logId = crypto.randomUUID?.() ?? `log-${Date.now()}`;
        await apiCreate("daily_logs", { ...parent, id: logId });
      }
      if (editingLogId) await apiDelete("log_entries", `eq__log_id=${editingLogId}`);
      for (const e of valid) {
        const ins = await apiCreate("log_entries", { log_id: logId, time: e.time, description: e.description.trim(), duration: (e as any).duration?.trim() || null, task_id: e.task_id || null } as any);
        for (const f of e.files) {
          const path = `logs/${logId}/${f.name}`;
          const up = await apiUpload("log-attachments", f, path);
          await apiCreate("workplace_files", { project_id: wsForm.project_id === "none" ? null : wsForm.project_id, file_name: f.name, file_path: (up as any)?.path || path, file_size: f.size, mime_type: f.type || "application/octet-stream", uploaded_by: user.id, log_entry_id: (ins as any)?.id || null } as any);
        }
      }
    } catch (err: any) { return toast.error(err?.message || "Failed to save"); }
    toast.success(editingLogId ? "Updated" : "Saved");
    setWsOpen(false);
    qc.invalidateQueries({ queryKey: ["daily_logs"] });
    qc.invalidateQueries({ queryKey: ["log_entries"] });
  };

  const removeLog = async (l: Log) => {
    if (!confirm(`Delete entry for ${l.log_date}?`)) return;
    await apiDelete("log_entries", buildQuery({ eq__log_id: l.id }));
    await apiDelete("daily_logs", `eq__id=${l.id}`);
    toast.success("Deleted");
    qc.invalidateQueries({ queryKey: ["daily_logs"] });
    qc.invalidateQueries({ queryKey: ["log_entries"] });
  };

  // ── Task CRUD ───────────────────────────────────────────────────────────────
  const createTask = async () => {
    if (!user || !taskForm.title.trim()) { toast.error("Title is required"); return; }
    try {
      await apiCreate("tasks", { title: taskForm.title, description: taskForm.description, priority: taskForm.priority, status: "todo", task_type: taskForm.task_type, due_date: taskForm.due_date || null, project_id: taskForm.project_id === "none" ? null : taskForm.project_id, assigned_to: isEmployee ? user.id : taskForm.assigned_to === "none" ? null : taskForm.assigned_to, created_by: user.id });
      toast.success("Task created"); setTaskOpen(false); setTaskForm(EMPTY_TASK_FORM); reloadTasks();
    } catch (e: any) { toast.error(e.message); }
  };
  const updateTask = async (taskId: string, patch: Partial<Task>) => {
    try {
      const nowIST = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30";
      const payload: any = isEmployee ? (() => { const a: any = {}; if (patch.status) a.status = patch.status; if (patch.description) a.description = patch.description; return a; })() : { ...patch, updated_at: nowIST };
      if (payload.status === "done") payload.completed_at = nowIST;
      await apiUpdate("tasks", `id=${taskId}`, payload); reloadTasks();
    } catch (e: any) { toast.error(e.message); }
  };
  const deleteTask = async (taskId: string) => {
    try { await apiDelete("tasks", `id=${taskId}`); if (activeId === taskId) setActiveId(null); toast.success("Deleted"); reloadTasks(); }
    catch (e: any) { toast.error(e.message); }
  };
  const quickAddTask = async (status: string, title: string) => {
    if (!user) return;
    await apiCreate("tasks", { title, status, priority: "medium", task_type: "engineering", assigned_to: isEmployee ? user.id : null, project_id: null, created_by: user.id });
    reloadTasks();
  };

  const taskCallbacks: TaskCallbacks = { onOpen: (t) => setActiveId(t.id), onUpdate: updateTask, onQuickAdd: quickAddTask, onDelete: deleteTask };
  const detailCallbacks: TaskDetailCallbacks = {
    onClose: () => setActiveId(null), onUpdate: updateTask,
    onToggleChecklist: async (item, done) => { await apiUpdate("task_checklist", `id=${item.id}`, { done }); reloadTasks(); },
    onAddChecklist: async (tid, title) => { await apiCreate("task_checklist", { task_id: tid, title }); reloadTasks(); },
    onDeleteChecklist: async (id) => { await apiDelete("task_checklist", `id=${id}`); reloadTasks(); },
    onAddComment: async (tid, note) => { if (user) { await apiCreate("task_comments", { task_id: tid, user_id: user.id, note }); reloadTasks(); } },
    onAddUpdate: async (tid, u) => { if (user) { await apiCreate("task_updates", { task_id: tid, user_id: user.id, note: u.note, code_snippet: u.code_snippet, code_language: u.code_language }); reloadTasks(); } },
    onAddCodeSnippet: async (tid, s) => { if (user) { await apiCreate("task_code_snippets", { task_id: tid, user_id: user.id, title: s.title, code: s.code, language: s.language }); reloadTasks(); } },
    onAddFile: async (tid, f) => { if (user) { await apiUploadTaskFile(tid, f, user.id); reloadTasks(); } },
    onDownloadFile: async (f) => { try { await openSignedFile(f); } catch (e: any) { toast.error(e.message); } },
    onDeleteTask: deleteTask,
    onLogTime: openWsForTask,
  };

  // ─── RENDER ────────────────────────────────────────────────────────────────
  return (
    <PageShell
      title="My Work"
      actions={
        <div className="flex items-center gap-2">
          {mainTab === "tasks" && (
            <>
              <ViewSwitcher view={taskView} onChange={setTaskView} />
              <Dialog open={taskOpen} onOpenChange={setTaskOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" className="h-7 text-[12px] gap-1.5"><Plus className="h-3.5 w-3.5" />New Task</Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader><DialogTitle className="text-[14px]">New task</DialogTitle></DialogHeader>
                  <div className="space-y-3">
                    <div><Label className="text-[11px]">Title</Label>
                      <Input value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} className="h-8 text-[12px]" /></div>
                    <div><Label className="text-[11px]">Description</Label>
                      <Textarea value={taskForm.description} onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })} className="text-[12px]" rows={2} /></div>
                    <div className="grid grid-cols-2 gap-3">
                      <div><Label className="text-[11px]">Project</Label>
                        <Select value={taskForm.project_id} onValueChange={(v) => setTaskForm({ ...taskForm, project_id: v })}>
                          <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value="none">No project</SelectItem>
                            {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                        </Select></div>
                      <div><Label className="text-[11px]">Priority</Label>
                        <Select value={taskForm.priority} onValueChange={(v) => setTaskForm({ ...taskForm, priority: v })}>
                          <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                          <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
                        </Select></div>
                      {!isEmployee && <div><Label className="text-[11px]">Assign to</Label>
                        <Select value={taskForm.assigned_to} onValueChange={(v) => setTaskForm({ ...taskForm, assigned_to: v })}>
                          <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="Unassigned" /></SelectTrigger>
                          <SelectContent><SelectItem value="none">Unassigned</SelectItem>
                            {people.map((p) => <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>)}</SelectContent>
                        </Select></div>}
                      <div><Label className="text-[11px]">Due date</Label>
                        <Input type="date" value={taskForm.due_date} onChange={(e) => setTaskForm({ ...taskForm, due_date: e.target.value })} className="h-8 text-[12px]" /></div>
                    </div>
                  </div>
                  <DialogFooter><Button size="sm" className="h-8 text-[12px]" onClick={createTask}>Create</Button></DialogFooter>
                </DialogContent>
              </Dialog>
            </>
          )}
          {mainTab === "worksheet" && (
            <>
              {canSeeTeam && (
                <div className="inline-flex items-center rounded-[6px] border border-border bg-card p-0.5">
                  {(["mine", "team"] as const).map((s) => (
                    <button key={s} type="button" onClick={() => setWsScope(s)}
                      className={cn("rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors", wsScope === s ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                      {s === "mine" ? "Mine" : <><Users className="inline h-3 w-3 mr-1" />Team</>}
                    </button>
                  ))}
                </div>
              )}
              <Button size="sm" className="h-7 text-[12px] gap-1.5" onClick={openWsNew}><Plus className="h-3.5 w-3.5" />New Log</Button>
            </>
          )}
          {mainTab === "projects" && (
            <Button size="sm" variant="outline" className="h-7 text-[12px]" onClick={() => navigate("/projects")}>
              <FolderKanban className="h-3.5 w-3.5 mr-1" />All Projects
            </Button>
          )}
        </div>
      }
    >
      <Tabs value={mainTab} onValueChange={setMainTab}>
        <TabsList className="h-9 mb-4">
          <TabsTrigger value="tasks" className="gap-1.5 text-[12px]">
            <CheckSquare className="h-3.5 w-3.5" />
            Tasks
            {bundle.tasks.length > 0 && <span className="ml-1 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{bundle.tasks.filter((t: any) => t.assigned_to === user?.id || t.created_by === user?.id).length}</span>}
          </TabsTrigger>
          <TabsTrigger value="worksheet" className="gap-1.5 text-[12px]">
            <NotebookPen className="h-3.5 w-3.5" />
            Worksheet
            {logs.length > 0 && <span className="ml-1 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{logs.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="projects" className="gap-1.5 text-[12px]">
            <FolderKanban className="h-3.5 w-3.5" />
            Projects
            {projects.length > 0 && <span className="ml-1 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{projects.length}</span>}
          </TabsTrigger>
        </TabsList>

        {/* ═══════════════════ TASKS TAB ═══════════════════ */}
        <TabsContent value="tasks" className="space-y-3 mt-0">
          {/* Filter bar */}
          <div className="flex flex-wrap items-center gap-2">
            {canSeeTeam && (
              <div className="inline-flex items-center rounded-[6px] border border-border bg-card p-0.5">
                {(["mine", ...(canSeeTeam ? ["team"] : []), ...(canSeeAll ? ["all"] : [])] as Scope[]).map((s) => (
                  <button key={s} type="button" onClick={() => setTaskScope(s)}
                    className={cn("rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors capitalize",
                      taskScope === s ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                      {s === "mine" ? "Mine" : s === "team" ? <><Users className="inline h-3 w-3 mr-1" />Team</> : "All"}
                  </button>
                ))}
              </div>
            )}
            <Select value={filterProject} onValueChange={setFilterProject}>
              <SelectTrigger className="h-7 w-40 text-[12px]"><SelectValue placeholder="Project" /></SelectTrigger>
              <SelectContent><SelectItem value="all">All projects</SelectItem>
                {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
            {effectiveScope !== "mine" && (
              <Select value={filterAssignee} onValueChange={setFilterAssignee}>
                <SelectTrigger className="h-7 w-40 text-[12px]"><SelectValue placeholder="Employee" /></SelectTrigger>
                <SelectContent><SelectItem value="all">Everyone</SelectItem>
                  {people.map((p) => <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>)}</SelectContent>
              </Select>
            )}
            <button type="button" onClick={() => setQuickFilter(quickFilter === "today" ? "none" : "today")}
              className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                quickFilter === "today" ? "border-info bg-info/10 text-info" : "border-border text-muted-foreground hover:text-foreground",
                dueTodayCount > 0 && quickFilter !== "today" && "border-info/40 text-info/80")}>
              <CalendarClock className="h-3 w-3" />Due Today
              {dueTodayCount > 0 && <span className="ml-0.5 rounded-full bg-info/20 px-1 text-[10px] text-info font-semibold">{dueTodayCount}</span>}
            </button>
            <button type="button" onClick={() => setQuickFilter(quickFilter === "overdue" ? "none" : "overdue")}
              className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                quickFilter === "overdue" ? "border-destructive bg-destructive/10 text-destructive" : "border-border text-muted-foreground hover:text-foreground",
                overdueCount > 0 && quickFilter !== "overdue" && "border-destructive/40 text-destructive/80")}>
              <AlertTriangle className="h-3 w-3" />Overdue
              {overdueCount > 0 && <span className="ml-0.5 rounded-full bg-destructive/20 px-1 text-[10px] text-destructive font-semibold">{overdueCount}</span>}
            </button>
            {(taskView === "grid" || taskView === "board") && (
              <Select value={taskGroupBy} onValueChange={(v) => setTaskGroupBy(v as typeof taskGroupBy)}>
                <SelectTrigger className="h-7 w-40 text-[12px]"><SelectValue placeholder="Group by" /></SelectTrigger>
                <SelectContent><SelectItem value="none">No grouping</SelectItem><SelectItem value="status">Status</SelectItem><SelectItem value="priority">Priority</SelectItem><SelectItem value="assignee">Assignee</SelectItem><SelectItem value="project">Project</SelectItem></SelectContent>
              </Select>
            )}
          </div>
          {tasksLoading ? (
            <div className="flex items-center gap-2 text-muted-foreground text-[12px]"><Loader2 className="h-4 w-4 animate-spin" />Loading tasks…</div>
          ) : taskView === "board" ? (
            <BoardView bundle={visibleBundle} callbacks={taskCallbacks} activeTaskId={activeId} groupBy={taskGroupBy} />
          ) : taskView === "grid" ? (
            <GridView bundle={visibleBundle} callbacks={taskCallbacks} groupBy={taskGroupBy} />
          ) : taskView === "list" ? (
            <ListView bundle={visibleBundle} callbacks={taskCallbacks} activeTaskId={activeId} />
          ) : (
            <ChartsView bundle={visibleBundle} />
          )}
          <TaskDetailPane task={activeTask} bundle={visibleBundle} people={people} canEdit={!isEmployee} callbacks={detailCallbacks} />
        </TabsContent>

        {/* ═══════════════════ WORKSHEET TAB ═══════════════════ */}
        <TabsContent value="worksheet" className="space-y-4 mt-0">
          <KpiStrip cells={[
            <StatCard key="today" label="Entries today" value={todayLogs.length} hint="Logged today" icon={NotebookPen} />,
            <StatCard key="time" label="Time today" value={fmtMinutes(timeToday)} hint="Across today's entries" icon={Clock} />,
            <StatCard key="week" label={wsScope === "team" ? "Team logs · 7d" : "Logs · last 7 days"} value={logsLast7} hint="This week" icon={wsScope === "team" ? Users : CalendarCheck2} />,
            <StatCard key="blockers" label="Blockers" value={blockersCount} hint="Flagged across all entries" tone={blockersCount ? "destructive" : "success"} icon={AlertTriangle} />,
          ]} />
          {projectTimeData.length > 0 && (
            <SectionCard title="Time by Project · Last 7 Days">
              <ChartContainer config={chartConfig} className="h-[110px] w-full">
                <BarChart data={projectTimeData} layout="vertical" margin={{ left: 4, right: 12, top: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="hsl(var(--border))" />
                  <XAxis type="number" domain={[0, "auto"]} tick={{ fontSize: 10 }} />
                  <YAxis dataKey="name" type="category" width={90} tick={{ fontSize: 10 }} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="hours" fill="hsl(var(--primary))" radius={[0, 4, 4, 0]} maxBarSize={16} />
                </BarChart>
              </ChartContainer>
            </SectionCard>
          )}
          <SectionCard title={wsScope === "team" ? "Team Logs" : "My Logs"} action={<span className="text-[11px] text-muted-foreground">{logs.length} entries</span>}>
            {logs.length === 0 ? (
              <EmptyState text="No worksheet entries yet. Click 'New Log' to start." />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {wsScope === "team" && <TableHead className="text-[11px]">Member</TableHead>}
                      <TableHead className="text-[11px]">Date</TableHead>
                      <TableHead className="text-[11px]">Time(s)</TableHead>
                      <TableHead className="text-[11px]">Project</TableHead>
                      <TableHead className="text-[11px]">Worked on</TableHead>
                      <TableHead className="text-[11px]">Blockers</TableHead>
                      <TableHead className="text-[11px] w-16"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logs.map((l) => (
                      <TableRow key={l.id} className="cursor-pointer" onClick={() => openWsEdit(l)}>
                        {wsScope === "team" && <TableCell className="text-[11px] font-medium">{nameOf(l.user_id)}</TableCell>}
                        <TableCell className="text-[11px] whitespace-nowrap">{shortDate(l.log_date)}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <div className="flex flex-wrap gap-1">
                            {(entriesByLog[l.id] || []).map((e) => <Chip key={e.id}>{e.time}</Chip>)}
                            {!(entriesByLog[l.id] || []).length && <span className="text-[10px] text-muted-foreground">—</span>}
                          </div>
                        </TableCell>
                        <TableCell className="text-[11px] whitespace-nowrap"><Chip tone="primary">{projectName(l.project_id)}</Chip></TableCell>
                        <TableCell className="text-[12px] max-w-[220px]">
                          <div className="space-y-0.5">{(entriesByLog[l.id] || []).map((e) => <div key={e.id} className="truncate text-[11px]">{e.description}</div>)}</div>
                        </TableCell>
                        <TableCell className="text-[11px] max-w-[120px] truncate">
                          {l.blockers ? <span className="text-destructive">{l.blockers}</span> : <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            <Button size="sm" variant="ghost" className="h-6 w-6 p-0" onClick={(e) => { e.stopPropagation(); openWsEdit(l); }}><Pencil className="h-3 w-3" /></Button>
                            <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-destructive" onClick={(e) => { e.stopPropagation(); removeLog(l); }}><Trash2 className="h-3 w-3" /></Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </SectionCard>
        </TabsContent>

        {/* ═══════════════════ PROJECTS TAB ═══════════════════ */}
        <TabsContent value="projects" className="space-y-3 mt-0">
          {projects.length === 0 ? (
            <EmptyState text="No projects assigned to you yet." />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((p) => {
                const ptasks = bundle.tasks.filter((t: any) => t.project_id === p.id);
                const done = ptasks.filter((t: any) => t.status === "done").length;
                const pct = ptasks.length ? Math.round((done / ptasks.length) * 100) : 0;
                const myPtasks = ptasks.filter((t: any) => t.assigned_to === user?.id || t.created_by === user?.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => navigate(`/projects/${p.id}`)}
                    className="group text-left rounded-lg border border-border bg-card p-4 hover:border-primary/50 hover:bg-muted/40 transition-all"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold truncate group-hover:text-primary transition-colors">{p.name}</div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 truncate">{(p as any).client_name || "Internal"}</div>
                      </div>
                      <Chip tone={p.status === "active" ? "success" : "muted"}>{p.status}</Chip>
                    </div>
                    <div className="mt-3">
                      <div className="flex items-center justify-between mb-1 text-[10px] text-muted-foreground">
                        <span>{done}/{ptasks.length} tasks done</span>
                        <span className="font-medium text-foreground">{pct}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                    {myPtasks.length > 0 && (
                      <div className="mt-2 text-[10px] text-muted-foreground">
                        <span className="font-medium text-foreground">{myPtasks.length}</span> assigned to me
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* ─── Worksheet log dialog ─── */}
      <Dialog open={wsOpen} onOpenChange={setWsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle className="text-[14px]">{editingLogId ? "Edit" : "New"} Work Log</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div><Label className="text-[11px]">Date</Label>
                <Input type="date" value={wsForm.log_date} onChange={(e) => setWsForm({ ...wsForm, log_date: e.target.value })} className="h-8 text-[12px]" /></div>
              <div><Label className="text-[11px]">Project</Label>
                <Select value={wsForm.project_id} onValueChange={(v) => setWsForm({ ...wsForm, project_id: v })}>
                  <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="none">General / no project</SelectItem>
                    {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select></div>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <Label className="text-[11px]">Entries (time + description)</Label>
                <button type="button" onClick={() => setDraftEntries((p) => [...p, emptyEntry()])} className="text-[11px] text-primary hover:underline">+ Add</button>
              </div>
              <div className="space-y-2">
                {draftEntries.map((e) => (
                  <div key={e.key} className="flex flex-col gap-2 p-2 border border-border/60 rounded-md">
                    <div className="flex gap-2">
                      <Input placeholder="09:00" value={e.time} onChange={(ev) => updateEntry(e.key, { time: ev.target.value })} className="h-7 w-20 shrink-0 text-[12px]" />
                      <Input placeholder="What you worked on" value={e.description} onChange={(ev) => updateEntry(e.key, { description: ev.target.value })} className="h-7 text-[12px] flex-1" />
                      {draftEntries.length > 1 && <button type="button" onClick={() => setDraftEntries((p) => p.filter((x) => x.key !== e.key))} className="text-destructive text-[11px] px-1">✕</button>}
                    </div>
                    {wsForm.project_id !== "none" && (
                      <div className="flex gap-2 items-center">
                        <Select value={e.task_id || "none"} onValueChange={(v) => updateEntry(e.key, { task_id: v === "none" ? undefined : v })}>
                          <SelectTrigger className="h-7 w-full text-[11px] text-muted-foreground bg-muted/20 border-border/50"><SelectValue placeholder="Link to a task (optional)" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">No task</SelectItem>
                            {bundle.tasks.filter((t: any) => t.project_id === wsForm.project_id).map((t: any) => (
                              <SelectItem key={t.id} value={t.id} className="text-[11px]">{t.title}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <div><Label className="text-[11px]">Blockers / issues</Label>
              <Textarea value={wsForm.blockers} onChange={(e) => setWsForm({ ...wsForm, blockers: e.target.value })} className="text-[12px]" rows={2} placeholder="Any blockers today?" /></div>
            <div><Label className="text-[11px]">Plan for tomorrow</Label>
              <Textarea value={wsForm.plan_tomorrow} onChange={(e) => setWsForm({ ...wsForm, plan_tomorrow: e.target.value })} className="text-[12px]" rows={2} placeholder="What's next?" /></div>
          </div>
          <DialogFooter><Button size="sm" className="h-8 text-[12px]" onClick={saveWs}>Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
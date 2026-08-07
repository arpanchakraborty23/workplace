import { useEffect, useMemo, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, TASK_STATUSES, TASK_STATUS_LABELS, TASK_TYPE_LABELS, TASK_TYPES, PRIORITIES, todayISO } from "@/hooks/use-workplace";
import { PageShell, StatCard, KpiStrip, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ChartContainer, ChartTooltip, ChartTooltipContent, ChartLegend, ChartLegendContent, type ChartConfig } from "@/components/ui/chart";
import { PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import { Loader2, UserPlus, X, Download, Upload, Plus, Bug, CheckCircle2, ListTodo, AlertTriangle } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

const SEVERITY_LABELS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
const SEVERITY_TONES: Record<string, "muted" | "warning" | "destructive" | "info"> = { low: "muted", medium: "warning", high: "destructive", critical: "destructive" };
const ISSUE_STATUS_LABELS: Record<string, string> = { open: "Open", in_progress: "In Progress", resolved: "Resolved" };

const STATUS_CHART_COLORS: Record<string, string> = {
  todo: "hsl(220, 9%, 62%)",
  in_progress: "hsl(38, 92%, 50%)",
  blocked: "hsl(0, 72%, 51%)",
  done: "hsl(142, 70%, 40%)",
};

const priorityTone = (p: string): "muted" | "warning" | "destructive" => (p === "high" ? "destructive" : p === "medium" ? "warning" : "muted");

function overdueDays(due?: string | null): number {
  if (!due) return 0;
  const diff = Math.floor((Date.now() - new Date(due + "T23:59:59").getTime()) / 86400000);
  return diff > 0 ? diff : 0;
}

type Task = Tables<"tasks">;
type TaskFormState = { title: string; priority: string; status: string; task_type: string; assigned_to: string };

function DialogTriggerButton({
  disabled, open, onOpenChange, createTask, taskForm, setTaskForm, assignees, nameOf,
}: {
  disabled: boolean;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  createTask: () => void;
  taskForm: TaskFormState;
  setTaskForm: (f: TaskFormState) => void;
  assignees: string[];
  nameOf: (id?: string | null) => string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button disabled={disabled} size="sm" className="h-6 text-[11px] gap-1"><Plus className="h-3 w-3" /> New task</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle className="text-[14px]">New task</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <Input value={taskForm.title} placeholder="Task title" onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} className="h-8 text-[12px]" />
          <div className="grid grid-cols-2 gap-3">
            <Select value={taskForm.priority} onValueChange={(v) => setTaskForm({ ...taskForm, priority: v })}>
              <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p} value={p} className="text-[12px]">{p}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={taskForm.status} onValueChange={(v) => setTaskForm({ ...taskForm, status: v })}>
              <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>{TASK_STATUSES.map((s) => <SelectItem key={s} value={s} className="text-[12px]">{TASK_STATUS_LABELS[s]}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={taskForm.task_type} onValueChange={(v) => setTaskForm({ ...taskForm, task_type: v })}>
              <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>{TASK_TYPES.map((t) => <SelectItem key={t} value={t} className="text-[12px]">{TASK_TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={taskForm.assigned_to} onValueChange={(v) => setTaskForm({ ...taskForm, assigned_to: v })}>
              <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="Unassigned" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none" className="text-[12px]">Unassigned</SelectItem>
                {assignees.map((a) => <SelectItem key={a} value={a} className="text-[12px]">{nameOf(a)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button size="sm" className="h-7 text-[12px]" onClick={createTask}>Create</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TaskDetail({
  task, comments, canManage, note, setNote, onAddNote, onUpdate, nameOf, taskForm, setTaskForm, createTask, assignees, open, setOpen, setSelectedTask, tasks,
}: {
  task: Task;
  comments: Tables<"task_comments">[];
  canManage: boolean;
  note: string;
  setNote: (n: string) => void;
  onAddNote: () => void;
  onUpdate: (id: string, patch: Partial<Task>) => void;
  nameOf: (id?: string | null) => string;
  taskForm: TaskFormState;
  setTaskForm: (f: TaskFormState) => void;
  createTask: () => void;
  assignees: string[];
  open: boolean;
  setOpen: (o: boolean) => void;
  setSelectedTask: (t: Task | null) => void;
  tasks: Task[];
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-medium">{task.title}</span>
            <Chip tone={priorityTone(task.priority)}>{task.priority}</Chip>
          </div>
          <div className="text-[10px] text-muted-foreground">{TASK_TYPE_LABELS[task.task_type || "engineering"]} · created {new Date(task.created_at).toLocaleDateString()}</div>
        </div>
        <button onClick={() => setSelectedTask(null)} className="text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
      </div>

      <div className="grid grid-cols-2 gap-2 border-b border-border px-3 py-2">
        <div>
          <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Status</Label>
          <Select value={task.status} onValueChange={(v) => onUpdate(task.id, { status: v as Task["status"] })} disabled={!canManage}>
            <SelectTrigger className="h-7 text-[12px] mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>{TASK_STATUSES.map((s) => <SelectItem key={s} value={s} className="text-[12px]">{TASK_STATUS_LABELS[s]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Assignee</div>
          <Select value={task.assigned_to || "none"} onValueChange={(v) => onUpdate(task.id, { assigned_to: v === "none" ? null : v })} disabled={!canManage}>
            <SelectTrigger className="h-7 text-[12px] mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none" className="text-[12px]">Unassigned</SelectItem>
              {assignees.map((a) => <SelectItem key={a} value={a} className="text-[12px]">{nameOf(a)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-3 max-h-[300px]">
        {task.description ? <p className="text-[12px] whitespace-pre-wrap text-muted-foreground">{task.description}</p> : null}
        {comments.length === 0 ? <p className="text-[11px] text-muted-foreground">No notes yet.</p> : (
          comments.map((c) => (
            <div key={c.id} className="rounded border border-border p-2">
              <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                <span className="font-medium text-foreground">{nameOf(c.user_id)}</span>
                <span className="ml-auto">{new Date(c.created_at).toLocaleString()}</span>
              </div>
              <p className="mt-1 text-[11px] whitespace-pre-wrap">{c.note}</p>
            </div>
          ))
        )}
      </div>

      {canManage && (
        <div className="flex gap-2 border-t border-border p-2">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note…" className="h-7 text-[12px]" onKeyDown={(e) => e.key === "Enter" && onAddNote()} />
          <Button size="sm" className="h-7 text-[12px]" onClick={onAddNote}>Add</Button>
        </div>
      )}
      <div className="flex gap-2 border-t border-border p-2">
        <DialogTriggerButton
          disabled={!canManage}
          open={open}
          onOpenChange={setOpen}
          createTask={createTask}
          taskForm={taskForm}
          setTaskForm={setTaskForm}
          assignees={assignees}
          nameOf={nameOf}
        />
      </div>
    </div>
  );
}

export default function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const { user, isManager } = useAuth();
  const { people, nameOf } = useDirectory();
  const [project, setProject] = useState<Tables<"projects"> | null>(null);
  const [members, setMembers] = useState<Tables<"project_members">[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [files, setFiles] = useState<Tables<"workplace_files">[]>([]);
  const [meetings, setMeetings] = useState<Tables<"meetings">[]>([]);
  const [issues, setIssues] = useState<Tables<"issues">[]>([]);
  const [comments, setComments] = useState<Tables<"task_comments">[]>([]);
  const [note, setNote] = useState("");
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [addUser, setAddUser] = useState("");
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueTitle, setIssueTitle] = useState("");
  const [issueDesc, setIssueDesc] = useState("");
  const [issueSeverity, setIssueSeverity] = useState("medium");
  const [issueAssignee, setIssueAssignee] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskForm, setTaskForm] = useState({
    title: "", priority: "medium", status: "todo", task_type: "engineering", assigned_to: "none",
  });

  const load = async () => {
    if (!id) return;
    const [p, m, t, f, mt, i, c] = await Promise.all([
      supabase.from("projects").select("*").eq("id", id).maybeSingle(),
      supabase.from("project_members").select("*").eq("project_id", id),
      supabase.from("tasks").select("*").eq("project_id", id).order("created_at", { ascending: false }),
      supabase.from("workplace_files").select("*").eq("project_id", id).order("created_at", { ascending: false }),
      supabase.from("meetings").select("*").eq("project_id", id).order("scheduled_at", { ascending: false }),
      supabase.from("issues").select("*").eq("project_id", id).order("created_at", { ascending: false }),
      supabase.from("task_comments").select("*").order("created_at", { ascending: false }),
    ]);
    setProject(p.data);
    setMembers(m.data || []);
    setTasks(t.data || []);
    setFiles(f.data || []);
    setMeetings(mt.data || []);
    setIssues(i.data || []);
    setComments(c.data || []);
    setLoading(false);
  };

  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const isMember = !!user && members.some((m) => m.user_id === user.id);
  const canManageTasks = isManager || isMember;

  // --- derived KPIs / insights ----------------------------------------------
  const total = tasks.length;
  const doneCount = tasks.filter((t) => t.status === "done").length;
  const inProgressCount = tasks.filter((t) => t.status === "in_progress").length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;
  const overdue = tasks.filter((t) => t.status !== "done" && overdueDays(t.due_date) > 0);
  const maxDelay = Math.max(0, ...overdue.map((t) => overdueDays(t.due_date)));
  const avgDelay = overdue.length ? Math.round(overdue.reduce((s, t) => s + overdueDays(t.due_date), 0) / overdue.length) : 0;

  const delayByAssignee = useMemo(() => {
    const map: Record<string, number> = {};
    overdue.forEach((t) => {
      const key = t.assigned_to || "unassigned";
      map[key] = (map[key] || 0) + overdueDays(t.due_date);
    });
    return Object.entries(map)
      .map(([k, v]) => ({ name: k === "unassigned" ? "Unassigned" : nameOf(k), days: v }))
      .sort((a, b) => b.days - a.days);
  }, [overdue, nameOf]);

  const statusData = useMemo(
    () => TASK_STATUSES.map((s) => ({ status: TASK_STATUS_LABELS[s], count: tasks.filter((t) => t.status === s).length, fill: STATUS_CHART_COLORS[s] })),
    [tasks],
  );
  const statusConfig: ChartConfig = Object.fromEntries(
    TASK_STATUSES.map((s) => [s, { label: TASK_STATUS_LABELS[s], color: STATUS_CHART_COLORS[s] }]),
  );

  const typePct = useMemo(() => {
    const rows = TASK_TYPES
      .map((t) => ({ type: TASK_TYPE_LABELS[t], count: tasks.filter((x) => x.task_type === t).length }))
      .filter((d) => d.count > 0);
    const sum = rows.reduce((s, d) => s + d.count, 0);
    return rows.map((d) => ({ ...d, pct: sum ? Math.round((d.count / sum) * 100) : 0 }));
  }, [tasks]);
  const typeConfig: ChartConfig = Object.fromEntries(
    TASK_TYPES.map((t) => [t, { label: TASK_TYPE_LABELS[t], color: "hsl(234, 55%, 60%)" }]),
  );

  const blockers = tasks.filter((t) => t.status === "blocked");

  const activity = useMemo(() => {
    const byTaskId = new Map(tasks.map((t) => [t.id, t.title]));
    return comments
      .filter((c) => byTaskId.has(c.task_id))
      .slice(0, 8)
      .map((c) => ({ id: c.id, task: byTaskId.get(c.task_id), user: nameOf(c.user_id), note: c.note, created_at: c.created_at }));
  }, [comments, tasks, nameOf]);

  const openIssues = issues.filter((i) => i.status === "open").length;
  const progIssues = issues.filter((i) => i.status === "in_progress").length;
  const resolvedIssues = issues.filter((i) => i.status === "resolved").length;

  const commentsFor = (taskId: string) => comments.filter((c) => c.task_id === taskId).sort((a, b) => a.created_at.localeCompare(b.created_at));

  // --- handlers -------------------------------------------------------------
  const addMember = async () => {
    if (!id || !addUser) return;
    const { error } = await supabase.from("project_members").insert({ project_id: id, user_id: addUser });
    if (error) return toast.error(error.message);
    setAddUser("");
    load();
  };

  const removeMember = async (mid: string) => {
    await supabase.from("project_members").delete().eq("id", mid);
    load();
  };

  const upload = async (file: File) => {
    if (!user || !id) return;
    setUploading(true);
    const path = `${user.id}/${id}/${Date.now()}-${file.name}`;
    const { error } = await supabase.storage.from("workplace-files").upload(path, file);
    if (error) { setUploading(false); return toast.error(error.message); }
    await supabase.from("workplace_files").insert({
      project_id: id,
      uploaded_by: user.id,
      file_name: file.name,
      file_path: path,
      file_size: file.size,
      mime_type: file.type,
      version: files.filter((f) => f.file_name === file.name).length + 1,
    });
    setUploading(false);
    toast.success("File uploaded");
    load();
  };

  const download = async (path: string, name: string) => {
    const { data, error } = await supabase.storage.from("workplace-files").createSignedUrl(path, 60);
    if (error || !data) return toast.error("Could not open file");
    const a = document.createElement("a");
    a.href = data.signedUrl;
    a.download = name;
    a.target = "_blank";
    a.click();
  };

  const reportIssue = async () => {
    if (!id || !user || !issueTitle.trim()) return toast.error("Title is required");
    await supabase.from("issues").insert({
      project_id: id,
      raised_by: user.id,
      title: issueTitle.trim(),
      description: issueDesc.trim(),
      severity: issueSeverity as Tables<"issues">["severity"],
      status: "open",
      assignee_id: issueAssignee || null,
    });
    setIssueOpen(false);
    setIssueTitle("");
    setIssueDesc("");
    setIssueSeverity("medium");
    setIssueAssignee("");
    toast.success("Issue reported");
    load();
  };

  const resolveIssue = async (issueId: string) => {
    await supabase.from("issues").update({ status: "resolved", resolved_at: new Date().toISOString() }).eq("id", issueId);
    toast.success("Issue resolved");
    load();
  };

  const reopenIssue = async (issueId: string) => {
    await supabase.from("issues").update({ status: "open", resolved_at: null }).eq("id", issueId);
    toast.success("Issue reopened");
    load();
  };

  const updateTask = async (taskId: string, patch: Partial<Task>) => {
    await supabase.from("tasks").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", taskId);
    load();
  };

  const createTask = async () => {
    if (!id || !user || !taskForm.title.trim()) return toast.error("Title is required");
    await supabase.from("tasks").insert({
      project_id: id,
      created_by: user.id,
      title: taskForm.title.trim(),
      priority: taskForm.priority,
      status: taskForm.status,
      task_type: taskForm.task_type,
      assigned_to: taskForm.assigned_to === "none" ? null : taskForm.assigned_to,
      description: "",
    });
    setTaskOpen(false);
    setTaskForm({ title: "", priority: "medium", status: "todo", task_type: "engineering", assigned_to: "none" });
    toast.success("Task created");
    load();
  };

  const addNote = async () => {
    if (!selectedTask || !user || !note.trim()) return;
    await supabase.from("task_comments").insert({ task_id: selectedTask.id, user_id: user.id, note: note.trim() });
    setNote("");
    toast.success("Note added");
    load();
  };

  if (loading) return <PageShell title="Project"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></PageShell>;
  if (!project) return <PageShell title="Project"><EmptyState text="Project not found." /></PageShell>;

  const assignees = members.length ? members.map((m) => m.user_id) : people.map((p) => p.user_id);

  return (
    <PageShell
      title={project.name}
      actions={<Chip tone={project.status === "active" ? "success" : "muted"}>{project.status}</Chip>}
    >
      <Tabs defaultValue="overview">
        <TabsList className="h-8">
          <TabsTrigger value="overview" className="text-[12px]">Overview</TabsTrigger>
          <TabsTrigger value="tasks" className="text-[12px]">
            Tasks
            {tasks.length > 0 && <span className="ml-1.5 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{tasks.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="meetings" className="text-[12px]">Meetings</TabsTrigger>
        </TabsList>

        {/* ========================= OVERVIEW ========================= */}
        <TabsContent value="overview" className="mt-4 space-y-4">
          <div className="rounded-md border border-border bg-card p-3">
            <p className="text-[12px] text-muted-foreground">{project.description || "No description."}</p>
            <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-muted-foreground">
              <span>Client: {project.client_name || "Internal"}</span>
              <span>Created by {nameOf(project.created_by)}</span>
              {project.end_date && <span>Target end: {project.end_date}</span>}
            </div>
          </div>

          {/* KPI strip */}
          <KpiStrip
            cells={[
              <StatCard key="tasks" label="Tasks" value={total} hint={`${inProgressCount} in progress`} />,
              <StatCard key="done" label="Done" value={doneCount} hint={`${pct}% complete`} delta={`${pct}%`} />,
              <StatCard key="overdue" label="Overdue" value={overdue.length} hint={maxDelay ? `Max delay ${maxDelay}d` : "On track"} tone={overdue.length ? "destructive" : "success"} />,
              <StatCard key="issues" label="Open issues" value={openIssues} hint={`${resolvedIssues} resolved`} tone={openIssues ? "destructive" : "success"} />,
            ]}
          />

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Status mix */}
            <SectionCard title="Status mix">
              <ChartContainer config={statusConfig} className="h-[200px] w-full">
                <PieChart>
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Pie data={statusData} dataKey="count" nameKey="status" cx="50%" cy="50%" innerRadius={48} outerRadius={80} paddingAngle={3}>
                    {statusData.map((e, i) => <Cell key={i} fill={e.fill} stroke="hsl(var(--card))" strokeWidth={2} />)}
                  </Pie>
                  <ChartLegend content={<ChartLegendContent nameKey="name" className="text-[11px] flex-wrap" />} verticalAlign="bottom" />
                </PieChart>
              </ChartContainer>
            </SectionCard>

            {/* Category % */}
            <SectionCard title="Category mix">
              {typePct.length === 0 ? <EmptyState text="No categorized tasks." /> : (
                <div className="space-y-3">
                  <ChartContainer config={typeConfig} className="h-[160px] w-full">
                    <BarChart data={typePct} layout="vertical" margin={{ left: 8, right: 16 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                      <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="type" width={90} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                      <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "hsl(var(--muted))" }} />
                      <Bar dataKey="pct" name="% of tasks" fill="hsl(234, 55%, 60%)" radius={[0, 4, 4, 0]} maxBarSize={16} />
                    </BarChart>
                  </ChartContainer>
                  <div className="flex flex-wrap gap-2">
                    {typePct.map((d) => (
                      <div key={d.type} className="rounded border border-border px-2 py-1 text-[10px]">
                        <span className="text-muted-foreground">{d.type}</span> <span className="font-medium">{d.pct}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </SectionCard>

            {/* Delay */}
            <SectionCard title="Delay analysis">
              <div className="grid grid-cols-2 gap-3 mb-3">
                <div className="rounded-md border border-border p-2">
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Max delay</div>
                  <div className="mt-1 text-[20px] font-medium leading-none">{maxDelay} days</div>
                  <div className="text-[10px] text-muted-foreground mt-1">Across overdue tasks</div>
                </div>
                <div className="rounded-md border border-border p-2">
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Avg delay</div>
                  <div className="mt-1 text-[20px] font-medium leading-none">{avgDelay} days</div>
                  <div className="text-[10px] text-muted-foreground mt-1">{overdue.length} overdue</div>
                </div>
              </div>
              <p className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Overdue days by assignee</p>
              {delayByAssignee.length === 0 ? <p className="text-[11px] text-success">No overdue tasks — on track.</p> : (
                <ChartContainer config={typeConfig} className="h-[150px] w-full">
                  <BarChart data={delayByAssignee} layout="vertical" margin={{ left: 8, right: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                    <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "hsl(var(--muted))" }} />
                    <Bar dataKey="days" name="days" fill="hsl(0, 72%, 51%)" radius={[0, 4, 4, 0]} maxBarSize={16} />
                  </BarChart>
                </ChartContainer>
              )}
            </SectionCard>

            {/* Blockers */}
            <SectionCard title="Blockers" action={<Chip tone={blockers.length ? "destructive" : "success"}>{blockers.length}</Chip>}>
              {blockers.length === 0 ? <EmptyState text="No blocked tasks." /> : (
                <div className="space-y-1">
                  {blockers.map((t) => (
                    <div key={t.id} className="flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-muted">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[11px]">
                          <AlertTriangle className="h-3 w-3 text-destructive" />
                          <span className="truncate font-medium">{t.title}</span>
                        </div>
                        <div className="text-[10px] text-muted-foreground pl-5">{nameOf(t.assigned_to)} · due {t.due_date || "—"}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            {/* Issues */}
            <SectionCard
              title="Issues"
              action={
                <Dialog open={issueOpen} onOpenChange={setIssueOpen}>
                  <DialogTrigger asChild>
                    <Button size="sm" variant="outline" className="h-6 text-[11px] gap-1"><Bug className="h-3 w-3" /> Report</Button>
                  </DialogTrigger>
                  <DialogContent className="sm:max-w-md">
                    <DialogHeader><DialogTitle className="text-[14px]">Report an issue</DialogTitle></DialogHeader>
                    <div className="space-y-3">
                      <Input placeholder="Issue title" value={issueTitle} onChange={(e) => setIssueTitle(e.target.value)} className="h-8 text-[12px]" />
                      <Textarea placeholder="Description" value={issueDesc} onChange={(e) => setIssueDesc(e.target.value)} className="min-h-[80px] text-[12px]" />
                      <div className="grid grid-cols-2 gap-3">
                        <Select value={issueSeverity} onValueChange={setIssueSeverity}>
                          <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {Object.entries(SEVERITY_LABELS).map(([k, v]) => <SelectItem key={k} value={k} className="text-[12px]">{v}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <Select value={issueAssignee} onValueChange={setIssueAssignee}>
                          <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="Assign to" /></SelectTrigger>
                          <SelectContent>
                            {people.map((p) => <SelectItem key={p.user_id} value={p.user_id} className="text-[12px]">{p.full_name || "Unnamed"}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <DialogFooter>
                      <Button size="sm" className="h-7 text-[12px]" onClick={reportIssue}>Report</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              }
            >
              <div className="mb-3 grid grid-cols-3 gap-3">
                <div className="rounded-md border border-border p-2 text-center">
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Open</div>
                  <div className="text-[18px] font-medium leading-none text-destructive">{openIssues}</div>
                </div>
                <div className="rounded-md border border-border p-2 text-center">
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Prog</div>
                  <div className="text-[18px] font-medium leading-none text-info">{progIssues}</div>
                </div>
                <div className="rounded-md border border-border p-2 text-center">
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Resolved</div>
                  <div className="text-[18px] font-medium leading-none text-success">{resolvedIssues}</div>
                </div>
              </div>
              {issues.length === 0 ? <EmptyState text="No issues." /> : (
                <div className="space-y-1">
                  {issues.map((issue) => (
                    <div key={issue.id} className="flex items-center justify-between gap-3 rounded px-2 py-1.5 hover:bg-muted">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[12px] font-medium truncate">{issue.title}</span>
                          <Chip tone={SEVERITY_TONES[issue.severity]}>{SEVERITY_LABELS[issue.severity]}</Chip>
                        </div>
                        <div className="text-[10px] text-muted-foreground">{ISSUE_STATUS_LABELS[issue.status]} · {nameOf(issue.assignee_id)}</div>
                      </div>
                      {issue.status !== "resolved" ? (
                        <Button size="sm" variant="ghost" className="h-6 text-[11px] gap-1 text-success" onClick={() => resolveIssue(issue.id)}>
                          <CheckCircle2 className="h-3.5 w-3.5" /> Resolve
                        </Button>
                      ) : (
                        <Button size="sm" variant="ghost" className="h-6 text-[11px] text-muted-foreground" onClick={() => reopenIssue(issue.id)}>Reopen</Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            {/* Activity feed */}
            <SectionCard title="Recent updates">
              {activity.length === 0 ? <EmptyState text="No updates yet." /> : (
                <div className="space-y-2">
                  {activity.map((a) => (
                    <div key={a.id} className="rounded border border-border p-2">
                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                        <span className="font-medium text-foreground">{a.user}</span>
                        <span>on</span>
                        <span className="text-primary">{a.task}</span>
                        <span className="ml-auto">{new Date(a.created_at).toLocaleDateString()}</span>
                      </div>
                      <p className="mt-1 text-[11px] whitespace-pre-wrap">{a.note}</p>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            {/* Team + Files */}
            <SectionCard title="Team">
              {isManager && (
                <div className="mb-3 flex gap-2">
                  <Select value={addUser} onValueChange={setAddUser}>
                    <SelectTrigger className="h-7 text-[12px]"><SelectValue placeholder="Add member" /></SelectTrigger>
                    <SelectContent>
                      {people.filter((p) => !members.some((m) => m.user_id === p.user_id)).map((p) => (
                        <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button size="sm" className="h-7 text-[12px] gap-1.5" onClick={addMember}><UserPlus className="h-3.5 w-3.5" /> Add</Button>
                </div>
              )}
              {members.length === 0 ? <EmptyState text="No members assigned." /> : (
                <div className="space-y-1">
                  {members.map((m) => (
                    <div key={m.id} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-muted">
                      <span className="text-[12px]">{nameOf(m.user_id)}</span>
                      {isManager && (
                        <button onClick={() => removeMember(m.id)} className="text-muted-foreground hover:text-destructive"><X className="h-3.5 w-3.5" /></button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="Files"
              action={
                <label className="text-[11px] text-primary hover:underline cursor-pointer inline-flex items-center gap-1">
                  <Upload className="h-3 w-3" /> {uploading ? "Uploading..." : "Upload"}
                  <input type="file" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
                </label>
              }
            >
              {files.length === 0 ? <EmptyState text="No files yet." /> : (
                <div className="space-y-1">
                  {files.map((f) => (
                    <div key={f.id} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-muted">
                      <div className="min-w-0">
                        <div className="text-[12px] truncate">{f.file_name}</div>
                        <div className="text-[10px] text-muted-foreground">v{f.version} · {(f.file_size / 1024).toFixed(0)} KB · {nameOf(f.uploaded_by)}</div>
                      </div>
                      <button onClick={() => download(f.file_path, f.file_name)} className="text-muted-foreground hover:text-primary"><Download className="h-3.5 w-3.5" /></button>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>
        </TabsContent>

        {/* ========================= TASKS ========================= */}
        <TabsContent value="tasks" className="mt-4">
          <div className="flex flex-col gap-3 md:flex-row">
            {/* Left: task list */}
            <div className="rounded-md border border-border overflow-hidden w-full md:w-1/2 lg:w-[46%]">
              <div className="flex items-center justify-between border-b border-border bg-muted/30 px-3 h-9">
                <span className="text-[12px] font-medium">Existing tasks</span>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-muted-foreground">{tasks.length} total</span>
                  {canManageTasks && (
                    <DialogTriggerButton
                      disabled={!canManageTasks}
                      open={taskOpen}
                      onOpenChange={setTaskOpen}
                      createTask={createTask}
                      taskForm={taskForm}
                      setTaskForm={setTaskForm}
                      assignees={assignees}
                      nameOf={nameOf}
                    />
                  )}
                </div>
              </div>
              {tasks.length === 0 ? <EmptyState text="No tasks yet." /> : (
                <div className="max-h-[560px] overflow-y-auto divide-y divide-border">
                  {tasks.map((t) => (
                    <button
                      key={t.id}
                      onClick={() => setSelectedTask(t.id === selectedTask?.id ? null : t)}
                      className={`flex w-full flex-col gap-1 px-3 py-2 text-left hover:bg-muted ${selectedTask?.id === t.id ? "bg-muted/60" : ""}`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-[12px] font-medium truncate">{t.title}</span>
                        <Chip tone={priorityTone(t.priority)}>{t.priority}</Chip>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                        <Chip tone="info">{t.task_type ? TASK_TYPE_LABELS[t.task_type] : "Task"}</Chip>
                        <span>{TASK_STATUS_LABELS[t.status]}</span>
                        <span>·</span>
                        <span>{nameOf(t.assigned_to)}</span>
                        {t.due_date && t.due_date < todayISO() && t.status !== "done" && (
                          <span className="text-destructive">overdue {overdueDays(t.due_date)}d</span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {/* Right: inline task detail */}
            <div className="rounded-md border border-border bg-card w-full md:w-1/2 md:flex-1 min-h-[320px]">
              {selectedTask ? <TaskDetail task={selectedTask} comments={commentsFor(selectedTask.id)} canManage={canManageTasks} note={note} setNote={setNote} onAddNote={addNote} onUpdate={updateTask} nameOf={nameOf} taskForm={taskForm} setTaskForm={setTaskForm} createTask={createTask} assignees={assignees} open={taskOpen} setOpen={setTaskOpen} tasks={tasks} setSelectedTask={setSelectedTask} /> : (
                <div className="flex h-full items-center justify-center p-8 text-center">
                  <div className="space-y-1">
                    <ListTodo className="mx-auto h-6 w-6 text-muted-foreground/60" />
                    <p className="text-[12px] text-muted-foreground">Select a task on the left to open it here.</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </TabsContent>

        {/* ========================= MEETINGS ========================= */}
        <TabsContent value="meetings" className="mt-4 space-y-4">
          <SectionCard title="Meetings" action={<Link to="/meetings" className="text-[11px] text-primary hover:underline">Open meetings / Schedule</Link>}>
            {meetings.length === 0 ? <EmptyState text="No meetings linked to this project." /> : (
              <div className="space-y-1">
                {meetings.map((m) => (
                  <div key={m.id} className="flex items-center justify-between rounded px-2 py-2 hover:bg-muted">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[12px] font-medium truncate">{m.title}</span>
                        {m.meeting_link && <a href={m.meeting_link} target="_blank" rel="noreferrer" className="text-[11px] text-primary hover:underline">Join</a>}
                      </div>
                      <div className="text-[10px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleString()}</div>
                    </div>
                    <span className="text-[10px] text-muted-foreground">{m.duration_minutes}m</span>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, TASK_STATUSES, TASK_STATUS_LABELS, TASK_TYPE_LABELS, TASK_TYPES, PRIORITIES } from "@/hooks/use-workplace";
import { useTasksBundle } from "@/hooks/use-tasks-bundle";
import { PageShell, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import { BoardView } from "@/components/tasks/BoardView";
import { GridView } from "@/components/tasks/GridView";
import { ListView } from "@/components/tasks/ListView";
import { ChartsView } from "@/components/tasks/ChartsView";
import { TaskDetailPane, type TaskDetailCallbacks } from "@/components/tasks/TaskDetailPane";
import { ViewSwitcher, type TaskView } from "@/components/tasks/ViewSwitcher";
import { AvatarStack } from "@/components/tasks/primitives";
import type { Task, TaskCallbacks } from "@/components/tasks/types";
import { taskAssigneeIds } from "@/components/tasks/types";
import { Loader2, UserPlus, X, Download, Upload, Plus, Bug, CheckCircle2, AlertTriangle, Clock, ArrowRight, Eye } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";
import { FilePreview } from "@/components/FilePreview";

const SEVERITY_LABELS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
const SEVERITY_TONES: Record<string, "muted" | "warning" | "destructive" | "info"> = { low: "muted", medium: "warning", high: "destructive", critical: "destructive" };
const ISSUE_STATUS_LABELS: Record<string, string> = { open: "Open", in_progress: "In Progress", resolved: "Resolved" };

const STATUS_CHART_COLORS: Record<string, string> = {
  todo: "hsl(220, 9%, 62%)",
  in_progress: "hsl(38, 92%, 50%)",
  blocked: "hsl(0, 72%, 51%)",
  bug: "hsl(280, 65%, 55%)",
  done: "hsl(142, 70%, 40%)",
};

function overdueDays(due?: string | null): number {
  if (!due) return 0;
  const diff = Math.floor((Date.now() - new Date(due + "T23:59:59").getTime()) / 86400000);
  return diff > 0 ? diff : 0;
}

function PropRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-20 shrink-0 uppercase tracking-wide text-[9px] text-muted-foreground">{label}</span>
      <span className="truncate">{children}</span>
    </div>
  );
}

type TaskFormState = { title: string; priority: string; status: string; task_type: string; assigned_to: string };

function NewTaskDialog({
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
        <Button disabled={disabled} size="sm" className="h-7 text-[12px] gap-1"><Plus className="h-3.5 w-3.5" /> New task</Button>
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

export default function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const { user, isManager } = useAuth();
  const { people, nameOf } = useDirectory();
  const { bundle, loading: bundleLoading, reload, projects } = useTasksBundle(id);
  const [project, setProject] = useState<Tables<"projects"> | null>(null);
  const [members, setMembers] = useState<Tables<"project_members">[]>([]);
  const [files, setFiles] = useState<Tables<"workplace_files">[]>([]);
  const [meetings, setMeetings] = useState<Tables<"meetings">[]>([]);
  const [issues, setIssues] = useState<Tables<"issues">[]>([]);
  const [addUser, setAddUser] = useState("");
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueTitle, setIssueTitle] = useState("");
  const [issueDesc, setIssueDesc] = useState("");
  const [issueSeverity, setIssueSeverity] = useState("medium");
  const [issueAssignee, setIssueAssignee] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [tab, setTab] = useState("overview");
  const [taskView, setTaskView] = useState<TaskView>("board");
  const [gridGroupBy, setGridGroupBy] = useState<"none" | "status" | "priority" | "assignee" | "project">("none");
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<Tables<"workplace_files"> | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [taskForm, setTaskForm] = useState<TaskFormState>({
    title: "", priority: "medium", status: "todo", task_type: "engineering", assigned_to: "none",
  });

  useEffect(() => {
    if (!id) { setLoading(false); return; }
    (async () => {
      const [pr, mem, fl, meet, iss] = await Promise.all([
        supabase.from("projects").select("*").eq("id", id).maybeSingle(),
        supabase.from("project_members").select("*").eq("project_id", id),
        supabase.from("workplace_files").select("*").eq("project_id", id).order("created_at", { ascending: false }),
        supabase.from("meetings").select("*").eq("project_id", id).order("scheduled_at", { ascending: false }),
        supabase.from("issues").select("*").eq("project_id", id).order("created_at", { ascending: false }),
      ]);
      setProject(pr.data);
      setMembers(mem.data || []);
      setFiles(fl.data || []);
      setMeetings(meet.data || []);
      setIssues(iss.data || []);
      setLoading(false);
    })();
  }, [id]);

  useEffect(() => { if (id) reload(); }, [id, reload]);

  const isMember = !!user && members.some((m) => m.user_id === user.id);
  const isLead = !!user && project?.created_by === user.id;
  // Only managers / team leads manage task metadata & creation.
  const canManageTasks = !!isManager || isLead;
  const tasks = bundle.tasks;

  // --- derived KPIs / insights ----------------------------------------------
  const total = tasks.length;
  const doneCount = tasks.filter((t) => t.status === "done").length;
  const inProgressCount = tasks.filter((t) => t.status === "in_progress").length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;
  const overdue = tasks.filter((t) => t.status !== "done" && overdueDays(t.due_date) > 0);
  const maxDelay = Math.max(0, ...overdue.map((t) => overdueDays(t.due_date)));
  const avgDelay = overdue.length ? Math.round(overdue.reduce((s, t) => s + overdueDays(t.due_date), 0) / overdue.length) : 0;

  const blockers = tasks.filter((t) => t.status === "blocked");

  const activity = useMemo(() => {
    const byTaskId = new Map(tasks.map((t) => [t.id, t.title]));
    return Object.values(bundle.commentsByTask)
      .flat()
      .filter((c) => byTaskId.has(c.task_id))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 8)
      .map((c) => ({ id: c.id, task: byTaskId.get(c.task_id), user: nameOf(c.user_id), note: c.note, created_at: c.created_at }));
  }, [tasks, bundle.commentsByTask, nameOf]);

  const openIssues = issues.filter((i) => i.status === "open").length;
  const progIssues = issues.filter((i) => i.status === "in_progress").length;
  const resolvedIssues = issues.filter((i) => i.status === "resolved").length;

  // --- overview state (Linear-style "state before story") -------------------
  const health = useMemo(() => {
    if (blockers.length) return { label: "Blocked", tone: "destructive" as const };
    if (overdue.length || openIssues > 0) return { label: "At risk", tone: "warning" as const };
    return { label: "On track", tone: "success" as const };
  }, [blockers.length, overdue.length, openIssues]);

  const priorityLabel = useMemo(() => {
    const active = PRIORITIES.filter((p) => tasks.some((t) => t.priority === p));
    return active.length ? active[active.length - 1] : null;
  }, [tasks]);

  const statusSegments = TASK_STATUSES.map((s) => {
    const count = tasks.filter((t) => t.status === s).length;
    return { status: s, label: TASK_STATUS_LABELS[s], count, pct: total ? Math.round((count / total) * 100) : 0, color: STATUS_CHART_COLORS[s] };
  });

  const completedLogs = useMemo(() => {
    const byDay = new Map<string, number>();
    tasks.forEach((t) => {
      if (t.status === "done" && t.completed_at) {
        const d = t.completed_at.slice(0, 10);
        byDay.set(d, (byDay.get(d) || 0) + 1);
      }
    });
    const out: { day: string; count: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const dt = new Date();
      dt.setDate(dt.getDate() - i);
      const k = dt.toISOString().slice(0, 10);
      out.push({ day: k, count: byDay.get(k) || 0 });
    }
    return out;
  }, [tasks]);
  const logsConfig: ChartConfig = { count: { label: "Completed", color: "hsl(142, 70%, 40%)" } };

  const attention = useMemo(() => {
    const items: { key: string; kind: "blocked" | "overdue" | "issue"; title: string; sub: string; taskId?: string; issue?: Tables<"issues"> }[] = [];
    blockers.forEach((t) => items.push({ key: `b-${t.id}`, kind: "blocked", title: t.title, sub: `${nameOf(t.assigned_to)} · due ${t.due_date || "—"}`, taskId: t.id }));
    overdue.forEach((t) => items.push({ key: `o-${t.id}`, kind: "overdue", title: t.title, sub: `${overdueDays(t.due_date)}d overdue · ${nameOf(t.assigned_to)}`, taskId: t.id }));
    issues.filter((i) => i.status !== "resolved").forEach((i) => items.push({ key: `i-${i.id}`, kind: "issue", title: i.title, sub: `${ISSUE_STATUS_LABELS[i.status]} · ${nameOf(i.assignee_id)}`, issue: i }));
    return items;
  }, [blockers, overdue, issues, nameOf]);

  // --- handlers -------------------------------------------------------------
  const addMember = async () => {
    if (!id || !addUser) return;
    const { error } = await supabase.from("project_members").insert({ project_id: id, user_id: addUser });
    if (error) return toast.error(error.message);
    setAddUser("");
    loadShell();
  };

  async function loadShell() {
    if (!id) return;
    const [fl, meet, iss] = await Promise.all([
      supabase.from("workplace_files").select("*").eq("project_id", id).order("created_at", { ascending: false }),
      supabase.from("meetings").select("*").eq("project_id", id).order("scheduled_at", { ascending: false }),
      supabase.from("issues").select("*").eq("project_id", id).order("created_at", { ascending: false }),
    ]);
    setFiles(fl.data || []);
    setMeetings(meet.data || []);
    setIssues(iss.data || []);
  }

  const removeMember = async (mid: string) => {
    await supabase.from("project_members").delete().eq("id", mid);
    loadShell();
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
      visibility: "private",
    });
    setUploading(false);
    toast.success("File uploaded (private — only you can see it until shared)");
    loadShell();
  };

  const visibleFiles = useMemo(() => {
    if (!user) return files.filter((f) => f.visibility === "project" || f.visibility === "shared");
    return files.filter((f) => f.visibility === "project" || f.visibility === "shared" || f.uploaded_by === user.id);
  }, [files, user]);

  const shareDoc = async (f: Tables<"workplace_files">) => {
    if (!user || f.visibility === "project") return;
    const { error } = await supabase.from("workplace_files").update({ visibility: "project" }).eq("id", f.id);
    if (error) return toast.error(error.message);
    loadShell();
  };

  const openPreview = (f: Tables<"workplace_files">) => {
    setPreviewFile(f);
    setPreviewOpen(true);
  };

  // kept for download button inside preview
  const download = async (path: string, name: string) => {
    const { data, error } = await supabase.storage.from("workplace-files").createSignedUrl(path, 60);
    if (error || !data) return toast.error("Could not open file");
    const a = document.createElement("a");
    a.href = data.signedUrl;
    a.download = name;
    a.target = "_blank";
    a.click();
  };

  function docIcon(mime: string) {
    if (mime?.startsWith("image")) return "🖼";
    if (mime?.includes("pdf")) return "📄";
    if (mime?.includes("spreadsheet") || mime?.includes("excel")) return "📊";
    if (mime?.includes("word") || mime?.includes("msword")) return "📝";
    if (mime?.includes("zip") || mime?.includes("compress")) return "🗜";
    return "📎";
  }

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
    loadShell();
  };

  const resolveIssue = async (issueId: string) => {
    await supabase.from("issues").update({ status: "resolved", resolved_at: new Date().toISOString() }).eq("id", issueId);
    toast.success("Issue resolved");
    loadShell();
  };

  const reopenIssue = async (issueId: string) => {
    await supabase.from("issues").update({ status: "open", resolved_at: null }).eq("id", issueId);
    toast.success("Issue reopened");
    loadShell();
  };

  const updateTask = async (taskId: string, patch: Partial<Task>) => {
    const withTs = { ...patch, updated_at: new Date().toISOString() };
    if (withTs.status) {
      if (withTs.status === "done") withTs.completed_at = new Date().toISOString();
      else if (withTs.status !== "done") withTs.completed_at = null;
    }
    const { error } = await supabase.from("tasks").update(withTs).eq("id", taskId);
    if (error) return toast.error(error.message);
    reload();
  };

  const createTask = async () => {
    if (!id || !user || !taskForm.title.trim()) return toast.error("Title is required");
    const assignedTo = taskForm.assigned_to === "none" ? null : taskForm.assigned_to;
    const { error } = await supabase.from("tasks").insert({
      project_id: id,
      created_by: user.id,
      title: taskForm.title.trim(),
      priority: taskForm.priority,
      status: taskForm.status,
      task_type: taskForm.task_type,
      assigned_to: assignedTo,
      description: "",
    });
    if (error) return toast.error(error.message);
    // Dict-driven notification — no if/else chain, uses map for payload
    const notifyPayload: Record<string, any> = {
      [assignedTo || ""]: { user_id: assignedTo, title: "New task assigned", body: `${taskForm.title.trim()} in ${project?.name || "project"}`, kind: "task", link: `/projects/${id}` },
    };
    if (assignedTo && assignedTo !== user.id && notifyPayload[assignedTo]) {
      await supabase.from("notifications").insert(notifyPayload[assignedTo]);
    }
    setTaskOpen(false);
    setTaskForm({ title: "", priority: "medium", status: "todo", task_type: "engineering", assigned_to: "none" });
    toast.success(assignedTo && assignedTo !== user.id ? "Task created — assignee notified in-app" : "Task created");
    reload();
  };

  const quickAddTask = async (status: string, title: string) => {
    if (!id || !user) return;
    const { error } = await supabase.from("tasks").insert({
      project_id: id,
      created_by: user.id,
      title,
      status,
      priority: "medium",
      task_type: "engineering",
      assigned_to: null,
      description: "",
    });
    if (error) return toast.error(error.message);
    reload();
  };

  const bulkUpdate = async (ids: string[], patch: Partial<Task>) => {
    if (!ids.length) return;
    const { error } = await supabase
      .from("tasks")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .in("id", ids);
    if (error) return toast.error(error.message);
    toast.success(`Updated ${ids.length} tasks`);
    reload();
  };

  async function deleteTask(taskId: string) {
    const { error } = await supabase.from("tasks").delete().eq("id", taskId);
    if (error) return toast.error(error.message);
    if (activeTaskId === taskId) setActiveTaskId(null);
    toast.success("Task deleted");
    reload();
  }

  const taskHandlers: TaskCallbacks = {
    onOpen: (t) => setActiveTaskId(t.id),
    onUpdate: updateTask,
    onQuickAdd: canManageTasks ? quickAddTask : () => toast.error("Only the project lead or a manager can create tasks"),
    onDelete: deleteTask,
  };

  const detailCallbacks: TaskDetailCallbacks = {
    onClose: () => setActiveTaskId(null),
    onUpdate: updateTask,
    onToggleChecklist: async (item, done) => {
      await supabase.from("task_checklist").update({ done }).eq("id", item.id);
      reload();
    },
    onAddChecklist: async (taskId, title) => {
      const { error } = await supabase.from("task_checklist").insert({ task_id: taskId, title });
      if (error) return toast.error(error.message);
      reload();
    },
    onDeleteChecklist: async (itemId) => {
      await supabase.from("task_checklist").delete().eq("id", itemId);
      reload();
    },
    onAddComment: async (taskId, note, files) => {
      if (!user) return;
      const { data, error } = await supabase.from("task_comments")
        .insert({ task_id: taskId, user_id: user.id, note })
        .select("id")
        .single();
      if (error) return toast.error(error.message);
      const commentId = (data as { id?: string })?.id;
      if (files?.length) {
        for (const file of files) {
          const path = `${user.id}/${taskId}/${Date.now()}-${file.name}`;
          const { error: upErr } = await supabase.storage.from("workplace-files").upload(path, file);
          if (upErr) { toast.error(`Upload failed: ${file.name}`); continue; }
          await supabase.from("workplace_files").insert({
            project_id: id,
            task_id: taskId,
            comment_id: commentId ?? null,
            uploaded_by: user.id,
            file_name: file.name,
            file_path: path,
            file_size: file.size,
            mime_type: file.type || "application/octet-stream",
            version: 1,
            visibility: "project",
          });
        }
        toast.success(note ? "Update posted with attachments" : "Files attached to update");
      } else if (note) {
        toast.success("Update posted");
      }
      reload();
    },
    onAttachFiles: async (taskId, files) => {
      if (!user) return;
      for (const file of files) {
        const path = `${user.id}/${taskId}/${Date.now()}-${file.name}`;
        const { error: upErr } = await supabase.storage.from("workplace-files").upload(path, file);
        if (upErr) { toast.error(`Upload failed: ${file.name}`); continue; }
        await supabase.from("workplace_files").insert({
          project_id: id,
          task_id: taskId,
          uploaded_by: user.id,
          file_name: file.name,
          file_path: path,
          file_size: file.size,
          mime_type: file.type || "application/octet-stream",
          version: 1,
          visibility: "project",
        });
      }
      toast.success(`${files.length} file${files.length > 1 ? "s" : ""} attached`);
      reload();
    },
    onDeleteTask: deleteTask,
  };

  if (loading || (bundleLoading && tasks.length === 0)) return <PageShell title="Project"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></PageShell>;
  if (!project) return <PageShell title="Project"><EmptyState text="Project not found." /></PageShell>;

  const assignees = members.length ? members.map((m) => m.user_id) : people.map((p) => p.user_id);
  const activeTask = tasks.find((t) => t.id === activeTaskId) ?? null;
  // Assigned employees (and project members) can post progress, checklist & files.
  const activeCanWork =
    canManageTasks ||
    isMember ||
    (!!user && !!activeTask && taskAssigneeIds(activeTask).includes(user.id));

  return (
    <PageShell
      title={project.name}
      actions={<Chip tone={project.status === "active" ? "success" : "muted"}>{project.status}</Chip>}
    >
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-8">
          <TabsTrigger value="overview" className="text-[12px]">Overview</TabsTrigger>
          <TabsTrigger value="tasks" className="text-[12px]">
            Tasks
            {tasks.length > 0 && <span className="ml-1.5 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{tasks.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="meetings" className="text-[12px]">Meetings</TabsTrigger>
          <TabsTrigger value="docs" className="text-[12px]">
            Docs
            {files.length > 0 && <span className="ml-1.5 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{files.length}</span>}
          </TabsTrigger>
        </TabsList>

        {/* ========================= OVERVIEW ========================= */}
        <TabsContent value="overview" className="mt-4 space-y-4">
          {/* HERO — identity + health + progress */}
          <div className="rounded-lg border border-border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[16px] font-semibold tracking-tight">{project.name}</span>
                  <Chip tone={health.tone}>{health.label}</Chip>
                  <Chip tone={project.status === "active" ? "success" : "muted"}>{project.status}</Chip>
                </div>
                <p className="mt-1 text-[12px] text-muted-foreground">{project.description || "No description."}</p>
              </div>
              <div className="text-right">
                <div className="text-[26px] font-semibold leading-none">{pct}%</div>
                <div className="mt-1 text-[10px] uppercase tracking-wide text-muted-foreground">{doneCount}/{total} done</div>
              </div>
            </div>
            <div className="mt-4 flex h-2 w-full overflow-hidden rounded-full bg-muted">
              {statusSegments.map((s) =>
                s.count > 0 ? (
                  <div key={s.status} className="h-full" style={{ width: `${s.pct}%`, backgroundColor: s.color }} title={`${s.label}: ${s.count}`} />
                ) : null,
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-muted-foreground">
              {statusSegments.map((s) => (
                <span key={s.status} className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: s.color }} />
                  {s.label}
                  <span className="font-medium text-foreground">{s.count}</span>
                </span>
              ))}
            </div>
          </div>

          {/* PROPERTY ROWS — stable state as labelled chip rows */}
          <div className="rounded-lg border border-border bg-card px-4 py-3">
            <div className="grid gap-x-10 gap-y-2 text-[11px] sm:grid-cols-2">
              <PropRow label="Client">{project.client_name || "Internal"}</PropRow>
              <PropRow label="Lead">{nameOf(project.created_by)}</PropRow>
              <PropRow label="Priority">
                {priorityLabel ? <Chip tone={priorityLabel === "high" ? "destructive" : priorityLabel === "medium" ? "warning" : "muted"}>{priorityLabel}</Chip> : <span className="text-muted-foreground">—</span>}
              </PropRow>
              <PropRow label="Team"><AvatarStack ids={members.map((m) => m.user_id)} nameOf={nameOf} max={5} /></PropRow>
              <PropRow label="Timeframe"><span>{project.start_date || "—"} → {project.end_date || "Open"}</span></PropRow>
              <PropRow label="Files"><span>{visibleFiles.length} visible of {files.length} attached</span></PropRow>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            {/* MAIN COLUMN */}
            <div className="space-y-4 lg:col-span-2">
              {/* Progress trend */}
              <div className="rounded-lg border border-border bg-card p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 className="text-[12px] font-medium">Completed · last 14 days</h3>
                  <span className="text-[10px] text-muted-foreground">
                    {overdue.length ? (
                      <>Max delay <span className="font-medium text-[hsl(var(--destructive))]">{maxDelay}d</span> · Avg {avgDelay}d</>
                    ) : (
                      "No overdue tasks"
                    )}
                  </span>
                </div>
                <ChartContainer config={logsConfig} className="h-[140px] w-full">
                  <BarChart data={completedLogs} margin={{ left: -18, right: 4, top: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                    <XAxis dataKey="day" tick={{ fontSize: 9 }} tickFormatter={(d: string) => d.slice(5)} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} width={24} tick={{ fontSize: 9 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
                    <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "hsl(var(--muted))" }} />
                    <Bar dataKey="count" name="Completed" fill="hsl(142, 70%, 40%)" radius={[2, 2, 0, 0]} maxBarSize={16} />
                  </BarChart>
                </ChartContainer>
              </div>

              {/* Needs attention */}
              <div className="rounded-lg border border-border bg-card p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 className="text-[12px] font-medium">
                    Needs attention
                    {attention.length > 0 && <span className="ml-1.5 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{attention.length}</span>}
                  </h3>
                  <Dialog open={issueOpen} onOpenChange={setIssueOpen}>
                    <DialogTrigger asChild>
                      <Button size="sm" variant="outline" className="h-6 gap-1 text-[11px]"><Bug className="h-3 w-3" /> Report issue</Button>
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
                </div>
                <div className="mb-3 flex gap-4 text-[10px] text-muted-foreground">
                  <span><span className="font-medium text-destructive">{openIssues}</span> open</span>
                  <span><span className="font-medium text-info">{progIssues}</span> in progress</span>
                  <span><span className="font-medium text-success">{resolvedIssues}</span> resolved</span>
                </div>
                {attention.length === 0 ? <EmptyState text="Nothing needs attention." /> : (
                  <div className="space-y-1">
                    {attention.map((a) => (
                      <div key={a.key} className="group flex items-center gap-2 rounded px-2 py-1.5 hover:bg-muted/60">
                        {a.kind === "blocked" && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-destructive" />}
                        {a.kind === "overdue" && <Clock className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--destructive))]" />}
                        {a.kind === "issue" && <Bug className="h-3.5 w-3.5 shrink-0 text-warning" />}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12px]">{a.title}</div>
                          <div className="truncate text-[10px] text-muted-foreground">{a.sub}</div>
                        </div>
                        {a.issue ? (
                          a.issue.status !== "resolved" ? (
                            <button onClick={() => resolveIssue(a.issue!.id)} className="inline-flex shrink-0 items-center gap-1 text-[11px] text-success hover:underline">
                              <CheckCircle2 className="h-3 w-3" /> Resolve
                            </button>
                          ) : (
                            <button onClick={() => reopenIssue(a.issue!.id)} className="shrink-0 text-[11px] text-muted-foreground hover:underline">Reopen</button>
                          )
                        ) : (
                          <button
                            onClick={() => { setTab("tasks"); setActiveTaskId(a.taskId); }}
                            className="shrink-0 text-[11px] text-primary opacity-0 hover:underline group-hover:opacity-100"
                          >
                            Open <ArrowRight className="inline h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Activity */}
              <div className="rounded-lg border border-border bg-card p-4">
                <h3 className="mb-3 text-[12px] font-medium">Activity</h3>
                {activity.length === 0 ? <EmptyState text="No updates yet." /> : (
                  <div className="space-y-2">
                    {activity.map((a) => (
                      <div key={a.id} className="flex items-start gap-2.5">
                        <span className="mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: "color-mix(in srgb, hsl(234, 55%, 60%) 15%, transparent)" }}>
                          <ArrowRight className="h-2.5 w-2.5" style={{ color: "hsl(234, 55%, 60%)" }} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px]">
                            <span className="font-medium">{a.user}</span>
                            <span className="text-muted-foreground"> commented on </span>
                            <span className="text-primary">{a.task}</span>
                          </div>
                          <p className="mt-0.5 whitespace-pre-wrap text-[11px] text-muted-foreground">{a.note}</p>
                        </div>
                        <span className="shrink-0 pt-0.5 text-[10px] text-muted-foreground">{new Date(a.created_at).toLocaleDateString()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT RAIL — quiet, secondary */}
            <div className="space-y-4">
              <div className="rounded-lg border border-border bg-card p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-[12px] font-medium">Team</h3>
                  {isManager && (
                    <div className="flex items-center gap-1.5">
                      <Select value={addUser} onValueChange={setAddUser}>
                        <SelectTrigger className="h-6 text-[11px]"><SelectValue placeholder="Add member" /></SelectTrigger>
                        <SelectContent>
                          {people.filter((p) => !members.some((m) => m.user_id === p.user_id)).map((p) => (
                            <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button size="sm" className="h-6 gap-1 text-[11px]" onClick={addMember}><UserPlus className="h-3 w-3" /> Add</Button>
                    </div>
                  )}
                </div>
                {members.length === 0 ? <EmptyState text="No members assigned." /> : (
                  <div className="space-y-1">
                    {members.map((m) => (
                      <div key={m.id} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-muted/60">
                        <span className="flex items-center gap-2 text-[12px]">
                          <AvatarStack ids={[m.user_id]} nameOf={nameOf} size={6} max={1} />
                          {nameOf(m.user_id)}
                        </span>
                        {isManager && (
                          <button onClick={() => removeMember(m.id)} className="text-muted-foreground hover:text-destructive"><X className="h-3.5 w-3.5" /></button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-border bg-card p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-[12px] font-medium">Files</h3>
                  <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1.5" disabled={uploading} onClick={() => document.getElementById("project-file-input")?.click()}>
                    <Upload className="h-3 w-3" /> {uploading ? "Uploading..." : "Upload"}
                  </Button>
                  <input id="project-file-input" type="file" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
                </div>
                {files.length === 0 ? <EmptyState text="No files yet." /> : (
                  <div className="space-y-1">
                    {files.map((f) => (
                      <div key={f.id} className="flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-muted/60">
                        <div className="min-w-0">
                          <div className="truncate text-[12px]">{f.file_name}</div>
                          <div className="text-[10px] text-muted-foreground">v{f.version} · {(f.file_size / 1024).toFixed(0)} KB</div>
                        </div>
                        <button onClick={() => openPreview(f)} className="text-muted-foreground hover:text-primary" title="View in app"><Eye className="h-3.5 w-3.5" /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-border bg-card p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-[12px] font-medium">Meetings</h3>
                  <Link to="/meetings" className="text-[11px] text-primary hover:underline">Schedule</Link>
                </div>
                {meetings.length === 0 ? <EmptyState text="None scheduled." /> : (
                  <div className="space-y-1">
                    {meetings.map((m) => (
                      <div key={m.id} className="flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-muted/60">
                        <div className="min-w-0">
                          <div className="truncate text-[12px]">{m.title}</div>
                          <div className="text-[10px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleString()}</div>
                        </div>
                        {m.meeting_link && <a href={m.meeting_link} target="_blank" rel="noreferrer" className="shrink-0 text-[11px] text-primary hover:underline">Join</a>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </TabsContent>

        {/* ========================= TASKS ========================= */}
        <TabsContent value="tasks" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <ViewSwitcher view={taskView} onChange={setTaskView} />
            {taskView === "grid" && (
              <Select value={gridGroupBy} onValueChange={(v) => setGridGroupBy(v as typeof gridGroupBy)}>
                <SelectTrigger className="h-7 w-40 text-[12px]"><SelectValue placeholder="Group by" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No grouping</SelectItem>
                  <SelectItem value="status">Status</SelectItem>
                  <SelectItem value="priority">Priority</SelectItem>
                  <SelectItem value="assignee">Assignee</SelectItem>
                </SelectContent>
              </Select>
            )}
            <span className="text-[10px] text-muted-foreground">{tasks.length} tasks in this project</span>
            <div className="ml-auto">
              {canManageTasks && (
                <NewTaskDialog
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

          {taskView === "board" ? (
            <BoardView bundle={bundle} callbacks={taskHandlers} activeTaskId={activeTaskId} />
          ) : taskView === "grid" ? (
            <GridView bundle={bundle} callbacks={{ ...taskHandlers, onBulkUpdate: bulkUpdate }} groupBy={gridGroupBy} />
          ) : taskView === "list" ? (
            <ListView bundle={bundle} callbacks={taskHandlers} activeTaskId={activeTaskId} />
          ) : (
            <ChartsView bundle={bundle} />
          )}

          <TaskDetailPane
            task={activeTask}
            bundle={bundle}
            people={people}
            canManage={canManageTasks}
            canWork={activeCanWork}
            callbacks={detailCallbacks}
          />
        </TabsContent>

        {/* ========================= MEETINGS ========================= */}
        <TabsContent value="meetings" className="mt-4 space-y-4">
          <div className="rounded-lg border border-border bg-card p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-[12px] font-medium">Meetings</h3>
              <Link to="/meetings" className="text-[11px] text-primary hover:underline">Open meetings / Schedule</Link>
            </div>
            {meetings.length === 0 ? <EmptyState text="No meetings linked to this project." /> : (
              <div className="space-y-1">
                {meetings.map((m) => (
                  <div key={m.id} className="flex items-center justify-between rounded px-2 py-2 hover:bg-muted">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[12px] font-medium">{m.title}</span>
                        {m.meeting_link && <a href={m.meeting_link} target="_blank" rel="noreferrer" className="text-[11px] text-primary hover:underline">Join</a>}
                      </div>
                      <div className="text-[10px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleString()}</div>
                    </div>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{m.duration_minutes}m</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabsContent>
      {/* ========================= DOCS ========================= */}
        <TabsContent value="docs" className="mt-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] text-muted-foreground">Project documents — architecture, diagrams, specs, proposals, and more. Click a document to open/view it.</p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1.5" disabled={uploading} onClick={() => document.getElementById("project-doc-input")?.click()}>
                <Upload className="h-3 w-3" /> {uploading ? "Uploading…" : "Upload document"}
              </Button>
              <input id="project-doc-input" type="file" multiple className="hidden" onChange={(e) => Array.from(e.target.files || []).forEach((f) => upload(f))} />
            </div>
          </div>
          {visibleFiles.length === 0 ? <EmptyState text="No documents yet. Upload architecture diagrams, roadmaps, specs, etc." /> : (
            <div className="divide-y divide-border overflow-hidden rounded-md border border-border">
              {visibleFiles.map((f) => (
                <div
                  key={f.id}
                  onClick={() => openPreview(f)}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-muted/60 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[14px]">{docIcon(f.mime_type || "")}</span>
                      <span className="truncate text-[12px] font-medium">{f.file_name}</span>
                      {f.visibility === "project" && <span className="text-[10px] text-muted-foreground">shared</span>}
                    </div>
                    <div className="truncate text-[10px] text-muted-foreground">
                      {(f.file_size / 1024).toFixed(0)} KB · {nameOf(f.uploaded_by)} · {new Date(f.created_at).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {user?.id === f.uploaded_by && f.visibility !== "project" && (
                      <button
                        onClick={(e) => { e.stopPropagation(); shareDoc(f); }}
                        className="shrink-0 text-[10px] text-primary hover:underline"
                        title="Share with project"
                      >Share</button>
                    )}
                    <Eye className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
        </Tabs>
      <FilePreview file={previewFile} open={previewOpen} onOpenChange={setPreviewOpen} />
    </PageShell>
  );
}
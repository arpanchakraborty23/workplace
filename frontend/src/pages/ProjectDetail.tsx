import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiList, apiCreate, apiUpdate, apiDelete, apiUpload, apiSignedUrl, apiUploadTaskFile, openSignedFile, buildQuery } from "@/lib/api";
import { format, parseISO, isValid } from "date-fns";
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
import { Loader2, UserPlus, X, Download, Upload, Plus, Bug, CheckCircle2, AlertTriangle, Clock, ArrowRight, Eye, FileText, Trash2, Pencil, NotebookPen } from "lucide-react";
import type { Tables } from "@/lib/db-types";
import { toast } from "sonner";
import { FilePreview } from "@/components/FilePreview";
import { RenameFileDialog } from "@/components/RenameFileDialog";

const SEVERITY_LABELS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
const SEVERITY_TONES: Record<string, "muted" | "warning" | "destructive" | "info"> = { low: "muted", medium: "warning", high: "destructive", critical: "destructive" };
const ISSUE_STATUS_LABELS: Record<string, string> = { open: "Open", in_progress: "In Progress", resolved: "Resolved" };

const STATUS_CHART_COLORS: Record<string, string> = {
  todo: "hsl(220, 9%, 62%)",
  in_progress: "hsl(38, 92%, 50%)",
  blocked: "hsl(0, 72%, 51%)",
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
  const { user, isManager, isAdmin } = useAuth();
  const { people, nameOf } = useDirectory();
  const { bundle, loading: bundleLoading, reload, projects } = useTasksBundle(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [addUser, setAddUser] = useState("");
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueTitle, setIssueTitle] = useState("");
  const [issueDesc, setIssueDesc] = useState("");
  const [issueSeverity, setIssueSeverity] = useState("medium");
  const [issueAssignee, setIssueAssignee] = useState("");
  const [uploading, setUploading] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [tab, setTab] = useState("overview");
  const [taskView, setTaskView] = useState<TaskView>("board");
  const [gridGroupBy, setGridGroupBy] = useState<"none" | "status" | "priority" | "assignee" | "project">("none");
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<Tables<"workplace_files"> | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [renameFile, setRenameFile] = useState<Tables<"workplace_files"> | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [taskForm, setTaskForm] = useState<TaskFormState>({
    title: "", priority: "medium", status: "todo", task_type: "engineering", assigned_to: "none",
  });

  const { data: project, isLoading: projectLoading } = useQuery<Tables<"projects"> | null>({
    queryKey: ["projects", id],
    queryFn: async () => {
      if (!id) return null;
      const pr = await apiList("projects", buildQuery({ eq__id: id }), true);
      return (pr as unknown as Tables<"projects">) ?? null;
    },
    enabled: !!id,
  });

  const { data: members = [] } = useQuery<Tables<"project_members">[]>({
    queryKey: ["project_members", id],
    queryFn: async () => {
      if (!id) return [];
      return (await apiList("project_members", buildQuery({ eq__project_id: id }))) || [];
    },
    enabled: !!id,
  });

  const { data: files = [] } = useQuery<Tables<"workplace_files">[]>({
    queryKey: ["workplace_files", "project", id],
    queryFn: async () => {
      if (!id) return [];
      return (await apiList("workplace_files", buildQuery({ eq__project_id: id, order: "created_at.desc" }))) || [];
    },
    enabled: !!id,
  });

  const { data: meetings = [] } = useQuery<Tables<"meetings">[]>({
    queryKey: ["meetings", "project", id],
    queryFn: async () => {
      if (!id) return [];
      return (await apiList("meetings", buildQuery({ eq__project_id: id, order: "scheduled_at.desc" }))) || [];
    },
    enabled: !!id,
  });

  const { data: issues = [] } = useQuery<Tables<"issues">[]>({
    queryKey: ["issues", id],
    queryFn: async () => {
      if (!id) return [];
      return (await apiList("issues", buildQuery({ eq__project_id: id, order: "created_at.desc" }))) || [];
    },
    enabled: !!id,
  });

  const loading = projectLoading;

  // -- Worksheet (daily_logs scoped to this project) -------------------------
  const { data: projectLogs = [], refetch: refetchLogs } = useQuery<Tables<"daily_logs">[]>({
    queryKey: ["daily_logs", "project", id],
    queryFn: () => apiList<Tables<"daily_logs">>("daily_logs", buildQuery({ eq__project_id: id, order: "log_date.desc" })) as Promise<Tables<"daily_logs">[]>,
    enabled: !!id,
  });

  const { data: projectLogEntries = [] } = useQuery<Tables<"log_entries">[]>({
    queryKey: ["log_entries", "project", id],
    queryFn: async () => {
      if (!id || projectLogs.length === 0) return [];
      return apiList<Tables<"log_entries">>("log_entries") as Promise<Tables<"log_entries">[]>;
    },
    enabled: !!id && projectLogs.length > 0,
  });

  // Filter logs by scope: managers see all, employees see own
  const visibleLogs = useMemo(() => {
    if (isManager || isAdmin) return projectLogs;
    return projectLogs.filter((l) => l.user_id === user?.id);
  }, [projectLogs, isManager, isAdmin, user]);

  const entriesByLog = useMemo(() => {
    const map: Record<string, Tables<"log_entries">[]> = {};
    projectLogEntries.forEach((e) => {
      const logId = (e as any).log_id;
      if (logId) (map[logId] = map[logId] || []).push(e);
    });
    return map;
  }, [projectLogEntries]);

  // Per-member time summary for worksheet tab
  const memberTimeMap = useMemo(() => {
    const map: Record<string, number> = {};
    visibleLogs.forEach((l) => {
      const logEntries = entriesByLog[l.id] || [];
      const mins = logEntries.reduce((s, e) => {
        const m = /^(\d{1,2}):(\d{2})$/.exec(e.time || "");
        return s + (m ? Number(m[1]) * 60 + Number(m[2]) : 0);
      }, 0);
      map[l.user_id] = (map[l.user_id] || 0) + mins;
    }, 0);
    return map;
  }, [visibleLogs, entriesByLog]);

  function fmtMins(total: number) {
    if (total <= 0) return "0m";
    const h = Math.floor(total / 60);
    const m = total % 60;
    return h > 0 ? `${h}h${m > 0 ? ` ${m}m` : ""}` : `${m}m`;
  }

  const isMember = !!user && members.some((m) => m.user_id === user.id);
  const canManageTasks = isManager || isMember;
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
  const invalidateProjectData = () => {
    queryClient.invalidateQueries({ queryKey: ["project_members", id], exact: false });
    queryClient.invalidateQueries({ queryKey: ["workplace_files", "project", id], exact: false });
    queryClient.invalidateQueries({ queryKey: ["meetings", "project", id], exact: false });
    queryClient.invalidateQueries({ queryKey: ["issues", id], exact: false });
    queryClient.invalidateQueries({ queryKey: ["projects", id], exact: false });
  };

  const addMember = async () => {
    if (!id || !addUser) return;
    try { await apiCreate("project_members", { project_id: id, user_id: addUser }); }
    catch (e: any) { return toast.error(e.message); }
    setAddUser("");
    invalidateProjectData();
  };

  const removeMember = async (mid: string) => {
    try { await apiDelete("project_members", `id=${mid}`); } catch { /* ignore */ }
    invalidateProjectData();
  };

  const upload = async (file: File) => {
    if (!user || !id) return;
    setUploading(true);
    const tempId = `tmp-${Date.now()}`;
    const tempRow = {
      id: tempId,
      project_id: id,
      uploaded_by: user.id,
      file_name: file.name,
      file_path: `${user.id}/${id}/${Date.now()}-${file.name}`,
      file_size: file.size,
      mime_type: file.type || "application/octet-stream",
      version: files.filter((f) => f.file_name === file.name).length + 1,
      visibility: "private",
      created_at: new Date().toISOString(),
    } as unknown as Tables<"workplace_files">;
    // optimistic: show instantly before API
    queryClient.setQueryData<Tables<"workplace_files">[]>(["workplace_files", "project", id], (old) => [tempRow, ...(old || [])]);
    const path = `${user.id}/${id}/${Date.now()}-${file.name}`;
    try {
      const up = await apiUpload("workplace-files", file, path);
      const storedPath = (up as any)?.path || path;
      const created = await apiCreate("workplace_files", {
        project_id: id,
        uploaded_by: user.id,
        file_name: file.name,
        file_path: storedPath,
        file_size: file.size,
        mime_type: file.type || "application/octet-stream",
        version: files.filter((f) => f.file_name === file.name).length + 1,
        visibility: "private",
      }) as any;
      // replace temp with real (or queued) row
      queryClient.setQueryData<Tables<"workplace_files">[]>(["workplace_files", "project", id], (old) =>
        (old || []).map((r) => (r.id === tempId ? { ...tempRow, ...(created?.data || created), file_path: storedPath } as any : r))
      );
      toast.success("File uploaded (private — only you can see it until shared)");
    } catch (e: any) {
      // rollback optimistic
      queryClient.setQueryData<Tables<"workplace_files">[]>(["workplace_files", "project", id], (old) => (old || []).filter((r) => r.id !== tempId));
      toast.error(e.message);
    } finally {
      setUploading(false);
      invalidateProjectData();
      queryClient.invalidateQueries({ queryKey: ["workplace_files"], exact: false });
    }
  };

  const visibleFiles = useMemo(() => {
    if (!user) return files.filter((f) => f.visibility === "project" || f.visibility === "shared");
    return files.filter((f) => f.visibility === "project" || f.visibility === "shared" || f.uploaded_by === user.id);
  }, [files, user]);

  const shareDoc = async (f: Tables<"workplace_files">) => {
    if (!user || f.visibility === "project") return;
    try { await apiUpdate("workplace_files", `id=${f.id}`, { visibility: "project" }); }
    catch (e: any) { return toast.error(e.message); }
    invalidateProjectData();
  };

  const openPreview = (f: Tables<"workplace_files">) => {
    setPreviewFile(f);
    setPreviewOpen(true);
  };

  // kept for download button inside preview
  const download = async (path: string, name: string) => {
    try {
      const { signedUrl } = await apiSignedUrl("workplace-files", path, 60);
      const a = document.createElement("a");
      a.href = signedUrl;
      a.download = name;
      a.target = "_blank";
      a.click();
    } catch {
      toast.error("Could not open file");
    }
  };

  function docIcon(mime: string, name?: string) {
    const m = (mime || "").toLowerCase();
    const n = (name || "").toLowerCase();
    if (m.startsWith("image") || n.endsWith(".png") || n.endsWith(".jpg") || n.endsWith(".jpeg") || n.endsWith(".webp") || n.endsWith(".svg")) return "🖼️";
    if (m.includes("pdf") || n.endsWith(".pdf")) return "📕";
    if (m.includes("spreadsheet") || m.includes("excel") || n.endsWith(".xlsx") || n.endsWith(".xls") || n.endsWith(".csv")) return "📊";
    if (m.includes("presentation") || m.includes("powerpoint") || n.endsWith(".pptx") || n.endsWith(".ppt")) return "📽️";
    if (m.includes("word") || m.includes("msword") || n.endsWith(".docx") || n.endsWith(".doc")) return "📝";
    if (m.startsWith("video") || n.endsWith(".mp4") || n.endsWith(".webm") || n.endsWith(".mov")) return "🎥";
    if (m.startsWith("audio") || n.endsWith(".mp3") || n.endsWith(".wav")) return "🎵";
    if (m.includes("markdown") || n.endsWith(".md")) return "📄";
    if (m.includes("zip") || m.includes("compress")) return "🗎";
    return "📁";
  }

  const reportIssue = async () => {
    if (!id || !user || !issueTitle.trim()) return toast.error("Title is required");
    try {
      await apiCreate("issues", {
        project_id: id,
        raised_by: user.id,
        title: issueTitle.trim(),
        description: issueDesc.trim(),
        severity: issueSeverity,
        status: "open",
        assignee_id: issueAssignee || null,
      });
    } catch (e: any) { return toast.error(e.message); }
    setIssueOpen(false);
    setIssueTitle("");
    setIssueDesc("");
    setIssueSeverity("medium");
    setIssueAssignee("");
    toast.success("Issue reported");
    invalidateProjectData();
  };

  const resolveIssue = async (issueId: string) => {
    try { await apiUpdate("issues", `id=${issueId}`, { status: "resolved", resolved_at: new Date().toISOString() }); }
    catch (e: any) { return toast.error(e.message); }
    toast.success("Issue resolved");
    invalidateProjectData();
  };

  const reopenIssue = async (issueId: string) => {
    try { await apiUpdate("issues", `id=${issueId}`, { status: "open", resolved_at: null }); }
    catch (e: any) { return toast.error(e.message); }
    toast.success("Issue reopened");
    invalidateProjectData();
  };

  const updateTask = async (taskId: string, patch: Partial<Task>) => {
    const withTs = { ...patch, updated_at: new Date().toISOString() };
    if (withTs.status) {
      if (withTs.status === "done") withTs.completed_at = new Date().toISOString();
      else if (withTs.status !== "done") withTs.completed_at = null;
    }
    try { await apiUpdate("tasks", `id=${taskId}`, withTs); }
    catch (e: any) { return toast.error(e.message); }
    reload();
  };

  const createTask = async () => {
    if (!id || !user || !taskForm.title.trim()) return toast.error("Title is required");
    const assignedTo = taskForm.assigned_to === "none" ? null : taskForm.assigned_to;
    try {
      await apiCreate("tasks", {
        project_id: id,
        created_by: user.id,
        title: taskForm.title.trim(),
        priority: taskForm.priority,
        status: taskForm.status,
        task_type: taskForm.task_type,
        assigned_to: assignedTo,
        description: "",
      });
    } catch (e: any) { return toast.error(e.message); }
    // Dict-driven notification — no if/else chain, uses map for payload
    const notifyPayload: Record<string, any> = {
      [assignedTo || ""]: { user_id: assignedTo, title: "New task assigned", body: `${taskForm.title.trim()} in ${project?.name || "project"}`, kind: "task", link: `/projects/${id}` },
    };
    if (assignedTo && assignedTo !== user.id && notifyPayload[assignedTo]) {
      try { await apiCreate("notifications", notifyPayload[assignedTo]); } catch { /* ignore */ }
    }
    setTaskOpen(false);
    setTaskForm({ title: "", priority: "medium", status: "todo", task_type: "engineering", assigned_to: "none" });
    toast.success(assignedTo && assignedTo !== user.id ? "Task created — assignee notified in-app" : "Task created");
    reload();
  };

  const quickAddTask = async (status: string, title: string) => {
    if (!id || !user) return;
    try {
      await apiCreate("tasks", {
        project_id: id,
        created_by: user.id,
        title,
        status,
        priority: "medium",
        task_type: "engineering",
        assigned_to: null,
        description: "",
      });
    } catch (e: any) { return toast.error(e.message); }
    reload();
  };

  const bulkUpdate = async (ids: string[], patch: Partial<Task>) => {
    if (!ids.length) return;
    try {
      await Promise.all(ids.map((tid) => apiUpdate("tasks", `id=${tid}`, { ...patch, updated_at: new Date().toISOString() })));
    } catch (e: any) { return toast.error(e.message); }
    toast.success(`Updated ${ids.length} tasks`);
    reload();
  };

  async function deleteTask(taskId: string) {
    try { await apiDelete("tasks", `id=${taskId}`); }
    catch (e: any) { return toast.error(e.message); }
    if (activeTaskId === taskId) setActiveTaskId(null);
    toast.success("Task deleted");
    reload();
  }

  const taskHandlers: TaskCallbacks = {
    onOpen: (t) => setActiveTaskId(t.id),
    onUpdate: updateTask,
    onQuickAdd: quickAddTask,
    onDelete: deleteTask,
  };

  const detailCallbacks: TaskDetailCallbacks = {
    onClose: () => setActiveTaskId(null),
    onUpdate: updateTask,
    onToggleChecklist: async (item, done) => {
      try { await apiUpdate("task_checklist", `id=${item.id}`, { done }); }
      catch (e: any) { toast.error(e.message); }
      reload();
    },
    onAddChecklist: async (taskId, title) => {
      try { await apiCreate("task_checklist", { task_id: taskId, title }); }
      catch (e: any) { return toast.error(e.message); }
      reload();
    },
    onDeleteChecklist: async (itemId) => {
      try { await apiDelete("task_checklist", `id=${itemId}`); }
      catch (e: any) { toast.error(e.message); }
      reload();
    },
    onAddComment: async (taskId, noteText) => {
      if (!user) return;
      try { await apiCreate("task_comments", { task_id: taskId, user_id: user.id, note: noteText }); }
      catch (e: any) { return toast.error(e.message); }
      reload();
    },
    onAddUpdate: async (taskId, update) => {
      if (!user) return;
      try { await apiCreate("task_updates", { task_id: taskId, user_id: user.id, note: update.note, code_snippet: update.code_snippet, code_language: update.code_language }); }
      catch (e: any) { return toast.error(e.message); }
      reload();
    },
    onAddCodeSnippet: async (taskId, snippet) => {
      if (!user) return;
      try { await apiCreate("task_code_snippets", { task_id: taskId, user_id: user.id, title: snippet.title, code: snippet.code, language: snippet.language }); }
      catch (e: any) { return toast.error(e.message); }
      reload();
    },
    onAddFile: async (taskId, file) => {
      if (!user) return;
      try { await apiUploadTaskFile(taskId, file, user.id); }
      catch (e: any) { return toast.error(e.message); }
      reload();
    },
    onDownloadFile: async (file) => {
      try { await openSignedFile(file); }
      catch (e: any) { toast.error(e.message); }
    },
    onDeleteTask: deleteTask,
    onLogTime: (taskId) => {
      navigate(`/work?tab=worksheet&taskId=${taskId}`);
    },
  };

  if (loading || (bundleLoading && tasks.length === 0)) return <PageShell title="Project"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></PageShell>;
  if (!project) return <PageShell title="Project"><EmptyState text="Project not found." /></PageShell>;

  const assignees = members.length ? members.map((m) => m.user_id) : people.map((p) => p.user_id);
  const activeTask = tasks.find((t) => t.id === activeTaskId) ?? null;

  return (
    <PageShell
      title={project.name}
      actions={
        <div className="flex items-center gap-2">
          <Chip tone={project.status === "active" ? "success" : "muted"}>{project.status}</Chip>
          <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={() => navigate(`/projects/${id}/report`)}>
            <FileText className="h-3 w-3" /> Progress Report
          </Button>
          {isAdmin && (
            <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1 text-destructive hover:bg-destructive/10" onClick={async () => {
              if (!window.confirm(`Delete project "${project.name}"? This cannot be undone.`)) return;
              try {
                await apiDelete("projects", `eq__id=${id}`);
                toast.success("Project deleted");
                navigate("/projects");
              } catch (e: any) { toast.error(e?.message || "Delete failed"); }
            }}>
              <Trash2 className="h-3 w-3" /> Delete
            </Button>
          )}
        </div>
      }
    >
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-8">
          <TabsTrigger value="overview" className="text-[12px]">Overview</TabsTrigger>
          <TabsTrigger value="tasks" className="text-[12px]">
            Tasks
            {tasks.length > 0 && <span className="ml-1.5 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{tasks.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="worksheet" className="text-[12px]">
            <NotebookPen className="h-3 w-3 mr-1" />
            Worksheet
            {visibleLogs.length > 0 && <span className="ml-1.5 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{visibleLogs.length}</span>}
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
                        <div className="flex items-center gap-1.5 shrink-0">
                          {(user?.id === f.uploaded_by || isAdmin || isManager) && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setRenameFile(f);
                                setRenameOpen(true);
                              }}
                              className="text-muted-foreground hover:text-primary p-0.5"
                              title="Rename file"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          )}
                          <button onClick={() => openPreview(f)} className="text-muted-foreground hover:text-primary" title="View in app">
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        </div>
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
            {(taskView === "grid" || taskView === "board") && (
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
            <BoardView bundle={bundle} callbacks={taskHandlers} activeTaskId={activeTaskId} groupBy={gridGroupBy} />
          ) : taskView === "grid" ? (
            <GridView bundle={bundle} callbacks={{ ...taskHandlers, onBulkUpdate: bulkUpdate }} groupBy={gridGroupBy} />
          ) : taskView === "list" ? (
            <ListView bundle={bundle} callbacks={taskHandlers} activeTaskId={activeTaskId} />
          ) : (
            <ChartsView bundle={bundle} />
          )}

          <TaskDetailPane task={activeTask} bundle={bundle} people={people} canEdit={canManageTasks} callbacks={detailCallbacks} />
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
                      <span className="text-[14px]">{docIcon(f.mime_type || "", f.file_name)}</span>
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
                    {(user?.id === f.uploaded_by || isAdmin || isManager) && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenameFile(f);
                          setRenameOpen(true);
                        }}
                        className="p-1 rounded text-muted-foreground hover:text-primary hover:bg-muted"
                        title="Rename document"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <Eye className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* ========================= WORKSHEET ========================= */}
        <TabsContent value="worksheet" className="mt-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">
              {isManager || isAdmin ? "Team Work Logs" : "My Work Logs"}
            </h3>
            <button
              type="button"
              onClick={() => window.open(`/logs`, "_self")}
              className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted"
            >
              <NotebookPen className="h-3 w-3" /> Open Worksheet
            </button>
          </div>

          {/* Per-member time summary — only for managers */}
          {(isManager || isAdmin) && Object.keys(memberTimeMap).length > 0 && (
            <div className="rounded-lg border border-border bg-card px-4 py-3">
              <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide mb-2">Time by Member</div>
              <div className="flex flex-wrap gap-3">
                {Object.entries(memberTimeMap).map(([uid, mins]) => (
                  <div key={uid} className="flex items-center gap-2">
                    <span className="text-[12px] font-medium">{nameOf(uid)}</span>
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary font-semibold">{fmtMins(mins)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {visibleLogs.length === 0 ? (
            <div className="rounded border border-dashed border-border p-6 text-center text-[12px] text-muted-foreground">
              No worksheet entries for this project yet.
              <br />
              <button type="button" className="mt-2 text-primary hover:underline text-[11px]" onClick={() => window.open(`/logs`, "_self")}>
                Log work from Worksheet →
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40">
                    {(isManager || isAdmin) && <th className="px-3 py-2 text-left font-medium text-muted-foreground">Member</th>}
                    <th className="px-3 py-2 text-left font-medium text-muted-foreground">Date</th>
                    <th className="px-3 py-2 text-left font-medium text-muted-foreground">Entries</th>
                    <th className="px-3 py-2 text-left font-medium text-muted-foreground">Worked On</th>
                    <th className="px-3 py-2 text-left font-medium text-muted-foreground">Blockers</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visibleLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-muted/30 transition-colors">
                      {(isManager || isAdmin) && (
                        <td className="px-3 py-2 whitespace-nowrap font-medium">{nameOf(l.user_id)}</td>
                      )}
                      <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                        {isValid(parseISO(l.log_date)) ? format(parseISO(l.log_date), "MMM d, yyyy") : l.log_date}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {(entriesByLog[l.id] || []).map((e) => (
                            <span key={e.id} className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{e.time}</span>
                          ))}
                          {(entriesByLog[l.id] || []).length === 0 && <span className="text-muted-foreground">—</span>}
                        </div>
                      </td>
                      <td className="px-3 py-2 max-w-[240px]">
                        <div className="space-y-0.5">
                          {(entriesByLog[l.id] || []).map((e) => (
                            <div key={e.id} className="truncate text-[11px]">{e.description}</div>
                          ))}
                          {(entriesByLog[l.id] || []).length === 0 && l.worked_on && (
                            <div className="truncate text-[11px] text-muted-foreground">{l.worked_on}</div>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 max-w-[160px]">
                        {l.blockers ? (
                          <span className="text-destructive truncate block">{l.blockers}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>
        </Tabs>
      <FilePreview file={previewFile} open={previewOpen} onOpenChange={setPreviewOpen} />
      <RenameFileDialog
        file={renameFile}
        open={renameOpen}
        onOpenChange={setRenameOpen}
        onRenamed={() => {
          invalidateProjectData();
          queryClient.invalidateQueries({ queryKey: ["workplace_files"] });
        }}
      />
    </PageShell>
  );
}
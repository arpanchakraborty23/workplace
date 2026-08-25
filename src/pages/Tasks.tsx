import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, PRIORITIES } from "@/hooks/use-workplace";
import { useTasksBundle } from "@/hooks/use-tasks-bundle";
import { PageShell } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BoardView } from "@/components/tasks/BoardView";
import { GridView } from "@/components/tasks/GridView";
import { ListView } from "@/components/tasks/ListView";
import { ChartsView } from "@/components/tasks/ChartsView";
import { TaskDetailPane, type TaskDetailCallbacks } from "@/components/tasks/TaskDetailPane";
import { ViewSwitcher, type TaskView } from "@/components/tasks/ViewSwitcher";
import { Plus, Loader2 } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import type { Task, TaskCallbacks } from "@/components/tasks/types";
import { toast } from "sonner";
import { apiUploadTaskFile, openSignedFile } from "@/lib/api";

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
function authHeaders(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}
async function apiCreate(table: string, payload: any) {
  const res = await fetch(`${API}/api/g/${table}`, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify(payload) });
  if (!res.ok) throw new Error((await res.json()).detail || "Create failed");
  return res.json();
}
async function apiUpdate(table: string, query: string, payload: any) {
  const res = await fetch(`${API}/api/g/${table}?${query}`, { method: "PATCH", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify(payload) });
  if (!res.ok) throw new Error((await res.json()).detail || "Update failed");
  return res.json();
}
async function apiDelete(table: string, query: string) {
  const res = await fetch(`${API}/api/g/${table}?${query}`, { method: "DELETE", headers: authHeaders() });
  if (!res.ok) throw new Error((await res.json()).detail || "Delete failed");
  return res.json();
}

const EMPTY_FORM = {
  title: "", description: "", priority: "medium", status: "todo", task_type: "engineering",
  due_date: "", project_id: "none", assigned_to: "none",
};

export default function Tasks() {
  const { user, isManager, roles } = useAuth();
  const { people, nameOf } = useDirectory();
  const { bundle, loading, reload, projects } = useTasksBundle();
  const [view, setView] = useState<TaskView>("board");
  const [groupBy, setGroupBy] = useState<"none" | "status" | "priority" | "assignee" | "project">("none");
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [filterProject, setFilterProject] = useState("all");
  const [filterAssignee, setFilterAssignee] = useState("all");
  const canSeeAll = !!isManager;
  const effectiveScope: "mine" | "all" = canSeeAll ? scope : "mine";
  const isEmployee = !roles.includes("admin") && !roles.includes("manager") && !roles.includes("team_lead");

  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);

  useEffect(() => {
    const channel = supabase
      .channel("tasks-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, () => reload())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [reload]);

  const filtered = useMemo(
    () =>
      bundle.tasks.filter((t: any) => {
        if (isEmployee) {
          const isMine = t.created_by === user?.id || t.assigned_to === user?.id || (Array.isArray(t.assignees) && t.assignees.some((a: any) => (a.user_id || a) === user?.id));
          if (!isMine) return false;
        } else if (effectiveScope === "mine" && t.assigned_to !== user?.id && t.created_by !== user?.id) {
          return false;
        }
        if (filterProject !== "all" && t.project_id !== filterProject) return false;
        if (filterAssignee !== "all" && t.assigned_to !== filterAssignee) return false;
        return true;
      }),
    [bundle.tasks, effectiveScope, filterProject, filterAssignee, user, isManager, isEmployee, roles]
  );

  const myPersonalTasks = useMemo(() => filtered.filter((t: any) => !t.project_id), [filtered]);
  const myProjectTasks = useMemo(() => filtered.filter((t: any) => !!t.project_id), [filtered]);

  const visibleBundle = useMemo(() => ({ ...bundle, tasks: filtered }), [bundle, filtered]);
  const personalBundle = useMemo(() => ({ ...bundle, tasks: myPersonalTasks }), [bundle, myPersonalTasks]);
  const projectBundle = useMemo(() => ({ ...bundle, tasks: myProjectTasks }), [bundle, myProjectTasks]);
  const active = useMemo(() => filtered.find((t) => t.id === activeId) ?? null, [filtered, activeId]);

  const renderView = (b: typeof bundle) => {
    if (view === "board") return <BoardView bundle={b} callbacks={taskHandlers} activeTaskId={activeId} />;
    if (view === "grid") return <GridView bundle={b} callbacks={{ ...taskHandlers, onBulkUpdate: bulkUpdate }} groupBy={groupBy} />;
    if (view === "list") return <ListView bundle={b} callbacks={taskHandlers} activeTaskId={activeId} />;
    return <ChartsView bundle={b} />;
  };

  const createTask = async (overrides?: Partial<Task>) => {
    if (!user || !form.title.trim()) {
      if (!form.title.trim()) toast.error("Title is required");
      return;
    }
    try {
      const forcedAssignee = isEmployee ? user.id : form.assigned_to === "none" ? null : form.assigned_to;
      const safeOverrides = isEmployee && (overrides as any)?.assigned_to ? { ...overrides, assigned_to: user.id } : overrides;
      await apiCreate("tasks", {
        title: form.title,
        description: form.description,
        priority: form.priority,
        status: form.status,
        task_type: form.task_type,
        due_date: form.due_date || null,
        project_id: form.project_id === "none" ? null : form.project_id,
        assigned_to: forcedAssignee,
        created_by: user.id,
        ...safeOverrides,
      });
      if (!isEmployee && form.assigned_to !== "none" && form.assigned_to !== user.id) {
        await apiCreate("notifications", { user_id: form.assigned_to, title: "New task assigned", body: form.title, kind: "task", link: "/tasks" });
      }
      toast.success("Task created");
      setOpen(false);
      setForm(EMPTY_FORM);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const updateTask = async (taskId: string, patch: Partial<Task>) => {
    try {
      let payload: any = patch;
      if (isEmployee) {
        const allowed: any = {};
        if (patch.status) allowed.status = patch.status;
        if (patch.description) allowed.description = patch.description;
        if (patch.due_date !== undefined) allowed.due_date = patch.due_date;
        payload = allowed;
        if (!Object.keys(payload).length) return;
      } else {
        payload = { ...patch, updated_at: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30" };
        if (payload.status) {
          if (payload.status === "done") payload.completed_at = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30";
          else if (payload.status !== "done") payload.completed_at = null;
        }
      }
      await apiUpdate("tasks", `id=${taskId}`, payload);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const quickAdd = async (status: string, title: string) => {
    if (!user) return;
    try {
      await apiCreate("tasks", {
        title,
        status,
        priority: "medium",
        task_type: "engineering",
        assigned_to: isEmployee ? user.id : null,
        project_id: null,
        created_by: user.id,
      });
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const bulkUpdate = async (ids: string[], patch: Partial<Task>) => {
    if (!ids.length) return;
    try {
      const payload: any = { ...patch, updated_at: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30" };
      if (isEmployee) delete payload.assigned_to;
      await apiUpdate("tasks", `id=${ids.join(",")}`, payload);
      toast.success(`Updated ${ids.length} tasks`);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const taskHandlers: TaskCallbacks = {
    onOpen: (t) => setActiveId(t.id),
    onUpdate: updateTask,
    onQuickAdd: quickAdd,
    onDelete: deleteActive,
  };

  async function deleteActive(taskId: string) {
    try {
      await apiDelete("tasks", `id=${taskId}`);
      if (activeId === taskId) setActiveId(null);
      toast.success("Task deleted");
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  const detailCallbacks: TaskDetailCallbacks = {
    onClose: () => setActiveId(null),
    onUpdate: updateTask,
    onToggleChecklist: async (item, done) => {
      try { await apiUpdate("task_checklist", `id=${item.id}`, { done }); reload(); } catch (e: any) { toast.error(e.message); }
    },
    onAddChecklist: async (taskId, title) => {
      try { await apiCreate("task_checklist", { task_id: taskId, title }); reload(); } catch (e: any) { toast.error(e.message); }
    },
    onDeleteChecklist: async (itemId) => {
      try { await apiDelete("task_checklist", `id=${itemId}`); reload(); } catch (e: any) { toast.error(e.message); }
    },
    onAddComment: async (taskId, note) => {
      if (!user) return;
      try { await apiCreate("task_comments", { task_id: taskId, user_id: user.id, note }); reload(); } catch (e: any) { toast.error(e.message); }
    },
    onAddUpdate: async (taskId, update) => {
      if (!user) return;
      try { await apiCreate("task_updates", { task_id: taskId, user_id: user.id, note: update.note, code_snippet: update.code_snippet, code_language: update.code_language }); reload(); } catch (e: any) { toast.error(e.message); }
    },
    onAddCodeSnippet: async (taskId, snippet) => {
      if (!user) return;
      try { await apiCreate("task_code_snippets", { task_id: taskId, user_id: user.id, title: snippet.title, code: snippet.code, language: snippet.language }); reload(); } catch (e: any) { toast.error(e.message); }
    },
    onAddFile: async (taskId, file) => {
      if (!user) return;
      try { await apiUploadTaskFile(taskId, file, user.id); } catch (e: any) { return toast.error(e.message); }
      reload();
    },
    onDownloadFile: async (file) => {
      try { await openSignedFile(file); } catch (e: any) { toast.error(e.message); }
    },
    onDeleteTask: deleteActive,
  };
  const canEdit = isManager;

  return (
    <PageShell
      title="Tasks"
      actions={
        <>
          <ViewSwitcher view={view} onChange={setView} />
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" className="h-7 text-[12px] gap-1.5">
                <Plus className="h-3.5 w-3.5" /> New Task
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader><DialogTitle className="text-[14px]">New task</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div>
                  <Label className="text-[11px]">Title</Label>
                  <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="h-8 text-[12px]" />
                </div>
                <div>
                  <Label className="text-[11px]">Description</Label>
                  <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="text-[12px]" rows={3} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-[11px]">Project</Label>
                    <Select value={form.project_id} onValueChange={(v) => setForm({ ...form, project_id: v })}>
                      <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No project</SelectItem>
                        {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[11px]">Priority</Label>
                    <Select value={form.priority} onValueChange={(v) => setForm({ ...form, priority: v })}>
                      <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[11px]">Due date</Label>
                    <Input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} className="h-8 text-[12px]" />
                  </div>
                </div>
              </div>
              <DialogFooter>
                <Button size="sm" className="h-8 text-[12px]" onClick={() => createTask()}>Create task</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        {canSeeAll && (
          <Select value={scope} onValueChange={(v) => setScope(v as "mine" | "all")}>
            <SelectTrigger className="h-7 w-32 text-[12px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="mine">My tasks</SelectItem>
              <SelectItem value="all">All tasks</SelectItem>
            </SelectContent>
          </Select>
        )}
        <Select value={filterProject} onValueChange={setFilterProject}>
          <SelectTrigger className="h-7 w-40 text-[12px]"><SelectValue placeholder="Project" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All projects</SelectItem>
            {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
          </SelectContent>
        </Select>

        {effectiveScope === "all" && (
          <Select value={filterAssignee} onValueChange={setFilterAssignee}>
            <SelectTrigger className="h-7 w-40 text-[12px]"><SelectValue placeholder="Employee" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Everyone</SelectItem>
              {people.map((p) => <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {view === "grid" && (
          <Select value={groupBy} onValueChange={(v) => setGroupBy(v as typeof groupBy)}>
            <SelectTrigger className="h-7 w-40 text-[12px]"><SelectValue placeholder="Group by" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No grouping</SelectItem>
              <SelectItem value="status">Status</SelectItem>
              <SelectItem value="priority">Priority</SelectItem>
              <SelectItem value="assignee">Assignee</SelectItem>
              <SelectItem value="project">Project</SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>

      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : effectiveScope === "mine" && filterProject === "all" && view === "list" ? (
        <div className="space-y-6">
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">My Tasks — Personal</h3>
            {myPersonalTasks.length === 0 ? <div className="text-[12px] text-muted-foreground border border-dashed rounded p-4 text-center">No personal tasks</div> : <ListView bundle={personalBundle} callbacks={taskHandlers} activeTaskId={activeId} />}
          </div>
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">Project Tasks</h3>
            {myProjectTasks.length === 0 ? <div className="text-[12px] text-muted-foreground border border-dashed rounded p-4 text-center">No project tasks</div> : <ListView bundle={projectBundle} callbacks={taskHandlers} activeTaskId={activeId} />}
          </div>
        </div>
      ) : view === "board" ? (
        <BoardView bundle={visibleBundle} callbacks={taskHandlers} activeTaskId={activeId} />
      ) : view === "grid" ? (
        <GridView bundle={visibleBundle} callbacks={{ ...taskHandlers, onBulkUpdate: bulkUpdate }} groupBy={groupBy} />
      ) : view === "list" ? (
        <ListView bundle={visibleBundle} callbacks={taskHandlers} activeTaskId={activeId} />
      ) : (
        <ChartsView bundle={visibleBundle} />
      )}

      <TaskDetailPane task={active} bundle={visibleBundle} people={people} canEdit={canEdit} callbacks={detailCallbacks} />
    </PageShell>
  );
}

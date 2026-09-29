import { useMemo, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, PRIORITIES, todayISO, isOverdue } from "@/hooks/use-workplace";
import { useTasksBundle } from "@/hooks/use-tasks-bundle";
import { useProjectMemberships } from "@/hooks/use-project-memberships";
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
import { Plus, Loader2, CalendarClock, AlertTriangle, Users } from "lucide-react";
import type { Task, TaskCallbacks } from "@/components/tasks/types";
import { toast } from "sonner";
import { apiUploadTaskFile, openSignedFile, apiCreate, apiUpdate, apiDelete } from "@/lib/api";
import { cn } from "@/lib/utils";

const EMPTY_FORM = {
  title: "", description: "", priority: "medium", status: "todo", task_type: "engineering",
  due_date: "", project_id: "none", assigned_to: "none",
};

type Scope = "mine" | "team" | "all";
type QuickFilter = "none" | "today" | "overdue";

export default function Tasks() {
  const { user, isManager, isAdmin, isTeamLead, roles } = useAuth();
  const { people, nameOf } = useDirectory();
  const { bundle, loading, reload, projects } = useTasksBundle();
  const { myProjectIds } = useProjectMemberships(user?.id);

  const [view, setView] = useState<TaskView>("board");
  const [groupBy, setGroupBy] = useState<"none" | "status" | "priority" | "assignee" | "project">("none");
  const [scope, setScope] = useState<Scope>("mine");
  const [filterProject, setFilterProject] = useState("all");
  const [filterAssignee, setFilterAssignee] = useState("all");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("none");

  const isEmployee = !roles.includes("admin") && !roles.includes("manager") && !roles.includes("team_lead");
  // Employees are locked to "mine" scope; team_leads can see "team"; managers/admins see "all"
  const canSeeTeam = isTeamLead || isManager || isAdmin;
  const canSeeAll = isManager || isAdmin;
  const effectiveScope: Scope = isEmployee ? "mine" : scope;

  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const today = todayISO();

  const filtered = useMemo(() => {
    return bundle.tasks.filter((t: any) => {
      // ── SCOPE FILTER ──────────────────────────────────────────────────────────
      if (effectiveScope === "mine") {
        const isMine =
          t.created_by === user?.id ||
          t.assigned_to === user?.id ||
          (Array.isArray(t.assignees) && t.assignees.some((a: any) => (a.user_id ?? a) === user?.id));
        // Employees also see tasks in projects they belong to (even if they lack /projects nav permission)
        const isMyProjectTask = isEmployee && !!t.project_id && myProjectIds.includes(t.project_id) && isMine;
        if (!isMine && !isMyProjectTask) return false;
      }
      // "team" scope: tasks in projects the team lead manages (project_members)
      if (effectiveScope === "team" && !canSeeAll) {
        const isTeamProject = myProjectIds.includes(t.project_id);
        if (!isTeamProject) return false;
      }
      // "all" — no extra filter

      // ── QUICK FILTERS ─────────────────────────────────────────────────────────
      if (quickFilter === "today" && t.due_date !== today) return false;
      if (quickFilter === "overdue" && !isOverdue(t.due_date)) return false;

      // ── COLUMN FILTERS ────────────────────────────────────────────────────────
      if (filterProject !== "all" && t.project_id !== filterProject) return false;
      if (filterAssignee !== "all" && t.assigned_to !== filterAssignee) return false;

      return true;
    });
  }, [bundle.tasks, effectiveScope, filterProject, filterAssignee, quickFilter, user, myProjectIds, isEmployee, canSeeAll, today]);

  const myPersonalTasks = useMemo(() => filtered.filter((t: any) => !t.project_id), [filtered]);
  const myProjectTasks = useMemo(() => filtered.filter((t: any) => !!t.project_id), [filtered]);
  const overdueCount = useMemo(() => bundle.tasks.filter((t) => isOverdue(t.due_date) && (effectiveScope !== "mine" || t.assigned_to === user?.id || t.created_by === user?.id)).length, [bundle.tasks, effectiveScope, user]);
  const dueTodayCount = useMemo(() => bundle.tasks.filter((t) => t.due_date === today && (effectiveScope !== "mine" || t.assigned_to === user?.id || t.created_by === user?.id)).length, [bundle.tasks, effectiveScope, user, today]);

  const visibleBundle = useMemo(() => ({ ...bundle, tasks: filtered }), [bundle, filtered]);
  const personalBundle = useMemo(() => ({ ...bundle, tasks: myPersonalTasks }), [bundle, myPersonalTasks]);
  const projectBundle = useMemo(() => ({ ...bundle, tasks: myProjectTasks }), [bundle, myProjectTasks]);
  const active = useMemo(() => filtered.find((t) => t.id === activeId) ?? null, [filtered, activeId]);

  // ── CRUD ──────────────────────────────────────────────────────────────────────
  const createTask = async () => {
    if (!user || !form.title.trim()) { if (!form.title.trim()) toast.error("Title is required"); return; }
    try {
      const forcedAssignee = isEmployee ? user.id : form.assigned_to === "none" ? null : form.assigned_to;
      await apiCreate("tasks", {
        title: form.title, description: form.description, priority: form.priority,
        status: form.status, task_type: form.task_type, due_date: form.due_date || null,
        project_id: form.project_id === "none" ? null : form.project_id,
        assigned_to: forcedAssignee, created_by: user.id,
      });
      if (!isEmployee && form.assigned_to !== "none" && form.assigned_to !== user.id) {
        await apiCreate("notifications", { user_id: form.assigned_to, title: "New task assigned", body: form.title, kind: "task", link: "/tasks" });
      }
      toast.success("Task created"); setOpen(false); setForm(EMPTY_FORM); reload();
    } catch (e: any) { toast.error(e.message); }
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
        const nowIST = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30";
        payload = { ...patch, updated_at: nowIST };
        if (payload.status === "done") payload.completed_at = nowIST;
        else if (payload.status && payload.status !== "done") payload.completed_at = null;
      }
      await apiUpdate("tasks", `id=${taskId}`, payload); reload();
    } catch (e: any) { toast.error(e.message); }
  };

  const quickAdd = async (status: string, title: string) => {
    if (!user) return;
    try {
      await apiCreate("tasks", { title, status, priority: "medium", task_type: "engineering", assigned_to: isEmployee ? user.id : null, project_id: null, created_by: user.id });
      reload();
    } catch (e: any) { toast.error(e.message); }
  };

  const bulkUpdate = async (ids: string[], patch: Partial<Task>) => {
    if (!ids.length) return;
    try {
      const payload: any = { ...patch, updated_at: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30" };
      if (isEmployee) delete payload.assigned_to;
      await apiUpdate("tasks", `id=${ids.join(",")}`, payload);
      toast.success(`Updated ${ids.length} tasks`); reload();
    } catch (e: any) { toast.error(e.message); }
  };

  async function deleteActive(taskId: string) {
    try { await apiDelete("tasks", `id=${taskId}`); if (activeId === taskId) setActiveId(null); toast.success("Task deleted"); reload(); }
    catch (e: any) { toast.error(e.message); }
  }

  const taskHandlers: TaskCallbacks = {
    onOpen: (t) => setActiveId(t.id),
    onUpdate: updateTask,
    onQuickAdd: quickAdd,
    onDelete: deleteActive,
  };

  const detailCallbacks: TaskDetailCallbacks = {
    onClose: () => setActiveId(null),
    onUpdate: updateTask,
    onToggleChecklist: async (item, done) => { try { await apiUpdate("task_checklist", `id=${item.id}`, { done }); reload(); } catch (e: any) { toast.error(e.message); } },
    onAddChecklist: async (taskId, title) => { try { await apiCreate("task_checklist", { task_id: taskId, title }); reload(); } catch (e: any) { toast.error(e.message); } },
    onDeleteChecklist: async (itemId) => { try { await apiDelete("task_checklist", `id=${itemId}`); reload(); } catch (e: any) { toast.error(e.message); } },
    onAddComment: async (taskId, note) => { if (!user) return; try { await apiCreate("task_comments", { task_id: taskId, user_id: user.id, note }); reload(); } catch (e: any) { toast.error(e.message); } },
    onAddUpdate: async (taskId, update) => { if (!user) return; try { await apiCreate("task_updates", { task_id: taskId, user_id: user.id, note: update.note, code_snippet: update.code_snippet, code_language: update.code_language }); reload(); } catch (e: any) { toast.error(e.message); } },
    onAddCodeSnippet: async (taskId, snippet) => { if (!user) return; try { await apiCreate("task_code_snippets", { task_id: taskId, user_id: user.id, title: snippet.title, code: snippet.code, language: snippet.language }); reload(); } catch (e: any) { toast.error(e.message); } },
    onAddFile: async (taskId, file) => { if (!user) return; try { await apiUploadTaskFile(taskId, file, user.id); } catch (e: any) { return toast.error(e.message); } reload(); },
    onDownloadFile: async (file) => { try { await openSignedFile(file); } catch (e: any) { toast.error(e.message); } },
    onDeleteTask: deleteActive,
  };

  const canEdit = !isEmployee;

  // ── RENDER ────────────────────────────────────────────────────────────────────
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
                      <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  {!isEmployee && (
                    <div>
                      <Label className="text-[11px]">Assign to</Label>
                      <Select value={form.assigned_to} onValueChange={(v) => setForm({ ...form, assigned_to: v })}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="Unassigned" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Unassigned</SelectItem>
                          {people.map((p) => <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div>
                    <Label className="text-[11px]">Due date</Label>
                    <Input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} className="h-8 text-[12px]" />
                  </div>
                </div>
              </div>
              <DialogFooter>
                <Button size="sm" className="h-8 text-[12px]" onClick={createTask}>Create task</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      }
    >
      {/* ── FILTER BAR ── */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Scope toggle */}
        {canSeeTeam && (
          <div className="inline-flex items-center rounded-[6px] border border-border bg-card p-0.5">
            {(["mine", ...(canSeeTeam ? ["team"] : []), ...(canSeeAll ? ["all"] : [])] as Scope[]).map((s) => (
              <button key={s} type="button" onClick={() => setScope(s)}
                className={cn("rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors capitalize",
                  scope === s ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                {s === "mine" ? "Mine" : s === "team" ? <><Users className="inline h-3 w-3 mr-1" />Team</> : "All"}
              </button>
            ))}
          </div>
        )}

        {/* Project filter */}
        <Select value={filterProject} onValueChange={setFilterProject}>
          <SelectTrigger className="h-7 w-40 text-[12px]"><SelectValue placeholder="Project" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All projects</SelectItem>
            {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
          </SelectContent>
        </Select>

        {/* Assignee filter — only in team/all scope */}
        {effectiveScope !== "mine" && (
          <Select value={filterAssignee} onValueChange={setFilterAssignee}>
            <SelectTrigger className="h-7 w-40 text-[12px]"><SelectValue placeholder="Employee" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Everyone</SelectItem>
              {people.map((p) => <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>)}
            </SelectContent>
          </Select>
        )}

        {/* Quick filters — Planner-style pills */}
        <button
          type="button"
          onClick={() => setQuickFilter(quickFilter === "today" ? "none" : "today")}
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
            quickFilter === "today"
              ? "border-info bg-info/10 text-info"
              : "border-border text-muted-foreground hover:text-foreground",
            dueTodayCount > 0 && quickFilter !== "today" && "border-info/40 text-info/80"
          )}
        >
          <CalendarClock className="h-3 w-3" />
          Due Today
          {dueTodayCount > 0 && <span className="ml-0.5 rounded-full bg-info/20 px-1 text-[10px] text-info font-semibold">{dueTodayCount}</span>}
        </button>

        <button
          type="button"
          onClick={() => setQuickFilter(quickFilter === "overdue" ? "none" : "overdue")}
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
            quickFilter === "overdue"
              ? "border-destructive bg-destructive/10 text-destructive"
              : "border-border text-muted-foreground hover:text-foreground",
            overdueCount > 0 && quickFilter !== "overdue" && "border-destructive/40 text-destructive/80"
          )}
        >
          <AlertTriangle className="h-3 w-3" />
          Overdue
          {overdueCount > 0 && <span className="ml-0.5 rounded-full bg-destructive/20 px-1 text-[10px] text-destructive font-semibold">{overdueCount}</span>}
        </button>

        {/* Group by — only in Grid view */}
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

      {/* ── CONTENT ── */}
      {loading ? (
        <div className="flex items-center gap-2 text-muted-foreground text-[12px]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading tasks…
        </div>
      ) : effectiveScope === "mine" && filterProject === "all" && view === "list" ? (
        <div className="space-y-6">
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">Personal Tasks</h3>
            {myPersonalTasks.length === 0
              ? <div className="text-[12px] text-muted-foreground border border-dashed rounded p-4 text-center">No personal tasks</div>
              : <ListView bundle={personalBundle} callbacks={taskHandlers} activeTaskId={activeId} />}
          </div>
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">Project Tasks</h3>
            {myProjectTasks.length === 0
              ? <div className="text-[12px] text-muted-foreground border border-dashed rounded p-4 text-center">No project tasks</div>
              : <ListView bundle={projectBundle} callbacks={taskHandlers} activeTaskId={activeId} />}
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

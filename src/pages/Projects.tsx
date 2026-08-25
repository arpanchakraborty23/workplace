import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory } from "@/hooks/use-workplace";
import { useTasksBundle } from "@/hooks/use-tasks-bundle";
import { PageShell, Chip, EmptyState, StatCard, KpiStrip } from "@/components/workplace/PageShell";
import { FolderKanban } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAnalytics } from "@/hooks/use-analytics";
import { apiList, apiUpdate, apiDelete, apiCreate, apiUploadTaskFile, openSignedFile } from "@/lib/api";
import { BoardView } from "@/components/tasks/BoardView";
import { GridView } from "@/components/tasks/GridView";
import { ListView } from "@/components/tasks/ListView";
import { ChartsView } from "@/components/tasks/ChartsView";
import { ViewSwitcher, type TaskView } from "@/components/tasks/ViewSwitcher";
import { TaskDetailPane, type TaskDetailCallbacks } from "@/components/tasks/TaskDetailPane";
import type { Task, TaskCallbacks } from "@/components/tasks/types";

type Project = Tables<"projects">;
type ClientRow = Tables<"clients">;

const STATUS_TONE: Record<string, "success" | "warning" | "muted"> = { active: "success", "on-hold": "warning", completed: "muted" };
const statusTone = (s: string) => STATUS_TONE[s] ?? "muted";

export default function Projects() {
  const { user, isManager, isAdmin, isEmployee, isTeamLead } = useAuth();
  const { people } = useDirectory();
  const [projects, setProjects] = useState<Project[]>([]);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [taskView, setTaskView] = useState<TaskView>("board");
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);

  const canManageTasks = isManager || isAdmin || isTeamLead || isEmployee;

  const { data: analytics } = useAnalytics();

  const load = async () => {
    const [p, c] = await Promise.all([
      apiList<Project>("projects", "?order=created_at.desc"),
      apiList<ClientRow>("clients", "?order=name.asc"),
    ]);
    setProjects(p || []);
    setClients(c || []);
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!selectedId && projects.length) setSelectedId(projects[0].id);
  }, [projects, selectedId]);

  const clientMap: Record<string, ClientRow> = Object.fromEntries(clients.map((cl) => [cl.id, cl]));
  const selected = projects.find((p) => p.id === selectedId) || null;

  const { bundle, loading: bundleLoading, reload } = useTasksBundle(selectedId);

  const updateTask = async (taskId: string, patch: Partial<Task>) => {
    const withTs: Record<string, unknown> = { ...patch, updated_at: new Date().toISOString() };
    if (withTs.status === "done") withTs.completed_at = new Date().toISOString();
    else if (withTs.status) withTs.completed_at = null;
    try { await apiUpdate("tasks", `id=${taskId}`, withTs); }
    catch (e: any) { toast.error(e.message); }
    reload();
  };

  const quickAddTask = async (status: string, title: string) => {
    if (!selectedId || !user) return;
    try {
      await apiCreateTask(selectedId, user.id, status, title);
    } catch (e: any) { toast.error(e.message); }
    reload();
  };

  const deleteTask = async (taskId: string) => {
    try { await apiDelete("tasks", `id=${taskId}`); }
    catch (e: any) { toast.error(e.message); }
    if (activeTaskId === taskId) setActiveTaskId(null);
    reload();
  };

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
      try { await apiCreateNoReturn("task_checklist", { task_id: taskId, title }); }
      catch (e: any) { return toast.error(e.message); }
      reload();
    },
    onDeleteChecklist: async (itemId) => {
      try { await apiDelete("task_checklist", `id=${itemId}`); }
      catch (e: any) { toast.error(e.message); }
      reload();
    },
    onAddComment: async (taskId, note) => {
      if (!user) return;
      try { await apiCreateNoReturn("task_comments", { task_id: taskId, user_id: user.id, note }); }
      catch (e: any) { return toast.error(e.message); }
      reload();
    },
    onAddUpdate: async (taskId, update) => {
      if (!user) return;
      try {
        await apiCreateNoReturn("task_updates", { task_id: taskId, user_id: user.id, note: update.note, code_snippet: update.code_snippet, code_language: update.code_language });
      } catch (e: any) { return toast.error(e.message); }
      reload();
    },
    onAddCodeSnippet: async (taskId, snippet) => {
      if (!user) return;
      try {
        await apiCreateNoReturn("task_code_snippets", { task_id: taskId, user_id: user.id, title: snippet.title, code: snippet.code, language: snippet.language });
      } catch (e: any) { return toast.error(e.message); }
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
  };

  const activeTask = bundle.tasks.find((t) => t.id === activeTaskId) ?? null;

  const analyticsHeader = isEmployee ? null : (
    <KpiStrip
      cells={[
        <StatCard key="total" label="Total Projects" value={analytics ? analytics.kpis.total_projects : "—"} />,
        <StatCard key="active" label="Active" value={analytics ? analytics.kpis.active_projects : "—"} tone="success" />,
        <StatCard key="completed" label="Completed" value={analytics ? analytics.kpis.completed_projects : "—"} tone="info" />,
        <StatCard key="overdue" label="Overdue Tasks" value={analytics ? analytics.kpis.overdue_tasks : "—"} tone="destructive" />,
      ]}
    />
  );

  return (
    <PageShell title="Projects">
      {analyticsHeader}

      <div className="mb-4">
        <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">Select a project to track</div>
        <div className="flex gap-2 overflow-x-auto pb-2">
          {projects.length === 0 && <EmptyState text="No projects yet. Create one from a client's page to start tracking tasks." />}
          {projects.map((p) => {
            const cl = clientMap[p.client_id || ""];
            return (
              <button
                key={p.id}
                onClick={() => setSelectedId(p.id)}
                className={cn(
                  "shrink-0 rounded-md border px-3 py-2 text-left transition-colors",
                  selectedId === p.id ? "border-primary bg-primary/5" : "border-border bg-card hover:border-primary/50"
                )}
              >
                <div className="flex items-center gap-2">
                  <FolderKanban className="h-4 w-4 text-primary" />
                  <span className="text-[12px] font-medium truncate max-w-[160px]">{p.name}</span>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                  <Chip tone={statusTone(p.status)}>{p.status}</Chip>
                  <span className="truncate max-w-[120px]">{cl?.name || p.client_name || "Internal"}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {selected ? (
        <div>
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold">{selected.name}</h2>
              <Chip tone={statusTone(selected.status)}>{selected.status}</Chip>
              {selected.priority && <span className="text-[10px] text-muted-foreground">Priority: {selected.priority}</span>}
              <Link to={`/projects/${selected.id}`} className="text-[11px] text-primary hover:underline">Open detail →</Link>
            </div>
            <ViewSwitcher view={taskView} onChange={setTaskView} />
          </div>
          {bundleLoading ? (
            <div className="text-[12px] text-muted-foreground">Loading tasks…</div>
          ) : (
            <>
              {taskView === "board" && <BoardView bundle={bundle} callbacks={taskHandlers} activeTaskId={activeTaskId} />}
              {taskView === "grid" && <GridView bundle={bundle} callbacks={taskHandlers} />}
              {taskView === "list" && <ListView bundle={bundle} callbacks={taskHandlers} />}
              {taskView === "charts" && <ChartsView bundle={bundle} />}
            </>
          )}
        </div>
      ) : (
        <EmptyState text="Select a project above to see its Planner board, or create one from a client's page." />
      )}

      <TaskDetailPane task={activeTask} bundle={bundle} people={people} canEdit={canManageTasks} callbacks={detailCallbacks} />
    </PageShell>
  );
}

// small wrappers so task mutations (which ignore the created row) don't need the return value
async function apiCreateTask(projectId: string, userId: string, status: string, title: string) {
  await apiCreate("tasks", {
    project_id: projectId,
    created_by: userId,
    title,
    status,
    priority: "medium",
    task_type: "engineering",
    assigned_to: null,
    description: "",
  });
}
async function apiCreateNoReturn(table: string, payload: any) {
  await apiCreate(table, payload);
}

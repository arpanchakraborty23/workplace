import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, TASK_TYPES, TASK_TYPE_LABELS, PRIORITIES } from "@/hooks/use-workplace";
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
import { taskAssigneeIds } from "@/components/tasks/types";
import type { Tables } from "@/integrations/supabase/types";
import type { Task, TaskCallbacks } from "@/components/tasks/types";
import { toast } from "sonner";

const EMPTY_FORM = {
  title: "", description: "", priority: "medium", status: "todo", task_type: "engineering",
  due_date: "", project_id: "none", assigned_to: "none",
};

export default function Tasks() {
  const { user, isManager } = useAuth();
  const { people, nameOf } = useDirectory();
  const { bundle, loading, reload, projects } = useTasksBundle();
  const [view, setView] = useState<TaskView>("board");
  const [groupBy, setGroupBy] = useState<"none" | "status" | "priority" | "assignee" | "project">("none");
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [filterProject, setFilterProject] = useState("all");
  const [filterAssignee, setFilterAssignee] = useState("all");
  const [filterType, setFilterType] = useState("all");
  const canSeeAll = !!isManager;
  const effectiveScope: "mine" | "all" = canSeeAll ? scope : "mine";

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
      bundle.tasks.filter((t) => {
        if (effectiveScope === "mine" && !taskAssigneeIds(t).includes(user?.id || "")) return false;
        if (filterProject !== "all" && t.project_id !== filterProject) return false;
        if (filterAssignee !== "all" && !taskAssigneeIds(t).includes(filterAssignee)) return false;
        if (filterType !== "all" && t.task_type !== filterType) return false;
        return true;
      }),
    [bundle.tasks, effectiveScope, filterProject, filterAssignee, filterType, user]
  );

  const visibleBundle = useMemo(() => ({ ...bundle, tasks: filtered }), [bundle, filtered]);
  const active = useMemo(() => filtered.find((t) => t.id === activeId) ?? null, [filtered, activeId]);

  const createTask = async (overrides?: Partial<Task>) => {
    if (!user || !form.title.trim()) {
      if (!form.title.trim()) toast.error("Title is required");
      return;
    }
    const { error } = await supabase.from("tasks").insert({
      title: form.title,
      description: form.description,
      priority: form.priority,
      status: form.status,
      task_type: form.task_type,
      due_date: form.due_date || null,
      project_id: form.project_id === "none" ? null : form.project_id,
      assigned_to: form.assigned_to === "none" ? null : form.assigned_to,
      created_by: user.id,
      ...overrides,
    } as Task);
    if (error) return toast.error(error.message);
    if (form.assigned_to !== "none" && form.assigned_to !== user.id) {
      await supabase.from("notifications").insert({
        user_id: form.assigned_to,
        title: "New task assigned",
        body: form.title,
        kind: "task",
        link: "/tasks",
      });
    }
    toast.success("Task created");
    setOpen(false);
    setForm(EMPTY_FORM);
    reload();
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

  const quickAdd = async (status: string, title: string) => {
    if (!user) return;
    const { error } = await supabase.from("tasks").insert({
      title,
      status,
      priority: "medium",
      task_type: "engineering",
      assigned_to: null,
      project_id: null,
      created_by: user.id,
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

  const taskHandlers: TaskCallbacks = {
    onOpen: (t) => setActiveId(t.id),
    onUpdate: updateTask,
    // employees may not create tasks from the board
    onQuickAdd: isManager ? quickAdd : () => toast.error("Only managers can create tasks"),
    onDelete: deleteActive,
  };

  async function deleteActive(taskId: string) {
    const { error } = await supabase.from("tasks").delete().eq("id", taskId);
    if (error) return toast.error(error.message);
    if (activeId === taskId) setActiveId(null);
    toast.success("Task deleted");
    reload();
  }

  /** Upload files to storage + link rows to the task (and comment when provided). */
  const uploadTaskFiles = async (
    uploader: { id: string },
    taskId: string,
    projectId: string | null,
    files: File[],
    commentId?: string
  ) => {
    for (const file of files) {
      const path = `${uploader.id}/${taskId}/${Date.now()}-${file.name}`;
      const { error } = await supabase.storage.from("workplace-files").upload(path, file);
      if (error) { toast.error(`Upload failed: ${file.name}`); continue; }
      await supabase.from("workplace_files").insert({
        project_id: projectId,
        task_id: taskId,
        comment_id: commentId ?? null,
        uploaded_by: uploader.id,
        file_name: file.name,
        file_path: path,
        file_size: file.size,
        mime_type: file.type || "application/octet-stream",
        version: 1,
        visibility: "project",
      });
    }
  };

  const detailCallbacks: TaskDetailCallbacks = {
    onClose: () => setActiveId(null),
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
      if (files?.length) await uploadTaskFiles(user, taskId, active?.project_id ?? null, files, (data as { id?: string })?.id);
      if (note) toast.success(files?.length ? "Update posted with attachments" : "Update posted");
      else toast.success("Files attached to update");
      reload();
    },
    onAttachFiles: async (taskId, files) => {
      if (!user) return;
      await uploadTaskFiles(user, taskId, active?.project_id ?? null, files);
      toast.success(`${files.length} file${files.length > 1 ? "s" : ""} attached`);
      reload();
    },
    onDeleteTask: deleteActive,
  };
  const canManage = !!isManager;
  const canWork =
    canManage ||
    (!!active && !!user && taskAssigneeIds(active).includes(user.id)) ||
    (!!active && active.created_by === user?.id);

  return (
    <PageShell
      title="Tasks"
      actions={
        <>
          <ViewSwitcher view={view} onChange={setView} />
          {isManager && (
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
                    <Label className="text-[11px]">Assignee</Label>
                    <Select value={form.assigned_to} onValueChange={(v) => setForm({ ...form, assigned_to: v })}>
                      <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Unassigned</SelectItem>
                        {people.map((p) => <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[11px]">Type</Label>
                    <Select value={form.task_type} onValueChange={(v) => setForm({ ...form, task_type: v })}>
                      <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {TASK_TYPES.map((p) => <SelectItem key={p} value={p}>{TASK_TYPE_LABELS[p]}</SelectItem>)}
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
          )}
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
        <Select value={filterType} onValueChange={setFilterType}>
          <SelectTrigger className="h-7 w-40 text-[12px]"><SelectValue placeholder="Type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {TASK_TYPES.map((t) => <SelectItem key={t} value={t}>{TASK_TYPE_LABELS[t]}</SelectItem>)}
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
      ) : view === "board" ? (
        <BoardView bundle={visibleBundle} callbacks={taskHandlers} activeTaskId={activeId} />
      ) : view === "grid" ? (
        <GridView bundle={visibleBundle} callbacks={{ ...taskHandlers, onBulkUpdate: bulkUpdate }} groupBy={groupBy} />
      ) : view === "list" ? (
        <ListView bundle={visibleBundle} callbacks={taskHandlers} activeTaskId={activeId} />
      ) : (
        <ChartsView bundle={visibleBundle} />
      )}

      <TaskDetailPane
        task={active}
        bundle={visibleBundle}
        people={people}
        canManage={canManage}
        canWork={canWork}
        callbacks={detailCallbacks}
      />
    </PageShell>
  );
}
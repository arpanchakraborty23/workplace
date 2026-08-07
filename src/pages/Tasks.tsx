import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, TASK_STATUSES, TASK_STATUS_LABELS, PRIORITIES, TASK_TYPES, TASK_TYPE_LABELS, todayISO } from "@/hooks/use-workplace";
import { PageShell, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Plus, LayoutGrid, List, Loader2, Trash2 } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Task = Tables<"tasks">;

const priorityTone = (p: string): "destructive" | "warning" | "muted" =>
  p === "high" ? "destructive" : p === "medium" ? "warning" : "muted";

export default function Tasks() {
  const { user, isManager } = useAuth();
  const { people, nameOf } = useDirectory();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<Tables<"projects">[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<"kanban" | "list">("kanban");
  // Employees see only their own tasks; managers can switch to all.
  const canSeeAll = isManager;
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [filterProject, setFilterProject] = useState("all");
  const [filterAssignee, setFilterAssignee] = useState("all");
  const [filterType, setFilterType] = useState("all");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<Task | null>(null);
  const [comments, setComments] = useState<Tables<"task_comments">[]>([]);
  const [note, setNote] = useState("");

  const [form, setForm] = useState({
    title: "", description: "", priority: "medium", status: "todo", task_type: "engineering",
    due_date: "", project_id: "none", assigned_to: "none",
  });

  const load = async () => {
    const [t, p] = await Promise.all([
      supabase.from("tasks").select("*").order("created_at", { ascending: false }),
      supabase.from("projects").select("*").order("name"),
    ]);
    setTasks(t.data || []);
    setProjects(p.data || []);
    setLoading(false);
  };

  useEffect(() => {
    load();
    const channel = supabase
      .channel("tasks-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  useEffect(() => {
    if (!active) return;
    supabase
      .from("task_comments").select("*").eq("task_id", active.id).order("created_at")
      .then(({ data }) => setComments(data || []));
  }, [active]);

  const effectiveScope: "mine" | "all" = canSeeAll ? scope : "mine";

  const filtered = useMemo(
    () =>
      tasks.filter((t) => {
        if (effectiveScope === "mine" && t.assigned_to !== user?.id) return false;
        if (filterProject !== "all" && t.project_id !== filterProject) return false;
        if (filterAssignee !== "all" && t.assigned_to !== filterAssignee) return false;
        if (filterType !== "all" && t.task_type !== filterType) return false;
        return true;
      }),
    [tasks, effectiveScope, filterProject, filterAssignee, filterType, user]
  );

  const createTask = async () => {
    if (!user || !form.title.trim()) return;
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
    });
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
    setForm({ title: "", description: "", priority: "medium", status: "todo", task_type: "engineering", due_date: "", project_id: "none", assigned_to: "none" });
    load();
  };

  const updateStatus = async (task: Task, status: string) => {
    const { error } = await supabase
      .from("tasks")
      .update({ status, completed_at: status === "done" ? new Date().toISOString() : null })
      .eq("id", task.id);
    if (error) return toast.error(error.message);
    setActive((a) => (a && a.id === task.id ? { ...a, status } : a));
    load();
  };

  const addNote = async () => {
    if (!user || !active || !note.trim()) return;
    const { error } = await supabase.from("task_comments").insert({ task_id: active.id, user_id: user.id, note });
    if (error) return toast.error(error.message);
    setNote("");
    const { data } = await supabase.from("task_comments").select("*").eq("task_id", active.id).order("created_at");
    setComments(data || []);
  };

  const deleteTask = async (id: string) => {
    const { error } = await supabase.from("tasks").delete().eq("id", id);
    if (error) return toast.error(error.message);
    setActive(null);
    load();
  };

  const projectName = (id?: string | null) => projects.find((p) => p.id === id)?.name || "No project";

  return (
    <PageShell
      title="Tasks"
      actions={
        <>
          <div className="hidden md:flex items-center rounded border border-border">
            <button onClick={() => setView("kanban")} className={`h-7 px-2 ${view === "kanban" ? "bg-muted" : ""}`}>
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button onClick={() => setView("list")} className={`h-7 px-2 ${view === "list" ? "bg-muted" : ""}`}>
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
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
                <Button size="sm" className="h-8 text-[12px]" onClick={createTask}>Create task</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      }
    >
      {/* Filters */}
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
      </div>

      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : filtered.length === 0 ? (
        <EmptyState text="No tasks match these filters." />
      ) : view === "kanban" ? (
        <div className="grid gap-3 md:grid-cols-4">
          {TASK_STATUSES.map((s) => (
            <div key={s} className="rounded-md border border-border bg-card">
              <div className="flex items-center justify-between border-b border-border px-3 h-8">
                <span className="text-[11px] font-medium">{TASK_STATUS_LABELS[s]}</span>
                <span className="text-[10px] text-muted-foreground">{filtered.filter((t) => t.status === s).length}</span>
              </div>
              <div className="p-2 space-y-2 min-h-[80px]">
                {filtered.filter((t) => t.status === s).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setActive(t)}
                    className="w-full text-left rounded border border-border bg-background p-2 hover:border-primary transition-colors"
                  >
                    <div className="text-[12px] leading-snug">{t.title}</div>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        <Chip tone={priorityTone(t.priority)}>{t.priority}</Chip>
                        <Chip tone="info">{t.task_type ? TASK_TYPE_LABELS[t.task_type] : "Task"}</Chip>
                      </div>
                      <span className="text-[10px] text-muted-foreground truncate">{nameOf(t.assigned_to)}</span>
                    </div>
                    <div className="mt-1 text-[10px] text-muted-foreground truncate">
                      {projectName(t.project_id)}{t.due_date ? ` · ${t.due_date}` : ""}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-md border border-border overflow-hidden">
          <table className="w-full text-[12px]">
            <thead className="bg-muted/50">
              <tr className="text-left text-[11px] text-muted-foreground">
                <th className="px-3 py-2 font-medium">Task</th>
                <th className="px-3 py-2 font-medium hidden lg:table-cell">Type</th>
                <th className="px-3 py-2 font-medium hidden md:table-cell">Project</th>
                <th className="px-3 py-2 font-medium hidden md:table-cell">Assignee</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium hidden sm:table-cell">Due</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <tr key={t.id} onClick={() => setActive(t)} className="border-t border-border cursor-pointer hover:bg-muted/50">
                  <td className="px-3 py-2">{t.title}</td>
                  <td className="px-3 py-2 hidden lg:table-cell text-muted-foreground">{t.task_type ? TASK_TYPE_LABELS[t.task_type] : "—"}</td>
                  <td className="px-3 py-2 hidden md:table-cell text-muted-foreground">{projectName(t.project_id)}</td>
                  <td className="px-3 py-2 hidden md:table-cell text-muted-foreground">{nameOf(t.assigned_to)}</td>
                  <td className="px-3 py-2"><Chip tone={t.status === "done" ? "success" : t.status === "blocked" ? "destructive" : "info"}>{TASK_STATUS_LABELS[t.status]}</Chip></td>
                  <td className={`px-3 py-2 hidden sm:table-cell ${t.due_date && t.due_date < todayISO() && t.status !== "done" ? "text-destructive" : "text-muted-foreground"}`}>{t.due_date || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Task detail */}
      <Sheet open={!!active} onOpenChange={(o) => !o && setActive(null)}>
        <SheetContent className="w-full sm:max-w-md overflow-auto">
          {active && (
            <>
              <SheetHeader><SheetTitle className="text-[14px] pr-6">{active.title}</SheetTitle></SheetHeader>
              <div className="mt-4 space-y-4">
                <p className="text-[12px] text-muted-foreground whitespace-pre-wrap">{active.description || "No description."}</p>
                <div className="grid grid-cols-2 gap-3 text-[11px]">
                  <div><span className="text-muted-foreground">Project</span><div>{projectName(active.project_id)}</div></div>
                  <div><span className="text-muted-foreground">Assignee</span><div>{nameOf(active.assigned_to)}</div></div>
                  <div><span className="text-muted-foreground">Priority</span><div>{active.priority}</div></div>
                  <div><span className="text-muted-foreground">Type</span><div>{active.task_type ? TASK_TYPE_LABELS[active.task_type] : "—"}</div></div>
                  <div><span className="text-muted-foreground">Due</span><div>{active.due_date || "—"}</div></div>
                </div>
                <div>
                  <Label className="text-[11px]">Status</Label>
                  <Select value={active.status} onValueChange={(v) => updateStatus(active, v)}>
                    <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {TASK_STATUSES.map((s) => <SelectItem key={s} value={s}>{TASK_STATUS_LABELS[s]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label className="text-[11px]">Notes & updates</Label>
                  {comments.length === 0 && <p className="text-[11px] text-muted-foreground">No notes yet.</p>}
                  {comments.map((c) => (
                    <div key={c.id} className="rounded border border-border p-2">
                      <div className="text-[10px] text-muted-foreground">{nameOf(c.user_id)} · {new Date(c.created_at).toLocaleString()}</div>
                      <div className="text-[12px] whitespace-pre-wrap">{c.note}</div>
                    </div>
                  ))}
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="text-[12px]" placeholder="Add a note..." />
                  <Button size="sm" className="h-7 text-[12px]" onClick={addNote}>Add note</Button>
                </div>
                {(active.created_by === user?.id || isManager) && (
                  <Button size="sm" variant="ghost" className="h-7 text-[12px] text-destructive gap-1.5" onClick={() => deleteTask(active.id)}>
                    <Trash2 className="h-3.5 w-3.5" /> Delete task
                  </Button>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}

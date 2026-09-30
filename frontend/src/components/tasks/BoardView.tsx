import { useState } from "react";
import { AlertTriangle, Plus } from "lucide-react";
import { TASK_STATUSES, TASK_STATUS_LABELS, TASK_STATUS_COLORS, PRIORITIES, PRIORITY_LABELS, PRIORITY_TONE, isOverdue } from "@/hooks/use-workplace";
import { TaskCard } from "./TaskCard";
import type { TaskBundle, TaskCallbacks } from "./types";

export function BoardView({
  bundle,
  callbacks,
  activeTaskId,
  groupBy = "status",
}: {
  bundle: TaskBundle;
  callbacks: TaskCallbacks;
  activeTaskId?: string | null;
  groupBy?: "none" | "status" | "priority" | "assignee" | "project";
}) {
  const overdueCount = bundle.tasks.filter((t) => isOverdue(t.due_date) && t.status !== "completed").length;

  let columns: { key: string; title: string; color?: string; tasks: any[]; defaultStatus: string }[] = [];

  if (groupBy === "priority") {
    for (const p of PRIORITIES) {
      columns.push({
        key: p,
        title: PRIORITY_LABELS[p],
        color: PRIORITY_TONE[p] === "destructive" ? "hsl(var(--destructive))" : PRIORITY_TONE[p] === "warning" ? "hsl(var(--warning))" : "hsl(var(--muted-foreground))",
        tasks: bundle.tasks.filter((t) => (t.priority || "medium") === p),
        defaultStatus: "todo",
      });
    }
  } else if (groupBy === "assignee") {
    const unassignedTasks = bundle.tasks.filter(t => !t.assigned_to && (!t.assignees || t.assignees.length === 0));
    const allUsers = new Set<string>();
    bundle.tasks.forEach(t => {
      if (t.assigned_to) allUsers.add(t.assigned_to);
      if (Array.isArray(t.assignees)) t.assignees.forEach(a => {
        const uid = typeof a === "string" ? a : (a as any).user_id;
        if (uid) allUsers.add(uid);
      });
    });
    
    if (unassignedTasks.length > 0) {
      columns.push({ key: "unassigned", title: "Unassigned", tasks: unassignedTasks, defaultStatus: "todo" });
    }
    for (const uid of Array.from(allUsers).sort()) {
      columns.push({
        key: uid,
        title: bundle.nameOf(uid),
        tasks: bundle.tasks.filter(t => t.assigned_to === uid || (Array.isArray(t.assignees) && t.assignees.some(a => (typeof a === "string" ? a : (a as any).user_id) === uid))),
        defaultStatus: "todo",
      });
    }
  } else if (groupBy === "project") {
    const noProjectTasks = bundle.tasks.filter(t => !t.project_id);
    const allProjects = new Set<string>();
    bundle.tasks.forEach(t => { if (t.project_id) allProjects.add(t.project_id); });
    
    if (noProjectTasks.length > 0) {
      columns.push({ key: "none", title: "No project", tasks: noProjectTasks, defaultStatus: "todo" });
    }
    for (const pid of Array.from(allProjects).sort()) {
      columns.push({
        key: pid,
        title: bundle.projectName(pid),
        tasks: bundle.tasks.filter(t => t.project_id === pid),
        defaultStatus: "todo",
      });
    }
  } else {
    // Default to status
    for (const st of TASK_STATUSES) {
      columns.push({
        key: st,
        title: TASK_STATUS_LABELS[st],
        color: TASK_STATUS_COLORS[st],
        tasks: bundle.tasks.filter((t) => t.status === st),
        defaultStatus: st,
      });
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {overdueCount > 0 && (
        <div className="flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-[12px] font-medium text-destructive">
          <AlertTriangle className="h-4 w-4" />
          {overdueCount} task{overdueCount !== 1 ? "s" : ""} overdue — please review and update due dates.
        </div>
      )}
      <div className="flex gap-3 overflow-x-auto pb-2">
        {columns.map((col) => (
          <Column
            key={col.key}
            status={col.defaultStatus}
            title={col.title}
            color={col.color}
            count={col.tasks.length}
            tasks={col.tasks}
            bundle={bundle}
            callbacks={callbacks}
            activeTaskId={activeTaskId}
            allowAdd={groupBy === "status" || groupBy === "none"}
          />
        ))}
      </div>
    </div>
  );
}

function Column({
  status,
  title,
  color,
  count,
  tasks,
  bundle,
  callbacks,
  activeTaskId,
  allowAdd = true,
}: {
  status: string;
  title: string;
  color?: string;
  count: number;
  tasks: TaskBundle["tasks"];
  bundle: TaskBundle;
  callbacks: TaskCallbacks;
  activeTaskId?: string | null;
  allowAdd?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  const submit = () => {
    if (!draft.trim()) return;
    callbacks.onQuickAdd(status, draft.trim());
    setDraft("");
    setAdding(false);
  };

  return (
    <div className="flex min-w-[260px] max-w-[280px] flex-1 flex-col rounded-[6px] border border-border/70 bg-muted/20">
      <div className="flex items-center justify-between border-b border-border/60 px-2.5 py-2">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
          <span className="text-[12px] font-medium">{title}</span>
          <span className="rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">{count}</span>
        </div>
      </div>

      <div className="flex flex-col gap-2 p-2">
        {tasks.sort((a, b) => Number(a.status === "completed") - Number(b.status === "completed")).map((t) => (
          <TaskCard
            key={t.id}
            task={t}
            bundle={bundle}
            onClick={callbacks.onOpen}
            active={activeTaskId === t.id}
          />
        ))}
        {tasks.length === 0 && (
          <div className="rounded-[6px] border border-dashed border-border p-4 text-center text-[11px] text-muted-foreground">
            Add a task
          </div>
        )}

        {adding ? (
          <div className="rounded-[6px] border border-border bg-card p-2">
            <input
              autoFocus
              value={draft}
              placeholder="Task name"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
                if (e.key === "Escape") setAdding(false);
              }}
              className="w-full rounded border border-border bg-transparent px-2 py-1 text-[12px] outline-none focus:border-primary"
            />
            <div className="mt-1.5 flex justify-end gap-2">
              <button className="text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setAdding(false)}>
                Cancel
              </button>
              <button
                className="rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                disabled={!draft.trim()}
                onClick={submit}
              >
                Add
              </button>
            </div>
          </div>
        ) : allowAdd ? (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex items-center gap-1 rounded-[6px] px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" /> Add
          </button>
        ) : null}
      </div>
    </div>
  );
}
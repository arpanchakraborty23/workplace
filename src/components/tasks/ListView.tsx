import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { AvatarStack, PriorityBadge, DueDateBadge, CardMeta, ChecklistBar } from "./primitives";
import { taskAssigneeIds, taskCheckState, type Task, type TaskBundle, type TaskCallbacks } from "./types";
import { TASK_STATUS_LABELS } from "@/hooks/use-workplace";

export function ListView({
  bundle,
  callbacks,
  activeTaskId,
}: {
  bundle: TaskBundle;
  callbacks: TaskCallbacks;
  activeTaskId?: string | null;
}) {
  if (bundle.tasks.length === 0) {
    return (
      <div className="rounded-[6px] border border-dashed border-border p-8 text-center text-[12px] text-muted-foreground">
        No tasks match.
      </div>
    );
  }
  return (
    <div className="divide-y divide-border overflow-hidden rounded-[6px] border border-border bg-card">
      {bundle.tasks.map((t) => (
        <Row key={t.id} task={t} bundle={bundle} callbacks={callbacks} active={activeTaskId === t.id} />
      ))}
    </div>
  );
}

function Row({
  task,
  bundle,
  callbacks,
  active,
}: {
  task: Task;
  bundle: TaskBundle;
  callbacks: TaskCallbacks;
  active?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const done = task.status === "done";
  const check = taskCheckState(bundle, task.id);
  const overdue = task.due_date && task.due_date < new Date().toISOString().slice(0, 10) && !done;

  return (
    <div className={`group hover:bg-muted/40 ${active ? "bg-muted/60" : ""}`}>
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          if (!open) callbacks.onOpen(task);
        }}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
        <span className={`min-w-0 flex-1 truncate text-[12px] font-medium ${done ? "text-muted-foreground line-through" : ""}`}>
          {task.title}
        </span>
        <span className="hidden text-[10px] text-muted-foreground sm:block">{bundle.projectName(task.project_id)}</span>
        {overdue && <span className="text-[10px] font-medium text-[hsl(var(--destructive))]">Overdue</span>}
        <span className="hidden md:block">
          <AvatarStack ids={taskAssigneeIds(task)} nameOf={bundle.nameOf} size={6} max={2} />
        </span>
        <DueDateBadge due={task.due_date} />
        <PriorityBadge priority={task.priority} />
      </button>

      {open && (
        <div className="space-y-2 border-t border-border/50 bg-muted/10 px-3 py-2">
          {task.description ? <p className="text-[11px] text-muted-foreground">{task.description}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <ChecklistBar done={check.done} total={check.total} />
            <CardMeta
              commentCount={(bundle.commentsByTask[task.id] || []).length}
              fileCount={(bundle.filesByTask[task.id] || []).length}
            />
            <span className="text-[10px] text-muted-foreground">
              {TASK_STATUS_LABELS[task.status] ?? task.status}
              {task.due_date ? ` · due ${task.due_date}` : ""}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
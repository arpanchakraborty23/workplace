import { useState } from "react";
import { Circle, CheckCircle2, MoreHorizontal } from "lucide-react";
import { AvatarStack, DueDateBadge, CardMeta } from "./primitives";
import { taskCheckState, type Task, type TaskBundle, type TaskCallbacks } from "./types";
import { todayISO, PRIORITY_HEX } from "@/hooks/use-workplace";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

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
      <div className="rounded-[6px] border border-dashed border-border p-12 text-center text-[13px] text-muted-foreground">
        No tasks match.
      </div>
    );
  }

  return (
    <div className="w-full overflow-x-auto pb-4">
      <div className="min-w-[800px]">
        {/* Header row */}
        <div className="grid grid-cols-[minmax(300px,1fr)_120px_160px_120px_100px_40px] items-center gap-4 px-4 py-2 border-b border-border/60 text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
          <div className="pl-8">Title</div>
          <div>Quick Look</div>
          <div>Plan</div>
          <div>Assignment</div>
          <div>Due Date</div>
          <div></div>
        </div>

        {/* Rows */}
        <div className="divide-y divide-border/40">
          {bundle.tasks.map((t) => (
            <Row key={t.id} task={t} bundle={bundle} callbacks={callbacks} active={activeTaskId === t.id} />
          ))}
          <div className="px-4 py-3">
            <button
              onClick={() => callbacks.onOpen({} as Task)}
              className="text-[13px] font-medium text-primary hover:underline flex items-center gap-2"
            >
              <span className="text-lg leading-none">+</span> Add new task
            </button>
          </div>
        </div>
      </div>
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
  const [hover, setHover] = useState(false);
  const done = task.status === "completed";
  const check = taskCheckState(bundle, task.id);
  const overdue = task.due_date && task.due_date < todayISO() && !done;

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={cn(
        "group grid grid-cols-[minmax(300px,1fr)_120px_160px_120px_100px_40px] items-center gap-4 px-4 py-2.5 transition-colors hover:bg-muted/30 cursor-pointer",
        active && "bg-muted/50"
      )}
      onClick={() => callbacks.onOpen(task)}
    >
      {/* Title & Completion Toggle */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={(e) => {
            e.stopPropagation();
            callbacks.onUpdate(task.id, { status: done ? "in_progress" : "completed" });
          }}
          className={cn(
            "flex-shrink-0 text-muted-foreground hover:text-primary transition-colors",
            done && "text-primary"
          )}
        >
          {done ? (
            <CheckCircle2 className="h-[18px] w-[18px]" />
          ) : (
            <Circle className={cn("h-[18px] w-[18px]", hover && "text-primary/50")} />
          )}
        </button>
        <span className={cn("truncate text-[13px] font-medium", done && "text-muted-foreground line-through")}>
          {task.title}
        </span>
      </div>

      {/* Quick Look (Icons) */}
      <div className="flex items-center gap-2">
        {task.priority !== "medium" && task.priority !== "low" && (
          <span 
            className="flex h-4 w-4 items-center justify-center rounded-sm font-bold text-[10px]"
            style={{ color: PRIORITY_HEX[task.priority] || "inherit" }}
            title={`Priority: ${task.priority}`}
          >
            !
          </span>
        )}
        <CardMeta
          commentCount={(bundle.commentsByTask[task.id] || []).length}
          fileCount={(bundle.filesByTask[task.id] || []).length}
          check={check}
        />
      </div>

      {/* Plan */}
      <div className="flex items-center gap-2 truncate text-[12px] text-muted-foreground">
        <div className="h-4 w-4 rounded-sm bg-primary/20 shrink-0" />
        <span className="truncate">{bundle.projectName(task.project_id)}</span>
      </div>

      {/* Assignment */}
      <div className="flex items-center">
        <AvatarStack ids={[task.assigned_to]} nameOf={bundle.nameOf} size={6} max={2} />
      </div>

      {/* Due Date */}
      <div className="flex items-center">
        <span className={cn("text-[12px]", overdue ? "text-[hsl(var(--destructive))] font-medium" : "text-muted-foreground")}>
          {task.due_date || "—"}
        </span>
      </div>

      {/* Actions */}
      <div className="flex items-center justify-end opacity-0 group-hover:opacity-100 transition-opacity">
        <Button variant="ghost" size="icon" className="h-6 w-6">
          <MoreHorizontal className="h-4 w-4 text-muted-foreground" />
        </Button>
      </div>
    </div>
  );
}
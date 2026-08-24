import { AvatarStack, PriorityBadge, DueDateBadge, CardMeta, ChecklistBar } from "./primitives";
import { taskAssigneeIds, taskCheckState, type Task, type TaskBundle } from "./types";

export function TaskCard({
  task,
  bundle,
  onClick,
  active,
}: {
  task: Task;
  bundle: TaskBundle;
  onClick: (task: Task) => void;
  active?: boolean;
}) {
  const check = taskCheckState(bundle, task.id);
  const commentCount = (bundle.commentsByTask[task.id] || []).length;
  const fileCount = (bundle.filesByTask[task.id] || []).length;
  const done = task.status === "done";

  return (
    <button
      type="button"
      onClick={() => onClick(task)}
      className={`group w-full rounded-[6px] border border-border bg-card p-2.5 text-left transition-shadow hover:shadow-md hover:shadow-black/10 hover:border-border/80 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 ${
        active ? "ring-2 ring-primary ring-offset-1" : ""
      }`}
    >
      <p className={`text-[13px] font-medium leading-snug ${done ? "text-muted-foreground line-through" : ""}`}>
        {task.title}
      </p>

      {task.description ? (
        <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{task.description}</p>
      ) : null}

      <div className="mt-1.5">
        <ChecklistBar done={check.done} total={check.total} />
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <DueDateBadge due={task.due_date} />
        </div>
        <AvatarStack ids={taskAssigneeIds(task)} nameOf={bundle.nameOf} />
      </div>

      <div className="mt-1 flex items-center justify-between gap-2">
        <CardMeta commentCount={commentCount} fileCount={fileCount} check={check.total ? check : undefined} />
        <span className="ml-auto">
          <PriorityBadge priority={task.priority} />
        </span>
      </div>
    </button>
  );
}
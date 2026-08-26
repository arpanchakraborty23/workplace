import { useState } from "react";
import { Plus } from "lucide-react";
import { TASK_STATUSES, TASK_STATUS_LABELS, TASK_STATUS_COLORS } from "@/hooks/use-workplace";
import { TaskCard } from "./TaskCard";
import type { TaskBundle, TaskCallbacks } from "./types";

export function BoardView({
  bundle,
  callbacks,
  activeTaskId,
}: {
  bundle: TaskBundle;
  callbacks: TaskCallbacks;
  activeTaskId?: string | null;
}) {
  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {TASK_STATUSES.map((status) => (
        <Column
          key={status}
          status={status}
          title={TASK_STATUS_LABELS[status]}
          color={TASK_STATUS_COLORS[status]}
          count={bundle.tasks.filter((t) => t.status === status).length}
          tasks={bundle.tasks.filter((t) => t.status === status)}
          bundle={bundle}
          callbacks={callbacks}
          activeTaskId={activeTaskId}
        />
      ))}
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
}: {
  status: string;
  title: string;
  color?: string;
  count: number;
  tasks: TaskBundle["tasks"];
  bundle: TaskBundle;
  callbacks: TaskCallbacks;
  activeTaskId?: string | null;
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
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex items-center gap-1 rounded-[6px] px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" /> Add
          </button>
        )}
      </div>
    </div>
  );
}
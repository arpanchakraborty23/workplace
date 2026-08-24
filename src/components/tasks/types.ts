import type { Tables } from "@/integrations/supabase/types";

export type Task = Tables<"tasks">;
export type ChecklistItem = Tables<"task_checklist">;
export type TaskComment = Tables<"task_comments">;
export type TaskFile = Tables<"workplace_files">;

/** Aggregated per-task data the pages load and hand to the views. */
export interface TaskBundle {
  tasks: Task[];
  checklistByTask: Record<string, ChecklistItem[]>;
  commentsByTask: Record<string, TaskComment[]>;
  filesByTask: Record<string, TaskFile[]>;
  /** map project_id -> row, for project name/color in cards + grid */
  projectName: (id?: string | null) => string;
  nameOf: (id?: string | null) => string;
}

export interface TaskCallbacks {
  onOpen: (task: Task) => void;
  onUpdate: (taskId: string, patch: Partial<Task>) => void;
  /** quick-add from a board column */
  onQuickAdd: (status: string, title: string) => void;
  onDelete?: (taskId: string) => void;
}

export function checklistOf(bundle: TaskBundle, taskId: string): ChecklistItem[] {
  return bundle.checklistByTask[taskId] || [];
}

export function taskCheckState(bundle: TaskBundle, taskId: string): { done: number; total: number } {
  const items = checklistOf(bundle, taskId);
  return { done: items.filter((i) => i.done).length, total: items.length };
}

/** All unique assignee ids for a task (legacy `assigned_to` + multi-`assignees`). */
export function taskAssigneeIds(task: Pick<Task, "assigned_to" | "assignees">): string[] {
  const ids = new Set<string>();
  if (task.assigned_to) ids.add(task.assigned_to);
  (task.assignees || []).forEach((id) => id && ids.add(id));
  return Array.from(ids);
}

import type { Tables } from "@/integrations/supabase/types";

export interface Profile {
  id: string;
  full_name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
  role?: string | null;
}

export interface TaskUpdate {
  id?: string;
  task_id?: string | null;
  user_id?: string | null;
  note?: string | null;
  code_snippet?: string | null;
  code_language?: string | null;
  created_at?: string | null;
}

export interface TaskCodeSnippet {
  id?: string;
  task_id?: string | null;
  user_id?: string | null;
  title?: string | null;
  language?: string | null;
  code?: string | null;
  created_at?: string | null;
}

export interface Issue {
  id?: string;
  task_id?: string | null;
  reporter_id?: string | null;
  summary?: string | null;
  status?: string | null;
  created_at?: string | null;
}

export type Task = Omit<
  Tables<"tasks">,
  "assignees" | "updates" | "code_snippets" | "files" | "issues"
> & {
  assignees: { user_id: string; user?: Profile }[];
  updates: TaskUpdate[];
  code_snippets: TaskCodeSnippet[];
  files: TaskFile[];
  issues: Issue[];
};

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
  /** Get assignee names for a task */
  taskAssignees: (taskId: string) => string[];
  /** Get task updates for a task */
  taskUpdates: (taskId: string) => TaskUpdate[];
  /** Get code snippets for a task */
  taskCodeSnippets: (taskId: string) => TaskCodeSnippet[];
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

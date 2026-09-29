import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDirectory } from "@/hooks/use-workplace";
import type { Tables } from "@/lib/db-types";
import type { Task, TaskBundle } from "@/components/tasks/types";

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
function authHeaders(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}
async function fetchList<T>(table: string, query: string = ""): Promise<T[]> {
  try {
    const res = await fetch(`${API}/api/g/${table}${query}`, { headers: authHeaders() });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : data ? [data] : [];
  } catch {
    return [];
  }
}

interface BundleRows {
  tasks: Task[];
  checklist: Tables<"task_checklist">[];
  comments: Tables<"task_comments">[];
  files: Tables<"workplace_files">[];
  projects: Tables<"projects">[];
}

const EMPTY_ROWS: BundleRows = { tasks: [], checklist: [], comments: [], files: [], projects: [] };

/**
 * Loads tasks (optionally scoped to one project) plus checklist, comments
 * and files via real backend /api/g/* (IST). Employees only see own/assigned
 * tasks due to backend enforcement in generic.py.
 *
 * Uses a shared ["tasks", projectId ?? "all"] query key so the realtime SSE
 * bridge invalidates it on any task/checklist/comment/file/project change.
 */
export function useTasksBundle(projectId?: string | null) {
  const { nameOf } = useDirectory();
  const queryClient = useQueryClient();
  const key = projectId ?? "all";

  const { data: bundleData, isLoading } = useQuery<BundleRows>({
    queryKey: ["tasks", key],
    queryFn: async (): Promise<BundleRows> => {
      const taskQuery = projectId ? `?project_id=${projectId}&order=created_at.desc` : `?order=created_at.desc`;
      const [t, c, cm, f, p] = await Promise.all([
        fetchList<Task>("tasks", taskQuery),
        fetchList<Tables<"task_checklist">>("task_checklist", "?order=created_at.asc"),
        fetchList<Tables<"task_comments">>("task_comments", "?order=created_at.desc"),
        fetchList<Tables<"workplace_files">>("workplace_files", ""),
        fetchList<Tables<"projects">>("projects", "?order=name.asc"),
      ]);
      return { tasks: t as Task[], checklist: c, comments: cm, files: f, projects: p };
    },
  });

  const reload = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["tasks", key], exact: false });
  }, [queryClient, key]);

  const rows = bundleData ?? EMPTY_ROWS;
  const tasks = rows.tasks;
  const checklist = rows.checklist;
  const comments = rows.comments;
  const files = rows.files;
  const projects = rows.projects;

  const bundle = useMemo<TaskBundle>(() => {
    const checklistByTask: Record<string, typeof checklist> = {};
    checklist.forEach((i) => {
      (checklistByTask[i.task_id] = checklistByTask[i.task_id] || []).push(i);
    });
    const commentsByTask: Record<string, typeof comments> = {};
    comments.forEach((c) => {
      (commentsByTask[c.task_id] = commentsByTask[c.task_id] || []).push(c);
    });
    const filesByTask: Record<string, typeof files> = {};
    files.forEach((f) => {
      if ((f as any).task_id) (filesByTask[(f as any).task_id] = filesByTask[(f as any).task_id] || []).push(f);
    });
    return {
      tasks,
      checklistByTask,
      commentsByTask,
      filesByTask,
      projectName: (id?: string | null) => projects.find((p) => p.id === id)?.name || "No project",
      nameOf,
      // Derived from task row fields — avoids separate API calls
      taskAssignees: (taskId: string) => {
        const task = tasks.find((t) => t.id === taskId);
        if (!task) return [];
        const names: string[] = [];
        if (Array.isArray(task.assignees) && task.assignees.length > 0) {
          task.assignees.forEach((a: any) => names.push(nameOf(a.user_id ?? a)));
        } else if (task.assigned_to) {
          names.push(nameOf(task.assigned_to));
        }
        return names;
      },
      taskUpdates: (taskId: string) => {
        const task = tasks.find((t) => t.id === taskId);
        return (task?.updates as any[]) ?? [];
      },
      taskCodeSnippets: (taskId: string) => {
        const task = tasks.find((t) => t.id === taskId);
        return (task?.code_snippets as any[]) ?? [];
      },
    } as unknown as TaskBundle;
  }, [tasks, checklist, comments, files, projects, nameOf]);

  return { bundle, loading: isLoading, reload, projects };
}

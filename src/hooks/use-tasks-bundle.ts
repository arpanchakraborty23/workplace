import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDirectory } from "@/hooks/use-workplace";
import type { Tables } from "@/integrations/supabase/types";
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

/**
 * Loads tasks (optionally scoped to one project) plus checklist, comments
 * and files via real backend /api/g/* (IST). Employees only see own/assigned
 * tasks due to backend enforcement in generic.py.
 */
export function useTasksBundle(projectId?: string | null) {
  const { nameOf } = useDirectory();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [checklist, setChecklist] = useState<Tables<"task_checklist">[]>([]);
  const [comments, setComments] = useState<Tables<"task_comments">[]>([]);
  const [files, setFiles] = useState<Tables<"workplace_files">[]>([]);
  const [projects, setProjects] = useState<Tables<"projects">[]>([]);
  const [loading, setLoading] = useState(true);
  const loadedRef = useRef(false);

  const reload = useCallback(async () => {
    if (!loadedRef.current) setLoading(true);
    const taskQuery = projectId ? `?project_id=${projectId}&order=created_at.desc` : `?order=created_at.desc`;
    const [t, c, cm, f, p] = await Promise.all([
      fetchList<Task>("tasks", taskQuery),
      fetchList<Tables<"task_checklist">>("task_checklist", "?order=created_at.asc"),
      fetchList<Tables<"task_comments">>("task_comments", "?order=created_at.desc"),
      fetchList<Tables<"workplace_files">>("workplace_files", ""),
      fetchList<Tables<"projects">>("projects", "?order=name.asc"),
    ]);
    setTasks(t as Task[]);
    setChecklist(c);
    setComments(cm);
    setFiles(f);
    setProjects(p);
    loadedRef.current = true;
    setLoading(false);
  }, [projectId]);

  useEffect(() => {
    reload();
  }, [reload]);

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
    } as unknown as TaskBundle;
  }, [tasks, checklist, comments, files, projects, nameOf]);

  return { bundle, loading, reload, projects };
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useDirectory } from "@/hooks/use-workplace";
import type { Tables } from "@/integrations/supabase/types";
import type { Task, TaskBundle } from "@/components/tasks/types";

/**
 * Loads tasks (optionally scoped to one project) plus their checklist items,
 * comments and task attachments, and exposes them as a `TaskBundle` for the
 * Planner-style views. Consumers call `reload()` after any mutation.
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
    // Only show the full-page loading state on the very first load. Refreshing
    // after a mutation must NOT unmount the page (that would drop tab/filter
    // state and flip an uncontrolled Tabs back to its default tab).
    if (!loadedRef.current) setLoading(true);
    const base = supabase.from("tasks").select("*");
    const tq = projectId
      ? base.eq("project_id", projectId).order("created_at", { ascending: false })
      : base.order("created_at", { ascending: false });
    const [t, c, cm, f, p] = await Promise.all([
      tq,
      supabase.from("task_checklist").select("*").order("created_at", { ascending: true }),
      supabase.from("task_comments").select("*").order("created_at", { ascending: false }),
      supabase.from("workplace_files").select("*"),
      supabase.from("projects").select("*").order("name"),
    ]);
    setTasks(t.data || []);
    setChecklist(c.data || []);
    setComments(cm.data || []);
    setFiles(f.data || []);
    setProjects(p.data || []);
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
      if (f.task_id) (filesByTask[f.task_id] = filesByTask[f.task_id] || []).push(f);
    });
    return {
      tasks,
      checklistByTask,
      commentsByTask,
      filesByTask,
      projectName: (id?: string | null) => projects.find((p) => p.id === id)?.name || "No project",
      nameOf,
    };
  }, [tasks, checklist, comments, files, projects, nameOf]);

  return { bundle, loading, reload, projects };
}
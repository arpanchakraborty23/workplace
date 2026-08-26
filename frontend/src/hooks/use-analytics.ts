import { useEffect, useState } from "react";

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

export function useAnalytics() {
  const [data, setData] = useState<
    | {
        kpis: {
          total_projects: number;
          active_projects: number;
          on_hold_projects: number;
          completed_projects: number;
          total_tasks: number;
          completed_tasks: number;
          overdue_tasks: number;
        };
        chart: {
          status_labels: string[];
          status_values: number[];
          tasks_per_project_labels: string[];
          tasks_per_project_data: number[];
          project_completion_labels: string[];
          project_completion_data: number[];
        };
      }
    | null
  >(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const loadAnalytics = async () => {
      try {
        const res = await fetch(`${API}/api/projects/analytics`, {
          headers: {
            Authorization: `Bearer ${localStorage.getItem("mk_token")}`,
          },
        });
        if (!res.ok) throw new Error("Analytics unavailable");
        const result = (await res.json()) as {
          kpis: {
            total_projects: number;
            active_projects: number;
            on_hold_projects: number;
            completed_projects: number;
            total_tasks: number;
            completed_tasks: number;
            overdue_tasks: number;
          };
          chart: {
            status_labels: string[];
            status_values: number[];
            tasks_per_project_labels: string[];
            tasks_per_project_data: number[];
            project_completion_labels: string[];
            project_completion_data: number[];
          };
        };
        setData(result);
      } catch (e) {
        console.error("Failed to fetch analytics:", e);
      } finally {
        setIsLoading(false);
      }
    };

    const token = localStorage.getItem("mk_token");
    if (token) loadAnalytics();
  }, []);

  return { data, isLoading };
}
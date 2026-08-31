import { useQuery } from "@tanstack/react-query";

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

export interface AnalyticsData {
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

export function useAnalytics() {
  const { data = null, isLoading } = useQuery<AnalyticsData | null>({
    queryKey: ["analytics"],
    queryFn: async () => {
      const res = await fetch(`${API}/api/projects/analytics`, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("mk_token")}`,
        },
      });
      if (!res.ok) throw new Error("Analytics unavailable");
      return (await res.json()) as AnalyticsData;
    },
    staleTime: 10 * 60 * 1000,
  });

  return { data, isLoading };
}

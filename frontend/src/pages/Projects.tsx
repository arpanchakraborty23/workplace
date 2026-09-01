import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { PageShell, Chip, EmptyState, StatCard, KpiStrip } from "@/components/workplace/PageShell";
import { FolderKanban, ExternalLink, Trash2 } from "lucide-react";
import type { Tables } from "@/lib/db-types";
import { useAnalytics } from "@/hooks/use-analytics";
import { apiList, apiDelete } from "@/lib/api";
import { toast } from "sonner";

type Project = Tables<"projects">;
type ClientRow = Tables<"clients">;

const STATUS_TONE: Record<string, "success" | "warning" | "muted"> = { active: "success", "on-hold": "warning", completed: "muted" };
const statusTone = (s: string) => STATUS_TONE[s] ?? "muted";

export default function Projects() {
  const { isEmployee, isAdmin } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["projects"],
    queryFn: async () => {
      const p = await apiList<Project>("projects", "?order=created_at.desc");
      return p || [];
    },
  });

  const { data: clients = [] } = useQuery<ClientRow[]>({
    queryKey: ["clients"],
    queryFn: async () => {
      const c = await apiList<ClientRow>("clients", "?order=name.asc");
      return c || [];
    },
  });

  const { data: analytics } = useAnalytics();

  const loading = false;

  const clientMap = Object.fromEntries(clients.map((cl) => [cl.id, cl]));

  const deleteProject = async (e: React.MouseEvent, p: Project) => {
    e.stopPropagation();
    if (!window.confirm(`Delete project "${p.name}"? This cannot be undone.`)) return;
    try {
      await apiDelete("projects", `eq__id=${p.id}`);
      toast.success("Project deleted");
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    } catch (e: any) {
      toast.error(e?.message || "Delete failed");
    }
  };

  const analyticsHeader = isEmployee ? null : (
    <KpiStrip
      cells={[
        <StatCard key="total" label="Total Projects" value={analytics ? analytics.kpis.total_projects : "\u2014"} />,
        <StatCard key="active" label="Active" value={analytics ? analytics.kpis.active_projects : "\u2014"} tone="success" />,
        <StatCard key="completed" label="Completed" value={analytics ? analytics.kpis.completed_projects : "\u2014"} tone="info" />,
        <StatCard key="overdue" label="Overdue Tasks" value={analytics ? analytics.kpis.overdue_tasks : "\u2014"} tone="destructive" />,
      ]}
    />
  );

  return (
    <PageShell title="Projects">
      {analyticsHeader}

      <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-2">All Projects</div>

      {projects.length === 0 && !loading ? (
        <EmptyState text="No projects yet. Create one from a client's page to get started." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {projects.map((p) => {
            const cl = clientMap[p.client_id || ""];
            return (
              <button
                key={p.id}
                onClick={() => navigate(`/projects/${p.id}`)}
                className="group text-left rounded-md border border-border bg-card p-4 hover:border-primary/60 hover:bg-primary/5 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FolderKanban className="h-4 w-4 text-primary shrink-0" />
                    <span className="text-[13px] font-medium truncate">{p.name}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {isAdmin && (
                      <button onClick={(e) => deleteProject(e, p)} className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors" title="Delete project">
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                    <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity mt-0.5" />
                  </div>
                </div>

                <div className="mt-2 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                  <Chip tone={statusTone(p.status)}>{p.status}</Chip>
                  <span className="truncate">{cl?.name || p.client_name || "Internal"}</span>
                </div>

                {p.description && (
                  <p className="mt-2 text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">{p.description}</p>
                )}

                {(p.start_date || p.end_date || p.priority) && (
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
                    {p.start_date && <span>Start: {p.start_date}</span>}
                    {p.end_date && <span>End: {p.end_date}</span>}
                    {p.priority && <span className="capitalize">Priority: {p.priority}</span>}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </PageShell>
  );
}

import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { apiList } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, TASK_STATUS_LABELS } from "@/hooks/use-workplace";
import type { Tables } from "@/lib/db-types";
import { PageShell, Chip } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Loader2, ArrowLeft, Printer } from "lucide-react";

type Project = Tables<"projects">;

export default function ProjectReport() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { nameOf, people } = useDirectory();

  const [project, setProject] = useState<Project | null>(null);
  const [tasks, setTasks] = useState<Tables<"tasks">[]>([]);
  const [members, setMembers] = useState<Tables<"project_members">[]>([]);
  const [files, setFiles] = useState<Tables<"workplace_files">[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [projRes, taskRes, memRes, fileRes] = await Promise.all([
          apiList("projects", `eq=${id}`, true),
          apiList("tasks", `eq__project_id=${id}`),
          apiList("project_members", `eq__project_id=${id}`),
          apiList("workplace_files", `eq__project_id=${id}`),
        ]);
        setProject(projRes ?? null);
        setTasks(taskRes);
        setMembers(memRes);
        setFiles(fileRes);
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  if (loading) {
    return (
      <PageShell title="Project Report">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      </PageShell>
    );
  }

  if (!project) {
    return (
      <PageShell title="Project Report">
        <div className="text-center text-muted-foreground py-12">Project not found.</div>
      </PageShell>
    );
  }

  const totalTasks = tasks.length;
  const done = tasks.filter((t) => t.status === "done").length;
  const inProgress = tasks.filter((t) => t.status === "in_progress").length;
  const todo = tasks.filter((t) => t.status === "todo").length;
  const blocked = tasks.filter((t) => t.status === "blocked").length;
  const review = tasks.filter((t) => t.status === "review").length;
  const progress = totalTasks > 0 ? Math.round((done / totalTasks) * 100) : 0;

  const byPriority = {
    critical: tasks.filter((t) => t.priority === "critical").length,
    high: tasks.filter((t) => t.priority === "high").length,
    medium: tasks.filter((t) => t.priority === "medium").length,
    low: tasks.filter((t) => t.priority === "low").length,
  };

  const memberNames = members.map((m) => nameOf(m.user_id));

  const handlePrint = () => window.print();

  return (
    <PageShell
      title="Project Report"
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={() => navigate(`/projects/${id}`)}>
            <ArrowLeft className="h-3 w-3" /> Back
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1 print:hidden" onClick={handlePrint}>
            <Printer className="h-3 w-3" /> Download PDF
          </Button>
        </div>
      }
    >
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .print-report, .print-report * { visibility: visible !important; }
          .print-report { position: absolute; inset: 0; width: 100%; background: white; color: #1a1a1a; padding: 40px; }
          .print-report .no-print { display: none !important; }
          @page { margin: 20mm; }
        }
      `}</style>

      <div className="print-report max-w-[800px] mx-auto">
        {/* Header */}
        <div className="border-b-2 border-gray-900 pb-4 mb-6">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">{project.name}</h1>
              <p className="text-sm text-muted-foreground mt-1">Project Progress Report</p>
            </div>
            <div className="text-right text-xs text-muted-foreground">
              <p>Generated: {new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</p>
              <Chip tone={project.status === "active" ? "success" : "muted"}>{project.status}</Chip>
            </div>
          </div>
        </div>

        {/* Overview */}
        <section className="mb-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider border-b border-gray-200 pb-1 mb-3">Overview</h2>
          <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-xs">
            <div><span className="text-muted-foreground">Client:</span> {project.client_name || "Internal"}</div>
            <div><span className="text-muted-foreground">Lead:</span> {nameOf(project.created_by)}</div>
            <div><span className="text-muted-foreground">Start Date:</span> {project.start_date || "\u2014"}</div>
            <div><span className="text-muted-foreground">End Date:</span> {project.end_date || "Open"}</div>
            <div><span className="text-muted-foreground">Priority:</span> {project.priority || "Not set"}</div>
            <div><span className="text-muted-foreground">Team:</span> {memberNames.length > 0 ? memberNames.join(", ") : "Unassigned"}</div>
          </div>
          {project.description && (
            <p className="mt-3 text-xs text-muted-foreground leading-relaxed">{project.description}</p>
          )}
        </section>

        {/* Progress */}
        <section className="mb-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider border-b border-gray-200 pb-1 mb-3">Progress</h2>

          {/* Progress bar */}
          <div className="mb-4">
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-medium">{progress}% Complete</span>
              <span className="text-muted-foreground">{done} of {totalTasks} tasks</span>
            </div>
            <div className="h-3 w-full rounded-full bg-gray-200 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>

          {/* Status breakdown table */}
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="text-left py-1.5 font-medium">Status</th>
                <th className="text-right py-1.5 font-medium">Count</th>
                <th className="text-right py-1.5 font-medium">% of Total</th>
              </tr>
            </thead>
            <tbody>
              {[
                { label: "Done", count: done, color: "bg-emerald-500" },
                { label: "In Progress", count: inProgress, color: "bg-blue-500" },
                { label: "Review", count: review, color: "bg-amber-500" },
                { label: "Todo", count: todo, color: "bg-gray-400" },
                { label: "Blocked", count: blocked, color: "bg-red-500" },
              ].map((row) => (
                <tr key={row.label} className="border-b border-gray-100">
                  <td className="py-1.5 flex items-center gap-2">
                    <span className={`inline-block w-2 h-2 rounded-full ${row.color}`} />
                    {row.label}
                  </td>
                  <td className="text-right py-1.5">{row.count}</td>
                  <td className="text-right py-1.5">{totalTasks > 0 ? Math.round((row.count / totalTasks) * 100) : 0}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Priority Breakdown */}
        <section className="mb-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider border-b border-gray-200 pb-1 mb-3">Priority Breakdown</h2>
          <div className="flex gap-6 text-xs">
            {Object.entries(byPriority).filter(([, c]) => c > 0).map(([p, c]) => (
              <div key={p} className="flex items-center gap-1.5">
                <Chip tone={p === "critical" ? "destructive" : p === "high" ? "warning" : p === "medium" ? "info" : "muted"}>
                  {p}
                </Chip>
                <span className="font-medium">{c}</span>
              </div>
            ))}
            {Object.values(byPriority).every((c) => c === 0) && (
              <span className="text-muted-foreground">No tasks</span>
            )}
          </div>
        </section>

        {/* Task List */}
        {tasks.length > 0 && (
          <section className="mb-6">
            <h2 className="text-sm font-semibold uppercase tracking-wider border-b border-gray-200 pb-1 mb-3">All Tasks</h2>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-1.5 font-medium">Task</th>
                  <th className="text-left py-1.5 font-medium">Status</th>
                  <th className="text-left py-1.5 font-medium">Priority</th>
                  <th className="text-left py-1.5 font-medium">Assignee</th>
                  <th className="text-left py-1.5 font-medium">Due</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((t) => (
                  <tr key={t.id} className="border-b border-gray-100">
                    <td className="py-1.5 max-w-[250px] truncate">{t.title}</td>
                    <td className="py-1.5">{TASK_STATUS_LABELS[t.status] || t.status}</td>
                    <td className="py-1.5 capitalize">{t.priority}</td>
                    <td className="py-1.5">{t.assigned_to ? nameOf(t.assigned_to) : "\u2014"}</td>
                    <td className="py-1.5">{t.due_date || "\u2014"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {/* Attachments */}
        {files.length > 0 && (
          <section className="mb-6">
            <h2 className="text-sm font-semibold uppercase tracking-wider border-b border-gray-200 pb-1 mb-3">Attachments ({files.length})</h2>
            <ul className="text-xs space-y-1">
              {files.map((f) => (
                <li key={f.id} className="flex items-center gap-2">
                  <span className="text-muted-foreground">{f.file_name}</span>
                  <span className="text-muted-foreground">({(f.file_size / 1024).toFixed(0)} KB)</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Footer */}
        <div className="border-t border-gray-200 pt-3 mt-8 text-[10px] text-muted-foreground text-center">
          Generated by MarKom Workplace \u00B7 {new Date().toLocaleString()}
        </div>
      </div>
    </PageShell>
  );
}

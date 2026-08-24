import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { PageShell, Chip, EmptyState, SectionCard } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, FolderKanban } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type Project = Tables<"projects">;
type ClientRow = Tables<"clients">;

// Dict-driven config — no if/else chains, Pydantic-like
const STATUS_TONE: Record<string, "success" | "warning" | "muted"> = { active: "success", "on-hold": "warning", completed: "muted" };
const statusTone = (s: string) => STATUS_TONE[s] ?? "muted";
const PRIORITY_TONE: Record<string, "muted" | "warning" | "destructive"> = { low: "muted", medium: "warning", high: "destructive" };

export default function Projects() {
  const { user, isManager } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", client_id: "none", description: "", status: "active", priority: "medium", budget: "" });
  const [filterClient, setFilterClient] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState<string>("all");

  const load = async () => {
    const [{ data: p }, { data: t }, { data: c }] = await Promise.all([
      supabase.from("projects").select("*").order("created_at", { ascending: false }),
      supabase.from("tasks").select("project_id"),
      supabase.from("clients").select("*").order("name", { ascending: true }),
    ]);
    setProjects(p || []);
    setClients(c || []);
    const cc: Record<string, number> = {};
    (t || []).forEach((row) => {
      if (row.project_id) cc[row.project_id] = (cc[row.project_id] || 0) + 1;
    });
    setCounts(cc);
  };

  useEffect(() => { load(); }, []);

  const clientMap: Record<string, ClientRow> = Object.fromEntries(clients.map((cl) => [cl.id, cl]));
  const filtered = projects.filter((p) => {
    const byClient = filterClient === "all" || p.client_id === filterClient || (!p.client_id && filterClient === "none");
    const bySearch = !search || [p.name, p.description, p.client_name].join(" ").toLowerCase().includes(search.toLowerCase());
    const byStatus = filterStatus === "all" || p.status === filterStatus;
    return byClient && bySearch && byStatus;
  });

  const create = async () => {
    if (!user || !form.name.trim()) return toast.error("Name required");
    const selectedClient = clientMap[form.client_id];
    const payload: Record<string, any> = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      status: form.status,
      priority: form.priority,
      client_id: form.client_id === "none" ? null : form.client_id,
      client_name: selectedClient?.name || (form.client_id === "none" ? null : null),
      budget: form.budget ? Number(form.budget) : null,
      created_by: user.id,
    };
    const { error } = await supabase.from("projects").insert(payload);
    if (error) return toast.error(error.message);
    toast.success("Project created — client linked, ready for chat & tracking");
    setOpen(false);
    setForm({ name: "", client_id: "none", description: "", status: "active", priority: "medium", budget: "" });
    load();
  };

  const statusSections = [
    { key: "active", label: "Active", tone: "success" },
    { key: "on-hold", label: "On Hold", tone: "warning" },
    { key: "completed", label: "Completed", tone: "muted" },
  ];

  const sectionProjects = (status: string) => projects.filter((p) => p.status === status);

  const sectionCounts = (status: string) =>
    sectionProjects(status).length;

  return (
    <PageShell
      title="Projects"
      actions={
        <div className="flex items-center gap-2">
          <Input placeholder="Search projects..." value={search} onChange={(e) => setSearch(e.target.value)} className="h-7 w-40 text-[12px]" />
          <Select value={filterClient} onValueChange={setFilterClient}>
            <SelectTrigger className="h-7 w-36 text-[12px]"><SelectValue placeholder="All clients" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All clients</SelectItem>
              <SelectItem value="none">Internal</SelectItem>
              {clients.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-[12px] gap-1.5"
            onClick={() => setOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" /> New Project
          </Button>
        </div>
      }
    >
      {/* Status filter tabs */}
      <div className="grid grid-cols-3 gap-2 mb-4">
        {statusSections.map((section) => (
          <button
            key={section.key}
            className={cn(
              "flex-1 rounded-md border border-border bg-transparent text-[11px] font-medium transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              filterStatus === section.key
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : ""
            )}
            onClick={() => setFilterStatus(section.key)}
          >
            {section.label} {sectionProjects(section.key).length}
          </button>
        ))}
      </div>

      {statusSections.map((section) => {
        const sectionProjs = sectionProjects(section.key);
        return (
          <SectionCard
            key={section.key}
            title={`${section.label} · ${sectionCounts(section.key)} projects`}
            action={filterStatus === section.key ? (
              <Button
                size="sm"
                variant="outline"
                className="h-6 text-[10px] gap-0.5"
                onClick={() => setFilterStatus("all")}
              >
                Show All
              </Button>
            ) : null}
          >
            {sectionProjs.length === 0 ? (
              <EmptyState text={`No ${section.label.toLowerCase()} projects yet.`} />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {sectionProjs.map((p) => {
                  const cl = clientMap[p.client_id || ""] as ClientRow | undefined;
                  const tCount = counts[p.id] || 0;
                  return (
                    <Link
                      key={p.id}
                      to={`/projects/${p.id}`}
                      className="group rounded-md border border-border bg-card p-3 hover:border-primary transition-colors flex flex-col"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <FolderKanban className="h-4 w-4 text-primary shrink-0" />
                          <span className="text-[13px] font-medium truncate group-hover:text-primary">{p.name}</span>
                        </div>
                        <Chip tone={statusTone(p.status)}>{p.status}</Chip>
                      </div>
                      <p className="mt-1.5 text-[11px] text-muted-foreground line-clamp-2 min-h-[28px]">
                        {p.description || "No description."}
                      </p>
                      <div className="mt-2 flex items-center gap-1.5 text-[10px]">
                        {cl?.logo_url && <img src={cl.logo_url} alt={cl.name} className="h-4 w-4 rounded object-cover" />}
                        <span className="truncate text-muted-foreground">
                          {cl?.name || p.client_name || "Internal"}
                        </span>
                        {cl?.contact_person && (
                          <span className="text-[10px] text-muted-foreground">· {cl.contact_person}</span>
                        )}
                      </div>
                      <div className="mt-3 flex items-center justify-between text-[10px] text-muted-foreground border-t border-border pt-2">
                        <span>{tCount} tasks · {p.priority ? `Priority: ${p.priority}` : "—"}</span>
                        <span className="text-primary">Track →</span>
                      </div>
                      <div className="mt-1 flex gap-1 text-[10px] text-muted-foreground">
                        <span className="hover:text-primary">Chat</span> · <span className="hover:text-primary">Files</span> · <span className="hover:text-primary">Bugs/Issues</span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </SectionCard>
        );
      })}
    </PageShell>
  );
}
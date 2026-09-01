import { useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { apiList, apiCreate, apiDelete, apiUpload, apiSignedUrl } from "@/lib/api";
import { PageShell, SectionCard, Chip, EmptyState, KpiStrip, StatCard } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useDirectory, initials, PRIORITIES } from "@/hooks/use-workplace";
import { Loader2, FolderKanban, Mail, Building2, MapPin, Phone, Plus, FileText, CalendarDays, Flag, UserRound, Upload, Download, Trash2 } from "lucide-react";
import type { Tables } from "@/lib/db-types";
import { toast } from "sonner";

type Client = Tables<"clients">;
type Project = Tables<"projects">;
type FileRow = Tables<"workplace_files">;

const statusTone = (s: string): "success" | "warning" | "muted" =>
  s === "active" ? "success" : s === "on-hold" ? "warning" : "muted";

const clientTone = (s?: string | null): "success" | "info" | "muted" =>
  s === "active" ? "success" : s === "prospect" ? "info" : "muted";

const formattedBudget = (b?: number | null) =>
  b ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(b) : "";

export default function ClientDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, isManager, isAdmin } = useAuth();
  const canCreate = isManager || isAdmin;
  const canDelete = isAdmin;
  const { people, nameOf } = useDirectory();
  const queryClient = useQueryClient();
  const [uploading, setUploading] = useState(false);
  const [docFiles, setDocFiles] = useState<File[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", status: "active", priority: "medium", lead_id: "none", budget: "", notes: "", start_date: "", end_date: "" });

  const { data: client, isLoading: clientLoading } = useQuery<Client | null>({
    queryKey: ["clients", id],
    queryFn: async () => {
      if (!id) return null;
      const c = await apiList("clients", `?id=${id}&single=true`);
      return c?.[0] ?? null;
    },
    enabled: !!id,
  });

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["projects", "by-client", id],
    queryFn: async () => {
      if (!id) return [];
      return (await apiList("projects", `?client_id=${id}`)) || [];
    },
    enabled: !!id,
  });

  const { data: allFiles = [] } = useQuery<FileRow[]>({
    queryKey: ["workplace_files", "by-client", id],
    queryFn: async () => {
      if (!id) return [];
      return (await apiList("workplace_files", `?client_id=${id}`)) || [];
    },
    enabled: !!id,
  });

  const filesByProject = allFiles.reduce((acc, row) => {
    if (row.project_id) (acc[row.project_id] = acc[row.project_id] || []).push(row);
    return acc;
  }, {} as Record<string, FileRow[]>);

  const clientFiles = allFiles.filter((row) => row.client_id === id);

  const loading = clientLoading;

  const createProject = async () => {
    if (!id || !form.name.trim()) return toast.error("Project name is required");
    if (!user) return;
    if (!canCreate) return toast.error("Only managers and admins can create projects");
    try {
      const created = await apiCreate("projects", {
        name: form.name.trim(),
        client_id: id,
        client_name: client?.name ?? null,
        description: form.description.trim() || null,
        status: form.status,
        priority: form.priority,
        lead_id: form.lead_id === "none" ? null : form.lead_id,
        budget: form.budget ? Number(form.budget) : null,
        notes: form.notes.trim() || null,
        start_date: form.start_date || null,
        end_date: form.end_date || null,
        created_by: user.id,
      });
      const newProjectId = Array.isArray(created) ? created[0]?.id : (created as any)?.id;
      toast.success("Project created");
      setOpen(false);
      setForm({ name: "", description: "", status: "active", priority: "medium", lead_id: "none", budget: "", notes: "", start_date: "", end_date: "" });
      if (docFiles.length && newProjectId) {
        for (const file of docFiles) {
          await upload(file, newProjectId);
        }
        setDocFiles([]);
      }
      queryClient.invalidateQueries({ queryKey: ["projects"], exact: false });
    } catch (e: any) {
      toast.error(e.message || "Failed to create project");
    }
  };

  const upload = async (file: File, projectId: string | null) => {
    if (!user || !id) return;
    setUploading(true);
    try {
      const path = `${user.id}/${id}/${Date.now()}-${file.name}`;
      await apiUpload("workplace-files", file, path);
      await apiCreate("workplace_files", {
        client_id: id,
        project_id: projectId,
        task_id: null,
        uploaded_by: user.id,
        file_name: file.name,
        file_path: path,
        file_size: file.size,
        mime_type: file.type,
        version: 1,
        visibility: "private",
      });
      toast.success("File uploaded (private \u2014 only you can see it until shared)");
      queryClient.invalidateQueries({ queryKey: ["workplace_files"], exact: false });
      queryClient.invalidateQueries({ queryKey: ["projects"], exact: false });
    } catch (e: any) {
      toast.error(e.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const download = async (path: string, name: string) => {
    try {
      const data = await apiSignedUrl("workplace-files", path);
      const a = document.createElement("a");
      a.href = data.signedUrl;
      a.download = name;
      a.target = "_blank";
      a.click();
    } catch (e: any) {
      toast.error(e.message || "Could not open file");
    }
  };

  if (loading) return <PageShell title="Client"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></PageShell>;
  if (!client) return <PageShell title="Client"><EmptyState text="Client not found." /></PageShell>;

  const totalProjectFiles = Object.values(filesByProject).reduce((s, rows) => s + rows.length, 0);
  const activeProjects = projects.filter((p) => p.status === "active").length;
  const totalBudget = projects.reduce((s, p) => s + (p.budget || 0), 0);

  return (
    <PageShell
      title={client.name}
      actions={
        <div className="flex items-center gap-2">
        {canCreate && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" className="h-7 text-[12px] gap-1.5"><Plus className="h-3.5 w-3.5" /> New Project</Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader><DialogTitle className="text-[14px]">New project for {client.name}</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div>
                  <Label className="text-[11px]">Name</Label>
                  <Input className="h-8 text-[12px]" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div>
                  <Label className="text-[11px]">Description</Label>
                  <Textarea rows={2} className="text-[12px]" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-[11px]">Lead</Label>
                    <Select value={form.lead_id} onValueChange={(v) => setForm({ ...form, lead_id: v })}>
                      <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none" className="text-[12px]">Unassigned</SelectItem>
                        {people.map((p) => <SelectItem key={p.user_id} value={p.user_id} className="text-[12px]">{p.full_name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[11px]">Budget</Label>
                    <Input type="number" className="h-8 text-[12px]" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <Label className="text-[11px]">Priority</Label>
                    <Select value={form.priority} onValueChange={(v) => setForm({ ...form, priority: v })}>
                      <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {PRIORITIES.map((p) => <SelectItem key={p} value={p} className="text-[12px]">{p}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[11px]">Start date</Label>
                    <Input type="date" className="h-8 text-[12px]" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
                  </div>
                  <div>
                    <Label className="text-[11px]">End date</Label>
                    <Input type="date" className="h-8 text-[12px]" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
                  </div>
                </div>
                <div>
                  <Label className="text-[11px]">Status</Label>
                  <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                    <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active" className="text-[12px]">Active</SelectItem>
                      <SelectItem value="on-hold" className="text-[12px]">On hold</SelectItem>
                      <SelectItem value="completed" className="text-[12px]">Completed</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-[11px]">Notes</Label>
                  <Textarea rows={2} className="text-[12px]" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
                </div>
                <div>
                  <Label className="text-[11px]">Project docs</Label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border px-2.5 py-1.5 text-[11px] hover:bg-muted">
                    <Upload className="h-3.5 w-3.5" /> Attach documents
                    <input type="file" multiple className="hidden" onChange={(e) => setDocFiles(Array.from(e.target.files || []))} />
                  </label>
                  {docFiles.length > 0 && (
                    <div className="mt-1.5 space-y-1 text-[10px]">
                      {docFiles.map((f, i) => <div key={i} className="truncate">{f.name}</div>)}
                    </div>
                  )}
                </div>
              </div>
              <DialogFooter><Button size="sm" className="h-8 text-[12px]" onClick={createProject}>Create</Button></DialogFooter>
            </DialogContent>
          </Dialog>
        )}
        {canDelete && (
          <Button size="sm" variant="outline" className="h-7 text-[12px] gap-1.5 text-destructive hover:bg-destructive/10" onClick={async () => {
            const projectCount = projects.length;
            const msg = projectCount > 0
              ? `Delete client "${client.name}" and its ${projectCount} project(s)? This cannot be undone.`
              : `Delete client "${client.name}"? This cannot be undone.`;
            if (!window.confirm(msg)) return;
            try {
              await apiDelete("clients", `eq__id=${id}`);
              toast.success("Client deleted");
              navigate("/clients");
            } catch (e: any) { toast.error(e?.message || "Delete failed"); }
          }}>
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </Button>
        )}
        </div>
      }
    >
      {/* Client identity card */}
      <div className="rounded-md border border-border bg-card p-3">
        <div className="flex items-center gap-3">
          <Avatar className="h-9 w-9 shrink-0 rounded-md ring-1 ring-border">
            {client.logo_url ? (
              <AvatarImage src={client.logo_url} alt={client.name} className="object-cover" />
            ) : (
              <AvatarFallback className="rounded-md bg-primary/10 text-[12px] font-medium text-primary">{initials(client.name)}</AvatarFallback>
            )}
          </Avatar>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-medium">{client.name}</span>
              {client.status && <Chip tone={clientTone(client.status)}>{client.status}</Chip>}
              {client.industry && <Chip tone="muted">{client.industry}</Chip>}
            </div>
            {client.contact_email ? (
              <a href={`mailto:${client.contact_email}`} className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline">
                <Mail className="h-3 w-3" /> {client.contact_email}
              </a>
            ) : (
              <div className="text-[11px] text-muted-foreground">{client.contact_person || "No contact person"}</div>
            )}
          </div>
        </div>
        <div className="mt-3 grid gap-1 rounded bg-muted/40 p-2 text-[11px] text-muted-foreground sm:grid-cols-2">
          {client.contact_person && <div className="truncate">Contact Â· <span className="text-foreground">{client.contact_person}</span></div>}
          {client.phone && <div className="truncate"><Phone className="mr-1 inline h-3 w-3" />{client.phone}</div>}
          {client.address && <div className="truncate sm:col-span-2"><MapPin className="mr-1 inline h-3 w-3" />{client.address}</div>}
        </div>
        {client.notes && <div className="mt-2 text-[11px] text-muted-foreground">{client.notes}</div>}
      </div>

      {/* KPI strip */}
      <KpiStrip
        cells={[
          <StatCard key="projects" label="Projects" value={projects.length} icon={FolderKanban} hint={`${activeProjects} active Â· ${projects.length - activeProjects} not active`} />,
          <StatCard key="active" label="Active projects" value={activeProjects} icon={Flag} tone="success" hint="currently in flight" />,
          <StatCard key="budget" label="Budget" value={formattedBudget(totalBudget) || "â€”"} icon={Building2} hint="across all projects" />,
          <StatCard key="files" label="Files" value={clientFiles.length + totalProjectFiles} icon={FileText} hint={`${clientFiles.length} client Â· ${totalProjectFiles} project`} />,
        ]}
      />

  {/* Files */}
      <SectionCard
        title={`Files (${clientFiles.length})`}
        action={
          <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1.5" disabled={uploading} onClick={() => document.getElementById("client-file-input")?.click()}>
            <Upload className="h-3 w-3" /> {uploading ? "Uploading..." : "Upload document"}
          </Button>
        }
      >
        <input id="client-file-input" type="file" multiple className="hidden" onChange={(e) => Array.from(e.target.files || []).forEach((f) => upload(f, null))} />

        {clientFiles.length === 0 ? <EmptyState text="No files for this client yet. Upload contracts, briefs, or documents." /> : (
          <div className="space-y-1">
            {clientFiles.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-muted">
                <div className="min-w-0">
                  <div className="truncate text-[12px]">{f.file_name}</div>
                  <div className="text-[10px] text-muted-foreground">v{f.version} Â· {(f.file_size / 1024).toFixed(0)} KB Â· {new Date(f.created_at).toLocaleDateString()}</div>
                </div>
                <button onClick={() => download(f.file_path, f.file_name)} className="shrink-0 text-muted-foreground hover:text-primary"><Download className="h-3.5 w-3.5" /></button>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {/* Projects */}
      <SectionCard
        title={`Projects (${projects.length})`}
        action={<Link to="/projects" className="text-[11px] text-primary hover:underline">All projects</Link>}
      >
        {projects.length === 0 ? <EmptyState text="No projects linked to this client yet. Use 'New Project' to add one." /> : (
          <div className="space-y-1">
            {projects.map((p) => {
              const files = filesByProject[p.id] || [];
              return (
                <Link
                  key={p.id}
                  to={`/projects/${p.id}`}
                  className="block rounded px-2 py-2 hover:bg-muted"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FolderKanban className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span className="truncate text-[12px] font-medium">{p.name}</span>
                      {p.priority && (
                        <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${p.priority === "high" ? "bg-destructive/15 text-destructive" : p.priority === "critical" ? "bg-destructive/15 text-destructive" : p.priority === "medium" ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground"}`}>
                          <Flag className="h-2.5 w-2.5" />{p.priority}
                        </span>
                      )}
                    </div>
                    <Chip tone={statusTone(p.status)}>{p.status}</Chip>
                  </div>
                  {p.description && <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{p.description}</p>}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground">
                    {p.lead_id && <span className="inline-flex items-center gap-1"><UserRound className="h-2.5 w-2.5" /> {nameOf(p.lead_id)}</span>}
                    {(p.start_date || p.end_date) && (
                      <span className="inline-flex items-center gap-1"><CalendarDays className="h-2.5 w-2.5" /> {p.start_date || "â€”"} â†’ {p.end_date || "Open"}</span>
                    )}
                    {formattedBudget(p.budget) && <span className="inline-flex items-center gap-1"><Building2 className="h-2.5 w-2.5" /> {formattedBudget(p.budget)}</span>}
                    <span className="inline-flex items-center gap-1"><FileText className="h-2.5 w-2.5" /> {files.length} {files.length === 1 ? "file" : "files"}</span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </SectionCard>
    </PageShell>
  );
}

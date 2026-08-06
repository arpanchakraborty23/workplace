import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { PageShell, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, FolderKanban } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Project = Tables<"projects">;

const statusTone = (s: string): "success" | "warning" | "muted" =>
  s === "active" ? "success" : s === "on-hold" ? "warning" : "muted";

export default function Projects() {
  const { user, isManager } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", client_name: "", description: "", status: "active" });

  const load = async () => {
    const [{ data: p }, { data: t }] = await Promise.all([
      supabase.from("projects").select("*").order("created_at", { ascending: false }),
      supabase.from("tasks").select("project_id"),
    ]);
    setProjects(p || []);
    const c: Record<string, number> = {};
    (t || []).forEach((row) => {
      if (row.project_id) c[row.project_id] = (c[row.project_id] || 0) + 1;
    });
    setCounts(c);
  };

  useEffect(() => { load(); }, []);

  const create = async () => {
    if (!user || !form.name.trim()) return;
    const { error } = await supabase.from("projects").insert({ ...form, created_by: user.id });
    if (error) return toast.error(error.message);
    toast.success("Project created");
    setOpen(false);
    setForm({ name: "", client_name: "", description: "", status: "active" });
    load();
  };

  return (
    <PageShell
      title="Projects"
      actions={
        isManager && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" className="h-7 text-[12px] gap-1.5"><Plus className="h-3.5 w-3.5" /> New Project</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader><DialogTitle className="text-[14px]">New project</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div>
                  <Label className="text-[11px]">Name</Label>
                  <Input className="h-8 text-[12px]" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div>
                  <Label className="text-[11px]">Client (leave blank for internal)</Label>
                  <Input className="h-8 text-[12px]" value={form.client_name} onChange={(e) => setForm({ ...form, client_name: e.target.value })} />
                </div>
                <div>
                  <Label className="text-[11px]">Description</Label>
                  <Textarea rows={3} className="text-[12px]" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                </div>
                <div>
                  <Label className="text-[11px]">Status</Label>
                  <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                    <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="on-hold">On hold</SelectItem>
                      <SelectItem value="completed">Completed</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <DialogFooter><Button size="sm" className="h-8 text-[12px]" onClick={create}>Create</Button></DialogFooter>
            </DialogContent>
          </Dialog>
        )
      }
    >
      {projects.length === 0 ? (
        <EmptyState text="No projects yet." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}`} className="rounded-md border border-border bg-card p-3 hover:border-primary transition-colors">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FolderKanban className="h-4 w-4 text-primary shrink-0" />
                  <span className="text-[13px] font-medium truncate">{p.name}</span>
                </div>
                <Chip tone={statusTone(p.status)}>{p.status}</Chip>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground line-clamp-2">{p.description || "No description."}</p>
              <div className="mt-3 flex items-center justify-between text-[10px] text-muted-foreground">
                <span>{p.client_name || "Internal"}</span>
                <span>{counts[p.id] || 0} tasks</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </PageShell>
  );
}

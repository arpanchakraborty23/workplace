import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, TASK_STATUS_LABELS } from "@/hooks/use-workplace";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, UserPlus, X, Download, Upload } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

export default function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const { user, isManager } = useAuth();
  const { people, nameOf } = useDirectory();
  const [project, setProject] = useState<Tables<"projects"> | null>(null);
  const [members, setMembers] = useState<Tables<"project_members">[]>([]);
  const [tasks, setTasks] = useState<Tables<"tasks">[]>([]);
  const [files, setFiles] = useState<Tables<"workplace_files">[]>([]);
  const [meetings, setMeetings] = useState<Tables<"meetings">[]>([]);
  const [addUser, setAddUser] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);

  const load = async () => {
    if (!id) return;
    const [p, m, t, f, mt] = await Promise.all([
      supabase.from("projects").select("*").eq("id", id).maybeSingle(),
      supabase.from("project_members").select("*").eq("project_id", id),
      supabase.from("tasks").select("*").eq("project_id", id).order("created_at", { ascending: false }),
      supabase.from("workplace_files").select("*").eq("project_id", id).order("created_at", { ascending: false }),
      supabase.from("meetings").select("*").eq("project_id", id).order("scheduled_at", { ascending: false }),
    ]);
    setProject(p.data);
    setMembers(m.data || []);
    setTasks(t.data || []);
    setFiles(f.data || []);
    setMeetings(mt.data || []);
    setLoading(false);
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  const addMember = async () => {
    if (!id || !addUser) return;
    const { error } = await supabase.from("project_members").insert({ project_id: id, user_id: addUser });
    if (error) return toast.error(error.message);
    setAddUser("");
    load();
  };

  const removeMember = async (mid: string) => {
    await supabase.from("project_members").delete().eq("id", mid);
    load();
  };

  const upload = async (file: File) => {
    if (!user || !id) return;
    setUploading(true);
    const path = `${user.id}/${id}/${Date.now()}-${file.name}`;
    const { error } = await supabase.storage.from("workplace-files").upload(path, file);
    if (error) { setUploading(false); return toast.error(error.message); }
    const existing = files.filter((f) => f.file_name === file.name).length;
    await supabase.from("workplace_files").insert({
      project_id: id,
      uploaded_by: user.id,
      file_name: file.name,
      file_path: path,
      file_size: file.size,
      mime_type: file.type,
      version: existing + 1,
    });
    setUploading(false);
    toast.success("File uploaded");
    load();
  };

  const download = async (path: string, name: string) => {
    const { data, error } = await supabase.storage.from("workplace-files").createSignedUrl(path, 60);
    if (error || !data) return toast.error("Could not open file");
    const a = document.createElement("a");
    a.href = data.signedUrl;
    a.download = name;
    a.target = "_blank";
    a.click();
  };

  if (loading) return <PageShell title="Project"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></PageShell>;
  if (!project) return <PageShell title="Project"><EmptyState text="Project not found." /></PageShell>;

  return (
    <PageShell
      title={project.name}
      actions={<Chip tone={project.status === "active" ? "success" : "muted"}>{project.status}</Chip>}
    >
      <div className="rounded-md border border-border bg-card p-3">
        <p className="text-[12px] text-muted-foreground">{project.description || "No description."}</p>
        <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-muted-foreground">
          <span>Client: {project.client_name || "Internal"}</span>
          <span>Created by {nameOf(project.created_by)}</span>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Team">
          {isManager && (
            <div className="mb-3 flex gap-2">
              <Select value={addUser} onValueChange={setAddUser}>
                <SelectTrigger className="h-7 text-[12px]"><SelectValue placeholder="Add member" /></SelectTrigger>
                <SelectContent>
                  {people.filter((p) => !members.some((m) => m.user_id === p.user_id)).map((p) => (
                    <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button size="sm" className="h-7 text-[12px] gap-1.5" onClick={addMember}><UserPlus className="h-3.5 w-3.5" /> Add</Button>
            </div>
          )}
          {members.length === 0 ? <EmptyState text="No members assigned." /> : (
            <div className="space-y-1">
              {members.map((m) => (
                <div key={m.id} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-muted">
                  <span className="text-[12px]">{nameOf(m.user_id)}</span>
                  {isManager && (
                    <button onClick={() => removeMember(m.id)} className="text-muted-foreground hover:text-destructive"><X className="h-3.5 w-3.5" /></button>
                  )}
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Tasks" action={<Link to="/tasks" className="text-[11px] text-primary hover:underline">Manage</Link>}>
          {tasks.length === 0 ? <EmptyState text="No tasks on this project." /> : (
            <div className="space-y-1">
              {tasks.map((t) => (
                <div key={t.id} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-muted">
                  <span className="text-[12px] truncate">{t.title}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] text-muted-foreground">{nameOf(t.assigned_to)}</span>
                    <Chip tone={t.status === "done" ? "success" : t.status === "blocked" ? "destructive" : "info"}>{TASK_STATUS_LABELS[t.status]}</Chip>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Files"
          action={
            <label className="text-[11px] text-primary hover:underline cursor-pointer inline-flex items-center gap-1">
              <Upload className="h-3 w-3" /> {uploading ? "Uploading..." : "Upload"}
              <input type="file" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            </label>
          }
        >
          {files.length === 0 ? <EmptyState text="No files yet." /> : (
            <div className="space-y-1">
              {files.map((f) => (
                <div key={f.id} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-muted">
                  <div className="min-w-0">
                    <div className="text-[12px] truncate">{f.file_name}</div>
                    <div className="text-[10px] text-muted-foreground">v{f.version} · {(f.file_size / 1024).toFixed(0)} KB · {nameOf(f.uploaded_by)}</div>
                  </div>
                  <button onClick={() => download(f.file_path, f.file_name)} className="text-muted-foreground hover:text-primary"><Download className="h-3.5 w-3.5" /></button>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Meetings" action={<Link to="/meetings" className="text-[11px] text-primary hover:underline">Schedule</Link>}>
          {meetings.length === 0 ? <EmptyState text="No meetings linked." /> : (
            <div className="space-y-1">
              {meetings.map((m) => (
                <div key={m.id} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-muted">
                  <span className="text-[12px] truncate">{m.title}</span>
                  <span className="text-[10px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>
    </PageShell>
  );
}

import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, TASK_STATUSES, TASK_STATUS_LABELS, TASK_TYPE_LABELS, TASK_TYPES, PRIORITIES } from "@/hooks/use-workplace";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, UserPlus, X, Download, Upload, Bug, CheckCircle2, Plus } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

const SEVERITY_LABELS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
const SEVERITY_TONES: Record<string, "muted" | "warning" | "destructive" | "info"> = { low: "muted", medium: "warning", high: "destructive", critical: "destructive" };
const ISSUE_STATUS_LABELS: Record<string, string> = { open: "Open", in_progress: "In Progress", resolved: "Resolved" };

export default function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const { user, isManager } = useAuth();
  const { people, nameOf } = useDirectory();
  const [project, setProject] = useState<Tables<"projects"> | null>(null);
  const [members, setMembers] = useState<Tables<"project_members">[]>([]);
  const [tasks, setTasks] = useState<Tables<"tasks">[]>([]);
  const [files, setFiles] = useState<Tables<"workplace_files">[]>([]);
  const [meetings, setMeetings] = useState<Tables<"meetings">[]>([]);
  const [issues, setIssues] = useState<Tables<"issues">[]>([]);
  const [addUser, setAddUser] = useState("");
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueTitle, setIssueTitle] = useState("");
  const [issueDesc, setIssueDesc] = useState("");
  const [issueSeverity, setIssueSeverity] = useState("medium");
  const [issueAssignee, setIssueAssignee] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskForm, setTaskForm] = useState({
    title: "", priority: "medium", status: "todo", task_type: "engineering", assigned_to: "none",
  });

  const load = async () => {
    if (!id) return;
    const [p, m, t, f, mt, i] = await Promise.all([
      supabase.from("projects").select("*").eq("id", id).maybeSingle(),
      supabase.from("project_members").select("*").eq("project_id", id),
      supabase.from("tasks").select("*").eq("project_id", id).order("created_at", { ascending: false }),
      supabase.from("workplace_files").select("*").eq("project_id", id).order("created_at", { ascending: false }),
      supabase.from("meetings").select("*").eq("project_id", id).order("scheduled_at", { ascending: false }),
      supabase.from("issues").select("*").eq("project_id", id).order("created_at", { ascending: false }),
    ]);
    setProject(p.data);
    setMembers(m.data || []);
    setTasks(t.data || []);
    setFiles(f.data || []);
    setMeetings(mt.data || []);
    setIssues(i.data || []);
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

  const reportIssue = async () => {
    if (!id || !user || !issueTitle.trim()) return toast.error("Title is required");
    await supabase.from("issues").insert({
      project_id: id,
      raised_by: user.id,
      title: issueTitle.trim(),
      description: issueDesc.trim(),
      severity: issueSeverity as Tables<"issues">["severity"],
      status: "open",
      assignee_id: issueAssignee || null,
    });
    setIssueOpen(false);
    setIssueTitle("");
    setIssueDesc("");
    setIssueSeverity("medium");
    setIssueAssignee("");
    toast.success("Issue reported");
    load();
  };

  const resolveIssue = async (issueId: string) => {
    await supabase.from("issues").update({ status: "resolved", resolved_at: new Date().toISOString() }).eq("id", issueId);
    toast.success("Issue resolved");
    load();
  };

  const reopenIssue = async (issueId: string) => {
    await supabase.from("issues").update({ status: "open", resolved_at: null }).eq("id", issueId);
    toast.success("Issue reopened");
    load();
  };

  const isMember = !!user && members.some((m) => m.user_id === user.id);
  const canManageTasks = isManager || isMember;

  const moveTask = async (task: Tables<"tasks">, status: string) => {
    await supabase.from("tasks").update({ status, updated_at: new Date().toISOString() }).eq("id", task.id);
    load();
  };

  const createTask = async () => {
    if (!id || !user || !taskForm.title.trim()) return toast.error("Title is required");
    await supabase.from("tasks").insert({
      project_id: id,
      created_by: user.id,
      title: taskForm.title.trim(),
      priority: taskForm.priority,
      status: taskForm.status,
      task_type: taskForm.task_type,
      assigned_to: taskForm.assigned_to === "none" ? null : taskForm.assigned_to,
      description: "",
    });
    setTaskOpen(false);
    setTaskForm({ title: "", priority: "medium", status: "todo", task_type: "engineering", assigned_to: "none" });
    toast.success("Task created");
    load();
  };

  const assignTask = async (task: Tables<"tasks">, assigned_to: string) => {
    await supabase.from("tasks").update({ assigned_to: assigned_to === "none" ? null : assigned_to, updated_at: new Date().toISOString() }).eq("id", task.id);
    load();
  }

  if (loading) return <PageShell title="Project"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></PageShell>;
  if (!project) return <PageShell title="Project"><EmptyState text="Project not found." /></PageShell>;

  return (
    <PageShell
      title={project.name}
      actions={<Chip tone={project.status === "active" ? "success" : "muted"}>{project.status}</Chip>}
    >
      <Tabs defaultValue="overview">
        <TabsList className="h-8">
          <TabsTrigger value="overview" className="text-[12px]">Overview</TabsTrigger>
          <TabsTrigger value="issues" className="text-[12px]">
            Issues
            {issues.length > 0 && <span className="ml-1.5 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{issues.length}</span>}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4 space-y-4">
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

        <SectionCard
          title="Tasks"
          action={
            canManageTasks ? (
              <Dialog open={taskOpen} onOpenChange={setTaskOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="h-6 text-[11px] gap-1">
                    <Plus className="h-3 w-3" /> New Task
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle className="text-[14px]">Add project task</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-3">
                    <Input placeholder="Task title" value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} className="h-8 text-[12px]" />
                    <div className="grid grid-cols-2 gap-3">
                      <Select value={taskForm.status} onValueChange={(v) => setTaskForm({ ...taskForm, status: v })}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {TASK_STATUSES.map((s) => <SelectItem key={s} value={s} className="text-[12px]">{TASK_STATUS_LABELS[s]}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Select value={taskForm.priority} onValueChange={(v) => setTaskForm({ ...taskForm, priority: v })}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {PRIORITIES.map((p) => <SelectItem key={p} value={p} className="text-[12px]">{p}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Select value={taskForm.task_type} onValueChange={(v) => setTaskForm({ ...taskForm, task_type: v })}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {TASK_TYPES.map((t) => <SelectItem key={t} value={t} className="text-[12px]">{TASK_TYPE_LABELS[t]}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Select value={taskForm.assigned_to} onValueChange={(v) => setTaskForm({ ...taskForm, assigned_to: v })}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="Assign to" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none" className="text-[12px]">Unassigned</SelectItem>
                          {(members.length ? members.map((m) => m.user_id) : people.map((p) => p.user_id)).map((uid) => (
                            <SelectItem key={uid} value={uid} className="text-[12px]">{nameOf(uid)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button size="sm" className="h-7 text-[12px]" onClick={createTask}>Create</Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            ) : undefined
          }
        >
          {tasks.length === 0 ? <EmptyState text="No tasks on this project." /> : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {TASK_STATUSES.map((s) => {
                const col = tasks.filter((t) => t.status === s);
                return (
                  <div key={s} className="rounded-md border border-border bg-muted/30 p-2">
                    <div className="flex items-center justify-between px-1 pb-2">
                      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{TASK_STATUS_LABELS[s]}</span>
                      <span className="rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{col.length}</span>
                    </div>
                    <div className="space-y-1.5">
                      {col.length === 0 && <div className="px-1 py-2 text-[10px] text-muted-foreground">No tasks</div>}
                      {col.map((t) => (
                        <div key={t.id} className="rounded-md border border-border bg-card p-2">
                          <div className="text-[12px] leading-snug">{t.title}</div>
                          <div className="mt-1.5 flex items-center justify-between gap-1">
                            {canManageTasks ? (
                              <Select value={t.assigned_to || "none"} onValueChange={(v) => assignTask(t, v)}>
                                <SelectTrigger className="h-6 text-[10px] w-24"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none" className="text-[12px]">Unassigned</SelectItem>
                                  {(members.filter((m) => m.user_id !== t.assigned_to).map((m) => m.user_id)).map((uid) => (
                                    <SelectItem key={uid} value={uid} className="text-[12px]">{nameOf(uid)}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            ) : (
                              <span className="text-[10px] text-muted-foreground truncate">{nameOf(t.assigned_to)}</span>
                            )}
                            <Chip tone={t.task_type ? "info" : "muted"}>{t.task_type ? TASK_TYPE_LABELS[t.task_type] : "Task"}</Chip>
                          </div>
                          {canManageTasks && s !== "done" && (
                            <Button size="sm" variant="ghost" className="mt-1.5 h-5 w-full text-[10px] text-muted-foreground" onClick={() => moveTask(t, s === "todo" ? "in_progress" : s === "in_progress" ? "done" : "in_progress")}>
                              {s === "todo" ? "Start" : s === "in_progress" ? "Complete" : "Reopen"}
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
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
        </TabsContent>

        <TabsContent value="issues" className="mt-4 space-y-4">
          <div className="grid grid-cols-3 gap-4">
            <div className="rounded-md border border-border bg-card p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Open</div>
              <div className="mt-1.5 text-[22px] font-medium leading-none text-destructive">{issues.filter((i) => i.status === "open").length}</div>
            </div>
            <div className="rounded-md border border-border bg-card p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">In Progress</div>
              <div className="mt-1.5 text-[22px] font-medium leading-none text-info">{issues.filter((i) => i.status === "in_progress").length}</div>
            </div>
            <div className="rounded-md border border-border bg-card p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Resolved</div>
              <div className="mt-1.5 text-[22px] font-medium leading-none text-success">{issues.filter((i) => i.status === "resolved").length}</div>
            </div>
          </div>

          <SectionCard
            title="Reported Issues"
            action={
              <Dialog open={issueOpen} onOpenChange={setIssueOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="h-6 text-[11px] gap-1">
                    <Bug className="h-3 w-3" /> Report Issue
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle className="text-[14px]">Report an issue</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-3">
                    <Input placeholder="Issue title" value={issueTitle} onChange={(e) => setIssueTitle(e.target.value)} className="h-8 text-[12px]" />
                    <Textarea placeholder="Description" value={issueDesc} onChange={(e) => setIssueDesc(e.target.value)} className="min-h-[80px] text-[12px]" />
                    <div className="grid grid-cols-2 gap-3">
                      <Select value={issueSeverity} onValueChange={setIssueSeverity}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {Object.entries(SEVERITY_LABELS).map(([k, v]) => (
                            <SelectItem key={k} value={k} className="text-[12px]">{v}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select value={issueAssignee} onValueChange={setIssueAssignee}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="Assign to" /></SelectTrigger>
                        <SelectContent>
                          {people.map((p) => (
                            <SelectItem key={p.user_id} value={p.user_id} className="text-[12px]">{p.full_name || "Unnamed"}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button size="sm" className="h-7 text-[12px]" onClick={reportIssue}>Report</Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            }
          >
            {issues.length === 0 ? <EmptyState text="No issues reported for this project." /> : (
              <div className="space-y-1">
                {issues.map((issue) => (
                  <div key={issue.id} className="flex items-center justify-between gap-3 rounded px-2 py-2 hover:bg-muted">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[12px] font-medium truncate">{issue.title}</span>
                        <Chip tone={SEVERITY_TONES[issue.severity]}>{SEVERITY_LABELS[issue.severity]}</Chip>
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[10px] text-muted-foreground">
                        <span>{ISSUE_STATUS_LABELS[issue.status]}</span>
                        <span>·</span>
                        <span>{nameOf(issue.assignee_id)}</span>
                        <span>·</span>
                        <span>raised by {nameOf(issue.raised_by)}</span>
                      </div>
                    </div>
                    {issue.status !== "resolved" ? (
                      <Button size="sm" variant="ghost" className="h-6 text-[11px] gap-1 text-success" onClick={() => resolveIssue(issue.id)}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Resolve
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" className="h-6 text-[11px] text-muted-foreground" onClick={() => reopenIssue(issue.id)}>
                        Reopen
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}

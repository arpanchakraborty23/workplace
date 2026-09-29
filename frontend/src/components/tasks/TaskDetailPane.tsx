import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Plus, Paperclip, MessageSquare, Trash2, Code2, Download, Eye, Circle, CheckCircle2, Send, ListChecks, Clock } from "lucide-react";
import { AvatarStack, PriorityBadge } from "./primitives";
import { TASK_STATUSES, TASK_STATUS_LABELS, PRIORITIES, PRIORITY_LABELS, todayISO, TASK_TYPES, TASK_TYPE_LABELS } from "@/hooks/use-workplace";
import { FilePreview } from "@/components/FilePreview";
import type { Tables } from "@/lib/db-types";
import type { Task, TaskBundle, ChecklistItem, TaskUpdate, TaskCodeSnippet } from "./types";
import { cn } from "@/lib/utils";

export interface TaskDetailCallbacks {
  onClose: () => void;
  onUpdate: (taskId: string, patch: Partial<Task>) => void;
  onToggleChecklist: (item: ChecklistItem, done: boolean) => void;
  onAddChecklist: (taskId: string, title: string) => void;
  onDeleteChecklist: (itemId: string) => void;
  onAddComment: (taskId: string, note: string) => void;
  onDeleteTask: (taskId: string) => void;
  onAddUpdate: (taskId: string, update: Partial<TaskUpdate>) => void;
  onAddCodeSnippet: (taskId: string, snippet: Partial<TaskCodeSnippet>) => void;
  onAddFile?: (taskId: string, file: File) => void;
  onDownloadFile?: (file: Tables<"workplace_files">) => void;
  onLogTime?: (taskId: string) => void;
}

export function TaskDetailPane({
  task,
  bundle,
  people,
  canEdit,
  callbacks,
}: {
  task: Task | null;
  bundle: TaskBundle;
  people: { user_id: string; full_name?: string | null }[];
  canEdit: boolean;
  callbacks: TaskDetailCallbacks;
}) {
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [checkTitle, setCheckTitle] = useState("");
  const [comment, setComment] = useState("");
  
  const [snippetTitle, setSnippetTitle] = useState("");
  const [snippetLang, setSnippetLang] = useState("text");
  const [snippetCode, setSnippetCode] = useState("");
  
  const [editingTitle, setEditingTitle] = useState(false);
  const [previewFile, setPreviewFile] = useState<Tables<"workplace_files"> | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    if (task) {
      setTitle(task.title);
      setDesc(task.description || "");
    }
  }, [task]);

  if (!task) return null;

  const items = bundle.checklistByTask[task.id] || [];
  const files = bundle.filesByTask[task.id] || [];
  const comments = bundle.commentsByTask[task.id] || [];
  const doneCount = items.filter((i) => i.done).length;
  const pct = items.length === 0 ? 0 : Math.round((doneCount / items.length) * 100);
  const done = task.status === "completed";

  return (
    <Dialog open={!!task} onOpenChange={(o) => !o && callbacks.onClose()}>
      <DialogContent className="max-w-[950px] w-full p-0 gap-0 overflow-hidden bg-background/95 backdrop-blur-sm shadow-2xl rounded-xl border-border/60">
        <DialogDescription className="sr-only">Task details and chat</DialogDescription>
        
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_320px] h-[85vh] max-h-[800px]">
          {/* LEFT COLUMN - Task Details */}
          <div className="flex flex-col h-full border-r border-border/50 overflow-hidden">
            {/* Header section */}
            <DialogHeader className="px-6 pt-6 pb-4 space-y-4 text-left">
              <div className="flex items-start gap-3">
                <button
                  onClick={() => callbacks.onUpdate(task.id, { status: done ? "in_progress" : "completed" })}
                  className={cn(
                    "mt-1 flex-shrink-0 text-muted-foreground hover:text-primary transition-colors",
                    done && "text-primary"
                  )}
                >
                  {done ? <CheckCircle2 className="h-6 w-6" /> : <Circle className="h-6 w-6" />}
                </button>
                <div className="flex-1 min-w-0">
                  <DialogTitle asChild>
                    {editingTitle && canEdit ? (
                      <Input
                        autoFocus
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        onBlur={() => {
                          setEditingTitle(false);
                          if (title.trim() !== task.title) callbacks.onUpdate(task.id, { title: title.trim() });
                        }}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                        className="h-auto px-1 py-0.5 text-xl font-semibold border-border bg-background"
                      />
                    ) : (
                      <h2 
                        className={cn("text-xl font-semibold break-words", done && "text-muted-foreground line-through")}
                        onClick={() => canEdit && setEditingTitle(true)}
                      >
                        {task.title}
                      </h2>
                    )}
                  </DialogTitle>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5 px-2 py-1 bg-primary/10 text-primary rounded-md text-[11px] font-medium">
                      <div className="h-2 w-2 rounded-full bg-primary" />
                      {bundle.projectName(task.project_id)}
                    </div>
                    {task.task_type && (
                      <span className="px-2 py-1 bg-muted text-muted-foreground rounded-md text-[11px] font-medium">
                        {TASK_TYPE_LABELS[task.task_type] ?? task.task_type}
                      </span>
                    )}
                  </div>
                </div>
                {callbacks.onLogTime && (
                  <Button size="sm" variant="outline" className="h-8 text-[12px] gap-1.5 ml-2 mt-2" onClick={() => callbacks.onLogTime!(task.id)}>
                    <Clock className="h-3.5 w-3.5" /> Log time
                  </Button>
                )}
              </div>
            </DialogHeader>

            <Tabs defaultValue="details" className="flex flex-col flex-1 overflow-hidden">
              <div className="px-6 border-b border-border/40">
                <TabsList className="h-10 bg-transparent p-0 space-x-6">
                  <TabsTrigger 
                    value="details" 
                    className="h-full rounded-none border-b-2 border-transparent px-0 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                  >
                    Task details
                  </TabsTrigger>
                  <TabsTrigger 
                    value="attachments" 
                    className="h-full rounded-none border-b-2 border-transparent px-0 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                  >
                    <span className="flex items-center gap-1.5">
                      Attachments {files.length > 0 && <span className="text-[10px] text-muted-foreground">({files.length})</span>}
                    </span>
                  </TabsTrigger>
                  <TabsTrigger 
                    value="checklist" 
                    className="h-full rounded-none border-b-2 border-transparent px-0 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                  >
                    <span className="flex items-center gap-1.5">
                      Checklist {items.length > 0 && <span className="text-[10px] text-muted-foreground">({doneCount}/{items.length})</span>}
                    </span>
                  </TabsTrigger>
                  <TabsTrigger 
                    value="code" 
                    className="h-full rounded-none border-b-2 border-transparent px-0 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                  >
                    Code
                  </TabsTrigger>
                </TabsList>
              </div>

              {/* TABS CONTENT */}
              <div className="flex-1 overflow-y-auto px-6 py-4">
                
                {/* Details Tab */}
                <TabsContent value="details" className="m-0 space-y-6">
                  <div className="grid grid-cols-2 gap-4 bg-muted/20 p-4 rounded-lg border border-border/40">
                    <Field label="Status">
                      <Select value={task.status} onValueChange={(v) => callbacks.onUpdate(task.id, { status: v })} disabled={!canEdit}>
                        <SelectTrigger className="h-8 bg-background text-[12px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {TASK_STATUSES.map((s) => (
                            <SelectItem key={s} value={s} className="text-[12px]">{TASK_STATUS_LABELS[s]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    
                    <Field label="Priority">
                      <Select value={task.priority} onValueChange={(v) => callbacks.onUpdate(task.id, { priority: v })} disabled={!canEdit}>
                        <SelectTrigger className="h-8 bg-background text-[12px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PRIORITIES.map((p) => (
                            <SelectItem key={p} value={p} className="text-[12px]">{PRIORITY_LABELS[p]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field label="Due date">
                      <Input
                        type="date"
                        className="h-8 bg-background text-[12px]"
                        value={task.due_date || ""}
                        disabled={!canEdit}
                        min={todayISO()}
                        onChange={(e) => callbacks.onUpdate(task.id, { due_date: e.target.value || null })}
                      />
                    </Field>

                    <Field label="Assignee">
                      <div className="flex items-center gap-2 rounded-[6px] border border-border bg-background px-2 py-[3px]">
                        <AvatarStack ids={[task.assigned_to]} nameOf={bundle.nameOf} size={5} />
                        {canEdit && (
                          <Select
                            value={task.assigned_to || "none"}
                            onValueChange={(v) => callbacks.onUpdate(task.id, { assigned_to: v === "none" ? null : v })}
                          >
                            <SelectTrigger className="h-6 w-full border-0 bg-transparent px-1 text-[11px] text-muted-foreground shadow-none focus:ring-0">
                              <SelectValue placeholder="Assign" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none" className="text-[12px]">Unassigned</SelectItem>
                              {people.map((p) => (
                                <SelectItem key={p.user_id} value={p.user_id} className="text-[12px]">
                                  {p.full_name || "Unnamed"}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </div>
                    </Field>
                  </div>

                  <div>
                    <Label>Notes</Label>
                    <Textarea
                      className="mt-1 min-h-[140px] text-[13px] bg-transparent resize-none leading-relaxed"
                      placeholder="Add detailed notes here..."
                      value={desc}
                      disabled={!canEdit}
                      onChange={(e) => setDesc(e.target.value)}
                      onBlur={() => desc !== task.description && callbacks.onUpdate(task.id, { description: desc })}
                    />
                  </div>
                </TabsContent>

                {/* Attachments Tab */}
                <TabsContent value="attachments" className="m-0 space-y-4">
                  {canEdit && (
                    <label className="inline-flex cursor-pointer items-center gap-2 px-4 py-2 border border-dashed border-border rounded-lg text-[12px] text-muted-foreground hover:bg-muted/40 hover:text-foreground transition-colors w-full justify-center">
                      <Plus className="h-4 w-4" /> Add attachment
                      <input
                        type="file"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) callbacks.onAddFile?.(task.id, file);
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>
                  )}
                  {files.length > 0 ? (
                    <div className="space-y-2">
                      {files.map((f) => (
                        <div key={f.id} className="group flex items-center gap-3 rounded-lg border border-border bg-card p-3 shadow-sm hover:border-primary/50 transition-colors">
                          <div className="h-10 w-10 shrink-0 rounded bg-primary/10 flex items-center justify-center text-primary">
                            <Paperclip className="h-5 w-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-medium">{f.file_name}</p>
                            <p className="text-[11px] text-muted-foreground">{(f.file_size / 1024).toFixed(0)} KB</p>
                          </div>
                          <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-primary" onClick={() => { setPreviewFile(f); setPreviewOpen(true); }} title="Preview">
                              <Eye className="h-4 w-4" />
                            </Button>
                            {callbacks.onDownloadFile && (
                              <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-primary" onClick={() => callbacks.onDownloadFile?.(f)} title="Download">
                                <Download className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-8 text-muted-foreground text-[13px]">No attachments yet.</div>
                  )}
                </TabsContent>

                {/* Checklist Tab */}
                <TabsContent value="checklist" className="m-0 space-y-4">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Progress</span>
                    <span>{pct}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-[hsl(var(--success))] transition-all duration-300" style={{ width: `${pct}%` }} />
                  </div>
                  
                  {items.length > 0 && (
                    <div className="space-y-1 mt-4">
                      {items.map((item) => (
                        <div key={item.id} className="group flex items-center gap-3 rounded-md px-2 py-2 hover:bg-muted/40 transition-colors">
                          <Checkbox
                            checked={item.done}
                            disabled={!canEdit}
                            onCheckedChange={(on) => callbacks.onToggleChecklist(item, !!on)}
                            className="rounded-full data-[state=checked]:bg-[hsl(var(--success))] data-[state=checked]:border-[hsl(var(--success))]"
                          />
                          <span className={cn("flex-1 text-[13px]", item.done && "text-muted-foreground line-through")}>{item.title}</span>
                          {canEdit && (
                            <button
                              type="button"
                              className="text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100 transition-opacity"
                              onClick={() => callbacks.onDeleteChecklist(item.id)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {canEdit && (
                    <div className="mt-2 flex gap-2">
                      <Input
                        value={checkTitle}
                        placeholder="Add an item"
                        className="h-9 text-[13px]"
                        onChange={(e) => setCheckTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && checkTitle.trim()) {
                            callbacks.onAddChecklist(task.id, checkTitle.trim());
                            setCheckTitle("");
                          }
                        }}
                      />
                      <Button
                        variant="secondary"
                        className="h-9 px-3"
                        disabled={!checkTitle.trim()}
                        onClick={() => {
                          callbacks.onAddChecklist(task.id, checkTitle.trim());
                          setCheckTitle("");
                        }}
                      >
                        Add
                      </Button>
                    </div>
                  )}
                </TabsContent>

                {/* Code Tab */}
                <TabsContent value="code" className="m-0 space-y-4">
                  {canEdit && (
                    <div className="p-4 border border-border rounded-lg bg-muted/20">
                      <h3 className="text-[12px] font-medium mb-3">Add Code Snippet</h3>
                      <div className="space-y-3">
                        <Input
                          placeholder="Title (optional)"
                          value={snippetTitle}
                          onChange={(e) => setSnippetTitle(e.target.value)}
                          className="h-8 text-[12px]"
                        />
                        <Select value={snippetLang} onValueChange={(v) => setSnippetLang(v)}>
                          <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="javascript">JavaScript</SelectItem>
                            <SelectItem value="python">Python</SelectItem>
                            <SelectItem value="html">HTML</SelectItem>
                            <SelectItem value="css">CSS</SelectItem>
                            <SelectItem value="text">Text</SelectItem>
                          </SelectContent>
                        </Select>
                        <Textarea
                          placeholder="Paste code here..."
                          value={snippetCode}
                          onChange={(e) => setSnippetCode(e.target.value)}
                          className="min-h-[150px] text-[12px] font-mono resize-none"
                        />
                        <Button
                          size="sm"
                          disabled={!snippetCode.trim()}
                          onClick={() => {
                            callbacks.onAddCodeSnippet(task.id, {
                              title: snippetTitle,
                              language: snippetLang,
                              code: snippetCode,
                            });
                            setSnippetTitle("");
                            setSnippetCode("");
                            setSnippetLang("text");
                          }}
                        >
                          <Code2 className="h-3.5 w-3.5 mr-1.5" /> Save snippet
                        </Button>
                      </div>
                    </div>
                  )}
                  {/* Since Code snippets aren't fetched into the bundle in the provided code, they would normally list here. 
                      Assuming bundle.snippetsByTask exists or similar, we'd render them here. For now, this is a placeholder. */}
                </TabsContent>
                
              </div>
            </Tabs>
          </div>

          {/* RIGHT COLUMN - Chat / Comments */}
          <div className="flex flex-col h-full bg-muted/10">
            <div className="p-4 border-b border-border/50 font-medium text-[13px] flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-primary" /> Task chat
            </div>
            
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {comments.length === 0 ? (
                <div className="text-center text-[12px] text-muted-foreground py-8">
                  No comments yet. Start the conversation!
                </div>
              ) : (
                comments.map((c) => (
                  <div key={c.id} className="flex flex-col gap-1">
                    <div className="flex items-center gap-2 text-[11px]">
                      <AvatarStack ids={[c.user_id]} nameOf={bundle.nameOf} size={5} max={1} />
                      <span className="font-semibold text-foreground">{bundle.nameOf(c.user_id)}</span>
                      <span className="text-muted-foreground text-[10px]">{new Date(c.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div className="ml-7 bg-background border border-border/60 p-2.5 rounded-lg rounded-tl-none shadow-sm text-[12px] whitespace-pre-wrap">
                      {c.note}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="p-4 border-t border-border/50 bg-background">
              <div className="relative">
                <Textarea
                  value={comment}
                  placeholder="Type a message..."
                  className="min-h-[80px] text-[13px] resize-none pr-12 pb-10"
                  onChange={(e) => setComment(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && comment.trim()) {
                      e.preventDefault();
                      callbacks.onAddComment(task.id, comment.trim());
                      setComment("");
                    }
                  }}
                />
                <Button
                  size="icon"
                  className="absolute bottom-2 right-2 h-8 w-8 rounded-full"
                  disabled={!comment.trim()}
                  onClick={() => {
                    callbacks.onAddComment(task.id, comment.trim());
                    setComment("");
                  }}
                >
                  <Send className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
      <FilePreview file={previewFile} open={previewOpen} onOpenChange={setPreviewOpen} />
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="text-[10px] uppercase tracking-wider font-medium text-muted-foreground">{children}</div>;
}
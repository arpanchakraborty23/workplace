import { useEffect, useMemo, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Plus, Paperclip, MessageSquare, Trash2, Code2, Download, Eye } from "lucide-react";
import { AvatarStack, PriorityBadge } from "./primitives";
import { TASK_STATUSES, TASK_STATUS_LABELS, PRIORITIES, PRIORITY_LABELS, todayISO, TASK_TYPES, TASK_TYPE_LABELS } from "@/hooks/use-workplace";
import { FilePreview } from "@/components/FilePreview";
import type { Tables } from "@/lib/db-types";
import type { Task, TaskBundle, ChecklistItem, TaskUpdate, TaskCodeSnippet } from "./types";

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
  const [updateNote, setUpdateNote] = useState("");
  const [updateCode, setUpdateCode] = useState("");
  const [updateLang, setUpdateLang] = useState("text");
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
  }, [task?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo(() => (task ? bundle.checklistByTask[task.id] || [] : []), [task, bundle.checklistByTask]);
  const doneCount = items.filter((i) => i.done).length;
  const pct = items.length ? Math.round((doneCount / items.length) * 100) : 0;
  const comments = task ? bundle.commentsByTask[task.id] || [] : [];
  const files = task ? bundle.filesByTask[task.id] || [] : [];

  if (!task) return null;

  const commitTitle = () => {
    if (title.trim() && title.trim() !== task.title) callbacks.onUpdate(task.id, { title: title.trim() });
    setEditingTitle(false);
  };

  // Get assignee names for this task
  const assigneeNames = useMemo(() => {
    if (!task) return [];
    const assignees = bundle.tasks.find((t) => t.id === task.id)?.assignees || [];
    return assignees.map((a) => bundle.nameOf(a.user_id) || "Unknown");
  }, [task.id, bundle.tasks, bundle.nameOf]);

  const commitUpdate = () => {
    callbacks.onUpdate(task.id, {
      status: task.status,
      priority: task.priority,
      task_type: task.task_type,
      due_date: task.due_date,
      description: desc,
    });
  };

  return (
    <Sheet open={!!task} onOpenChange={(open) => !open && callbacks.onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-[60%] lg:max-w-[50%]">
        <SheetHeader className="border-b border-border px-4 py-3">
          <SheetTitle className="text-[15px]">
            {editingTitle ? (
              <Input
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => e.key === "Enter" && commitTitle()}
                className="h-8 text-[13px] font-medium"
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTitle(task.title);
                  setEditingTitle(true);
                }}
                className={`text-left ${task.status === "completed" ? "text-muted-foreground line-through" : ""}`}
                title={canEdit ? "Click to rename" : undefined}
              >
                {task.title}
              </button>
            )}
          </SheetTitle>
          <div className="flex items-center gap-2">
            <PriorityBadge priority={task.priority} />
            <span className="text-[10px] text-muted-foreground">
              {task.task_type ? TASK_TYPE_LABELS[task.task_type] ?? task.task_type : "Task"} Â· {bundle.projectName(task.project_id)}
            </span>
          </div>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
          {/* Description */}
          <div>
            <Label>Description</Label>
            <Textarea
              className="mt-1 min-h-[90px] text-[12px]"
              placeholder="Add a descriptionâ€¦"
              value={desc}
              disabled={!canEdit}
              onChange={(e) => setDesc(e.target.value)}
              onBlur={() => desc !== task.description && callbacks.onUpdate(task.id, { description: desc })}
            />
          </div>

          {/* Status / progress */}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status">
              <Select value={task.status} onValueChange={(v) => callbacks.onUpdate(task.id, { status: v })} disabled={!canEdit}>
                <SelectTrigger className="h-8 text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_STATUSES.map((s) => (
                    <SelectItem key={s} value={s} className="text-[12px]">
                      {TASK_STATUS_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={task.priority} onValueChange={(v) => callbacks.onUpdate(task.id, { priority: v })} disabled={!canEdit}>
                <SelectTrigger className="h-8 text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p} className="text-[12px]">
                      {PRIORITY_LABELS[p]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Category">
              <Select
                value={task.task_type || "engineering"}
                onValueChange={(v) => callbacks.onUpdate(task.id, { task_type: v })}
                disabled={!canEdit}
              >
                <SelectTrigger className="h-8 text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_TYPES.map((t) => (
                    <SelectItem key={t} value={t} className="text-[12px]">
                      {TASK_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Due date">
              <Input
                type="date"
                className="h-8 text-[12px]"
                value={task.due_date || ""}
                disabled={!canEdit}
                min={todayISO()}
                onChange={(e) => callbacks.onUpdate(task.id, { due_date: e.target.value || null })}
              />
            </Field>
          </div>

          {/* Assignee */}
          <div>
            <Label>Assignee</Label>
            <div className="mt-1 flex items-center gap-2 rounded-[6px] border border-border px-2 py-1.5">
              <AvatarStack ids={[task.assigned_to]} nameOf={bundle.nameOf} />
              {canEdit && (
                <Select
                  value={task.assigned_to || "none"}
                  onValueChange={(v) => callbacks.onUpdate(task.id, { assigned_to: v === "none" ? null : v })}
                >
                  <SelectTrigger className="h-6 w-auto border-0 bg-transparent text-[11px] text-muted-foreground shadow-none">
                    <SelectValue placeholder="Assign" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none" className="text-[12px]">
                      Unassigned
                    </SelectItem>
                    {people.map((p) => (
                      <SelectItem key={p.user_id} value={p.user_id} className="text-[12px]">
                        {p.full_name || "Unnamed"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>

          {/* Checklist */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <Label>Checklist</Label>
              <span className="text-[10px] text-muted-foreground">
                {pct}% Â· {doneCount}/{items.length}
              </span>
            </div>
            <div className="mb-2 h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-[hsl(var(--success))]" style={{ width: `${pct}%` }} />
            </div>
            {items.length > 0 && (
              <div className="space-y-1">
                {items.map((item) => (
                  <div key={item.id} className="group flex items-center gap-2 rounded-[6px] border border-border px-2 py-1.5 hover:bg-muted/40">
                    <Checkbox
                      checked={item.done}
                      disabled={!canEdit}
                      onCheckedChange={(on) => callbacks.onToggleChecklist(item, !!on)}
                    />
                    <span className={`flex-1 text-[12px] ${item.done ? "text-muted-foreground line-through" : ""}`}>{item.title}</span>
                    {canEdit && (
                      <button
                        type="button"
                        className="text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                        onClick={() => callbacks.onDeleteChecklist(item.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {canEdit && (
              <div className="mt-1.5 flex gap-2">
                <Input
                  value={checkTitle}
                  placeholder="Add an itemâ€¦"
                  className="h-8 text-[12px]"
                  onChange={(e) => setCheckTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && checkTitle.trim()) {
                      callbacks.onAddChecklist(task.id, checkTitle.trim());
                      setCheckTitle("");
                    }
                  }}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 w-8 p-0"
                  disabled={!checkTitle.trim()}
                  onClick={() => {
                    callbacks.onAddChecklist(task.id, checkTitle.trim());
                    setCheckTitle("");
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </div>

          {/* Attachments */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <Label>Attachments</Label>
              {canEdit && (
                <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] text-primary hover:underline">
                  <Paperclip className="h-3 w-3" /> Attach file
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
            </div>
            {files.length > 0 ? (
              <div className="space-y-1">
                {files.map((f) => (
                  <div key={f.id} className="flex items-center gap-2 rounded-[6px] border border-border px-2 py-1.5 text-[12px]">
                    <Paperclip className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{f.file_name}</span>
                    <span className="text-[10px] text-muted-foreground">{(f.file_size / 1024).toFixed(0)} KB</span>
                    <button type="button" className="text-muted-foreground hover:text-primary" onClick={() => { setPreviewFile(f); setPreviewOpen(true); }} title="View in app">
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                    {callbacks.onDownloadFile && (
                      <button type="button" className="text-muted-foreground hover:text-primary" onClick={() => callbacks.onDownloadFile?.(f)} title="Download">
                        <Download className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[10px] text-muted-foreground">No attachments yet.</p>
            )}
          </div>

          {/* Comments */}
          <div>
            <Label>
              Comments
              <span className="ml-1 text-[10px] text-muted-foreground">({comments.length})</span>
            </Label>
            {comments.length > 0 && (
              <div className="mt-1.5 space-y-2">
                {comments.map((c) => (
                  <div key={c.id} className="rounded-[6px] border border-border p-2">
                    <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                      <AvatarStack ids={[c.user_id]} nameOf={bundle.nameOf} size={5} max={1} />
                      <span className="font-medium text-foreground">{bundle.nameOf(c.user_id)}</span>
                      <span className="ml-auto">{new Date(c.created_at).toLocaleString()}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[11px]">{c.note}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-1.5 flex gap-2">
              <Input
                value={comment}
                placeholder="Write a commentâ€¦"
                className="h-8 text-[12px]"
                onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && comment.trim()) {
                    callbacks.onAddComment(task.id, comment.trim());
                    setComment("");
                  }
                }}
              />
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1 text-[11px]"
                disabled={!comment.trim()}
                onClick={() => {
                  callbacks.onAddComment(task.id, comment.trim());
                  setComment("");
                }}
              >
                <MessageSquare className="h-3.5 w-3.5" /> Add
              </Button>
            </div>
          </div>

          {/* Updates */}
          {canEdit && (
            <div className="mt-4 p-3 border border-border rounded-lg bg-muted/20">
              <h3 className="text-[11px] uppercase tracking-wide text-muted-foreground mb-3">Updates</h3>
              <div className="space-y-3">
                {/* Recent updates would be loaded from bundle */}
                <div className="p-2 border rounded bg-muted/30">
                  <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                    <span className="text-[11px] font-medium">Add update</span>
                  </div>
                  <Textarea
                    placeholder="What did you work on today?"
                    value={updateNote}
                    onChange={(e) => setUpdateNote(e.target.value)}
                    className="mt-1 w-full text-[11px] h-24 resize-none"
                    rows={3}
                  />
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <Select value={updateLang} onValueChange={(v) => setUpdateLang(v)}>
                      <SelectTrigger className="h-6 text-[10px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="text">Text</SelectItem>
                        <SelectItem value="javascript">JavaScript</SelectItem>
                        <SelectItem value="python">Python</SelectItem>
                        <SelectItem value="html">HTML</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 gap-1 text-[10px]"
                      onClick={() => {
                        if (updateNote.trim()) {
                          callbacks.onAddUpdate(task.id, {
                            note: updateNote,
                            code_snippet: updateCode,
                            code_language: updateLang,
                          });
                          setUpdateNote("");
                          setUpdateCode("");
                          setUpdateLang("text");
                        }
                      }}
                    >
                      <MessageSquare className="h-3 w-3" /> Post
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Code Snippets */}
          {canEdit && (
            <div className="mt-4 p-3 border border-border rounded-lg bg-muted/20">
              <h3 className="text-[11px] uppercase tracking-wide text-muted-foreground mb-3">Code Snippets</h3>
              <div className="space-y-3">
                <Textarea
                  placeholder="Code snippet title (optional)"
                  value={snippetTitle}
                  onChange={(e) => setSnippetTitle(e.target.value)}
                  className="mt-1 w-full text-[11px] h-24 resize-none"
                  rows={1}
                />
                <Select value={snippetLang} onValueChange={(v) => setSnippetLang(v)}>
                  <SelectTrigger className="h-6 text-[10px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="javascript">JavaScript</SelectItem>
                    <SelectItem value="python">Python</SelectItem>
                    <SelectItem value="html">HTML</SelectItem>
                    <SelectItem value="css">CSS</SelectItem>
                  </SelectContent>
                </Select>
                <Textarea
                  placeholder="Enter code..."
                  value={snippetCode}
                  onChange={(e) => setSnippetCode(e.target.value)}
                  className="mt-1 w-full text-[11px] h-48 resize-none"
                  rows={4}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 gap-1 text-[10px]"
                  onClick={() => {
                    if (snippetTitle.trim() || snippetCode.trim()) {
                      callbacks.onAddCodeSnippet(task.id, {
                        title: snippetTitle,
                        language: snippetLang,
                        code: snippetCode,
                      });
                      setSnippetTitle("");
                      setSnippetCode("");
                      setSnippetLang("text");
                    }
                  }}
                >
                  <Code2 className="h-3 w-3" /> Add
                </Button>
              </div>
            </div>
          )}
        </div>

        {canEdit && (
          <div className="flex items-center justify-between border-t border-border px-4 py-2.5">
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-[11px] text-destructive" onClick={() => callbacks.onDeleteTask(task.id)}>
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[11px]"
              onClick={() => callbacks.onUpdate(task.id, { status: task.status === "completed" ? "todo" : "completed" })}
            >
              {task.status === "done" ? "Reopen" : "Mark complete"}
            </Button>
          </div>
        )}
      </SheetContent>
      <FilePreview file={previewFile} open={previewOpen} onOpenChange={setPreviewOpen} />
    </Sheet>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <Label>{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{children}</div>;
}
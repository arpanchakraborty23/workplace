import { useEffect, useMemo, useRef, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Plus, Paperclip, MessageSquare, Trash2, X, Bug } from "lucide-react";
import { AvatarStack, PriorityBadge } from "./primitives";
import { TASK_STATUSES, TASK_STATUS_LABELS, PRIORITIES, PRIORITY_LABELS, todayISO, TASK_TYPES, TASK_TYPE_LABELS } from "@/hooks/use-workplace";
import { taskAssigneeIds, type Task, type TaskBundle, type ChecklistItem } from "./types";

export interface TaskDetailCallbacks {
  onClose: () => void;
  onUpdate: (taskId: string, patch: Partial<Task>) => void;
  onToggleChecklist: (item: ChecklistItem, done: boolean) => void;
  onAddChecklist: (taskId: string, title: string) => void;
  onDeleteChecklist: (itemId: string) => void;
  /** Post a comment, optionally uploading attached files linked to that comment. */
  onAddComment: (taskId: string, note: string, files?: File[]) => void;
  /** Upload files straight onto the task (no comment). */
  onAttachFiles: (taskId: string, files: File[]) => void;
  onDeleteTask: (taskId: string) => void;
}

export function TaskDetailPane({
  task,
  bundle,
  people,
  canManage,
  canWork,
  callbacks,
}: {
  task: Task | null;
  bundle: TaskBundle;
  people: { user_id: string; full_name?: string | null }[];
  /** Manager / team lead — may edit assignees, priority, category, description, delete. */
  canManage: boolean;
  /** Assigned employee or manager — may update status (incl. bug), checklist, comments & files. */
  canWork: boolean;
  callbacks: TaskDetailCallbacks;
}) {
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [checkTitle, setCheckTitle] = useState("");
  const [comment, setComment] = useState("");
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [editingTitle, setEditingTitle] = useState(false);
  const [assigneePickerOpen, setAssigneePickerOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const commentFileRef = useRef<HTMLInputElement>(null);
  const taskFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (task) {
      setTitle(task.title);
      setDesc(task.description || "");
      setPendingFiles([]);
    }
  }, [task?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo(() => (task ? bundle.checklistByTask[task.id] || [] : []), [task, bundle.checklistByTask]);
  const doneCount = items.filter((i) => i.done).length;
  const pct = items.length ? Math.round((doneCount / items.length) * 100) : 0;
  const comments = task ? bundle.commentsByTask[task.id] || [] : [];
  const allFiles = task ? bundle.filesByTask[task.id] || [] : [];
  const taskOnlyFiles = allFiles.filter((f) => !f.comment_id);

  if (!task) return null;

  const assigneeIds = taskAssigneeIds(task);

  const commitTitle = () => {
    if (!canManage) return setEditingTitle(false);
    if (title.trim() && title.trim() !== task.title) callbacks.onUpdate(task.id, { title: title.trim() });
    setEditingTitle(false);
  };

  const toggleAssignee = (userId: string) => {
    const next = assigneeIds.includes(userId)
      ? assigneeIds.filter((id) => id !== userId)
      : [...assigneeIds, userId];
    // keep legacy column in sync (first assignee) so existing filters keep working
    callbacks.onUpdate(task.id, { assignees: next, assigned_to: next[0] ?? null });
  };

  const submitComment = () => {
    const hasContent = comment.trim() || pendingFiles.length > 0;
    if (!hasContent) return;
    callbacks.onAddComment(task.id, comment.trim(), pendingFiles.length ? pendingFiles : undefined);
    setComment("");
    setPendingFiles([]);
  };

  const addPendingFiles = (list: FileList | null) => {
    if (!list?.length) return;
    setPendingFiles((prev) => [...prev, ...Array.from(list)]);
  };

  const attachTaskFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    setUploading(true);
    try {
      await callbacks.onAttachFiles(task.id, Array.from(list));
    } finally {
      setUploading(false);
      if (taskFileRef.current) taskFileRef.current.value = "";
    }
  };

  return (
    <Sheet open={!!task} onOpenChange={(open) => !open && callbacks.onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:w-[55vw] sm:max-w-none sm:min-w-[520px]">
        <SheetHeader className="border-b border-border px-4 py-3">
          <SheetTitle className="text-[15px]">
            {editingTitle && canManage ? (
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
                  if (!canManage) return;
                  setTitle(task.title);
                  setEditingTitle(true);
                }}
                className={`text-left ${task.status === "done" ? "text-muted-foreground line-through" : ""}`}
                title={canManage ? "Click to rename" : undefined}
              >
                {task.title}
              </button>
            )}
          </SheetTitle>
          <div className="flex items-center gap-2">
            <PriorityBadge priority={task.priority} />
            {task.status === "bug" && (
              <span className="inline-flex items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                <Bug className="h-2.5 w-2.5" /> Needs fix
              </span>
            )}
            <span className="text-[10px] text-muted-foreground">
              {task.task_type ? TASK_TYPE_LABELS[task.task_type] ?? task.task_type : "Task"} · {bundle.projectName(task.project_id)}
            </span>
          </div>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
          {/* Progress overview */}
          {items.length > 0 && (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Progress</span>
                <span className="text-[10px] font-medium">{pct}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-[hsl(var(--success))]" style={{ width: `${pct}%`, transition: "width .25s ease" }} />
              </div>
            </div>
          )}

          {/* Description — read-only for employees */}
          <div>
            <Label>Description {canManage ? "" : "(read-only)"}</Label>
            {canManage ? (
              <Textarea
                className="mt-1 min-h-[90px] text-[12px]"
                placeholder="Add a description…"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                onBlur={() => desc !== task.description && callbacks.onUpdate(task.id, { description: desc })}
              />
            ) : (
              <p className="mt-1 whitespace-pre-wrap rounded-md border border-border bg-muted/30 px-3 py-2 text-[12px] text-muted-foreground">
                {task.description || "No description provided."}
              </p>
            )}
          </div>

          {/* Status / progress — status editable by workers; priority/category manager-only */}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status">
              <Select value={task.status} onValueChange={(v) => callbacks.onUpdate(task.id, { status: v })} disabled={!canWork}>
                <SelectTrigger className="h-8 text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_STATUSES.map((s) => (
                    <SelectItem key={s} value={s} className="text-[12px]">
                      <span className={s === "bug" ? "inline-flex items-center gap-1.5 text-destructive" : ""}>
                        {s === "bug" && <Bug className="h-3 w-3" />}
                        {TASK_STATUS_LABELS[s]}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={`Priority${canManage ? "" : " (lead only)"}`}>
              <Select value={task.priority} onValueChange={(v) => callbacks.onUpdate(task.id, { priority: v })} disabled={!canManage}>
                <SelectTrigger className="h-8 text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {PRIORITY_LABELS[p]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={`Category${canManage ? "" : " (lead only)"}`}>
              <Select
                value={task.task_type || "engineering"}
                onValueChange={(v) => callbacks.onUpdate(task.id, { task_type: v })}
                disabled={!canManage}
              >
                <SelectTrigger className="h-8 text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {TASK_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={`Due date${canManage ? "" : " (lead only)"}`}>
              <Input
                type="date"
                className="h-8 text-[12px]"
                value={task.due_date || ""}
                disabled={!canManage}
                min={todayISO()}
                onChange={(e) => callbacks.onUpdate(task.id, { due_date: e.target.value || null })}
              />
            </Field>
          </div>

          {/* Assignees — multi-select for managers, view-only otherwise */}
          <div>
            <div className="flex items-center justify-between">
              <Label>Assignees {assigneeIds.length > 1 ? `(${assigneeIds.length})` : ""}</Label>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setAssigneePickerOpen((o) => !o)}
                  className="text-[11px] text-primary hover:underline"
                >
                  {assigneePickerOpen ? "Done" : "Edit"}
                </button>
              )}
            </div>
            <div className="mt-1 flex items-center gap-2 rounded-[6px] border border-border px-2 py-1.5">
              <AvatarStack ids={assigneeIds} nameOf={bundle.nameOf} max={6} />
              <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                {assigneeIds.length === 0
                  ? "Unassigned"
                  : assigneeIds.map((id) => bundle.nameOf(id)).join(", ")}
              </span>
            </div>
            {canManage && assigneePickerOpen && (
              <div className="mt-1.5 max-h-44 space-y-0.5 overflow-y-auto rounded-[6px] border border-border p-1.5">
                {people.map((p) => (
                  <label
                    key={p.user_id}
                    className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-muted/60"
                  >
                    <Checkbox checked={assigneeIds.includes(p.user_id)} onCheckedChange={() => toggleAssignee(p.user_id)} />
                    <AvatarStack ids={[p.user_id]} nameOf={bundle.nameOf} size={5} max={1} />
                    <span className="text-[12px]">{p.full_name || "Unnamed"}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Checklist */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <Label>Checklist</Label>
              <span className="text-[10px] text-muted-foreground">
                {pct}% · {doneCount}/{items.length}
              </span>
            </div>
            {items.length > 0 && (
              <div className="space-y-1">
                {items.map((item) => (
                  <div key={item.id} className="group flex items-center gap-2 rounded-[6px] border border-border px-2 py-1.5 hover:bg-muted/40">
                    <Checkbox
                      checked={item.done}
                      disabled={!canWork}
                      onCheckedChange={(on) => callbacks.onToggleChecklist(item, !!on)}
                    />
                    <span className={`flex-1 text-[12px] ${item.done ? "text-muted-foreground line-through" : ""}`}>{item.title}</span>
                    {canManage && (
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
            {(canWork || canManage) && (
              <div className="mt-1.5 flex gap-2">
                <Input
                  value={checkTitle}
                  placeholder="Add an item…"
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

          {/* Attachments (task-level) */}
          <div>
            <div className="flex items-center justify-between">
              <Label>Attachments ({taskOnlyFiles.length})</Label>
              {canWork && (
                <>
                  <input ref={taskFileRef} type="file" multiple className="hidden" onChange={(e) => attachTaskFiles(e.target.files)} />
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline disabled:opacity-50"
                    disabled={uploading}
                    onClick={() => taskFileRef.current?.click()}
                  >
                    <Paperclip className="h-3 w-3" /> {uploading ? "Uploading…" : "Attach code / docs"}
                  </button>
                </>
              )}
            </div>
            {taskOnlyFiles.length > 0 ? (
              <div className="mt-1 space-y-1">
                {taskOnlyFiles.map((f) => (
                  <div key={f.id} className="flex items-center gap-2 rounded-[6px] border border-border px-2 py-1.5 text-[12px]">
                    <Paperclip className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{f.file_name}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{(f.file_size / 1024).toFixed(0)} KB · {bundle.nameOf(f.uploaded_by)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {canWork ? "No files yet — attach project code, screenshots or docs." : "No files attached."}
              </p>
            )}
          </div>

          {/* Comments — with per-comment attachments */}
          <div>
            <Label>
              Updates & Discussion
              <span className="ml-1 text-[10px] text-muted-foreground">({comments.length})</span>
            </Label>
            {comments.length > 0 && (
              <div className="mt-1.5 space-y-2">
                {comments.map((c) => {
                  const cFiles = allFiles.filter((f) => f.comment_id === c.id);
                  return (
                    <div key={c.id} className="rounded-[6px] border border-border p-2">
                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                        <AvatarStack ids={[c.user_id]} nameOf={bundle.nameOf} size={5} max={1} />
                        <span className="font-medium text-foreground">{bundle.nameOf(c.user_id)}</span>
                        <span className="ml-auto">{new Date(c.created_at).toLocaleString()}</span>
                      </div>
                      {c.note && <p className="mt-1 whitespace-pre-wrap text-[11px]">{c.note}</p>}
                      {cFiles.length > 0 && (
                        <div className="mt-1.5 space-y-1">
                          {cFiles.map((f) => (
                            <div key={f.id} className="flex items-center gap-1.5 rounded bg-muted/50 px-1.5 py-1 text-[10px]">
                              <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
                              <span className="min-w-0 flex-1 truncate">{f.file_name}</span>
                              <span className="shrink-0 text-muted-foreground">{(f.file_size / 1024).toFixed(0)} KB</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {canWork && (
              <>
                {pendingFiles.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {pendingFiles.map((f, i) => (
                      <span key={`${f.name}-${i}`} className="inline-flex max-w-full items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        <Paperclip className="h-2.5 w-2.5 shrink-0" />
                        <span className="max-w-[160px] truncate">{f.name}</span>
                        <button type="button" onClick={() => setPendingFiles((prev) => prev.filter((_, j) => j !== i))} className="text-muted-foreground hover:text-destructive">
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="mt-1.5 flex gap-2">
                  <Input
                    value={comment}
                    placeholder="Report progress, a bug you found…"
                    className="h-8 text-[12px]"
                    onChange={(e) => setComment(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && submitComment()}
                  />
                  <input ref={commentFileRef} type="file" multiple className="hidden" onChange={(e) => { addPendingFiles(e.target.files); if (commentFileRef.current) commentFileRef.current.value = ""; }} />
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 w-8 shrink-0 p-0"
                    title="Attach file / code"
                    onClick={() => commentFileRef.current?.click()}
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-[11px]"
                    disabled={!comment.trim() && pendingFiles.length === 0}
                    onClick={submitComment}
                  >
                    <MessageSquare className="h-3.5 w-3.5" /> Add
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>

        {canWork && (
          <div className="flex items-center justify-between border-t border-border px-4 py-2.5">
            {canManage ? (
              <Button size="sm" variant="ghost" className="h-7 gap-1 text-[11px] text-destructive" onClick={() => callbacks.onDeleteTask(task.id)}>
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
            ) : (
              <span className="text-[10px] text-muted-foreground">Progress updates only — lead manages settings</span>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[11px]"
              onClick={() => callbacks.onUpdate(task.id, { status: task.status === "done" ? "todo" : "done" })}
            >
              {task.status === "done" ? "Reopen" : "Mark complete"}
            </Button>
          </div>
        )}
      </SheetContent>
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

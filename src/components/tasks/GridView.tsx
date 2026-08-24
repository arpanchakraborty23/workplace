import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { AvatarStack, PriorityBadge } from "./primitives";
import { TASK_STATUSES, TASK_STATUS_LABELS, TASK_STATUS_COLORS, PRIORITY_LABELS, PRIORITIES } from "@/hooks/use-workplace";
import type { Task, TaskBundle, TaskCallbacks } from "./types";
import { taskAssigneeIds } from "./types";

type SortKey = "title" | "status" | "priority" | "assignee" | "due" | "project";
type GroupKey = "none" | "status" | "priority" | "assignee" | "project";

const SORTABLE: { key: SortKey; label: string; className?: string }[] = [
  { key: "title", label: "Task" },
  { key: "status", label: "Status" },
  { key: "project", label: "Project", className: "hidden lg:table-cell" },
  { key: "assignee", label: "Assigned to", className: "hidden md:table-cell" },
  { key: "priority", label: "Priority", className: "hidden md:table-cell" },
  { key: "due", label: "Due", className: "hidden sm:table-cell" },
];

function sortTasks(tasks: Task[], key: SortKey, dir: 1 | -1): Task[] {
  const val = (t: Task): string | number => {
    switch (key) {
      case "title": return t.title.toLowerCase();
      case "status": return TASK_STATUSES.indexOf(t.status as never) ?? 99;
      case "priority": return PRIORITIES.indexOf(t.priority as never) ?? 99;
      case "assignee": return taskAssigneeIds(t)[0] ?? "";
      case "project": return t.project_id ?? "";
      case "due": return t.due_date ?? "9999-12-31";
    }
  };
  return [...tasks].sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    return va < vb ? -dir : va > vb ? dir : 0;
  });
}

export function GridView({
  bundle,
  callbacks,
  groupBy = "none",
}: {
  bundle: TaskBundle;
  callbacks: TaskCallbacks & { onBulkUpdate?: (ids: string[], patch: Partial<Task>) => void };
  groupBy?: GroupKey;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("title");
  const [dir, setDir] = useState<1 | -1>(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ status?: string; priority?: string }>({});

  const sorted = useMemo(() => sortTasks(bundle.tasks, sortKey, dir), [bundle.tasks, sortKey, dir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setDir((d) => (d === 1 ? -1 : 1));
    else {
      setSortKey(key);
      setDir(1);
    }
  };

  const allOnPage = sorted.every((t) => selected.has(t.id));
  const toggleAll = () => {
    const next = new Set(selected);
    if (allOnPage) sorted.forEach((t) => next.delete(t.id));
    else sorted.forEach((t) => next.add(t.id));
    setSelected(next);
  };

  const applyBulk = (patch: Partial<Task>) => {
    callbacks.onBulkUpdate?.([...selected], patch);
    setSelected(new Set());
    setBulk({});
  };

    const groups = useMemo(() => {
    const groupOf = (t: Task): string | null => {
      if (groupBy === "none") return null;
      switch (groupBy) {
        case "status": return TASK_STATUS_LABELS[t.status] ?? t.status;
        case "priority": return PRIORITY_LABELS[t.priority] ?? t.priority;
        case "assignee": {
          const ids = taskAssigneeIds(t);
          return ids.length ? ids.map((id) => bundle.nameOf(id)).join(", ") : "Unassigned";
        }
        case "project": return t.project_id ? bundle.projectName(t.project_id) : "No project";
        default: return null;
      }
    };
    if (groupBy === "none") return [{ label: "", tasks: sorted }];
    const map = new Map<string, Task[]>();
    sorted.forEach((t) => {
      const k = groupOf(t) ?? "Other";
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(t);
    });
    return [...map.entries()].map(([label, tasks]) => ({ label, tasks }));
  }, [sorted, groupBy, bundle]);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  return (
    <div className="rounded-[6px] border border-border bg-card">
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-3 py-2">
          <span className="text-[11px] font-medium">{selected.size} selected</span>
          <select
            value={bulk.status ?? ""}
            onChange={(e) => setBulk((b) => ({ ...b, status: e.target.value }))}
            className="h-6 rounded border border-border bg-background px-1 text-[11px]"
          >
            <option value="">Set status…</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>
            ))}
          </select>
          <select
            value={bulk.priority ?? ""}
            onChange={(e) => setBulk((b) => ({ ...b, priority: e.target.value }))}
            className="h-6 rounded border border-border bg-background px-1 text-[11px]"
          >
            <option value="">Set priority…</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>
            ))}
          </select>
          <button
            className="h-6 rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground disabled:opacity-50"
            disabled={!bulk.status && !bulk.priority}
            onClick={() => applyBulk(bulk as Partial<Task>)}
          >
            Apply
          </button>
          <button className="ml-auto text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      )}

      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
            <th className="w-8 px-3 py-2">
              <Checkbox checked={allOnPage && selected.size > 0} onCheckedChange={toggleAll} />
            </th>
            {SORTABLE.map((col) => (
              <th key={col.key} className={`px-3 py-2 font-medium ${col.className ?? ""}`}>
                <button
                  type="button"
                  onClick={() => toggleSort(col.key)}
                  className="inline-flex items-center gap-1 hover:text-foreground"
                >
                  {col.label}
                  {sortKey === col.key ? (
                    dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />
                  ) : (
                    <ArrowUpDown className="h-3 w-3 opacity-40" />
                  )}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <GroupRows
              key={g.label || "default"}
              group={g}
              collapsed={collapsed.has(g.label)}
              onToggle={() => {
                setCollapsed((c) => {
                  const next = new Set(c);
                  if (next.has(g.label)) next.delete(g.label);
                  else next.add(g.label);
                  return next;
                });
              }}
              bundle={bundle}
              callbacks={callbacks}
              selected={selected}
              onSelect={(id, on) => {
                setSelected((s) => {
                  const next = new Set(s);
                  if (on) next.add(id);
                  else next.delete(id);
                  return next;
                });
              }}
            />
          ))}
          {sorted.length === 0 && (
            <tr>
              <td colSpan={7} className="px-3 py-8 text-center text-[12px] text-muted-foreground">
                No tasks match.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function GroupRows({
  group,
  collapsed,
  onToggle,
  bundle,
  callbacks,
  selected,
  onSelect,
}: {
  group: { label: string; tasks: Task[] };
  collapsed: boolean;
  onToggle: () => void;
  bundle: TaskBundle;
  callbacks: TaskCallbacks & { onBulkUpdate?: (ids: string[], patch: Partial<Task>) => void };
  selected: Set<string>;
  onSelect: (id: string, on: boolean) => void;
}) {
  if (group.label) {
    return (
      <>
        <tr className="border-b border-border/60 bg-muted/30">
          <td className="px-3 py-1.5" colSpan={7}>
            <button type="button" onClick={onToggle} className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground">
              {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {group.label}
              <span className="text-muted-foreground">({group.tasks.length})</span>
            </button>
          </td>
        </tr>
        {!collapsed && group.tasks.map((t) => <Row key={t.id} task={t} bundle={bundle} callbacks={callbacks} selected={selected} onSelect={onSelect} />)}
      </>
    );
  }
  return group.tasks.map((t) => <Row key={t.id} task={t} bundle={bundle} callbacks={callbacks} selected={selected} onSelect={onSelect} />);
}

function Row({
  task,
  bundle,
  callbacks,
  selected,
  onSelect,
}: {
  task: Task;
  bundle: TaskBundle;
  callbacks: TaskCallbacks & { onBulkUpdate?: (ids: string[], patch: Partial<Task>) => void };
  selected: Set<string>;
  onSelect: (id: string, on: boolean) => void;
}) {
  const overdue = task.due_date && task.due_date < new Date().toISOString().slice(0, 10) && task.status !== "done";
  return (
    <tr
      className={`group border-b border-border/50 last:border-0 hover:bg-muted/40 ${selected.has(task.id) ? "bg-muted/60" : ""}`}
    >
      <td className="w-8 px-3 py-2" onClick={(e) => e.stopPropagation()}>
        <Checkbox checked={selected.has(task.id)} onCheckedChange={(on) => onSelect(task.id, !!on)} />
      </td>
      <td className="px-3 py-2">
        <button type="button" onClick={() => callbacks.onOpen(task)} className="text-left text-[12px] font-medium hover:underline">
          <span className={task.status === "done" ? "text-muted-foreground line-through" : ""}>{task.title}</span>
        </button>
      </td>
      <td className="hidden px-3 py-2 lg:table-cell">
        <span
          className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground"
          style={{ color: "inherit" }}
        >
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: TASK_STATUS_COLORS[task.status] }} />
          {TASK_STATUS_LABELS[task.status] ?? task.status}
        </span>
      </td>
      <td className="hidden px-3 py-2 text-[11px] text-muted-foreground md:table-cell">{bundle.projectName(task.project_id)}</td>
      <td className="hidden px-3 py-2 md:table-cell">
        <AvatarStack ids={taskAssigneeIds(task)} nameOf={bundle.nameOf} size={6} max={2} />
      </td>
      <td className="hidden px-3 py-2 md:table-cell">
        <PriorityBadge priority={task.priority} />
      </td>
      <td className="hidden px-3 py-2 text-[11px] sm:table-cell">
        {task.due_date ? (
          <span className={overdue ? "text-[hsl(var(--destructive))] font-medium" : "text-muted-foreground"}>{task.due_date}</span>
        ) : (
          <span className="text-muted-foreground/60">—</span>
        )}
      </td>
    </tr>
  );
}
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Paperclip, Flag, ListChecks, MessageSquare } from "lucide-react";
import { initials, PRIORITY_LABELS, PRIORITY_HEX, dueState } from "@/hooks/use-workplace";

/* ----------------------------- Avatar stack ----------------------------- */

export function AvatarStack({
  ids,
  nameOf,
  size = 7,
  max = 3,
}: {
  ids: (string | null | undefined)[];
  nameOf: (id?: string | null) => string;
  size?: number;
  max?: number;
}) {
  const box = { width: size * 4, height: size * 4 };
  const present = ids.filter((id): id is string => !!id);
  const shown = present.slice(0, max);
  const overflow = present.length - shown.length;
  return (
    <div className="flex items-center">
      {shown.length === 0 ? (
        <span className="text-[10px] text-muted-foreground">Unassigned</span>
      ) : (
        shown.map((id, i) => (
          <Avatar
            key={id}
            title={nameOf(id)}
            className={`-ml-1.5 first:ml-0 ring-2 ring-background`}
            style={{ zIndex: shown.length - i, ...box }}
          >
            <AvatarFallback className="text-[9px] font-medium">{initials(nameOf(id))}</AvatarFallback>
          </Avatar>
        ))
      )}
      {overflow > 0 && (
        <span
          title={`+${overflow} more`}
          className={`-ml-1.5 inline-flex items-center justify-center rounded-full bg-muted text-[8px] font-medium text-muted-foreground ring-2 ring-background`}
          style={box}
        >
          +{overflow}
        </span>
      )}
    </div>
  );
}

/* ---------------------------- Priority badge --------------------------- */

export function PriorityBadge({ priority }: { priority: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
      style={{ backgroundColor: `color-mix(in srgb, ${PRIORITY_HEX[priority] ?? "#8a919c"} 15%, transparent)`, color: PRIORITY_HEX[priority] ?? "#8a919c" }}
    >
      <Flag className="h-2.5 w-2.5" />
      {PRIORITY_LABELS[priority] ?? priority}
    </span>
  );
}

/* ------------------------------ Date badge ----------------------------- */

export function DueDateBadge({ due }: { due?: string | null }) {
  if (!due) return null;
  const state = dueState(due);
  const cls =
    state === "overdue"
      ? "text-[hsl(var(--destructive))]"
      : state === "today"
        ? "text-[hsl(var(--info))]"
        : "text-muted-foreground";
  return <span className={`inline-flex items-center gap-1 text-[10px] ${cls}`}>{due}</span>;
}

/* ------------------------- Card meta (icon+count) ------------------------ */

export function CardMeta({
  commentCount,
  fileCount,
  check,
}: {
  commentCount?: number;
  fileCount?: number;
  check?: { done: number; total: number };
}) {
  return (
    <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
      {fileCount ? (
        <span className="inline-flex items-center gap-0.5">
          <Paperclip className="h-3 w-3" /> {fileCount}
        </span>
      ) : null}
      {commentCount ? (
        <span className="inline-flex items-center gap-0.5">
          <MessageSquare className="h-3 w-3" /> {commentCount}
        </span>
      ) : null}
      {check && check.total > 0 ? (
        <span className="inline-flex items-center gap-0.5">
          <ListChecks className="h-3 w-3" /> {check.done}/{check.total}
        </span>
      ) : null}
    </div>
  );
}

/* ---------------------------- Checklist bar ----------------------------- */

export function ChecklistBar({ done, total }: { done: number; total: number }) {
  if (total === 0) return null;
  const pct = Math.round((done / total) * 100);
  return (
    <div className="flex items-center gap-1.5">
      <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full"
          style={{ width: `${pct}%`, backgroundColor: `hsl(var(--success))`, transition: "width 0.2s ease" }}
        />
      </div>
      <span className="text-[9px] text-muted-foreground">{pct}%</span>
    </div>
  );
}
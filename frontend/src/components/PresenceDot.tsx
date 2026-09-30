import { presenceMeta, type PresenceStatus } from "@/lib/presence";
import { cn } from "@/lib/utils";

/** Small Teams-style availability dot. */
export function PresenceDot({
  status,
  size = "sm",
  className,
  title,
}: {
  status?: string | null;
  size?: "xs" | "sm" | "md";
  className?: string;
  title?: string;
}) {
  const meta = presenceMeta(status);
  const px = size === "xs" ? "h-2 w-2" : size === "md" ? "h-3.5 w-3.5" : "h-2.5 w-2.5";
  return (
    <span
      title={title || meta.label}
      aria-label={meta.label}
      className={cn(
        "inline-block shrink-0 rounded-full ring-2 ring-background",
        px,
        meta.dot,
        className
      )}
    />
  );
}

/** Colored chip with dot + label, for rosters and detail panes. */
export function PresenceChip({ status, message }: { status?: string | null; message?: string | null }) {
  const meta = presenceMeta(status as PresenceStatus);
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 text-[11px] text-muted-foreground">
      <span className={cn("inline-block h-2 w-2 shrink-0 rounded-full", meta.dot)} />
      <span className="truncate font-medium text-foreground">{meta.label}</span>
      {message && <span className="truncate italic">· {message}</span>}
    </span>
  );
}

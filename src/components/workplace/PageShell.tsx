import { ReactNode } from "react";
import { AppLayout } from "@/components/AppLayout";
import { cn } from "@/lib/utils";

const toneText = {
  primary: "text-primary",
  success: "text-success",
  warning: "text-warning",
  destructive: "text-destructive",
  info: "text-info",
} as const;

export type Tone = keyof typeof toneText;

export function PageShell({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AppLayout>
      <div className="flex flex-col h-full">
        <div className="flex items-center justify-between gap-2 px-4 md:px-6 h-11 border-b border-border shrink-0">
          <h1 className="text-[13px] font-medium">{title}</h1>
          <div className="flex items-center gap-2">{actions}</div>
        </div>
        <div className="flex-1 overflow-auto p-4 md:p-6 space-y-4">{children}</div>
      </div>
    </AppLayout>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "primary",
  delta,
  deltaTone,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: Tone;
  delta?: string;
  deltaTone?: "up" | "down";
}) {
  return (
    <div className="flex flex-col justify-between px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
        {Icon && <Icon className={cn("h-3.5 w-3.5 text-muted-foreground")} />}
      </div>
      <div className="mt-1.5">
        <span className={cn("text-[22px] font-medium leading-none", toneText[tone])}>{value}</span>
        {delta && (
          <span
            className={cn(
              "ml-2 align-middle text-[11px] font-medium",
              deltaTone === "down" ? "text-destructive" : "text-success",
            )}
          >
            {deltaTone === "down" ? "▼" : "▲"} {delta}
          </span>
        )}
      </div>
      {hint && <div className="mt-1 text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** Table-style KPI strip: one bordered row of StatCard cells with thin dividers. */
export function KpiStrip({ cells, className }: { cells: ReactNode[]; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-md border border-border bg-card", className)}>
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-border">
        {cells.map((c, i) => (
          <div key={i} className="min-w-0 border-border">
            {c}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Chip({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: "muted" | "primary" | "success" | "warning" | "destructive" | "info";
}) {
  const map = {
    muted: "bg-muted text-muted-foreground",
    primary: "bg-primary/15 text-primary",
    success: "bg-success/15 text-success",
    warning: "bg-warning/15 text-warning",
    destructive: "bg-destructive/15 text-destructive",
    info: "bg-info/15 text-info",
  } as const;
  return (
    <span className={cn("inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium", map[tone])}>
      {children}
    </span>
  );
}

export function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-md border border-dashed border-border p-8 text-center text-[12px] text-muted-foreground">
      {text}
    </div>
  );
}

export function SectionCard({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("overflow-hidden rounded-md border border-border bg-card", className)}>
      <div className="flex items-center justify-between border-b border-border bg-muted/30 px-3 h-9">
        <h2 className="text-[12px] font-medium">{title}</h2>
        {action}
      </div>
      <div className="p-3">{children}</div>
    </div>
  );
}

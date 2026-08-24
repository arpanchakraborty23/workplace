import { useMemo } from "react";
import { ChartContainer, ChartTooltip, ChartTooltipContent, ChartLegend, ChartLegendContent, type ChartConfig } from "@/components/ui/chart";
import { PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import { TASK_STATUSES, TASK_STATUS_LABELS, TASK_STATUS_COLORS, TASK_TYPES, TASK_TYPE_LABELS, TASK_TYPE_COLORS, PRIORITIES, PRIORITY_LABELS, PRIORITY_HEX } from "@/hooks/use-workplace";
import type { TaskBundle } from "./types";
import { taskAssigneeIds } from "./types";

export function ChartsView({ bundle }: { bundle: TaskBundle }) {
  const tasks = bundle.tasks;
  const nameOf = bundle.nameOf;
  const total = tasks.length;
  const done = tasks.filter((t) => t.status === "done").length;
  const pct = total ? Math.round((done / total) * 100) : 0;

  const statusData = useMemo(
    () =>
      TASK_STATUSES.map((s) => ({
        key: s,
        label: TASK_STATUS_LABELS[s],
        count: tasks.filter((t) => t.status === s).length,
        fill: TASK_STATUS_COLORS[s],
      })),
    [tasks],
  );
  const statusConfig: ChartConfig = Object.fromEntries(
    TASK_STATUSES.map((s) => [s, { label: TASK_STATUS_LABELS[s], color: TASK_STATUS_COLORS[s] }]),
  );

  const priorityData = useMemo(
    () =>
      PRIORITIES.map((p) => ({
        key: p,
        label: PRIORITY_LABELS[p],
        count: tasks.filter((t) => t.priority === p).length,
        fill: PRIORITY_HEX[p],
      })).filter((d) => d.count > 0),
    [tasks],
  );
  const priorityConfig: ChartConfig = Object.fromEntries(
    PRIORITIES.map((p) => [p, { label: PRIORITY_LABELS[p], color: PRIORITY_HEX[p] }]),
  );

  const assigneeData = useMemo(() => {
    const map: Record<string, number> = {};
    tasks.forEach((t) => {
      const ids = taskAssigneeIds(t);
      if (!ids.length) {
        map["Unassigned"] = (map["Unassigned"] || 0) + 1;
        return;
      }
      ids.forEach((id) => {
        const k = nameOf(id);
        map[k] = (map[k] || 0) + 1;
      });
    });
    return Object.entries(map)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  }, [tasks, nameOf]);

  const typeData = useMemo(
    () =>
      TASK_TYPES.map((t) => ({
        type: TASK_TYPE_LABELS[t],
        count: tasks.filter((x) => x.task_type === t).length,
      })).filter((d) => d.count > 0),
    [tasks],
  );
  const typeConfig: ChartConfig = Object.fromEntries(
    TASK_TYPES.map((t) => [t, { label: TASK_TYPE_LABELS[t], color: TASK_TYPE_COLORS[t] }]),
  );

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartCard title={`Status · ${total} tasks`} sub={`${pct}% complete`}>
        <ChartContainer config={statusConfig} className="h-[220px] w-full">
          <PieChart>
            <ChartTooltip content={<ChartTooltipContent />} />
            <Pie data={statusData} dataKey="count" nameKey="label" cx="50%" cy="50%" innerRadius={52} outerRadius={86} paddingAngle={3}>
              {statusData.map((e) => (
                <Cell key={e.key} fill={e.fill} stroke="hsl(var(--card))" strokeWidth={2} />
              ))}
            </Pie>
            <ChartLegend content={<ChartLegendContent nameKey="label" className="text-[11px] flex-wrap" />} verticalAlign="bottom" />
          </PieChart>
        </ChartContainer>
      </ChartCard>

      <ChartCard title="Priority mix">
        <ChartContainer config={priorityConfig} className="h-[220px] w-full">
          <PieChart>
            <ChartTooltip content={<ChartTooltipContent />} />
            <Pie data={priorityData} dataKey="count" nameKey="label" cx="50%" cy="50%" innerRadius={52} outerRadius={86} paddingAngle={3}>
              {priorityData.map((e) => (
                <Cell key={e.key} fill={e.fill} stroke="hsl(var(--card))" strokeWidth={2} />
              ))}
            </Pie>
            <ChartLegend content={<ChartLegendContent nameKey="label" className="text-[11px] flex-wrap" />} verticalAlign="bottom" />
          </PieChart>
        </ChartContainer>
      </ChartCard>

      <ChartCard title="Workload by assignee">
        <ChartContainer config={typeConfig} className="h-[220px] w-full">
          <BarChart data={assigneeData} layout="vertical" margin={{ left: 12, right: 20 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
            <XAxis type="number" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} allowDecimals={false} />
            <YAxis type="category" dataKey="name" width={90} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
            <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "hsl(var(--muted))" }} />
            <Bar dataKey="count" name="Tasks" fill="hsl(234, 55%, 60%)" radius={[0, 4, 4, 0]} maxBarSize={18} />
          </BarChart>
        </ChartContainer>
      </ChartCard>

      <ChartCard title="Category mix">
        {typeData.length === 0 ? (
          <div className="flex h-[220px] items-center justify-center text-[12px] text-muted-foreground">No categorized tasks.</div>
        ) : (
          <ChartContainer config={typeConfig} className="h-[220px] w-full">
            <BarChart data={typeData} margin={{ left: 12, right: 20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
              <XAxis dataKey="type" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} allowDecimals={false} />
              <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: "hsl(var(--muted))" }} />
              <Bar dataKey="count" name="Tasks" radius={[4, 4, 0, 0]} maxBarSize={22} fill="hsl(234, 55%, 60%)" />
            </BarChart>
          </ChartContainer>
        )}
      </ChartCard>
    </div>
  );
}

function ChartCard({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[6px] border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-[12px] font-medium">{title}</span>
        {sub && <span className="text-[10px] text-muted-foreground">{sub}</span>}
      </div>
      <div className="p-3">{children}</div>
    </div>
  );
}
import { LayoutGrid, Table2, List, PieChart as PieIcon } from "lucide-react";

export type TaskView = "board" | "grid" | "list" | "charts";

const VIEWS: { id: TaskView; label: string; icon: typeof LayoutGrid }[] = [
  { id: "board", label: "Board", icon: LayoutGrid },
  { id: "grid", label: "Grid", icon: Table2 },
  { id: "list", label: "List", icon: List },
  { id: "charts", label: "Charts", icon: PieIcon },
];

export function ViewSwitcher({ view, onChange }: { view: TaskView; onChange: (v: TaskView) => void }) {
  return (
    <div className="inline-flex items-center rounded-[6px] border border-border bg-card p-0.5">
      {VIEWS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() => onChange(id)}
          className={`inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors ${
            view === id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Icon className="h-3.5 w-3.5" />
          {label}
        </button>
      ))}
    </div>
  );
}
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { apiGet, apiPut } from "@/lib/api";
import { toast } from "@/hooks/use-toast";
import { Loader2, Save, Scale } from "lucide-react";

// ─── Data shapes (mirrors backend/app/utils/performance_criteria.py) ──

type Criteria = {
  weights: { completion: number; on_time: number; punctuality: number; hours: number };
  cutoffs: { outstanding: number; exceeds: number; meets: number };
  targets: {
    major_priorities: string[];
    urgent_multiplier: number;
    high_multiplier: number;
    target_cycle_days: number | null;
    min_consistency_pct: number;
    max_rework_pct: number;
  };
  effective_from: string | null;
  decided_by: string;
};

const DEFAULTS: Criteria = {
  weights: { completion: 40, on_time: 20, punctuality: 25, hours: 15 },
  cutoffs: { outstanding: 90, exceeds: 75, meets: 60 },
  targets: {
    major_priorities: ["urgent", "high"],
    urgent_multiplier: 2,
    high_multiplier: 1.5,
    target_cycle_days: null,
    min_consistency_pct: 80,
    max_rework_pct: 10,
  },
  effective_from: null,
  decided_by: "admin",
};

const PRIORITIES = ["urgent", "high", "medium", "low"];

const WEIGHT_FIELDS: { key: keyof Criteria["weights"]; label: string }[] = [
  { key: "completion", label: "Task completion" },
  { key: "on_time", label: "On-time delivery" },
  { key: "punctuality", label: "Punctuality" },
  { key: "hours", label: "Hours fulfillment" },
];

const CUTOFF_FIELDS: { key: keyof Criteria["cutoffs"]; label: string }[] = [
  { key: "outstanding", label: "Outstanding ≥" },
  { key: "exceeds", label: "Exceeds Expectations ≥" },
  { key: "meets", label: "Meets Expectations ≥" },
];

function num(v: string, fallback: number): number {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

export function PerformanceCriteriaTab() {
  const [criteria, setCriteria] = useState<Criteria | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setUnavailable(false);
    try {
      const res = await apiGet<Criteria>("/api/performance/criteria");
      setCriteria({
        weights: { ...DEFAULTS.weights, ...(res.weights || {}) },
        cutoffs: { ...DEFAULTS.cutoffs, ...(res.cutoffs || {}) },
        targets: { ...DEFAULTS.targets, ...(res.targets || {}) },
        effective_from: res.effective_from ?? null,
        decided_by: res.decided_by ?? "admin",
      });
    } catch (e: unknown) {
      setUnavailable(true);
      toast({ title: "Error", description: e instanceof Error ? e.message : "Failed to load performance criteria", variant: "destructive" });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="px-4 md:px-6 py-8 flex items-center gap-2 text-[12px] text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading performance criteria…
      </div>
    );
  }

  if (unavailable || !criteria) {
    return (
      <div className="px-4 md:px-6 py-8">
        <p className="text-[13px] font-medium">Performance service unavailable</p>
        <p className="text-[12px] text-muted-foreground mt-1">Could not load scoring criteria from the backend. Check the connection and retry.</p>
        <Button size="sm" variant="outline" className="h-7 text-[12px] mt-3" onClick={load}>Retry</Button>
      </div>
    );
  }

  const weightSum = WEIGHT_FIELDS.reduce((s, f) => s + (criteria.weights[f.key] || 0), 0);
  const weightsValid = Math.abs(weightSum - 100) < 0.01;
  const cutoffsValid =
    criteria.cutoffs.outstanding > criteria.cutoffs.exceeds &&
    criteria.cutoffs.exceeds > criteria.cutoffs.meets;

  const setWeight = (key: keyof Criteria["weights"], v: string) =>
    setCriteria({ ...criteria, weights: { ...criteria.weights, [key]: num(v, 0) } });
  const setCutoff = (key: keyof Criteria["cutoffs"], v: string) =>
    setCriteria({ ...criteria, cutoffs: { ...criteria.cutoffs, [key]: num(v, 0) } });
  const setTarget = (key: string, v: number | string[] | null) =>
    setCriteria({ ...criteria, targets: { ...criteria.targets, [key]: v } });

  const togglePriority = (p: string) => {
    const cur = criteria.targets.major_priorities || [];
    setTarget("major_priorities", cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiPut<Criteria>("/api/performance/criteria", {
        weights: criteria.weights,
        cutoffs: criteria.cutoffs,
        targets: criteria.targets,
      });
      setCriteria({
        weights: { ...DEFAULTS.weights, ...(res.weights || {}) },
        cutoffs: { ...DEFAULTS.cutoffs, ...(res.cutoffs || {}) },
        targets: { ...DEFAULTS.targets, ...(res.targets || {}) },
        effective_from: res.effective_from ?? null,
        decided_by: res.decided_by ?? "admin",
      });
      toast({ title: "Performance criteria saved — applies to all future scores" });
    } catch (e: unknown) {
      toast({ title: "Validation failed", description: e instanceof Error ? e.message : "Could not save criteria", variant: "destructive" });
    }
    setSaving(false);
  };

  return (
    <div className="divide-y divide-border">
      <div className="px-4 md:px-6 py-4">
        <div className="flex items-center gap-2">
          <Scale className="h-3.5 w-3.5 text-primary" />
          <p className="text-[12px] text-muted-foreground font-medium">Score weights (must sum to 100)</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 max-w-lg mt-3">
          {WEIGHT_FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <Label className="text-[12px]">{f.label} (%)</Label>
              <Input
                type="number" min={0} max={100} step={0.5}
                value={criteria.weights[f.key]}
                onChange={(e) => setWeight(f.key, e.target.value)}
                className="h-8 text-[13px]"
              />
            </div>
          ))}
        </div>
        <p className={`text-[12px] mt-2 ${weightsValid ? "text-muted-foreground" : "text-destructive font-medium"}`}>
          Total: {Math.round(weightSum * 100) / 100}% {!weightsValid && "— weights must sum to 100"}
        </p>
      </div>

      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium">Tier cutoffs (strictly descending)</p>
        <div className="grid gap-3 sm:grid-cols-3 max-w-lg mt-3">
          {CUTOFF_FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <Label className="text-[12px]">{f.label}</Label>
              <Input
                type="number" min={0} max={100} step={1}
                value={criteria.cutoffs[f.key]}
                onChange={(e) => setCutoff(f.key, e.target.value)}
                className="h-8 text-[13px]"
              />
            </div>
          ))}
        </div>
        {!cutoffsValid && (
          <p className="text-[12px] mt-2 text-destructive font-medium">Cutoffs must descend: Outstanding &gt; Exceeds &gt; Meets</p>
        )}
        <p className="text-[11px] mt-1 text-muted-foreground">Below “Meets” = Needs Improvement.</p>
      </div>

      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium">“Major work” definition</p>
        <div className="flex flex-wrap gap-3 mt-3">
          {PRIORITIES.map((p) => (
            <label key={p} className="flex items-center gap-1.5 text-[13px] capitalize cursor-pointer">
              <Checkbox
                checked={(criteria.targets.major_priorities || []).includes(p)}
                onCheckedChange={() => togglePriority(p)}
              />
              {p}
            </label>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 max-w-lg mt-3">
          <div className="space-y-1">
            <Label className="text-[12px]">Urgent multiplier</Label>
            <Input
              type="number" min={0.5} step={0.5}
              value={criteria.targets.urgent_multiplier}
              onChange={(e) => setTarget("urgent_multiplier", num(e.target.value, 1))}
              className="h-8 text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[12px]">High multiplier</Label>
            <Input
              type="number" min={0.5} step={0.5}
              value={criteria.targets.high_multiplier}
              onChange={(e) => setTarget("high_multiplier", num(e.target.value, 1))}
              className="h-8 text-[13px]"
            />
          </div>
        </div>
      </div>

      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium">KPI benchmarks</p>
        <div className="grid gap-3 sm:grid-cols-3 max-w-lg mt-3">
          <div className="space-y-1">
            <Label className="text-[12px]">Target cycle (days)</Label>
            <Input
              type="number" min={1} step={1} placeholder="Team median"
              value={criteria.targets.target_cycle_days ?? ""}
              onChange={(e) => setTarget("target_cycle_days", e.target.value === "" ? null : num(e.target.value, 0))}
              className="h-8 text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[12px]">Min consistency (%)</Label>
            <Input
              type="number" min={0} max={100} step={1}
              value={criteria.targets.min_consistency_pct}
              onChange={(e) => setTarget("min_consistency_pct", num(e.target.value, 0))}
              className="h-8 text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[12px]">Max rework (%)</Label>
            <Input
              type="number" min={0} max={100} step={1}
              value={criteria.targets.max_rework_pct}
              onChange={(e) => setTarget("max_rework_pct", num(e.target.value, 0))}
              className="h-8 text-[13px]"
            />
          </div>
        </div>
        <p className="text-[11px] mt-1 text-muted-foreground">Empty target cycle = compare against the team median.</p>
      </div>

      <div className="px-4 md:px-6 py-4 flex items-center gap-3">
        <Button onClick={handleSave} disabled={saving || !weightsValid || !cutoffsValid} size="sm" className="h-7 text-[12px]">
          {saving ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <Save className="mr-1.5 h-3 w-3" />}
          Save Criteria
        </Button>
        {criteria.effective_from && (
          <span className="text-[11px] text-muted-foreground">
            Effective since {new Date(criteria.effective_from).toLocaleString()}
          </span>
        )}
      </div>
    </div>
  );
}

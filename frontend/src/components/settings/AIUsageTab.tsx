import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
import {
  Sparkles,
  Zap,
  Globe,
  Image as ImageIcon,
  Video as VideoIcon,
  FileText,
  DollarSign,
  Cpu,
  RefreshCw,
  Layers,
  Database,
  CheckCircle2,
  Clock,
  Trophy,
  Users,
  Search,
  TrendingUp,
  PieChart as PieChartIcon,
  Activity,
} from "lucide-react";
import { authHeaders } from "@/lib/api";

interface UsageSummary {
  total_requests: number;
  total_tokens: number;
  avg_latency_ms: number;
  estimated_cost_inr: number;
  currency?: string;
  currency_symbol?: string;
  pricing_version?: string;
  images_generated: number;
  videos_rendered: number;
  active_provider: string;
  project_id: string;
  gcs_bucket: string;
  bucket_status: string;
  primary_model: string;
  total_active_employees: number;
  most_used_model_name?: string;
  most_used_model_pct?: number;
}

interface PricingRow {
  model: string;
  input_per_1m_inr: number;
  output_per_1m_inr: number;
  per_call_inr: number;
  unit: string;
  notes: string;
  currency: string;
}

interface MostUsedModel {
  name: string;
  requests: number;
  tokens: number;
  cost_inr: number;
  percentage: number;
  fill: string;
  description: string;
}

interface ModelDistributionItem {
  name: string;
  model: string;
  value: number;
  requests: number;
  tokens: number;
  cost_inr: number;
  percentage: number;
  fill: string;
}

interface EmployeeUsageItem {
  user_id: string;
  name: string;
  email: string;
  department: string;
  designation: string;
  avatar_url: string | null;
  requests: number;
  tokens: number;
  cost_inr: number;
  top_model: string;
  top_model_color: string;
  last_active: string;
}

interface ModeStat {
  mode: string;
  label: string;
  count: number;
  tokens: number;
  percentage: number;
}

interface DailyTrend {
  date: string;
  requests: number;
  tokens: number;
  cost_inr?: number;
}

interface AIUsageRecord {
  id: string;
  user_id?: string;
  employee_name?: string;
  user_email?: string;
  department?: string;
  mode: string;
  model: string;
  prompt_preview?: string;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens: number;
  latency_ms: number;
  cost_inr: number;
  status: string;
  created_at: string;
}

interface UsageDashboardData {
  summary: UsageSummary;
  most_used_model: MostUsedModel;
  model_distribution: ModelDistributionItem[];
  employee_usage: EmployeeUsageItem[];
  by_mode: ModeStat[];
  daily_trend: DailyTrend[];
  recent_logs: AIUsageRecord[];
  pricing?: PricingRow[];
  pricing_version?: string;
  currency?: string;
  currency_symbol?: string;
  budget_max_per_request_inr?: number;
}

// INR formatter: paise-level precision for tiny per-request costs,
// 2 decimals once the amount reaches ₹1.
function fmtINR(n: number): string {
  const v = Number(n) || 0;
  return `₹${v >= 1 ? v.toFixed(2) : v.toFixed(4)}`;
}

export function AIUsageTab() {
  const [filterMode, setFilterMode] = useState<string>("all");
  const [empSearch, setEmpSearch] = useState<string>("");
  const [empSortBy, setEmpSortBy] = useState<"requests" | "tokens" | "cost">("requests");

  const { data, isLoading, isRefetching, refetch } = useQuery<UsageDashboardData>({
    queryKey: ["ai_usage_dashboard"],
    queryFn: async () => {
      const apiHost = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
      const res = await fetch(`${apiHost}/api/ai/usage`, {
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
        },
      });
      if (!res.ok) throw new Error("Failed to load AI usage analytics");
      return res.json();
    },
    refetchInterval: 30000,
  });

  const summary = data?.summary;
  const mostUsedModel = data?.most_used_model;
  const modelDistribution = data?.model_distribution || [];
  const employeeUsage = data?.employee_usage || [];
  const byMode = data?.by_mode || [];
  const dailyTrend = data?.daily_trend || [];
  const logs = data?.recent_logs || [];

  // Filtered employees for search & sort
  const filteredEmployees = useMemo(() => {
    let list = employeeUsage.filter((emp) => {
      const q = empSearch.toLowerCase();
      return (
        emp.name.toLowerCase().includes(q) ||
        emp.email.toLowerCase().includes(q) ||
        emp.department.toLowerCase().includes(q) ||
        emp.top_model.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      if (empSortBy === "tokens") return b.tokens - a.tokens;
      if (empSortBy === "cost") return b.cost_inr - a.cost_inr;
      return b.requests - a.requests;
    });

    return list;
  }, [employeeUsage, empSearch, empSortBy]);

  const filteredLogs = filterMode === "all" ? logs : logs.filter((l) => l.mode === filterMode);

  // Dynamic Chart Config for Model Distribution Pie Chart
  const pieChartConfig = useMemo(() => {
    const cfg: ChartConfig = {};
    modelDistribution.forEach((m) => {
      cfg[m.name] = {
        label: m.name,
        color: m.fill,
      };
    });
    return cfg;
  }, [modelDistribution]);

  // Dynamic Chart Config for Daily Trend Bar Chart
  const barChartConfig: ChartConfig = {
    requests: {
      label: "Requests",
      color: "#3b82f6",
    },
  };

  const getInitials = (name: string) => {
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  const getModeIcon = (mode: string) => {
    switch (mode) {
      case "chat":
      case "latest":
      case "gemini-2.5":
        return <Sparkles className="h-3.5 w-3.5 text-amber-500" />;
      case "web":
        return <Globe className="h-3.5 w-3.5 text-blue-500" />;
      case "image":
        return <ImageIcon className="h-3.5 w-3.5 text-purple-500" />;
      case "video":
        return <VideoIcon className="h-3.5 w-3.5 text-pink-500" />;
      case "policy":
        return <FileText className="h-3.5 w-3.5 text-emerald-500" />;
      default:
        return <Cpu className="h-3.5 w-3.5 text-zinc-400" />;
    }
  };

  const getModeBadgeClass = (mode: string) => {
    switch (mode) {
      case "chat":
      case "latest":
      case "gemini-2.5":
        return "bg-amber-500/10 text-amber-500 border-amber-500/20";
      case "web":
        return "bg-blue-500/10 text-blue-500 border-blue-500/20";
      case "image":
        return "bg-purple-500/10 text-purple-500 border-purple-500/20";
      case "video":
        return "bg-pink-500/10 text-pink-500 border-pink-500/20";
      case "policy":
        return "bg-emerald-500/10 text-emerald-500 border-emerald-500/20";
      default:
        return "bg-muted text-muted-foreground border-border";
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-6xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[16px] font-semibold text-foreground flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              AI Studio & Enterprise Usage
            </h2>
            <Badge variant="outline" className="text-[10px] bg-primary/10 text-primary border-primary/20">
              Gemini 3.6 Flash & Vertex AI
            </Badge>
          </div>
          <p className="text-[12px] text-muted-foreground mt-0.5">
            Live per-request cost tracing in Indian Rupees (₹) — who asked what, on which model, at what cost — plus model share, token metrics, and storage persistence.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-[12px] gap-1.5"
            onClick={() => refetch()}
            disabled={isLoading || isRefetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Cloud Infrastructure Banner */}
      <div className="rounded-xl border border-border/80 bg-gradient-to-r from-card via-card to-primary/5 p-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-lg bg-primary/10 text-primary shrink-0 mt-0.5">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-medium text-foreground">Google Cloud Storage Bucket</span>
                <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  <CheckCircle2 className="h-3 w-3" />
                  {summary?.bucket_status || "Connected & Durable"}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5 font-mono">
                gs://{summary?.gcs_bucket || "markom-workplace"} • Project: {summary?.project_id || "markom-realestate"}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">
                Generated AI imagery and markdown reports are persisted to this bucket under <code className="text-foreground">files/ai-generated/</code> and <code className="text-foreground">files/ai-reports/</code>.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center">
            <Badge variant="secondary" className="text-[11px] font-normal py-1 px-2.5">
              Active Provider: {summary?.active_provider || "Vertex AI"}
            </Badge>
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="p-3.5 bg-card/80 border-border/80">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider">Total Requests</span>
            <Layers className="h-4 w-4 text-primary" />
          </div>
          <div className="text-[22px] font-bold text-foreground">
            {isLoading ? "..." : (summary?.total_requests ?? 0).toLocaleString()}
          </div>
          <p className="text-[10px] text-muted-foreground mt-1 flex items-center gap-1">
            <Users className="h-3 w-3 text-primary" />
            {summary?.total_active_employees ?? employeeUsage.length} active team members
          </p>
        </Card>

        <Card className="p-3.5 bg-card/80 border-border/80">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider">Total Tokens</span>
            <Zap className="h-4 w-4 text-amber-500" />
          </div>
          <div className="text-[22px] font-bold text-foreground">
            {isLoading ? "..." : (summary?.total_tokens ?? 0).toLocaleString()}
          </div>
          <p className="text-[10px] text-muted-foreground mt-1">
            Prompt & completion tokens
          </p>
        </Card>

        <Card className="p-3.5 bg-card/80 border-border/80">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider">Most Used Model</span>
            <Trophy className="h-4 w-4 text-amber-400" />
          </div>
          <div className="text-[16px] font-bold text-foreground truncate mt-0.5" title={mostUsedModel?.name}>
            {isLoading ? "..." : (mostUsedModel?.name || "Gemini 3.6 Flash")}
          </div>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="text-[11px] font-semibold text-primary">
              {mostUsedModel?.percentage ?? 0}%
            </span>
            <span className="text-[10px] text-muted-foreground">of all enterprise traffic</span>
          </div>
        </Card>

        <Card className="p-3.5 bg-card/80 border-border/80">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider">Estimated Cost</span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="text-[22px] font-bold text-foreground">
            {isLoading ? "..." : fmtINR(summary?.estimated_cost_inr ?? 0)}
          </div>
          <p className="text-[10px] text-muted-foreground mt-1">
            Live INR rate card · per-request tracing
          </p>
        </Card>
      </div>

      {/* Model Rate Card — static INR pricing behind every traced request */}
      {(data?.pricing?.length ?? 0) > 0 && (
        <Card className="border-border/80 bg-card/70 overflow-hidden">
          <CardHeader className="p-4 pb-2 border-b border-border/60">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-[14px] font-semibold text-foreground flex items-center gap-2">
                  <DollarSign className="h-4 w-4 text-emerald-500" />
                  Model Pricing — Indian Rupees (₹)
                </CardTitle>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Static rate card applied to every request. Token models bill per 1M tokens;
                  image & video bill a flat fee per generation. Single request capped at{" "}
                  ₹{data?.budget_max_per_request_inr ?? 20}/request.
                </p>
              </div>
              <Badge variant="outline" className="text-[10px] font-mono">
                {data?.pricing_version || summary?.pricing_version || "rate-card"}
              </Badge>
            </div>
          </CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px] border-collapse">
              <thead>
                <tr className="border-b border-border/60 bg-muted/30 text-muted-foreground">
                  <th className="py-2 px-3 font-medium">Model</th>
                  <th className="py-2 px-3 font-medium text-right">Input / 1M</th>
                  <th className="py-2 px-3 font-medium text-right">Output / 1M</th>
                  <th className="py-2 px-3 font-medium text-right">Per-call fee</th>
                  <th className="py-2 px-3 font-medium">Billing unit</th>
                </tr>
              </thead>
              <tbody>
                {(data?.pricing || []).map((row) => (
                  <tr key={row.model} className="border-b border-border/30 hover:bg-muted/20 transition-colors">
                    <td className="py-2 px-3 font-semibold text-foreground whitespace-nowrap">{row.model}</td>
                    <td className="py-2 px-3 text-right font-mono text-muted-foreground">
                      {row.input_per_1m_inr > 0 ? `₹${row.input_per_1m_inr.toFixed(2)}` : "—"}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-muted-foreground">
                      {row.output_per_1m_inr > 0 ? `₹${row.output_per_1m_inr.toFixed(2)}` : "—"}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-emerald-400 font-medium">
                      {row.per_call_inr > 0 ? `₹${row.per_call_inr.toFixed(2)}` : "—"}
                    </td>
                    <td className="py-2 px-3 text-muted-foreground">{row.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Model Distribution & Most Used Model Showcase (Pie Chart Section) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Model Share Pie Chart */}
        <Card className="lg:col-span-7 border-border/80 bg-card/70 flex flex-col justify-between">
          <CardHeader className="p-4 pb-2 border-b border-border/60">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-[14px] font-semibold text-foreground flex items-center gap-2">
                  <PieChartIcon className="h-4 w-4 text-primary" />
                  Model Distribution Share
                </CardTitle>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Proportion of enterprise requests across multimodal models and internal RAG agents
                </p>
              </div>
              <Badge variant="outline" className="text-[10px] font-mono">
                {modelDistribution.length} Models Active
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="p-4 flex flex-col items-center justify-center">
            {modelDistribution.length === 0 ? (
              <div className="h-[250px] flex items-center justify-center text-[12px] text-muted-foreground">
                No model usage records available.
              </div>
            ) : (
              <ChartContainer config={pieChartConfig} className="h-[260px] w-full max-w-[420px]">
                <PieChart>
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        nameKey="name"
                        formatter={(val, name, item) => (
                          <div className="flex items-center justify-between gap-4 text-[11px]">
                            <span className="font-medium text-foreground">{name}:</span>
                            <span className="font-mono text-muted-foreground">
                              {val} reqs ({item?.payload?.percentage ?? 0}%)
                            </span>
                          </div>
                        )}
                      />
                    }
                  />
                  <Pie
                    data={modelDistribution}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={55}
                    outerRadius={88}
                    paddingAngle={3}
                  >
                    {modelDistribution.map((entry) => (
                      <Cell
                        key={entry.name}
                        fill={entry.fill}
                        stroke="hsl(var(--card))"
                        strokeWidth={2}
                      />
                    ))}
                  </Pie>
                  <ChartLegend
                    content={<ChartLegendContent nameKey="name" className="text-[10px] flex-wrap justify-center pt-2 gap-2" />}
                    verticalAlign="bottom"
                  />
                </PieChart>
              </ChartContainer>
            )}
          </CardContent>
        </Card>

        {/* Right: Most Used Model Showcase & Breakdown */}
        <Card className="lg:col-span-5 border-border/80 bg-card/70 flex flex-col justify-between">
          <CardHeader className="p-4 pb-2 border-b border-border/60">
            <div className="flex items-center justify-between">
              <CardTitle className="text-[14px] font-semibold text-foreground flex items-center gap-2">
                <Trophy className="h-4 w-4 text-amber-500" />
                Most Used Model
              </CardTitle>
              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
                Rank #1 Dominance
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              The primary model handling workplace synthesis and employee interactions
            </p>
          </CardHeader>

          <CardContent className="p-4 space-y-4">
            {/* Winning Model Hero Box */}
            <div className="p-3.5 rounded-xl border border-primary/30 bg-primary/5 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-lg bg-primary/20 text-primary">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div>
                    <h4 className="text-[13px] font-bold text-foreground">
                      {mostUsedModel?.name || "Gemini 3.6 Flash"}
                    </h4>
                    <span className="text-[10px] text-muted-foreground">
                      Google Cloud Vertex AI • Global Default
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[18px] font-extrabold text-primary">
                    {mostUsedModel?.percentage || 0}%
                  </span>
                  <div className="text-[9px] text-muted-foreground uppercase font-medium">Share</div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Enterprise Request Share</span>
                  <span className="font-semibold text-foreground">
                    {mostUsedModel?.requests || 0} / {summary?.total_requests || 0} requests
                  </span>
                </div>
                <Progress value={mostUsedModel?.percentage || 0} className="h-2 bg-muted/60" />
              </div>

              <p className="text-[11px] text-muted-foreground leading-relaxed pt-1 border-t border-border/40">
                {mostUsedModel?.description ||
                  "Handles reasoning, live token streaming, code generation, and multi-turn workplace tasks."}
              </p>
            </div>

            {/* Model Ranking Matrix */}
            <div className="space-y-2">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                All Models by Request Volume
              </div>
              <div className="space-y-1.5 max-h-[150px] overflow-y-auto pr-1">
                {modelDistribution.map((m, idx) => (
                  <div
                    key={m.name}
                    className="flex items-center justify-between p-2 rounded-lg border border-border/50 bg-background/50 text-[11px]"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span className="text-[10px] font-mono text-muted-foreground w-4 text-center">
                        #{idx + 1}
                      </span>
                      <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: m.fill }} />
                      <span className="font-medium text-foreground truncate">{m.name}</span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono text-muted-foreground text-[10px]">
                        {m.tokens.toLocaleString()} tok
                      </span>
                      <Badge variant="outline" className="text-[10px] font-mono py-0 px-1.5">
                        {m.requests} ({m.percentage}%)
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 7-Day Activity & Token Trends (Recharts Bar Chart) */}
      {dailyTrend.length > 0 && (
        <Card className="border-border/80 bg-card/70">
          <CardHeader className="p-4 pb-2 border-b border-border/60">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-[14px] font-semibold text-foreground flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-primary" />
                  7-Day AI Activity Trends
                </CardTitle>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Daily enterprise request volume and token throughput across all departments
                </p>
              </div>
              <Badge variant="outline" className="text-[10px] font-mono">
                Past 7 Days
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="p-4">
            <ChartContainer config={barChartConfig} className="h-[220px] w-full">
              <BarChart data={dailyTrend} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11 }}
                  stroke="hsl(var(--muted-foreground))"
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => v.slice(5)}
                />
                <YAxis
                  tick={{ fontSize: 11 }}
                  stroke="hsl(var(--muted-foreground))"
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      formatter={(val, name, item) => (
                        <div className="space-y-1 text-[11px]">
                          <div className="flex justify-between gap-4">
                            <span className="text-muted-foreground">Requests:</span>
                            <span className="font-bold text-foreground">{val}</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-muted-foreground">Tokens:</span>
                            <span className="font-mono text-primary">
                              {item?.payload?.tokens?.toLocaleString() ?? 0}
                            </span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-muted-foreground">Cost:</span>
                            <span className="font-mono text-emerald-400">
                              {fmtINR(item?.payload?.cost_inr ?? 0)}
                            </span>
                          </div>
                        </div>
                      )}
                    />
                  }
                />
                <Bar
                  dataKey="requests"
                  name="Requests"
                  fill="#3b82f6"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={32}
                />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      {/* Employee AI Usage Leaderboard (Which Employee Usage Section) */}
      <Card className="border-border/80 bg-card/70 overflow-hidden">
        <CardHeader className="p-4 border-b border-border/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <CardTitle className="text-[14px] font-semibold text-foreground flex items-center gap-2">
                <Users className="h-4 w-4 text-primary" />
                Employee AI Usage & Leaderboard
              </CardTitle>
              <Badge variant="outline" className="text-[10px]">
                {employeeUsage.length} Team Members
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Breakdown of which employees are utilizing AI capabilities, token consumption, and their preferred model
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                placeholder="Search employee or dept..."
                className="h-8 pl-8 pr-3 text-[11px] w-full sm:w-[200px]"
                value={empSearch}
                onChange={(e) => setEmpSearch(e.target.value)}
              />
            </div>

            <div className="flex items-center gap-1 border border-border/60 rounded-md p-0.5 bg-background/50">
              <Button
                size="sm"
                variant={empSortBy === "requests" ? "secondary" : "ghost"}
                className="h-7 px-2 text-[10px]"
                onClick={() => setEmpSortBy("requests")}
              >
                By Reqs
              </Button>
              <Button
                size="sm"
                variant={empSortBy === "tokens" ? "secondary" : "ghost"}
                className="h-7 px-2 text-[10px]"
                onClick={() => setEmpSortBy("tokens")}
              >
                By Tokens
              </Button>
              <Button
                size="sm"
                variant={empSortBy === "cost" ? "secondary" : "ghost"}
                className="h-7 px-2 text-[10px]"
                onClick={() => setEmpSortBy("cost")}
              >
                By Cost
              </Button>
            </div>
          </div>
        </CardHeader>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[11px] border-collapse">
            <thead>
              <tr className="border-b border-border/60 bg-muted/30 text-muted-foreground">
                <th className="py-2.5 px-3 font-medium w-12 text-center">Rank</th>
                <th className="py-2.5 px-3 font-medium">Employee</th>
                <th className="py-2.5 px-3 font-medium">Department</th>
                <th className="py-2.5 px-3 font-medium text-right">Requests</th>
                <th className="py-2.5 px-3 font-medium text-right">Tokens Consumed</th>
                <th className="py-2.5 px-3 font-medium text-right">Est. Cost</th>
                <th className="py-2.5 px-3 font-medium">Top Model</th>
                <th className="py-2.5 px-3 font-medium text-right">Last Active</th>
              </tr>
            </thead>
            <tbody>
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-muted-foreground">
                    No matching employee AI activity found.
                  </td>
                </tr>
              ) : (
                filteredEmployees.map((emp, idx) => {
                  const rankBadge =
                    idx === 0
                      ? "🥇"
                      : idx === 1
                      ? "🥈"
                      : idx === 2
                      ? "🥉"
                      : `#${idx + 1}`;

                  const reqPct =
                    summary?.total_requests && summary.total_requests > 0
                      ? Math.round((emp.requests / summary.total_requests) * 100)
                      : 0;

                  return (
                    <tr
                      key={emp.user_id}
                      className="border-b border-border/30 hover:bg-muted/20 transition-colors"
                    >
                      {/* Rank */}
                      <td className="py-2.5 px-3 text-center font-mono font-medium text-muted-foreground">
                        {rankBadge}
                      </td>

                      {/* Employee Info */}
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2.5">
                          <Avatar className="h-7 w-7 border border-border">
                            {emp.avatar_url && <AvatarImage src={emp.avatar_url} alt={emp.name} />}
                            <AvatarFallback className="text-[10px] font-semibold bg-primary/10 text-primary">
                              {getInitials(emp.name)}
                            </AvatarFallback>
                          </Avatar>
                          <div>
                            <div className="font-semibold text-foreground text-[12px]">{emp.name}</div>
                            <div className="text-[10px] text-muted-foreground">{emp.email}</div>
                          </div>
                        </div>
                      </td>

                      {/* Department & Designation */}
                      <td className="py-2.5 px-3">
                        <div className="space-y-0.5">
                          <Badge variant="outline" className="text-[10px] py-0 px-1.5 bg-muted/40">
                            {emp.department}
                          </Badge>
                          <div className="text-[10px] text-muted-foreground">{emp.designation}</div>
                        </div>
                      </td>

                      {/* Requests */}
                      <td className="py-2.5 px-3 text-right">
                        <div className="font-bold text-foreground">{emp.requests}</div>
                        <div className="text-[9px] text-muted-foreground">{reqPct}% of total</div>
                      </td>

                      {/* Tokens */}
                      <td className="py-2.5 px-3 text-right font-mono text-foreground">
                        {emp.tokens.toLocaleString()}
                      </td>

                      {/* Est Cost (INR) */}
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-400 font-medium">
                        {fmtINR(emp.cost_inr)}
                      </td>

                      {/* Top Model */}
                      <td className="py-2.5 px-3">
                        <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-border/60 bg-background/60 text-[10px]">
                          <div
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: emp.top_model_color }}
                          />
                          <span className="font-medium text-foreground truncate max-w-[130px]">
                            {emp.top_model}
                          </span>
                        </div>
                      </td>

                      {/* Last Active */}
                      <td className="py-2.5 px-3 text-right font-mono text-muted-foreground text-[10px] whitespace-nowrap">
                        {emp.last_active
                          ? new Date(emp.last_active).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "—"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Recent Activity Log Table */}
      <Card className="border-border/80 bg-card/70 overflow-hidden">
        <div className="p-3 border-b border-border/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-medium text-foreground flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-primary" /> Recent AI Audit Logs
            </h3>
            <Badge variant="outline" className="text-[10px]">
              Last {filteredLogs.length} traced requests
            </Badge>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto">
            {["all", "chat", "web", "image", "video", "policy"].map((modeKey) => (
              <Button
                key={modeKey}
                size="sm"
                variant={filterMode === modeKey ? "secondary" : "ghost"}
                className="h-6 px-2 text-[10px] capitalize"
                onClick={() => setFilterMode(modeKey)}
              >
                {modeKey}
              </Button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[11px] border-collapse">
            <thead>
              <tr className="border-b border-border/60 bg-muted/30 text-muted-foreground">
                <th className="py-2 px-3 font-medium">Timestamp</th>
                <th className="py-2 px-3 font-medium">Employee</th>
                <th className="py-2 px-3 font-medium">Modality</th>
                <th className="py-2 px-3 font-medium">Model</th>
                <th className="py-2 px-3 font-medium">Input (prompt)</th>
                <th className="py-2 px-3 font-medium">Tokens</th>
                <th className="py-2 px-3 font-medium">Latency</th>
                <th className="py-2 px-3 font-medium">Cost (₹)</th>
                <th className="py-2 px-3 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-6 text-center text-muted-foreground">
                    No requests logged yet. Start a conversation in AI Studio to populate records.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr
                    key={log.id}
                    className="border-b border-border/30 hover:bg-muted/20 transition-colors"
                  >
                    <td className="py-2 px-3 font-mono text-muted-foreground whitespace-nowrap">
                      {log.created_at
                        ? new Date(log.created_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })
                        : "—"}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap font-medium text-foreground">
                      <div>{log.employee_name || "Employee"}</div>
                      {log.user_email && (
                        <div className="text-[10px] text-muted-foreground font-normal">{log.user_email}</div>
                      )}
                    </td>
                    <td className="py-2 px-3">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border ${getModeBadgeClass(
                          log.mode
                        )}`}
                      >
                        {getModeIcon(log.mode)}
                        {log.mode.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-medium text-foreground whitespace-nowrap">
                      {log.model}
                    </td>
                    <td className="py-2 px-3 text-muted-foreground max-w-[220px]">
                      <span className="line-clamp-2 block" title={log.prompt_preview || ""}>
                        {log.prompt_preview || "—"}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono text-foreground">
                      {log.total_tokens.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 font-mono text-muted-foreground">
                      {log.latency_ms} ms
                    </td>
                    <td className="py-2 px-3 font-mono text-emerald-400">
                      {fmtINR(log.cost_inr)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" /> {log.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

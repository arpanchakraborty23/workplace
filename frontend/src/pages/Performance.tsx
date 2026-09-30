import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  TrendingUp,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Calendar,
  ChevronRight,
  ChevronLeft,
  LayoutGrid,
  Table as TableIcon,
  Search,
  Award,
  Sparkles,
  BarChart3,
  Activity,
  FileText,
  Briefcase,
  X,
  ExternalLink,
  Target,
  ArrowUpRight,
  UserCheck,
  Building2,
  CalendarRange,
  FolderOpen,
  Eye,
  Download,
  HardDrive,
  Loader2,
} from "lucide-react";
import { PageShell, KpiStrip, StatCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { BarChart, Bar, LineChart, Line, PieChart as RePieChart, Pie, Cell, XAxis, YAxis, CartesianGrid } from "recharts";
import { getToken, apiList, openSignedFile } from "@/lib/api";
import { FilePreview } from "@/components/FilePreview";
import { useAuth } from "@/contexts/AuthContext";
import { initials } from "@/hooks/use-workplace";

const API = import.meta.env.VITE_API_URL || "http://localhost:8000";

const getAuthHeader = (): Record<string, string> => {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

interface TeamAverages {
  avg_score: number;
  avg_completion_rate: number;
  avg_punctuality_rate: number;
  total_hours: number;
  total_employees: number;
  period_start: string;
  period_end: string;
  prev_avg_score?: number | null;
  prev_avg_completion_rate?: number | null;
  avg_cycle_days?: number | null;
  total_completed?: number;
}

interface CriteriaEcho {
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
}

interface CompanyBlock {
  throughput: { total_completed: number; per_sub_period: { label: string; completed: number }[] };
  on_time_rate: number;
  tier_histogram: Record<string, number>;
  absenteeism_rate: number;
  avg_hours_fulfillment: number;
  projects: { total: number; active: number; completed: number; overdue: number };
  top_contributors: { user_id: string; full_name: string; contribution_share: number }[];
}

interface ScoreDeltas {
  score: number | null;
  completion_rate: number | null;
}

interface EmployeeSummary {
  user_id: string;
  full_name: string;
  email: string | null;
  avatar_url: string | null;
  department: string;
  designation: string;
  emp_no: string | null;
  role: string;
  score: number;
  tier: string;
  tasks_total: number;
  tasks_completed: number;
  tasks_overdue: number;
  completion_rate: number;
  on_time_rate: number;
  present_days: number;
  late_days: number;
  wfh_days: number;
  attendance_rate: number;
  punctuality_rate: number;
  logged_hours: number;
  target_hours: number;
  hours_fulfillment: number;
  contribution_share?: number;
  projects_count?: number;
  high_impact_completed?: number;
  impact_score?: number;
  avg_cycle_days?: number | null;
  rework_rate?: number;
  checklist_depth?: number | null;
  collaboration?: { comments: number; files: number; meetings: number; total: number };
  worksheet_consistency?: number;
  deltas?: ScoreDeltas;
}

interface TeamSummaryResponse {
  team_averages: TeamAverages;
  employees: EmployeeSummary[];
  company?: CompanyBlock;
  criteria?: CriteriaEcho;
}

interface EmployeeDetailResponse {
  profile: {
    user_id: string;
    full_name: string;
    email: string | null;
    avatar_url: string | null;
    department: string;
    designation: string;
    emp_no: string | null;
    role: string;
    join_date: string | null;
  };
  score: number;
  tier: string;
  period: {
    type: string;
    year: number;
    period: string | null;
    start_date: string;
    end_date: string;
    working_days: number;
  };
  metrics: {
    tasks_total: number;
    tasks_completed: number;
    tasks_overdue: number;
    completion_rate: number;
    on_time_rate: number;
    present_days: number;
    late_days: number;
    wfh_days: number;
    half_days: number;
    attendance_rate: number;
    punctuality_rate: number;
    logged_hours: number;
    target_hours: number;
    hours_fulfillment: number;
    approved_leaves: number;
    high_impact_completed?: number;
    impact_score?: number;
    avg_cycle_days?: number | null;
    rework_rate?: number;
    checklist_depth?: number | null;
    worksheet_consistency?: number;
    contribution_share?: number;
    collaboration?: { comments: number; files: number; meetings: number; total: number };
  };
  task_status_distribution: { name: string; value: number; fill: string }[];
  task_priority_distribution: { name: string; value: number; fill: string }[];
  timeline: {
    label: string;
    period_key: string;
    tasks_completed: number;
    tasks_created: number;
    hours_logged: number;
    punctuality_rate: number;
  }[];
  recent_tasks: {
    id: string;
    title: string;
    status: string;
    priority: string;
    due_date: string | null;
    project_name: string | null;
  }[];
  attendance_log: {
    date: string;
    check_in: string | null;
    check_out: string | null;
    status: string;
    work_minutes: number;
    is_late: boolean;
  }[];
  worksheet_highlights: {
    date: string;
    total_hours: number;
    entries: {
      task_title: string;
      hours: number;
      description: string;
    }[];
  }[];
  observations: {
    strengths: string[];
    growth_areas: string[];
    recommendation: string;
  };
  project_contributions?: {
    project_id: string | null;
    project_name: string;
    completed: number;
    total: number;
    share_pct: number;
    high_impact: number;
    role_in_project: string;
  }[];
  major_work?: {
    id: string;
    title: string;
    project_name: string;
    priority: string;
    due_date: string | null;
  }[];
  deltas?: ScoreDeltas;
  criteria?: CriteriaEcho;
}

const timelineChartConfig: ChartConfig = {
  tasks_completed: { label: "Tasks Done", color: "hsl(142, 70%, 45%)" },
  hours_logged: { label: "Hours Logged", color: "hsl(217, 91%, 60%)" },
};

const statusChartConfig: ChartConfig = {
  Done: { label: "Done", color: "hsl(142, 70%, 40%)" },
  "In Progress": { label: "In Progress", color: "hsl(38, 92%, 50%)" },
  "To Do": { label: "To Do", color: "hsl(234, 55%, 60%)" },
  Blocked: { label: "Blocked", color: "hsl(0, 72%, 51%)" },
};

const priorityChartConfig: ChartConfig = {
  Urgent: { label: "Urgent", color: "hsl(0, 72%, 51%)" },
  High: { label: "High", color: "hsl(25, 95%, 53%)" },
  Medium: { label: "Medium", color: "hsl(38, 92%, 50%)" },
  Low: { label: "Low", color: "hsl(142, 70%, 40%)" },
};

const TIER_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  Outstanding: {
    bg: "bg-emerald-500/10 dark:bg-emerald-500/15",
    text: "text-emerald-700 dark:text-emerald-400",
    border: "border-emerald-500/30",
  },
  "Exceeds Expectations": {
    bg: "bg-blue-500/10 dark:bg-blue-500/15",
    text: "text-blue-700 dark:text-blue-400",
    border: "border-blue-500/30",
  },
  "Meets Expectations": {
    bg: "bg-amber-500/10 dark:bg-amber-500/15",
    text: "text-amber-700 dark:text-amber-400",
    border: "border-amber-500/30",
  },
  "Needs Improvement": {
    bg: "bg-rose-500/10 dark:bg-rose-500/15",
    text: "text-rose-700 dark:text-rose-400",
    border: "border-rose-500/30",
  },
};

const getTierColor = (tier: string) =>
  TIER_COLORS[tier] || {
    bg: "bg-muted/50",
    text: "text-muted-foreground",
    border: "border-border",
  };

const getScoreColor = (score: number) => {
  if (score >= 90) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 75) return "text-blue-600 dark:text-blue-400";
  if (score >= 60) return "text-amber-600 dark:text-amber-400";
  return "text-rose-600 dark:text-rose-400";
};

const getScoreProgressBg = (score: number) => {
  if (score >= 90) return "bg-emerald-500";
  if (score >= 75) return "bg-blue-500";
  if (score >= 60) return "bg-amber-500";
  return "bg-rose-500";
};

function DeltaBadge({ value, suffix = "" }: { value: number | null | undefined; suffix?: string }) {
  if (value == null) return null;
  if (value === 0)
    return <span className="text-muted-foreground text-[10px] font-medium">• 0{suffix}</span>;
  const up = value > 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[10px] font-medium ${
        up ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
      }`}
    >
      {up ? "▲" : "▼"} {Math.abs(Math.round(value * 10) / 10)}{suffix}
    </span>
  );
}

const QUARTERS = [
  { value: "Q1", label: "Q1 (Jan - Mar)" },
  { value: "Q2", label: "Q2 (Apr - Jun)" },
  { value: "Q3", label: "Q3 (Jul - Sep)" },
  { value: "Q4", label: "Q4 (Oct - Dec)" },
];

const MONTHS = [
  { value: "1", label: "January" },
  { value: "2", label: "February" },
  { value: "3", label: "March" },
  { value: "4", label: "April" },
  { value: "5", label: "May" },
  { value: "6", label: "June" },
  { value: "7", label: "July" },
  { value: "8", label: "August" },
  { value: "9", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
];

const WEEKS = [
  { value: "1", label: "Week 1 (1–7)" },
  { value: "2", label: "Week 2 (8–14)" },
  { value: "3", label: "Week 3 (15–21)" },
  { value: "4", label: "Week 4 (22–28)" },
  { value: "5", label: "Week 5 (29+)" },
];

type PeriodType = "yearly" | "quarterly" | "monthly" | "weekly";
type DrillTab = "overview" | "projects" | "tasks" | "attendance" | "worksheet" | "files" | "insights";

export default function Performance() {
  const { user } = useAuth();

  // Top-level period filters
  const [periodType, setPeriodType] = useState<PeriodType>("yearly");
  const [year, setYear] = useState<number>(2026);
  const [period, setPeriod] = useState<string>("Q1");
  const [week, setWeek] = useState<string>("1");

  // Search & view controls
  const [q, setQ] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [tierFilter, setTierFilter] = useState("all");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");

  // Drilldown modal state
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [drillPeriodType, setDrillPeriodType] = useState<PeriodType>("yearly");
  const [drillPeriod, setDrillPeriod] = useState<string>("Q1");
  const [drillWeek, setDrillWeek] = useState<string>("1");
  const [drillTab, setDrillTab] = useState<DrillTab>("overview");
  const [previewFile, setPreviewFile] = useState<any>(null);
  const [fileSearch, setFileSearch] = useState("");

  // Keep drill period synced when first opening
  const openDrilldown = (userId: string) => {
    setSelectedUserId(userId);
    setDrillPeriodType(periodType);
    setDrillPeriod(period);
    setDrillWeek(week);
    setDrillTab("overview");
    setFileSearch("");
  };

  // Fetch deliverables & uploaded workplace files for the selected employee
  const { data: employeeFiles = [], isLoading: filesLoading } = useQuery<any[]>({
    queryKey: ["performance", "employee-files", selectedUserId],
    enabled: !!selectedUserId,
    queryFn: async () => {
      if (!selectedUserId) return [];
      try {
        const rows = await apiList<any>(
          "workplace_files",
          `eq__user_id=${selectedUserId}&order=created_at.desc&limit=100`
        );
        return rows || [];
      } catch (err) {
        console.error("Failed to load employee files:", err);
        return [];
      }
    },
  });

  // 0. Backend liveness gate — the page never shows synthesized data.
  // When health fails, queries stay disabled and an explicit error renders.
  const {
    data: health,
    isLoading: healthLoading,
    error: healthError,
    refetch: refetchHealth,
  } = useQuery<{ ok: boolean }>({
    queryKey: ["performance", "health"],
    retry: false,
    queryFn: async () => {
      const res = await fetch(`${API}/api/performance/health`, { headers: getAuthHeader() });
      if (!res.ok) throw new Error(`Performance service returned ${res.status}`);
      return await res.json();
    },
  });
  const backendDown = !!healthError || (health !== undefined && !health?.ok);

  // 1. Fetch team summary from backend (sole source of truth — no mock fallback)
  const {
    data: teamData,
    isLoading: teamLoading,
    error: teamError,
    refetch: refetchTeam,
  } = useQuery<TeamSummaryResponse>({
    queryKey: ["performance", "team-summary", periodType, year, periodType === "yearly" ? "all" : period, week],
    enabled: !backendDown,
    queryFn: async () => {
      const pParam = periodType !== "yearly" ? `&period=${period}` : "";
      const wParam = periodType === "weekly" ? `&week=${week}` : "";
      const headers = getAuthHeader();
      const res = await fetch(
        `${API}/api/performance/team-summary?period_type=${periodType}&year=${year}${pParam}${wParam}`,
        { headers }
      );
      if (!res.ok) {
        if (res.status === 403) throw new Error("Access Denied: Admin has not granted you access to HR Performance Analytics.");
        throw new Error(`Team summary request failed (${res.status})`);
      }
      return await res.json();
    },
  });

  // 2. Fetch single employee detail for drilldown modal (no mock fallback)
  const {
    data: empDetail,
    isLoading: detailLoading,
    error: detailError,
    refetch: refetchDetail,
  } = useQuery<EmployeeDetailResponse>({
    queryKey: [
      "performance",
      "employee",
      selectedUserId,
      drillPeriodType,
      year,
      drillPeriodType === "yearly" ? "all" : drillPeriod,
      drillWeek,
    ],
    enabled: !!selectedUserId && !backendDown,
    queryFn: async () => {
      const pParam = drillPeriodType !== "yearly" ? `&period=${drillPeriod}` : "";
      const wParam = drillPeriodType === "weekly" ? `&week=${drillWeek}` : "";
      const headers = getAuthHeader();
      const res = await fetch(
        `${API}/api/performance/employee/${selectedUserId}?period_type=${drillPeriodType}&year=${year}${pParam}${wParam}`,
        { headers }
      );
      if (!res.ok) throw new Error(`Employee detail request failed (${res.status})`);
      return await res.json();
    },
  });

  // Extract unique departments for filter dropdown
  const departments = useMemo(() => {
    if (!teamData?.employees) return [];
    const depts = new Set<string>();
    teamData.employees.forEach((e) => {
      if (e.department) depts.add(e.department);
    });
    return Array.from(depts);
  }, [teamData]);

  // Filtered employees list
  const filteredEmployees = useMemo(() => {
    if (!teamData?.employees) return [];
    return teamData.employees.filter((e) => {
      const matchesQ =
        !q ||
        [e.full_name, e.email, e.department, e.designation, e.emp_no]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase());

      const matchesDept = deptFilter === "all" || e.department === deptFilter;
      const matchesTier = tierFilter === "all" || e.tier === tierFilter;
      return matchesQ && matchesDept && matchesTier;
    });
  }, [teamData, q, deptFilter, tierFilter]);

  // Employee navigation inside drilldown
  const currentIndex = useMemo(() => {
    if (!selectedUserId) return -1;
    return filteredEmployees.findIndex((e) => e.user_id === selectedUserId);
  }, [selectedUserId, filteredEmployees]);

  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < filteredEmployees.length - 1;

  const pageLoading = healthLoading || (teamLoading && !teamData);
  const pageError: string | null = backendDown
    ? "The performance service is unreachable. Check that the backend is running and retry."
    : teamError instanceof Error
    ? teamError.message
    : teamError
    ? "Failed to load performance analytics."
    : null;

  const retryPage = () => {
    refetchHealth();
    refetchTeam();
  };

  const goToPrev = () => {
    if (hasPrev) setSelectedUserId(filteredEmployees[currentIndex - 1].user_id);
  };
  const goToNext = () => {
    if (hasNext) setSelectedUserId(filteredEmployees[currentIndex + 1].user_id);
  };

  const currentEmpSummary = useMemo(() => {
    if (!selectedUserId) return null;
    return filteredEmployees.find((e) => e.user_id === selectedUserId) || null;
  }, [selectedUserId, filteredEmployees]);

  return (
    <PageShell
      title="Performance Analytics"
      actions={
        <div className="flex items-center gap-2">
          {/* Period Type Segmented Switcher */}
          <div className="flex items-center rounded-md border border-border bg-muted/40 p-0.5 text-[11px]">
            <button
              onClick={() => setPeriodType("yearly")}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                periodType === "yearly" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Yearly
            </button>
            <button
              onClick={() => setPeriodType("quarterly")}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                periodType === "quarterly" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Quarterly
            </button>
            <button
              onClick={() => setPeriodType("monthly")}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                periodType === "monthly" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Monthly
            </button>
            <button
              onClick={() => {
                setPeriodType("weekly");
                if (!MONTHS.some((m) => m.value === period)) {
                  setPeriod(String(new Date().getMonth() + 1));
                }
                setWeek("1");
              }}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                periodType === "weekly" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Weekly
            </button>
          </div>

          {/* Year selector */}
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="h-7 w-[80px] text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="2026">2026</SelectItem>
              <SelectItem value="2025">2025</SelectItem>
              <SelectItem value="2024">2024</SelectItem>
            </SelectContent>
          </Select>

          {/* Sub-period selector (Quarter or Month) */}
          {periodType === "quarterly" && (
            <Select value={period} onValueChange={setPeriod}>
              <SelectTrigger className="h-7 w-[125px] text-[11px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {QUARTERS.map((q) => (
                  <SelectItem key={q.value} value={q.value}>
                    {q.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {periodType === "monthly" && (
            <Select value={period} onValueChange={setPeriod}>
              <SelectTrigger className="h-7 w-[115px] text-[11px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONTHS.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {periodType === "weekly" && (
            <>
              <Select value={period} onValueChange={setPeriod}>
                <SelectTrigger className="h-7 w-[105px] text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MONTHS.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label.slice(0, 3)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={week} onValueChange={setWeek}>
                <SelectTrigger className="h-7 w-[120px] text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WEEKS.map((w) => (
                    <SelectItem key={w.value} value={w.value}>
                      {w.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}

          {/* View Mode Toggle */}
          <div className="flex items-center rounded border border-border">
            <button
              onClick={() => setViewMode("cards")}
              className={`h-7 px-2 ${viewMode === "cards" ? "bg-muted" : ""}`}
              title="Cards Grid"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setViewMode("table")}
              className={`h-7 px-2 ${viewMode === "table" ? "bg-muted" : ""}`}
              title="Compact Matrix Table"
            >
              <TableIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      }
    >
      {pageLoading ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="rounded-md border border-border bg-card h-[92px] animate-pulse" />
            ))}
          </div>
          <div className="flex items-center gap-2 text-[12px] text-muted-foreground py-8 justify-center">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading performance analytics…
          </div>
        </div>
      ) : pageError ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-8 text-center space-y-2">
          <AlertTriangle className="h-6 w-6 text-destructive mx-auto" />
          <p className="text-[13px] font-medium text-foreground">Performance data unavailable</p>
          <p className="text-[11px] text-muted-foreground max-w-md mx-auto">{pageError}</p>
          <Button size="sm" variant="outline" className="h-7 text-[12px] mt-2" onClick={retryPage}>
            Retry
          </Button>
        </div>
      ) : (
        <>
      {/* 1. Team-wide KPI strip */}
      <KpiStrip
        cells={[
          <StatCard
            key="avg-score"
            label="Avg Team Score"
            value={
              <div className="flex items-baseline gap-2">
                <span>{teamData?.team_averages?.avg_score ?? "—"}</span>
                <span className="text-[12px] text-muted-foreground font-normal">/ 100</span>
              </div>
            }
            hint="Weighted composite index"
            icon={Award}
            delta={
              teamData?.team_averages?.prev_avg_score != null
                ? `${teamData.team_averages.avg_score - teamData.team_averages.prev_avg_score >= 0 ? "+" : ""}${Math.round((teamData.team_averages.avg_score - teamData.team_averages.prev_avg_score) * 10) / 10} vs prev`
                : undefined
            }
            deltaTone={
              teamData?.team_averages?.prev_avg_score != null &&
              teamData.team_averages.avg_score - teamData.team_averages.prev_avg_score < 0
                ? "down"
                : "up"
            }
            tone={
              (teamData?.team_averages?.avg_score || 0) >= 80
                ? "success"
                : (teamData?.team_averages?.avg_score || 0) >= 65
                ? "primary"
                : "warning"
            }
          />,
          <StatCard
            key="task-rate"
            label="Task Completion"
            value={`${teamData?.team_averages?.avg_completion_rate ?? "—"}%`}
            hint="Delivered vs assigned"
            icon={CheckCircle2}
            delta={
              teamData?.team_averages?.prev_avg_completion_rate != null
                ? `${teamData.team_averages.avg_completion_rate - teamData.team_averages.prev_avg_completion_rate >= 0 ? "+" : ""}${Math.round((teamData.team_averages.avg_completion_rate - teamData.team_averages.prev_avg_completion_rate) * 10) / 10}% vs prev`
                : undefined
            }
            deltaTone={
              teamData?.team_averages?.prev_avg_completion_rate != null &&
              teamData.team_averages.avg_completion_rate - teamData.team_averages.prev_avg_completion_rate < 0
                ? "down"
                : "up"
            }
            tone={
              (teamData?.team_averages?.avg_completion_rate || 0) >= 80
                ? "success"
                : (teamData?.team_averages?.avg_completion_rate || 0) >= 60
                ? "primary"
                : "warning"
            }
          />,
          <StatCard
            key="punctuality"
            label="Punctuality Rate"
            value={`${teamData?.team_averages?.avg_punctuality_rate ?? "—"}%`}
            hint="On-time check-in record"
            icon={Clock}
            tone={
              (teamData?.team_averages?.avg_punctuality_rate || 0) >= 90
                ? "success"
                : (teamData?.team_averages?.avg_punctuality_rate || 0) >= 75
                ? "primary"
                : "warning"
            }
          />,
          <StatCard
            key="total-hours"
            label="Work Hours Logged"
            value={`${Math.round(teamData?.team_averages?.total_hours || 0).toLocaleString()}h`}
            hint={`Across ${teamData?.team_averages?.total_employees || 0} team members`}
            icon={Activity}
            tone="info"
          />,
        ]}
      />

      {/* 1b. Company Growth (delivery-based proxy) */}
      {teamData?.company && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[12px] font-medium text-muted-foreground uppercase tracking-wider">
              Company Growth
            </h3>
            {teamData.company.top_contributors.length > 0 && (
              <p className="text-[11px] text-muted-foreground">
                Top contributors:{" "}
                {teamData.company.top_contributors
                  .map((c) => `${c.full_name} (${c.contribution_share}%)`)
                  .join(" • ")}
              </p>
            )}
          </div>
          <KpiStrip
            cells={[
              <StatCard
                key="throughput"
                label="Delivery Throughput"
                value={teamData.company.throughput.total_completed}
                hint={`${teamData.company.on_time_rate}% on-time delivery org-wide`}
                icon={TrendingUp}
                tone="success"
              />,
              <StatCard
                key="projects"
                label="Project Health"
                value={`${teamData.company.projects.active}/${teamData.company.projects.total}`}
                hint={`${teamData.company.projects.completed} done • ${teamData.company.projects.overdue} overdue`}
                icon={Briefcase}
                tone={teamData.company.projects.overdue > 0 ? "warning" : "info"}
              />,
              <StatCard
                key="absent"
                label="Absenteeism"
                value={`${teamData.company.absenteeism_rate}%`}
                hint={`${teamData.company.avg_hours_fulfillment}% avg hours fulfillment`}
                icon={UserCheck}
                tone={teamData.company.absenteeism_rate > 10 ? "warning" : "success"}
              />,
              <StatCard
                key="talent"
                label="Top Talent"
                value={teamData.company.tier_histogram["Outstanding"] || 0}
                hint={`Outstanding • E:${teamData.company.tier_histogram["Exceeds Expectations"] || 0} M:${teamData.company.tier_histogram["Meets Expectations"] || 0} N:${teamData.company.tier_histogram["Needs Improvement"] || 0}`}
                icon={Award}
                tone="primary"
              />,
            ]}
          />
          {teamData.company.throughput.per_sub_period.length > 0 && (
            <div className="rounded-md border border-border bg-card p-4">
              <div className="mb-2">
                <h4 className="text-[13px] font-medium">Delivery Trend</h4>
                <p className="text-[11px] text-muted-foreground">Tasks completed per sub-period</p>
              </div>
              <ChartContainer
                config={{ completed: { label: "Completed", color: "hsl(142, 70%, 45%)" } }}
                className="h-[150px] w-full"
              >
                <BarChart
                  data={teamData.company.throughput.per_sub_period}
                  margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
                  <YAxis tick={{ fontSize: 10 }} allowDecimals={false} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="completed" name="Completed" fill="hsl(142, 70%, 45%)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ChartContainer>
            </div>
          )}
          {teamData.criteria?.effective_from && (
            <p className="text-[10px] text-muted-foreground">
              Scoring criteria set by admin • effective{" "}
              {new Date(teamData.criteria.effective_from).toLocaleDateString()} • weights C:
              {teamData.criteria.weights.completion} / O:{teamData.criteria.weights.on_time} / P:
              {teamData.criteria.weights.punctuality} / H:{teamData.criteria.weights.hours}
            </p>
          )}
        </div>
      )}

      {/* 2. Search & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1 max-w-xl">
          <div className="relative w-full max-w-xs">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search employee, title, dept..."
              className="h-7 pl-7 text-[12px]"
            />
          </div>

          {/* Department Filter */}
          <Select value={deptFilter} onValueChange={setDeptFilter}>
            <SelectTrigger className="h-7 w-[130px] text-[11px]">
              <SelectValue placeholder="All Depts" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Depts</SelectItem>
              {departments.map((d) => (
                <SelectItem key={d} value={d}>
                  {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Tier Filter */}
          <Select value={tierFilter} onValueChange={setTierFilter}>
            <SelectTrigger className="h-7 w-[145px] text-[11px]">
              <SelectValue placeholder="All Tiers" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Tiers</SelectItem>
              <SelectItem value="Outstanding">Outstanding (90+)</SelectItem>
              <SelectItem value="Exceeds Expectations">Exceeds Exp. (75-89)</SelectItem>
              <SelectItem value="Meets Expectations">Meets Exp. (60-74)</SelectItem>
              <SelectItem value="Needs Improvement">Needs Impr. (&lt;60)</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="text-[11px] text-muted-foreground">
          Showing <span className="font-medium text-foreground">{filteredEmployees.length}</span> of{" "}
          <span>{teamData?.employees.length || 0}</span> members
        </div>
      </div>

      {/* 3. Employee Matrix Views */}
      {filteredEmployees.length === 0 ? (
        <EmptyState text="No employee records found. Try adjusting your search query, department, or tier filter." />
      ) : viewMode === "cards" ? (
        /* CARDS GRID VIEW */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filteredEmployees.map((emp) => {
            const tierStyle = getTierColor(emp.tier);
            return (
              <div
                key={emp.user_id}
                onClick={() => openDrilldown(emp.user_id)}
                className="group relative flex flex-col justify-between rounded-lg border border-border bg-card p-4 hover:border-primary/50 hover:shadow-md transition-all cursor-pointer"
              >
                <div>
                  {/* Top Header: Avatar + Info + Score Badge */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar className="h-9 w-9 shrink-0 border border-border">
                        {emp.avatar_url && <AvatarImage src={emp.avatar_url} alt={emp.full_name} />}
                        <AvatarFallback className="text-[11px] font-medium bg-muted text-foreground">
                          {initials(emp.full_name)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-[13px] font-medium leading-tight truncate group-hover:text-primary transition-colors">
                            {emp.full_name}
                          </h3>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate leading-snug">
                          {emp.designation || emp.department}
                        </p>
                      </div>
                    </div>

                    {/* Circular / Pill Score Badge */}
                    <div className="text-right shrink-0">
                      <div
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[12px] font-semibold tracking-tight border ${tierStyle.bg} ${tierStyle.text} ${tierStyle.border}`}
                      >
                        <Award className="h-3 w-3 mr-1" />
                        {emp.score.toFixed(1)}
                      </div>
                      <div className="text-[9px] text-muted-foreground uppercase tracking-wider mt-0.5 font-medium">
                        {emp.tier}
                      </div>
                      <DeltaBadge value={emp.deltas?.score} />
                    </div>
                  </div>

                  {/* Department & Employee ID Pill */}
                  <div className="flex items-center gap-1.5 mt-2.5">
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-muted/60 text-muted-foreground">
                      <Building2 className="h-2.5 w-2.5 mr-1" />
                      {emp.department}
                    </span>
                    {emp.emp_no && (
                      <span className="text-[10px] text-muted-foreground/70 font-mono">
                        {emp.emp_no}
                      </span>
                    )}
                  </div>

                  {/* Metrics Section */}
                  <div className="mt-3.5 space-y-2.5 border-t border-border/60 pt-3">
                    {/* Task Progress */}
                    <div>
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-muted-foreground flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3 text-muted-foreground" /> Tasks Delivered
                        </span>
                        <span className="font-medium text-[11px]">
                          {emp.tasks_completed}/{emp.tasks_total}{" "}
                          <span className="text-muted-foreground font-normal">({emp.completion_rate}%)</span>
                        </span>
                      </div>
                      <Progress value={emp.completion_rate} className="h-1.5" />
                    </div>

                    {/* Contribution & Impact */}
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-muted-foreground">
                        Contribution <span className="font-medium text-foreground">{emp.contribution_share ?? "—"}%</span>
                      </span>
                      <span className="text-muted-foreground">
                        <span className="font-medium text-foreground">{emp.high_impact_completed ?? 0}</span> major
                        {" • "}
                        {emp.avg_cycle_days != null ? `${emp.avg_cycle_days}d cycle` : "no cycle data"}
                      </span>
                    </div>

                    {/* Attendance & Hours Pill Matrix */}
                    <div className="grid grid-cols-2 gap-2 text-[11px] pt-0.5">
                      <div className="flex items-center justify-between rounded bg-muted/30 px-2 py-1 border border-border/40">
                        <span className="text-muted-foreground flex items-center gap-1">
                          <Clock className="h-3 w-3" /> Punctual
                        </span>
                        <span className="font-medium">{emp.punctuality_rate}%</span>
                      </div>
                      <div className="flex items-center justify-between rounded bg-muted/30 px-2 py-1 border border-border/40">
                        <span className="text-muted-foreground flex items-center gap-1">
                          <Activity className="h-3 w-3" /> Hours
                        </span>
                        <span className="font-medium">
                          {emp.logged_hours}h{" "}
                          <span className="text-[9px] text-muted-foreground">/{emp.target_hours}h</span>
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Card Footer Action */}
                <div className="mt-3.5 pt-2.5 border-t border-border/40 flex items-center justify-between text-[11px]">
                  <span className="text-muted-foreground text-[10px]">
                    {emp.tasks_overdue > 0 ? (
                      <span className="text-amber-500 font-medium inline-flex items-center gap-1">
                        <AlertTriangle className="h-2.5 w-2.5" /> {emp.tasks_overdue} overdue
                      </span>
                    ) : (
                      <span className="text-emerald-500/90 inline-flex items-center gap-0.5">
                        <CheckCircle2 className="h-2.5 w-2.5" /> No overdue tasks
                      </span>
                    )}
                  </span>
                  <span className="text-primary font-medium inline-flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                    View Full Analysis <ChevronRight className="h-3 w-3" />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* COMPACT TABLE MATRIX VIEW */
        <div className="rounded-md border border-border overflow-hidden bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead className="bg-muted/50 text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Employee</th>
                  <th className="px-4 py-2.5 font-medium">Department</th>
                  <th className="px-4 py-2.5 font-medium text-center">Score &amp; Tier</th>
                  <th className="px-4 py-2.5 font-medium">Task Completion</th>
                  <th className="px-4 py-2.5 font-medium text-center">Punctuality</th>
                  <th className="px-4 py-2.5 font-medium text-center">Hours Logged</th>
                  <th className="px-4 py-2.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredEmployees.map((emp) => {
                  const tierStyle = getTierColor(emp.tier);
                  return (
                    <tr
                      key={emp.user_id}
                      onClick={() => openDrilldown(emp.user_id)}
                      className="hover:bg-muted/40 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <Avatar className="h-7 w-7">
                            {emp.avatar_url && <AvatarImage src={emp.avatar_url} alt={emp.full_name} />}
                            <AvatarFallback className="text-[10px]">{initials(emp.full_name)}</AvatarFallback>
                          </Avatar>
                          <div>
                            <div className="font-medium text-foreground hover:text-primary transition-colors">
                              {emp.full_name}
                            </div>
                            <div className="text-[10px] text-muted-foreground">{emp.designation}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] bg-muted/60">
                          {emp.department}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${tierStyle.bg} ${tierStyle.text} ${tierStyle.border}`}
                        >
                          {emp.score.toFixed(1)}
                        </div>
                        <div className="text-[9px] text-muted-foreground mt-0.5">{emp.tier}</div>
                        <DeltaBadge value={emp.deltas?.score} />
                      </td>
                      <td className="px-4 py-3 min-w-[140px]">
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span>{emp.tasks_completed}/{emp.tasks_total}</span>
                          <span className="text-muted-foreground">{emp.completion_rate}%</span>
                        </div>
                        <Progress value={emp.completion_rate} className="h-1.5" />
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="font-medium">{emp.punctuality_rate}%</span>
                        <div className="text-[9px] text-muted-foreground">{emp.late_days} late days</div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="font-medium">{emp.logged_hours}h</span>
                        <div className="text-[9px] text-muted-foreground">/ {emp.target_hours}h target</div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button size="sm" variant="ghost" className="h-7 text-[11px] gap-1 hover:text-primary">
                          <span>Details</span>
                          <ChevronRight className="h-3 w-3" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
       )}
      </>)}

      {/* 4. FULL EMPLOYEE PERFORMANCE DRILLDOWN DIALOG */}
      <Dialog open={!!selectedUserId} onOpenChange={(open) => !open && setSelectedUserId(null)}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto p-0 gap-0 border-border">
          {detailLoading && !empDetail ? (
            <div className="flex items-center justify-center gap-2 text-[12px] text-muted-foreground py-16">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading employee analysis…
            </div>
          ) : detailError && !empDetail ? (
            <div className="p-8 text-center space-y-2">
              <AlertTriangle className="h-6 w-6 text-destructive mx-auto" />
              <p className="text-[13px] font-medium text-foreground">Employee detail unavailable</p>
              <p className="text-[11px] text-muted-foreground">
                {detailError instanceof Error ? detailError.message : "Failed to load employee detail."}
              </p>
              <Button size="sm" variant="outline" className="h-7 text-[12px] mt-2" onClick={() => refetchDetail()}>
                Retry
              </Button>
            </div>
          ) : (
            empDetail && (
            <div className="flex flex-col">
              {/* Drilldown Header Banner */}
              <div className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur px-6 py-3.5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar className="h-11 w-11 shrink-0 border-2 border-border">
                    {empDetail.profile.avatar_url && (
                      <AvatarImage src={empDetail.profile.avatar_url} alt={empDetail.profile.full_name} />
                    )}
                    <AvatarFallback className="text-[13px] font-medium bg-muted">
                      {initials(empDetail.profile.full_name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <DialogTitle className="text-[16px] font-semibold truncate leading-tight">
                        {empDetail.profile.full_name}
                      </DialogTitle>
                      <Badge variant="outline" className="text-[10px] uppercase font-mono tracking-wider">
                        {empDetail.profile.emp_no || "EMP"}
                      </Badge>
                    </div>
                    <p className="text-[12px] text-muted-foreground truncate leading-snug">
                      {empDetail.profile.designation || "Team Member"} • {empDetail.profile.department}
                    </p>
                  </div>
                </div>

                {/* Sub-period Switcher & Employee Navigator */}
                <div className="flex items-center gap-2 shrink-0">
                  {/* Previous / Next employee navigator */}
                  <div className="flex items-center rounded border border-border">
                    <button
                      onClick={goToPrev}
                      disabled={!hasPrev}
                      className="h-7 px-2 hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Previous Employee"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="text-[11px] px-2 text-muted-foreground border-x border-border">
                      {currentIndex + 1} / {filteredEmployees.length}
                    </span>
                    <button
                      onClick={goToNext}
                      disabled={!hasNext}
                      className="h-7 px-2 hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Next Employee"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <button
                    onClick={() => setSelectedUserId(null)}
                    className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted ml-1"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Timeframe Bar inside Drilldown */}
              <div className="px-6 py-2.5 bg-muted/20 border-b border-border flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <CalendarRange className="h-3.5 w-3.5" />
                  <span>Analysis Period:</span>
                  <span className="font-medium text-foreground">
                    {empDetail.period.start_date} to {empDetail.period.end_date}
                  </span>
                  <span>({empDetail.period.working_days} working days)</span>
                </div>

                {/* Period Controls for Drilldown */}
                <div className="flex items-center gap-2">
                  <div className="flex items-center rounded-md border border-border bg-background p-0.5 text-[11px]">
                    <button
                      onClick={() => setDrillPeriodType("yearly")}
                      className={`px-2 py-0.5 rounded font-medium ${
                        drillPeriodType === "yearly" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Yearly
                    </button>
                    <button
                      onClick={() => setDrillPeriodType("quarterly")}
                      className={`px-2 py-0.5 rounded font-medium ${
                        drillPeriodType === "quarterly" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Quarterly
                    </button>
                    <button
                      onClick={() => setDrillPeriodType("monthly")}
                      className={`px-2 py-0.5 rounded font-medium ${
                        drillPeriodType === "monthly" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Monthly
                    </button>
                    <button
                      onClick={() => {
                        setDrillPeriodType("weekly");
                        if (!MONTHS.some((m) => m.value === drillPeriod)) {
                          setDrillPeriod(String(new Date().getMonth() + 1));
                        }
                        setDrillWeek("1");
                      }}
                      className={`px-2 py-0.5 rounded font-medium ${
                        drillPeriodType === "weekly" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Weekly
                    </button>
                  </div>

                  {drillPeriodType === "quarterly" && (
                    <Select value={drillPeriod} onValueChange={setDrillPeriod}>
                      <SelectTrigger className="h-6 w-[90px] text-[11px] bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {QUARTERS.map((q) => (
                          <SelectItem key={q.value} value={q.value}>
                            {q.value}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}

                  {drillPeriodType === "monthly" && (
                    <Select value={drillPeriod} onValueChange={setDrillPeriod}>
                      <SelectTrigger className="h-6 w-[100px] text-[11px] bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {MONTHS.map((m) => (
                          <SelectItem key={m.value} value={m.value}>
                            {m.label.slice(0, 3)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}

                  {drillPeriodType === "weekly" && (
                    <>
                      <Select value={drillPeriod} onValueChange={setDrillPeriod}>
                        <SelectTrigger className="h-6 w-[80px] text-[11px] bg-background">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {MONTHS.map((m) => (
                            <SelectItem key={m.value} value={m.value}>
                              {m.label.slice(0, 3)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select value={drillWeek} onValueChange={setDrillWeek}>
                        <SelectTrigger className="h-6 w-[72px] text-[11px] bg-background">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {WEEKS.map((w) => (
                            <SelectItem key={w.value} value={w.value}>
                              W{w.value}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </>
                  )}
                </div>
              </div>

              {/* Main Drilldown Content */}
              <div className="p-6 space-y-6">
                {/* 4 Score / Metric Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {/* Score Card */}
                  <div className="rounded-lg border border-border bg-card p-3.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="font-medium uppercase tracking-wider">Performance Index</span>
                      <Award className="h-3.5 w-3.5" />
                    </div>
                    <div className="my-2 flex items-baseline gap-2">
                      <span className={`text-[26px] font-bold leading-none ${getScoreColor(empDetail.score)}`}>
                        {empDetail.score.toFixed(1)}
                      </span>
                      <span className="text-[12px] text-muted-foreground">/ 100</span>
                    </div>
                    <div>
                      <div
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          getTierColor(empDetail.tier).bg
                        } ${getTierColor(empDetail.tier).text} ${getTierColor(empDetail.tier).border}`}
                      >
                        {empDetail.tier}
                      </div>
                      <div className="mt-1">
                        <DeltaBadge value={empDetail.deltas?.score} suffix=" vs prev" />
                      </div>
                    </div>
                  </div>

                  {/* Task Card */}
                  <div className="rounded-lg border border-border bg-card p-3.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="font-medium uppercase tracking-wider">Task Velocity</span>
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    </div>
                    <div className="my-2">
                      <span className="text-[24px] font-semibold leading-none">
                        {empDetail.metrics.tasks_completed}{" "}
                        <span className="text-[14px] text-muted-foreground font-normal">
                          / {empDetail.metrics.tasks_total}
                        </span>
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span>{empDetail.metrics.completion_rate}% Delivered</span>
                        <span>{empDetail.metrics.on_time_rate}% On-Time</span>
                      </div>
                      <Progress value={empDetail.metrics.completion_rate} className="h-1.5" />
                    </div>
                  </div>

                  {/* Attendance Card */}
                  <div className="rounded-lg border border-border bg-card p-3.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="font-medium uppercase tracking-wider">Attendance &amp; Punctuality</span>
                      <Clock className="h-3.5 w-3.5 text-blue-500" />
                    </div>
                    <div className="my-2">
                      <span className="text-[24px] font-semibold leading-none">
                        {empDetail.metrics.punctuality_rate}%
                      </span>
                      <span className="text-[11px] text-muted-foreground ml-1.5 font-normal">punctual</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground flex items-center justify-between">
                      <span>{empDetail.metrics.present_days} present</span>
                      <span>{empDetail.metrics.wfh_days} WFH</span>
                      <span className="text-amber-500">{empDetail.metrics.late_days} late</span>
                    </div>
                  </div>

                  {/* Hours Card */}
                  <div className="rounded-lg border border-border bg-card p-3.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="font-medium uppercase tracking-wider">Work Hours</span>
                      <Activity className="h-3.5 w-3.5 text-purple-500" />
                    </div>
                    <div className="my-2">
                      <span className="text-[24px] font-semibold leading-none">
                        {Math.round(empDetail.metrics.logged_hours)}h
                      </span>
                      <span className="text-[13px] text-muted-foreground font-normal">
                        {" "}
                        / {Math.round(empDetail.metrics.target_hours)}h
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span>Fulfillment</span>
                        <span className="font-medium">{empDetail.metrics.hours_fulfillment}%</span>
                      </div>
                      <Progress value={Math.min(100, empDetail.metrics.hours_fulfillment)} className="h-1.5" />
                    </div>
                  </div>
                </div>

                {/* Visual Charts: Timeline + Task Status + Task Priority */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  {/* Timeline Chart */}
                  <div className="lg:col-span-2 rounded-lg border border-border bg-card p-4">
                    <div className="flex items-center justify-between mb-3">
                      <div>
                        <h4 className="text-[13px] font-medium">Activity &amp; Productivity Trend</h4>
                        <p className="text-[11px] text-muted-foreground">
                          Tasks completed and hours logged across sub-periods
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-[11px]">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Tasks Done
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full bg-blue-500" /> Hours Logged
                        </span>
                      </div>
                    </div>
                    {empDetail.timeline.length === 0 ? (
                      <div className="h-[200px] flex items-center justify-center text-[12px] text-muted-foreground">
                        No activity points in this period
                      </div>
                    ) : (
                      <ChartContainer config={timelineChartConfig} className="h-[200px] w-full">
                        <BarChart data={empDetail.timeline} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.15} />
                          <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                          <YAxis yAxisId="left" tick={{ fontSize: 10 }} />
                          <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10 }} />
                          <ChartTooltip content={<ChartTooltipContent />} />
                          <Bar
                            yAxisId="left"
                            dataKey="tasks_completed"
                            name="Tasks Done"
                            fill="hsl(142, 70%, 45%)"
                            radius={[3, 3, 0, 0]}
                          />
                          <Bar
                            yAxisId="right"
                            dataKey="hours_logged"
                            name="Hours Logged"
                            fill="hsl(217, 91%, 60%)"
                            radius={[3, 3, 0, 0]}
                          />
                        </BarChart>
                      </ChartContainer>
                    )}
                  </div>

                  {/* Task Status & Priority Distribution */}
                  <div className="rounded-lg border border-border bg-card p-4 flex flex-col justify-between">
                    <div>
                      <h4 className="text-[13px] font-medium">Task Portfolio</h4>
                      <p className="text-[11px] text-muted-foreground mb-3">Status breakdown in period</p>

                      <ChartContainer config={statusChartConfig} className="h-[150px] w-full">
                        <RePieChart>
                          <Pie
                            data={empDetail.task_status_distribution}
                            dataKey="value"
                            nameKey="name"
                            innerRadius={36}
                            outerRadius={56}
                            paddingAngle={3}
                          >
                            {empDetail.task_status_distribution.map((entry, index) => (
                              <Cell key={`cell-${index}`} fill={entry.fill} />
                            ))}
                          </Pie>
                          <ChartTooltip content={<ChartTooltipContent />} />
                        </RePieChart>
                      </ChartContainer>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-border/60 text-[10px]">
                      {empDetail.task_status_distribution.map((item) => (
                        <div key={item.name} className="flex items-center justify-between">
                          <span className="flex items-center gap-1 text-muted-foreground">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.fill }} />
                            {item.name}
                          </span>
                          <span className="font-semibold">{item.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Tabbed Drilldown Sections: Tasks, Attendance, Worksheet, AI Insights */}
                <Tabs value={drillTab} onValueChange={(v) => setDrillTab(v as DrillTab)} className="space-y-3">
                  <TabsList className="h-8 bg-muted/60 p-0.5">
                    <TabsTrigger value="overview" className="h-7 text-[11px] px-3 gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-primary" /> AI Insights &amp; Growth
                    </TabsTrigger>
                    <TabsTrigger value="projects" className="h-7 text-[11px] px-3 gap-1.5">
                      <Briefcase className="h-3.5 w-3.5" /> Projects &amp; Major Work
                    </TabsTrigger>
                    <TabsTrigger value="tasks" className="h-7 text-[11px] px-3 gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Tasks ({empDetail.recent_tasks.length})
                    </TabsTrigger>
                    <TabsTrigger value="attendance" className="h-7 text-[11px] px-3 gap-1.5">
                      <Clock className="h-3.5 w-3.5" /> Attendance Log
                    </TabsTrigger>
                    <TabsTrigger value="worksheet" className="h-7 text-[11px] px-3 gap-1.5">
                      <FileText className="h-3.5 w-3.5" /> Worksheet Log
                    </TabsTrigger>
                    <TabsTrigger value="files" className="h-7 text-[11px] px-3 gap-1.5">
                      <FolderOpen className="h-3.5 w-3.5 text-primary" /> Deliverables & Files ({employeeFiles.length})
                    </TabsTrigger>
                  </TabsList>

                  {/* AI OBSERVATIONS & ACTIONABLE RECOMMENDATIONS */}
                  <TabsContent value="overview" className="space-y-3 mt-0">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {/* Strengths Card */}
                      <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4 space-y-2">
                        <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium text-[12px]">
                          <Award className="h-4 w-4" /> Demonstrated Strengths
                        </div>
                        <ul className="space-y-1.5 text-[11px] text-muted-foreground">
                          {empDetail.observations.strengths.map((str, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <span className="text-emerald-500 font-bold mt-0.5">✓</span>
                              <span>{str}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Growth Opportunities */}
                      <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-4 space-y-2">
                        <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-medium text-[12px]">
                          <Target className="h-4 w-4" /> Focus Areas &amp; Growth Potential
                        </div>
                        <ul className="space-y-1.5 text-[11px] text-muted-foreground">
                          {empDetail.observations.growth_areas.map((ga, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <span className="text-amber-500 font-bold mt-0.5">→</span>
                              <span>{ga}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Actionable Manager Recommendation */}
                    <div className="rounded-lg border border-primary/20 bg-primary/5 p-3.5 flex items-start gap-2.5">
                      <Sparkles className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                      <div>
                        <div className="text-[12px] font-medium text-foreground">
                          Manager &amp; HR 1-on-1 Guidance
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          {empDetail.observations.recommendation}
                        </div>
                      </div>
                    </div>
                  </TabsContent>

                  {/* PROJECTS & MAJOR WORK TAB */}
                  <TabsContent value="projects" className="mt-0 space-y-3">
                    <div className="rounded-md border border-border p-4">
                      <h4 className="text-[13px] font-medium">Project Contributions</h4>
                      <p className="text-[11px] text-muted-foreground mb-3">
                        Share of completed work per project in this period
                      </p>
                      {(!empDetail.project_contributions || empDetail.project_contributions.length === 0) ? (
                        <p className="text-[12px] text-muted-foreground py-4 text-center">
                          No project-scoped tasks in this period
                        </p>
                      ) : (
                        <div className="space-y-3">
                          {empDetail.project_contributions.map((pc) => (
                            <div key={pc.project_id || pc.project_name}>
                              <div className="flex items-center justify-between text-[11px] mb-1">
                                <span className="font-medium text-foreground">
                                  {pc.project_name}{" "}
                                  <span className="text-muted-foreground font-normal">
                                    • {pc.role_in_project} • {pc.completed}/{pc.total} done
                                    {pc.high_impact > 0 && ` • ${pc.high_impact} major`}
                                  </span>
                                </span>
                                <span className="font-medium">{pc.share_pct}%</span>
                              </div>
                              <Progress value={Math.min(100, pc.share_pct)} className="h-1.5" />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-md border border-border p-4">
                      <h4 className="text-[13px] font-medium">Major Work Delivered</h4>
                      <p className="text-[11px] text-muted-foreground mb-3">
                        Completed high-priority tasks, ordered by impact
                      </p>
                      {(!empDetail.major_work || empDetail.major_work.length === 0) ? (
                        <p className="text-[12px] text-muted-foreground py-4 text-center">
                          No major (urgent/high) deliveries in this period
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {empDetail.major_work.map((m) => (
                            <div
                              key={m.id}
                              className="text-[11px] flex items-center justify-between gap-3 rounded bg-muted/20 border border-border/50 px-2.5 py-1.5"
                            >
                              <div className="min-w-0">
                                <span className="font-medium text-foreground truncate block">{m.title}</span>
                                <span className="text-muted-foreground text-[10px]">{m.project_name}</span>
                              </div>
                              <span
                                className={`shrink-0 inline-block px-1.5 py-0.5 rounded text-[9px] uppercase font-semibold ${
                                  m.priority === "urgent"
                                    ? "bg-rose-500/10 text-rose-500"
                                    : "bg-orange-500/10 text-orange-500"
                                }`}
                              >
                                {m.priority}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </TabsContent>

                  {/* TASKS TAB */}
                  <TabsContent value="tasks" className="mt-0 space-y-2.5">
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
                      <div className="rounded bg-muted/30 border border-border/40 px-2.5 py-1.5">
                        <div className="text-muted-foreground">Avg cycle time</div>
                        <div className="font-medium text-[13px]">
                          {empDetail.metrics.avg_cycle_days != null ? `${empDetail.metrics.avg_cycle_days}d` : "—"}
                        </div>
                      </div>
                      <div className="rounded bg-muted/30 border border-border/40 px-2.5 py-1.5">
                        <div className="text-muted-foreground">Rework (blocked)</div>
                        <div className="font-medium text-[13px]">{empDetail.metrics.rework_rate ?? "—"}%</div>
                      </div>
                      <div className="rounded bg-muted/30 border border-border/40 px-2.5 py-1.5">
                        <div className="text-muted-foreground">Major delivered</div>
                        <div className="font-medium text-[13px]">
                          {empDetail.metrics.high_impact_completed ?? 0}
                          {empDetail.metrics.impact_score != null && (
                            <span className="text-muted-foreground font-normal"> ({empDetail.metrics.impact_score} pts)</span>
                          )}
                        </div>
                      </div>
                      <div className="rounded bg-muted/30 border border-border/40 px-2.5 py-1.5">
                        <div className="text-muted-foreground">Checklist depth</div>
                        <div className="font-medium text-[13px]">
                          {empDetail.metrics.checklist_depth != null ? `${empDetail.metrics.checklist_depth}%` : "—"}
                        </div>
                      </div>
                    </div>
                    <div className="rounded-md border border-border overflow-hidden">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-muted/50 text-[10px] uppercase text-muted-foreground border-b border-border">
                          <tr>
                            <th className="px-3 py-2 font-medium">Task Title</th>
                            <th className="px-3 py-2 font-medium">Project</th>
                            <th className="px-3 py-2 font-medium">Priority</th>
                            <th className="px-3 py-2 font-medium">Due Date</th>
                            <th className="px-3 py-2 font-medium text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {empDetail.recent_tasks.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                                No tasks found in this timeframe
                              </td>
                            </tr>
                          ) : (
                            empDetail.recent_tasks.map((t) => (
                              <tr key={t.id} className="hover:bg-muted/30">
                                <td className="px-3 py-2 font-medium text-foreground">{t.title}</td>
                                <td className="px-3 py-2 text-muted-foreground">{t.project_name || "—"}</td>
                                <td className="px-3 py-2">
                                  <span
                                    className={`inline-block px-1.5 py-0.5 rounded text-[9px] uppercase font-semibold ${
                                      t.priority === "urgent"
                                        ? "bg-rose-500/10 text-rose-500"
                                        : t.priority === "high"
                                        ? "bg-orange-500/10 text-orange-500"
                                        : "bg-muted text-muted-foreground"
                                    }`}
                                  >
                                    {t.priority}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-muted-foreground font-mono text-[10px]">
                                  {t.due_date || "No date"}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <Badge
                                    variant={t.status === "done" ? "default" : "secondary"}
                                    className="text-[10px] font-normal"
                                  >
                                    {t.status}
                                  </Badge>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </TabsContent>

                  {/* ATTENDANCE TAB */}
                  <TabsContent value="attendance" className="mt-0">
                    <div className="rounded-md border border-border overflow-hidden">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-muted/50 text-[10px] uppercase text-muted-foreground border-b border-border">
                          <tr>
                            <th className="px-3 py-2 font-medium">Date</th>
                            <th className="px-3 py-2 font-medium">Check-In</th>
                            <th className="px-3 py-2 font-medium">Check-Out</th>
                            <th className="px-3 py-2 font-medium">Work Duration</th>
                            <th className="px-3 py-2 font-medium text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {empDetail.attendance_log.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                                No attendance records logged in this timeframe
                              </td>
                            </tr>
                          ) : (
                            empDetail.attendance_log.map((a, i) => (
                              <tr key={i} className="hover:bg-muted/30">
                                <td className="px-3 py-2 font-mono text-muted-foreground">{a.date}</td>
                                <td className="px-3 py-2 font-mono">{a.check_in || "—"}</td>
                                <td className="px-3 py-2 font-mono">{a.check_out || "—"}</td>
                                <td className="px-3 py-2">
                                  {Math.floor(a.work_minutes / 60)}h {a.work_minutes % 60}m
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <span
                                    className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium capitalize ${
                                      a.is_late
                                        ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                        : a.status === "wfh"
                                        ? "bg-blue-500/15 text-blue-600 dark:text-blue-400"
                                        : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                    }`}
                                  >
                                    {a.is_late ? "Late" : a.status}
                                  </span>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </TabsContent>

                  {/* WORKSHEET TAB */}
                  <TabsContent value="worksheet" className="mt-0 space-y-2.5">
                    {empDetail.worksheet_highlights.length === 0 ? (
                      <div className="rounded-md border border-border p-6 text-center text-[12px] text-muted-foreground">
                        No worksheet entries recorded for this period
                      </div>
                    ) : (
                      empDetail.worksheet_highlights.map((day, i) => (
                        <div key={i} className="rounded-md border border-border p-3 space-y-2 bg-muted/10">
                          <div className="flex items-center justify-between text-[11px] pb-1.5 border-b border-border/50">
                            <span className="font-medium font-mono text-foreground">{day.date}</span>
                            <span className="text-muted-foreground font-medium">{day.total_hours}h logged</span>
                          </div>
                          <div className="space-y-1.5">
                            {day.entries.map((entry, j) => (
                              <div key={j} className="text-[11px] flex items-baseline justify-between gap-3">
                                <div>
                                  <span className="font-medium text-foreground">{entry.task_title}: </span>
                                  <span className="text-muted-foreground">{entry.description}</span>
                                </div>
                                <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                                  {entry.hours}h
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))
                    )}
                  </TabsContent>

                  {/* DELIVERABLES & FILES TAB */}
                  <TabsContent value="files" className="mt-0 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-border bg-muted/20 text-[11px]">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground">
                          {employeeFiles.length} Deliverables & Work Files
                        </span>
                        <span className="text-muted-foreground">•</span>
                        <span className="text-muted-foreground font-mono text-[10px]">
                          {(employeeFiles.reduce((acc: number, f: any) => acc + (f.file_size || 0), 0) / (1024 * 1024)).toFixed(2)} MB storage
                        </span>
                      </div>
                      <div className="relative w-48">
                        <Search className="h-3 w-3 absolute left-2.5 top-2 text-muted-foreground" />
                        <Input
                          placeholder="Search files..."
                          value={fileSearch}
                          onChange={(e) => setFileSearch(e.target.value)}
                          className="h-7 text-[11px] pl-7"
                        />
                      </div>
                    </div>

                    {filesLoading ? (
                      <div className="py-12 text-center text-[12px] text-muted-foreground">
                        Loading employee deliverables...
                      </div>
                    ) : employeeFiles.length === 0 ? (
                      <div className="rounded-md border border-border p-8 text-center space-y-2">
                        <FolderOpen className="h-8 w-8 text-muted-foreground/40 mx-auto" />
                        <p className="text-[12px] font-medium text-foreground">No files uploaded yet</p>
                        <p className="text-[11px] text-muted-foreground">
                          Files uploaded to tasks, worksheets, and project workspaces by this employee will appear here.
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-md border border-border overflow-hidden">
                        <table className="w-full text-left text-[11px]">
                          <thead className="bg-muted/50 text-[10px] uppercase text-muted-foreground border-b border-border">
                            <tr>
                              <th className="px-3 py-2 font-medium">Deliverable / File Name</th>
                              <th className="px-3 py-2 font-medium">Category</th>
                              <th className="px-3 py-2 font-medium">Size</th>
                              <th className="px-3 py-2 font-medium">Uploaded At</th>
                              <th className="px-3 py-2 font-medium text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {employeeFiles
                              .filter((f: any) =>
                                !fileSearch.trim() ||
                                (f.file_name || "").toLowerCase().includes(fileSearch.toLowerCase()) ||
                                (f.category || "").toLowerCase().includes(fileSearch.toLowerCase())
                              )
                              .map((f: any) => {
                                const ext = (f.file_name || "").split(".").pop()?.toUpperCase() || "FILE";
                                const sizeStr =
                                  f.file_size > 1024 * 1024
                                    ? (f.file_size / (1024 * 1024)).toFixed(1) + " MB"
                                    : Math.max(1, Math.round((f.file_size || 0) / 1024)) + " KB";
                                return (
                                  <tr key={f.id} className="hover:bg-muted/30 transition-colors">
                                    <td className="px-3 py-2 font-medium text-foreground">
                                      <div className="flex items-center gap-2 max-w-[280px]">
                                        <Badge variant="outline" className="h-5 px-1 text-[9px] font-mono shrink-0">
                                          {ext}
                                        </Badge>
                                        <span className="truncate" title={f.file_name}>
                                          {f.file_name}
                                        </span>
                                      </div>
                                    </td>
                                    <td className="px-3 py-2">
                                      <Badge variant="secondary" className="text-[9px] capitalize">
                                        {f.category || f.source || "Workplace"}
                                      </Badge>
                                    </td>
                                    <td className="px-3 py-2 font-mono text-[10px] text-muted-foreground">
                                      {sizeStr}
                                    </td>
                                    <td className="px-3 py-2 text-muted-foreground text-[10px]">
                                      {f.created_at ? new Date(f.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—"}
                                    </td>
                                    <td className="px-3 py-2 text-right">
                                      <div className="inline-flex items-center gap-1">
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          className="h-6 px-2 text-[10px] gap-1 hover:text-primary cursor-pointer"
                                          onClick={() => setPreviewFile({ name: f.file_name, path: f.file_path, type: f.mime_type || "" })}
                                        >
                                          <Eye className="h-3 w-3" /> Preview
                                        </Button>
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          className="h-6 px-2 text-[10px] gap-1 hover:text-foreground cursor-pointer"
                                          onClick={() => openSignedFile({ file_path: f.file_path, file_name: f.file_name })}
                                        >
                                          <Download className="h-3 w-3" /> Download
                                        </Button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </TabsContent>
                </Tabs>

                {empDetail.criteria && (
                  <p className="text-[10px] text-muted-foreground pt-1 border-t border-border/50">
                    Criteria set by admin
                    {empDetail.criteria.effective_from &&
                      ` • effective ${new Date(empDetail.criteria.effective_from).toLocaleDateString()}`}{" "}
                    • weights C:{empDetail.criteria.weights.completion} / O:
                    {empDetail.criteria.weights.on_time} / P:{empDetail.criteria.weights.punctuality}{" "}
                    / H:{empDetail.criteria.weights.hours} • tiers{" "}
                    {empDetail.criteria.cutoffs.outstanding}/{empDetail.criteria.cutoffs.exceeds}/
                    {empDetail.criteria.cutoffs.meets}
                  </p>
                )}
              </div>
            </div>
            )
          )}
        </DialogContent>
      </Dialog>

      {/* Interactive In-Browser File Preview Modal */}
      {previewFile && (
        <FilePreview
          file={previewFile}
          open={!!previewFile}
          onOpenChange={(o) => !o && setPreviewFile(null)}
        />
      )}
    </PageShell>
  );
}

import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "@/lib/api";
import { toast } from "sonner";
import {
  HardDrive,
  FileText,
  AlertTriangle,
  CheckCircle2,
  Settings2,
  Search,
  Users,
  Loader2,
  PieChart as PieIcon,
  BarChart3,
  Infinity,
  Database,
  Pencil,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";

type StorageOverview = {
  total_bytes: number;
  total_files: number;
  default_quota_mb: number;
  breakdown: Array<{
    category: string;
    size_bytes: number;
    count: number;
    percentage: number;
    color: string;
  }>;
  top_consumers: Array<{
    user_id: string;
    full_name: string;
    avatar_url?: string;
    department?: string;
    used_bytes: number;
    file_count: number;
  }>;
};

type StorageUser = {
  user_id: string;
  full_name: string;
  email?: string;
  avatar_url?: string;
  department?: string;
  designation?: string;
  emp_no?: string;
  used_bytes: number;
  quota_bytes: number;
  is_unlimited: boolean;
  usage_percentage: number;
  file_count: number;
  status: "normal" | "warning" | "critical" | "exceeded" | "unlimited";
};

export function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(i >= 2 ? 1 : 0))} ${sizes[i]}`;
}

export function StorageAdminTab() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  // Edit user quota state
  const [editUser, setEditUser] = useState<StorageUser | null>(null);
  const [quotaInputVal, setQuotaInputVal] = useState<number>(2);
  const [quotaUnit, setQuotaUnit] = useState<"GB" | "MB">("GB");
  const [isUnlimited, setIsUnlimited] = useState<boolean>(false);
  const [savingQuota, setSavingQuota] = useState(false);

  // Edit default company quota
  const [showDefaultDialog, setShowDefaultDialog] = useState(false);
  const [defaultMbVal, setDefaultMbVal] = useState(2048);
  const [savingDefault, setSavingDefault] = useState(false);

  // Data fetching
  const { data: overview, isLoading: overviewLoading } = useQuery<StorageOverview>({
    queryKey: ["storage", "overview"],
    queryFn: () => apiGet<StorageOverview>("/api/storage/overview"),
  });

  const { data: users = [], isLoading: usersLoading } = useQuery<StorageUser[]>({
    queryKey: ["storage", "users"],
    queryFn: () => apiGet<StorageUser[]>("/api/storage/users"),
  });

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      const matchesSearch = [u.full_name, u.email, u.department, u.designation]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase());
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "warning" && (u.status === "warning" || u.status === "critical" || u.status === "exceeded")) ||
        u.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [users, search, statusFilter]);

  const openEditUser = (u: StorageUser) => {
    setEditUser(u);
    setIsUnlimited(u.is_unlimited);
    if (u.is_unlimited) {
      setQuotaInputVal(2);
      setQuotaUnit("GB");
    } else {
      const gb = u.quota_bytes / (1024 * 1024 * 1024);
      if (gb >= 1 && Number.isInteger(gb)) {
        setQuotaInputVal(gb);
        setQuotaUnit("GB");
      } else {
        const mb = Math.round(u.quota_bytes / (1024 * 1024));
        if (mb >= 1024 && mb % 1024 === 0) {
          setQuotaInputVal(mb / 1024);
          setQuotaUnit("GB");
        } else {
          setQuotaInputVal(mb);
          setQuotaUnit("MB");
        }
      }
    }
  };

  const handleSaveUserQuota = async () => {
    if (!editUser) return;
    setSavingQuota(true);
    try {
      const bytes = isUnlimited
        ? 0
        : quotaUnit === "GB"
        ? Math.round(quotaInputVal * 1024 * 1024 * 1024)
        : Math.round(quotaInputVal * 1024 * 1024);

      await apiPut(`/api/storage/users/${editUser.user_id}/quota`, {
        quota_bytes: bytes,
        is_unlimited: isUnlimited,
      });

      toast.success(`Storage quota updated for ${editUser.full_name}`);
      queryClient.invalidateQueries({ queryKey: ["storage"] });
      setEditUser(null);
    } catch (err: any) {
      toast.error(err?.message || "Failed to update quota");
    } finally {
      setSavingQuota(false);
    }
  };

  const handleSaveDefaultQuota = async () => {
    setSavingDefault(true);
    try {
      await apiPut("/api/storage/default-quota", {
        default_quota_mb: Number(defaultMbVal),
      });
      toast.success("Default storage quota updated");
      queryClient.invalidateQueries({ queryKey: ["storage"] });
      setShowDefaultDialog(false);
    } catch (err: any) {
      toast.error(err?.message || "Failed to update default quota");
    } finally {
      setSavingDefault(false);
    }
  };

  const topConsumersChartData = useMemo(() => {
    if (!overview?.top_consumers) return [];
    return overview.top_consumers.slice(0, 6).map((c) => ({
      name: c.full_name.split(" ")[0],
      fullName: c.full_name,
      mb: Math.round((c.used_bytes / (1024 * 1024)) * 10) / 10,
    }));
  }, [overview]);

  const loading = overviewLoading || usersLoading;

  if (loading && !overview) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mr-2" />
        <span className="text-[13px] text-muted-foreground">Loading storage analytics…</span>
      </div>
    );
  }

  const defaultQuotaFormatted = overview?.default_quota_mb
    ? overview.default_quota_mb >= 1024
      ? `${(overview.default_quota_mb / 1024).toFixed(0)} GB`
      : `${overview.default_quota_mb} MB`
    : "2 GB";

  return (
    <div className="space-y-6 px-4 md:px-6 py-4">
      {/* ── Headline Summary KPI Cards ── */}
      <div>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-[13px] font-semibold tracking-tight text-foreground flex items-center gap-1.5">
              <Database className="h-4 w-4 text-primary" /> Storage Governance & Restriction
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Monitor organization-wide storage usage, configure per-user upload limits, and prevent storage exhaustion.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setDefaultMbVal(overview?.default_quota_mb || 2048);
              setShowDefaultDialog(true);
            }}
            className="h-7 text-[11px] gap-1.5 self-start sm:self-auto"
          >
            <Settings2 className="h-3 w-3" /> Set Default Quota ({defaultQuotaFormatted})
          </Button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-md border border-border bg-card p-3">
            <div className="flex items-center justify-between text-muted-foreground mb-1">
              <span className="text-[10px] uppercase tracking-wider font-medium">Total Storage Used</span>
              <HardDrive className="h-3.5 w-3.5 text-primary" />
            </div>
            <div className="text-[18px] font-semibold text-foreground">
              {formatBytes(overview?.total_bytes || 0)}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Across all workplace files</p>
          </div>

          <div className="rounded-md border border-border bg-card p-3">
            <div className="flex items-center justify-between text-muted-foreground mb-1">
              <span className="text-[10px] uppercase tracking-wider font-medium">Workplace Files</span>
              <FileText className="h-3.5 w-3.5 text-blue-400" />
            </div>
            <div className="text-[18px] font-semibold text-foreground">
              {overview?.total_files || 0}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Documents, media & archives</p>
          </div>

          <div className="rounded-md border border-border bg-card p-3">
            <div className="flex items-center justify-between text-muted-foreground mb-1">
              <span className="text-[10px] uppercase tracking-wider font-medium">Default User Quota</span>
              <Settings2 className="h-3.5 w-3.5 text-amber-400" />
            </div>
            <div className="text-[18px] font-semibold text-foreground">
              {defaultQuotaFormatted}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Assigned to new employees</p>
          </div>

          <div className="rounded-md border border-border bg-card p-3">
            <div className="flex items-center justify-between text-muted-foreground mb-1">
              <span className="text-[10px] uppercase tracking-wider font-medium">Active Accounts</span>
              <Users className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="text-[18px] font-semibold text-foreground">
              {users.length}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">
              {users.filter((u) => u.status === "warning" || u.status === "critical" || u.status === "exceeded").length} near/over limit
            </p>
          </div>
        </div>
      </div>

      {/* ── Charts: File Type Usage & Top Consumers ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Donut Chart: Usage by File Type */}
        <div className="lg:col-span-7 rounded-md border border-border bg-card p-3.5">
          <div className="flex items-center justify-between border-b border-border pb-2.5 mb-3">
            <div className="flex items-center gap-1.5">
              <PieIcon className="h-3.5 w-3.5 text-primary" />
              <span className="text-[12px] font-medium text-foreground">Storage by File Type</span>
            </div>
            <span className="text-[10px] text-muted-foreground">
              Total {formatBytes(overview?.total_bytes || 0)}
            </span>
          </div>

          {overview?.breakdown && overview.breakdown.length > 0 ? (
            <div className="flex flex-col sm:flex-row items-center gap-4">
              <div className="w-48 h-48 shrink-0 relative">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={overview.breakdown}
                      dataKey="size_bytes"
                      nameKey="category"
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={75}
                      paddingAngle={2}
                    >
                      {overview.breakdown.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} stroke="transparent" />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: any, name: any, item: any) => [
                        `${formatBytes(Number(value))} (${item.payload.percentage}%)`,
                        item.payload.category,
                      ]}
                      contentStyle={{
                        backgroundColor: "hsl(var(--card))",
                        borderColor: "hsl(var(--border))",
                        fontSize: "11px",
                        borderRadius: "6px",
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center">
                  <span className="text-[10px] text-muted-foreground uppercase font-medium">Types</span>
                  <span className="text-[14px] font-bold text-foreground">{overview.breakdown.length}</span>
                </div>
              </div>

              {/* Legend with byte sizes & counts */}
              <div className="flex-1 w-full grid grid-cols-2 gap-2 text-[11px]">
                {overview.breakdown.map((b) => (
                  <div key={b.category} className="flex items-center gap-2 p-1.5 rounded border border-border/50 bg-muted/20">
                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-foreground truncate">{b.category}</span>
                        <span className="text-muted-foreground text-[10px]">{b.percentage}%</span>
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {formatBytes(b.size_bytes)} · {b.count} files
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-12 text-center text-[12px] text-muted-foreground">
              No files uploaded yet to calculate distribution.
            </div>
          )}
        </div>

        {/* Bar Chart: Top Storage Consumers */}
        <div className="lg:col-span-5 rounded-md border border-border bg-card p-3.5">
          <div className="flex items-center justify-between border-b border-border pb-2.5 mb-3">
            <div className="flex items-center gap-1.5">
              <BarChart3 className="h-3.5 w-3.5 text-primary" />
              <span className="text-[12px] font-medium text-foreground">Top Storage Consumers (MB)</span>
            </div>
            <span className="text-[10px] text-muted-foreground">Ranked by disk size</span>
          </div>

          {topConsumersChartData.length > 0 ? (
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={topConsumersChartData}
                  layout="vertical"
                  margin={{ top: 0, right: 20, left: 35, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="hsl(var(--border))" />
                  <XAxis type="number" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} unit="MB" />
                  <YAxis
                    dataKey="name"
                    type="category"
                    tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                    width={45}
                  />
                  <Tooltip
                    formatter={(val: any) => [`${val} MB`, "Storage Used"]}
                    contentStyle={{
                      backgroundColor: "hsl(var(--card))",
                      borderColor: "hsl(var(--border))",
                      fontSize: "11px",
                      borderRadius: "6px",
                    }}
                  />
                  <Bar dataKey="mb" fill="hsl(var(--primary))" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="py-12 text-center text-[12px] text-muted-foreground">
              No employee file records found.
            </div>
          )}
        </div>
      </div>

      {/* ── Employee-Based Storage Analysis Table ── */}
      <div className="rounded-md border border-border bg-card">
        <div className="p-3.5 border-b border-border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 bg-muted/20">
          <div>
            <span className="text-[12px] font-semibold text-foreground">Per-User Storage Analysis & Limits</span>
            <p className="text-[10px] text-muted-foreground">
              Set per-user storage boundaries. Files exceeding quotas will be blocked automatically.
            </p>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employee…"
                className="h-7 text-[12px] pl-8"
              />
            </div>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-7 text-[11px] w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-[11px]">All Status</SelectItem>
                <SelectItem value="warning" className="text-[11px]">Near / Over</SelectItem>
                <SelectItem value="normal" className="text-[11px]">Normal (&lt;75%)</SelectItem>
                <SelectItem value="unlimited" className="text-[11px]">Unlimited</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-[10px] uppercase font-medium text-muted-foreground">
                <th className="px-3.5 py-2">Employee</th>
                <th className="px-3 py-2">Files</th>
                <th className="px-3 py-2">Used Storage</th>
                <th className="px-3 py-2">Quota Limit</th>
                <th className="px-3 py-2 w-48">Usage %</th>
                <th className="px-3 py-2 text-center">Status</th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3.5 py-8 text-center text-muted-foreground text-[12px]">
                    No employees matching filter.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isUnl = u.is_unlimited;
                  const pct = Math.min(100, Math.round(u.usage_percentage));
                  const progressColor =
                    pct >= 100
                      ? "bg-rose-500"
                      : pct >= 85
                      ? "bg-amber-500"
                      : pct >= 60
                      ? "bg-blue-500"
                      : "bg-emerald-500";

                  return (
                    <tr key={u.user_id} className="hover:bg-muted/30 transition-colors">
                      <td className="px-3.5 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <Avatar className="h-7 w-7 border border-border shrink-0">
                            <AvatarImage src={u.avatar_url} />
                            <AvatarFallback className="text-[10px]">
                              {u.full_name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2)}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <div className="font-medium text-foreground truncate">{u.full_name}</div>
                            <div className="text-[10px] text-muted-foreground truncate">
                              {u.department} {u.designation ? `· ${u.designation}` : ""}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-2.5 text-muted-foreground font-mono text-[11px]">
                        {u.file_count}
                      </td>

                      <td className="px-3 py-2.5 font-medium text-foreground">
                        {formatBytes(u.used_bytes)}
                      </td>

                      <td className="px-3 py-2.5">
                        {isUnl ? (
                          <Badge variant="outline" className="h-5 text-[10px] gap-1 border-primary/30 text-primary font-normal">
                            <Infinity className="h-3 w-3" /> Unlimited
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground text-[11px]">
                            {formatBytes(u.quota_bytes)}
                          </span>
                        )}
                      </td>

                      <td className="px-3 py-2.5">
                        {isUnl ? (
                          <span className="text-[10px] text-muted-foreground">No limit enforced</span>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[10px]">
                              <span className={pct >= 90 ? "text-destructive font-medium" : "text-muted-foreground"}>
                                {u.usage_percentage}%
                              </span>
                              <span className="text-muted-foreground text-[9px]">
                                {formatBytes(u.used_bytes)} / {formatBytes(u.quota_bytes)}
                              </span>
                            </div>
                            <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                              <div className={`h-full ${progressColor}`} style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-2.5 text-center">
                        {u.status === "exceeded" ? (
                          <Badge variant="destructive" className="h-4 text-[9px] px-1.5 font-normal">Exceeded</Badge>
                        ) : u.status === "critical" ? (
                          <Badge variant="destructive" className="h-4 text-[9px] px-1.5 font-normal">Critical (&gt;90%)</Badge>
                        ) : u.status === "warning" ? (
                          <Badge variant="secondary" className="h-4 text-[9px] px-1.5 bg-amber-500/10 text-amber-500 font-normal border-amber-500/20">
                            Warning (&gt;75%)
                          </Badge>
                        ) : u.status === "unlimited" ? (
                          <Badge variant="secondary" className="h-4 text-[9px] px-1.5 font-normal text-muted-foreground">Unlimited</Badge>
                        ) : (
                          <Badge variant="outline" className="h-4 text-[9px] px-1.5 text-emerald-500 border-emerald-500/20 font-normal">Normal</Badge>
                        )}
                      </td>

                      <td className="px-3 py-2.5 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEditUser(u)}
                          className="h-6 px-2 text-[11px] gap-1 text-muted-foreground hover:text-foreground"
                        >
                          <Pencil className="h-3 w-3" /> Edit Quota
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Dialog: Edit User Storage Quota ── */}
      <Dialog open={!!editUser} onOpenChange={(o) => !o && setEditUser(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[14px]">Edit Storage Quota</DialogTitle>
          </DialogHeader>

          {editUser && (
            <div className="space-y-4 py-2">
              <div className="flex items-center gap-3 p-2.5 rounded-md border border-border bg-muted/30">
                <Avatar className="h-9 w-9">
                  <AvatarImage src={editUser.avatar_url} />
                  <AvatarFallback className="text-[11px]">
                    {editUser.full_name.slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <div className="font-medium text-[13px]">{editUser.full_name}</div>
                  <div className="text-[11px] text-muted-foreground">
                    Currently used: <span className="font-semibold text-foreground">{formatBytes(editUser.used_bytes)}</span> ({editUser.file_count} files)
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-[11px] font-medium text-muted-foreground">Quick Preset Quotas</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { label: "1 GB", mb: 1024, unl: false },
                    { label: "2 GB", mb: 2048, unl: false },
                    { label: "5 GB", mb: 5120, unl: false },
                    { label: "10 GB", mb: 10240, unl: false },
                    { label: "25 GB", mb: 25600, unl: false },
                    { label: "50 GB", mb: 51200, unl: false },
                    { label: "500 MB", mb: 500, unl: false },
                    { label: "Unlimited", mb: 0, unl: true },
                  ].map((preset) => (
                    <Button
                      key={preset.label}
                      type="button"
                      size="sm"
                      variant={
                        (preset.unl && isUnlimited) ||
                        (!preset.unl &&
                          !isUnlimited &&
                          quotaUnit === "GB" &&
                          quotaInputVal === preset.mb / 1024)
                          ? "default"
                          : "outline"
                      }
                      onClick={() => {
                        if (preset.unl) {
                          setIsUnlimited(true);
                        } else {
                          setIsUnlimited(false);
                          if (preset.mb >= 1024) {
                            setQuotaInputVal(preset.mb / 1024);
                            setQuotaUnit("GB");
                          } else {
                            setQuotaInputVal(preset.mb);
                            setQuotaUnit("MB");
                          }
                        }
                      }}
                      className="h-7 text-[11px]"
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>

              {!isUnlimited && (
                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-muted-foreground">Custom Limit</label>
                  <div className="flex gap-2">
                    <Input
                      type="number"
                      min={1}
                      value={quotaInputVal}
                      onChange={(e) => setQuotaInputVal(Math.max(1, Number(e.target.value)))}
                      className="h-8 text-[12px] flex-1"
                    />
                    <Select value={quotaUnit} onValueChange={(v: any) => setQuotaUnit(v)}>
                      <SelectTrigger className="h-8 w-24 text-[12px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="GB" className="text-[12px]">GB</SelectItem>
                        <SelectItem value="MB" className="text-[12px]">MB</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}

              {isUnlimited && (
                <div className="p-2.5 rounded-md bg-primary/10 border border-primary/20 text-[11px] text-primary flex items-center gap-2">
                  <Infinity className="h-4 w-4 shrink-0" />
                  <span>This employee will have no storage cap and will never be blocked by storage restrictions.</span>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setEditUser(null)} className="h-7 text-[12px]">
              Cancel
            </Button>
            <Button size="sm" onClick={handleSaveUserQuota} disabled={savingQuota} className="h-7 text-[12px]">
              {savingQuota && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Save Quota
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Dialog: Set Company Default Storage Quota ── */}
      <Dialog open={showDefaultDialog} onOpenChange={setShowDefaultDialog}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-[14px]">Company Default Storage Quota</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-[11px] text-muted-foreground">
              This limit automatically applies to all employees who do not have a custom quota override configured.
            </p>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: "1 GB", mb: 1024 },
                { label: "2 GB", mb: 2048 },
                { label: "5 GB", mb: 5120 },
                { label: "10 GB", mb: 10240 },
                { label: "20 GB", mb: 20480 },
                { label: "500 MB", mb: 500 },
              ].map((opt) => (
                <Button
                  key={opt.label}
                  type="button"
                  size="sm"
                  variant={defaultMbVal === opt.mb ? "default" : "outline"}
                  onClick={() => setDefaultMbVal(opt.mb)}
                  className="h-7 text-[11px]"
                >
                  {opt.label}
                </Button>
              ))}
            </div>

            <div className="pt-2">
              <label className="text-[11px] font-medium text-muted-foreground">Or Enter Megabytes (MB)</label>
              <Input
                type="number"
                min={100}
                value={defaultMbVal}
                onChange={(e) => setDefaultMbVal(Math.max(100, Number(e.target.value)))}
                className="h-8 text-[12px] mt-1"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setShowDefaultDialog(false)} className="h-7 text-[12px]">
              Cancel
            </Button>
            <Button size="sm" onClick={handleSaveDefaultQuota} disabled={savingDefault} className="h-7 text-[12px]">
              {savingDefault && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Save Default
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiList, buildQuery, getToken } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, LEAVE_STATUS_LABELS, todayISO } from "@/hooks/use-workplace";
import { PageShell, StatCard, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Plus, Check, X, CalendarDays, Laptop, Ban, Users, CalendarCheck, Clock } from "lucide-react";
import type { Tables } from "@/lib/db-types";
import { toast } from "sonner";

type Req = Tables<"leave_requests">;

// ── Helpers ──────────────────────────────────────────────────────────
const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

/** Count only Mon–Fri working days between two ISO date strings (inclusive) */
function workingDays(from: string, to: string): number {
  if (!from || !to) return 0;
  let count = 0;
  const cur = new Date(from + "T00:00:00");
  const end = new Date(to + "T00:00:00");
  while (cur <= end) {
    const day = cur.getDay(); // 0=Sun, 6=Sat
    if (day !== 0 && day !== 6) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return Math.max(1, count);
}

const tone = (s: string): "success" | "warning" | "destructive" | "muted" =>
  s === "approved" ? "success" : s === "rejected" ? "destructive" : s === "cancelled" ? "muted" : "warning";

// Is a given ISO date string within [from, to]?
const inRange = (date: string, from: string, to: string) => date >= from && date <= to;

// ── Component ─────────────────────────────────────────────────────────
export default function Leaves() {
  const { user, isManager, isAdmin } = useAuth();
  const { nameOf, byId, people } = useDirectory();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  // Tab state
  const [tab, setTab] = useState<"mine" | "approvals" | "team">("mine");
  const [mineStatus, setMineStatus] = useState<"all" | "pending" | "approved" | "rejected" | "cancelled">("all");

  // Apply form dialog
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    is_wfh: false,
    leave_type_id: "",
    from_date: todayISO(),
    to_date: todayISO(),
    reason: "",
  });

  // Reject dialog
  const [rejectTarget, setRejectTarget] = useState<Req | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // ── Data queries ────────────────────────────────────────────────────
  const { data: types = [] } = useQuery<Tables<"leave_types">[]>({
    queryKey: ["leave_types"],
    queryFn: () => apiList<Tables<"leave_types">>("leave_types", buildQuery({ order: "name.asc" })) as Promise<Tables<"leave_types">[]>,
  });

  const { data: balances = [] } = useQuery<Tables<"leave_balances">[]>({
    queryKey: ["leave_balances", user?.id],
    queryFn: () => apiList<Tables<"leave_balances">>("leave_balances", buildQuery({ eq__user_id: user!.id, eq__year: new Date().getFullYear() })) as Promise<Tables<"leave_balances">[]>,
    enabled: !!user,
  });

  const { data: mine = [] } = useQuery<Req[]>({
    queryKey: ["leave_requests", "mine"],
    queryFn: () => apiList<Req>("leave_requests", buildQuery({ eq__user_id: user!.id, order: "created_at.desc" })) as Promise<Req[]>,
    enabled: !!user,
  });

  const { data: allRequests = [] } = useQuery<Req[]>({
    queryKey: ["leave_requests", "all"],
    queryFn: () => apiList<Req>("leave_requests", buildQuery({ neq__user_id: user!.id, order: "created_at.desc" })) as Promise<Req[]>,
    enabled: !!user,
  });

  // ── Derived lists ────────────────────────────────────────────────────
  const team = useMemo(() => {
    if (!user) return [];
    const myReports = people.filter((p) => p.manager_id === user.id).map((p) => p.user_id);
    return allRequests.filter((r) => {
      if (r.user_id === user.id) return false; // explicit safety: never show own requests in team/approvals
      if (r.status === "cancelled" || r.status === "rejected") return false;
      if (myReports.includes(r.user_id)) return true;
      const boss = r.user_id in byId ? byId[r.user_id].manager_id : null;
      return !boss && isAdmin;
    });
  }, [allRequests, user, people, byId, isAdmin]);

  const pending = useMemo(() => team.filter((r) => r.status === "pending"), [team]);
  const mineFiltered = mineStatus === "all" ? mine : mine.filter((r) => r.status === mineStatus);
  const list = tab === "mine" ? mineFiltered : tab === "approvals" ? pending : team;

  // ── Who's off today ───────────────────────────────────────────────
  const today = todayISO();
  const offToday = useMemo(() => {
    return [...mine, ...allRequests].filter(
      (r) => r.status === "approved" && inRange(today, r.from_date || "", r.to_date || "")
    );
  }, [mine, allRequests, today]);

  // ── Next upcoming approved leave for self ────────────────────────
  const nextLeave = useMemo(() => {
    return mine
      .filter((r) => r.status === "approved" && (r.from_date || "") >= today && !r.is_wfh)
      .sort((a, b) => (a.from_date || "").localeCompare(b.from_date || ""))[0] ?? null;
  }, [mine, today]);

  // ── Stats ─────────────────────────────────────────────────────────
  const year = String(new Date().getFullYear());
  const wfhDays = mine
    .filter((r) => r.is_wfh && r.status === "approved" && (r.from_date || "").startsWith(year))
    .reduce((s, r) => s + workingDays(r.from_date || "", r.to_date || ""), 0);
  const leaveTaken = balances.reduce((s, b) => s + Number(b.used || 0), 0);
  const totalQuota = balances.reduce((s, b) => s + Number(b.total || 0), 0);

  // ── Helpers ────────────────────────────────────────────────────────
  const typeName = (id?: string | null) => types.find((t) => t.id === id)?.name || "WFH";
  const balanceFor = (typeId: string) => balances.find((b) => b.leave_type_id === typeId);
  const approverName = (r: Req) => (r.approver_id ? nameOf(r.approver_id) : "—");

  const canApprove = (r: Req) => {
    if (r.user_id === user?.id) return false;
    const boss = byId[r.user_id]?.manager_id ?? null;
    if (user?.id === boss) return true;
    if (!boss && isAdmin) return true;
    return false;
  };

  // ── Open form ──────────────────────────────────────────────────────
  const openApply = (wfh: boolean) => {
    setForm({ is_wfh: wfh, leave_type_id: wfh ? "" : types[0]?.id || "", from_date: todayISO(), to_date: todayISO(), reason: "" });
    setOpen(true);
  };

  useEffect(() => {
    const a = searchParams.get("apply");
    if (a === "wfh" || a === "leave") {
      openApply(a === "wfh");
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Update leave_type_id when switching between WFH/Leave
  const setWfh = (wfh: boolean) => {
    setForm((f) => ({ ...f, is_wfh: wfh, leave_type_id: wfh ? "" : types[0]?.id || "" }));
  };

  // Days preview (working days only)
  const dayCount = workingDays(form.from_date, form.to_date);
  const bal = !form.is_wfh && form.leave_type_id ? balanceFor(form.leave_type_id) : null;
  const avail = bal ? Number(bal.total) - Number(bal.used) : null;

  // ── Submit ─────────────────────────────────────────────────────────
  const submit = async () => {
    if (!user) return;
    if (!form.is_wfh && !form.leave_type_id) return toast.error("Pick a leave type");
    if (form.to_date < form.from_date) return toast.error("'To' date can't be before 'From' date");
    if (!form.is_wfh && avail !== null && dayCount > avail) return toast.error(`Only ${avail} working day(s) available`);
    setSubmitting(true);
    try {
      const t = getToken();
      const res = await fetch(`${API}/api/leaves/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: JSON.stringify({ leave_type_id: form.is_wfh ? null : form.leave_type_id, is_wfh: form.is_wfh, from_date: form.from_date, to_date: form.to_date, reason: form.reason }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Submit failed");
    } catch (err: any) {
      setSubmitting(false);
      return toast.error(err?.message || "Submit failed");
    }
    toast.success(form.is_wfh ? "WFH request submitted — awaiting approval" : `Leave request (${dayCount} working day${dayCount === 1 ? "" : "s"}) submitted`);
    setOpen(false);
    setSubmitting(false);
    setForm({ is_wfh: false, leave_type_id: "", from_date: todayISO(), to_date: todayISO(), reason: "" });
    queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
    queryClient.invalidateQueries({ queryKey: ["leave_balances"] });
  };

  // ── Decide ─────────────────────────────────────────────────────────
  const decide = async (r: Req, status: "approved" | "rejected", reason = "") => {
    if (!user) return;
    const patch = (qk: string[]) => queryClient.setQueryData<Req[]>(qk, (old) => old?.map((i) => i.id === r.id ? { ...i, status, approver_comment: status === "rejected" ? reason : "" } : i) ?? []);
    patch(["leave_requests", "mine"]);
    patch(["leave_requests", "all"]);
    try {
      const t = getToken();
      const res = await fetch(`${API}/api/leaves/${r.id}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: JSON.stringify({ status, reason }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Update failed");
    } catch (err: any) {
      queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
      return toast.error(err?.message || "Update failed");
    }
    toast.success(`Request ${status}`);
    queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
    queryClient.invalidateQueries({ queryKey: ["leave_balances"] });
  };

  const confirmReject = () => {
    if (!rejectTarget) return;
    if (!rejectReason.trim()) return toast.error("Rejection reason is required");
    decide(rejectTarget, "rejected", rejectReason.trim());
    setRejectTarget(null);
    setRejectReason("");
  };

  const cancelRequest = async (r: Req) => {
    if (!user) return;
    const patch = (qk: string[]) => queryClient.setQueryData<Req[]>(qk, (old) => old?.map((i) => i.id === r.id ? { ...i, status: "cancelled" as const } : i) ?? []);
    patch(["leave_requests", "mine"]);
    patch(["leave_requests", "all"]);
    try {
      const t = getToken();
      const res = await fetch(`${API}/api/leaves/${r.id}/cancel`, {
        method: "POST",
        headers: { ...(t ? { Authorization: `Bearer ${t}` } : {}) },
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Cancel failed");
    } catch (err: any) {
      queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
      return toast.error(err?.message || "Cancel failed");
    }
    toast.success("Request cancelled");
    queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
    queryClient.invalidateQueries({ queryKey: ["leave_balances"] });
  };

  // ── Render ─────────────────────────────────────────────────────────
  return (
    <PageShell
      title="Leave & WFH"
      actions={
        <div className="flex items-center gap-2">
          {/* Pending approvals badge always visible for managers */}
          {isManager && pending.length > 0 && tab !== "approvals" && (
            <button
              onClick={() => setTab("approvals")}
              className="flex items-center gap-1.5 h-7 px-2.5 rounded border border-yellow-500/40 bg-yellow-500/10 text-yellow-400 text-[11px] hover:bg-yellow-500/20 transition-colors"
            >
              <Clock className="h-3 w-3" />
              {pending.length} pending approval{pending.length > 1 ? "s" : ""}
            </button>
          )}
          <Button size="sm" className="h-7 text-[12px] gap-1.5" onClick={() => openApply(false)}>
            <Plus className="h-3.5 w-3.5" /> New Request
          </Button>
        </div>
      }
    >
      {/* ── Stat cards ── */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {balances.length === 0 ? (
          <StatCard label="Leave balance" value="—" hint="Created on first apply" icon={CalendarDays} />
        ) : (
          balances.map((b) => {
            const avail = Number(b.total) - Number(b.used);
            return (
              <StatCard
                key={b.id}
                label={typeName(b.leave_type_id)}
                value={`${avail}`}
                hint={`${b.used} taken · ${b.total} total`}
                icon={CalendarDays}
                tone={avail <= 1 ? "warning" : "success"}
                delta={Number(b.total) ? `${Math.round((avail / Number(b.total)) * 100)}% left` : undefined}
              />
            );
          })
        )}
        <StatCard
          label="WFH days taken"
          value={wfhDays}
          hint={`approved this year (working days)`}
          icon={Laptop}
          tone="info"
        />
        <StatCard
          label="Leave taken"
          value={leaveTaken}
          hint={`of ${totalQuota} quota this year`}
          icon={CalendarCheck}
          tone={leaveTaken >= totalQuota && totalQuota > 0 ? "destructive" : "primary"}
        />
      </div>

      {/* ── Who's off today + next leave ── */}
      {(offToday.length > 0 || nextLeave) && (
        <div className="flex flex-wrap gap-3">
          {offToday.length > 0 && (
            <div className="flex-1 min-w-[240px] rounded-md border border-border bg-card p-3">
              <div className="flex items-center gap-1.5 mb-2">
                <Users className="h-3.5 w-3.5 text-primary" />
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Off Today</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {offToday.map((r) => (
                  <span key={r.id} className="flex items-center gap-1 text-[11px] bg-muted rounded px-2 py-0.5">
                    {nameOf(r.user_id)}
                    <span className="text-muted-foreground">· {r.is_wfh ? "WFH" : typeName(r.leave_type_id)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
          {nextLeave && (
            <div className="rounded-md border border-border bg-card p-3 min-w-[200px]">
              <div className="flex items-center gap-1.5 mb-1.5">
                <CalendarCheck className="h-3.5 w-3.5 text-green-400" />
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Upcoming Leave</span>
              </div>
              <div className="text-[13px] font-medium">{typeName(nextLeave.leave_type_id)}</div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {nextLeave.from_date} → {nextLeave.to_date}
                <span className="ml-1.5 text-primary">{workingDays(nextLeave.from_date || "", nextLeave.to_date || "")} working day{workingDays(nextLeave.from_date || "", nextLeave.to_date || "") === 1 ? "" : "s"}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Tabs (manager/admin only) ── */}
      {isManager && (
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList className="h-7">
            <TabsTrigger value="mine" className="text-[12px] h-6">My Requests</TabsTrigger>
            <TabsTrigger value="approvals" className="text-[12px] h-6 gap-1.5">
              Approvals
              {pending.length > 0 && (
                <Badge variant="destructive" className="h-4 min-w-4 px-1 text-[10px] rounded-full">{pending.length}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="team" className="text-[12px] h-6">Team</TabsTrigger>
          </TabsList>
        </Tabs>
      )}

      {/* ── Request list ── */}
      <SectionCard title={tab === "mine" ? "My Requests" : tab === "approvals" ? "Pending Approvals" : "Team — Active Requests"}>

        {/* Status filter pills for Mine tab */}
        {tab === "mine" && (
          <div className="flex flex-wrap gap-1.5 mb-3">
            {(["all", "pending", "approved", "rejected", "cancelled"] as const).map((s) => {
              const count = s === "all" ? mine.length : mine.filter((r) => r.status === s).length;
              const active = mineStatus === s;
              const cls = active
                ? s === "approved" ? "bg-green-600/15 border-green-600 text-green-400"
                  : s === "rejected" ? "bg-red-600/15 border-red-500 text-red-400"
                  : s === "cancelled" ? "bg-muted border-muted-foreground/40 text-muted-foreground"
                  : s === "pending" ? "bg-yellow-500/15 border-yellow-500 text-yellow-400"
                  : "bg-primary/10 border-primary text-primary"
                : "border-border text-muted-foreground hover:border-primary/40";
              return (
                <button key={s} onClick={() => setMineStatus(s)} className={`px-2.5 py-0.5 rounded-full text-[11px] border transition-colors ${cls}`}>
                  {s === "all" ? "All" : s.charAt(0).toUpperCase() + s.slice(1)} {count > 0 && <span className="opacity-70">({count})</span>}
                </button>
              );
            })}
          </div>
        )}

        {list.length === 0 ? (
          <EmptyState text={tab === "approvals" ? "No pending requests to approve. ✓" : "No requests yet."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="pb-1.5 font-medium px-2">Type</th>
                  {(tab === "approvals" || tab === "team") && <th className="pb-1.5 font-medium px-2">Employee</th>}
                  <th className="pb-1.5 font-medium px-2">Reason</th>
                  <th className="pb-1.5 font-medium px-2">From</th>
                  <th className="pb-1.5 font-medium px-2">To</th>
                  <th className="pb-1.5 font-medium px-2 text-right">Days</th>
                  <th className="pb-1.5 font-medium px-2">Status</th>
                  {tab === "team" && <th className="pb-1.5 font-medium px-2">Decided By</th>}
                  <th className="pb-1.5 font-medium px-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr
                    key={r.id}
                    className={`border-b last:border-0 hover:bg-muted/40 transition-colors ${r.status === "rejected" || r.status === "cancelled" ? "opacity-55" : ""}`}
                  >
                    <td className="py-1.5 px-2 whitespace-nowrap">
                      <span className="flex items-center gap-1">
                        {r.is_wfh ? <Laptop className="h-3 w-3 text-blue-400 shrink-0" /> : <CalendarDays className="h-3 w-3 text-primary shrink-0" />}
                        {r.is_wfh ? "WFH" : typeName(r.leave_type_id)}
                      </span>
                    </td>
                    {(tab === "approvals" || tab === "team") && <td className="py-1.5 px-2">{nameOf(r.user_id)}</td>}
                    <td className="py-1.5 px-2 max-w-[160px] truncate text-muted-foreground" title={r.reason || undefined}>{r.reason || "—"}</td>
                    <td className="py-1.5 px-2 whitespace-nowrap">{r.from_date}</td>
                    <td className="py-1.5 px-2 whitespace-nowrap">{r.to_date}</td>
                    <td className="py-1.5 px-2 text-right font-mono">
                      {workingDays(r.from_date || "", r.to_date || "")}
                      <span className="text-muted-foreground text-[10px] ml-0.5">wd</span>
                    </td>
                    <td className="py-1.5 px-2">
                      <div className="flex flex-col gap-0.5">
                        <Chip tone={tone(r.status)}>{LEAVE_STATUS_LABELS[r.status]}</Chip>
                        {(r.status === "rejected" || r.status === "approved") && r.approver_id && tab === "mine" && (
                          <span className="text-[10px] text-muted-foreground">by {nameOf(r.approver_id)}</span>
                        )}
                        {r.status === "rejected" && r.approver_comment && (
                          <span className="text-[10px] text-red-400/80 max-w-[150px] truncate" title={r.approver_comment}>↳ {r.approver_comment}</span>
                        )}
                        {/* Warn when pending but no manager to approve */}
                        {tab === "mine" && r.status === "pending" && !byId[r.user_id]?.manager_id && (
                          <span className="text-[10px] text-yellow-400/80" title="Ask an admin to set your reporting manager so your request can be approved">
                            ⚠ No approver assigned
                          </span>
                        )}
                      </div>
                    </td>
                    {tab === "team" && <td className="py-1.5 px-2 text-muted-foreground">{approverName(r)}</td>}
                    <td className="py-1.5 px-2 text-right">
                      {tab === "mine" && (r.status === "pending" || r.status === "approved") && r.user_id === user?.id ? (
                        <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={() => cancelRequest(r)}>
                          <Ban className="h-3 w-3" /> Cancel
                        </Button>
                      ) : (tab === "approvals" || tab === "team") && (r.status === "pending" || r.status === "approved") && canApprove(r) ? (
                        <div className="flex gap-1 justify-end">
                          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1 text-green-400 border-green-600/40 hover:bg-green-600/10" onClick={() => decide(r, "approved")}>
                            <Check className="h-3 w-3" /> Approve
                          </Button>
                          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1 text-red-400 border-red-600/40 hover:bg-red-600/10" onClick={() => { setRejectTarget(r); setRejectReason(""); }}>
                            <X className="h-3 w-3" /> Reject
                          </Button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* ── Apply dialog ── */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[14px]">New Leave / WFH Request</DialogTitle>
          </DialogHeader>

          {/* Leave / WFH toggle */}
          <div className="flex rounded-md border border-border overflow-hidden">
            <button
              onClick={() => setWfh(false)}
              className={`flex-1 py-1.5 text-[12px] flex items-center justify-center gap-1.5 transition-colors ${!form.is_wfh ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
            >
              <CalendarDays className="h-3.5 w-3.5" /> Leave
            </button>
            <button
              onClick={() => setWfh(true)}
              className={`flex-1 py-1.5 text-[12px] flex items-center justify-center gap-1.5 transition-colors ${form.is_wfh ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
            >
              <Laptop className="h-3.5 w-3.5" /> Work From Home
            </button>
          </div>

          <div className="space-y-3">
            {/* Leave type + balance (leave mode only) */}
            {!form.is_wfh && (
              <div>
                <Label className="text-[11px]">Leave type</Label>
                <Select value={form.leave_type_id} onValueChange={(v) => setForm({ ...form, leave_type_id: v })}>
                  <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="Select type" /></SelectTrigger>
                  <SelectContent>
                    {types.map((t) => {
                      const b = balanceFor(t.id);
                      const a = b ? Number(b.total) - Number(b.used) : null;
                      return (
                        <SelectItem key={t.id} value={t.id}>
                          {t.name} · {a !== null ? `${a} left` : `${t.default_annual_quota}/yr`}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
                {bal && (
                  <div className="mt-1.5 space-y-1">
                    <div className="flex justify-between text-[11px] text-muted-foreground">
                      <span>{avail} day{avail === 1 ? "" : "s"} available</span>
                      <span>{bal.used} used of {bal.total}</span>
                    </div>
                    <Progress value={Number(bal.total) ? ((avail! / Number(bal.total)) * 100) : 0} className="h-1.5" />
                  </div>
                )}
              </div>
            )}

            {/* Date range */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-[11px]">From</Label>
                <Input type="date" className="h-8 text-[12px]" value={form.from_date} min={todayISO()}
                  onChange={(e) => setForm((f) => ({ ...f, from_date: e.target.value, to_date: e.target.value > f.to_date ? e.target.value : f.to_date }))} />
              </div>
              <div>
                <Label className="text-[11px]">To</Label>
                <Input type="date" className="h-8 text-[12px]" value={form.to_date} min={form.from_date}
                  onChange={(e) => setForm((f) => ({ ...f, to_date: e.target.value }))} />
              </div>
            </div>

            {/* Day count preview */}
            <div className={`flex items-center justify-between rounded px-3 py-2 text-[12px] border ${avail !== null && dayCount > avail ? "border-red-500/40 bg-red-500/10 text-red-400" : "border-border bg-muted/50"}`}>
              <span className="text-muted-foreground">Working days requested</span>
              <span className="font-medium tabular-nums">{dayCount} day{dayCount === 1 ? "" : "s"}</span>
            </div>
            {avail !== null && dayCount > avail && (
              <p className="text-[11px] text-red-400">⚠ Exceeds your available balance by {dayCount - avail} day{dayCount - avail === 1 ? "" : "s"}</p>
            )}

            {/* Reason */}
            <div>
              <Label className="text-[11px]">Reason {form.is_wfh ? "(optional)" : ""}</Label>
              <Textarea rows={2} className="text-[12px] resize-none" placeholder={form.is_wfh ? "e.g. Internet work, home duty…" : "e.g. Sick leave, personal…"} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
            </div>

            <p className="text-[11px] text-muted-foreground">Needs approval from your reporting manager.</p>
          </div>

          <DialogFooter>
            <Button size="sm" variant="outline" className="h-8 text-[12px]" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" className="h-8 text-[12px]" disabled={submitting || (!form.is_wfh && !form.leave_type_id)} onClick={submit}>
              {submitting ? "Submitting…" : `Submit ${form.is_wfh ? "WFH" : "Leave"} Request`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Reject dialog ── */}
      <Dialog open={!!rejectTarget} onOpenChange={(o) => { if (!o) { setRejectTarget(null); setRejectReason(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-[14px]">Reject {rejectTarget?.is_wfh ? "WFH" : "Leave"} Request</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {rejectTarget && (
              <div className="rounded px-3 py-2 bg-muted text-[12px] space-y-0.5">
                <div className="font-medium">{nameOf(rejectTarget.user_id)}</div>
                <div className="text-muted-foreground">
                  {rejectTarget.is_wfh ? "WFH" : typeName(rejectTarget.leave_type_id)} · {rejectTarget.from_date} → {rejectTarget.to_date}
                  <span className="ml-1.5">({workingDays(rejectTarget.from_date || "", rejectTarget.to_date || "")} working day{workingDays(rejectTarget.from_date || "", rejectTarget.to_date || "") === 1 ? "" : "s"})</span>
                </div>
                {rejectTarget.reason && <div className="text-muted-foreground italic">{rejectTarget.reason}</div>}
              </div>
            )}
            <div>
              <Label className="text-[11px]">Rejection reason <span className="text-red-400">*</span></Label>
              <Textarea
                rows={3}
                className="text-[12px]"
                placeholder="Provide a clear reason so the employee can re-apply correctly…"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" className="h-8 text-[12px]" onClick={() => { setRejectTarget(null); setRejectReason(""); }}>Cancel</Button>
            <Button size="sm" variant="destructive" className="h-8 text-[12px]" disabled={!rejectReason.trim()} onClick={confirmReject}>Reject Request</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}

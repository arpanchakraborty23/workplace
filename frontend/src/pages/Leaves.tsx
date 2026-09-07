import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiList, buildQuery, getToken } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, LEAVE_STATUS_LABELS, daysBetween, todayISO } from "@/hooks/use-workplace";
import { PageShell, StatCard, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Plus, Check, X, CalendarDays, Laptop, Ban } from "lucide-react";
import type { Tables } from "@/lib/db-types";
import { toast } from "sonner";

type Req = Tables<"leave_requests">;

const tone = (s: string): "success" | "warning" | "destructive" =>
  s === "approved" ? "success" : s === "rejected" ? "destructive" : "warning";

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

export default function Leaves() {
  const { user, isManager, isAdmin } = useAuth();
  const { nameOf, byId, people } = useDirectory();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<"mine" | "approvals" | "team">("mine");
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ leave_type_id: "", from_date: todayISO(), to_date: todayISO(), reason: "", is_wfh: false });
  const [rejectTarget, setRejectTarget] = useState<Req | null>(null);
  const [rejectReason, setRejectReason] = useState("");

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

  const team = (() => {
    if (!user) return [];
    const myReports = people.filter((p) => p.manager_id === user.id).map((p) => p.user_id);
    return allRequests.filter((r) => {
      if (r.status === "cancelled") return false;
      if (myReports.includes(r.user_id)) return true;
      const boss = r.user_id in byId ? byId[r.user_id].manager_id : null;
      return !boss && isAdmin;
    });
  })();

  const openApply = (wfh: boolean) => {
    setForm({ leave_type_id: wfh ? "" : types[0]?.id || "", from_date: todayISO(), to_date: todayISO(), reason: "", is_wfh: wfh });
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

  const balanceFor = (typeId: string) =>
    balances.find((b) => b.leave_type_id === typeId);

  const canApprove = (r: Req) => {
    if (r.user_id === user?.id) return false;
    const boss = byId[r.user_id]?.manager_id ?? null;
    if (user?.id === boss) return true; // direct manager
    if (!boss && isAdmin) return true; // sysadmin fallback only for no-manager reports
    return false;
  };

  const submit = async () => {
    if (!user) return;
    if (!form.is_wfh && !form.leave_type_id) return toast.error("Pick a leave type");
    if (form.to_date < form.from_date) return toast.error("To date can't be before from date");
    setSubmitting(true);
    try {
      const t = getToken();
      const res = await fetch(`${API}/api/leaves/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: JSON.stringify({
          leave_type_id: form.is_wfh ? null : form.leave_type_id,
          is_wfh: form.is_wfh,
          from_date: form.from_date,
          to_date: form.to_date,
          reason: form.reason,
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Submit failed");
    } catch (err: any) {
      setSubmitting(false);
      return toast.error(err?.message || "Submit failed");
    }
    toast.success(form.is_wfh ? "WFH request submitted — awaiting approval" : "Request submitted — awaiting approval");
    setOpen(false);
    setSubmitting(false);
    setForm({ leave_type_id: "", from_date: todayISO(), to_date: todayISO(), reason: "", is_wfh: false });
    queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
    queryClient.invalidateQueries({ queryKey: ["leave_balances"] });
  };

  const decide = async (r: Req, status: "approved" | "rejected", reason = "") => {
    if (!user) return;

    // Optimistic: immediately update status in all caches
    const optimisticUpdate = (queryKey: string[]) => {
      queryClient.setQueryData<Req[]>(queryKey, (old) =>
        old?.map((item) => (item.id === r.id ? { ...item, status, approver_comment: status === "rejected" ? reason : "" } : item)) ?? []
      );
    };
    optimisticUpdate(["leave_requests", "mine"]);
    optimisticUpdate(["leave_requests", "all"]);

    try {
      const t = getToken();
      const res = await fetch(`${API}/api/leaves/${r.id}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: JSON.stringify({ status, reason }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Update failed");
    } catch (err: any) {
      // Rollback on error
      queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
      return toast.error(err?.message || "Update failed");
    }
    toast.success(`Request ${status}${reason ? ` — ${reason}` : ""}`);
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

    // Optimistic: immediately mark as cancelled in all caches
    const optimisticUpdate = (queryKey: string[]) => {
      queryClient.setQueryData<Req[]>(queryKey, (old) =>
        old?.map((item) => (item.id === r.id ? { ...item, status: "cancelled" as const } : item)) ?? []
      );
    };
    optimisticUpdate(["leave_requests", "mine"]);
    optimisticUpdate(["leave_requests", "all"]);

    try {
      const t = getToken();
      const res = await fetch(`${API}/api/leaves/${r.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Cancel failed");
    } catch (err: any) {
      // Rollback on error
      queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
      return toast.error(err?.message || "Cancel failed");
    }
    toast.success("Request cancelled");
    queryClient.invalidateQueries({ queryKey: ["leave_requests"] });
    queryClient.invalidateQueries({ queryKey: ["leave_balances"] });
  };

  const typeName = (id?: string | null) => types.find((t) => t.id === id)?.name || "WFH";
  const pending = team.filter((r) => r.status === "pending");
  const list = tab === "mine" ? mine : tab === "approvals" ? pending : team;
  const approverName = (r: Req) => (r.approver_id ? nameOf(r.approver_id) : "—");

  // Yearly summary stats
  const year = String(new Date().getFullYear());
  const wfhDays = mine
    .filter((r) => r.is_wfh && r.status === "approved" && (r.from_date || "").startsWith(year))
    .reduce((s, r) => s + daysBetween(r.from_date, r.to_date), 0);
  const wfhCount = mine.filter((r) => r.is_wfh && r.status === "approved" && (r.from_date || "").startsWith(year)).length;
  const leaveTaken = balances.reduce((s, b) => s + Number(b.used || 0), 0);
  const totalQuota = balances.reduce((s, b) => s + Number(b.total || 0), 0);

  return (
    <PageShell
      title="Leave & WFH"
      actions={
        <div className="flex items-center gap-2">
          <Dialog open={open} onOpenChange={setOpen}>
            <Button size="sm" variant="outline" className="h-7 text-[12px] gap-1.5" onClick={() => openApply(true)}>
              <Laptop className="h-3.5 w-3.5" /> Work From Home
            </Button>
            <Button size="sm" className="h-7 text-[12px] gap-1.5" onClick={() => openApply(false)}>
              <Plus className="h-3.5 w-3.5" /> Apply Leave
            </Button>
            <DialogContent>
              <DialogHeader>
                <DialogTitle className="text-[14px]">{form.is_wfh ? "Work from home request" : "Casual / Sick leave request"}</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <Chip tone={form.is_wfh ? "info" : "warning"}>{form.is_wfh ? "WFH — needs reporting-person approval" : "Leave — needs reporting-person approval"}</Chip>
              {!form.is_wfh && (
                <div>
                  <Label className="text-[11px]">Leave type</Label>
                  <Select value={form.leave_type_id} onValueChange={(v) => setForm({ ...form, leave_type_id: v })}>
                    <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="Select" /></SelectTrigger>
                    <SelectContent>
                      {types.map((t) => <SelectItem key={t.id} value={t.id}>{t.name} Â· {t.default_annual_quota}/yr</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {form.leave_type_id && (() => {
                    const bal = balanceFor(form.leave_type_id);
                    const avail = bal ? Number(bal.total) - Number(bal.used) : null;
                    return (
                      <div className="mt-2 space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>{bal ? `Available: ${avail} day(s)` : "Balance is created on submit (from yearly quota)"}</span>
                          {bal ? <span>{Math.round((avail / Number(bal.total)) * 100)}%</span> : null}
                        </div>
                        {bal && <Progress value={Number(bal.total) ? (avail / Number(bal.total)) * 100 : 0} className="h-1.5" />}
                      </div>
                    );
                  })()}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div><Label className="text-[11px]">From</Label>
                  <Input type="date" className="h-8 text-[12px]" value={form.from_date} min={todayISO()} onChange={(e) => setForm({ ...form, from_date: e.target.value })} /></div>
                <div><Label className="text-[11px]">To</Label>
                  <Input type="date" className="h-8 text-[12px]" value={form.to_date} min={form.from_date} onChange={(e) => setForm({ ...form, to_date: e.target.value })} /></div>
              </div>
              <div><Label className="text-[11px]">Reason</Label>
                <Textarea rows={3} className="text-[12px]" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></div>
              <p className="text-[11px] text-muted-foreground">{daysBetween(form.from_date, form.to_date)} day(s)</p>
            </div>
            <DialogFooter><Button size="sm" className="h-8 text-[12px]" disabled={submitting} onClick={submit}>{submitting ? "Submitting…" : "Submit for approval"}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
      }
    >
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {balances.length === 0 ? (
          <StatCard label="Leave balance" value={"\u2014"} hint="Balance is created on first apply" icon={CalendarDays} />
        ) : (
          balances.map((b) => (
            <StatCard
              key={b.id}
              label={typeName(b.leave_type_id)}
              value={`${Number(b.total) - Number(b.used)}`}
              hint={`${b.used} taken of ${b.total} days`}
              icon={CalendarDays}
              tone={Number(b.total) - Number(b.used) <= 1 ? "warning" : "success"}
              delta={Number(b.total) ? `${Math.round(((Number(b.total) - Number(b.used)) / Number(b.total)) * 100)}% left` : undefined}
            />
          ))
        )}
        <StatCard
          label="WFH taken"
          value={wfhDays}
          hint={`${wfhCount} approved request${wfhCount === 1 ? "" : "s"} this year`}
          icon={Laptop}
          tone="info"
        />
        <StatCard
          label="Leave taken"
          value={leaveTaken}
          hint={`of ${totalQuota} quota day${totalQuota === 1 ? "" : "s"} this year`}
          icon={CalendarDays}
          tone={leaveTaken >= totalQuota && totalQuota > 0 ? "destructive" : "primary"}
        />
      </div>

      {isManager && (
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList className="h-7">
            <TabsTrigger value="mine" className="text-[12px] h-6">My requests</TabsTrigger>
            <TabsTrigger value="approvals" className="text-[12px] h-6">Approvals {pending.length > 0 && `(${pending.length})`}</TabsTrigger>
            <TabsTrigger value="team" className="text-[12px] h-6">Team</TabsTrigger>
          </TabsList>
        </Tabs>
      )}

      <SectionCard title={tab === "mine" ? "My requests" : tab === "approvals" ? "Pending & approved" : "Team requests"}>
        {list.length === 0 ? (
          <EmptyState text="No requests yet." />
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
                  {tab === "team" && <th className="pb-1.5 font-medium px-2">Approved By</th>}
                  <th className="pb-1.5 font-medium px-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className="border-b last:border-0 hover:bg-muted/50">
                    <td className="py-1.5 px-2">{r.is_wfh ? "WFH" : typeName(r.leave_type_id)}</td>
                    {(tab === "approvals" || tab === "team") && <td className="py-1.5 px-2">{nameOf(r.user_id)}</td>}
                    <td className="py-1.5 px-2 max-w-[180px] truncate text-muted-foreground">{r.reason || "\u2014"}</td>
                    <td className="py-1.5 px-2 whitespace-nowrap">{r.from_date}</td>
                    <td className="py-1.5 px-2 whitespace-nowrap">{r.to_date}</td>
                    <td className="py-1.5 px-2 text-right">{daysBetween(r.from_date, r.to_date)}</td>
                    <td className="py-1.5 px-2">
                      <div className="flex flex-col gap-0.5">
                        <Chip tone={tone(r.status)}>{LEAVE_STATUS_LABELS[r.status]}</Chip>
                        {r.status === "rejected" && r.approver_comment && (
                          <span className="text-[10px] text-muted-foreground max-w-[160px] truncate" title={r.approver_comment}>
                            Reason: {r.approver_comment}
                          </span>
                        )}
                      </div>
                    </td>
                    {tab === "team" && <td className="py-1.5 px-2">{approverName(r)}</td>}
                    <td className="py-1.5 px-2 text-right">
                      {tab === "mine" && (r.status === "pending" || r.status === "approved") && r.user_id === user?.id ? (
                        <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={() => cancelRequest(r)}><Ban className="h-3 w-3" /> Cancel</Button>
                      ) : (tab === "approvals" || tab === "team") && (r.status === "pending" || r.status === "approved") && canApprove(r) ? (
                        <div className="flex gap-1 justify-end">
                          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={() => decide(r, "approved")}><Check className="h-3 w-3" /> Approve</Button>
                          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={() => { setRejectTarget(r); setRejectReason(""); }}><X className="h-3 w-3" /> Reject</Button>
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

      <Dialog open={!!rejectTarget} onOpenChange={(open) => { if (!open) { setRejectTarget(null); setRejectReason(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-[14px]">Reject {rejectTarget?.is_wfh ? "WFH" : "leave"} request</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {rejectTarget && (
              <div className="text-[11px] text-muted-foreground">
                {nameOf(rejectTarget.user_id)} · {rejectTarget.from_date} → {rejectTarget.to_date} · {daysBetween(rejectTarget.from_date, rejectTarget.to_date)} day(s)
              </div>
            )}
            <div>
              <Label className="text-[11px]">Rejection reason *</Label>
              <Textarea
                rows={3}
                className="text-[12px]"
                placeholder="Provide a reason for rejecting this request..."
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" className="h-8 text-[12px]" onClick={() => { setRejectTarget(null); setRejectReason(""); }}>Cancel</Button>
            <Button size="sm" variant="destructive" className="h-8 text-[12px]" disabled={!rejectReason.trim()} onClick={confirmReject}>Reject</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}

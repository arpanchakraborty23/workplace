import { useEffect, useState } from "react";
import { apiList, apiCreate, apiUpdate, buildQuery } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, LEAVE_STATUS_LABELS, daysBetween, todayISO } from "@/hooks/use-workplace";
import { PageShell, StatCard, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Plus, Check, X, CalendarDays } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Req = Tables<"leave_requests">;

const tone = (s: string): "success" | "warning" | "destructive" =>
  s === "approved" ? "success" : s === "rejected" ? "destructive" : "warning";

export default function Leaves() {
  const { user, isManager, isAdmin } = useAuth();
  const { nameOf, byId, people } = useDirectory();
  const [tab, setTab] = useState<"mine" | "approvals">("mine");
  const [types, setTypes] = useState<Tables<"leave_types">[]>([]);
  const [balances, setBalances] = useState<Tables<"leave_balances">[]>([]);
  const [mine, setMine] = useState<Req[]>([]);
  const [team, setTeam] = useState<Req[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ leave_type_id: "", from_date: todayISO(), to_date: todayISO(), reason: "", is_wfh: false });

  const load = async () => {
    if (!user) return;
    const [t, b, m, all] = await Promise.all([
      apiList<Tables<"leave_types">>("leave_types", buildQuery({ order: "name.asc" })),
      apiList<Tables<"leave_balances">>("leave_balances", buildQuery({ eq__user_id: user.id, eq__year: new Date().getFullYear() })),
      apiList<Req>("leave_requests", buildQuery({ eq__user_id: user.id, order: "created_at.desc" })),
      apiList<Req>("leave_requests", buildQuery({ neq__user_id: user.id, order: "created_at.desc" })),
    ]);
    setTypes((t as Tables<"leave_types">[]) || []);
    setBalances((b as Tables<"leave_balances">[]) || []);
    setMine((m as Req[]) || []);
    // Approvals = requests from my direct reports, plus (admin only) requests
    // from people who have no manager (top-of-org fallback to sysadmin).
    const myReports = people.filter((p) => p.manager_id === user.id).map((p) => p.user_id);
    const scoped = ((all as Req[]) || []).filter((r) => {
      if (myReports.includes(r.user_id)) return true;
      const boss = r.user_id in byId ? byId[r.user_id].manager_id : null;
      return !boss && isAdmin; // no manager → sysadmin fallback (admin only)
    });
    setTeam(scoped);
  };

  useEffect(() => { load(); }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (!form.is_wfh) {
      const bal = balanceFor(form.leave_type_id);
      const needed = daysBetween(form.from_date, form.to_date);
      if (bal && needed > Number(bal.total) - Number(bal.used))
        return toast.error(`Only ${Number(bal.total) - Number(bal.used)} day(s) available for ${typeName(form.leave_type_id)}`);
    }
    try {
      await apiCreate("leave_requests", {
        user_id: user.id,
        leave_type_id: form.is_wfh ? null : form.leave_type_id,
        from_date: form.from_date,
        to_date: form.to_date,
        reason: form.reason,
        is_wfh: form.is_wfh,
      });
    } catch (err: any) {
      return toast.error(err?.message || "Submit failed");
    }
    toast.success("Request submitted");
    setOpen(false);
    setForm({ leave_type_id: "", from_date: todayISO(), to_date: todayISO(), reason: "", is_wfh: false });
    load();
  };

  const decide = async (r: Req, status: "approved" | "rejected") => {
    if (!user) return;
    try {
      await apiUpdate("leave_requests", `eq__id=${r.id}`, { status, approver_id: user.id, decided_at: new Date().toISOString() });
      if (status === "approved" && r.leave_type_id && !r.is_wfh) {
        const days = daysBetween(r.from_date, r.to_date);
        const bal = await apiList<Tables<"leave_balances">>("leave_balances", buildQuery({ eq__user_id: r.user_id, eq__leave_type_id: r.leave_type_id, eq__year: new Date().getFullYear() }), true) as Tables<"leave_balances"> | null;
        if (bal) await apiUpdate("leave_balances", `eq__id=${bal.id}`, { used: Number(bal.used) + days });
      }
    } catch (err: any) {
      return toast.error(err?.message || "Update failed");
    }
    toast.success(`Request ${status}`);
    load();
  };

  const typeName = (id?: string | null) => types.find((t) => t.id === id)?.name || "WFH";
  const pending = team.filter((r) => r.status === "pending");
  const list = tab === "mine" ? mine : team;

  return (
    <PageShell
      title="Leave & WFH"
      actions={
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button size="sm" className="h-7 text-[12px] gap-1.5"><Plus className="h-3.5 w-3.5" /> Request</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle className="text-[14px]">New request</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded border border-border p-2">
                <Label className="text-[12px]">Work from home request</Label>
                <Switch checked={form.is_wfh} onCheckedChange={(v) => setForm({ ...form, is_wfh: v })} />
              </div>
              {!form.is_wfh && (
                <div>
                  <Label className="text-[11px]">Leave type</Label>
                  <Select value={form.leave_type_id} onValueChange={(v) => setForm({ ...form, leave_type_id: v })}>
                    <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="Select" /></SelectTrigger>
                    <SelectContent>
                      {types.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {form.leave_type_id && (() => {
                    const bal = balanceFor(form.leave_type_id);
                    const avail = bal ? Number(bal.total) - Number(bal.used) : null;
                    return (
                      <div className="mt-2 space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>{bal ? `Available: ${avail} day(s)` : "No balance configured"}</span>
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
            <DialogFooter><Button size="sm" className="h-8 text-[12px]" onClick={submit}>Submit</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      }
    >
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {balances.length === 0 ? (
          <StatCard label="Leave balance" value="—" hint="No balance configured" icon={CalendarDays} />
        ) : (
          balances.map((b) => (
            <StatCard
              key={b.id}
              label={typeName(b.leave_type_id)}
              value={`${Number(b.total) - Number(b.used)}`}
              hint={`${b.used} used of ${b.total}`}
              icon={CalendarDays}
              tone={Number(b.total) - Number(b.used) <= 1 ? "warning" : "success"}
              delta={Number(b.total) ? `${Math.round(((Number(b.total) - Number(b.used)) / Number(b.total)) * 100)}% left` : undefined}
            />
          ))
        )}
      </div>

      {isManager && (
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList className="h-7">
            <TabsTrigger value="mine" className="text-[12px] h-6">My requests</TabsTrigger>
            <TabsTrigger value="approvals" className="text-[12px] h-6">Approvals {pending.length > 0 && `(${pending.length})`}</TabsTrigger>
          </TabsList>
        </Tabs>
      )}

      <SectionCard title={tab === "mine" ? "My requests" : "Team requests"}>
        {list.length === 0 ? (
          <EmptyState text="No requests yet." />
        ) : (
          <div className="space-y-1">
            {list.map((r) => (
              <div key={r.id} className="flex items-start justify-between gap-3 rounded px-2 py-2 hover:bg-muted">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px]">{r.is_wfh ? "Work from home" : typeName(r.leave_type_id)}</span>
                    <Chip tone={tone(r.status)}>{LEAVE_STATUS_LABELS[r.status]}</Chip>
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {tab === "approvals" && `${nameOf(r.user_id)} · `}
                    {r.from_date} → {r.to_date} · {daysBetween(r.from_date, r.to_date)}d
                  </div>
                  {r.reason && <div className="text-[11px] text-muted-foreground mt-0.5">{r.reason}</div>}
                </div>
                {tab === "approvals" && r.status === "pending" && canApprove(r) && (
                  <div className="flex gap-1 shrink-0">
                    <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={() => decide(r, "approved")}><Check className="h-3 w-3" /> Approve</Button>
                    <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" onClick={() => decide(r, "rejected")}><X className="h-3 w-3" /> Reject</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </PageShell>
  );
}

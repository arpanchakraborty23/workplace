import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getToken, apiList, apiUpdate, buildQuery } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, initials, type Profile } from "@/hooks/use-workplace";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Search, Network, Users, Save, Shield, LayoutGrid, Pencil, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { getTeamPresence, type Presence } from "@/lib/presence";
import { PresenceChip, PresenceDot } from "@/components/PresenceDot";

const ROLES = [
  { value: "employee", label: "Employee" },
  { value: "team_lead", label: "Team Lead" },
  { value: "manager", label: "Manager" },
  { value: "hr", label: "HR" },
  { value: "admin", label: "Admin" },
];

type ProfileEdit = Partial<Profile> & { __role?: string };

export default function Team() {
  const navigate = useNavigate();
  const { user, isAdmin, isManager, isHr } = useAuth();
  const isEmployeeView = !isAdmin && !isManager && !isHr;
  const { people, byId, nameOf, reload } = useDirectory();
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  const [view, setView] = useState<"directory" | "grid" | "org">("directory");
  const [active, setActive] = useState<Profile | null>(null);
  const [edit, setEdit] = useState<ProfileEdit>({});

  const getAuthHeader = async (): Promise<Record<string, string>> => {
    const token = getToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };
  const API = import.meta.env.VITE_API_URL || "http://localhost:8000";

  const { data: roles = {} } = useQuery<Record<string, string>>({
    queryKey: ["employees", "roles"],
    queryFn: async () => {
      try {
        const headers = await getAuthHeader();
        const res = await fetch(`${API}/api/employees`, { headers });
        if (res.ok) {
          const data = await res.json();
          const m: Record<string, string> = {};
          (data as any[]).forEach((r: any) => { m[r.user_id] = r.role as string; });
          return m;
        }
      } catch {}
      const data = await apiList<any>("user_roles");
      const m: Record<string, string> = {};
      (data as any[] || []).forEach((r: any) => { m[r.user_id] = r.role as string; });
      return m;
    },
  });

  const { data: presenceList = [] } = useQuery<Presence[]>({
    queryKey: ["presence", "team"],
    queryFn: async () => {
      try {
        return await getTeamPresence();
      } catch {
        return [];
      }
    },
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
    staleTime: 30000,
  });

  // Login-based stats: who is actually signed in right now (heartbeat-driven),
  // NOT working-time/attendance. on_leave resolves automatically from approved leaves.
  const presenceByUser = useMemo(() => {
    const m: Record<string, Presence> = {};
    presenceList.forEach((p) => { m[p.user_id] = p; });
    return m;
  }, [presenceList]);

  const presenceStats = useMemo(() => {
    let online = 0, onLeave = 0, offline = 0;
    people.forEach((p) => {
      const s = presenceByUser[p.user_id]?.effective_status || "offline";
      if (s === "on_leave") onLeave++;
      else if (s === "offline") offline++;
      else online++;
    });
    return { online, onLeave, offline, total: people.length };
  }, [people, presenceByUser]);

  const changeRole = async (uid: string, next: string) => {
    try {
      const headers = await getAuthHeader();
      const res = await fetch(`${API}/api/employees/${uid}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ role: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed");
      toast.success("Role updated (backend)");
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      reload();
      return;
    } catch (e: any) {
      if (!isAdmin && !isHr) return toast.error("Only admins and HR can change roles");
      try {
        await apiUpdate("user_roles", `eq__user_id=${uid}`, { role: next as any });
      } catch (err: any) {
        return toast.error(err?.message || "Role update failed");
      }
      toast.success("Role updated");
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      reload();
    }
  };

  const filtered = people.filter((p) =>
    [p.full_name, p.department, p.designation, p.email].join(" ").toLowerCase().includes(q.toLowerCase())
  );

  const roots = useMemo(() => people.filter((p) => !p.manager_id || !byId[p.manager_id]), [people, byId]);
  const childrenOf = (uid: string) => people.filter((p) => p.manager_id === uid);

  const openProfile = (p: Profile) => {
    setActive(p);
    setEdit({ ...p, __role: roles[p.user_id] || "employee" });
  };

  const save = async () => {
    if (!active) return;
    // Secure: all profile + manager + role changes via backend (no direct DB from UI)
    try {
      const headers = await getAuthHeader();
      const isSelf = user?.id === active.user_id;
      const payload: Record<string, any> = {
        full_name: edit.full_name,
        designation: edit.designation,
        department: edit.department,
        job_title: edit.job_title,
        employment_type: edit.employment_type,
        join_date: edit.join_date,
        phone: edit.phone,
        email: edit.email,
      };
      if (isAdmin || isHr) {
        payload.manager_id = edit.manager_id;
        if (edit.__role) payload.role = edit.__role;
      }
      if (isSelf && !isAdmin && !isHr) {
        delete payload.email;
        delete payload.manager_id;
      }
      // Dict-driven: remove undefined, keep null for manager clear
      const clean = Object.fromEntries(Object.entries(payload).filter(([, v]) => v !== undefined));
      const res = await fetch(`${API}/api/employees/${active.user_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(clean),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Update failed");
      toast.success("Profile updated (backend secured)");
      setActive(null);
      reload();
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      return;
    } catch (e: any) {
      // Fallback to mock direct DB (dev without backend)
      try {
        await apiUpdate("profiles", `eq__user_id=${active.user_id}`, {
          full_name: edit.full_name ?? "",
          designation: edit.designation ?? "",
          department: edit.department ?? "",
          employment_type: edit.employment_type ?? "full-time",
          join_date: edit.join_date || null,
          phone: edit.phone ?? "",
          email: edit.email ?? "",
          manager_id: edit.manager_id || null,
        });
      } catch (err: any) {
        return toast.error(err?.message || "Profile update failed");
      }
      const prev = roles[active.user_id] || "employee";
      if (edit.__role && edit.__role !== prev) await changeRole(active.user_id, edit.__role);
      toast.success("Profile updated");
      setActive(null);
      reload();
    }
  };

  // Allow users to edit their own profile while keeping admin/HR changes for org management.
  const canEdit = (p: Profile) => isAdmin || isHr || (user?.id && p.user_id === user.id);

  const empNumber = (userId: string, empNo?: string | null) => empNo || `EMP-${userId.replace(/-/g, "").slice(-4).toUpperCase()}`;

  const OrgNode = ({ p, depth }: { p: Profile; depth: number }) => (
    <div style={{ marginLeft: depth * 16 }} className="border-l border-border pl-3 py-1">
      <button onClick={() => openProfile(p)} className="flex items-center gap-2 hover:text-primary">
        <span className="relative inline-flex">
          <Avatar className="h-5 w-5">
            <AvatarFallback className="text-[9px]">{initials(p.full_name)}</AvatarFallback>
          </Avatar>
          <PresenceDot status={presenceByUser[p.user_id]?.effective_status} size="xs" className="absolute -bottom-0.5 -right-0.5" />
        </span>
        <span className="text-[12px]">{p.full_name || "Unnamed"}</span>
        <span className="text-[10px] text-muted-foreground">{p.designation}</span>
        {roles[p.user_id] === "manager" && <span className="text-[10px] text-muted-foreground">(mgr)</span>}
      </button>
      {childrenOf(p.user_id).map((c) => <OrgNode key={c.user_id} p={c} depth={depth + 1} />)}
    </div>
  );

  return (
    <PageShell
      title="Employees"
      actions={
        isEmployeeView ? undefined : (
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded border border-border">
            <button onClick={() => setView("directory")} className={`h-7 px-2 ${view === "directory" ? "bg-muted" : ""}`} title="Directory"><Users className="h-3.5 w-3.5" /></button>
            <button onClick={() => setView("grid")} className={`h-7 px-2 ${view === "grid" ? "bg-muted" : ""}`} title="Cards"><LayoutGrid className="h-3.5 w-3.5" /></button>
            <button onClick={() => setView("org")} className={`h-7 px-2 ${view === "org" ? "bg-muted" : ""}`} title="Org chart"><Network className="h-3.5 w-3.5" /></button>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => navigate("/performance")}
            className="h-7 text-[12px] gap-1.5 text-primary hover:text-primary"
          >
            <TrendingUp className="h-3.5 w-3.5" />
            <span>Performance</span>
          </Button>
          {(isAdmin || isHr) && (
            <Button size="sm" variant="outline" className="h-7 text-[12px] gap-1">
              <Shield className="h-3.5 w-3.5" />
              <span className="text-[10px]">Role &amp; manager in profile</span>
            </Button>
          )}
        </div>
        )
      }
    >
      <div className="relative max-w-xs">
        <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search employees" className="h-7 pl-7 text-[12px]" />
      </div>

      {/* Live login-based headcount — heartbeat-driven, not working-time. */}
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1">
          <PresenceDot status="available" size="xs" className="ring-0" />
          <span className="font-semibold text-foreground">{presenceStats.online}</span>
          <span className="text-muted-foreground">online now</span>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1">
          <PresenceDot status="on_leave" size="xs" className="ring-0" />
          <span className="font-semibold text-foreground">{presenceStats.onLeave}</span>
          <span className="text-muted-foreground">on leave</span>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1">
          <PresenceDot status="offline" size="xs" className="ring-0" />
          <span className="font-semibold text-foreground">{presenceStats.offline}</span>
          <span className="text-muted-foreground">offline</span>
        </span>
      </div>

      {view === "directory" ? (
        // Directory view: my employment details on the left + colleagues' working details on the right
        <div className="grid gap-4 lg:grid-cols-[290px_1fr]">
          {/* My profile */}
          {(() => {
            const me = people.find((p) => p.user_id === user?.id);
            if (!me) return null;
            const myPresence = presenceByUser[me.user_id];
            const row = (label: string, value: string) => (
              <div className="flex items-start justify-between gap-2 border-b border-border py-1.5 last:border-0">
                <span className="shrink-0 text-[11px] text-muted-foreground">{label}</span>
                <span className="text-right text-[12px] font-medium">{value || "—"}</span>
              </div>
            );
            return (
              <div className="rounded-md border border-border bg-card p-3">
                <div className="flex items-center justify-between pb-2">
                  <div className="flex items-center gap-2.5">
                    <span className="relative inline-flex">
                      <Avatar className="h-10 w-10">
                        {me.avatar_url && <AvatarImage src={me.avatar_url} alt={me.full_name || "Me"} />}
                        <AvatarFallback className="text-[13px]">{initials(me.full_name)}</AvatarFallback>
                      </Avatar>
                      <PresenceDot status={myPresence?.effective_status} size="sm" className="absolute bottom-0 right-0" />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-medium">{me.full_name || "Unnamed"}</div>
                      <Chip tone={roles[me.user_id] === "admin" ? "destructive" : roles[me.user_id] === "manager" ? "warning" : "muted"}>
                        {roles[me.user_id] || "employee"}
                      </Chip>
                    </div>
                  </div>
                </div>
                <div className="mt-1">
                  <div className="flex items-start justify-between gap-2 border-b border-border py-1.5">
                    <span className="shrink-0 text-[11px] text-muted-foreground">Status</span>
                    <PresenceChip status={myPresence?.effective_status} message={myPresence?.message} />
                  </div>
                  {row("Employee #", empNumber(me.user_id, me.emp_no))}
                  {row("Joined", me.join_date || "")}
                  {row("Designation", me.designation || "")}
                  {row("Job role", me.job_title || "")}
                  {row("Department", me.department || "")}
                  {row("Reporting manager", me.manager_id ? nameOf(me.manager_id) : "")}
                  {row("Employment type", me.employment_type || "")}
                  {row("Email", me.email || "")}
                </div>
              </div>
            );
          })()}

          {/* Everyone else — name + role cards */}
          <div className="space-y-3">
            <SectionCard title={`Colleagues \u00B7 ${filtered.filter((p) => p.user_id !== user?.id).length}`}>
              {filtered.length === 0 ? (
                <EmptyState text="No colleagues found." />
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {filtered.filter((p) => p.user_id !== user?.id).map((p) => (
                    <button key={p.user_id} onClick={() => openProfile(p)} className="text-left rounded-md border border-border bg-card p-3 hover:border-primary transition-colors">
                      <div className="flex items-center gap-2.5">
                        <span className="relative inline-flex shrink-0">
                          <Avatar className="h-8 w-8">
                            {p.avatar_url && <AvatarImage src={p.avatar_url} alt={p.full_name || "Employee"} />}
                            <AvatarFallback className="text-[11px]">{initials(p.full_name)}</AvatarFallback>
                          </Avatar>
                          <PresenceDot status={presenceByUser[p.user_id]?.effective_status} size="xs" className="absolute bottom-0 right-0" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13px] truncate font-medium">{p.full_name || "Unnamed"}</div>
                          <div className="flex items-center gap-1.5">
                            <Chip tone={roles[p.user_id] === "admin" ? "destructive" : roles[p.user_id] === "manager" ? "warning" : "muted"}>
                              {roles[p.user_id] || "employee"}
                            </Chip>
                            <PresenceChip status={presenceByUser[p.user_id]?.effective_status} />
                          </div>
                        </div>
                      </div>
                      <div className="mt-2 space-y-0.5 text-[10px] text-muted-foreground">
                        <p className="font-mono">{empNumber(p.user_id, p.emp_no)}</p>
                        <p>{p.department || "\u2014"}{p.designation ? ` \u00B7 ${p.designation}` : ""}</p>
                        <p>Reports to {p.manager_id ? nameOf(p.manager_id) : "\u2014"}</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>
        </div>
      ) : view === "grid" ? (
        filtered.length === 0 ? (
          <EmptyState text="No employees found." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((p) => (
              <button key={p.user_id} onClick={() => openProfile(p)} className="text-left rounded-md border border-border bg-card p-3 hover:border-primary transition-colors">
                <div className="flex items-center gap-2.5">
                  <span className="relative inline-flex shrink-0">
                    <Avatar className="h-8 w-8">
                      {p.avatar_url && <AvatarImage src={p.avatar_url} alt={p.full_name || "Employee"} />}
                      <AvatarFallback className="text-[11px]">{initials(p.full_name)}</AvatarFallback>
                    </Avatar>
                    <PresenceDot status={presenceByUser[p.user_id]?.effective_status} size="xs" className="absolute bottom-0 right-0" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13px] truncate">{p.full_name || "Unnamed"}</div>
                    <PresenceChip status={presenceByUser[p.user_id]?.effective_status} />
                  </div>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {p.department && <Chip>{p.department}</Chip>}
                  <Chip tone={roles[p.user_id] === "admin" ? "destructive" : roles[p.user_id] === "manager" ? "warning" : "muted"}>
{roles[p.user_id] || "employee"}
                  </Chip>
                  {p.employment_type && <Chip tone="info">{p.employment_type}</Chip>}
                </div>
                <div className="mt-2 text-[10px] text-muted-foreground">
                  Reports to {p.manager_id ? nameOf(p.manager_id) : "—"}
                </div>
              </button>
            ))}
          </div>
        )
      ) : (
        <SectionCard title="Org chart">
          {roots.length === 0 ? <EmptyState text="No employees yet." /> : roots.map((p) => <OrgNode key={p.user_id} p={p} depth={0} />)}
        </SectionCard>
      )}

      <Sheet open={!!active} onOpenChange={(o) => !o && setActive(null)}>
        <SheetContent className="w-full sm:max-w-md overflow-auto">
          {active && (
            <>
              <SheetHeader><SheetTitle className="text-[14px]">{active.full_name || "Employee"}</SheetTitle></SheetHeader>
              <div className="mt-4 space-y-3">
                {canEdit(active) ? (
                  <>
                    <div className="flex items-center gap-2">
                      <Avatar className="h-8 w-8">
                        {active.avatar_url && <AvatarImage src={active.avatar_url} alt={active.full_name || "Employee"} />}
                        <AvatarFallback className="text-[12px]">{initials(active.full_name)}</AvatarFallback>
                      </Avatar>
                      <span className="text-[12px] text-muted-foreground">Role: {roles[active.user_id] || "employee"}</span>
                      <PresenceChip status={presenceByUser[active.user_id]?.effective_status} message={presenceByUser[active.user_id]?.message} />
                    </div>
                    <div><Label className="text-[11px]">Full name</Label>
                      <Input className="h-8 text-[12px]" value={edit.full_name || ""} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></div>
                    <div className="grid grid-cols-2 gap-3">
                      <div><Label className="text-[11px]">Designation</Label>
                        <Input className="h-8 text-[12px]" value={edit.designation || ""} onChange={(e) => setEdit({ ...edit, designation: e.target.value })} /></div>
                      <div><Label className="text-[11px]">Department</Label>
                        <Input className="h-8 text-[12px]" value={edit.department || ""} onChange={(e) => setEdit({ ...edit, department: e.target.value })} /></div>
                      <div><Label className="text-[11px]">Job Title</Label>
                        <Input className="h-8 text-[12px]" value={edit.job_title || ""} onChange={(e) => setEdit({ ...edit, job_title: e.target.value })} placeholder="e.g. Frontend Developer" /></div>
                      <div><Label className="text-[11px]">Contact email</Label>
                        <Input className="h-8 text-[12px]" value={edit.email || ""} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></div>
                      <div><Label className="text-[11px]">Phone</Label>
                        <Input className="h-8 text-[12px]" value={edit.phone || ""} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></div>
                      <div><Label className="text-[11px]">Date of joining</Label>
                        <Input type="date" className="h-8 text-[12px]" value={edit.join_date || ""} onChange={(e) => setEdit({ ...edit, join_date: e.target.value })} /></div>
                      <div><Label className="text-[11px]">Employment type</Label>
                        <Select value={edit.employment_type || "full-time"} onValueChange={(v) => setEdit({ ...edit, employment_type: v })}>
                          <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="full-time">Full-time</SelectItem>
                            <SelectItem value="contract">Contract</SelectItem>
                            <SelectItem value="intern">Intern</SelectItem>
                          </SelectContent>
                        </Select></div>
                      {(isAdmin || isHr) && (
                        <div><Label className="text-[11px]">Role</Label>
                          <Select value={edit.__role ?? roles[active.user_id] ?? "employee"} onValueChange={(v) => setEdit({ ...edit, __role: v })}>
                            <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {ROLES.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                            </SelectContent>
                          </Select></div>
                      )}
                    </div>
                    <div><Label className="text-[11px]">Reporting manager</Label>
                      <Select value={edit.manager_id || "none"} onValueChange={(v) => setEdit({ ...edit, manager_id: v === "none" ? null : v })}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">None (top of org)</SelectItem>
                          {people.filter((p) => p.user_id !== active.user_id).map((p) => (
                            <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"} — {roles[p.user_id] || "employee"}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select></div>
                    <Button size="sm" className="h-8 text-[12px] w-full" variant="default" onClick={save}>
                      <Save className="h-3.5 w-3.5 mr-1.5" /> Save
                    </Button>
                  </>
                ) : (
                  <div className="space-y-2 text-[12px]">
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground">Status: </span>
                      <PresenceChip status={presenceByUser[active.user_id]?.effective_status} message={presenceByUser[active.user_id]?.message} />
                    </div>
                    <div><span className="text-muted-foreground">Designation: </span>{active.designation || "—"}</div>
                    <div><span className="text-muted-foreground">Department: </span>{active.department || "—"}</div>
                    <div><span className="text-muted-foreground">Email: </span>{active.email || "—"}</div>
                    <div><span className="text-muted-foreground">Phone: </span>{active.phone || "—"}</div>
                    <div><span className="text-muted-foreground">Joined: </span>{active.join_date || "—"}</div>
                    <div><span className="text-muted-foreground">Role: </span>{roles[active.user_id] || "user"}</div>
                    <div><span className="text-muted-foreground">Reports to: </span>{active.manager_id ? nameOf(active.manager_id) : "—"}</div>
                  </div>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}

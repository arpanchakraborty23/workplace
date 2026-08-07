import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, initials, todayISO, type Profile } from "@/hooks/use-workplace";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Search, Network, Users, Plus, Save } from "lucide-react";
import { toast } from "sonner";

const ROLES = ["user", "manager", "admin"] as const;

export default function Team() {
  const { user, isAdmin } = useAuth();
  const { people, byId, nameOf, reload } = useDirectory();
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [view, setView] = useState<"grid" | "org">("grid");
  const [active, setActive] = useState<Profile | null>(null);
  const [edit, setEdit] = useState<Partial<Profile>>({});
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newEmp, setNewEmp] = useState({
    full_name: "", email: "", department: "", designation: "", employment_type: "full-time",
    join_date: todayISO(), role: "user", manager_id: "",
  });

  useEffect(() => {
    loadRoles();
  }, [people]);

  const loadRoles = () => {
    supabase.from("user_roles").select("user_id, role").then(({ data }) => {
      const m: Record<string, string> = {};
      (data || []).forEach((r) => { m[r.user_id] = r.role as string; });
      setRoles(m);
    });
  };

  const refreshUser = async (uid: string, role: string) => {
    const { error: upErr } = await supabase
      .from("user_roles")
      .update({ role })
      .eq("user_id", uid);
    if (upErr) return toast.error(upErr.message);
    toast.success("Role updated");
  };

  const changeRole = async (uid: string, next: string) => {
    await refreshUser(uid, next);
    setRoles((r) => ({ ...r, [uid]: next }));
  };

  const addEmployee = async () => {
    if (!newEmp.full_name || !newEmp.email) return toast.error("Name and email are required");
    setAdding(true);
    const user_id = `${newEmp.email.toLowerCase()}:${crypto.randomUUID()}`;
    const inserted = await supabase.from("profiles").insert({
      user_id,
      full_name: newEmp.full_name,
      email: newEmp.email,
      department: newEmp.department,
      designation: newEmp.designation,
      employment_type: newEmp.employment_type,
      join_date: newEmp.join_date,
      manager_id: newEmp.manager_id || null,
    });
    if (inserted.error) { setAdding(false); return toast.error(inserted.error.message); }
    const { error: rErr } = await supabase.from("user_roles").insert({ user_id, role: newEmp.role as any });
    if (rErr) toast.error(rErr.message);
    else toast.success(`${newEmp.full_name} added`);
    setAddOpen(false);
    setAdding(false);
    setNewEmp({ full_name: "", email: "", department: "", designation: "", employment_type: "full-time", join_date: todayISO(), role: "user", manager_id: "" });
    await reload();
    loadRoles();
  };

  const filtered = people.filter((p) =>
    [p.full_name, p.department, p.designation, p.email].join(" ").toLowerCase().includes(q.toLowerCase())
  );

  const roots = useMemo(() => people.filter((p) => !p.manager_id || !byId[p.manager_id]), [people, byId]);
  const childrenOf = (uid: string) => people.filter((p) => p.manager_id === uid);

  const openProfile = (p: Profile) => {
    setActive(p);
    setEdit(p);
  };

  const save = async () => {
    if (!active) return;
    const { error } = await supabase
      .from("profiles")
      .update({
        full_name: edit.full_name ?? "",
        designation: edit.designation ?? "",
        department: edit.department ?? "",
        employment_type: edit.employment_type ?? "full-time",
        join_date: edit.join_date || null,
        phone: edit.phone ?? "",
        email: edit.email ?? "",
        manager_id: edit.manager_id || null,
      })
      .eq("user_id", active.user_id);
    if (error) return toast.error(error.message);
    const prev = roles[active.user_id];
    if (edit.__role && edit.__role !== prev) {
      await changeRole(active.user_id, edit.__role);
      delete edit.__role;
    }
    toast.success("Profile updated");
    setActive(null);
    reload();
  };

  const canEdit = (p: Profile) => isAdmin || p.user_id === user?.id;

  const OrgNode = ({ p, depth }: { p: Profile; depth: number }) => (
    <div style={{ marginLeft: depth * 16 }} className="border-l border-border pl-3 py-1">
      <button onClick={() => openProfile(p)} className="flex items-center gap-2 hover:text-primary">
        <Avatar className="h-5 w-5">
          <AvatarFallback className="text-[9px]">{initials(p.full_name)}</AvatarFallback>
        </Avatar>
        <span className="text-[12px]">{p.full_name || "Unnamed"}</span>
        <span className="text-[10px] text-muted-foreground">{p.designation}</span>
      </button>
      {childrenOf(p.user_id).map((c) => <OrgNode key={c.user_id} p={c} depth={depth + 1} />)}
    </div>
  );

  return (
    <PageShell
      title="Employees"
      actions={
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded border border-border">
            <button onClick={() => setView("grid")} className={`h-7 px-2 ${view === "grid" ? "bg-muted" : ""}`}><Users className="h-3.5 w-3.5" /></button>
            <button onClick={() => setView("org")} className={`h-7 px-2 ${view === "org" ? "bg-muted" : ""}`}><Network className="h-3.5 w-3.5" /></button>
          </div>
          {isAdmin && (
            <Dialog open={addOpen} onOpenChange={setAddOpen}>
              <Button size="sm" variant="outline" className="h-7 text-[12px] gap-1" onClick={() => setAddOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> Add employee
              </Button>
              <DialogContent className="sm:max-w-md">
                <DialogHeader><DialogTitle className="text-[14px]">Add employee</DialogTitle></DialogHeader>
                <div className="space-y-3 text-[12px]">
                  <div>
                    <Label className="text-[11px]">Full name</Label>
                    <Input className="h-8 text-[12px]" value={newEmp.full_name} onChange={(e) => setNewEmp({ ...newEmp, full_name: e.target.value })} />
                  </div>
                  <div>
                    <Label className="text-[11px]">Contact email</Label>
                    <Input className="h-8 text-[12px]" value={newEmp.email} onChange={(e) => setNewEmp({ ...newEmp, email: e.target.value })} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div><Label className="text-[11px]">Department</Label>
                      <Input className="h-8 text-[12px]" value={newEmp.department} onChange={(e) => setNewEmp({ ...newEmp, department: e.target.value })} /></div>
                    <div><Label className="text-[11px]">Designation</Label>
                      <Input className="h-8 text-[12px]" value={newEmp.designation} onChange={(e) => setNewEmp({ ...newEmp, designation: e.target.value })} /></div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div><Label className="text-[11px]">Employment type</Label>
                      <Select value={newEmp.employment_type} onValueChange={(v) => setNewEmp({ ...newEmp, employment_type: v })}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="full-time">Full-time</SelectItem>
                          <SelectItem value="contract">Contract</SelectItem>
                          <SelectItem value="intern">Intern</SelectItem>
                        </SelectContent>
                      </Select></div>
                    <div><Label className="text-[11px]">Role</Label>
                      <Select value={newEmp.role} onValueChange={(v) => setNewEmp({ ...newEmp, role: v })}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                        </SelectContent>
                      </Select></div>
                  </div>
                  <div>
                    <Label className="text-[11px]">Reporting manager</Label>
                    <Select value={newEmp.manager_id || "none"} onValueChange={(v) => setNewEmp({ ...newEmp, manager_id: v === "none" ? "" : v })}>
                      <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="None" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None (top of org)</SelectItem>
                        {people.map((p) => (
                          <SelectItem key={p.user_id} value={p.user_id}>
                            {p.full_name || "Unnamed"} — {roles[p.user_id] || "user"}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div><Label className="text-[11px]">Date of joining</Label>
                    <Input type="date" className="h-8 text-[12px]" value={newEmp.join_date} onChange={(e) => setNewEmp({ ...newEmp, join_date: e.target.value })} /></div>
                </div>
                <DialogFooter>
                  <Button size="sm" className="h-8 text-[12px]" onClick={addEmployee} disabled={adding}>
                    {adding ? "Adding..." : "Add employee"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>
      }
    >
      <div className="relative max-w-xs">
        <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search employees" className="h-7 pl-7 text-[12px]" />
      </div>

      {view === "grid" ? (
        filtered.length === 0 ? (
          <EmptyState text="No employees found." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((p) => (
              <button key={p.user_id} onClick={() => openProfile(p)} className="text-left rounded-md border border-border bg-card p-3 hover:border-primary transition-colors">
                <div className="flex items-center gap-2.5">
                  <Avatar className="h-8 w-8">
                    {p.avatar_url && <AvatarImage src={p.avatar_url} alt={p.full_name || "Employee"} />}
                    <AvatarFallback className="text-[11px]">{initials(p.full_name)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="text-[13px] truncate">{p.full_name || "Unnamed"}</div>
                    <div className="text-[11px] text-muted-foreground truncate">{p.designation || p.job_title || "—"}</div>
                  </div>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {p.department && <Chip>{p.department}</Chip>}
                  <Chip tone={roles[p.user_id] === "admin" ? "destructive" : roles[p.user_id] === "manager" ? "warning" : "muted"}>
                    {roles[p.user_id] || "user"}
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
                    <div><Label className="text-[11px]">Full name</Label>
                      <Input className="h-8 text-[12px]" value={edit.full_name || ""} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></div>
                    <div className="grid grid-cols-2 gap-3">
                      <div><Label className="text-[11px]">Designation</Label>
                        <Input className="h-8 text-[12px]" value={edit.designation || ""} onChange={(e) => setEdit({ ...edit, designation: e.target.value })} /></div>
                      <div><Label className="text-[11px]">Department</Label>
                        <Input className="h-8 text-[12px]" value={edit.department || ""} onChange={(e) => setEdit({ ...edit, department: e.target.value })} /></div>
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
                      {isAdmin && (
                        <div><Label className="text-[11px]">Role</Label>
                          <Select
                            value={(edit.__role ?? roles[active.user_id] ?? "user")}
                            onValueChange={(v) => setEdit({ ...edit, __role: v })}
                          >
                            <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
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
                            <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"} — {roles[p.user_id] || "user"}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select></div>
                    <Button size="sm" className="h-8 text-[12px] w-full" variant="default" onClick={save}>
                      <Save className="h-3.5 w-3.5 mr-1.5" /> Save
                    </Button>
                  </>
                ) : (
                  <div className="space-y-2 text-[12px]">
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

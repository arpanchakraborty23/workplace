import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory } from "@/hooks/use-workplace";
import { apiGet, apiPut } from "@/lib/api";
import { toast } from "@/hooks/use-toast";
import { PAGE_LABELS, ROLE_LABELS, DEFAULT_PERMISSIONS, type PageKey } from "@/lib/permissions";
import { Loader2, Lock, RotateCcw, ShieldCheck, UserRound, TrendingUp } from "lucide-react";

// ─── Data shapes (mirrors backend/app/routers/profiles.py) ─────────

type Matrix = {
  roles: string[];
  page_keys: string[];
  role_matrix: Record<string, Record<string, boolean>>;
  user_overrides: Record<string, Record<string, boolean>>;
};

type Tri = "inherit" | "allow" | "deny";

const PAGE_GROUPS: { label: string; keys: PageKey[] }[] = [
  { label: "Workspace", keys: ["home", "analytics", "ai_studio", "tasks", "worksheet", "calendar"] },
  { label: "Projects", keys: ["projects", "clients"] },
  { label: "Collaboration", keys: ["chat", "meetings", "files"] },
  { label: "People & HR", keys: ["team", "attendance", "leaves", "performance"] },
  { label: "System", keys: ["settings"] },
];

export function PermissionsAdminTab() {
  const { refreshPermissions } = useAuth();
  const { people } = useDirectory();
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [roleDraft, setRoleDraft] = useState<Record<string, Record<string, boolean>> | null>(null);
  const [dirtyRoles, setDirtyRoles] = useState<Set<string>>(new Set());
  const [savingRole, setSavingRole] = useState(false);
  const [roleMap, setRoleMap] = useState<Record<string, string>>({});
  const [selectedUserId, setSelectedUserId] = useState<string>("");
  const [userDraft, setUserDraft] = useState<Record<string, Tri>>({});
  const [savingUser, setSavingUser] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, ur] = await Promise.all([
        apiGet<Matrix>("/api/admin/permissions/matrix"),
        apiGet<{ user_id: string; role: string }[]>("/api/user_roles"),
      ]);
      setMatrix(m);
      setRoleDraft(Object.fromEntries(m.roles.map((r) => [r, { ...(m.role_matrix[r] || {}) }])));
      setRoleMap(Object.fromEntries(ur.map((u) => [u.user_id, u.role])));
      setDirtyRoles(new Set());
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Failed to load permissions", variant: "destructive" });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // ─── Role matrix ─────────────────────────────────────────────────

  const roles = matrix?.roles || [];
  const isRoleLocked = (role: string) => role === "admin";

  const toggleRole = (role: string, page: string) => {
    if (isRoleLocked(role) || !roleDraft) return;
    setRoleDraft({ ...roleDraft, [role]: { ...roleDraft[role], [page]: !roleDraft[role][page] } });
    setDirtyRoles((prev) => new Set(prev).add(role));
  };

  const resetRole = (role: string) => {
    if (!roleDraft) return;
    setRoleDraft({ ...roleDraft, [role]: { ...(DEFAULT_PERMISSIONS[role] || {}) } });
    setDirtyRoles((prev) => new Set(prev).add(role));
  };

  const resetAllRoles = () => {
    if (!roleDraft) return;
    const next: Record<string, Record<string, boolean>> = {};
    for (const r of roles) next[r] = { ...(DEFAULT_PERMISSIONS[r] || {}) };
    setRoleDraft(next);
    setDirtyRoles(new Set(roles.filter((r) => r !== "admin")));
  };

  const saveRole = async () => {
    if (!roleDraft || dirtyRoles.size === 0) return;
    setSavingRole(true);
    try {
      for (const role of roles) {
        if (!dirtyRoles.has(role)) continue;
        await apiPut("/api/admin/permissions/role", { role, permissions: { ...roleDraft[role] } });
      }
      toast({ title: "Permissions saved" });
      await load();
      await refreshPermissions();
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Save failed", variant: "destructive" });
    }
    setSavingRole(false);
  };

  // ─── Per-user overrides ──────────────────────────────────────────

  const memberOptions = useMemo(
    () =>
      people
        .filter((p) => p.user_id)
        .map((p) => ({
          id: p.user_id,
          name: p.full_name || "Unknown",
          role: roleMap[p.user_id] || "employee",
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [people, roleMap]
  );

  const selectedMember = memberOptions.find((m) => m.id === selectedUserId);

  // Rebuild the tri-state draft whenever the selection or matrix changes.
  useEffect(() => {
    if (!selectedUserId || !matrix) return;
    const role = roleMap[selectedUserId] || "employee";
    const overrides = matrix.user_overrides[selectedUserId] || {};
    const next: Record<string, Tri> = {};
    for (const pk of matrix.page_keys) {
      next[pk] = pk in overrides ? (overrides[pk] ? "allow" : "deny") : "inherit";
    }
    setUserDraft(next);
  }, [selectedUserId, matrix, roleMap]);

  const roleDefault = (userId: string, page: string) => {
    const role = roleMap[userId] || "employee";
    if (role === "admin") return true;
    return (matrix?.role_matrix[role] || {})[page] ?? false;
  };

  const effectiveUser = (page: string) => {
    const v = userDraft[page];
    if (v === "allow") return true;
    if (v === "deny") return false;
    return roleDefault(selectedUserId, page);
  };

  const saveUser = async () => {
    if (!selectedUserId) return;
    const overrides: Record<string, boolean> = {};
    for (const [page, v] of Object.entries(userDraft)) {
      if (v === "inherit") continue;
      const def = roleDefault(selectedUserId, page);
      if (v === "allow" && def === true) continue; // redundant with role default
      if (v === "deny" && def === false) continue; // redundant with role default
      overrides[page] = v === "allow";
    }
    setSavingUser(true);
    try {
      await apiPut(`/api/admin/permissions/user/${selectedUserId}`, { permissions: overrides });
      toast({ title: "Overrides saved" });
      await load();
      await refreshPermissions();
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Save failed", variant: "destructive" });
    }
    setSavingUser(false);
  };

  const clearUser = () => {
    if (selectedUserId) setUserDraft(Object.fromEntries(Object.keys(userDraft).map((k) => [k, "inherit"])));
  };

  const setTri = (page: string, v: Tri) => setUserDraft((prev) => ({ ...prev, [page]: v }));

  const mutedHint = "text-[10px] text-muted-foreground";

  return (
    <div className="divide-y divide-border">
      {/* ── Spotlight: HR Analysis & Performance Access Control ── */}
      <div className="px-4 md:px-6 py-4 bg-muted/15 border-b border-border">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-md bg-primary/10 text-primary shrink-0 mt-0.5">
              <TrendingUp className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-[13px] font-semibold text-foreground">HR Analysis &amp; Performance Access</h3>
                <Badge variant="outline" className="text-[9px] uppercase font-mono tracking-wider text-primary border-primary/30">
                  Admin Controlled
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Admin decides who can view organizational performance scores, quarterly/monthly reviews, and team member drilldowns.
              </p>
            </div>
          </div>
          {dirtyRoles.size > 0 && (
            <Button onClick={saveRole} disabled={savingRole} size="sm" className="h-7 text-[11px] shrink-0 gap-1.5">
              {savingRole && <Loader2 className="h-3 w-3 animate-spin" />} Save Changes
            </Button>
          )}
        </div>

        {/* Quick Role Status Toggles */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 pt-1">
          {roles.map((r) => {
            const locked = isRoleLocked(r);
            const on = roleDraft?.[r]?.["performance"] ?? false;
            return (
              <div
                key={r}
                className={`flex items-center justify-between p-2 rounded-md border text-[11px] transition-colors ${
                  on
                    ? "bg-primary/5 border-primary/20 text-foreground"
                    : "bg-muted/30 border-border text-muted-foreground"
                }`}
              >
                <div className="min-w-0 pr-1">
                  <div className="font-medium truncate">{ROLE_LABELS[r] || r}</div>
                  <div className="text-[9px] text-muted-foreground">
                    {locked ? "Always allowed" : on ? "Access granted" : "Access blocked"}
                  </div>
                </div>
                {locked ? (
                  <Lock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                ) : (
                  <Switch
                    checked={on}
                    onCheckedChange={() => toggleRole(r, "performance")}
                    disabled={loading || savingRole}
                    className="scale-75"
                    aria-label={`${ROLE_LABELS[r]} HR Analysis Access`}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Spotlight: AI Studio Access Control (admin-only by default) ── */}
      <div className="px-4 md:px-6 py-4 border-b border-border">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-md bg-violet-500/10 text-violet-500 shrink-0 mt-0.5">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-[13px] font-semibold text-foreground">AI Studio Access</h3>
                <Badge variant="outline" className="text-[9px] uppercase font-mono tracking-wider text-violet-500 border-violet-500/30">
                  Admin Only by Default
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Only admins can open AI Studio (chat, image & video generation) unless you grant
                access below — per role or per person. Image/video outputs always carry the
                Markom Production watermark.
              </p>
            </div>
          </div>
          {dirtyRoles.size > 0 && (
            <Button onClick={saveRole} disabled={savingRole} size="sm" className="h-7 text-[11px] shrink-0 gap-1.5">
              {savingRole && <Loader2 className="h-3 w-3 animate-spin" />} Save Changes
            </Button>
          )}
        </div>

        {/* Quick Role Status Toggles */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 pt-1">
          {roles.map((r) => {
            const locked = isRoleLocked(r);
            const on = roleDraft?.[r]?.["ai_studio"] ?? false;
            return (
              <div
                key={r}
                className={`flex items-center justify-between p-2 rounded-md border text-[11px] transition-colors ${
                  on
                    ? "bg-violet-500/5 border-violet-500/20 text-foreground"
                    : "bg-muted/30 border-border text-muted-foreground"
                }`}
              >
                <div className="min-w-0 pr-1">
                  <div className="font-medium truncate">{ROLE_LABELS[r] || r}</div>
                  <div className="text-[9px] text-muted-foreground">
                    {locked ? "Always allowed" : on ? "Access granted" : "Access blocked"}
                  </div>
                </div>
                {locked ? (
                  <Lock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                ) : (
                  <Switch
                    checked={on}
                    onCheckedChange={() => toggleRole(r, "ai_studio")}
                    disabled={loading || savingRole}
                    className="scale-75"
                    aria-label={`${ROLE_LABELS[r]} AI Studio Access`}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Role permissions ── */}
      <div className="px-4 md:px-6 py-4">
        <div className="flex items-center gap-3 mb-1">
          <p className="text-[12px] text-muted-foreground font-medium">Role Permissions</p>
          {dirtyRoles.size > 0 && (
            <Badge variant="secondary" className="h-4 text-[10px] px-1.5 gap-0.5">
              {dirtyRoles.size} unsaved
            </Badge>
          )}
        </div>
        <p className="text-[10px] text-muted-foreground mb-3">
          Access per role. Changes apply to every user of that role except explicit per-user overrides (below).
        </p>

        {loading ? (
          <div className="flex items-center gap-2 justify-center py-8">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            <span className="text-[12px] text-muted-foreground">Loading permissions…</span>
          </div>
        ) : matrix ? (
          <>
            <div className="overflow-x-auto border border-border">
              <table className="w-full border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40">
                    <th className="text-left font-medium text-[11px] px-2.5 py-1.5 text-muted-foreground">Page</th>
                    {roles.map((r) => (
                      <th key={r} className="text-center font-medium text-[11px] px-2 py-1.5">
                        <div className="inline-flex items-center gap-1">
                          <span className={isRoleLocked(r) ? "text-muted-foreground" : ""}>{ROLE_LABELS[r] || r}</span>
                          {isRoleLocked(r) && <Lock className="h-3 w-3 text-muted-foreground" />}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {PAGE_GROUPS.map((g) => (
                    <TableGroupRow key={g.label} label={g.label} colSpan={roles.length + 1}>
                      {g.keys.map((pk) => (
                        <tr key={pk} className="border-b border-border last:border-0 hover:bg-muted/30">
                          <td className="px-2.5 py-1.5 text-[12px]">
                            <div className="font-medium">{PAGE_LABELS[pk] || pk}</div>
                            {pk === "performance" && (
                              <div className="text-[10px] text-muted-foreground font-normal">
                                Team performance scoring, reviews &amp; employee drilldowns
                              </div>
                            )}
                            {pk === "ai_studio" && (
                              <div className="text-[10px] text-muted-foreground font-normal">
                                AI chat, image & video generation (admin-only by default)
                              </div>
                            )}
                          </td>
                          {roles.map((r) => {
                            const locked = isRoleLocked(r);
                            const on = roleDraft?.[r]?.[pk] ?? false;
                            return (
                              <td key={r} className="px-2 py-1.5 text-center">
                                {locked ? (
                                  <span className="inline-flex items-center justify-center h-4 w-8">
                                    <Lock className="h-3 w-3 text-muted-foreground/50" />
                                  </span>
                                ) : (
                                  <Switch
                                    checked={on}
                                    onCheckedChange={() => toggleRole(r, pk)}
                                    disabled={loading}
                                    className="scale-90"
                                    aria-label={`${ROLE_LABELS[r]} ${PAGE_LABELS[pk]}`}
                                  />
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </TableGroupRow>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center gap-2 mt-3">
              <Button onClick={saveRole} disabled={savingRole || dirtyRoles.size === 0} size="sm" className="h-7 text-[12px]">
                {savingRole && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Save Changes
              </Button>
              <Button onClick={resetAllRoles} variant="outline" size="sm" className="h-7 text-[12px] gap-1.5">
                <RotateCcw className="h-3 w-3" /> Reset to defaults
              </Button>
            </div>

            <div className="flex flex-wrap gap-2 mt-2">
              {roles.filter((r) => r !== "admin").map((r) => (
                <button
                  key={r}
                  onClick={() => resetRole(r)}
                  className="text-[10px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline inline-flex items-center gap-1"
                >
                  <RotateCcw className="h-2.5 w-2.5" /> reset {ROLE_LABELS[r] || r}
                </button>
              ))}
              {roles.includes("admin") && (
                <span className="text-[10px] text-muted-foreground inline-flex items-center gap-1">
                  <ShieldCheck className="h-3 w-3" /> Admins always have full access unless a per-user override denies it.
                </span>
              )}
            </div>
          </>
        ) : null}
      </div>

      {/* ── Per-user overrides ── */}
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-1">Individual Access</p>
        <p className={mutedHint + " mb-3"}>Grant or block specific pages for one person, on top of their role.</p>

        <div className="max-w-xs mb-3">
          <Select value={selectedUserId} onValueChange={setSelectedUserId}>
            <SelectTrigger className="h-8 text-[12px]">
              <SelectValue placeholder="Choose a member…" />
            </SelectTrigger>
            <SelectContent>
              {memberOptions.map((m) => (
                <SelectItem key={m.id} value={m.id} className="text-[12px]">
                  {m.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {selectedMember ? (
          <div className="border border-border">
            <div className="flex items-center gap-2 px-2.5 py-2 border-b border-border bg-muted/40">
              <Avatar className="h-5 w-5">
                <AvatarFallback className="text-[9px]">
                  {selectedMember.name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2)}
                </AvatarFallback>
              </Avatar>
              <span className="text-[12px] font-medium truncate">{selectedMember.name}</span>
              <Badge variant="outline" className="h-4 text-[10px] px-1.5 ml-auto capitalize">
                {ROLE_LABELS[selectedMember.role] || selectedMember.role}
              </Badge>
            </div>
            <div className="divide-y divide-border">
              {PAGE_GROUPS.map((g) => (
                <div key={g.label}>
                  <div className="px-2.5 pt-1.5 pb-0.5 text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                    {g.label}
                  </div>
                  {g.keys.map((pk) => {
                    const on = userDraft[pk] !== undefined ? effectiveUser(pk) : roleDefault(selectedUserId, pk);
                    const tri = userDraft[pk] || "inherit";
                    return (
                      <div
                        key={pk}
                        className={`flex items-center gap-3 px-2.5 py-1.5 border-t border-border first-of-type:border-t-0 ${
                          pk === "performance" ? "bg-primary/5 border-l-2 border-l-primary" : ""
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 text-[12px]">
                            <span className={pk === "performance" ? "font-medium text-foreground" : ""}>
                              {PAGE_LABELS[pk] || pk}
                            </span>
                            {pk === "performance" && (
                              <Badge variant="outline" className="text-[9px] py-0 px-1 border-primary/30 text-primary">
                                HR Analytics
                              </Badge>
                            )}
                          </div>
                          {pk === "performance" && (
                            <div className="text-[10px] text-muted-foreground font-normal">
                              Controls whether this member can access /performance and view team evaluations
                            </div>
                          )}
                        </div>
                        <span
                          className={`text-[11px] w-12 text-right font-medium ${
                            on ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {on ? "Allowed" : "Denied"}
                        </span>
                        <Select value={tri} onValueChange={(v) => setTri(pk, v as Tri)}>
                          <SelectTrigger className="h-6 w-24 text-[11px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="inherit" className="text-[11px]">
                              Inherit
                            </SelectItem>
                            <SelectItem value="allow" className="text-[11px]">
                              Allow
                            </SelectItem>
                            <SelectItem value="deny" className="text-[11px]">
                              Deny
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 px-2.5 py-2 border-t border-border">
              <Button onClick={saveUser} disabled={savingUser} size="sm" className="h-7 text-[12px]">
                {savingUser && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Save Overrides
              </Button>
              <Button onClick={clearUser} variant="ghost" size="sm" className="h-7 text-[12px] gap-1.5 text-muted-foreground">
                <RotateCcw className="h-3 w-3" /> Clear
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center gap-2 py-10 border border-dashed border-border rounded-none">
            <UserRound className="h-4 w-4 text-muted-foreground" />
            <span className="text-[12px] text-muted-foreground">Select a member to adjust their access</span>
          </div>
        )}
      </div>
    </div>
  );
}

function TableGroupRow({ label, colSpan, children }: { label: string; colSpan: number; children: React.ReactNode }) {
  return (
    <>
      <tr className="bg-muted/30">
        <td colSpan={colSpan} className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
          {label}
        </td>
      </tr>
      {children}
    </>
  );
}
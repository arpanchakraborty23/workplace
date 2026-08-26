import { useState, useEffect } from "react";
import { AppLayout } from "@/components/AppLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory } from "@/hooks/use-workplace";
import { toast } from "@/hooks/use-toast";
import {
  User, Building2, Users, Bell, Settings as SettingsIcon,
  Mail, Trash2, Shield, Send, AlertTriangle, Loader2, Camera,
  CalendarDays as CalendarDaysIcon, Plus
} from "lucide-react";
import { apiList, apiUpdate, apiDelete, buildQuery, getToken } from "@/lib/api";
import type { Tables } from "@/lib/db-types";

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

// â”€â”€â”€ Profile Tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function ProfileTab() {
  const { user, profile, refreshProfile } = useAuth();
  const [fullName, setFullName] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;

    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!allowedTypes.includes(file.type)) {
      toast({ title: "Invalid file type", description: "Please upload a JPG, PNG, WebP, or GIF image.", variant: "destructive" });
      return;
    }

    const maxSize = 5 * 1024 * 1024; // 5 MB
    if (file.size > maxSize) {
      toast({ title: "File too large", description: "Avatar must be under 5 MB.", variant: "destructive" });
      return;
    }

    const allowedExts = ["jpg", "jpeg", "png", "webp", "gif"];
    const fileExt = (file.name.split(".").pop() || "").toLowerCase();
    if (!allowedExts.includes(fileExt)) {
      toast({ title: "Invalid file extension", description: "Please upload a JPG, PNG, WebP, or GIF image.", variant: "destructive" });
      return;
    }

    setUploadingAvatar(true);
    const filePath = `${user.id}/avatar.${fileExt}`;
    const { error: uploadError } = await supabase.storage.from("avatars").upload(filePath, file, { upsert: true });
    if (uploadError) { toast({ title: "Upload failed", description: uploadError.message, variant: "destructive" }); setUploadingAvatar(false); return; }
    const { data: urlData } = supabase.storage.from("avatars").getPublicUrl(filePath);
    const avatarUrl = `${urlData.publicUrl}?t=${Date.now()}`;
    const { error: updateError } = await supabase.from("profiles").update({ avatar_url: avatarUrl }).eq("user_id", user.id);
    setUploadingAvatar(false);
    if (updateError) toast({ title: "Error", description: updateError.message, variant: "destructive" });
    else { toast({ title: "Avatar updated" }); await refreshProfile(); }
  };

  useEffect(() => {
    if (profile) { setFullName(profile.full_name || ""); setJobTitle(profile.job_title || ""); }
  }, [profile]);

  const initials = fullName.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2);

  const handleSaveProfile = async () => {
    if (!user) return;
    setSaving(true);
    const { error } = await supabase.from("profiles").update({ full_name: fullName, job_title: jobTitle }).eq("user_id", user.id);
    setSaving(false);
    if (error) toast({ title: "Error", description: error.message, variant: "destructive" });
    else { toast({ title: "Profile updated" }); await refreshProfile(); }
  };

  const handleChangePassword = async () => {
    if (!newPassword || newPassword.length < 6) { toast({ title: "Error", description: "Password must be at least 6 characters.", variant: "destructive" }); return; }
    setChangingPassword(true);
    // Prefer backend reset (Resend) if available â€” dict-driven fallback
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:8000";
    try {
      const sess = await supabase.auth.getSession();
      const token = sess.data?.session?.access_token;
      if (token && user?.email) {
        const res = await fetch(`${apiUrl}/api/auth/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ email: user.email, new_password: newPassword }),
        });
        const data = await res.json();
        if (res.ok) {
          setChangingPassword(false);
          toast({ title: "Password updated â€” reset email sent via Resend" });
          setNewPassword("");
          return;
        }
      }
    } catch {}
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setChangingPassword(false);
    if (error) toast({ title: "Error", description: error.message, variant: "destructive" });
    else { toast({ title: "Password updated" }); setNewPassword(""); }
  };

  return (
    <div className="divide-y divide-border">
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Profile Information</p>
        <div className="flex items-center gap-3 mb-4">
          <div className="relative group">
            <Avatar className="h-10 w-10">
              <AvatarImage src={profile?.avatar_url || ""} className="object-contain" />
              <AvatarFallback className="text-[12px]">{initials || "?"}</AvatarFallback>
            </Avatar>
            <label htmlFor="avatar-upload" className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer">
              {uploadingAvatar ? <Loader2 className="h-3.5 w-3.5 animate-spin text-white" /> : <Camera className="h-3.5 w-3.5 text-white" />}
            </label>
            <input id="avatar-upload" type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} disabled={uploadingAvatar} />
          </div>
          <div>
            <p className="text-[13px] font-medium">{fullName || "Your Name"}</p>
            <p className="text-[12px] text-muted-foreground">{user?.email}</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 max-w-lg">
          <div className="space-y-1">
            <Label className="text-[12px]">Full Name</Label>
            <Input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="John Doe" className="h-8 text-[13px]" />
          </div>
          <div className="space-y-1">
            <Label className="text-[12px]">Job Title</Label>
            <Input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="Software Engineer" className="h-8 text-[13px]" />
          </div>
        </div>
        <Button onClick={handleSaveProfile} disabled={saving} size="sm" className="h-7 text-[12px] mt-3">
          {saving && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Save
        </Button>
      </div>

      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Change Password</p>
        <div className="max-w-xs space-y-1">
          <Label className="text-[12px]">New Password</Label>
          <Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="â€¢â€¢â€¢â€¢â€¢â€¢â€¢â€¢" className="h-8 text-[13px]" />
        </div>
        <Button onClick={handleChangePassword} disabled={changingPassword} variant="outline" size="sm" className="h-7 text-[12px] mt-3">
          {changingPassword && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Update Password
        </Button>
      </div>
    </div>
  );
}

// â”€â”€â”€ Company Tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function CompanyTab() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ company_name: "", company_website: "", industry: "", company_size: "", address: "", phone: "" });
  const [existingId, setExistingId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    apiList<any>("company_settings", buildQuery({ eq__user_id: user.id }), true).then((data: any) => {
      if (data) { setForm({ company_name: data.company_name || "", company_website: data.company_website || "", industry: data.industry || "", company_size: data.company_size || "", address: data.address || "", phone: data.phone || "" }); setExistingId(data.id); }
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [user]);

  const handleSave = async () => {
    if (!user) return;
    setSaving(true);
    try {
      const t = getToken();
      const headers = { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) };
      let res: Response;
      if (existingId) {
        res = await fetch(`${API}/api/g/company_settings?eq__id=${existingId}`, { method: "PATCH", headers, body: JSON.stringify(form) });
      } else {
        res = await fetch(`${API}/api/g/company_settings`, { method: "POST", headers, body: JSON.stringify({ ...form, user_id: user.id }) });
      }
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Save failed");
      if (!existingId) {
        const created = await res.json();
        setExistingId(created?.id || null);
      }
      toast({ title: existingId ? "Company settings saved" : "Company settings created" });
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Save failed", variant: "destructive" });
    }
    setSaving(false);
  };

  const update = (key: string, value: string) => setForm(prev => ({ ...prev, [key]: value }));

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="px-4 md:px-6 py-4">
      <p className="text-[12px] text-muted-foreground font-medium mb-3">Company Information</p>
      <div className="grid gap-3 sm:grid-cols-2 max-w-lg">
        <div className="space-y-1"><Label className="text-[12px]">Company Name</Label><Input value={form.company_name} onChange={(e) => update("company_name", e.target.value)} placeholder="Acme Inc." className="h-8 text-[13px]" /></div>
        <div className="space-y-1"><Label className="text-[12px]">Website</Label><Input value={form.company_website} onChange={(e) => update("company_website", e.target.value)} placeholder="https://acme.com" className="h-8 text-[13px]" /></div>
        <div className="space-y-1"><Label className="text-[12px]">Industry</Label>
          <Select value={form.industry} onValueChange={(v) => update("industry", v)}><SelectTrigger className="h-8 text-[13px]"><SelectValue placeholder="Select" /></SelectTrigger><SelectContent>{["Technology","Healthcare","Finance","Education","Retail","Manufacturing","Other"].map(i => <SelectItem key={i} value={i.toLowerCase()}>{i}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1"><Label className="text-[12px]">Company Size</Label>
          <Select value={form.company_size} onValueChange={(v) => update("company_size", v)}><SelectTrigger className="h-8 text-[13px]"><SelectValue placeholder="Select" /></SelectTrigger><SelectContent>{["1-10","11-50","51-200","201-500","501-1000","1000+"].map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1 sm:col-span-2"><Label className="text-[12px]">Address</Label><Input value={form.address} onChange={(e) => update("address", e.target.value)} placeholder="123 Main St" className="h-8 text-[13px]" /></div>
        <div className="space-y-1"><Label className="text-[12px]">Phone</Label><Input value={form.phone} onChange={(e) => update("phone", e.target.value)} placeholder="+1 (555) 000-0000" className="h-8 text-[13px]" /></div>
      </div>
      <Button onClick={handleSave} disabled={saving} size="sm" className="h-7 text-[12px] mt-3">
        {saving && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Save
      </Button>
    </div>
  );
}

// â”€â”€â”€ Team Tab â”€â”€ admin creates accounts (username + password), assigns a role & reporting manager.

const ROLES = [{ value: "employee", label: "Employee" }, { value: "team_lead", label: "Team Lead" }, { value: "manager", label: "Manager" }, { value: "admin", label: "Admin" }];

function TeamTab() {
  const { user } = useAuth();
  const { people, reload } = useDirectory();
  const [members, setMembers] = useState<any[]>([]);
  const [invitations, setInvitations] = useState<any[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<string>("employee");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  // Account-creation form fields.
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<string>("employee");
  const [managerId, setManagerId] = useState<string>("");
  const [department, setDepartment] = useState("");
  const [designation, setDesignation] = useState("");

  const fetchData = async () => {
    const [teamRes, invitationsRes] = await Promise.all([
      supabase.rpc("get_team_members"),
      supabase.from("invitations").select("*").eq("status", "pending"),
    ]);
    setMembers(teamRes.data || []);
    setInvitations(invitationsRes.data || []);
    setLoading(false);
  };

  useEffect(() => { fetchData(); }, []);

  const handleCreateAccount = async () => {
    if (!user || !fullName || !email || !password) {
      return toast({ title: "Missing fields", description: "Full name, email, and password are required.", variant: "destructive" });
    }
    setSending(true);
    // Dict-driven: prefer backend invite (Resend) with fallback to mock
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:8000";
    const token = (supabase as any).auth?.getSession ? (await supabase.auth.getSession()).data?.session?.access_token : null;
    // Try backend invite (new path) â€” sends Resend email
    try {
      const res = await fetch(`${apiUrl}/api/auth/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ email, full_name: fullName, password, role, department: department || undefined, designation: designation || undefined, manager_id: managerId === "none" || !managerId ? undefined : managerId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Invite failed");
      toast({ title: "Account created & invite sent", description: `${fullName} (${role}) â€” email via Resend.` });
      setSending(false);
      resetForm();
      await reload();
      fetchData();
      return;
    } catch (e: any) {
      // Fallback to mock flow for dev without backend
      const { error: upErr } = await supabase.auth.signUp({ email, password, options: { data: { full_name: fullName } } });
      if (upErr) { setSending(false); return toast({ title: "Error", description: upErr.message, variant: "destructive" }); }
      const { data: rows } = await supabase.from("profiles").select("*").eq("email", email);
      const created = rows && rows.length ? rows[0] : undefined;
      if (created) {
        await supabase.from("profiles").update({ department: department || null, designation: designation || null, manager_id: managerId === "none" || !managerId ? null : managerId }).eq("user_id", created.user_id);
        await supabase.from("user_roles").delete().eq("user_id", created.user_id);
        await supabase.from("user_roles").insert({ user_id: created.user_id, role: role as any });
      }
      setSending(false);
      toast({ title: "Account created", description: `${fullName} (${role}) added (mock â€” no email sent). Set VITE_API_URL + RESEND_API_KEY for real email.` });
      resetForm();
      await reload();
      fetchData();
    }
  };

  const resetForm = () => {
    setFullName(""); setEmail(""); setPassword(""); setRole("user");
    setManagerId(""); setDepartment(""); setDesignation("");
  };

  const handleInvite = async () => {
    if (!user || !inviteEmail) return;
    setSending(true);
    const { error } = await supabase.from("invitations").insert({ email: inviteEmail, role: inviteRole as any, invited_by: user.id });
    setSending(false);
    if (error) toast({ title: "Error", description: error.message, variant: "destructive" });
    else { toast({ title: "Invitation sent", description: `Invited ${inviteEmail}` }); setInviteEmail(""); fetchData(); }
  };

  const handleRevoke = async (id: string) => {
    const { error } = await supabase.from("invitations").delete().eq("id", id);
    if (error) toast({ title: "Error", description: error.message, variant: "destructive" });
    else { toast({ title: "Invitation revoked" }); fetchData(); }
  };

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="divide-y divide-border">
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Create account</p>
        <div className="grid gap-3 max-w-lg">
          <div className="grid grid-cols-2 gap-3">
            <div><Label className="text-[11px]">Full name</Label>
              <Input className="h-8 text-[13px]" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Jane Doe" /></div>
            <div><Label className="text-[11px]">Email (login)</Label>
              <Input className="h-8 text-[13px]" value={email} onChange={(e) => setEmail(e.target.value)} type="email" placeholder="jane@company.com" /></div>
          </div>
          <div><Label className="text-[11px]">Password</Label>
            <Input className="h-8 text-[13px]" value={password} onChange={(e) => setPassword(e.target.value)} type="password" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label className="text-[11px]">Role</Label>
              <Select value={role} onValueChange={setRole}>
                <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                <SelectContent>{ROLES.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
              </Select></div>
            <div><Label className="text-[11px]">Reports to</Label>
              <Select value={managerId || "none"} onValueChange={setManagerId}>
                <SelectTrigger className="h-8 text-[12px]"><SelectValue placeholder="None (top of org)" /></SelectTrigger>
                  <SelectContent>
                  <SelectItem value="none">None (top of org)</SelectItem>
                  {people.filter((p) => p.user_id !== user?.id).map((p) => (
                    <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label className="text-[11px]">Department</Label>
              <Input className="h-8 text-[13px]" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="Engineering" /></div>
            <div><Label className="text-[11px]">Designation</Label>
              <Input className="h-8 text-[13px]" value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="Product Engineer" /></div>
          </div>
          <div className="flex items-end">
            <Button size="sm" className="h-8 text-[12px] gap-1.5" onClick={handleCreateAccount} disabled={sending}>
              {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <User className="h-3.5 w-3.5" />}
              Create account
            </Button>
          </div>
        </div>
      </div>

      {invitations.length > 0 && (
        <div className="px-4 md:px-6 py-4">
          <p className="text-[12px] text-muted-foreground font-medium mb-3">Pending Invitations</p>
          <div className="space-y-1">
            {invitations.map((inv: any) => (
              <div key={inv.id} className="flex items-center justify-between py-1.5 px-2 rounded hover:bg-muted/30">
                <div className="flex items-center gap-2">
                  <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-[13px]">{inv.email}</span>
                  <Badge variant="outline" className="text-[10px] h-4 px-1">{inv.role}</Badge>
                </div>
                <Button variant="ghost" size="sm" onClick={() => handleRevoke(inv.id)} className="h-6 w-6 p-0">
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Team Members Â· {members.length}</p>
        <div className="space-y-1">
          {members.map((m: any) => (
            <div key={m.user_id} className="flex items-center justify-between py-1.5 px-2 rounded hover:bg-muted/30">
              <div className="flex items-center gap-2">
                <Avatar className="h-5 w-5">
                  <AvatarImage src={m.avatar_url || ""} />
                  <AvatarFallback className="text-2xs">{(m.full_name || "?").split(" ").map((n: string) => n[0]).join("").toUpperCase().slice(0, 2)}</AvatarFallback>
                </Avatar>
                <span className="text-[13px] font-medium">{m.full_name || "Unnamed"}</span>
                <span className="text-[12px] text-muted-foreground">{m.job_title || m.role || ""}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Badge variant="outline" className="text-[10px] h-4 px-1 gap-0.5">
                  <Shield className="h-2.5 w-2.5" />{m.role}
                </Badge>
                {m.user_id === user?.id && <Badge variant="secondary" className="text-[10px] h-4 px-1">You</Badge>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// â”€â”€â”€ Email Tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function EmailTab() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [prefs, setPrefs] = useState({ email_on_new_bug: true, email_on_assignment: true, email_on_status_change: true, email_on_comment: true, email_on_sla_breach: true, daily_digest: false });
  const [existingId, setExistingId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    supabase.from("notification_preferences").select("*").eq("user_id", user.id).maybeSingle().then(({ data }) => {
      if (data) { setPrefs({ email_on_new_bug: data.email_on_new_bug, email_on_assignment: data.email_on_assignment, email_on_status_change: data.email_on_status_change, email_on_comment: data.email_on_comment, email_on_sla_breach: data.email_on_sla_breach, daily_digest: data.daily_digest }); setExistingId(data.id); }
      setLoading(false);
    });
  }, [user]);

  const handleSave = async () => {
    if (!user) return;
    setSaving(true);
    if (existingId) {
      const { error } = await supabase.from("notification_preferences").update(prefs).eq("id", existingId);
      if (error) toast({ title: "Error", description: error.message, variant: "destructive" }); else toast({ title: "Preferences saved" });
    } else {
      const { data, error } = await supabase.from("notification_preferences").insert({ ...prefs, user_id: user.id }).select().single();
      if (error) toast({ title: "Error", description: error.message, variant: "destructive" }); else { setExistingId(data.id); toast({ title: "Preferences saved" }); }
    }
    setSaving(false);
  };

  const togglePref = (key: keyof typeof prefs) => setPrefs(p => ({ ...p, [key]: !p[key] }));

  const items = [
    { key: "email_on_new_bug" as const, label: "New Bug Reported" },
    { key: "email_on_assignment" as const, label: "Bug Assigned to You" },
    { key: "email_on_status_change" as const, label: "Status Changes" },
    { key: "email_on_comment" as const, label: "New Comments" },
    { key: "email_on_sla_breach" as const, label: "SLA Breach Warning" },
    { key: "daily_digest" as const, label: "Daily Digest" },
  ];

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="divide-y divide-border">
      <div className="px-4 md:px-6 py-3 flex items-start gap-2 bg-muted/30">
        <AlertTriangle className="h-3.5 w-3.5 text-muted-foreground mt-0.5 shrink-0" />
        <p className="text-[12px] text-muted-foreground">Email delivery not yet connected. Preferences will take effect once an email provider is configured.</p>
      </div>
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Email Notifications</p>
        <div className="space-y-1">
          {items.map(item => (
            <div key={item.key} className="flex items-center justify-between py-2 px-2 rounded hover:bg-muted/30">
              <span className="text-[13px]">{item.label}</span>
              <Switch checked={prefs[item.key]} onCheckedChange={() => togglePref(item.key)} className="scale-90" />
            </div>
          ))}
        </div>
        <Button onClick={handleSave} disabled={saving} size="sm" className="h-7 text-[12px] mt-3">
          {saving && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Save Preferences
        </Button>
      </div>
    </div>
  );
}

// â”€â”€â”€ General Tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function GeneralTab() {
  const [theme, setThemeState] = useState<string>(() => {
    if (typeof window !== "undefined") return document.documentElement.classList.contains("dark") ? "dark" : "light";
    return "dark";
  });

  const toggleTheme = (value: string) => {
    setThemeState(value);
    if (value === "dark") { document.documentElement.classList.add("dark"); localStorage.setItem("theme", "dark"); }
    else { document.documentElement.classList.remove("dark"); localStorage.setItem("theme", "light"); }
  };

  return (
    <div className="divide-y divide-border">
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Appearance</p>
        <div className="flex items-center justify-between max-w-lg">
          <span className="text-[13px]">Theme</span>
          <Select value={theme} onValueChange={toggleTheme}>
            <SelectTrigger className="w-[100px] h-7 text-[12px]"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="light">Light</SelectItem><SelectItem value="dark">Dark</SelectItem></SelectContent>
          </Select>
        </div>
      </div>

      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Defaults</p>
        <div className="grid gap-3 sm:grid-cols-2 max-w-lg">
          <div className="space-y-1"><Label className="text-[12px]">Default Severity</Label>
            <Select defaultValue="medium"><SelectTrigger className="h-8 text-[13px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="low">Low</SelectItem><SelectItem value="medium">Medium</SelectItem><SelectItem value="high">High</SelectItem><SelectItem value="critical">Critical</SelectItem></SelectContent></Select></div>
          <div className="space-y-1"><Label className="text-[12px]">Default Environment</Label>
            <Select defaultValue="production"><SelectTrigger className="h-8 text-[13px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="production">Production</SelectItem><SelectItem value="staging">Staging</SelectItem><SelectItem value="development">Development</SelectItem><SelectItem value="qa">QA</SelectItem></SelectContent></Select></div>
        </div>
      </div>

      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-destructive font-medium mb-3">Danger Zone</p>
        <div className="flex items-center justify-between max-w-lg border border-destructive/20 rounded-md p-3">
          <div>
            <p className="text-[13px] font-medium">Delete Account</p>
            <p className="text-[12px] text-muted-foreground">Permanently delete your account and all data.</p>
          </div>
          <Button variant="destructive" size="sm" disabled className="h-7 text-[12px]">Coming Soon</Button>
        </div>
      </div>
    </div>
  );
}

// â”€â”€â”€ Main Settings Page â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

// â”€â”€â”€ Leave Policy & Holidays Tab (admin) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function LeaveAdminTab() {
  const [types, setTypes] = useState<Tables<"leave_types">[]>([]);
  const [holidays, setHolidays] = useState<Tables<"company_holidays">[]>([]);
  const [quotas, setQuotas] = useState<Record<string, number>>({});
  const [hName, setHName] = useState("");
  const [hDate, setHDate] = useState("");
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const [t, h] = await Promise.all([
        apiList<Tables<"leave_types">>("leave_types", buildQuery({ order: "name.asc" })),
        apiList<Tables<"company_holidays">>("company_holidays", buildQuery({ order: "date.asc" })),
      ]);
      setTypes(t || []);
      setQuotas(Object.fromEntries((t || []).map((x) => [x.id, Number(x.default_annual_quota)])));
      setHolidays(h || []);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const saveQuota = async (id: string) => {
    try {
      await apiUpdate("leave_types", `eq__id=${id}`, { default_annual_quota: Number(quotas[id]) || 0 });
      toast({ title: "Quota updated â€” applies to newly provisioned balances" });
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Update failed", variant: "destructive" });
    }
  };

  const addHoliday = async () => {
    if (!hName.trim() || !hDate) return toast({ title: "Name and date required", variant: "destructive" });
    try {
      const t = getToken();
      const res = await fetch(`${API}/api/g/company_holidays`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: JSON.stringify({ name: hName.trim(), date: hDate }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Failed");
      setHName(""); setHDate("");
      toast({ title: "Holiday added â€” visible on everyone's calendar" });
      load();
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Failed to add holiday", variant: "destructive" });
    }
  };

  const delHoliday = async (id: string) => {
    try {
      await apiDelete("company_holidays", `eq__id=${id}`);
      setHolidays((h) => h.filter((x) => x.id !== id));
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Delete failed", variant: "destructive" });
    }
  };

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="px-4 md:px-6 py-4 space-y-6 max-w-xl">
      <div>
        <p className="text-[12px] text-muted-foreground font-medium mb-1">Leave policy</p>
        <p className="text-[11px] text-muted-foreground mb-3">Yearly quota per type. Fresh balance every calendar year; changes apply to balances created after saving.</p>
        <div className="space-y-2">
          {types.map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-2 rounded-md border border-border p-2.5">
              <div className="min-w-0">
                <p className="text-[13px] font-medium truncate">{t.name}</p>
                <p className="text-[10px] text-muted-foreground">{t.is_paid ? "Paid" : "Unpaid"}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  min={0}
                  className="h-7 w-16 text-[12px]"
                  value={quotas[t.id] ?? Number(t.default_annual_quota)}
                  onChange={(e) => setQuotas({ ...quotas, [t.id]: Number(e.target.value) })}
                />
                <span className="text-[11px] text-muted-foreground">/ yr</span>
                <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => saveQuota(t.id)}>Save</Button>
              </div>
            </div>
          ))}
          {types.length === 0 && <p className="text-[12px] text-muted-foreground">No leave types yet.</p>}
        </div>
      </div>

      <div>
        <p className="text-[12px] text-muted-foreground font-medium mb-1">Company holidays</p>
        <p className="text-[11px] text-muted-foreground mb-3">Shown on every employee's calendar.</p>
        <div className="flex gap-2 mb-3">
          <Input className="h-8 flex-1 text-[12px]" placeholder="Diwali" value={hName} onChange={(e) => setHName(e.target.value)} />
          <Input type="date" className="h-8 w-40 text-[12px]" value={hDate} onChange={(e) => setHDate(e.target.value)} />
          <Button size="sm" className="h-8 gap-1 text-[12px]" onClick={addHoliday}><Plus className="h-3.5 w-3.5" /> Add</Button>
        </div>
        <div className="space-y-1">
          {holidays.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">No holidays configured.</p>
          ) : (
            holidays.map((h) => (
              <div key={h.id} className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5">
                <CalendarDaysIcon className="h-3.5 w-3.5 shrink-0 text-warning" />
                <span className="text-[12px] font-medium">{h.name}</span>
                <span className="ml-auto text-[11px] text-muted-foreground">{h.date}</span>
                <button aria-label={`Delete ${h.name}`} className="shrink-0 rounded p-1 text-muted-foreground/60 hover:bg-destructive/10 hover:text-destructive" onClick={() => delHoliday(h.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export default function Settings() {
  const { isAdmin } = useAuth();
  return (
    <AppLayout>
      <div className="flex flex-col h-full">
        <div className="px-4 md:px-6 h-11 border-b border-border flex items-center shrink-0">
          <h1 className="text-[13px] font-medium">Settings</h1>
        </div>

        <div className="flex-1 overflow-auto">
          <Tabs defaultValue="profile" className="flex flex-col md:flex-row h-full">
            <div className="md:w-44 shrink-0 border-b md:border-b-0 md:border-r border-border">
              <TabsList className="flex md:flex-col items-stretch w-full bg-transparent h-auto p-1.5 gap-px">
                <TabsTrigger value="profile" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                  <User className="h-3.5 w-3.5" /> Profile
                </TabsTrigger>
                <TabsTrigger value="company" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                  <Building2 className="h-3.5 w-3.5" /> Company
                </TabsTrigger>
                <TabsTrigger value="team" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                  <Users className="h-3.5 w-3.5" /> Team
                </TabsTrigger>
                <TabsTrigger value="email" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                  <Bell className="h-3.5 w-3.5" /> Notifications
                </TabsTrigger>
                <TabsTrigger value="general" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                  <SettingsIcon className="h-3.5 w-3.5" /> General
                </TabsTrigger>
                {isAdmin && (
                  <TabsTrigger value="leave" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                    <CalendarDaysIcon className="h-3.5 w-3.5" /> Leave & Holidays
                  </TabsTrigger>
                )}
              </TabsList>
            </div>

            <div className="flex-1 min-w-0">
              <TabsContent value="profile" className="m-0"><ProfileTab /></TabsContent>
              <TabsContent value="company" className="m-0"><CompanyTab /></TabsContent>
              <TabsContent value="team" className="m-0"><TeamTab /></TabsContent>
              <TabsContent value="email" className="m-0"><EmailTab /></TabsContent>
              <TabsContent value="general" className="m-0"><GeneralTab /></TabsContent>
              {isAdmin && <TabsContent value="leave" className="m-0"><LeaveAdminTab /></TabsContent>}
            </div>
          </Tabs>
        </div>
      </div>
    </AppLayout>
  );
}

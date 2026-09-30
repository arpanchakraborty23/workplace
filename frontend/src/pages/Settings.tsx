import { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  User, Users, Bell, Settings as SettingsIcon,
  Mail, Trash2, Shield, Send, AlertTriangle, Loader2, Camera,
  CalendarDays as CalendarDaysIcon, Plus, Ban, Unlock,
  Globe, Moon, Sun, Lock, Eye, EyeOff, ShieldCheck, ScrollText, Activity, Clock,
  Volume2, Play, Check, Sparkles, HardDrive, Gauge, MapPin, MonitorSmartphone, RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { apiList, apiCreate, apiUpdate, apiDelete, apiRpc, apiUpload, apiUpdatePassword, buildQuery, getToken, apiGet } from "@/lib/api";
import {
  fetchMyDevices, fetchDeviceConsent, setDeviceConsent, shareMyLocation,
  revokeDevice, registerDevice, reverseGeocode, mapsLink, coordsLabel, getDeviceId,
  type DeviceSession,
} from "@/lib/device";
import type { Tables } from "@/lib/db-types";
import { PermissionsAdminTab } from "@/components/settings/PermissionsAdminTab";
import { PerformanceCriteriaTab } from "@/components/settings/PerformanceCriteriaTab";
import { PoliciesAdminTab } from "@/components/settings/PoliciesAdminTab";
import { CorporateLogsTab } from "@/components/settings/CorporateLogsTab";
import { DeviceAdminTab } from "@/components/settings/DeviceAdminTab";
import { AIUsageTab } from "@/components/settings/AIUsageTab";
import { StorageAdminTab } from "@/components/settings/StorageAdminTab";
import {
  AVAILABLE_TONES,
  getSelectedTone,
  setSelectedTone,
  playToneById,
} from "@/hooks/use-notification-sound";

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

// ─── Profile Tab ───────────────────────────────────────────────────

function timeAgo(iso?: string | null): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "—";
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Real location line for a device: stored label → reverse-geocoded area → raw coords + map link. */
function DeviceLocation({ d }: { d: DeviceSession }) {
  const [resolved, setResolved] = useState<string | null>(null);
  useEffect(() => {
    if (!d.location_label && d.latitude != null && d.longitude != null) {
      let live = true;
      reverseGeocode(d.latitude, d.longitude).then((l) => { if (live && l) setResolved(l); });
      return () => { live = false; };
    }
  }, [d.latitude, d.longitude, d.location_label]);
  const label = d.location_label || resolved;
  if (label) {
    return (
      <span className="flex items-center gap-1.5 text-foreground">
        <MapPin className="h-3 w-3 text-muted-foreground" /> {label}
        {d.latitude != null && d.longitude != null && (
          <a href={mapsLink(d.latitude, d.longitude)} target="_blank" rel="noreferrer"
            className="text-[10px] text-primary hover:underline" title={coordsLabel(d.latitude, d.longitude)}>
            Map
          </a>
        )}
      </span>
    );
  }
  if (d.latitude != null && d.longitude != null) {
    return (
      <a href={mapsLink(d.latitude, d.longitude)} target="_blank" rel="noreferrer"
        className="flex items-center gap-1.5 text-foreground hover:underline"
        title="Open in Google Maps">
        <MapPin className="h-3 w-3 text-muted-foreground" /> {coordsLabel(d.latitude, d.longitude)}
      </a>
    );
  }
  return <span className="text-muted-foreground">Location off</span>;
}

function SecurityDevicesTab() {
  const { user } = useAuth();
  const [devices, setDevices] = useState<DeviceSession[]>([]);
  const [devLoading, setDevLoading] = useState(true);
  const [consent, setConsent] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [logs, setLogs] = useState<Tables<"audit_logs">[]>([]);
  const myDeviceId = getDeviceId();

  const reloadDevices = async () => {
    try {
      setDevices(await fetchMyDevices());
    } catch {
      setDevices([]);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        if (!user) return;
        await registerDevice();
        const [devs, c] = await Promise.all([
          fetchMyDevices().catch(() => [] as DeviceSession[]),
          fetchDeviceConsent().catch(() => false),
        ]);
        setDevices(devs);
        setConsent(c);
      } catch {
        setDevices([]);
      } finally {
        setDevLoading(false);
      }
      try {
        if (user) setLogs(await apiGet<Tables<"audit_logs">[]>(`/api/audit-logs?limit=10&user_id=${user.id}`));
      } catch {
        setLogs([]);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const toggleConsent = async (v: boolean) => {
    setSavingConsent(true);
    try {
      const enabled = await setDeviceConsent(v);
      setConsent(enabled);
      toast({
        title: enabled ? "Location tracking on" : "Location tracking off",
        description: enabled
          ? "Your browser location will be attached to this device."
          : "Stored locations were cleared from all your devices.",
      });
      if (enabled) await handleShare();
      else await reloadDevices();
    } catch (e) {
      toast({ title: "Error", description: e instanceof Error ? e.message : "Failed to save", variant: "destructive" });
    }
    setSavingConsent(false);
  };

  const handleShare = async () => {
    setSharing(true);
    try {
      await shareMyLocation();
      toast({ title: "Location shared", description: "Your current location is now on this device." });
      await reloadDevices();
    } catch (e) {
      toast({ title: "Couldn't get location", description: e instanceof Error ? e.message : "Browser refused location access.", variant: "destructive" });
    }
    setSharing(false);
  };

  const handleRevoke = async (deviceId: string) => {
    setRevoking(deviceId);
    try {
      await revokeDevice(deviceId);
      toast({ title: "Device signed out" });
      await reloadDevices();
    } catch (e) {
      toast({ title: "Error", description: e instanceof Error ? e.message : "Revoke failed", variant: "destructive" });
    }
    setRevoking(null);
  };

  return (
    <div className="divide-y divide-border">
      {/* Location tracking consent */}
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Location tracking</p>
        <div className="flex items-center justify-between py-2 px-2 rounded hover:bg-muted/30">
          <div>
            <span className="text-[13px] font-medium">Share my location</span>
            <p className="text-[11px] text-muted-foreground">Let this device attach your browser location (area name + coordinates) so managers can see where check-ins happen. Stored only with your consent.</p>
          </div>
          <Switch checked={consent} onCheckedChange={toggleConsent} disabled={savingConsent} className="scale-90" />
        </div>
        {consent && (
          <div className="px-2 mt-1">
            <Button onClick={handleShare} disabled={sharing} variant="outline" size="sm" className="h-7 text-[12px] gap-1.5">
              {sharing ? <Loader2 className="h-3 w-3 animate-spin" /> : <MapPin className="h-3 w-3" />}
              {sharing ? "Locating…" : "Share my current location"}
            </Button>
          </div>
        )}
      </div>

      {/* My devices */}
      <div className="px-4 md:px-6 py-4">
        <div className="flex items-center justify-between mb-3">
          <p className="text-[12px] text-muted-foreground font-medium">My devices &middot; {devices.length}</p>
          <Button onClick={reloadDevices} variant="ghost" size="sm" className="h-6 text-[11px] gap-1">
            <RefreshCw className="h-3 w-3" /> Refresh
          </Button>
        </div>
        {devLoading ? (
          <div className="flex justify-center py-6"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
        ) : devices.length === 0 ? (
          <div className="py-6 text-center text-[11px] text-muted-foreground">No devices registered yet.</div>
        ) : (
          <div className="space-y-3">
            {devices.map((d) => (
              <div key={d.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-border bg-muted/20">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <MonitorSmartphone className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <span className="text-[12px] font-medium truncate">{d.device_name || "Unknown device"}</span>
                    {d.device_id === myDeviceId && <Badge variant="secondary" className="text-[9px] h-4 px-1">This device</Badge>}
                    {!d.is_active && <Badge variant="outline" className="text-[9px] h-4 px-1">Revoked</Badge>}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-1">
                    Last seen {timeAgo(d.last_seen)}
                    {d.ip_address ? ` · ${d.ip_address}` : ""}
                  </div>
                </div>
                <div className="flex flex-col items-start sm:items-end gap-1 text-[11px]">
                  <DeviceLocation d={d} />
                  {d.device_id !== myDeviceId && d.is_active && (
                    <Button
                      variant="ghost" size="sm" onClick={() => handleRevoke(d.device_id)}
                      disabled={revoking === d.device_id}
                      className="h-6 text-[11px] text-muted-foreground hover:text-destructive px-1"
                    >
                      {revoking === d.device_id ? <Loader2 className="h-3 w-3 animate-spin" /> : "Sign out device"}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent activity */}
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Recent activity</p>
        <p className="text-[11px] text-muted-foreground mb-4">Your recent logins and system activity. If you notice anything unusual, please change your password.</p>
        {logs.length === 0 ? (
          <div className="py-6 text-center text-[11px] text-muted-foreground">No recent activity found.</div>
        ) : (
          <div className="space-y-3">
            {logs.map((log) => (
              <div key={log.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-border bg-muted/20">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] font-medium uppercase">{log.action}</span>
                    <Badge variant="outline" className="text-[9px] h-4 px-1 capitalize">{log.entity_type}</Badge>
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-1">
                    {new Date(log.created_at).toLocaleString()}
                    {log.device ? ` · ${String(log.device).slice(0, 60)}` : ""}
                  </div>
                </div>
                <div className="flex flex-col items-start sm:items-end text-[11px]">
                  <span className="flex items-center gap-1.5 text-foreground">
                    <Globe className="h-3 w-3 text-muted-foreground" /> {log.ip_address || "127.0.0.1"}
                  </span>
                  {log.location && <span className="flex items-center gap-1.5 text-foreground mt-0.5"><MapPin className="h-3 w-3 text-muted-foreground" /> {log.location}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ProfileTab() {
  return (
    <Tabs defaultValue="general" className="flex flex-col h-full relative">
      <div className="px-4 md:px-6 pt-3 border-b border-border bg-card sticky top-0 z-10">
        <TabsList className="bg-transparent h-auto p-0 gap-6">
          <TabsTrigger value="general" className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-primary border-b-2 border-transparent rounded-none px-1 py-1.5 text-[12px]">
            General Settings
          </TabsTrigger>
          <TabsTrigger value="notifications" className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-primary border-b-2 border-transparent rounded-none px-1 py-1.5 text-[12px]">
            Notifications
          </TabsTrigger>
          <TabsTrigger value="security" className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-primary border-b-2 border-transparent rounded-none px-1 py-1.5 text-[12px]">
            Security & Devices
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="general" className="m-0 focus-visible:outline-none">
        <ProfileGeneralTab />
      </TabsContent>
      <TabsContent value="notifications" className="m-0 focus-visible:outline-none">
        <NotificationsTab />
      </TabsContent>
      <TabsContent value="security" className="m-0 focus-visible:outline-none">
        <SecurityDevicesTab />
      </TabsContent>
    </Tabs>
  );
}

function ProfileGeneralTab() {
  const { user, profile, refreshProfile } = useAuth();
  const [newPassword, setNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  
  const [theme, setThemeState] = useState<string>(() => {
    if (typeof window !== "undefined") return document.documentElement.classList.contains("dark") ? "dark" : "light";
    return "dark";
  });
  const [language, setLanguage] = useState(() => localStorage.getItem("mk_lang") || "en");
  const [timezone, setTimezone] = useState(() => localStorage.getItem("mk_tz") || "Asia/Kolkata");
  const [dateFormat, setDateFormat] = useState(() => localStorage.getItem("mk_date_format") || "dd MMM yyyy");
  const [compactMode, setCompactMode] = useState(() => localStorage.getItem("mk_compact") === "true");
  const [savingGeneral, setSavingGeneral] = useState(false);

  const toggleTheme = (value: string) => {
    setThemeState(value);
    if (value === "dark") { document.documentElement.classList.add("dark"); localStorage.setItem("theme", "dark"); }
    else { document.documentElement.classList.remove("dark"); localStorage.setItem("theme", "light"); }
  };

  const handleSaveGeneral = async () => {
    setSavingGeneral(true);
    localStorage.setItem("mk_lang", language);
    localStorage.setItem("mk_tz", timezone);
    localStorage.setItem("mk_date_format", dateFormat);
    localStorage.setItem("mk_compact", String(compactMode));
    if (compactMode) {
      document.documentElement.classList.add("compact");
    } else {
      document.documentElement.classList.remove("compact");
    }
    await new Promise(r => setTimeout(r, 300));
    toast({ title: "Settings saved" });
    setSavingGeneral(false);
  };

  const timezones = [
    "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Tokyo",
    "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles",
    "Europe/London", "Europe/Berlin", "Europe/Paris", "UTC",
  ];

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!allowedTypes.includes(file.type)) { toast({ title: "Invalid file type", variant: "destructive" }); return; }
    if (file.size > 5 * 1024 * 1024) { toast({ title: "File too large", description: "Avatar must be under 5 MB.", variant: "destructive" }); return; }
    setUploadingAvatar(true);
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const filePath = `${user.id}/avatar.${ext}`;
    try {
      await apiUpload("avatars", file, filePath);
      await apiUpdate("profiles", `eq__user_id=${user.id}`, { avatar_url: filePath });
      toast({ title: "Avatar updated" });
      await refreshProfile();
    } catch (e: any) { toast({ title: "Error", description: e?.message || "Upload failed", variant: "destructive" }); }
    setUploadingAvatar(false);
  };

  const handleChangePassword = async () => {
    if (!newPassword || newPassword.length < 6) { toast({ title: "Error", description: "Password must be at least 6 characters.", variant: "destructive" }); return; }
    setChangingPassword(true);
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:8000";
    try {
      const token = getToken();
      if (token && user?.email) {
        const res = await fetch(`${apiUrl}/api/auth/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ email: user.email, new_password: newPassword }),
        });
        const data = await res.json();
        if (res.ok) { setChangingPassword(false); toast({ title: "Password updated" }); setNewPassword(""); return; }
      }
    } catch {}
    setChangingPassword(false);
    try { await apiUpdatePassword(newPassword); toast({ title: "Password updated" }); setNewPassword(""); }
    catch (e: any) { toast({ title: "Error", description: e?.message || "Password update failed", variant: "destructive" }); }
  };

  const Field = ({ label, value }: { label: string; value: string }) => (
    <div>
      <Label className="text-[11px]">{label}</Label>
      <div className="h-8 text-[13px] flex items-center text-foreground bg-muted/30 rounded-md px-3 border border-border/50">
        {value || <span className="text-muted-foreground italic">Not set</span>}
      </div>
    </div>
  );

  const fullName = profile?.full_name || "";
  const initials = fullName.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2);
  const fmtDate = (d: string | null) => {
    if (!d) return "";
    try { return new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }); } catch { return d; }
  };

  return (
    <div className="divide-y divide-border">
      {/* Header */}
      <div className="px-4 md:px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="relative group">
            <Avatar className="h-12 w-12">
              <AvatarImage src={profile?.avatar_url || ""} className="object-contain" />
              <AvatarFallback className="text-[14px]">{initials || "?"}</AvatarFallback>
            </Avatar>
            <label htmlFor="avatar-upload" className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer">
              {uploadingAvatar ? <Loader2 className="h-3.5 w-3.5 animate-spin text-white" /> : <Camera className="h-3.5 w-3.5 text-white" />}
            </label>
            <input id="avatar-upload" type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} disabled={uploadingAvatar} />
          </div>
          <div>
            <p className="text-[14px] font-medium">{fullName || "Your Name"}</p>
            <p className="text-[12px] text-muted-foreground">{user?.email}</p>
            {profile?.emp_no && <p className="text-[11px] text-muted-foreground font-mono">{profile.emp_no}</p>}
          </div>
        </div>
      </div>

      {/* Personal Information */}
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Personal Information</p>
        <div className="grid gap-3 sm:grid-cols-2 max-w-lg">
          <Field label="Full Name" value={fullName} />
          <Field label="Phone" value={profile?.phone || ""} />
        </div>
      </div>

      {/* Employment Details */}
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Employment Details</p>
        <div className="grid gap-3 sm:grid-cols-2 max-w-lg">
          <Field label="Employee ID" value={profile?.emp_no || ""} />
          <Field label="Job Title" value={profile?.job_title || ""} />
          <Field label="Designation" value={profile?.designation || ""} />
          <Field label="Department" value={profile?.department || ""} />
          <Field label="Employment Type" value={profile?.employment_type ? profile.employment_type.charAt(0).toUpperCase() + profile.employment_type.slice(1) : ""} />
          <Field label="Date of Joining" value={fmtDate(profile?.join_date || null)} />
        </div>
      </div>

      {/* Change Password */}
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Change Password</p>
        <div className="max-w-xs space-y-1">
          <div className="relative">
            <Input
              type={showPassword ? "text" : "password"}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Enter new password"
              className="h-8 text-[13px] pr-8"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              tabIndex={-1}
            >
              {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
          <p className="text-[10px] text-muted-foreground">Password is only visible to you</p>
        </div>
        <Button onClick={handleChangePassword} disabled={changingPassword || !newPassword} variant="outline" size="sm" className="h-7 text-[12px] mt-2">
          {changingPassword && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Update Password
        </Button>
      </div>

      {/* General Settings */}
      <div className="px-4 md:px-6 py-4 border-t border-border mt-4 pt-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Appearance</p>
        <div className="flex items-center justify-between max-w-lg">
          <span className="text-[13px]">Theme</span>
          <Select value={theme} onValueChange={toggleTheme}>
            <SelectTrigger className="w-[100px] h-7 text-[12px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="light"><span className="flex items-center gap-1.5"><Sun className="h-3 w-3" /> Light</span></SelectItem>
              <SelectItem value="dark"><span className="flex items-center gap-1.5"><Moon className="h-3 w-3" /> Dark</span></SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center justify-between max-w-lg mt-2">
          <div>
            <span className="text-[13px]">Compact Mode</span>
            <p className="text-[11px] text-muted-foreground">Reduce spacing and padding throughout the UI</p>
          </div>
          <Switch checked={compactMode} onCheckedChange={setCompactMode} className="scale-90" />
        </div>
      </div>

      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Regional</p>
        <div className="grid gap-3 sm:grid-cols-2 max-w-lg">
          <div className="space-y-1">
            <Label className="text-[12px]">Language</Label>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger className="h-8 text-[13px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="en">English</SelectItem>
                <SelectItem value="hi">Hindi</SelectItem>
                <SelectItem value="ar">Arabic</SelectItem>
                <SelectItem value="es">Spanish</SelectItem>
                <SelectItem value="fr">French</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-[12px]">Time Zone</Label>
            <Select value={timezone} onValueChange={setTimezone}>
              <SelectTrigger className="h-8 text-[13px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {timezones.map(tz => <SelectItem key={tz} value={tz}>{tz.replace(/_/g, " ")}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-[12px]">Date Format</Label>
            <Select value={dateFormat} onValueChange={setDateFormat}>
              <SelectTrigger className="h-8 text-[13px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="dd MMM yyyy">26 Aug 2026</SelectItem>
                <SelectItem value="dd/MM/yyyy">26/08/2026</SelectItem>
                <SelectItem value="MM/dd/yyyy">08/26/2026</SelectItem>
                <SelectItem value="yyyy-MM-dd">2026-08-26</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      <div className="px-4 md:px-6 py-4 pb-6">
        <Button onClick={handleSaveGeneral} disabled={savingGeneral} size="sm" className="h-7 text-[12px]">
          {savingGeneral && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Save General Settings
        </Button>
      </div>
    </div>
  );
}

// ─── Team Tab (admin only) ────────────────────────────────────────

const ROLES = [
  { value: "employee", label: "Employee" },
  { value: "team_lead", label: "Team Lead" },
  { value: "manager", label: "Manager" },
  { value: "hr", label: "HR" },
  { value: "admin", label: "Admin" },
];

function TeamTab() {
  const { user, isAdmin } = useAuth();
  const { people, reload } = useDirectory();
  const queryClient = useQueryClient();
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<string>("employee");
  const [sending, setSending] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<string>("employee");
  const [managerId, setManagerId] = useState<string>("");
  const [department, setDepartment] = useState("");
  const [designation, setDesignation] = useState("");
  const [empNo, setEmpNo] = useState("");
  const [joinDate, setJoinDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [employmentType, setEmploymentType] = useState<string>("full-time");
  const [jobTitle, setJobTitle] = useState("");
  const [blockingUserId, setBlockingUserId] = useState<string | null>(null);

  const { data: members = [], refetch: refetchMembers, isLoading: membersLoading } = useQuery<any[]>({
    queryKey: ["team_members"],
    queryFn: async () => {
      const { data } = await apiRpc<any>("get_team_members");
      return data || [];
    },
  });

  const { data: invitations = [], refetch: refetchInvitations, isLoading: invitationsLoading } = useQuery<any[]>({
    queryKey: ["invitations"],
    queryFn: async () => {
      try {
        const t = getToken();
        const res = await fetch(`${API}/api/auth/invitations`, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
        return res.ok ? res.json() : [];
      } catch { return []; }
    },
  });

  const handleCreateAccount = async () => {
    if (!user || !fullName || !email || !password) {
      return toast({ title: "Missing fields", description: "Full name, email, and password are required.", variant: "destructive" });
    }
    setSending(true);
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:8000";
    const token = getToken();
    try {
      const res = await fetch(`${apiUrl}/api/auth/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          email, full_name: fullName, password, role,
          department: department || undefined,
          designation: designation || undefined,
          manager_id: managerId === "none" || !managerId ? undefined : managerId,
          emp_no: empNo || undefined,
          join_date: joinDate || undefined,
          employment_type: employmentType || undefined,
          job_title: jobTitle || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Invite failed");
      toast({ title: "Account created", description: `${fullName} (${role})` });
      setSending(false);
      resetForm();
      await reload();
      queryClient.invalidateQueries({ queryKey: ["team_members"] });
      queryClient.invalidateQueries({ queryKey: ["invitations"] });
      return;
    } catch (e: any) {
      setSending(false);
      toast({ title: "Error", description: e?.message || "Account creation failed", variant: "destructive" });
    }
  };

  const resetForm = () => {
    setFullName(""); setEmail(""); setPassword(""); setRole("employee");
    setManagerId(""); setDepartment(""); setDesignation("");
    setEmpNo(""); setJoinDate(new Date().toISOString().split("T")[0]);
    setEmploymentType("full-time"); setJobTitle("");
  };

  const handleInvite = async () => {
    if (!user || !inviteEmail) return;
    setSending(true);
    try {
      const t = getToken();
      const res = await fetch(`${API}/api/auth/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Invite failed");
      toast({ title: "Invitation sent", description: `Invited ${inviteEmail}` });
      setInviteEmail("");
      queryClient.invalidateQueries({ queryKey: ["invitations"] });
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Invite failed", variant: "destructive" });
    }
    setSending(false);
  };

  const handleRevoke = async (id: string) => {
    try {
      const t = getToken();
      const res = await fetch(`${API}/api/auth/invitations/${id}`, { method: "DELETE", headers: t ? { Authorization: `Bearer ${t}` } : {} });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Revoke failed");
      toast({ title: "Invitation revoked" });
      queryClient.invalidateQueries({ queryKey: ["invitations"] });
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Revoke failed", variant: "destructive" });
    }
  };

  const handleBlockUser = async (userId: string, currentlyBlocked: boolean) => {
    if (!isAdmin) return;
    const action = currentlyBlocked ? "unblock" : "block";
    if (!currentlyBlocked) {
      // Confirm before blocking
      const target = members.find((m: any) => m.user_id === userId);
      const confirmed = window.confirm(`Are you sure you want to ${action} ${target?.full_name || "this user"}? They will no longer be visible in the system.`);
      if (!confirmed) return;
    }
    setBlockingUserId(userId);
    try {
      const t = getToken();
      const res = await fetch(`${API}/api/auth/block-user`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: JSON.stringify({ user_id: userId, blocked: !currentlyBlocked }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Action failed");
      toast({ title: `User ${action}ed`, description: `${data.action}` });
      await reload();
      queryClient.invalidateQueries({ queryKey: ["team_members"] });
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Action failed", variant: "destructive" });
    }
    setBlockingUserId(null);
  };

  if (membersLoading || invitationsLoading) return <div className="flex justify-center py-12"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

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
          <div className="grid grid-cols-2 gap-3">
            <div><Label className="text-[11px]">Job Role</Label>
              <Input className="h-8 text-[13px]" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="e.g. Frontend Developer" /></div>
            <div><Label className="text-[11px]">Employment Type</Label>
              <Select value={employmentType} onValueChange={setEmploymentType}>
                <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="full-time">Full-time</SelectItem>
                  <SelectItem value="part-time">Part-time</SelectItem>
                  <SelectItem value="contract">Contract</SelectItem>
                  <SelectItem value="intern">Intern</SelectItem>
                  <SelectItem value="freelance">Freelance</SelectItem>
                </SelectContent>
              </Select></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label className="text-[11px]">Employee ID</Label>
              <Input className="h-8 text-[13px]" value={empNo} onChange={(e) => setEmpNo(e.target.value)} placeholder="Auto-generated if empty" /></div>
            <div><Label className="text-[11px]">Date of Joining</Label>
              <Input className="h-8 text-[13px]" type="date" value={joinDate} onChange={(e) => setJoinDate(e.target.value)} /></div>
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
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Team Members &middot; {members.length}</p>
        <div className="space-y-1">
          {members.map((m: any) => (
            <div key={m.user_id} className="flex items-center justify-between py-1.5 px-2 rounded hover:bg-muted/30">
              <div className="flex items-center gap-2 min-w-0">
                <Avatar className="h-5 w-5">
                  <AvatarImage src={m.avatar_url || ""} />
                  <AvatarFallback className="text-2xs">{(m.full_name || "?").split(" ").map((n: string) => n[0]).join("").toUpperCase().slice(0, 2)}</AvatarFallback>
                </Avatar>
                <span className="text-[13px] font-medium truncate">{m.full_name || "Unnamed"}</span>
                <span className="text-[12px] text-muted-foreground truncate hidden sm:inline">{m.job_title || m.role || ""}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Badge variant="outline" className="text-[10px] h-4 px-1 gap-0.5">
                  <Shield className="h-2.5 w-2.5" />{m.role}
                </Badge>
                {m.user_id === user?.id && <Badge variant="secondary" className="text-[10px] h-4 px-1">You</Badge>}
                {isAdmin && m.user_id !== user?.id && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                    onClick={() => handleBlockUser(m.user_id, m.blocked)}
                    disabled={blockingUserId === m.user_id}
                    title={m.blocked ? "Unblock user" : "Block user"}
                  >
                    {blockingUserId === m.user_id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : m.blocked ? (
                      <Unlock className="h-3 w-3" />
                    ) : (
                      <Ban className="h-3 w-3" />
                    )}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Notifications Tab ────────────────────────────────────────────

function NotificationsTab() {
  const { user } = useAuth();
  const [saving, setSaving] = useState(false);
  const [prefs, setPrefs] = useState({ email_on_new_bug: true, email_on_assignment: true, email_on_status_change: true, email_on_comment: true, email_on_sla_breach: true, daily_digest: false });
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem("mk_notif_sound") !== "false");
  const [ringtoneEnabled, setRingtoneEnabled] = useState(() => localStorage.getItem("mk_notif_ringtone") !== "false");
  const [meetingToneEnabled, setMeetingToneEnabled] = useState(() => localStorage.getItem("mk_notif_meeting_tone") !== "false");
  const [selectedTone, setSelectedToneState] = useState(() => getSelectedTone());
  const [existingId, setExistingId] = useState<string | null>(null);

  const { data: notifPref, isLoading: notifPrefLoading } = useQuery<any>({
    queryKey: ["notification_preferences", user?.id],
    queryFn: () => apiList<any>("notification_preferences", buildQuery({ eq__user_id: user!.id }), true),
    enabled: !!user,
  });

  useEffect(() => {
    if (notifPref) {
      setPrefs({ email_on_new_bug: notifPref.email_on_new_bug, email_on_assignment: notifPref.email_on_assignment, email_on_status_change: notifPref.email_on_status_change, email_on_comment: notifPref.email_on_comment, email_on_sla_breach: notifPref.email_on_sla_breach, daily_digest: notifPref.daily_digest });
      if (notifPref.sound_enabled !== undefined) setSoundEnabled(notifPref.sound_enabled);
      if (notifPref.ringtone_enabled !== undefined) setRingtoneEnabled(notifPref.ringtone_enabled);
      setExistingId(notifPref.id);
    }
  }, [notifPref]);

  const handleToneChange = (toneId: string) => {
    setSelectedToneState(toneId);
    setSelectedTone(toneId);
    playToneById(toneId);
  };

  const previewTone = (e: React.MouseEvent, toneId: string) => {
    e.stopPropagation();
    playToneById(toneId);
  };

  const handleSave = async () => {
    if (!user) return;
    setSaving(true);
    // Persist sound prefs to localStorage immediately
    localStorage.setItem("mk_notif_sound", String(soundEnabled));
    localStorage.setItem("mk_notif_ringtone", String(ringtoneEnabled));
    localStorage.setItem("mk_notif_meeting_tone", String(meetingToneEnabled));
    setSelectedTone(selectedTone);
    const payload = { ...prefs, sound_enabled: soundEnabled, ringtone_enabled: ringtoneEnabled, meeting_tone_enabled: meetingToneEnabled, user_id: user.id };
    if (existingId) {
      try {
        await apiUpdate("notification_preferences", `eq__id=${existingId}`, payload);
        toast({ title: "Preferences saved" });
      } catch (e: any) {
        toast({ title: "Error", description: e?.message || "Save failed", variant: "destructive" });
      }
    } else {
      try {
        const created = await apiCreate("notification_preferences", payload);
        setExistingId(created?.id || null);
        toast({ title: "Preferences saved" });
      } catch (e: any) {
        toast({ title: "Error", description: e?.message || "Save failed", variant: "destructive" });
      }
    }
    setSaving(false);
  };

  const togglePref = (key: keyof typeof prefs) => setPrefs(p => ({ ...p, [key]: !p[key] }));

  const emailItems = [
    { key: "email_on_new_bug" as const, label: "New Task Reported" },
    { key: "email_on_assignment" as const, label: "Task Assigned to You" },
    { key: "email_on_status_change" as const, label: "Status Changes" },
    { key: "email_on_comment" as const, label: "New Comments" },
    { key: "email_on_sla_breach" as const, label: "Deadline Warning" },
    { key: "daily_digest" as const, label: "Daily Digest" },
  ];

  if (notifPrefLoading) return <div className="flex justify-center py-12"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="divide-y divide-border">
      {/* Sound & Ringtone */}
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">In-App Sounds</p>
        <div className="space-y-2">
          <div className="flex items-center justify-between py-2 px-2 rounded hover:bg-muted/30">
            <div>
              <span className="text-[13px] font-medium">Notification Sound</span>
              <p className="text-[11px] text-muted-foreground">Play a tone when new notifications arrive</p>
            </div>
            <Switch checked={soundEnabled} onCheckedChange={setSoundEnabled} className="scale-90" />
          </div>

          {/* Tone selection clips */}
          {soundEnabled && (
            <div className="mx-2 p-3 rounded-lg border border-border bg-card/60 space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[12px] font-medium text-foreground">Notification Tone Clips</span>
                  <p className="text-[10px] text-muted-foreground">Choose your preferred sound clip. Click play to preview.</p>
                </div>
                <Badge variant="outline" className="text-[10px] font-mono capitalize">
                  Active: {AVAILABLE_TONES.find((t) => t.id === selectedTone)?.name || selectedTone}
                </Badge>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {AVAILABLE_TONES.map((tone) => {
                  const isSelected = selectedTone === tone.id;
                  return (
                    <div
                      key={tone.id}
                      onClick={() => handleToneChange(tone.id)}
                      className={cn(
                        "relative flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer",
                        isSelected
                          ? "border-primary/80 bg-primary/10 shadow-sm ring-1 ring-primary/30"
                          : "border-border hover:border-muted-foreground/30 bg-background/50 hover:bg-muted/30"
                      )}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-1.5">
                          <span className={cn("text-[12px] font-medium leading-tight", isSelected ? "text-primary" : "text-foreground")}>
                            {tone.name}
                          </span>
                          {isSelected && <Check className="h-3 w-3 text-primary shrink-0" />}
                        </div>
                        <p className="text-[10px] text-muted-foreground mt-0.5 leading-snug line-clamp-1">{tone.description}</p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0 text-muted-foreground hover:text-primary hover:bg-primary/15 rounded-full"
                        onClick={(e) => previewTone(e, tone.id)}
                        title={`Preview ${tone.name}`}
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between py-2 px-2 rounded hover:bg-muted/30">
            <div>
              <span className="text-[13px] font-medium">Meeting Ringtone</span>
              <p className="text-[11px] text-muted-foreground">Ring when someone initiates a call with you</p>
            </div>
            <Switch checked={ringtoneEnabled} onCheckedChange={setRingtoneEnabled} className="scale-90" />
          </div>
          <div className="flex items-center justify-between py-2 px-2 rounded hover:bg-muted/30">
            <div>
              <span className="text-[13px] font-medium">Meeting Admin Tone</span>
              <p className="text-[11px] text-muted-foreground">Play a chime when recording starts or meeting is scheduled</p>
            </div>
            <Switch checked={meetingToneEnabled} onCheckedChange={setMeetingToneEnabled} className="scale-90" />
          </div>
        </div>
      </div>

      {/* Email Notifications */}
      <div className="px-4 md:px-6 py-4">
        <p className="text-[12px] text-muted-foreground font-medium mb-3">Email Notifications</p>
        <div className="space-y-1">
          {emailItems.map(item => (
            <div key={item.key} className="flex items-center justify-between py-2 px-2 rounded hover:bg-muted/30">
              <span className="text-[13px]">{item.label}</span>
              <Switch checked={prefs[item.key]} onCheckedChange={() => togglePref(item.key)} className="scale-90" />
            </div>
          ))}
        </div>
        <div className="px-2 mt-2">
          <p className="text-[11px] text-muted-foreground">Email delivery not yet connected. Preferences will take effect once an email provider is configured.</p>
        </div>
      </div>

      <div className="px-4 md:px-6 py-3">
        <Button onClick={handleSave} disabled={saving} size="sm" className="h-7 text-[12px]">
          {saving && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />} Save Preferences
        </Button>
      </div>
    </div>
  );
}



// ─── Leave Policy & Holidays Tab (admin) ──────────────────────────

function LeaveAdminTab() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [quotas, setQuotas] = useState<Record<string, number>>({});
  const [hName, setHName] = useState("");
  const [hDate, setHDate] = useState("");

  const [workStartTime, setWorkStartTime] = useState("09:30");
  const [workEndTime, setWorkEndTime] = useState("18:30");
  const [lateThreshold, setLateThreshold] = useState("10:00");
  const [requiredHours, setRequiredHours] = useState("8.0");
  const [autoCheckoutTime, setAutoCheckoutTime] = useState("21:00");
  const [savingWorkingHours, setSavingWorkingHours] = useState(false);

  const { data: typesRaw } = useQuery<Tables<"leave_types">[]>({
    queryKey: ["leave_types"],
    queryFn: async () => {
      const res = await apiList<Tables<"leave_types">>("leave_types", buildQuery({ order: "name.asc" }));
      return Array.isArray(res) ? res : [];
    },
  });
  const types = Array.isArray(typesRaw) ? typesRaw : [];

  const { data: holidaysRaw } = useQuery<Tables<"company_holidays">[]>({
    queryKey: ["company_holidays"],
    queryFn: async () => {
      const res = await apiList<Tables<"company_holidays">>("company_holidays", buildQuery({ order: "date.asc" }));
      return Array.isArray(res) ? res : [];
    },
  });
  const holidays = Array.isArray(holidaysRaw) ? holidaysRaw : [];

  const { data: companySettingsRaw } = useQuery<Tables<"company_settings">[]>({
    queryKey: ["company_settings"],
    queryFn: async () => {
      try {
        const res = await apiList<Tables<"company_settings">>("company_settings");
        return Array.isArray(res) ? res : [];
      } catch {
        return [];
      }
    },
  });
  const companySettingsList = Array.isArray(companySettingsRaw) ? companySettingsRaw : [];
  const companySetting = companySettingsList[0];

  useEffect(() => {
    if (companySetting) {
      if (companySetting.work_start_time) setWorkStartTime(companySetting.work_start_time);
      if (companySetting.work_end_time) setWorkEndTime(companySetting.work_end_time);
      if (companySetting.late_threshold) setLateThreshold(companySetting.late_threshold);
      if (companySetting.required_hours != null) setRequiredHours(String(companySetting.required_hours));
      if (companySetting.auto_checkout_time) setAutoCheckoutTime(companySetting.auto_checkout_time);
    }
  }, [companySetting]);

  useEffect(() => {
    if (types.length > 0 && Object.keys(quotas).length === 0) {
      setQuotas(Object.fromEntries(types.map((x) => [x.id, Number(x.default_annual_quota)])));
    }
  }, [types, quotas]);

  const saveWorkingHours = async () => {
    setSavingWorkingHours(true);
    try {
      const payload: any = {
        work_start_time: workStartTime,
        work_end_time: workEndTime,
        late_threshold: lateThreshold,
        required_hours: parseFloat(requiredHours) || 8.0,
        standard_daily_hours: parseFloat(requiredHours) || 8.0,
        auto_checkout_time: autoCheckoutTime,
      };
      if (user?.id) {
        payload.user_id = user.id;
      }

      if (companySetting?.id) {
        await apiUpdate("company_settings", `eq__id=${companySetting.id}`, payload);
      } else {
        await apiCreate("company_settings", { ...payload, company_name: "Markom Workplace" });
      }

      toast({ title: "Working hours & attendance schedule saved" });
      queryClient.invalidateQueries({ queryKey: ["company_settings"] });
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Failed to save working hours", variant: "destructive" });
    } finally {
      setSavingWorkingHours(false);
    }
  };

  const saveQuota = async (id: string) => {
    try {
      await apiUpdate("leave_types", `eq__id=${id}`, { default_annual_quota: Number(quotas[id]) || 0 });
      toast({ title: "Quota updated — applies to newly provisioned balances" });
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
      toast({ title: "Holiday added — visible on everyone's calendar" });
      queryClient.invalidateQueries({ queryKey: ["company_holidays"] });
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Failed to add holiday", variant: "destructive" });
    }
  };

  const delHoliday = async (id: string) => {
    try {
      await apiDelete("company_holidays", `eq__id=${id}`);
      queryClient.invalidateQueries({ queryKey: ["company_holidays"] });
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Delete failed", variant: "destructive" });
    }
  };

  if (types.length === 0) return <div className="flex justify-center py-12"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="px-4 md:px-6 py-4 space-y-6 max-w-xl">
      {/* Working Hours & Attendance Schedule */}
      <div className="rounded-lg border border-border bg-card p-4 space-y-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Clock className="h-4 w-4 text-primary" />
            <p className="text-[13px] font-semibold">Working Hours & Attendance Schedule</p>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Configure official office timings, late arrival threshold, required daily hours, and early leave rules.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label className="text-[11px]">Work Start Time</Label>
            <Input
              type="time"
              className="h-8 text-[12px]"
              value={workStartTime}
              onChange={(e) => setWorkStartTime(e.target.value)}
            />
            <p className="text-[10px] text-muted-foreground">Expected start (e.g. 09:30)</p>
          </div>

          <div className="space-y-1">
            <Label className="text-[11px]">Work End Time</Label>
            <Input
              type="time"
              className="h-8 text-[12px]"
              value={workEndTime}
              onChange={(e) => setWorkEndTime(e.target.value)}
            />
            <p className="text-[10px] text-muted-foreground">Standard checkout time (e.g. 18:30)</p>
          </div>

          <div className="space-y-1">
            <Label className="text-[11px]">Late Mark Threshold</Label>
            <Input
              type="time"
              className="h-8 text-[12px]"
              value={lateThreshold}
              onChange={(e) => setLateThreshold(e.target.value)}
            />
            <p className="text-[10px] text-muted-foreground">Check-in past this is flagged as Late (e.g. 10:00)</p>
          </div>

          <div className="space-y-1">
            <Label className="text-[11px]">Required Daily Hours</Label>
            <Input
              type="number"
              step="0.5"
              min="1"
              max="24"
              className="h-8 text-[12px]"
              value={requiredHours}
              onChange={(e) => setRequiredHours(e.target.value)}
            />
            <p className="text-[10px] text-muted-foreground">Checkout before this or Work End marks Early Leave</p>
          </div>

          <div className="space-y-1 sm:col-span-2">
            <Label className="text-[11px]">Auto-Checkout Cutoff</Label>
            <Input
              type="time"
              className="h-8 text-[12px] sm:w-1/2"
              value={autoCheckoutTime}
              onChange={(e) => setAutoCheckoutTime(e.target.value)}
            />
            <p className="text-[10px] text-muted-foreground">Nightly cutoff to auto-close uncompleted sessions (e.g. 21:00)</p>
          </div>
        </div>

        <div className="rounded bg-muted/40 border border-border/50 p-2.5 text-[11px] space-y-1 text-muted-foreground">
          <p>• <strong>Late arrival:</strong> Any check-in past <span className="font-mono text-foreground">{lateThreshold || "10:00"}</span> is labeled as <span className="text-warning font-medium">Late</span>.</p>
          <p>• <strong>Early leave:</strong> Any check-out before <span className="font-mono text-foreground">{workEndTime || "18:30"}</span> or under <span className="font-mono text-foreground">{requiredHours || 8} hrs</span> is labeled as <span className="text-warning font-medium">Early Leave</span>.</p>
          <p>• <strong>Tamper protection:</strong> Duplicate check-ins and non-manager alterations to check-in times are blocked.</p>
        </div>

        <Button
          size="sm"
          className="h-7 text-[12px] gap-1.5"
          onClick={saveWorkingHours}
          disabled={savingWorkingHours}
        >
          {savingWorkingHours ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Clock className="h-3.5 w-3.5" />}
          Save Working Hours
        </Button>
      </div>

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
          <Input className="h-8 flex-1 text-[12px]" placeholder="Holiday name" value={hName} onChange={(e) => setHName(e.target.value)} />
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

// ─── Main Settings Page ────────────────────────────────────────────

export default function Settings() {
  const { isAdmin, isHr } = useAuth();
  const canManageHR = isAdmin || isHr;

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
                  <User className="h-3.5 w-3.5" /> Personalization
                </TabsTrigger>
                {canManageHR && (
                  <TabsTrigger value="team" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                    <Users className="h-3.5 w-3.5" /> Team
                  </TabsTrigger>
                )}
                {canManageHR && (
                  <TabsTrigger value="storage" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                    <HardDrive className="h-3.5 w-3.5 text-primary" /> Storage
                  </TabsTrigger>
                )}
                {isAdmin && (
                  <TabsTrigger value="permissions" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                    <ShieldCheck className="h-3.5 w-3.5" /> Access Control
                  </TabsTrigger>
                )}
                {isAdmin && (
                  <TabsTrigger value="performance-criteria" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                    <Gauge className="h-3.5 w-3.5" /> Performance Criteria
                  </TabsTrigger>
                )}
                {canManageHR && (
                  <TabsTrigger value="policies" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                    <ScrollText className="h-3.5 w-3.5" /> Policies
                  </TabsTrigger>
                )}
                {canManageHR && (
                  <TabsTrigger value="devices" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                    <MonitorSmartphone className="h-3.5 w-3.5" /> Devices
                  </TabsTrigger>
                )}
                {isAdmin && (
                  <TabsTrigger value="logs" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                    <Activity className="h-3.5 w-3.5" /> Corporate Logs
                  </TabsTrigger>
                )}

                <TabsTrigger value="ai-usage" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full text-foreground font-medium">
                  <Sparkles className="h-3.5 w-3.5 text-primary" /> AI Usage & Cost
                </TabsTrigger>
                {canManageHR && (
                  <TabsTrigger value="leave" className="justify-start gap-1.5 text-[12px] h-7 px-2 data-[state=active]:bg-muted w-full">
                    <CalendarDaysIcon className="h-3.5 w-3.5" /> Leave & Holidays
                  </TabsTrigger>
                )}
              </TabsList>
            </div>

            <div className="flex-1 min-w-0">
              <TabsContent value="profile" className="m-0"><ProfileTab /></TabsContent>
              {canManageHR && <TabsContent value="team" className="m-0"><TeamTab /></TabsContent>}
              {canManageHR && <TabsContent value="storage" className="m-0"><StorageAdminTab /></TabsContent>}
              {isAdmin && <TabsContent value="permissions" className="m-0"><PermissionsAdminTab /></TabsContent>}
              {isAdmin && <TabsContent value="performance-criteria" className="m-0"><PerformanceCriteriaTab /></TabsContent>}
              {canManageHR && <TabsContent value="policies" className="m-0"><PoliciesAdminTab /></TabsContent>}
              {canManageHR && <TabsContent value="devices" className="m-0"><DeviceAdminTab /></TabsContent>}
              {isAdmin && <TabsContent value="logs" className="m-0"><CorporateLogsTab /></TabsContent>}

              <TabsContent value="ai-usage" className="m-0"><AIUsageTab /></TabsContent>
              {canManageHR && <TabsContent value="leave" className="m-0"><LeaveAdminTab /></TabsContent>}
            </div>
          </Tabs>
        </div>
      </div>
    </AppLayout>
  );
}

import { useEffect, useState, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useLiveCall } from "@/contexts/LiveCallContext";
import { useDirectory } from "@/hooks/use-workplace";
import { playMeetingAdminTone } from "@/hooks/use-notification-sound";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { apiList, apiCreate, buildQuery, apiSignedUrl, apiDelete } from "@/lib/api";
import { initials as nameInitials } from "@/hooks/use-workplace";
import { Video, Loader2, Phone, CalendarDays, History, Users, Clock, Eye, RotateCcw, Trash2, Lock, Globe, Share2, Play, Check, ShieldCheck } from "lucide-react";
import { FilePreview, type FileLike } from "@/components/FilePreview";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import type { Tables } from "@/lib/db-types";

const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

// Dict-driven tab config — no if/else
const TABS: Record<string, { label: string; icon: any }> = {
  upcoming: { label: "Upcoming", icon: CalendarDays },
  history: { label: "History", icon: History },
  recordings: { label: "Recordings", icon: Video },
};

export default function Meetings() {
  const { user } = useAuth();
  const { people, nameOf } = useDirectory();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRoom = searchParams.get("room") || "";
  const [roomName, setRoomName] = useState(initialRoom);
  const live = useLiveCall();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState("upcoming");
  const [projects, setProjects] = useState<Tables<"projects">[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [meetingToDelete, setMeetingToDelete] = useState<any>(null);
  const [directCallee, setDirectCallee] = useState<string>("none");
  const [form, setForm] = useState({ title: "", project_id: "none", scheduled_at: "", duration: "30", attendee_ids: [] as string[], guests: "" });
  const [previewFile, setPreviewFile] = useState<FileLike | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  // Recording sharing state
  const [shareMeeting, setShareMeeting] = useState<any | null>(null);
  const [shareType, setShareType] = useState<"private" | "attendees" | "all" | "custom">("private");
  const [selectedShareUsers, setSelectedShareUsers] = useState<string[]>([]);
  const [savingShare, setSavingShare] = useState(false);

  const getAuthHeader = async (): Promise<Record<string, string>> => {
    const t = localStorage.getItem("mk_token");
    return t ? { Authorization: `Bearer ${t}` } : {};
  };

  const openRecording = (m: any) => {
    const raw = m.recording_url;
    if (!raw) return void toast.error("No recording for this meeting");
    const urls = raw.split(",").filter((u: string) => !u.startsWith("egress:")).map((u: string) => u.trim());
    if (urls.length === 0) return void toast.error("Recording is still processing...");
    const urlToPlay = urls[urls.length - 1]; // Pick the most recent one
    setPreviewFile({
      file_path: urlToPlay,
      file_name: `${m.title || "Meeting Recording"}.mp4`,
      mime_type: "video/mp4",
      bucket: urlToPlay.startsWith("recordings/") ? "recordings" : "workplace-files",
    });
    setPreviewOpen(true);
  };

  const openShareDialog = (m: any) => {
    setShareMeeting(m);
    const cur = m.recording_shared_with || "";
    if (!cur) {
      setShareType("private");
      setSelectedShareUsers([]);
    } else if (cur === "attendees") {
      setShareType("attendees");
      setSelectedShareUsers([]);
    } else if (cur === "all") {
      setShareType("all");
      setSelectedShareUsers([]);
    } else {
      setShareType("custom");
      setSelectedShareUsers(cur.split(",").filter(Boolean));
    }
  };

  const handleSaveShare = async () => {
    if (!shareMeeting) return;
    setSavingShare(true);
    try {
      const h = await getAuthHeader();
      const res = await fetch(`${API_URL}/api/meetings/${shareMeeting.id}/recording/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...h },
        body: JSON.stringify({
          share_type: shareType,
          user_ids: selectedShareUsers,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Failed to update sharing settings");
      }
      toast.success("Recording sharing updated");
      setShareMeeting(null);
      queryClient.invalidateQueries({ queryKey: ["meetings"] });
    } catch (err: any) {
      toast.error(err?.message || "Could not save share settings");
    } finally {
      setSavingShare(false);
    }
  };

  const { data: meetings = [] } = useQuery<Tables<"meetings">[]>({
    queryKey: ["meetings", "upcoming"],
    queryFn: async () => {
      try {
        const h = await getAuthHeader();
        const r = await fetch(`${API_URL}/api/meetings?scope=upcoming`, { headers: h });
        if (r.ok) return r.json();
      } catch {}
      const data = await apiList("meetings", buildQuery({ order: "scheduled_at.asc" }));
      return (data as any) || [];
    },
  });

  const { data: history = [] } = useQuery<any[]>({
    queryKey: ["meetings", "history"],
    queryFn: async () => {
      try {
        const h = await getAuthHeader();
        const r = await fetch(`${API_URL}/api/meetings?scope=history`, { headers: h });
        if (r.ok) return r.json();
      } catch {}
      return [];
    },
    refetchInterval: 15000,
  });


  const { data: fetchRecordings = [] } = useQuery<any[]>({
    queryKey: ["meetings", "recordings"],
    queryFn: async () => {
      try {
        const h = await getAuthHeader();
        const r = await fetch(`${API_URL}/api/meetings?scope=recordings`, { headers: h });
        if (r.ok) return r.json();
      } catch {}
      return [];
    },
    refetchInterval: 15000,
  });

  // Unique recordings from the new fetch or fallback to derived if backend fails
  const derivedRecordings = ([...meetings, ...history] as any[]).filter((m) => m.recording_url && String(m.recording_url).split(",").some((u) => !u.trim().startsWith("egress:")));
  const allRecordings = fetchRecordings.length > 0 ? fetchRecordings : derivedRecordings;
  const uniqueRecordings = Array.from(new Map(allRecordings.map((m: any) => [m.id, m])).values());

  const loadProjects = async () => {
    const p = await apiList<Tables<"projects">>("projects", buildQuery({ order: "name.asc" }));
    setProjects((p as Tables<"projects">[]) || []);
  };

  useState(() => { loadProjects(); });

  // Incoming-call ringing lives in global CallContext (app-wide ringtone)

  useEffect(() => { if (initialRoom) setRoomName(initialRoom); }, [initialRoom]);

  // Auto-join when arriving with ?room= (notification link)
  const autoJoined = useRef(false);
  useEffect(() => {
    if (initialRoom && !live.session && !live.joining && !autoJoined.current) {
      autoJoined.current = true;
      live.startCall(initialRoom);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRoom]);

  // All connection logic lives in LiveCallContext (survives route changes → minimize works)
  const startCall = (rawName: string, title?: string) => {
    if (!rawName?.trim()) return;
    const clean = rawName.trim();
    setSearchParams({ room: clean }, { replace: true });
    const allKnown = [...meetings, ...history];
    const found = allKnown.find((m: any) => m.meeting_link === clean || m.title === clean || m.id === clean);
    const resolvedTitle =
      title ||
      found?.title ||
      (!clean.startsWith("call:") && !clean.startsWith("mtg:") && !clean.includes(":") ? clean : undefined);
    void live.startCall(clean, resolvedTitle);
  };

  const deleteMeeting = async (m: any) => {
    if (!m?.id) return;
    try {
      const h = await getAuthHeader();
      let ok = false;
      try {
        const r = await fetch(`${API_URL}/api/meetings/${m.id}`, {
          method: "DELETE",
          headers: h,
        });
        if (r.ok) {
          ok = true;
        } else {
          const err = await r.json().catch(() => ({}));
          throw new Error(err.detail || "Delete failed");
        }
      } catch (backendErr: any) {
        if (backendErr?.message && backendErr.message !== "Delete failed") {
          throw backendErr;
        }
        await apiDelete("meetings", `eq__id=${m.id}`);
        ok = true;
      }
      if (ok) {
        toast.success("Meeting deleted");
        queryClient.invalidateQueries({ queryKey: ["meetings"] });
      }
    } catch (e: any) {
      toast.error(e?.message || "Could not delete meeting");
    }
  };

  const directCall = async () => {
    if (directCallee === "none" || !user) return toast.error("Select an employee");
    const callee = people.find((p) => p.user_id === directCallee);
    const callTitle = `Call with ${callee?.full_name || directCallee}`;
    // Try backend direct call for ringing
    try {
      const h = await getAuthHeader();
      const r = await fetch(`${API_URL}/api/calls/direct`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...h },
        body: JSON.stringify({ callee_ids: [directCallee], title: callTitle }),
      });
      if (r.ok) {
        const j = await r.json();
        toast.success(`Calling ${callee?.full_name} — ringing...`);
        startCall(j.room, callTitle);
        return;
      }
    } catch {}
    // Fallback: ephemeral room
    const room = `call:${[user.id, directCallee].sort().join(":")}:${Date.now().toString(36)}`;
    startCall(room, callTitle);
  };

  const createMeeting = async () => {
    if (!form.title.trim() || !form.scheduled_at) return toast.error("Title and date required");
    try {
      const h = await getAuthHeader();
      const r = await fetch(`${API_URL}/api/meetings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...h },
        body: JSON.stringify({
          title: form.title,
          project_id: form.project_id === "none" ? null : form.project_id,
          scheduled_at: new Date(form.scheduled_at).toISOString(),
          duration_minutes: Number(form.duration) || 30,
          attendee_ids: form.attendee_ids,
          guest_emails: form.guests.split(",").map((s) => s.trim()).filter(Boolean),
        }),
      });
      if (!r.ok) throw new Error((await r.json()).detail || "Failed");
      playMeetingAdminTone();
      toast.success("Meeting scheduled — notifications sent");
      setCreateOpen(false);
      setForm({ title: "", project_id: "none", scheduled_at: "", duration: "30", attendee_ids: [], guests: "" });
      queryClient.invalidateQueries({ queryKey: ["meetings"] });
    } catch (e: any) {
      // Fallback via generic API (no-op if backend already created it)
      if (e?.message !== "Failed") return toast.error(e?.message || "Failed to schedule");
      toast.error("Could not schedule meeting");
    }
  };

  const leave = async () => {
    // If host, mark meeting ended for attendance
    try {
      const h = await getAuthHeader();
      const mtId = meetings.find((m: any) => m.meeting_link === live.session?.roomName)?.id;
      if (mtId) await fetch(`${API_URL}/api/meetings/${mtId}/end`, { method: "POST", headers: h });
    } catch {}
    live.leave();
    setRoomName(""); setSearchParams({}, { replace: true });
  };

  // The active call renders globally via LiveCallProvider (full-screen or minimized widget)

  return (
    <PageShell title="Meetings" actions={
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1.5">
          <Select value={directCallee} onValueChange={setDirectCallee}>
            <SelectTrigger className="h-7 w-36 text-[11px]"><SelectValue placeholder="Call employee" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Select employee</SelectItem>
              {people.filter((p) => p.user_id !== user?.id).map((p) => <SelectItem key={p.user_id} value={p.user_id}>{p.full_name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button size="sm" className="h-7 text-[11px] gap-1" onClick={directCall}><Phone className="h-3.5 w-3.5" /> Call</Button>
        </div>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild><Button size="sm" variant="outline" className="h-7 text-[11px] gap-1"><CalendarDays className="h-3.5 w-3.5" /> Schedule</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle className="text-[14px]">Schedule meeting — host is you</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div><Label className="text-[11px]">Title *</Label><Input className="h-8 text-[12px]" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Project sync with Acme" /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><Label className="text-[11px]">Project</Label>
                  <Select value={form.project_id} onValueChange={(v) => setForm({ ...form, project_id: v })}>
                    <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">No project</SelectItem>{projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div><Label className="text-[11px]">Duration (min)</Label>
                  <Select value={form.duration} onValueChange={(v) => setForm({ ...form, duration: v })}>
                    <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="15">15</SelectItem><SelectItem value="30">30</SelectItem><SelectItem value="60">60</SelectItem></SelectContent>
                  </Select>
                </div>
              </div>
              <div><Label className="text-[11px]">Date & time</Label><Input type="datetime-local" className="h-8 text-[12px]" value={form.scheduled_at} onChange={(e) => setForm({ ...form, scheduled_at: e.target.value })} /></div>
              <div><Label className="text-[11px]">Guests (external — no account needed)</Label>
                <Input className="h-8 text-[12px]" placeholder="client@acme.com, candidate@gmail.com" value={form.guests} onChange={(e) => setForm({ ...form, guests: e.target.value })} />
                <p className="mt-1 text-[10px] text-muted-foreground">Comma-separated. They join via the guest link on the meeting row.</p>
              </div>
                <div className="space-y-1.5 pt-1">
                  <Label className="text-[11px]">Attendees</Label>
                  <div className="max-h-40 overflow-y-auto border border-border rounded-lg p-2 space-y-1 divide-y divide-border/30">
                    {people.filter((p) => p.user_id !== user?.id).map((p) => {
                      const isSelected = form.attendee_ids.includes(p.user_id);
                      return (
                        <label key={p.user_id} className="flex items-center justify-between py-1.5 px-2 hover:bg-muted/50 rounded cursor-pointer text-[12px] transition-colors">
                          <div className="flex items-center gap-2.5">
                            <Avatar className="h-6 w-6 border"><AvatarFallback className="text-[10px]">{nameInitials(p.full_name)}</AvatarFallback></Avatar>
                            <span className="font-medium text-foreground">{p.full_name}</span>
                          </div>
                          <Checkbox 
                            checked={isSelected}
                            onCheckedChange={(checked) => setForm({ ...form, attendee_ids: checked ? [...form.attendee_ids, p.user_id] : form.attendee_ids.filter((id) => id !== p.user_id) })}
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
            </div>
            <DialogFooter><Button size="sm" className="h-8 text-[12px]" onClick={createMeeting}>Schedule & notify</Button></DialogFooter>
          </DialogContent>
        </Dialog>
        <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={() => { const r = prompt("Room name"); if (r) startCall(r); }}><Video className="h-3.5 w-3.5" /> Join by name</Button>
      </div>
    }>
      {/* Incoming call ringing is rendered globally by CallContext */}

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Input
          className="h-8 text-[12px] max-w-xs"
          placeholder="Meeting name or title to start / join..."
          value={roomName}
          onChange={(e) => setRoomName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && startCall(roomName, roomName)}
        />
        <Button
          size="sm"
          className="h-8 gap-1.5 text-[12px]"
          onClick={() => startCall(roomName, roomName)}
          disabled={live.joining || !roomName.trim()}
        >
          {live.joining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Video className="h-3.5 w-3.5" />}
          Start / Join meeting
        </Button>
      </div>
      {live.error && <p className="text-[11px] text-destructive mb-2">{live.error}</p>}
      {live.session && live.minimized && (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2">
          <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-success" /></span>
          <span className="text-[11px] text-muted-foreground">In call: <span className="font-medium text-foreground">{live.session.roomName}</span> — running as a mini widget</span>
          <Button size="sm" variant="outline" className="ml-auto h-6 text-[10px]" onClick={live.restore}>Return to call</Button>
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-8">
          {Object.entries(TABS).map(([k, v]) => <TabsTrigger key={k} value={k} className="text-[12px] gap-1.5"><v.icon className="h-3.5 w-3.5" />{v.label}</TabsTrigger>)}
        </TabsList>

        <TabsContent value="upcoming" className="mt-4 space-y-3">
          <SectionCard title={`Upcoming · ${meetings.length}`}>
            {meetings.length === 0 ? <EmptyState text="No upcoming meetings — schedule one or call an employee." /> : (
              <div className="space-y-1">
                {meetings.map((m: any) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 rounded px-2 py-2 hover:bg-muted/60">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[13px] font-medium truncate">{m.title} {m.created_by === user?.id && <Chip tone="info">Host</Chip>}</div>
                      <div className="text-[11px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleString()} · {m.duration_minutes}m {m.project_id && `· ${projects.find((p) => p.id === m.project_id)?.name || m.project_id}`}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button size="sm" className="h-7 text-[11px]" onClick={() => startCall(m.meeting_link || m.title, m.title)}>Join</Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px]"
                        title="Copy guest link (no account needed)"
                        onClick={async () => {
                          const url = `${window.location.origin}/meet/${encodeURIComponent(m.meeting_link || m.title)}`;
                          try { await navigator.clipboard.writeText(url); toast.success("Guest link copied"); } catch { toast.error(url); }
                        }}
                      >
                        Link
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        title="Delete meeting"
                        onClick={() => setMeetingToDelete(m)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </TabsContent>

        <TabsContent value="history" className="mt-4">
          <SectionCard title={`History · ${history.length || meetings.length} meetings`}>
            {(history.length ? history : meetings).length === 0 ? <EmptyState text="No history yet — duration & attendees appear here after meetings end." /> : (
              <div className="space-y-1">
                {(history.length ? history : meetings).map((m: any) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 rounded px-2 py-2 hover:bg-muted/60">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <Clock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[12px] font-medium truncate">
                          {m.title}
                          {m.created_by === user?.id && <Chip tone="info">Host</Chip>}
                        </div>
                        <div className="text-[10px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleDateString()} · {m.duration_minutes}m · {m.client_id ? `Client: ${m.client_id.slice(0, 6)}` : m.project_id ? `Project` : "No project"}</div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0 justify-end">
                      <Users className="h-3.5 w-3.5 text-muted-foreground hidden sm:inline-block" />
                      <span className="text-[11px] text-muted-foreground hidden sm:inline-block mr-1">{m.created_by === user?.id ? "Host" : "Attendee"}</span>
                      {m.recording_url && String(m.recording_url).split(",").some((u: string) => !u.trim().startsWith("egress:")) ? (
                        <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1 whitespace-nowrap" onClick={() => openRecording(m)}><Eye className="h-3 w-3" /> Recording</Button>
                      ) : (
                        <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1 whitespace-nowrap" onClick={() => toast(m.recording_url ? "Recording is still processing…" : "No recording for this meeting")}><Eye className="h-3 w-3" /> Recap</Button>
                      )}
                      <Button size="sm" className="h-7 text-[11px] gap-1 whitespace-nowrap" onClick={() => startCall(m.meeting_link || m.title, m.title)}>
                        <RotateCcw className="h-3 w-3" /> Rejoin
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        title="Delete meeting"
                        onClick={() => setMeetingToDelete(m)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </TabsContent>

        <TabsContent value="recordings" className="mt-4">
          <SectionCard
            title={`Recordings · ${uniqueRecordings.length}`}
            action={uniqueRecordings.length > 0 ? <span className="text-[11px] text-muted-foreground">Recordings play in-app via media player</span> : undefined}
          >
            {uniqueRecordings.length === 0 ? (
              <EmptyState text="No recordings available. Meeting recordings are private to the person who started them unless shared." />
            ) : (
              <div className="space-y-2">
                {uniqueRecordings.map((m: any) => {
                  const isRecorder = m.is_recorder || m.recorded_by === user?.id || (!m.recorded_by && m.created_by === user?.id);
                  const shareWith = m.recording_shared_with || "";
                  return (
                    <div key={m.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-lg border border-border/60 p-3 hover:bg-muted/40 transition-colors bg-card/50">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="h-9 w-9 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0 shadow-inner">
                          <Video className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-[12px] font-medium truncate">
                            <span className="truncate">{m.title}</span>
                            {isRecorder ? (
                              shareWith === "all" ? (
                                <Badge variant="outline" className="text-[10px] h-5 gap-1 text-blue-500 border-blue-500/30 bg-blue-500/10">
                                  <Globe className="h-2.5 w-2.5" /> Shared (Company)
                                </Badge>
                              ) : shareWith === "attendees" ? (
                                <Badge variant="outline" className="text-[10px] h-5 gap-1 text-emerald-500 border-emerald-500/30 bg-emerald-500/10">
                                  <Users className="h-2.5 w-2.5" /> Shared (Attendees)
                                </Badge>
                              ) : shareWith ? (
                                <Badge variant="outline" className="text-[10px] h-5 gap-1 text-purple-500 border-purple-500/30 bg-purple-500/10">
                                  <Users className="h-2.5 w-2.5" /> Shared ({shareWith.split(',').length})
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="text-[10px] h-5 gap-1 text-amber-500 border-amber-500/30 bg-amber-500/10">
                                  <Lock className="h-2.5 w-2.5" /> Private (Only You)
                                </Badge>
                              )
                            ) : (
                              <Badge variant="outline" className="text-[10px] h-5 gap-1 text-emerald-500 border-emerald-500/30 bg-emerald-500/10">
                                <Eye className="h-2.5 w-2.5" /> Shared with you
                              </Badge>
                            )}
                            {m.created_by === user?.id && <Chip tone="info">Host</Chip>}
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate mt-0.5">
                            {new Date(m.scheduled_at).toLocaleDateString()} · {m.duration_minutes}m · {String(m.recording_url).slice(0, 48)}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {isRecorder && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px] gap-1 whitespace-nowrap"
                            onClick={() => openShareDialog(m)}
                          >
                            <Share2 className="h-3 w-3" /> Share
                          </Button>
                        )}
                        <Button
                          size="sm"
                          className="h-7 text-[11px] gap-1.5 whitespace-nowrap shadow-xs"
                          onClick={() => openRecording(m)}
                        >
                          <Play className="h-3 w-3 fill-current" /> Watch Recording
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px] gap-1 whitespace-nowrap"
                          onClick={() => startCall(m.meeting_link || m.title, m.title)}
                        >
                          <RotateCcw className="h-3 w-3" /> Rejoin
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                          title="Delete meeting"
                          onClick={() => setMeetingToDelete(m)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>
        </TabsContent>
      </Tabs>

      {/* Recording Share Permissions Dialog */}
      <Dialog open={!!shareMeeting} onOpenChange={(o) => !o && setShareMeeting(null)}>
        <DialogContent className="max-w-md p-5">
          <DialogHeader>
            <DialogTitle className="text-[15px] flex items-center gap-2">
              <Share2 className="h-4 w-4 text-primary" />
              Recording Permissions
            </DialogTitle>
            <DialogDescription className="text-[12px] text-muted-foreground truncate">
              {shareMeeting?.title || "Meeting Recording"}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <RadioGroup value={shareType} onValueChange={(v: any) => setShareType(v)} className="space-y-2">
              <label className="flex items-start gap-3 p-2.5 rounded-lg border border-border/60 hover:bg-muted/40 cursor-pointer transition-colors">
                <RadioGroupItem value="private" className="mt-0.5" />
                <div className="text-[12px] leading-tight">
                  <div className="font-medium flex items-center gap-1.5 text-amber-500">
                    <Lock className="h-3.5 w-3.5" /> Only Me (Private)
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    No one else can see or watch this recording in their workplace dashboard.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 p-2.5 rounded-lg border border-border/60 hover:bg-muted/40 cursor-pointer transition-colors">
                <RadioGroupItem value="attendees" className="mt-0.5" />
                <div className="text-[12px] leading-tight">
                  <div className="font-medium flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                    <Users className="h-3.5 w-3.5" /> Meeting Attendees
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    Share with everyone who attended or was invited to this meeting.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 p-2.5 rounded-lg border border-border/60 hover:bg-muted/40 cursor-pointer transition-colors">
                <RadioGroupItem value="all" className="mt-0.5" />
                <div className="text-[12px] leading-tight">
                  <div className="font-medium flex items-center gap-1.5 text-blue-500">
                    <Globe className="h-3.5 w-3.5" /> Entire Company
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    Any signed-in member of the company can see and watch this recording.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 p-2.5 rounded-lg border border-border/60 hover:bg-muted/40 cursor-pointer transition-colors">
                <RadioGroupItem value="custom" className="mt-0.5" />
                <div className="text-[12px] leading-tight">
                  <div className="font-medium flex items-center gap-1.5 text-purple-500">
                    <Users className="h-3.5 w-3.5" /> Specific Teammates
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    Choose individual colleagues to grant recording access.
                  </div>
                </div>
              </label>
            </RadioGroup>

            {shareType === "custom" && (
              <div className="space-y-1.5 pt-1">
                <Label className="text-[11px] text-muted-foreground">Select Colleagues</Label>
                <div className="max-h-40 overflow-y-auto border border-border rounded-lg p-2 space-y-1 divide-y divide-border/30">
                  {people.filter((p) => p.user_id !== user?.id).map((p) => {
                    const isSelected = selectedShareUsers.includes(p.user_id);
                    return (
                      <label key={p.user_id} className="flex items-center justify-between py-1.5 px-2 hover:bg-muted/50 rounded cursor-pointer text-[12px]">
                        <span className="truncate">{p.full_name || p.email}</span>
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setSelectedShareUsers([...selectedShareUsers, p.user_id]);
                            } else {
                              setSelectedShareUsers(selectedShareUsers.filter((id) => id !== p.user_id));
                            }
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="pt-2">
            <Button variant="ghost" size="sm" className="h-8 text-[12px]" onClick={() => setShareMeeting(null)}>
              Cancel
            </Button>
            <Button size="sm" className="h-8 text-[12px] gap-1.5" onClick={handleSaveShare} disabled={savingShare}>
              {savingShare ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Save Permissions
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!meetingToDelete} onOpenChange={(open) => !open && setMeetingToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[14px]">Delete meeting?</AlertDialogTitle>
            <AlertDialogDescription className="text-[12px]">
              Are you sure you want to delete &quot;{meetingToDelete?.title || "this meeting"}&quot;? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-8 text-[12px]">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="h-8 text-[12px] bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (meetingToDelete) {
                  const toDel = meetingToDelete;
                  setMeetingToDelete(null);
                  deleteMeeting(toDel);
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <FilePreview file={previewFile} open={previewOpen} onOpenChange={setPreviewOpen} />
    </PageShell>
  );
}

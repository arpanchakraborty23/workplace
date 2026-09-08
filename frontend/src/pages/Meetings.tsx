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
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { apiList, apiCreate, buildQuery, apiSignedUrl, apiDelete } from "@/lib/api";
import { Video, Loader2, Phone, CalendarDays, History, Users, Clock, Eye, RotateCcw, Trash2 } from "lucide-react";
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

  const getAuthHeader = async (): Promise<Record<string, string>> => {
    const t = localStorage.getItem("mk_token");
    return t ? { Authorization: `Bearer ${t}` } : {};
  };

  const openRecording = async (m: any) => {
    const raw = m.recording_url;
    if (!raw) return void toast("No recording for this meeting");
    if (raw.startsWith("recordings/") || raw.startsWith("files/")) {
      const { signedUrl } = await apiSignedUrl("workplace-files", raw, 3600);
      if (!signedUrl) return void toast("Recording could not be opened");
      return void window.open(signedUrl, "_blank");
    }
    return void window.open(raw, "_blank");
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

  // Recordings are meetings with a finalized recording_url (not egress: pending) — visible in dashboard History and as a dedicated tab
  const recordings = ([...meetings, ...history] as any[]).filter((m) => m.recording_url && !String(m.recording_url).startsWith("egress:"));
  const uniqueRecordings = Array.from(new Map(recordings.map((m: any) => [m.id, m])).values());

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
              <div><Label className="text-[11px]">Attendees</Label>
                <div className="max-h-28 overflow-auto border rounded p-2 space-y-1">
                  {people.filter((p) => p.user_id !== user?.id).map((p) => (
                    <label key={p.user_id} className="flex items-center gap-2 text-[12px]"><input type="checkbox" checked={form.attendee_ids.includes(p.user_id)} onChange={(e) => setForm({ ...form, attendee_ids: e.target.checked ? [...form.attendee_ids, p.user_id] : form.attendee_ids.filter((id) => id !== p.user_id) })} /> {p.full_name}</label>
                  ))}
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
                      {m.recording_url && !m.recording_url.startsWith("egress:") ? (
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
          <SectionCard title={`Recordings · ${uniqueRecordings.length}`} action={uniqueRecordings.length > 0 ? <span className="text-[11px] text-muted-foreground">Click Recording to play via signed URL</span> : undefined}>
            {uniqueRecordings.length === 0 ? (
              <EmptyState text="No recordings yet — start a meeting, hit Record, then Stop. It appears here and in Dashboard after the egress finalizes (a few seconds)." />
            ) : (
              <div className="space-y-1">
                {uniqueRecordings.map((m: any) => (
                  <div key={m.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded px-2 py-2 hover:bg-muted/60">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <Video className="h-3.5 w-3.5 text-primary shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[12px] font-medium truncate">
                          {m.title}
                          <Chip tone="success">Recording</Chip>
                          {m.created_by === user?.id && <Chip tone="info">Host</Chip>}
                        </div>
                        <div className="text-[10px] text-muted-foreground truncate">{new Date(m.scheduled_at).toLocaleDateString()} · {m.duration_minutes}m · {String(m.recording_url).slice(0, 48)}</div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <Button size="sm" className="h-7 text-[11px] gap-1 whitespace-nowrap" onClick={() => openRecording(m)}><Eye className="h-3 w-3" /> Open Recording</Button>
                      <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1 whitespace-nowrap" onClick={() => startCall(m.meeting_link || m.title, m.title)}><RotateCcw className="h-3 w-3" /> Rejoin</Button>
                      <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10" title="Delete meeting" onClick={() => setMeetingToDelete(m)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </TabsContent>
      </Tabs>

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
    </PageShell>
  );
}

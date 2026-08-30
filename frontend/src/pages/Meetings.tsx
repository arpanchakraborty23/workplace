import { useEffect, useState, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useLiveCall } from "@/contexts/LiveCallContext";
import { useDirectory, todayISO } from "@/hooks/use-workplace";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Calendar } from "@/components/ui/calendar";
import { apiList, apiCreate, buildQuery, apiSignedUrl } from "@/lib/api";
import { Video, Loader2, Phone, CalendarDays, History, Users, Clock, Eye } from "lucide-react";
import { toast } from "sonner";
import type { Tables } from "@/lib/db-types";

const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

// Dict-driven tab config â€” no if/else
const TABS: Record<string, { label: string; icon: any }> = {
  upcoming: { label: "Upcoming", icon: CalendarDays },
  calendar: { label: "Calendar", icon: CalendarDays },
  history: { label: "History", icon: History },
};

export default function Meetings() {
  const { user } = useAuth();
  const { people, nameOf } = useDirectory();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRoom = searchParams.get("room") || "";
  const [roomName, setRoomName] = useState(initialRoom);
  const live = useLiveCall();

  // Teams-like meeting management
  const [tab, setTab] = useState("upcoming");
  const [meetings, setMeetings] = useState<Tables<"meetings">[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<any[]>([]);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(new Date());
  const [history, setHistory] = useState<any[]>([]);
  const [projects, setProjects] = useState<Tables<"projects">[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [directCallee, setDirectCallee] = useState<string>("none");
  const [form, setForm] = useState({ title: "", project_id: "none", scheduled_at: "", duration: "30", attendee_ids: [] as string[], guests: "" });

  const getAuthHeader = async (): Promise<Record<string, string>> => {
    const t = localStorage.getItem("mk_token");
    return t ? { Authorization: `Bearer ${t}` } : {};
  };

  const openRecording = async (m: any) => {
    // Bucket object path (e.g. recordings/... or files/...) → resolve a private
    // signed/media URL like other workplace files; direct URL → open as-is.
    const raw = m.recording_url;
    if (!raw) return void toast("No recording for this meeting");
    if (raw.startsWith("recordings/") || raw.startsWith("files/")) {
      const { signedUrl } = await apiSignedUrl("workplace-files", raw, 3600);
      if (!signedUrl) return void toast("Recording could not be opened");
      return void window.open(signedUrl, "_blank");
    }
    return void window.open(raw, "_blank");
  };

  // Fetch meetings + calendar + history â€” dict-driven
  const loadMeetings = async () => {
    const fetches: Record<string, () => Promise<void>> = {
      upcoming: async () => {
        try {
          const h = await getAuthHeader();
          const r = await fetch(`${API_URL}/api/meetings?scope=upcoming`, { headers: h });
          if (r.ok) setMeetings(await r.json());
          else {
            const data = await apiList("meetings", buildQuery({ order: "scheduled_at.asc" }));
            setMeetings((data as any) || []);
          }
        } catch {
          const data = await apiList("meetings", buildQuery({ order: "scheduled_at.asc" }));
          setMeetings((data as any) || []);
        }
      },
      calendar: async () => {
        const month = todayISO().slice(0, 7);
        try {
          const h = await getAuthHeader();
          const r = await fetch(`${API_URL}/api/meetings/calendar?month=${month}`, { headers: h });
          if (r.ok) {
            const j = await r.json();
            setCalendarEvents(j.events || []);
            return;
          }
        } catch {}
        // Fallback: derive from meetings + leaves + attendance
        const [m, l, a] = await Promise.all([
          apiList("meetings"),
          apiList("leave_requests", buildQuery({ eq__status: "approved" })),
          apiList("attendance"),
        ]);
        const ev: any[] = [];
        (m as any[] || []).forEach((mt: any) => ev.push({ date: mt.scheduled_at?.slice(0, 10), kind: "meeting", title: mt.title, meeting_id: mt.id }));
        (l as any[] || []).forEach((lv: any) => ev.push({ date: lv.from_date, kind: "holiday", title: `Leave: ${lv.reason || "Holiday"}` }));
        (a as any[] || []).forEach((at: any) => ev.push({ date: at.work_date, kind: "attendance", title: `Attendance ${at.status}` }));
        setCalendarEvents(ev);
      },
      history: async () => {
        try {
          const h = await getAuthHeader();
          const r = await fetch(`${API_URL}/api/meetings?scope=history`, { headers: h });
          if (r.ok) setHistory(await r.json());
        } catch {}
      },
    };
    await Promise.all(Object.values(fetches).map((fn) => fn()));
    const p = await apiList<Tables<"projects">>("projects", buildQuery({ order: "name.asc" }));
    setProjects((p as Tables<"projects">[]) || []);
  };

  useEffect(() => { loadMeetings(); const iv = setInterval(loadMeetings, 30000); return () => clearInterval(iv); }, []);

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

  // All connection logic lives in LiveCallContext (survives route changes â†’ minimize works)
  const startCall = (rawName: string) => {
    if (!rawName?.trim()) return;
    setSearchParams({ room: rawName.trim() }, { replace: true });
    void live.startCall(rawName);
  };

  const directCall = async () => {
    if (directCallee === "none" || !user) return toast.error("Select an employee");
    const callee = people.find((p) => p.user_id === directCallee);
    // Try backend direct call for ringing
    try {
      const h = await getAuthHeader();
      const r = await fetch(`${API_URL}/api/calls/direct`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...h },
        body: JSON.stringify({ callee_ids: [directCallee], title: `Call with ${callee?.full_name || directCallee}` }),
      });
      if (r.ok) {
        const j = await r.json();
        toast.success(`Calling ${callee?.full_name} â€” ringing...`);
        startCall(j.room);
        return;
      }
    } catch {}
    // Fallback: ephemeral room
    const room = `call:${[user.id, directCallee].sort().join(":")}:${Date.now().toString(36)}`;
    startCall(room);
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
      toast.success("Meeting scheduled â€” notifications sent");
      setCreateOpen(false);
      setForm({ title: "", project_id: "none", scheduled_at: "", duration: "30", attendee_ids: [], guests: "" });
      loadMeetings();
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

  const eventsForDate = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const iso = `${y}-${m}-${day}`;
    return calendarEvents.filter((e) => e.date === iso);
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
            <DialogHeader><DialogTitle className="text-[14px]">Schedule meeting â€” host is you</DialogTitle></DialogHeader>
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
              <div><Label className="text-[11px]">Guests (external â€” no account needed)</Label>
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

      <div className="flex gap-2 mb-3">
        <Input className="h-8 text-[12px] max-w-xs" placeholder="Meeting name to join..." value={roomName} onChange={(e) => setRoomName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && startCall(roomName)} />
        <Button size="sm" className="h-8 gap-1.5 text-[12px]" onClick={() => startCall(roomName)} disabled={live.joining || !roomName.trim()}>{live.joining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Video className="h-3.5 w-3.5" />} New meeting</Button>
      </div>
      {live.error && <p className="text-[11px] text-destructive mb-2">{live.error}</p>}
      {live.session && live.minimized && (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2">
          <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-success" /></span>
          <span className="text-[11px] text-muted-foreground">In call: <span className="font-medium text-foreground">{live.session.roomName}</span> â€” running as a mini widget</span>
          <Button size="sm" variant="outline" className="ml-auto h-6 text-[10px]" onClick={live.restore}>Return to call</Button>
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-8">
          {Object.entries(TABS).map(([k, v]) => <TabsTrigger key={k} value={k} className="text-[12px] gap-1.5"><v.icon className="h-3.5 w-3.5" />{v.label}</TabsTrigger>)}
        </TabsList>

        <TabsContent value="upcoming" className="mt-4 space-y-3">
          <SectionCard title={`Upcoming Â· ${meetings.length}`}>
            {meetings.length === 0 ? <EmptyState text="No upcoming meetings â€” schedule one or call an employee." /> : (
              <div className="space-y-1">
                {meetings.map((m: any) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 rounded px-2 py-2 hover:bg-muted/60">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[13px] font-medium truncate">{m.title} {m.created_by === user?.id && <Chip tone="info">Host</Chip>}</div>
                      <div className="text-[11px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleString()} Â· {m.duration_minutes}m {m.project_id && `Â· ${projects.find((p) => p.id === m.project_id)?.name || m.project_id}`}</div>
                    </div>
                    <Button size="sm" className="h-7 text-[11px]" onClick={() => startCall(m.meeting_link || m.title)}>Join</Button>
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
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </TabsContent>

        <TabsContent value="calendar" className="mt-4">
          <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
            <SectionCard title="Calendar">
              <Calendar mode="single" selected={selectedDate} onSelect={setSelectedDate} className="rounded-md" />
              <div className="mt-3 text-[11px] text-muted-foreground">
                <div className="flex gap-2"><span className="h-2 w-2 rounded-full bg-primary mt-1" /> Meeting</div>
                <div className="flex gap-2"><span className="h-2 w-2 rounded-full bg-warning mt-1" /> Holiday/Leave</div>
                <div className="flex gap-2"><span className="h-2 w-2 rounded-full bg-success mt-1" /> Attendance</div>
              </div>
            </SectionCard>
            <SectionCard title={selectedDate ? `${selectedDate.toLocaleDateString()} â€” ${eventsForDate(selectedDate).length} events` : "Select a date"}>
              {selectedDate && eventsForDate(selectedDate).length === 0 ? <EmptyState text="No meetings, holidays, or attendance on this day." /> : (
                <div className="space-y-1">
                  {selectedDate && eventsForDate(selectedDate).map((e: any, i: number) => {
                    const tone: Record<string, string> = { meeting: "bg-primary", holiday: "bg-warning", attendance: "bg-success" };
                    return (
                      <div key={i} className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-muted/60">
                        <span className={`h-2 w-2 rounded-full ${tone[e.kind] || "bg-muted"}`} />
                        <span className="text-[12px] font-medium">{e.title}</span>
                        <span className="text-[10px] text-muted-foreground ml-auto">{e.kind}</span>
                        {e.project_id && <Chip>{projects.find((p) => p.id === e.project_id)?.name || "Project"}</Chip>}
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="mt-3 text-[11px] text-muted-foreground">Holidays are approved leaves youâ€™ve taken; attendance is past check-in data â€” ML attendance system will plug in later.</div>
            </SectionCard>
          </div>
        </TabsContent>

        <TabsContent value="history" className="mt-4">
          <SectionCard title={`History Â· ${history.length || meetings.length} meetings`}>
            {(history.length ? history : meetings).length === 0 ? <EmptyState text="No history yet â€” duration & attendees appear here after meetings end." /> : (
              <div className="space-y-1">
                {(history.length ? history : meetings).map((m: any) => (
                  <div key={m.id} className="flex items-center gap-2 rounded px-2 py-2 hover:bg-muted/60">
                    <Clock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium truncate">{m.title}</div>
                      <div className="text-[10px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleDateString()} Â· {m.duration_minutes}m Â· {m.client_id ? `Client: ${m.client_id.slice(0, 6)}` : m.project_id ? `Project` : "No project"}</div>
                    </div>
                    <Users className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-[11px] text-muted-foreground">{m.created_by === user?.id ? "Host" : "Attendee"}</span>
                    {m.recording_url && !m.recording_url.startsWith("egress:") ? (
                      <Button size="sm" variant="outline" className="h-6 text-[10px] gap-1" onClick={() => openRecording(m)}><Eye className="h-3 w-3" /> Recording</Button>
                    ) : (
                      <Button size="sm" variant="outline" className="h-6 text-[10px] gap-1" onClick={() => toast(m.recording_url ? "Recording is still processingâ€¦" : "No recording for this meeting")}><Eye className="h-3 w-3" /> Recap</Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}

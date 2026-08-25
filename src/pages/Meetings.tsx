import { useEffect, useState, useMemo, useRef } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { LiveKitRoom, PreJoin, VideoConference } from "@livekit/components-react";
import "@livekit/components-styles";
import type { LocalUserChoices } from "@livekit/components-core";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, todayISO } from "@/hooks/use-workplace";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Calendar } from "@/components/ui/calendar";
import { supabase } from "@/integrations/supabase/client";
import { Video, Loader2, Phone, CalendarDays, History, Users, Clock, Eye, PhoneOff, PhoneIncoming } from "lucide-react";
import { toast } from "sonner";
import type { Tables } from "@/integrations/supabase/types";

const TOKEN_SERVER_URL = (import.meta.env.VITE_TOKEN_SERVER_URL as string) || "http://localhost:7881";
const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

function sanitizeRoom(name: string): string {
  return name.trim().replace(/[^a-zA-Z0-9-_]/g, "-").toLowerCase() || "default";
}

// Dict-driven tab config — no if/else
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
  const [token, setToken] = useState<any | null>(null);
  const [choices, setChoices] = useState<LocalUserChoices | null>(null);
  const [inCall, setInCall] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Teams-like meeting management
  const [tab, setTab] = useState("upcoming");
  const [meetings, setMeetings] = useState<Tables<"meetings">[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<any[]>([]);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(new Date());
  const [history, setHistory] = useState<any[]>([]);
  const [projects, setProjects] = useState<Tables<"projects">[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [directCallee, setDirectCallee] = useState<string>("none");
  const [form, setForm] = useState({ title: "", project_id: "none", scheduled_at: "", duration: "30", attendee_ids: [] as string[] });
  const [incomingCall, setIncomingCall] = useState<any | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const getAuthHeader = async (): Promise<Record<string, string>> => {
    const t = localStorage.getItem("mk_token");
    return t ? { Authorization: `Bearer ${t}` } : {};
  };

  // Fetch meetings + calendar + history — dict-driven
  const loadMeetings = async () => {
    const fetches: Record<string, () => Promise<void>> = {
      upcoming: async () => {
        try {
          const h = await getAuthHeader();
          const r = await fetch(`${API_URL}/api/meetings?scope=upcoming`, { headers: h });
          if (r.ok) setMeetings(await r.json());
          else {
            const { data } = await supabase.from("meetings").select("*").order("scheduled_at", { ascending: true });
            setMeetings((data as any) || []);
          }
        } catch {
          const { data } = await supabase.from("meetings").select("*").order("scheduled_at", { ascending: true });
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
        const [{ data: m }, { data: l }, { data: a }] = await Promise.all([
          supabase.from("meetings").select("*"),
          supabase.from("leave_requests").select("*").eq("status", "approved"),
          supabase.from("attendance").select("*"),
        ]);
        const ev: any[] = [];
        (m || []).forEach((mt: any) => ev.push({ date: mt.scheduled_at?.slice(0, 10), kind: "meeting", title: mt.title, meeting_id: mt.id }));
        (l || []).forEach((lv: any) => ev.push({ date: lv.from_date, kind: "holiday", title: `Leave: ${lv.reason || "Holiday"}` }));
        (a || []).forEach((at: any) => ev.push({ date: at.work_date, kind: "attendance", title: `Attendance ${at.status}` }));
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
    const { data: p } = await supabase.from("projects").select("*").order("name");
    setProjects((p as any) || []);
  };

  useEffect(() => { loadMeetings(); const iv = setInterval(loadMeetings, 30000); return () => clearInterval(iv); }, []);

  // Poll for incoming direct calls (ringtone like Teams)
  useEffect(() => {
    if (!user) return;
    const poll = async () => {
      try {
        const { data } = await supabase.from("notifications").select("*").eq("user_id", user.id).eq("kind", "call").eq("is_read", false).order("created_at", { ascending: false }).limit(1);
        const callNotif = data && data[0];
        if (callNotif && !incomingCall) {
          const room = new URLSearchParams(new URL(callNotif.link, window.location.origin).search).get("room") || callNotif.link;
          setIncomingCall({ ...callNotif, room });
          // Ringtone via Web Audio oscillator — no file needed
          try {
            const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "sine"; osc.frequency.value = 880; osc.connect(gain); gain.connect(ctx.destination);
            gain.gain.value = 0.1; osc.start();
            audioRef.current = { stop: () => { try { osc.stop(); ctx.close(); } catch {} } } as any;
            setTimeout(() => { try { osc.stop(); ctx.close(); } catch {} }, 30000);
          } catch {}
        }
      } catch {}
    };
    poll();
    const iv = setInterval(poll, 5000);
    return () => clearInterval(iv);
  }, [user, incomingCall]);

  const answerCall = async () => {
    if (!incomingCall) return;
    try { (audioRef.current as any)?.stop?.(); } catch {}
    const room = incomingCall.room;
    // Mark notification read
    await supabase.from("notifications").update({ is_read: true }).eq("id", incomingCall.id);
    setIncomingCall(null);
    startCall(room);
  };
  const declineCall = async () => {
    try { (audioRef.current as any)?.stop?.(); } catch {}
    if (incomingCall) await supabase.from("notifications").update({ is_read: true }).eq("id", incomingCall.id);
    setIncomingCall(null);
    toast("Call declined");
  };

  useEffect(() => { if (initialRoom) setRoomName(initialRoom); }, [initialRoom]);

  const startCall = async (rawName: string) => {
    const room = sanitizeRoom(rawName);
    if (!room) return;
    setSearchParams({ room }, { replace: true });
    setJoining(true); setError(null); setInCall(false);
    try {
      // Prefer backend LiveKit token (auth-gated, privacy) with fallback to dev token server
      let data: any = null;
      try {
        const h = await getAuthHeader();
        const res = await fetch(`${API_URL}/api/livekit/token`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...h },
          body: JSON.stringify({ room_name: room, participant_identity: user?.id, participant_name: user?.user_metadata?.full_name || user?.email }),
        });
        if (res.ok) {
          const j = await res.json();
          data = { token: j.participant_token, url: j.server_url, room: j.room, identity: j.identity };
        }
      } catch {}
      if (!data) {
        const identity = encodeURIComponent(user?.user_metadata?.full_name || user?.email || "guest");
        const res = await fetch(`${TOKEN_SERVER_URL}/token?room=${encodeURIComponent(room)}&identity=${identity}&name=${encodeURIComponent(user?.user_metadata?.full_name || user?.email || "Guest")}`);
        data = await res.json();
        if (!res.ok || !data.token) throw new Error(data.error || "Failed to get token");
      }
      setToken(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start call");
      setToken(null);
    } finally { setJoining(false); }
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
        toast.success(`Calling ${callee?.full_name} — ringing...`);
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
        }),
      });
      if (!r.ok) throw new Error((await r.json()).detail || "Failed");
      toast.success("Meeting scheduled — notifications sent");
      setCreateOpen(false);
      setForm({ title: "", project_id: "none", scheduled_at: "", duration: "30", attendee_ids: [] });
      loadMeetings();
      return;
    } catch (e: any) {
      // Mock fallback
      const { error } = await supabase.from("meetings").insert({
        title: form.title,
        project_id: form.project_id === "none" ? null : form.project_id,
        scheduled_at: new Date(form.scheduled_at).toISOString(),
        duration_minutes: Number(form.duration) || 30,
        created_by: user?.id,
      });
      if (error) return toast.error(error.message);
      toast.success("Meeting scheduled (mock)");
      setCreateOpen(false);
      loadMeetings();
    }
  };

  const leave = async () => {
    // If host, mark meeting ended for attendance
    try {
      const h = await getAuthHeader();
      const mtId = meetings.find((m: any) => m.meeting_link === roomName)?.id;
      if (mtId) await fetch(`${API_URL}/api/meetings/${mtId}/end`, { method: "POST", headers: h });
    } catch {}
    setInCall(false); setToken(null); setChoices(null); setRoomName(""); setSearchParams({}, { replace: true });
  };

  const eventsForDate = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const iso = `${y}-${m}-${day}`;
    return calendarEvents.filter((e) => e.date === iso);
  };

  if (token) {
    return (
      <div data-lk-theme="default" className="lk-theme h-full flex flex-col">
        {!inCall ? (
          <PreJoin joinLabel="Join meeting" defaults={{ username: user?.user_metadata?.full_name || user?.email || "" }} onSubmit={(v) => { setChoices(v); setInCall(true); }} />
        ) : (
          <LiveKitRoom token={token.token || token.participant_token} serverUrl={token.url || token.server_url} connect audio={choices?.audioEnabled ? { deviceId: choices.audioDeviceId } : false} video={choices?.videoEnabled ? { deviceId: choices.videoDeviceId } : false} onDisconnected={leave} style={{ height: "100%", flex: 1 }}>
            <VideoConference />
          </LiveKitRoom>
        )}
      </div>
    );
  }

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
      {/* Incoming call ringing — Teams-like */}
      {incomingCall && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-card border rounded-xl p-6 w-80 text-center shadow-xl">
            <div className="h-16 w-16 rounded-full bg-primary/15 flex items-center justify-center mx-auto mb-3"><PhoneIncoming className="h-8 w-8 text-primary animate-pulse" /></div>
            <p className="text-[13px] font-medium">{incomingCall.title}</p>
            <p className="text-[11px] text-muted-foreground mt-1">{incomingCall.body}</p>
            <p className="text-[10px] text-muted-foreground mt-1">Incoming call — ringing...</p>
            <div className="flex gap-2 mt-4">
              <Button size="sm" variant="outline" className="flex-1 h-8 gap-1" onClick={declineCall}><PhoneOff className="h-3.5 w-3.5" /> Decline</Button>
              <Button size="sm" className="flex-1 h-8 gap-1 bg-success hover:bg-success/90" onClick={answerCall}><Phone className="h-3.5 w-3.5" /> Answer</Button>
            </div>
          </div>
        </div>
      )}

      <div className="flex gap-2 mb-3">
        <Input className="h-8 text-[12px] max-w-xs" placeholder="Meeting name to join..." value={roomName} onChange={(e) => setRoomName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && startCall(roomName)} />
        <Button size="sm" className="h-8 gap-1.5 text-[12px]" onClick={() => startCall(roomName)} disabled={joining || !roomName.trim()}>{joining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Video className="h-3.5 w-3.5" />} New meeting</Button>
      </div>
      {error && <p className="text-[11px] text-destructive mb-2">{error}</p>}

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
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[13px] font-medium truncate">{m.title} {m.created_by === user?.id && <Chip tone="info">Host</Chip>}</div>
                      <div className="text-[11px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleString()} · {m.duration_minutes}m {m.project_id && `· ${projects.find((p) => p.id === m.project_id)?.name || m.project_id}`}</div>
                    </div>
                    <Button size="sm" className="h-7 text-[11px]" onClick={() => startCall(m.meeting_link || m.title)}>Join</Button>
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
            <SectionCard title={selectedDate ? `${selectedDate.toLocaleDateString()} — ${eventsForDate(selectedDate).length} events` : "Select a date"}>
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
              <div className="mt-3 text-[11px] text-muted-foreground">Holidays are approved leaves you’ve taken; attendance is past check-in data — ML attendance system will plug in later.</div>
            </SectionCard>
          </div>
        </TabsContent>

        <TabsContent value="history" className="mt-4">
          <SectionCard title={`History · ${history.length || meetings.length} meetings`}>
            {(history.length ? history : meetings).length === 0 ? <EmptyState text="No history yet — duration & attendees appear here after meetings end." /> : (
              <div className="space-y-1">
                {(history.length ? history : meetings).map((m: any) => (
                  <div key={m.id} className="flex items-center gap-2 rounded px-2 py-2 hover:bg-muted/60">
                    <Clock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium truncate">{m.title}</div>
                      <div className="text-[10px] text-muted-foreground">{new Date(m.scheduled_at).toLocaleDateString()} · {m.duration_minutes}m · {m.client_id ? `Client: ${m.client_id.slice(0, 6)}` : m.project_id ? `Project` : "No project"}</div>
                    </div>
                    <Users className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-[11px] text-muted-foreground">{m.created_by === user?.id ? "Host" : "Attendee"}</span>
                    <Button size="sm" variant="outline" className="h-6 text-[10px] gap-1" onClick={() => toast("Recap coming soon")}><Eye className="h-3 w-3" /> Recap</Button>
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

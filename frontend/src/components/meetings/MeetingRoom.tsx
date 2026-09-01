import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  useTracks,
  useParticipants,
  useLocalParticipant,
  useRoomContext,
  VideoTrack,
  AudioTrack,
} from "@livekit/components-react";
import type { TrackReference } from "@livekit/components-react";
import { playMeetingAdminTone } from "@/hooks/use-notification-sound";
import { Track, RoomEvent } from "livekit-client";
import {
  Mic, MicOff, Video, VideoOff, ScreenShare, ScreenShareOff,
  PhoneOff, Users, Circle, Square, X, MessageSquare,
  Minimize2, PinOff, Send, Link as LinkIcon, DoorOpen,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, initials as nameInitials } from "@/hooks/use-workplace";
import { toast } from "sonner";

const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

function authHeader(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

interface ChatMsg {
  id: string;
  name: string;
  text: string;
  ts: number;
  mine: boolean;
}

interface Knock {
  id: string;
  name: string;
  created_at: string;
}

export default function MeetingRoom({
  onLeave,
  onMinimize,
  roomName,
  role = "member",
}: {
  onLeave: () => void;
  onMinimize?: () => void;
  roomName: string;
  /** guests cannot record or invite */
  role?: "member" | "guest";
}) {
  const participants = useParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } = useLocalParticipant();
  const cameraTracks = useTracks([Track.Source.Camera], { onlySubscribed: false });
  const screenTracks = useTracks([Track.Source.ScreenShare], { onlySubscribed: false });
  const micTracks = useTracks([Track.Source.Microphone], { onlySubscribed: true });
  const room = useRoomContext();
  const isHost = role === "member";

  // ---- Header state ----
  const [elapsed, setElapsed] = useState(0);
  const joinedAt = useRef(Date.now());
  useEffect(() => {
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - joinedAt.current) / 1000)), 1000);
    return () => clearInterval(iv);
  }, []);
  const mmss = useMemo(() => {
    const m = Math.floor(elapsed / 60);
    const s = elapsed % 60;
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }, [elapsed]);

  // ---- Panels / dock state ----
  const [panel, setPanel] = useState<"none" | "chat" | "people">("none");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [egressId, setEgressId] = useState<string | null>(null);
  const [pinned, setPinned] = useState(true);
  const [barVisible, setBarVisible] = useState(true);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ---- Remote audio playback ----
  useEffect(() => {
    const unlock = () => { try { void room?.startAudio(); } catch {} };
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, [room]);

  // ---- Active speaker ring ----
  const [speaker, setSpeaker] = useState<string>("");
  useEffect(() => {
    if (!room) return;
    const onSpeakers = (speakers: { identity?: string }[]) => setSpeaker(speakers[0]?.identity || "");
    room.on(RoomEvent.ActiveSpeakersChanged, onSpeakers);
    return () => { room.off(RoomEvent.ActiveSpeakersChanged, onSpeakers); };
  }, [room]);

  // ---- In-meeting chat over data channel ----
  const [chatMsgs, setChatMsgs] = useState<ChatMsg[]>([]);
  const [draft, setDraft] = useState("");
  const [unreadChat, setUnreadChat] = useState(0);
  useEffect(() => {
    if (!room) return;
    const onData = (payload: Uint8Array) => {
      try {
        const j = JSON.parse(new TextDecoder().decode(payload));
        setChatMsgs((m) => [...m.slice(-199), { id: `${Date.now()}-${Math.random()}`, name: j.name || "Guest", text: String(j.text || ""), ts: Date.now(), mine: false }]);
      } catch {}
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => { room.off(RoomEvent.DataReceived, onData); };
  }, [room]);
  useEffect(() => {
    if (panel === "chat") setUnreadChat(0);
  }, [panel, chatMsgs.length]);
  const sendChat = () => {
    const text = draft.trim();
    if (!text || !room) return;
    const name = localParticipant?.name || localParticipant?.identity || "Me";
    try {
      room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ text, name })), { reliable: true });
      setChatMsgs((m) => [...m.slice(-199), { id: `${Date.now()}-${Math.random()}`, name, text, ts: Date.now(), mine: true }]);
    } catch {
      toast.error("Message failed to send");
    }
    setDraft("");
  };

  // ---- Guest lobby: host polls pending knocks ----
  const [knocks, setKnocks] = useState<Knock[]>([]);
  useEffect(() => {
    if (!isHost || !roomName) return;
    let alive = true;
    const poll = async () => {
      try {
        const r = await fetch(`${API_URL}/api/meetings/${encodeURIComponent(roomName)}/knocks`, { headers: authHeader() });
        if (r.ok && alive) setKnocks(await r.json());
      } catch {}
    };
    poll();
    const iv = setInterval(poll, 4000);
    return () => { alive = false; clearInterval(iv); };
  }, [isHost, roomName]);

  const decideKnock = async (id: string, decision: "admitted" | "denied") => {
    try {
      const r = await fetch(`${API_URL}/api/knocks/${id}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ decision }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
      setKnocks((k) => k.filter((x) => x.id !== id));
      toast.success(decision === "admitted" ? "Guest admitted — they're joining now" : "Request denied");
    } catch (e: any) {
      toast.error(e?.message || "Decision failed");
    }
  };

  // ---- Auto-hide dock ----
  const poke = useCallback(() => {
    setBarVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => { if (!pinned) setBarVisible(false); }, 3500);
  }, [pinned]);
  useEffect(() => {
    if (pinned) { setBarVisible(true); if (hideTimer.current) clearTimeout(hideTimer.current); return; }
    poke();
    return () => { if (hideTimer.current) clearTimeout(hideTimer.current); };
  }, [pinned, poke]);
  useEffect(() => { if (panel !== "none") setPinned(true); }, [panel]);

  // ---- Media toggles (errors surfaced, never silent) ----
  const guard = (p: Promise<unknown>, what: string) =>
    p.catch((e) => toast.error(`${what} failed — ${e?.message || "check browser permissions"}`));
  const toggleMic = () => localParticipant && void guard(localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled), "Microphone");
  const toggleCamera = () => localParticipant && void guard(localParticipant.setCameraEnabled(!isCameraEnabled), "Camera");
  const toggleScreenShare = () => localParticipant && void guard(localParticipant.setScreenShareEnabled(!isScreenShareEnabled), "Screen share");

  const startRecording = async () => {
    try {
      const r = await fetch(`${API_URL}/api/livekit/recording/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ room_name: roomName }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.detail || "Recording start failed");
      setEgressId(j.egress_id);
      setRecording(true);
      playMeetingAdminTone();
      toast.success("Recording started");
    } catch (e: any) {
      toast.error(e?.message || "Could not start recording — check backend logs");
    }
  };
  const stopRecording = async () => {
    if (!egressId) return;
    try {
      const r = await fetch(`${API_URL}/api/livekit/recording/stop`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ egress_id: egressId }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.detail || "Stop failed");
      playMeetingAdminTone();
      toast.success("Recording stopped — will appear on Home when processed");
    } catch (e: any) {
      toast.error(e?.message || "Stop request failed");
    }
    setRecording(false);
    setEgressId(null);
  };

  const invitePerson = async (userId: string) => {
    try {
      const r = await fetch(`${API_URL}/api/calls/direct`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ callee_ids: [userId], title: roomName, room_override: roomName }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "failed");
      toast.success("Ringing… they'll hear a ringtone");
    } catch (e: any) {
      toast.error(e?.message || "Could not ring this person");
    }
  };

  const copyInviteLink = async () => {
    const url = `${window.location.origin}/meet/${encodeURIComponent(roomName)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Guest link copied");
    } catch {
      toast.error(url);
    }
  };

  // ---- Stage model: one tile per participant ----
  type Tile = { identity: string; name: string; camRef: TrackReference | null; isYou: boolean };
  const tiles: Tile[] = participants.map((p) => ({
    identity: p.identity,
    name: p.name || p.identity,
    camRef: cameraTracks.find((t) => t.participant.identity === p.identity && !t.publication.isMuted) || null,
    isYou: p.identity === localParticipant?.identity,
  }));
  const sharing = screenTracks.length > 0;
  const cols = tiles.length <= 1 ? 1 : tiles.length <= 4 ? 2 : tiles.length <= 9 ? 3 : 4;

  const ctrlCls = (state: "on" | "off") =>
    cn(
      "h-10 w-10 rounded-full transition-colors flex items-center justify-center",
      state === "on"
        ? "bg-white text-gray-900 hover:bg-white/85 shadow-sm"
        : "bg-[#ea4335] text-white hover:bg-[#d93a2c]",
    );

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-[#0b0f14] text-white" onMouseMove={poke} onPointerDown={poke}>
      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Remote audio */}
        <div className="hidden">
          {micTracks.map((ref: TrackReference) => (
            <AudioTrack key={`aud-${ref.publication.trackSid}`} trackRef={ref} />
          ))}
        </div>

        {/* Header */}
        <header className="flex h-11 shrink-0 items-center justify-between px-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="truncate text-[13px] font-medium text-white/90">{roomName}</span>
            <span className="rounded bg-white/8 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-white/60">{mmss}</span>
          </div>
          <div className="flex items-center gap-2">
            {recording && (
              <span className="flex items-center gap-1.5 rounded-full bg-[#ea4335]/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#ff6f60]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#ea4335]" /> rec
              </span>
            )}
            {onMinimize && (
              <TooltipProvider delayDuration={200}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full text-white/70 hover:bg-white/10 hover:text-white" onClick={onMinimize}>
                      <Minimize2 className="h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="left">Minimize to widget</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
            {!pinned && (
              <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full text-white/50 hover:bg-white/10 hover:text-white" onClick={() => setPinned(true)} aria-label="Pin controls">
                <PinOff className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </header>

        {/* Stage */}
        {sharing ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 pb-1">
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-black">
              <VideoTrack trackRef={screenTracks[0]} className="h-full w-full object-contain" />
              <span className="absolute left-2 top-2 rounded-md bg-black/60 px-2 py-0.5 text-[11px] font-medium backdrop-blur">
                {screenTracks[0].participant.name || screenTracks[0].participant.identity} is presenting
              </span>
            </div>
            {/* Filmstrip */}
            <div className="flex h-28 shrink-0 items-stretch gap-2 overflow-x-auto pb-1">
              {tiles.map((t) => (
                <Tile key={t.identity} tile={t} speaking={speaker === t.identity} className="w-44 shrink-0" />
              ))}
            </div>
          </div>
        ) : (
          <div
            className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto p-4 pt-1"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: "minmax(130px, 1fr)" }}
          >
            {tiles.map((t) => (
              <Tile key={t.identity} tile={t} speaking={speaker === t.identity} />
            ))}
            {tiles.length === 0 && (
              <div className="col-span-full flex flex-col items-center justify-center gap-2 py-24 text-white/40">
                <Video className="h-10 w-10 opacity-30" />
                <p className="text-sm">You're the first one here</p>
                {isHost ? <p className="text-[11px] opacity-70">Ring a teammate or copy the guest link from People.</p> : <p className="text-[11px] opacity-70">Waiting for others…</p>}
              </div>
            )}
          </div>
        )}

        {/* Dock */}
        <TooltipProvider delayDuration={200}>
          <footer className={cn(
            "relative z-20 flex h-20 shrink-0 items-center justify-between px-4 sm:px-6",
            !barVisible && !pinned && "pointer-events-none translate-y-full opacity-0 transition-all duration-200",
          )}>
            {/* Left spacer balances centering on wide screens */}
            <div className="hidden w-40 md:block" />
            {/* Centered pill */}
            <div className="mx-auto flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-2 backdrop-blur-md">
              <DockBtn icon={isMicrophoneEnabled ? <Mic /> : <MicOff />} onClick={toggleMic} label={isMicrophoneEnabled ? "Mute" : "Unmute"} cls={ctrlCls(isMicrophoneEnabled ? "on" : "off")} />
              <DockBtn icon={isCameraEnabled ? <Video /> : <VideoOff />} onClick={toggleCamera} label={isCameraEnabled ? "Stop camera" : "Start camera"} cls={ctrlCls(isCameraEnabled ? "on" : "off")} />
              <DockBtn icon={<ScreenShare />} onClick={toggleScreenShare} label={isScreenShareEnabled ? "Stop presenting" : "Present"} cls={cn(ctrlCls("on"), "!bg-transparent !text-white !shadow-none hover:!bg-white/15", isScreenShareEnabled && "!bg-primary/25 !text-primary")} />
              {isHost && (
                <DockBtn icon={recording ? <Square className="fill-current" /> : <Circle className="fill-current text-current" />} onClick={recording ? stopRecording : startRecording} label={recording ? "Stop recording" : "Record meeting"} cls={cn(ctrlCls(recording ? "off" : "on"), recording ? "" : "!bg-transparent !text-white/85 !shadow-none hover:!bg-white/15 hover:!text-white")} />
              )}
              <span className="mx-1 h-6 w-px bg-white/15" />
              <DockBtn icon={<MessageSquare />} onClick={() => setPanel(panel === "chat" ? "none" : "chat")} label="Chat" cls={cn(ctrlCls("on"), "!bg-transparent !text-white/85 !shadow-none hover:!bg-white/15 hover:!text-white", panel === "chat" && "!bg-white/20 !text-white")} badge={panel !== "chat" && unreadChat > 0 ? unreadChat : undefined} />
              <DockBtn icon={<Users />} onClick={() => setPanel(panel === "people" ? "none" : "people")} label={`People${participants.length ? ` (${participants.length})` : ""}`} cls={cn(ctrlCls("on"), "!bg-transparent !text-white/85 !shadow-none hover:!bg-white/15 hover:!text-white", panel === "people" && "!bg-white/20 !text-white")} badge={isHost && knocks.length > 0 ? knocks.length : undefined} />
            </div>
            {/* Leave — isolated far right like Meet */}
            <div className="absolute right-4 top-1/2 -translate-y-1/2 sm:right-6">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="destructive" size="icon" className="h-10 w-10 rounded-full bg-[#ea4335] shadow-md hover:bg-[#d93a2c]" onClick={onLeave}>
                    <PhoneOff />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">Leave meeting</TooltipContent>
              </Tooltip>
            </div>
          </footer>
        </TooltipProvider>
      </div>

      {/* Right panel — floating rounded card with a gap, like the app's nav/content cards */}
      {panel !== "none" && (
        <div className="h-full shrink-0 py-3 pr-3 pl-1.5">
          <aside className="flex h-full w-[300px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#10151c] shadow-2xl animate-in slide-in-from-right-5 fade-in duration-200">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/8 px-3">
            <div className="flex items-center gap-1">
              <TabBtn active={panel === "chat"} onClick={() => setPanel("chat")}>Chat{unreadChat > 0 && panel !== "chat" ? ` · ${unreadChat}` : ""}</TabBtn>
              <TabBtn active={panel === "people"} onClick={() => setPanel("people")}>People · {participants.length}</TabBtn>
            </div>
            <Button variant="ghost" size="icon" className="h-7 w-7 text-white/60 hover:text-white" onClick={() => setPanel("none")}><X /></Button>
          </div>

          {panel === "chat" ? (
            <>
              <ScrollArea className="min-h-0 flex-1 p-3">
                <div className="space-y-3">
                  {chatMsgs.length === 0 && <p className="pt-6 text-center text-[11px] text-white/40">Messages are visible only during this call.</p>}
                  {chatMsgs.map((msg) => (
                    <div key={msg.id} className={cn("flex flex-col", msg.mine ? "items-end" : "items-start")}>
                      <div className={cn(
                        "max-w-[85%] rounded-2xl px-3 py-1.5 text-[12px] leading-snug",
                        msg.mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-white/10 text-white/90",
                      )}>
                        {!msg.mine && <div className="mb-0.5 text-[9px] font-semibold uppercase tracking-wide text-white/45">{msg.name}</div>}
                        <span className="whitespace-pre-wrap break-words">{msg.text}</span>
                      </div>
                      <span className="mt-0.5 px-1 text-[9px] text-white/30">{new Date(msg.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                    </div>
                  ))}
                </div>
              </ScrollArea>
              <div className="shrink-0 border-t border-white/8 p-2.5">
                <div className="flex gap-2">
                  <Input
                    className="h-8 border-white/10 bg-white/5 text-[12px] placeholder:text-white/30"
                    placeholder="Message everyone…"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && sendChat()}
                  />
                  <Button size="icon" className="h-8 w-8 shrink-0 rounded-lg" onClick={sendChat} disabled={!draft.trim()}><Send /></Button>
                </div>
              </div>
            </>
          ) : (
            <>
              <ScrollArea className="min-h-0 flex-1 p-2">
                {/* Join requests (lobby) — host only */}
                {isHost && knocks.length > 0 && (
                  <div className="mb-2 space-y-1.5">
                    <p className="px-2 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-warning">Asking to join</p>
                    {knocks.map((k) => (
                      <div key={k.id} className="rounded-lg border border-warning/30 bg-warning/5 p-2">
                        <div className="mb-1.5 flex items-center gap-2">
                          <Avatar className="h-6 w-6"><AvatarFallback className="bg-warning/20 text-[9px] text-warning">{nameInitials(k.name)}</AvatarFallback></Avatar>
                          <span className="truncate text-[12px] font-medium">{k.name}</span>
                          <DoorOpen className="ml-auto h-3 w-3 shrink-0 text-warning" />
                        </div>
                        <div className="flex gap-1.5">
                          <Button size="sm" variant="outline" className="h-6 flex-1 border-white/15 text-[10px] text-white/80 hover:bg-white/10" onClick={() => decideKnock(k.id, "denied")}>Deny</Button>
                          <Button size="sm" className="h-6 flex-1 bg-success text-[10px] text-white hover:bg-success/90" onClick={() => decideKnock(k.id, "admitted")}>Admit</Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <p className="px-2 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-white/35">In call</p>
                <div className="space-y-0.5">
                  {participants.map((p) => (
                    <div key={p.identity} className="flex items-center justify-between rounded-md px-2 py-2 hover:bg-white/5">
                      <div className="flex min-w-0 items-center gap-2">
                        <Avatar className="h-7 w-7"><AvatarFallback className="bg-primary/15 text-[10px] text-primary">{nameInitials(p.name || p.identity)}</AvatarFallback></Avatar>
                        <span className="truncate text-xs">{p.name || p.identity}</span>
                        {p.identity === localParticipant?.identity && <span className="shrink-0 text-[9px] uppercase text-white/40">you</span>}
                        {speaker === p.identity && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-success" />}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {p.isMicrophoneEnabled ? <Mic className="h-3 w-3 text-success" /> : <MicOff className="h-3 w-3 text-white/30" />}
                        {p.isCameraEnabled ? <Video className="h-3 w-3 text-success" /> : <VideoOff className="h-3 w-3 text-white/30" />}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
              {isHost && (
                <div className="shrink-0 space-y-1.5 border-t border-white/8 p-2.5">
                  <Button variant="outline" size="sm" className="h-8 w-full gap-1.5 border-white/15 bg-transparent text-[11px] text-white/85 hover:bg-white/10 hover:text-white" onClick={() => setInviteOpen(true)}>
                    <Users className="h-3.5 w-3.5" /> Call someone inside MarKom
                  </Button>
                  <Button variant="ghost" size="sm" className="h-8 w-full gap-1.5 text-[11px] text-white/60 hover:bg-white/10 hover:text-white" onClick={copyInviteLink}>
                    <LinkIcon className="h-3.5 w-3.5" /> Copy guest link
                  </Button>
                </div>
              )}
            </>
          )}
          </aside>
        </div>
      )}

      {/* Invite dialog (members only) */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle className="text-[14px]">Ring a teammate into this meeting</DialogTitle></DialogHeader>
          <p className="text-[11px] text-muted-foreground">They'll hear a ringtone and can answer to join this room. For outsiders without an account, use “Copy guest link”.</p>
          <InviteList onPick={(uid) => { invitePerson(uid); setInviteOpen(false); }} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---------- pieces ---------- */

function Tile({ tile, speaking, className }: { tile: { identity: string; name: string; camRef: TrackReference | null; isYou: boolean }; speaking: boolean; className?: string }) {
  return (
    <div className={cn(
      "relative min-h-0 overflow-hidden rounded-xl transition-shadow duration-200",
      speaking ? "ring-2 ring-[#34a853]" : "ring-1 ring-white/8",
      "bg-[#151b23]",
      className,
    )}>
      {tile.camRef ? (
        <VideoTrack trackRef={tile.camRef} className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <Avatar className="h-12 w-12">
            <AvatarFallback className="bg-primary/25 text-sm font-medium text-primary">{nameInitials(tile.name)}</AvatarFallback>
          </Avatar>
        </div>
      )}
      <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-full bg-black/55 px-2 py-0.5 backdrop-blur">
        <span className="truncate text-[11px] font-medium">{tile.name}</span>
        {tile.isYou && <span className="shrink-0 text-[9px] uppercase tracking-wide text-white/60">you</span>}
        {!tile.camRef && <VideoOff className="h-3 w-3 shrink-0 text-white/50" />}
      </div>
    </div>
  );
}

function DockBtn({ icon, onClick, label, cls, badge }: { icon: ReactNode; onClick: () => void; label: string; cls: string; badge?: number }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button onClick={onClick} aria-label={label} className={cn(cls, "relative [&_svg]:h-[18px] [&_svg]:w-[18px]")}>
          {icon}
          {badge != null && badge > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#ea4335] px-1 text-[9px] font-semibold leading-none">{badge}</span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-[11px]">{label}</TooltipContent>
    </Tooltip>
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} className={cn("rounded-md px-2 py-1 text-[12px] font-medium transition-colors", active ? "bg-white/10 text-white" : "text-white/50 hover:text-white")}>
      {children}
    </button>
  );
}

function InviteList({ onPick }: { onPick: (uid: string) => void }) {
  const { people } = useDirectory();
  const { user } = useAuth();
  const [q, setQ] = useState("");
  // Filter by directory user_id (NOT LiveKit identity, which is an email/uuid mix)
  const needle = q.trim().toLowerCase();
  const list = (people || []).filter(
    (p: any) =>
      p.user_id &&
      p.user_id !== user?.id &&
      (!needle || (p.full_name || "").toLowerCase().includes(needle) || (p.email || "").toLowerCase().includes(needle)),
  );
  return (
    <div className="space-y-2">
      <Input
        className="h-8 text-[12px]"
        placeholder="Search employees…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
      />
      <ScrollArea className="max-h-56">
        <div className="space-y-0.5">
          {list.map((p: any) => (
            <button key={p.user_id} onClick={() => onPick(p.user_id)} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[12px] hover:bg-muted">
              <Avatar className="h-6 w-6"><AvatarFallback className="text-[9px]">{nameInitials(p.full_name || "")}</AvatarFallback></Avatar>
              <span className="truncate">{p.full_name}</span>
              {p.designation && <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{p.designation}</span>}
            </button>
          ))}
          {needle && list.length === 0 && <p className="py-4 text-center text-[11px] text-muted-foreground">No employees match “{q}”.</p>}
          {!needle && list.length === 0 && <p className="py-4 text-center text-[11px] text-muted-foreground">No one else found.</p>}
        </div>
      </ScrollArea>
    </div>
  );
}

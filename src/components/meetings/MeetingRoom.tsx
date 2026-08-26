import { useState } from "react";
import {
  useTracks,
  useParticipants,
  useLocalParticipant,
  VideoTrack,
} from "@livekit/components-react";
import type { TrackReference } from "@livekit/components-react";
import { Track } from "livekit-client";
import {
  Mic, MicOff, Video, VideoOff, ScreenShare, ScreenShareOff,
  PhoneOff, Users, Circle, Square, UserPlus, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useDirectory, initials as nameInitials } from "@/hooks/use-workplace";

const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

function authHeader(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export default function MeetingRoom({ onLeave, roomName }: { onLeave: () => void; roomName: string }) {
  const participants = useParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } = useLocalParticipant();
  const cameraTracks = useTracks([Track.Source.Camera], { onlySubscribed: false });
  const screenTracks = useTracks([Track.Source.ScreenShare], { onlySubscribed: false });
  const [showParticipants, setShowParticipants] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [egressId, setEgressId] = useState<string | null>(null);

  const toggleMic = () => localParticipant?.setMicrophoneEnabled(!isMicrophoneEnabled).catch(() => {});
  const toggleCamera = () => localParticipant?.setCameraEnabled(!isCameraEnabled).catch(() => {});
  const toggleScreenShare = () => localParticipant?.setScreenShareEnabled(!isScreenShareEnabled).catch(() => {});

  const startRecording = async () => {
    try {
      const r = await fetch(`${API_URL}/api/livekit/recording/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ room_name: roomName }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
      const j = await r.json();
      setEgressId(j.egress_id);
      setRecording(true);
    } catch {
      // ignore — button state unchanged
    }
  };

  const stopRecording = async () => {
    if (!egressId) return;
    try {
      await fetch(`${API_URL}/api/livekit/recording/stop`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ egress_id: egressId }),
      });
    } catch {}
    setRecording(false);
    setEgressId(null);
  };

  const invitePerson = async (userId: string) => {
    try {
      await fetch(`${API_URL}/api/calls/direct`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({
          callee_ids: [userId],
          title: roomName,
          room_override: roomName,
        }),
      });
    } catch {}
  };

  const ctrlBtn = (active: boolean) =>
    `h-10 w-10 rounded-full transition-colors ${active ? "bg-muted text-foreground hover:bg-muted/80" : "bg-destructive/90 text-white hover:bg-destructive"}`;

  return (
    <div className="flex h-full w-full bg-[#0d1117] text-foreground overflow-hidden">
      {/* Main video area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="grid flex-1 auto-rows-fr grid-cols-1 content-start gap-3 overflow-y-auto p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {/* Screen share tiles first, full width */}
          {screenTracks.map((ref: TrackReference) => (
            <div key={`scr-${ref.participant.identity}`} className="relative col-span-full overflow-hidden rounded-xl bg-black ring-1 ring-primary/40 sm:col-span-2 lg:col-span-3" style={{ aspectRatio: "16/9" }}>
              <VideoTrack trackRef={ref} className="h-full w-full object-contain" />
              <span className="absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur">
                {ref.participant.name || ref.participant.identity} · screen
              </span>
            </div>
          ))}
          {/* Camera tiles */}
          {cameraTracks.map((ref: TrackReference) => (
            <div key={ref.participant.identity} className="group relative overflow-hidden rounded-xl bg-[#161b22]" style={{ aspectRatio: "16/9" }}>
              <VideoTrack trackRef={ref} className="h-full w-full object-cover" />
              <div className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full bg-black/50 px-2 py-0.5 backdrop-blur">
                <span className="max-w-[110px] truncate text-[11px] font-medium text-white">
                  {ref.participant.name || ref.participant.identity}
                  {ref.participant.isMicrophoneEnabled === false && <MicOff className="ml-1 inline h-3 w-3 text-destructive" />}
                </span>
                {localParticipant && ref.participant.identity === localParticipant.identity && (
                  <span className="text-[9px] uppercase tracking-wide text-white/60">you</span>
                )}
              </div>
            </div>
          ))}
          {/* Participants without camera */}
          {participants.filter((p) => !p.isCameraEnabled).map((p) => (
            <div key={`nocam-${p.identity}`} className="relative flex items-center justify-center rounded-xl bg-[#161b22]" style={{ aspectRatio: "16/9" }}>
              <Avatar className="h-14 w-14">
                <AvatarFallback className="bg-primary/20 text-sm font-medium text-primary">
                  {nameInitials(p.name || p.identity)}
                </AvatarFallback>
              </Avatar>
              <div className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full bg-black/50 px-2 py-0.5 backdrop-blur">
                <span className="max-w-[110px] truncate text-[11px] font-medium text-white">{p.name || p.identity}</span>
                {!p.isMicrophoneEnabled && <MicOff className="h-3 w-3 text-destructive" />}
              </div>
            </div>
          ))}
        </div>

        {/* Control bar */}
        <TooltipProvider delayDuration={200}>
          <div className="flex h-16 shrink-0 items-center justify-between border-t border-white/5 bg-[#0d1117]/95 px-6">
            <div className="flex items-center gap-2.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" className={ctrlBtn(isMicrophoneEnabled)} onClick={toggleMic}>
                    {isMicrophoneEnabled ? <Mic className="h-4.5 w-4.5" /> : <MicOff className="h-4.5 w-4.5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{isMicrophoneEnabled ? "Mute" : "Unmute"}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" className={ctrlBtn(isCameraEnabled)} onClick={toggleCamera}>
                    {isCameraEnabled ? <Video className="h-4.5 w-4.5" /> : <VideoOff className="h-4.5 w-4.5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{isCameraEnabled ? "Stop camera" : "Start camera"}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" className={`${ctrlBtn(isScreenShareEnabled)} ${isScreenShareEnabled ? "!ring-1 !ring-primary/60" : ""}`} onClick={toggleScreenShare}>
                    {isScreenShareEnabled ? <ScreenShare className="h-4.5 w-4.5 text-primary" /> : <ScreenShareOff className="h-4.5 w-4.5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{isScreenShareEnabled ? "Stop sharing" : "Share screen"}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" className={ctrlBtn(false)} onClick={recording ? stopRecording : startRecording}>
                    {recording ? <Square className="h-4 w-4 fill-current" /> : <Circle className="h-4 w-4 fill-destructive text-destructive" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{recording ? "Stop recording" : "Record meeting"}</TooltipContent>
              </Tooltip>
              {recording && (
                <span className="ml-1 flex items-center gap-1.5 rounded-full bg-destructive/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-destructive">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-destructive" /> rec
                </span>
              )}
            </div>

            <Button variant="destructive" size="sm" className="h-9 gap-2 rounded-full px-5 text-[12px] font-medium" onClick={onLeave}>
              <PhoneOff className="h-4 w-4" /> Leave
            </Button>

            <div className="flex items-center gap-1.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-10 w-10 rounded-full text-white/80 hover:bg-white/10 hover:text-white" onClick={() => setShowParticipants((v) => !v)}>
                    <Users className="h-4.5 w-4.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">Participants</TooltipContent>
              </Tooltip>
              <Button variant="ghost" size="sm" className="h-8 gap-1.5 rounded-full text-[11px] text-white/80 hover:bg-white/10 hover:text-white" onClick={() => setInviteOpen(true)}>
                <UserPlus className="h-3.5 w-3.5" /> Call someone
              </Button>
            </div>
          </div>
        </TooltipProvider>
      </div>

      {/* Participants sidebar */}
      {showParticipants && (
        <aside className="flex w-64 shrink-0 animate-in slide-in-from-right-5 flex-col border-l border-white/5 bg-[#10151c] duration-200">
          <div className="flex h-12 items-center justify-between border-b border-white/5 px-3">
            <span className="text-[13px] font-medium">Participants · {participants.length}</span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setShowParticipants(false)}><X className="h-3.5 w-3.5" /></Button>
          </div>
          <ScrollArea className="flex-1 p-2">
            <div className="space-y-0.5">
              {participants.map((p) => (
                <div key={p.identity} className="flex items-center justify-between rounded-md px-2 py-2 hover:bg-white/5">
                  <div className="flex min-w-0 items-center gap-2">
                    <Avatar className="h-7 w-7">
                      <AvatarFallback className="bg-primary/15 text-[10px] text-primary">{nameInitials(p.name || p.identity)}</AvatarFallback>
                    </Avatar>
                    <span className="truncate text-xs">{p.name || p.identity}</span>
                    {localParticipant?.identity === p.identity && <span className="text-[9px] uppercase text-white/40">you</span>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {p.isMicrophoneEnabled ? <Mic className="h-3 w-3 text-success" /> : <MicOff className="h-3 w-3 text-white/30" />}
                    {p.isCameraEnabled ? <Video className="h-3 w-3 text-success" /> : <VideoOff className="h-3 w-3 text-white/30" />}
                  </div>
                </div>
              ))}
            </div>
          </ScrollArea>
        </aside>
      )}

      {/* Invite dialog */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle className="text-[14px]">Call into this meeting</DialogTitle></DialogHeader>
          <p className="text-[11px] text-muted-foreground">They'll hear a ringtone and can answer to join this room.</p>
          <ScrollArea className="max-h-64">
            <InviteList onPick={(uid) => { invitePerson(uid); setInviteOpen(false); }} selfId={localParticipant?.identity || ""} />
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function InviteList({ onPick, selfId }: { onPick: (uid: string) => void; selfId: string }) {
  const { people } = useDirectory();
  return (
    <div className="space-y-0.5 pt-1">
      {(people || []).filter((p: any) => p.user_id && p.user_id !== selfId).map((p: any) => (
        <button key={p.user_id} onClick={() => onPick(p.user_id)} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[12px] hover:bg-muted">
          <Avatar className="h-6 w-6"><AvatarFallback className="text-[9px]">{nameInitials(p.full_name || "")}</AvatarFallback></Avatar>
          <span className="truncate">{p.full_name}</span>
        </button>
      ))}
    </div>
  );
}

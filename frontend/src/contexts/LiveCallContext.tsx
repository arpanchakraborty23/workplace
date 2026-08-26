import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { LiveKitRoom, useTracks, useParticipants, useLocalParticipant, VideoTrack } from "@livekit/components-react";
import { Track } from "livekit-client";
import "@livekit/components-styles";
import { Mic, MicOff, Maximize2, PhoneOff, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { initials } from "@/hooks/use-workplace";
import MeetingRoom from "@/components/meetings/MeetingRoom";
import { toast } from "sonner";

const TOKEN_SERVER_URL = (import.meta.env.VITE_TOKEN_SERVER_URL as string) || "http://localhost:7881";
const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

export function sanitizeRoom(name: string): string {
  return name.trim().replace(/[^a-zA-Z0-9-_]/g, "-").toLowerCase() || "default";
}

interface CallSession {
  token: string;
  url: string;
  roomName: string;
}

interface LiveCallCtx {
  session: CallSession | null;
  joining: boolean;
  error: string | null;
  minimized: boolean;
  startCall: (rawRoom: string) => Promise<void>;
  leave: () => void;
  minimize: () => void;
  restore: () => void;
}

const Ctx = createContext<LiveCallCtx | undefined>(undefined);

export function LiveCallProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<CallSession | null>(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);

  const startCall = useCallback(async (rawRoom: string) => {
    const room = sanitizeRoom(rawRoom);
    if (!room || !room.trim()) return;
    setJoining(true);
    setError(null);
    try {
      const t = localStorage.getItem("mk_token");
      const h = t ? { Authorization: `Bearer ${t}` } : {};
      let data: any = null;
      try {
        const rawUser = localStorage.getItem("mk_user");
        const email = rawUser ? JSON.parse(rawUser)?.user?.email : undefined;
        const res = await fetch(`${API_URL}/api/livekit/token`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...h },
          body: JSON.stringify({ room_name: room, participant_identity: email, participant_name: email }),
        });
        if (res.ok) {
          const j = await res.json();
          data = { token: j.participant_token, url: j.server_url, room: j.room };
        }
      } catch {}
      if (!data) {
        const identity = encodeURIComponent("guest");
        const res = await fetch(`${TOKEN_SERVER_URL}/token?room=${encodeURIComponent(room)}&identity=${identity}&name=Guest`);
        data = await res.json();
        if (!res.ok || !data.token) throw new Error(data.error || "Failed to get token");
      }
      setSession({ token: data.token, url: data.url || data.server_url, roomName: room });
      setMinimized(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not start call";
      setError(msg);
      // Surface failures no matter which page the user is on
      toast.error(`Call failed: ${msg} — is the backend running?`);
    } finally {
      setJoining(false);
    }
  }, []);

  const leave = useCallback(() => {
    setSession(null);
    setMinimized(false);
  }, []);

  return (
    <Ctx.Provider value={{ session, joining, error, minimized, startCall, leave, minimize: () => setMinimized(true), restore: () => setMinimized(false) }}>
      {children}
      {session && (
        <div className={minimized ? "" : "fixed inset-0 z-[70] bg-[#0d1117]"}>
          <LiveKitRoom
            key={session.roomName}
            token={session.token}
            serverUrl={session.url}
            connect
            audio
            video
            onDisconnected={leave}
            className="h-full w-full"
            style={{ height: "100%", width: "100%" }}
          >
            {minimized ? (
              <MiniWidget roomName={session.roomName} onRestore={() => setMinimized(false)} onLeave={leave} />
            ) : (
              <MeetingRoom onLeave={leave} onMinimize={() => setMinimized(true)} roomName={session.roomName} />
            )}
          </LiveKitRoom>
        </div>
      )}
    </Ctx.Provider>
  );
}

/** Compact PiP widget: local cam preview + quick mic/cam + expand/leave */
function MiniWidget({ roomName, onRestore, onLeave }: { roomName: string; onRestore: () => void; onLeave: () => void }) {
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const participants = useParticipants();
  const camRefs = useTracks([Track.Source.Camera], { onlySubscribed: false });
  const localCam = camRefs.find((r) => r.participant.isLocal);
  const [, tick] = useState(0);
  const joinedAt = useRef(Date.now());
  useEffect(() => {
    const iv = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(iv);
  }, []);
  const mins = Math.floor((Date.now() - joinedAt.current) / 60000);

  return (
    <div className="fixed bottom-4 right-4 z-[80] w-64 overflow-hidden rounded-xl border border-white/10 bg-[#10151c] shadow-2xl">
      <div className="relative aspect-video bg-black">
        {isCameraEnabled && localCam ? (
          <VideoTrack trackRef={localCam} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Avatar className="h-12 w-12">
              <AvatarFallback className="bg-primary/20 text-sm text-primary">{initials(localParticipant?.name || "Me")}</AvatarFallback>
            </Avatar>
          </div>
        )}
        <span className="absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur">{roomName}</span>
        <span className="absolute right-2 top-2 flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] text-white backdrop-blur">
          <Users className="h-3 w-3" /> {participants.length} · {mins}m
        </span>
      </div>
      <div className="flex items-center justify-between gap-1 px-2 py-1.5">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className={`h-7 w-7 rounded-full ${isMicrophoneEnabled ? "text-white/80 hover:bg-white/10" : "text-destructive hover:bg-destructive/15"}`} onClick={() => localParticipant?.setMicrophoneEnabled(!isMicrophoneEnabled)}>
            {isMicrophoneEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
          </Button>
          <span className={`h-1.5 w-1.5 rounded-full ${isCameraEnabled ? "bg-success" : "bg-muted-foreground"}`} title={isCameraEnabled ? "Camera on" : "Camera off"} />
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="h-7 w-7 rounded-full text-white/80 hover:bg-white/10" onClick={onRestore} aria-label="Expand meeting"><Maximize2 className="h-3.5 w-3.5" /></Button>
          <Button variant="destructive" size="icon" className="h-7 w-7 rounded-full" onClick={onLeave} aria-label="Leave meeting"><PhoneOff className="h-3.5 w-3.5" /></Button>
        </div>
      </div>
    </div>
  );
}

export function useLiveCall() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useLiveCall must be used within LiveCallProvider");
  return c;
}

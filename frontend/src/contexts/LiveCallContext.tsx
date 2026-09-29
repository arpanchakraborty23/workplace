import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { LiveKitRoom, useTracks, useParticipants, useLocalParticipant, VideoTrack } from "@livekit/components-react";
import { Track } from "livekit-client";
import "@livekit/components-styles";
import { Mic, MicOff, Maximize2, PhoneOff, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { initials } from "@/hooks/use-workplace";
import MeetingRoom from "@/components/meetings/MeetingRoom";
import { sendHeartbeat } from "@/lib/presence";
import { toast } from "sonner";

const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

export function sanitizeRoom(name: string): string {
  return name.trim().replace(/[^a-zA-Z0-9-_]/g, "-").toLowerCase() || "default";
}

interface CallSession {
  token: string;
  url: string;
  roomName: string;
  title?: string;
}

interface LiveCallCtx {
  session: CallSession | null;
  joining: boolean;
  error: string | null;
  minimized: boolean;
  startCall: (rawRoom: string, initialTitle?: string) => Promise<void>;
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
  const location = useLocation();
  const prevPath = useRef(location.pathname);

  // While in a call the user shows as "In a meeting" (red) to the whole team.
  useEffect(() => {
    if (!localStorage.getItem("mk_token")) return;
    if (session) {
      void sendHeartbeat(true);
    } else {
      void sendHeartbeat(false);
    }
  }, [session]);

  useEffect(() => {
    if (!session) {
      prevPath.current = location.pathname;
      return;
    }
    if (location.pathname !== prevPath.current) {
      if (location.pathname === "/meetings") {
        setMinimized(false);
      } else {
        setMinimized(true);
      }
      prevPath.current = location.pathname;
    }
  }, [location.pathname, session]);

  const startCall = useCallback(async (rawRoom: string, initialTitle?: string) => {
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
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(`${API_URL}/api/livekit/token`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...h },
          body: JSON.stringify({ room_name: room, participant_identity: email, participant_name: email }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (res.ok) {
          const j = await res.json();
          data = { token: j.participant_token, url: j.server_url, room: j.room };
        } else {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.detail || `Server returned ${res.status}`);
        }
      } catch (fetchErr: any) {
        throw new Error(fetchErr.message || "Could not connect to backend");
      }
      if (!data) throw new Error("Failed to get LiveKit token");
      setSession({
        token: data.token,
        url: data.url || data.server_url,
        roomName: room,
        title: initialTitle,
      });
      setMinimized(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not start call";
      setError(msg);
      toast.error(`Call failed: ${msg}`);
    } finally {
      setJoining(false);
    }
  }, []);

  const leave = useCallback(async () => {
    if (session?.roomName) {
      try {
        const t = localStorage.getItem("mk_token");
        const h = t ? { Authorization: `Bearer ${t}` } : {};
        await fetch(`${API_URL}/api/meetings/by-link/${encodeURIComponent(session.roomName)}/end`, {
          method: "POST",
          headers: h
        });
      } catch (err) {
        console.error("Failed to end meeting on backend:", err);
      }
    }
    setSession(null);
    setMinimized(false);
  }, [session]);

  return (
    <Ctx.Provider value={{ session, joining, error, minimized, startCall, leave, minimize: () => setMinimized(true), restore: () => setMinimized(false) }}>
      {children}
      {session && (
        <div className={minimized ? "" : "fixed inset-0 z-40 bg-background text-foreground"}>
          <LiveKitRoom
            key={session.roomName}
            token={session.token}
            serverUrl={session.url}
            connect
            audio
            video
            options={{ adaptiveStream: true, dynacast: true }}
            onDisconnected={leave}
            className="h-full w-full"
            style={{ height: "100%", width: "100%" }}
          >
            {minimized ? (
              <MiniWidget roomName={session.roomName} title={session.title} onRestore={() => setMinimized(false)} onLeave={leave} />
            ) : (
              <MeetingRoom onLeave={leave} onMinimize={() => setMinimized(true)} roomName={session.roomName} initialTitle={session.title} />
            )}
          </LiveKitRoom>
        </div>
      )}
    </Ctx.Provider>
  );
}

/** Compact PiP widget: local cam preview + quick mic/cam + expand/leave */
function MiniWidget({ roomName, title, onRestore, onLeave }: { roomName: string; title?: string; onRestore: () => void; onLeave: () => void }) {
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

  const displayTitle = title || (roomName.includes(":") ? "Unlisted Meeting" : roomName);

  return (
    <div className="fixed bottom-4 right-4 z-[80] w-64 overflow-hidden rounded-xl border border-border/70 bg-card text-card-foreground shadow-2xl">
      <div className="relative aspect-video bg-black">
        {isCameraEnabled && localCam ? (
          <VideoTrack trackRef={localCam} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center bg-muted/30">
            <Avatar className="h-12 w-12 border border-border/40">
              <AvatarFallback className="bg-primary/20 text-sm font-semibold text-primary">{initials(localParticipant?.name || "Me")}</AvatarFallback>
            </Avatar>
          </div>
        )}
        <span className="absolute left-2 top-2 rounded-md border border-border/40 bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-foreground backdrop-blur max-w-[130px] truncate" title={displayTitle}>
          {displayTitle}
        </span>
        <span className="absolute right-2 top-2 flex items-center gap-1 rounded-md border border-border/40 bg-background/80 px-1.5 py-0.5 text-[10px] text-foreground backdrop-blur">
          <Users className="h-3 w-3 text-primary" /> {participants.length} · {mins}m
        </span>
      </div>
      <div className="flex items-center justify-between gap-1 px-2.5 py-1.5 border-t border-border/40 bg-card">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className={`h-7 w-7 rounded-full ${isMicrophoneEnabled ? "text-foreground hover:bg-muted" : "bg-destructive/10 text-destructive hover:bg-destructive/20"}`}
            onClick={() => localParticipant?.setMicrophoneEnabled(!isMicrophoneEnabled)}
          >
            {isMicrophoneEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
          </Button>
          <span className={`h-1.5 w-1.5 rounded-full ${isCameraEnabled ? "bg-success" : "bg-muted-foreground"}`} title={isCameraEnabled ? "Camera on" : "Camera off"} />
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="h-7 w-7 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted" onClick={onRestore} aria-label="Expand meeting"><Maximize2 className="h-3.5 w-3.5" /></Button>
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

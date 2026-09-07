import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { LiveKitRoom } from "@livekit/components-react";
import "@livekit/components-styles";
import { Loader2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import MeetingRoom from "@/components/meetings/MeetingRoom";

const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

type Phase = "lobby" | "knocking" | "joining" | "denied" | "expired" | "error";

export default function GuestJoin() {
  const { room = "" } = useParams();
  const [info, setInfo] = useState<{ title: string; host: string; status: string } | null>(null);
  const [name, setName] = useState("");
  const [phase, setPhase] = useState<Phase>("lobby");
  const [conn, setConn] = useState<{ token: string; url: string } | null>(null);
  const knockRef = useRef<string | null>(null);

  // Preflight — what meeting am I joining?
  useEffect(() => {
    if (!room) return;
    fetch(`${API_URL}/api/livekit/guest/room/${encodeURIComponent(room)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setInfo({ title: j.title, host: j.host, status: j.status }))
      .catch(() => {});
  }, [room]);

  // Poll knock status until decided
  useEffect(() => {
    if (phase !== "knocking") return;
    let alive = true;
    const poll = async () => {
      try {
        const r = await fetch(`${API_URL}/api/livekit/guest/knock/${knockRef.current}`);
        if (!r.ok) throw new Error("lost");
        const j = await r.json();
        if (!alive) return;
        if (j.status === "admitted" && j.token) {
          setConn({ token: j.token, url: j.server_url });
          setPhase("joining");
        } else if (j.status === "denied") setPhase("denied");
        else if (j.status === "expired") setPhase("expired");
      } catch {}
    };
    poll();
    const iv = setInterval(poll, 2500);
    return () => { alive = false; clearInterval(iv); };
  }, [phase]);

  const askToJoin = async () => {
    try {
      const r = await fetch(`${API_URL}/api/livekit/guest/knock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room, name }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Failed");
      const j = await r.json();
      knockRef.current = j.knock_id;
      setPhase("knocking");
    } catch (e: any) {
      setPhase("error");
    }
  };

  if (conn) {
    return (
      <div className="h-screen w-screen bg-background text-foreground">
        <LiveKitRoom
          token={conn.token}
          serverUrl={conn.url}
          connect
          audio
          video
          onDisconnected={() => { setConn(null); setPhase("lobby"); }}
          style={{ height: "100%", width: "100%" }}
        >
          <MeetingRoom onLeave={() => { setConn(null); setPhase("lobby"); }} roomName={decodeURIComponent(room)} initialTitle={info?.title} role="guest" />
        </LiveKitRoom>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-background p-4 text-foreground font-sans">
      <div className="w-full max-w-sm rounded-2xl border border-border/70 bg-card p-6 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-primary/15 border border-primary/20">
          <Video className="h-6 w-6 text-primary" />
        </div>
        <h1 className="text-[16px] font-semibold text-foreground">
          {info?.title ? info.title : decodeURIComponent(room)}
        </h1>
        {info?.host && <p className="mt-1 text-[12px] text-muted-foreground">Hosted by {info.host}</p>}

        {phase === "lobby" && (
          <>
            <Input
              className="mt-5 h-10 border-border/80 bg-background text-center text-[13px] placeholder:text-muted-foreground"
              placeholder="Your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && name.trim() && askToJoin()}
              autoFocus
            />
            <Button className="mt-3 h-10 w-full rounded-full bg-primary text-[13px] font-medium shadow-sm" disabled={!name.trim()} onClick={askToJoin}>
              Ask to join
            </Button>
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              No account needed. The host will be asked to let you in.
            </p>
          </>
        )}

        {phase === "knocking" && (
          <>
            <div className="mt-6 flex items-center justify-center gap-2 text-[13px] text-foreground font-medium">
              <Loader2 className="h-4 w-4 animate-spin text-primary" /> Asking “{name}” to join…
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">You'll enter automatically once admitted.</p>
            <Button variant="outline" className="mt-4 h-8 rounded-full border-border text-[12px]" onClick={() => setPhase("lobby")}>
              Cancel
            </Button>
          </>
        )}

        {phase === "denied" && (
          <>
            <p className="mt-6 text-[13px] text-destructive font-medium">The host declined your request.</p>
            <Button variant="outline" className="mt-4 h-8 rounded-full border-border text-[12px]" onClick={() => setPhase("lobby")}>Try again</Button>
          </>
        )}

        {phase === "expired" && (
          <>
            <p className="mt-6 text-[13px] text-muted-foreground">Your request timed out.</p>
            <Button variant="outline" className="mt-4 h-8 rounded-full border-border text-[12px]" onClick={() => setPhase("lobby")}>Ask again</Button>
          </>
        )}

        {phase === "error" && (
          <>
            <p className="mt-6 text-[13px] text-destructive">Could not reach the server.</p>
            <Button variant="outline" className="mt-4 h-8 rounded-full border-border text-[12px]" onClick={() => setPhase("lobby")}>Retry</Button>
          </>
        )}
      </div>
    </div>
  );
}

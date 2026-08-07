import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { LiveKitRoom, PreJoin, VideoConference } from "@livekit/components-react";
import "@livekit/components-styles";
import type { LocalUserChoices } from "@livekit/components-core";
import { useAuth } from "@/contexts/AuthContext";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Phone, Video, Loader2 } from "lucide-react";

const TOKEN_SERVER_URL =
  (import.meta.env.VITE_TOKEN_SERVER_URL as string) || "http://localhost:7881";

// Demo roster so calls are testable before the real directory backend exists.
const DEMO_ROSTER = [
  { id: "alex-rivera", name: "Alex Rivera", role: "Product Engineer" },
  { id: "sam-chen", name: "Sam Chen", role: "Frontend Engineer" },
  { id: "jordan-lee", name: "Jordan Lee", role: "Designer" },
  { id: "priya-patel", name: "Priya Patel", role: "Engineering Manager" },
];

interface TokenResponse {
  token: string;
  url: string;
  room: string;
  identity: string;
}

function sanitizeRoom(name: string): string {
  return name.trim().replace(/[^a-zA-Z0-9-_]/g, "-").toLowerCase() || "default";
}

export default function Meetings() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialRoom = searchParams.get("room") || "";
  const [roomName, setRoomName] = useState(initialRoom);
  const [token, setToken] = useState<TokenResponse | null>(null);
  const [choices, setChoices] = useState<LocalUserChoices | null>(null);
  const [inCall, setInCall] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialRoom) setRoomName(initialRoom);
  }, [initialRoom]);

  const startCall = async (rawName: string) => {
    const room = sanitizeRoom(rawName);
    if (!room) return;
    setSearchParams({ room }, { replace: true });
    setJoining(true);
    setError(null);
    setInCall(false);
    try {
      const identity = encodeURIComponent(user?.user_metadata?.full_name || user?.email || "guest");
      const res = await fetch(`${TOKEN_SERVER_URL}/token?room=${encodeURIComponent(room)}&identity=${identity}&name=${encodeURIComponent(user?.user_metadata?.full_name || user?.email || "Guest")}`);
      const data = (await res.json()) as { token?: string; url?: string; error?: string };
      if (!res.ok || !data.token) {
        throw new Error(data.error || "Failed to get a call token");
      }
      setToken(data as TokenResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the call");
      setToken(null);
    } finally {
      setJoining(false);
    }
  };

  const leave = () => {
    setInCall(false);
    setToken(null);
    setChoices(null);
    setRoomName("");
    setSearchParams({}, { replace: true });
  };

  return (
    <div className="h-full">
      {!token ? (
        <Lobby
          roomName={roomName}
          setRoomName={setRoomName}
          joining={joining}
          error={error}
          onStart={() => startCall(roomName)}
          onCallPeer={(name) => startCall(`call-${name}`)}
        />
      ) : (
        <div data-lk-theme="default" className="lk-theme h-full flex flex-col">
          {!inCall ? (
            <PreJoin
              joinLabel="Join meeting"
              defaults={{ username: user?.user_metadata?.full_name || user?.email || "" }}
              onSubmit={(values) => {
                setChoices(values);
                setInCall(true);
              }}
            />
          ) : (
            <LiveKitRoom
              token={token.token}
              serverUrl={token.url}
              connect
              audio={choices?.audioEnabled ? { deviceId: choices.audioDeviceId } : false}
              video={choices?.videoEnabled ? { deviceId: choices.videoDeviceId } : false}
              onDisconnected={leave}
              style={{ height: "100%", flex: 1 }}
            >
              <VideoConference />
            </LiveKitRoom>
          )}
        </div>
      )}
    </div>
  );
}

function Lobby({
  roomName,
  setRoomName,
  joining,
  error,
  onStart,
  onCallPeer,
}: {
  roomName: string;
  setRoomName: (v: string) => void;
  joining: boolean;
  error: string | null;
  onStart: () => void;
  onCallPeer: (peerId: string) => void;
}) {
  return (
    <PageShell title="Meetings">
      <SectionCard title="Start a meeting">
        <div className="flex gap-2">
          <Input
            className="h-8 text-[12px]"
            placeholder="Meeting name"
            value={roomName}
            onChange={(e) => setRoomName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && onStart()}
          />
          <Button size="sm" className="h-8 gap-1.5 text-[12px]" onClick={onStart} disabled={joining || !roomName.trim()}>
            {joining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Video className="h-3.5 w-3.5" />}
            New meeting
          </Button>
        </div>
        {error && <p className="mt-2 text-[11px] text-destructive">{error}</p>}
        <p className="mt-2 text-[11px] text-muted-foreground">
          Run <code className="rounded bg-muted px-1">npm run dev:token-server</code> and set LiveKit keys in{" "}
          <code className="rounded bg-muted px-1">.env</code> to enable calls.
        </p>
      </SectionCard>

      <SectionCard title="Team" action={<Chip>demo roster</Chip>}>
        <div className="space-y-1">
          {DEMO_ROSTER.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 rounded px-2 py-2 hover:bg-muted">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium text-muted-foreground">
                  {p.name.split(" ").map((n) => n[0]).join("")}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[12px]">{p.name}</div>
                  <div className="text-[11px] text-muted-foreground">{p.role}</div>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1.5 text-[11px]"
                onClick={() => onCallPeer(p.id)}
              >
                <Phone className="h-3 w-3" /> Call
              </Button>
            </div>
          ))}
        </div>
      </SectionCard>

      <SectionCard title="Upcoming">
        <EmptyState text="Scheduled meetings will appear here once your backend is connected." />
      </SectionCard>
    </PageShell>
  );
}

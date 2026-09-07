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
  Mic,
  MicOff,
  Video,
  VideoOff,
  ScreenShare,
  PhoneOff,
  Users,
  Circle,
  Square,
  X,
  MessageSquare,
  Minimize2,
  Maximize2,
  PinOff,
  Pin,
  Send,
  Link as LinkIcon,
  DoorOpen,
  Settings2,
  ChevronDown,
  Trash2,
  Pencil,
  Check,
  Copy,
  ArrowLeft,
  Hand,
  MoreVertical,
  Search,
  Smile,
  Paperclip,
  Monitor,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, initials as nameInitials } from "@/hooks/use-workplace";
import { toast } from "sonner";
import {
  MeetingRecorder,
  loadSavedRecordingSettings,
  type RecordingSettings,
} from "./MeetingRecorder";
import {
  AudioDeviceSettingsModal,
  QuickMicPopover,
  loadSavedAudioSettings,
  loadSavedMeetingOptions,
  type AudioSettingsState,
  type MeetingOptionsState,
} from "./AudioDeviceSettings";

const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

function authHeader(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

function formatDisplayName(raw: string): string {
  if (!raw || !raw.trim()) return "Participant";
  const s = raw.trim();
  if (s.includes("@")) {
    const prefix = s.split("@")[0];
    return prefix
      .replace(/[._-]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return s;
}

interface ChatMsg {
  id: string;
  name: string;
  text: string;
  ts: number;
  mine: boolean;
  reactions?: Record<string, number>;
}

interface Knock {
  id: string;
  name: string;
  created_at: string;
}

function isIdLike(str: string): boolean {
  if (!str || !str.trim()) return true;
  const s = str.trim().toLowerCase();
  if (s === "default" || s === "default-room") return true;
  if (s.startsWith("call:") || s.startsWith("mtg:") || s.startsWith("proj:") || s.startsWith("chat-")) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
  if (/^[0-9a-f]{16,}$/i.test(s)) return true;
  return false;
}

function resolveInitialTitle(roomName: string, initialTitle?: string): string {
  try {
    const saved = localStorage.getItem(`mk_meeting_title_${roomName}`);
    if (saved && saved.trim()) return saved.trim();
  } catch {}

  if (initialTitle && initialTitle.trim() && !isIdLike(initialTitle)) {
    return initialTitle.trim();
  }

  if (roomName && !isIdLike(roomName)) {
    return roomName.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }

  return "Unlisted Meeting";
}

function getStoredChat(roomName: string): ChatMsg[] {
  try {
    const raw = localStorage.getItem(`mk_meeting_chat_${roomName}`);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function storeChat(roomName: string, msgs: ChatMsg[]) {
  try {
    localStorage.setItem(`mk_meeting_chat_${roomName}`, JSON.stringify(msgs.slice(-250)));
  } catch {}
}

const AVATAR_COLORS = [
  "bg-indigo-600 text-white",
  "bg-teal-600 text-white",
  "bg-amber-600 text-white",
  "bg-rose-600 text-white",
  "bg-violet-600 text-white",
  "bg-emerald-600 text-white",
  "bg-sky-600 text-white",
];

function getAvatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

export default function MeetingRoom({
  onLeave,
  onMinimize,
  roomName,
  initialTitle,
  role = "member",
}: {
  onLeave: () => void;
  onMinimize?: () => void;
  roomName: string;
  initialTitle?: string;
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

  // ---- Meeting Title & Inline Editing ----
  const [meetingTitle, setMeetingTitle] = useState<string>(() => resolveInitialTitle(roomName, initialTitle));
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const meetingTitleRef = useRef(meetingTitle);
  meetingTitleRef.current = meetingTitle;

  useEffect(() => {
    if (!roomName) return;
    let active = true;
    fetch(`${API_URL}/api/livekit/guest/room/${encodeURIComponent(roomName)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (active && j?.title && j.title.trim() && !isIdLike(j.title)) {
          const t = j.title.trim();
          setMeetingTitle(t);
          try { localStorage.setItem(`mk_meeting_title_${roomName}`, t); } catch {}
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [roomName]);

  const saveTitle = async () => {
    const next = titleDraft.trim() || "Unlisted Meeting";
    setMeetingTitle(next);
    setIsEditingTitle(false);
    try {
      localStorage.setItem(`mk_meeting_title_${roomName}`, next);
    } catch {}

    if (room) {
      try {
        room.localParticipant.publishData(
          new TextEncoder().encode(JSON.stringify({ type: "meeting_title_update", title: next })),
          { reliable: true },
        );
      } catch {}
    }

    try {
      const t = localStorage.getItem("mk_token");
      if (t) {
        await fetch(`${API_URL}/api/g/meetings?meeting_link=eq.${encodeURIComponent(roomName)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
          body: JSON.stringify({ title: next }),
        });
      }
    } catch {}

    toast.success("Meeting title updated");
  };

  // ---- Timer ----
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

  // ---- Panels & Dock visibility ----
  const [panel, setPanel] = useState<"none" | "chat" | "people">("chat");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pinned, setPinned] = useState(true);
  const [barVisible, setBarVisible] = useState(true);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ---- Fullscreen state ----
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const onFs = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  // ---- Hand Raising ----
  const [handRaised, setHandRaised] = useState(false);
  const [raisedHands, setRaisedHands] = useState<Record<string, boolean>>({});

  const toggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    const myId = localParticipant?.identity || "me";
    setRaisedHands((prev) => ({ ...prev, [myId]: next }));
    if (room) {
      try {
        room.localParticipant.publishData(
          new TextEncoder().encode(JSON.stringify({
            type: "hand_toggle",
            identity: myId,
            name: localParticipant?.name || "Participant",
            raised: next,
          })),
          { reliable: true },
        );
      } catch {}
    }
    toast.info(next ? "You raised your hand ✋" : "You lowered your hand");
  };

  // ---- In-Browser Recording & Meeting Settings ----
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recSettings, setRecSettings] = useState<RecordingSettings>(loadSavedRecordingSettings);
  const [meetingOpts, setMeetingOpts] = useState<MeetingOptionsState>(loadSavedMeetingOptions);
  const [presentationFit, setPresentationFit] = useState<"contain" | "cover">("contain");
  const recorderRef = useRef<MeetingRecorder | null>(null);

  useEffect(() => {
    recorderRef.current = new MeetingRecorder({
      roomName: meetingTitle || roomName,
      room,
      settings: recSettings,
      onStateChange: (recording, seconds) => {
        setIsRecording(recording);
        setRecordingSeconds(seconds);
      },
    });

    return () => {
      if (recorderRef.current?.recording) {
        void recorderRef.current.stop();
      }
    };
  }, [roomName, meetingTitle, room, recSettings]);

  const recDuration = useMemo(() => {
    const m = Math.floor(recordingSeconds / 60);
    const s = recordingSeconds % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }, [recordingSeconds]);

  const toggleRecording = async () => {
    if (!recorderRef.current) return;
    if (isRecording) {
      await recorderRef.current.stop();
      playMeetingAdminTone();
    } else {
      const ok = await recorderRef.current.start();
      if (ok) playMeetingAdminTone();
    }
  };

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

  // ---- Chat state with LocalStorage persistence & P2P sync ----
  const [chatMsgs, setChatMsgs] = useState<ChatMsg[]>(() => getStoredChat(roomName));
  const [draft, setDraft] = useState("");
  const [unreadChat, setUnreadChat] = useState(0);
  const [chatSearch, setChatSearch] = useState("");
  const chatMsgsRef = useRef<ChatMsg[]>(chatMsgs);
  chatMsgsRef.current = chatMsgs;

  useEffect(() => {
    storeChat(roomName, chatMsgs);
  }, [roomName, chatMsgs]);

  useEffect(() => {
    if (!room) return;

    const onData = (payload: Uint8Array) => {
      try {
        const decoded = new TextDecoder().decode(payload);
        const j = JSON.parse(decoded);

        if (j.type === "meeting_title_update" && j.title) {
          const newTitle = String(j.title).trim();
          setMeetingTitle(newTitle);
          try { localStorage.setItem(`mk_meeting_title_${roomName}`, newTitle); } catch {}
          toast.info(`Meeting renamed to "${newTitle}"`);
          return;
        }

        if (j.type === "hand_toggle") {
          setRaisedHands((prev) => ({ ...prev, [j.identity]: !!j.raised }));
          if (j.raised) {
            toast.info(`${j.name || "A participant"} raised their hand ✋`);
          }
          return;
        }

        if (j.type === "chat_reaction" && j.msgId && j.emoji) {
          setChatMsgs((prev) =>
            prev.map((m) => {
              if (m.id !== j.msgId) return m;
              const reactions = { ...(m.reactions || {}) };
              reactions[j.emoji] = (reactions[j.emoji] || 0) + 1;
              return { ...m, reactions };
            }),
          );
          return;
        }

        if (j.type === "chat_sync_req") {
          if (chatMsgsRef.current.length > 0 || meetingTitleRef.current) {
            const syncPayload = {
              type: "chat_sync_res",
              messages: chatMsgsRef.current.map((m) => ({ ...m, mine: false })),
              meetingTitle: meetingTitleRef.current,
            };
            room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify(syncPayload)), { reliable: true });
          }
          return;
        }

        if (j.type === "chat_sync_res") {
          if (j.meetingTitle && !isIdLike(j.meetingTitle)) {
            const syncedTitle = String(j.meetingTitle).trim();
            setMeetingTitle(syncedTitle);
            try { localStorage.setItem(`mk_meeting_title_${roomName}`, syncedTitle); } catch {}
          }
          if (Array.isArray(j.messages)) {
            setChatMsgs((prev) => {
              const map = new Map<string, ChatMsg>();
              prev.forEach((m) => map.set(m.id, m));
              j.messages.forEach((m: ChatMsg) => {
                if (!map.has(m.id)) {
                  map.set(m.id, { ...m, mine: false });
                }
              });
              const merged = Array.from(map.values()).sort((a, b) => a.ts - b.ts);
              storeChat(roomName, merged);
              return merged;
            });
          }
          return;
        }

        // Standard chat message
        const newMsg: ChatMsg = {
          id: j.id || `${Date.now()}-${Math.random()}`,
          name: j.name || "Guest",
          text: String(j.text || ""),
          ts: j.ts || Date.now(),
          mine: false,
          reactions: j.reactions || {},
        };

        setChatMsgs((m) => {
          const next = [...m.slice(-249), newMsg];
          storeChat(roomName, next);
          return next;
        });

        if (panel !== "chat") {
          setUnreadChat((u) => u + 1);
        }
      } catch {}
    };

    room.on(RoomEvent.DataReceived, onData);

    const timer = setTimeout(() => {
      try {
        room.localParticipant.publishData(
          new TextEncoder().encode(JSON.stringify({ type: "chat_sync_req" })),
          { reliable: true },
        );
      } catch {}
    }, 800);

    return () => {
      room.off(RoomEvent.DataReceived, onData);
      clearTimeout(timer);
    };
  }, [room, roomName, panel]);

  useEffect(() => {
    if (panel === "chat") setUnreadChat(0);
  }, [panel]);

  const sendChat = (customText?: string) => {
    const text = (customText || draft).trim();
    if (!text || !room) return;
    const name = localParticipant?.name || localParticipant?.identity || "Me";
    const msgId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newMsg: ChatMsg = {
      id: msgId,
      name,
      text,
      ts: Date.now(),
      mine: true,
      reactions: {},
    };

    try {
      room.localParticipant.publishData(
        new TextEncoder().encode(JSON.stringify({ type: "chat_msg", id: msgId, name, text, ts: newMsg.ts })),
        { reliable: true },
      );
      setChatMsgs((m) => {
        const next = [...m.slice(-249), newMsg];
        storeChat(roomName, next);
        return next;
      });
    } catch {
      toast.error("Message failed to send");
    }
    setDraft("");
  };

  const addReaction = (msgId: string, emoji: string) => {
    setChatMsgs((prev) =>
      prev.map((m) => {
        if (m.id !== msgId) return m;
        const reactions = { ...(m.reactions || {}) };
        reactions[emoji] = (reactions[emoji] || 0) + 1;
        return { ...m, reactions };
      }),
    );
    if (room) {
      try {
        room.localParticipant.publishData(
          new TextEncoder().encode(JSON.stringify({ type: "chat_reaction", msgId, emoji })),
          { reliable: true },
        );
      } catch {}
    }
  };

  const clearMeetingChat = () => {
    setChatMsgs([]);
    localStorage.removeItem(`mk_meeting_chat_${roomName}`);
    toast.info("Meeting chat cleared on your device");
  };

  // ---- Guest lobby ----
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
      toast.success(decision === "admitted" ? "Guest admitted" : "Request denied");
    } catch (e: any) {
      toast.error(e?.message || "Decision failed");
    }
  };

  // ---- Auto-hide dock ----
  const poke = useCallback(() => {
    setBarVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => { if (!pinned) setBarVisible(false); }, 4000);
  }, [pinned]);
  useEffect(() => {
    if (pinned) { setBarVisible(true); if (hideTimer.current) clearTimeout(hideTimer.current); return; }
    poke();
    return () => { if (hideTimer.current) clearTimeout(hideTimer.current); };
  }, [pinned, poke]);
  useEffect(() => { if (panel !== "none") setPinned(true); }, [panel]);

  // ---- Media toggles ----
  const guard = (p: Promise<unknown>, what: string) =>
    p.catch((e) => toast.error(`${what} failed — ${e?.message || "check browser permissions"}`));
  const toggleMic = () => localParticipant && void guard(localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled), "Microphone");
  const toggleCamera = () => localParticipant && void guard(localParticipant.setCameraEnabled(!isCameraEnabled), "Camera");
  const toggleScreenShare = () => localParticipant && void guard(localParticipant.setScreenShareEnabled(!isScreenShareEnabled), "Screen share");

  const invitePerson = async (userId: string) => {
    try {
      const r = await fetch(`${API_URL}/api/calls/direct`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ callee_ids: [userId], title: meetingTitle, room_override: roomName }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "failed");
      toast.success("Ringing user into this meeting");
    } catch (e: any) {
      toast.error(e?.message || "Could not ring this person");
    }
  };

  const copyInviteLink = async () => {
    const url = `${window.location.origin}/meet/${encodeURIComponent(roomName)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Meeting link copied to clipboard");
    } catch {
      toast.error(url);
    }
  };

  // ---- Stage model ----
  type Tile = { identity: string; name: string; camRef: TrackReference | null; isYou: boolean };
  const tiles: Tile[] = participants.map((p) => ({
    identity: p.identity,
    name: formatDisplayName(p.name || p.identity),
    camRef: cameraTracks.find((t) => t.participant.identity === p.identity && !t.publication.isMuted) || null,
    isYou: p.identity === localParticipant?.identity,
  }));
  const sharing = screenTracks.length > 0;
  const isSolo = tiles.length <= 1;

  const isSelfPresenting = useMemo(() => {
    if (screenTracks.length === 0) return false;
    const p = screenTracks[0].participant;
    return p.isLocal || p.identity === localParticipant?.identity;
  }, [screenTracks, localParticipant]);

  const presenterDisplayName = useMemo(() => {
    if (screenTracks.length === 0) return "";
    const p = screenTracks[0].participant;
    return formatDisplayName(p.name || p.identity);
  }, [screenTracks]);

  const otherTile = useMemo(() => {
    return tiles.find((t) => !t.isYou) || tiles[0];
  }, [tiles]);

  // Filtered chat messages
  const filteredChat = useMemo(() => {
    if (!chatSearch.trim()) return chatMsgs;
    const s = chatSearch.toLowerCase();
    return chatMsgs.filter((m) => m.text.toLowerCase().includes(s) || m.name.toLowerCase().includes(s));
  }, [chatMsgs, chatSearch]);

  return (
    <div
      className="relative flex h-full w-full overflow-hidden bg-[#0a0e14] text-white font-sans select-none"
      onMouseMove={poke}
      onPointerDown={poke}
    >
      {/* Remote audio playback */}
      <div className="hidden">
        {micTracks.map((ref: TrackReference) => (
          <AudioTrack key={`aud-${ref.publication.trackSid}`} trackRef={ref} />
        ))}
      </div>

      {/* Main Full-Screen Meeting View */}
      <div className="relative flex min-w-0 flex-1 flex-col h-full overflow-hidden">
        {/* TOP FLOATING OVERLAY (Over meeting screen) */}
        <div className="absolute top-4 left-4 right-4 z-30 flex items-center justify-between pointer-events-none">
          {/* Left: Back button + Title with dropdown + Room ID with copy + Timer */}
          <div className="flex items-center gap-2.5 pointer-events-auto">
            <button
              type="button"
              onClick={onLeave}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 hover:bg-black/60 text-white/80 hover:text-white backdrop-blur-md transition-colors border border-white/10"
              title="Leave meeting"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>

            <div className="flex flex-col">
              <div className="flex items-center gap-1.5">
                {isEditingTitle && isHost ? (
                  <div className="flex items-center gap-1">
                    <Input
                      className="h-7 w-48 text-[12px] bg-black/60 border-primary/70 text-white"
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void saveTitle();
                        if (e.key === "Escape") setIsEditingTitle(false);
                      }}
                      autoFocus
                    />
                    <Button size="icon" variant="ghost" className="h-6 w-6 text-success hover:bg-white/10" onClick={saveTitle}>
                      <Check className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="h-6 w-6 text-white/50 hover:bg-white/10" onClick={() => setIsEditingTitle(false)}>
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 group">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button className="flex items-center gap-1 text-[13px] font-semibold text-white/95 hover:text-white transition-colors">
                          <span className="truncate max-w-[180px] sm:max-w-[260px]">{meetingTitle}</span>
                          <ChevronDown className="h-3 w-3 text-white/60" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent side="bottom" align="start" className="w-56 bg-card text-card-foreground border-border/80 shadow-2xl p-1">
                        {isHost && (
                          <DropdownMenuItem onClick={() => { setTitleDraft(meetingTitle); setIsEditingTitle(true); }}>
                            <Pencil className="mr-2 h-3.5 w-3.5 text-primary" /> Rename meeting
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={copyInviteLink}>
                          <Copy className="mr-2 h-3.5 w-3.5" /> Copy invite link
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setSettingsOpen(true)}>
                          <Settings2 className="mr-2 h-3.5 w-3.5" /> Audio & Video settings
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}
              </div>

              {/* Subtitle: Room ID with copy icon */}
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] font-mono text-white/40 truncate max-w-[160px] sm:max-w-[240px]">
                  {roomName}
                </span>
                <button
                  type="button"
                  onClick={copyInviteLink}
                  className="p-0.5 rounded text-white/40 hover:text-white/80 transition-colors"
                  title="Copy meeting link"
                >
                  <Copy className="h-2.5 w-2.5" />
                </button>
              </div>
            </div>

            {/* Elapsed Timer Badge */}
            <span className="ml-1 rounded-md border border-white/10 bg-black/40 px-2 py-0.5 font-mono text-[11px] tabular-nums text-white/70 backdrop-blur-md">
              {mmss}
            </span>
          </div>

          {/* Right: Fullscreen, Pin, REC indicator */}
          <div className="flex items-center gap-1.5 pointer-events-auto">
            {isRecording && (
              <span className="flex items-center gap-1.5 rounded-full border border-destructive/40 bg-destructive/20 px-2.5 py-1 text-[11px] font-medium text-destructive backdrop-blur-md">
                <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" /> REC {recDuration}
              </span>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 hover:bg-black/60 text-white/70 hover:text-white border border-white/10 backdrop-blur-md transition-colors"
              title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            >
              {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>

            {onMinimize && (
              <button
                type="button"
                onClick={onMinimize}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 hover:bg-black/60 text-white/70 hover:text-white border border-white/10 backdrop-blur-md transition-colors"
                title="Minimize to widget"
              >
                <Pin className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* FULL VIDEO STAGE */}
        <div className="relative flex-1 w-full h-full flex items-center justify-center overflow-hidden">
          {sharing ? (
            /* Google Meet Presentation Stage: Full-bleed maximized presentation */
            <div className="relative w-full h-full flex flex-col md:flex-row items-stretch p-2 sm:p-3 overflow-hidden gap-2">
              {/* Main Presentation Screen: Maximized to Full Viewport Stage */}
              <div className="relative flex-1 w-full h-full min-h-0 min-w-0 flex items-center justify-center rounded-2xl overflow-hidden border border-white/10 bg-black/95 shadow-2xl">
                <VideoTrack
                  trackRef={screenTracks[0]}
                  className={cn("h-full w-full", presentationFit === "cover" ? "object-cover" : "object-contain")}
                />

                {/* Google Meet Style Presenter Banner */}
                <div className="absolute top-3 left-3 z-20 flex items-center gap-2 rounded-full border border-white/15 bg-black/80 px-3 py-1.5 backdrop-blur-md shadow-lg text-[12px]">
                  <Monitor className="h-3.5 w-3.5 text-sky-400" />
                  {isSelfPresenting ? (
                    <div className="flex items-center gap-2.5">
                      <span className="font-medium text-white">You are presenting to everyone</span>
                      <button
                        type="button"
                        onClick={toggleScreenShare}
                        className="rounded-full bg-[#ea4335] hover:bg-[#d9382b] text-white px-2.5 py-0.5 text-[11px] font-semibold transition-transform hover:scale-105 shadow"
                      >
                        Stop presenting
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-white">{presenterDisplayName} is presenting</span>
                    </div>
                  )}
                </div>

                {/* Presentation Fit / Fill Toggle */}
                <div className="absolute top-3 right-3 z-20 hidden sm:flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPresentationFit((prev) => (prev === "contain" ? "cover" : "contain"))}
                    className="rounded-full border border-white/15 bg-black/70 p-1.5 text-white/70 hover:text-white backdrop-blur-md transition-colors"
                    title={presentationFit === "contain" ? "Fill screen" : "Fit to screen"}
                  >
                    {presentationFit === "contain" ? <Maximize2 className="h-3.5 w-3.5" /> : <Minimize2 className="h-3.5 w-3.5" />}
                  </button>
                </div>

                {/* Google Meet PIP Tile for 1-2 Attendees: Floating in corner without stealing presentation height */}
                {tiles.length <= 2 && (
                  <div className="absolute bottom-5 right-5 z-20 hidden sm:block w-44 h-28 rounded-xl overflow-hidden border border-white/15 bg-[#141b24]/95 backdrop-blur-xl shadow-2xl transition-transform hover:scale-105">
                    <SoloOrTileCard
                      tile={otherTile || tiles[0]}
                      speaking={speaker === (otherTile || tiles[0]).identity}
                      raised={!!raisedHands[(otherTile || tiles[0]).identity]}
                      isSolo={false}
                      className="h-full w-full rounded-xl"
                    />
                  </div>
                )}
              </div>

              {/* Multi-Attendee Sidebar Filmstrip (Google Meet sidebar layout) when >2 participants */}
              {tiles.length > 2 && (
                <div className="hidden md:flex flex-col gap-2 w-48 shrink-0 h-full overflow-y-auto pr-1">
                  {tiles.map((t) => (
                    <SoloOrTileCard
                      key={t.identity}
                      tile={t}
                      speaking={speaker === t.identity}
                      raised={!!raisedHands[t.identity]}
                      isSolo={false}
                      className="h-32 shrink-0 rounded-xl"
                    />
                  ))}
                </div>
              )}
            </div>
          ) : isSolo ? (
            /* 1 Participant View: Clean Centered Profile matching screenshot */
            <div className="flex flex-col items-center justify-center h-full w-full">
              {tiles[0]?.camRef ? (
                <div className="relative h-full w-full">
                  <VideoTrack trackRef={tiles[0].camRef} className="h-full w-full object-cover" />
                  <div className="absolute bottom-20 left-6 rounded-full bg-black/60 px-3 py-1 text-[12px] font-medium text-white backdrop-blur">
                    {tiles[0].name} {tiles[0].isYou && "(you)"}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center animate-in fade-in zoom-in-95 duration-200">
                  <div className="relative">
                    <Avatar className="h-28 w-28 border-2 border-white/10 shadow-2xl">
                      <AvatarFallback className="bg-[#1c2430] text-white text-3xl font-semibold">
                        {nameInitials(tiles[0]?.name || "User")}
                      </AvatarFallback>
                    </Avatar>
                    {raisedHands[tiles[0]?.identity || "me"] && (
                      <span className="absolute -top-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 shadow-md text-base">
                        ✋
                      </span>
                    )}
                  </div>
                  <p className="mt-4 text-[16px] font-medium text-white/95">
                    {tiles[0]?.name || "Waiting for others"}
                  </p>
                </div>
              )}
            </div>
          ) : (
            /* Multi-Participant Grid View */
            <div
              className="grid h-full w-full content-center gap-3 p-4 pb-24 overflow-y-auto"
              style={{
                gridTemplateColumns: `repeat(${tiles.length <= 4 ? 2 : tiles.length <= 9 ? 3 : 4}, minmax(0, 1fr))`,
                gridAutoRows: "minmax(160px, 1fr)",
              }}
            >
              {tiles.map((t) => (
                <SoloOrTileCard
                  key={t.identity}
                  tile={t}
                  speaking={speaker === t.identity}
                  raised={!!raisedHands[t.identity]}
                  isSolo={false}
                />
              ))}
            </div>
          )}
        </div>

        {/* BOTTOM-LEFT USER PILL (Over meeting screen, matching screenshot) */}
        <div className="absolute bottom-6 left-6 z-20 pointer-events-auto hidden sm:flex items-center gap-2 rounded-full border border-white/10 bg-[#141b24]/85 px-3 py-1.5 backdrop-blur-md shadow-lg text-[12px] text-white">
          {isMicrophoneEnabled ? (
            <Mic className="h-3.5 w-3.5 text-success" />
          ) : (
            <MicOff className="h-3.5 w-3.5 text-destructive" />
          )}
          <span className="font-medium truncate max-w-[130px]">
            {localParticipant?.name || "You"}
          </span>
          <span className="text-[10px] text-white/50">(you)</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="p-0.5 rounded hover:bg-white/10 text-white/50 hover:text-white transition-colors">
                <MoreVertical className="h-3 w-3" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-48 bg-card text-card-foreground border-border/80 shadow-2xl">
              <DropdownMenuItem onClick={() => setSettingsOpen(true)}>
                <Settings2 className="mr-2 h-3.5 w-3.5" /> Audio & Video settings
              </DropdownMenuItem>
              <DropdownMenuItem onClick={toggleMic}>
                {isMicrophoneEnabled ? <MicOff className="mr-2 h-3.5 w-3.5" /> : <Mic className="mr-2 h-3.5 w-3.5" />}
                {isMicrophoneEnabled ? "Mute" : "Unmute"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={toggleCamera}>
                {isCameraEnabled ? <VideoOff className="mr-2 h-3.5 w-3.5" /> : <Video className="mr-2 h-3.5 w-3.5" />}
                {isCameraEnabled ? "Stop video" : "Start video"}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* FLOATING MEDIA CONTROLS DOCK (Overlapping on meeting screen, matching screenshot) */}
        <TooltipProvider delayDuration={200}>
          <div
            className={cn(
              "absolute bottom-6 left-1/2 -translate-x-1/2 z-30 pointer-events-auto transition-all duration-300",
              !barVisible && !pinned && "translate-y-24 opacity-0 pointer-events-none",
            )}
          >
            <div className="flex items-center gap-2 rounded-full border border-white/10 bg-[#161c24]/90 p-1.5 shadow-2xl backdrop-blur-xl">
              {/* Mic Split Button with Dropdown Chevron */}
              <div className="flex items-center rounded-full bg-[#252d3a] border border-white/5 p-0.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={toggleMic}
                      className={cn(
                        "flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                        isMicrophoneEnabled ? "text-white hover:bg-white/10" : "bg-[#ea4335] text-white",
                      )}
                    >
                      {isMicrophoneEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top">{isMicrophoneEnabled ? "Mute mic" : "Unmute mic"}</TooltipContent>
                </Tooltip>
                <QuickMicPopover room={room} onOpenSettings={() => setSettingsOpen(true)}>
                  <button
                    type="button"
                    className="flex h-9 w-5 items-center justify-center rounded-r-full text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                    title="Microphone choices & presets"
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </QuickMicPopover>
              </div>

              {/* Camera Button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggleCamera}
                    className={cn(
                      "flex h-10 w-10 items-center justify-center rounded-full transition-colors",
                      isCameraEnabled ? "bg-[#252d3a] text-white hover:bg-[#313b4c]" : "bg-[#ea4335] text-white hover:bg-[#d9382b]",
                    )}
                  >
                    {isCameraEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{isCameraEnabled ? "Stop camera" : "Start camera"}</TooltipContent>
              </Tooltip>

              {/* Screen Share Button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggleScreenShare}
                    className={cn(
                      "flex h-10 w-10 items-center justify-center rounded-full transition-all",
                      isScreenShareEnabled
                        ? "bg-sky-500 text-white shadow-lg ring-2 ring-sky-400/50 hover:bg-sky-600"
                        : "bg-[#252d3a] text-white hover:bg-[#313b4c]",
                    )}
                  >
                    <ScreenShare className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{isScreenShareEnabled ? "Stop sharing screen" : "Share screen"}</TooltipContent>
              </Tooltip>

              {/* 1-Click Meeting Record Button */}
              {isHost && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={toggleRecording}
                      className={cn(
                        "flex h-10 items-center justify-center rounded-full transition-all",
                        isRecording
                          ? "bg-destructive text-white shadow-lg animate-pulse hover:bg-destructive/90 px-3 min-w-[76px]"
                          : "w-10 bg-[#252d3a] text-white hover:bg-[#313b4c]",
                      )}
                      title={isRecording ? "Stop recording" : "Record meeting"}
                    >
                      {isRecording ? (
                        <span className="flex items-center gap-1.5 text-[11px] font-mono font-bold">
                          <Square className="h-3 w-3 fill-current" />
                          {recDuration}
                        </span>
                      ) : (
                        <Circle className="h-4 w-4 text-destructive fill-current" />
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {isRecording ? `Stop recording (${recDuration})` : "Record meeting (1-click auto)"}
                  </TooltipContent>
                </Tooltip>
              )}

              {/* More Menu (Three dots ⋮) */}
              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="flex h-10 w-10 items-center justify-center rounded-full bg-[#252d3a] text-white hover:bg-[#313b4c] transition-colors"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent side="top">Meeting settings & more</TooltipContent>
                </Tooltip>
                <DropdownMenuContent side="top" align="center" className="w-56 bg-card text-card-foreground border-border/80 shadow-2xl p-1.5 space-y-1">
                  <DropdownMenuItem onClick={() => setSettingsOpen(true)}>
                    <Settings2 className="mr-2 h-4 w-4 text-primary" /> Meeting settings
                  </DropdownMenuItem>
                  {isHost && (
                    <DropdownMenuItem onClick={toggleRecording}>
                      {isRecording ? <Square className="mr-2 h-4 w-4 text-destructive fill-current" /> : <Circle className="mr-2 h-4 w-4 text-destructive fill-current" />}
                      {isRecording ? `Stop recording (${recDuration})` : "Record meeting"}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={copyInviteLink}>
                    <LinkIcon className="mr-2 h-4 w-4" /> Copy guest link
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={clearMeetingChat}>
                    <Trash2 className="mr-2 h-4 w-4 text-destructive" /> Clear chat
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              {/* Raise Hand Button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggleHand}
                    className={cn(
                      "flex h-10 w-10 items-center justify-center rounded-full transition-colors",
                      handRaised ? "bg-amber-500/25 text-amber-400 border border-amber-500/40" : "bg-[#252d3a] text-white hover:bg-[#313b4c]",
                    )}
                  >
                    <Hand className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{handRaised ? "Lower hand" : "Raise hand"}</TooltipContent>
              </Tooltip>

              {/* People Button with Count */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setPanel(panel === "people" ? "none" : "people")}
                    className={cn(
                      "relative flex h-10 w-10 items-center justify-center rounded-full transition-colors",
                      panel === "people" ? "bg-primary text-primary-foreground" : "bg-[#252d3a] text-white hover:bg-[#313b4c]",
                    )}
                  >
                    <Users className="h-4 w-4" />
                    <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#121820] border border-white/20 px-1 text-[9px] font-bold text-white">
                      {participants.length}
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">People ({participants.length})</TooltipContent>
              </Tooltip>

              {/* Chat Button (shows in dock if panel is closed) */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setPanel(panel === "chat" ? "none" : "chat")}
                    className={cn(
                      "relative flex h-10 w-10 items-center justify-center rounded-full transition-colors",
                      panel === "chat" ? "bg-primary text-primary-foreground" : "bg-[#252d3a] text-white hover:bg-[#313b4c]",
                    )}
                  >
                    <MessageSquare className="h-4 w-4" />
                    {panel !== "chat" && unreadChat > 0 && (
                      <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-bold text-white">
                        {unreadChat}
                      </span>
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">Chat</TooltipContent>
              </Tooltip>

              {/* Leave Button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onLeave}
                    className="flex h-10 w-12 items-center justify-center rounded-full bg-[#ea4335] text-white hover:bg-[#d9382b] transition-transform hover:scale-105 shadow-lg ml-0.5"
                    aria-label="Leave meeting"
                  >
                    <PhoneOff className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">Leave meeting</TooltipContent>
              </Tooltip>
            </div>
          </div>
        </TooltipProvider>
      </div>

      {/* RIGHT SIDEBAR (Chat & People Panels, matching screenshot layout) */}
      {panel !== "none" && (
        <aside className="relative z-40 flex h-full w-[340px] shrink-0 flex-col border-l border-white/10 bg-[#0d1217] text-white shadow-2xl animate-in slide-in-from-right-4 duration-200">
          {/* Header Tabs with active blue underline */}
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-4">
            <div className="flex items-center gap-6 h-full">
              <button
                type="button"
                onClick={() => setPanel("chat")}
                className={cn(
                  "relative flex items-center gap-1.5 h-full text-[13px] font-medium transition-colors",
                  panel === "chat"
                    ? "text-sky-400 font-semibold after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-sky-400"
                    : "text-white/60 hover:text-white",
                )}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Chat
                {unreadChat > 0 && panel !== "chat" && (
                  <span className="ml-1 rounded-full bg-destructive px-1.5 py-0.2 text-[10px] font-bold text-white">
                    {unreadChat}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setPanel("people")}
                className={cn(
                  "relative flex items-center gap-1.5 h-full text-[13px] font-medium transition-colors",
                  panel === "people"
                    ? "text-sky-400 font-semibold after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-sky-400"
                    : "text-white/60 hover:text-white",
                )}
              >
                <Users className="h-3.5 w-3.5" />
                People ({participants.length})
              </button>
            </div>

            <button
              type="button"
              onClick={() => setPanel("none")}
              className="flex h-7 w-7 items-center justify-center rounded-full text-white/50 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* CHAT TAB CONTENT */}
          {panel === "chat" ? (
            <div className="flex flex-col h-full min-h-0">
              {/* Search Bar matching screenshot */}
              <div className="flex items-center gap-2 px-3 pt-3 pb-2 border-b border-white/5">
                <div className="relative flex-1">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/40" />
                  <Input
                    className="h-8 pl-8 pr-2.5 bg-[#161c24] border-white/10 text-[12px] text-white placeholder:text-white/40 rounded-lg"
                    placeholder="Search messages…"
                    value={chatSearch}
                    onChange={(e) => setChatSearch(e.target.value)}
                  />
                  {chatSearch && (
                    <button
                      onClick={() => setChatSearch("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-white/40 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className="h-8 w-8 flex items-center justify-center rounded-lg text-white/50 hover:text-white hover:bg-white/10">
                      <MoreVertical className="h-4 w-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="bottom" align="end" className="w-40 bg-card text-card-foreground border-border/80">
                    <DropdownMenuItem onClick={clearMeetingChat}>
                      <Trash2 className="mr-2 h-3.5 w-3.5 text-destructive" /> Clear chat
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              {/* Date divider: Today */}
              <div className="flex items-center justify-center my-2">
                <span className="text-[10px] font-medium text-white/40 uppercase tracking-wider">
                  Today
                </span>
              </div>

              {/* Message Thread matching screenshot */}
              <ScrollArea className="flex-1 min-h-0 px-3 py-1">
                <div className="space-y-3.5 pb-2">
                  {filteredChat.length === 0 && (
                    <div className="pt-12 text-center text-[12px] text-white/40">
                      <MessageSquare className="h-8 w-8 mx-auto mb-2 opacity-30" />
                      {chatSearch ? "No messages match your search." : "No messages yet. Say hello to everyone!"}
                    </div>
                  )}

                  {filteredChat.map((msg) => (
                    <div key={msg.id} className={cn("flex flex-col group", msg.mine ? "items-end" : "items-start")}>
                      {msg.mine ? (
                        /* Self Message (Right-aligned, Blue Bubble) */
                        <div className="flex flex-col items-end max-w-[85%]">
                          <span className="text-[9px] text-white/40 font-mono mb-0.5 pr-1">
                            {new Date(msg.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </span>
                          <div className="rounded-2xl rounded-tr-xs bg-sky-600 px-3.5 py-2 text-[13px] leading-relaxed text-white shadow-sm">
                            <span className="whitespace-pre-wrap break-words">{msg.text}</span>
                          </div>
                          <span className="text-[9px] text-white/40 mt-0.5 pr-1 flex items-center gap-1">
                            <Check className="h-2.5 w-2.5 text-sky-400" /> Seen
                          </span>
                        </div>
                      ) : (
                        /* Peer Message (Left-aligned, Avatar + Name + Dark Bubble) */
                        <div className="flex items-start gap-2 max-w-[88%]">
                          <Avatar className="h-7 w-7 shrink-0 mt-0.5">
                            <AvatarFallback className={cn("text-[10px] font-semibold", getAvatarColor(msg.name))}>
                              {nameInitials(msg.name)}
                            </AvatarFallback>
                          </Avatar>
                          <div className="flex flex-col min-w-0">
                            <div className="flex items-baseline gap-2 mb-0.5">
                              <span className="text-[11px] font-semibold text-white/90 truncate">{msg.name}</span>
                              <span className="text-[9px] text-white/40 font-mono">
                                {new Date(msg.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                              </span>
                            </div>
                            <div className="rounded-2xl rounded-tl-xs bg-[#1a222d] border border-white/5 px-3.5 py-2 text-[13px] leading-relaxed text-white/90 shadow-sm">
                              <span className="whitespace-pre-wrap break-words">{msg.text}</span>
                            </div>

                            {/* Reactions row */}
                            <div className="flex items-center gap-1 mt-1">
                              {msg.reactions && Object.entries(msg.reactions).map(([emoji, count]) => (
                                <button
                                  key={emoji}
                                  onClick={() => addReaction(msg.id, emoji)}
                                  className="flex items-center gap-1 rounded-full border border-white/10 bg-[#161c24] px-2 py-0.5 text-[11px] text-white/80 hover:bg-white/10 transition-colors"
                                >
                                  <span>{emoji}</span>
                                  <span className="text-[9px] text-white/60">{count}</span>
                                </button>
                              ))}
                              {/* Quick reaction trigger */}
                              <Popover>
                                <PopoverTrigger asChild>
                                  <button className="opacity-0 group-hover:opacity-100 p-1 text-white/40 hover:text-white transition-opacity text-[11px]">
                                    +😊
                                  </button>
                                </PopoverTrigger>
                                <PopoverContent side="top" className="w-auto p-1 bg-[#161c24] border-white/10 flex gap-1">
                                  {["👍", "❤️", "🎉", "😂", "🚀", "🔥"].map((emoji) => (
                                    <button
                                      key={emoji}
                                      onClick={() => addReaction(msg.id, emoji)}
                                      className="p-1 hover:bg-white/10 rounded text-sm"
                                    >
                                      {emoji}
                                    </button>
                                  ))}
                                </PopoverContent>
                              </Popover>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </ScrollArea>

              {/* Bottom Message Input Bar matching screenshot */}
              <div className="shrink-0 p-3 border-t border-white/10 bg-[#0d1217]">
                <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#161c24] px-2 py-1">
                  <Input
                    className="h-8 flex-1 bg-transparent border-none text-[12px] text-white placeholder:text-white/40 focus-visible:ring-0 focus-visible:ring-offset-0 px-2"
                    placeholder="Type a message…"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && sendChat()}
                  />

                  {/* Emoji Quick Picker */}
                  <Popover>
                    <PopoverTrigger asChild>
                      <button className="p-1 text-white/40 hover:text-white/80 transition-colors" title="Emoji">
                        <Smile className="h-4 w-4" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent side="top" align="end" className="w-auto p-2 bg-[#161c24] border-white/10 flex gap-1.5 shadow-xl">
                      {["👍", "❤️", "🎉", "😂", "🚀", "🔥", "👏", "🙌"].map((e) => (
                        <button
                          key={e}
                          onClick={() => sendChat(draft ? `${draft} ${e}` : e)}
                          className="p-1.5 hover:bg-white/10 rounded text-base transition-transform hover:scale-125"
                        >
                          {e}
                        </button>
                      ))}
                    </PopoverContent>
                  </Popover>

                  {/* File Attachment / Quick link */}
                  <button
                    onClick={copyInviteLink}
                    className="p-1 text-white/40 hover:text-white/80 transition-colors"
                    title="Copy invite link to chat"
                  >
                    <Paperclip className="h-4 w-4" />
                  </button>

                  {/* Circular Send Button */}
                  <button
                    onClick={() => sendChat()}
                    disabled={!draft.trim()}
                    className={cn(
                      "flex h-7 w-7 items-center justify-center rounded-full transition-all",
                      draft.trim() ? "bg-sky-500 text-white hover:bg-sky-400 shadow-md" : "bg-white/10 text-white/30 cursor-not-allowed",
                    )}
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* PEOPLE TAB CONTENT */
            <div className="flex flex-col h-full min-h-0">
              <ScrollArea className="flex-1 min-h-0 p-3">
                {/* Guest Join Requests (Host Only) */}
                {isHost && knocks.length > 0 && (
                  <div className="mb-3 space-y-1.5">
                    <p className="px-2 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                      Asking to join ({knocks.length})
                    </p>
                    {knocks.map((k) => (
                      <div key={k.id} className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 shadow-sm">
                        <div className="mb-2 flex items-center gap-2">
                          <Avatar className="h-6 w-6">
                            <AvatarFallback className="bg-amber-500/20 text-[9px] text-amber-400 font-semibold">
                              {nameInitials(k.name)}
                            </AvatarFallback>
                          </Avatar>
                          <span className="truncate text-[12px] font-medium text-white">{k.name}</span>
                          <DoorOpen className="ml-auto h-3.5 w-3.5 shrink-0 text-amber-400" />
                        </div>
                        <div className="flex gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 flex-1 text-[10px] border-white/15 bg-transparent text-white/80 hover:bg-white/10"
                            onClick={() => decideKnock(k.id, "denied")}
                          >
                            Deny
                          </Button>
                          <Button
                            size="sm"
                            className="h-6 flex-1 bg-emerald-600 text-[10px] text-white hover:bg-emerald-500"
                            onClick={() => decideKnock(k.id, "admitted")}
                          >
                            Admit
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/40">
                  In call ({participants.length})
                </p>
                <div className="space-y-1">
                  {participants.map((p) => (
                    <div
                      key={p.identity}
                      className="flex items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-white/5 transition-colors"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar className="h-7 w-7">
                          <AvatarFallback className={cn("text-[10px] font-semibold", getAvatarColor(p.name || p.identity))}>
                            {nameInitials(p.name || p.identity)}
                          </AvatarFallback>
                        </Avatar>
                        <span className="truncate text-[12px] text-white/95 font-medium">{p.name || p.identity}</span>
                        {p.identity === localParticipant?.identity && (
                          <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.2 text-[9px] uppercase tracking-wide text-white/60 font-medium">
                            you
                          </span>
                        )}
                        {raisedHands[p.identity] && (
                          <span className="text-xs" title="Hand raised">✋</span>
                        )}
                        {speaker === p.identity && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {p.isMicrophoneEnabled ? (
                          <Mic className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <MicOff className="h-3.5 w-3.5 text-white/30" />
                        )}
                        {p.isCameraEnabled ? (
                          <Video className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <VideoOff className="h-3.5 w-3.5 text-white/30" />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>

              {isHost && (
                <div className="shrink-0 space-y-1.5 border-t border-white/10 p-3 bg-[#0d1217]">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 w-full gap-1.5 text-[11px] border-white/15 bg-[#161c24] text-white hover:bg-white/10"
                    onClick={() => setInviteOpen(true)}
                  >
                    <Users className="h-3.5 w-3.5" /> Call someone inside MarKom
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-full gap-1.5 text-[11px] text-white/60 hover:text-white hover:bg-white/10"
                    onClick={copyInviteLink}
                  >
                    <LinkIcon className="h-3.5 w-3.5" /> Copy guest link
                  </Button>
                </div>
              )}
            </div>
          )}
        </aside>
      )}

      {/* Comprehensive Microsoft Teams-Style Meeting Settings Modal */}
      <AudioDeviceSettingsModal
        room={room}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onRecordingSettingsChanged={(next) => {
          setRecSettings(next);
          recorderRef.current?.updateSettings(next);
        }}
        onMeetingOptionsChanged={(opts) => {
          setMeetingOpts(opts);
        }}
        isHost={isHost}
      />

      {/* Internal Employee Call Invite Dialog */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-sm bg-[#161c24] text-white border-white/10 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="text-[14px] font-semibold text-white">Ring an employee into this meeting</DialogTitle>
          </DialogHeader>
          <p className="text-[11px] text-white/60">
            They'll receive an incoming call ringtone. For external guests, copy the guest link instead.
          </p>
          <InviteList onPick={(uid) => { invitePerson(uid); setInviteOpen(false); }} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---------- Participant Tile Card Component ---------- */

function SoloOrTileCard({
  tile,
  speaking,
  raised,
  isSolo,
  className,
}: {
  tile: { identity: string; name: string; camRef: TrackReference | null; isYou: boolean };
  speaking: boolean;
  raised: boolean;
  isSolo: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative min-h-0 overflow-hidden rounded-xl transition-all duration-200 border border-white/10 bg-[#141b24] shadow-md",
        speaking ? "ring-2 ring-emerald-500 ring-offset-2 ring-offset-[#0a0e14]" : "",
        className,
      )}
    >
      {tile.camRef ? (
        <VideoTrack trackRef={tile.camRef} className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#141b24]">
          <Avatar className="h-16 w-16 border border-white/10 shadow-lg">
            <AvatarFallback className={cn("text-lg font-semibold", getAvatarColor(tile.name))}>
              {nameInitials(tile.name)}
            </AvatarFallback>
          </Avatar>
        </div>
      )}

      {/* Hand Raised Badge */}
      {raised && (
        <span className="absolute top-2.5 right-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-amber-500/90 shadow-md text-sm backdrop-blur">
          ✋
        </span>
      )}

      {/* Bottom Name Badge */}
      <div className="absolute bottom-2.5 left-2.5 flex max-w-[calc(100%-20px)] items-center gap-1.5 rounded-full border border-white/10 bg-black/60 px-2.5 py-0.5 backdrop-blur-md shadow-sm">
        <span className="truncate text-[11px] font-medium text-white">{tile.name}</span>
        {tile.isYou && (
          <span className="shrink-0 text-[9px] uppercase tracking-wider text-white/50 font-semibold">
            you
          </span>
        )}
        {!tile.camRef && <VideoOff className="h-3 w-3 shrink-0 text-white/50" />}
      </div>
    </div>
  );
}

/* ---------- Internal Invite List Component ---------- */

function InviteList({ onPick }: { onPick: (uid: string) => void }) {
  const { people } = useDirectory();
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const list = (people || []).filter(
    (p: any) =>
      p.user_id &&
      p.user_id !== user?.id &&
      (!needle || (p.full_name || "").toLowerCase().includes(needle) || (p.email || "").toLowerCase().includes(needle)),
  );

  return (
    <div className="space-y-2 pt-1">
      <Input
        className="h-8 text-[12px] border-white/15 bg-black/40 text-white"
        placeholder="Search employees…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
      />
      <ScrollArea className="max-h-56">
        <div className="space-y-1">
          {list.map((p: any) => (
            <button
              key={p.user_id}
              type="button"
              onClick={() => onPick(p.user_id)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-white/10 text-white transition-colors"
            >
              <Avatar className="h-6 w-6">
                <AvatarFallback className="text-[9px] font-medium bg-primary/20 text-primary">
                  {nameInitials(p.full_name || "")}
                </AvatarFallback>
              </Avatar>
              <span className="truncate font-medium">{p.full_name}</span>
              {p.designation && <span className="ml-auto shrink-0 text-[10px] text-white/50">{p.designation}</span>}
            </button>
          ))}
          {needle && list.length === 0 && (
            <p className="py-4 text-center text-[11px] text-white/40">No employees match “{q}”.</p>
          )}
          {!needle && list.length === 0 && (
            <p className="py-4 text-center text-[11px] text-white/40">No employees found.</p>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

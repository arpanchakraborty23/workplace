import { useEffect, useMemo, useRef, useState } from "react";
import {
  useTracks,
  useParticipants,
  useLocalParticipant,
  useTrackToggle,
  useRoomContext,
  useIsRecording,
  VideoTrack,
  AudioTrack,
} from "@livekit/components-react";
import type { TrackReference } from "@livekit/components-react";
import { playMeetingAdminTone } from "@/hooks/use-notification-sound";
import { Track, RoomEvent, VideoQuality } from "livekit-client";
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
  Pin,
  Send,
  Link as LinkIcon,
  Settings2 as _Settings2,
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
  Info,
  UserPlus,
  PhoneCall,
  LayoutGrid,
  Columns,
  Focus,
  Sparkles,
  Ban,
  Eye,
  Image as ImageIcon,
  Sliders,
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
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, initials as nameInitials } from "@/hooks/use-workplace";
import { toast } from "sonner";
import {
  AudioDeviceSettingsModal,
  QuickMicPopover,
  loadSavedAudioSettings,
  loadSavedMeetingOptions,
  saveMeetingOptions,
  applyAudioSettingsToRoom,
  loadSavedDataSaver,
  fetchDataSaver,
  type AudioSettingsState,
  type MeetingOptionsState,
} from "./AudioDeviceSettings";
// Virtual background processor is dynamically imported from '@livekit/track-processors' to avoid bundling WASM when unused
import {
  VirtualBackgroundModal,
  type VirtualBackgroundConfig,
  loadSavedVirtualBackground,
  saveVirtualBackground,
  PRESET_BACKGROUNDS,
} from "./VirtualBackgroundModal";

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

  // Decode URL-encoded room name for display (e.g. call%3A -> call:)
  let decoded = roomName;
  try { decoded = decodeURIComponent(roomName); } catch {}

  if (decoded && !isIdLike(decoded)) {
    return decoded.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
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
  "bg-[#3c4043] text-white",
  "bg-[#1a73e8] text-white",
  "bg-[#188038] text-white",
  "bg-[#e37400] text-white",
  "bg-[#a142f4] text-white",
  "bg-[#12b5cb] text-white",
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
  const { localParticipant } = useLocalParticipant();
  const micToggle = useTrackToggle({ source: Track.Source.Microphone });
  const camToggle = useTrackToggle({ source: Track.Source.Camera });
  const screenToggle = useTrackToggle({ source: Track.Source.ScreenShare });

  const isMicrophoneEnabled = micToggle.enabled;
  const isCameraEnabled = camToggle.enabled;
  const isScreenShareEnabled = screenToggle.enabled;
  const micTracks = useTracks([Track.Source.Microphone], { onlySubscribed: true });
  const cameraTracks = useTracks([Track.Source.Camera], { onlySubscribed: false });
  const screenTracks = useTracks([Track.Source.ScreenShare], { onlySubscribed: false });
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
        await fetch(`${API_URL}/api/meetings/by-link/${encodeURIComponent(roomName)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
          body: JSON.stringify({ title: next }),
        });
      }
    } catch {}

    toast.success("Meeting title updated");
  };

  // ---- Real-time Clock & Call Duration (Google Meet Top & Bottom Bar) ----
  const [clockTime, setClockTime] = useState(() =>
    new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  );
  useEffect(() => {
    const timer = setInterval(() => {
      setClockTime(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    const iv = setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => clearInterval(iv);
  }, []);

  const callDuration = useMemo(() => {
    const m = Math.floor(elapsedSeconds / 60);
    const s = elapsedSeconds % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }, [elapsedSeconds]);

  // ---- Panels & Modals ----
  const [panel, setPanel] = useState<"none" | "chat" | "people" | "info">("none");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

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

  // ---- Layout Modes: grid | spotlight | sidebar ----
  const [layoutMode, setLayoutMode] = useState<"grid" | "spotlight" | "sidebar">(() => {
    try {
      return (localStorage.getItem("mk_meeting_layout") as any) || "grid";
    } catch {
      return "grid";
    }
  });
  const [layoutModalOpen, setLayoutModalOpen] = useState(false);
  const [pinnedIdentity, setPinnedIdentity] = useState<string | null>(null);

  // ---- Virtual Background State (real segmentation via LiveKit BackgroundProcessor) ----
  const [virtualBg, setVirtualBg] = useState<VirtualBackgroundConfig>(loadSavedVirtualBackground);
  const [bgModalOpen, setBgModalOpen] = useState(false);
  const bgProcessorRef = useRef<any>(null);
  const bgProcessorReadyRef = useRef(false);
  const [meetingOpts, setMeetingOpts] = useState<MeetingOptionsState>(loadSavedMeetingOptions);
  const [dataSaver, setDataSaver] = useState<boolean>(() => loadSavedDataSaver());
  const [presentationFit, setPresentationFit] = useState<"contain" | "cover">("contain");

  // Apply saved audio DSP settings (Noise Cancellation, echo, AGC) when connected to room or when mic toggles
  useEffect(() => {
    if (room && isMicrophoneEnabled) {
      void applyAudioSettingsToRoom(room, loadSavedAudioSettings());
    }
  }, [room, isMicrophoneEnabled]);

  // Sync Data Saver from backend (service-isolated) with localStorage fallback
  useEffect(() => {
    void fetchDataSaver().then((remote) => {
      if (remote !== null) {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        setDataSaver((prev) => {
          if (prev !== remote) {
            try { localStorage.setItem("mk_data_saver", String(remote)); } catch {}
            return remote;
          }
          return prev;
        });
      }
    });
  }, []);

  // Apply Data Saver to LiveKit: cap remote video quality to LOW / restore HIGH
  useEffect(() => {
    if (!room) return;
    const quality = dataSaver ? VideoQuality.LOW : VideoQuality.HIGH;
    try {
      room.remoteParticipants.forEach((p) => {
        p.videoTrackPublications.forEach((pub) => {
          const anyPub = pub as unknown as { setVideoQuality?: (q: VideoQuality) => void };
          if (typeof anyPub.setVideoQuality === "function") {
            anyPub.setVideoQuality(quality);
          }
        });
      });
    } catch {}
  }, [room, dataSaver]);

  // Keep future TrackSubscribed publications at Data Saver quality
  useEffect(() => {
    if (!room) return;
    const onSub = (_track: unknown, pub: unknown) => {
      try {
        const anyPub = pub as unknown as { setVideoQuality?: (q: VideoQuality) => void };
        if (typeof anyPub.setVideoQuality === "function") {
          anyPub.setVideoQuality(dataSaver ? VideoQuality.LOW : VideoQuality.HIGH);
        }
      } catch {}
    };
    room.on(RoomEvent.TrackSubscribed, onSub as unknown as () => void);
    return () => { room.off(RoomEvent.TrackSubscribed, onSub as unknown as () => void); };
  }, [room, dataSaver]);

  // ---- Virtual Background: replace background via LiveKit segmentation (not CSS mix) ----
  useEffect(() => {
    if (!room) return;
    const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const track: any = (pub as any)?.track;
    if (!track) return;
    // When camera is off, the publication/track is muted/recreated on next toggle — effect re-runs via isCameraEnabled
    if (!isCameraEnabled && virtualBg.type !== "none") {
      // still apply so next camera-on inherits processor; don't return early
    }
    let cancelled = false;
    const apply = async () => {
      try {
        const mod: any = await import("@livekit/track-processors");
        const BackgroundProcessor = mod.BackgroundProcessor || mod.default?.BackgroundProcessor;
        const supportsBackgroundProcessors = mod.supportsBackgroundProcessors || mod.default?.supportsBackgroundProcessors;
        if (typeof supportsBackgroundProcessors === "function" && !supportsBackgroundProcessors()) {
          if (virtualBg.type !== "none") toast.error("This browser does not support virtual background (needs WebGL2 / WASM)");
          return;
        }
        if (!BackgroundProcessor) return;
        if (!bgProcessorRef.current) {
          try {
            const proc = BackgroundProcessor({ mode: "disabled" } as any);
            bgProcessorRef.current = proc;
            await track.setProcessor(proc);
            bgProcessorReadyRef.current = true;
          } catch (e) {
            console.warn("Failed to init BackgroundProcessor", e);
            return;
          }
        }
        const proc = bgProcessorRef.current;
        if (!proc || cancelled) return;
        if (virtualBg.type === "none") {
          await proc.switchTo({ mode: "disabled" } as any);
        } else if (virtualBg.type === "blur-slight") {
          await proc.switchTo({ mode: "background-blur", blurRadius: 8 } as any);
        } else if (virtualBg.type === "blur-heavy") {
          await proc.switchTo({ mode: "background-blur", blurRadius: 20 } as any);
        } else if ((virtualBg.type === "preset" || virtualBg.type === "custom") && virtualBg.url) {
          await proc.switchTo({ mode: "virtual-background", imagePath: virtualBg.url } as any);
        }
      } catch (e) {
        console.warn("BackgroundProcessor failed", e);
        // Do not spam user on every switch — only for virtual-background attempts
        if (virtualBg.type === "preset" || virtualBg.type === "custom") {
          toast.error("Could not apply virtual background — image may block CORS");
        }
      }
    };
    void apply();
    return () => { cancelled = true; };
  }, [room, virtualBg, isCameraEnabled]);

  useEffect(() => {
    return () => {
      // Cleanup processor on unmount / leave
      try {
        const pub: any = room?.localParticipant?.getTrackPublication(Track.Source.Camera)?.track;
        if (pub && bgProcessorRef.current) {
          void pub.stopProcessor?.();
        }
      } catch {}
      bgProcessorRef.current = null;
      bgProcessorReadyRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Server-Side Egress Recording ----
  const livekitIsRecording = useIsRecording();
  const [localIsRecording, setLocalIsRecording] = useState(false);
  const isRecording = livekitIsRecording || localIsRecording;
  
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [egressId, setEgressId] = useState<string | null>(null);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Sync local override when livekit state catches up
  useEffect(() => {
    if (livekitIsRecording) setLocalIsRecording(true);
  }, [livekitIsRecording]);

  useEffect(() => {
    if (isRecording) {
      setRecordingSeconds(0);
      recTimerRef.current = setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } else {
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      setRecordingSeconds(0);
    }
    return () => {
      if (recTimerRef.current) clearInterval(recTimerRef.current);
    };
  }, [isRecording]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (recTimerRef.current) clearInterval(recTimerRef.current);
    };
  }, []);

  const recDuration = useMemo(() => {
    const m = Math.floor(recordingSeconds / 60);
    const s = recordingSeconds % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }, [recordingSeconds]);

  // Switch layout and synchronize with active LiveKit composite egress recording
  const updateLayout = async (newMode: "grid" | "spotlight" | "sidebar") => {
    setLayoutMode(newMode);
    try {
      localStorage.setItem("mk_meeting_layout", newMode);
    } catch {}
    toast.success(`Meeting layout switched to ${newMode.toUpperCase()}`);

    // If recording is active, update the server-side egress composite template on the fly
    if (isRecording && egressId) {
      const t = localStorage.getItem("mk_token");
      if (t) {
        try {
          const lkLayout =
            newMode === "spotlight" ? "single-speaker" : newMode === "sidebar" ? "speaker" : "grid";
          await fetch(`${API_URL}/api/livekit/recording/layout`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
            body: JSON.stringify({ egress_id: egressId, layout: lkLayout }),
          });
          toast.info(`Cloud recording layout synced to ${lkLayout}`);
        } catch (err) {
          console.warn("Could not update recording layout:", err);
        }
      }
    }
  };

  const toggleRecording = async () => {
    const t = localStorage.getItem("mk_token");
    if (!t) return toast.error("Not authenticated");

    if (isRecording) {
      // STOP recording
      try {
        const r = await fetch(`${API_URL}/api/livekit/recording/stop`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
          body: JSON.stringify({ egress_id: egressId || "", room_name: roomName }),
        });
        if (r.ok) {
          const data = await r.json();
          if (data.url || data.stored_path) {
            toast.success("Recording saved — find it in Dashboard: Meetings → Recordings and Files → Videos", {
              duration: 6000,
              description: data.stored_path || data.url,
            });
            // Let dashboard History + Files pick it up: they poll / broadcast. Nudge via storage event.
            try { localStorage.setItem("mk_recordings_updated", String(Date.now())); } catch {}
          } else {
            toast.success("Recording stopped — finalizing in cloud (check Recordings tab in a few seconds)");
          }
        } else {
          toast.error("Failed to stop recording");
        }
      } catch {
        toast.error("Failed to stop recording");
      }
      setLocalIsRecording(false);
      setEgressId(null);
      playMeetingAdminTone();
    } else {
      // START recording via server-side composite egress using active layout
      setLocalIsRecording(true);
      try {
        const lkLayout =
          layoutMode === "spotlight" ? "single-speaker" : layoutMode === "sidebar" ? "speaker" : "grid";
        const r = await fetch(`${API_URL}/api/livekit/recording/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
          body: JSON.stringify({ room_name: roomName, layout: lkLayout }),
        });
        if (!r.ok) {
          setLocalIsRecording(false);
          const err = await r.json().catch(() => ({}));
          return toast.error(err.detail || "Failed to start recording");
        }
        const data = await r.json();
        setEgressId(data.egress_id);
        playMeetingAdminTone();
        toast.success(`Recording started (${lkLayout} layout) — saved to cloud`);
      } catch {
        setLocalIsRecording(false);
        toast.error("Failed to start recording");
      }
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
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Close emoji picker on click outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const picker = document.getElementById("chat-emoji-picker");
      const btn = (e.target as HTMLElement)?.closest("[title='Add emoji']");
      if (picker && !picker.contains(e.target as Node) && !btn) {
        picker.style.display = "none";
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    storeChat(roomName, chatMsgs);
  }, [chatMsgs, roomName]);

  useEffect(() => {
    if (!room) return;

    const onData = (payload: Uint8Array, participant?: any) => {
      try {
        const text = new TextDecoder().decode(payload);
        const data = JSON.parse(text);

        if (data?.type === "chat_msg" && data.text) {
          const newMsg: ChatMsg = {
            id: data.id || `${Date.now()}-${Math.random()}`,
            name: formatDisplayName(participant?.name || participant?.identity || "Colleague"),
            text: data.text,
            ts: data.ts || Date.now(),
            mine: false,
          };
          setChatMsgs((prev) => {
            if (prev.some((m) => m.id === newMsg.id)) return prev;
            return [...prev, newMsg];
          });
          if (panel !== "chat") {
            setUnreadChat((u) => u + 1);
          }
        } else if (data?.type === "chat_sync_req") {
          const current = chatMsgsRef.current;
          if (current.length > 0 && participant) {
            room.localParticipant.publishData(
              new TextEncoder().encode(JSON.stringify({ type: "chat_sync_res", messages: current })),
              { reliable: true, destinationIdentities: [participant.identity] },
            );
          }
        } else if (data?.type === "chat_sync_res" && Array.isArray(data.messages)) {
          setChatMsgs((prev) => {
            const existingIds = new Set(prev.map((m) => m.id));
            const merged = [...prev];
            data.messages.forEach((m: ChatMsg) => {
              if (!existingIds.has(m.id)) {
                merged.push({ ...m, mine: m.name === (localParticipant?.name || "You") });
              }
            });
            return merged.sort((a, b) => a.ts - b.ts);
          });
        } else if (data?.type === "chat_reaction" && data.msgId && data.emoji) {
          setChatMsgs((prev) =>
            prev.map((m) => {
              if (m.id !== data.msgId) return m;
              const reactions = { ...(m.reactions || {}) };
              reactions[data.emoji] = (reactions[data.emoji] || 0) + 1;
              return { ...m, reactions };
            }),
          );
        } else if (data?.type === "hand_toggle" && data.identity) {
          setRaisedHands((prev) => ({ ...prev, [data.identity]: !!data.raised }));
        } else if (data?.type === "meeting_title_update" && data.title) {
          setMeetingTitle(data.title);
          try { localStorage.setItem(`mk_meeting_title_${roomName}`, data.title); } catch {}
        } else if (data?.type === "meeting_options_update" && data.options) {
          // Host broadcasted options (whoCanShare etc.) — apply locally, host is source of truth
          setMeetingOpts((prev) => {
            const merged = { ...prev, ...data.options };
            try { saveMeetingOptions(merged); } catch {}
            return merged;
          });
          if (data.options.whoCanShare) {
            toast.info(
              data.options.whoCanShare === "host" ? "Host restricted screen sharing to host only" : "Anyone can share screen now",
            );
          }
        }
      } catch {}
    };

    room.on(RoomEvent.DataReceived, onData);
    try {
      room.localParticipant.publishData(
        new TextEncoder().encode(JSON.stringify({ type: "chat_sync_req" })),
        { reliable: true },
      );
    } catch {}

    return () => { room.off(RoomEvent.DataReceived, onData); };
  }, [room, panel, localParticipant, roomName]);

  useEffect(() => {
    if (panel === "chat") setUnreadChat(0);
  }, [panel]);

  const sendChat = (textOverride?: string) => {
    const textToSend = (textOverride !== undefined ? textOverride : draft).trim();
    if (!textToSend) return;
    const msgId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newMsg: ChatMsg = {
      id: msgId,
      name: formatDisplayName(localParticipant?.name || "You"),
      text: textToSend,
      ts: Date.now(),
      mine: true,
    };
    setChatMsgs((prev) => [...prev, newMsg]);
    if (textOverride === undefined) setDraft("");

    if (room) {
      try {
        room.localParticipant.publishData(
          new TextEncoder().encode(JSON.stringify({ type: "chat_msg", id: msgId, text: textToSend, ts: newMsg.ts })),
          { reliable: true },
        );
      } catch {}
    }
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

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const text = `[File: ${file.name}](${dataUrl})`;
      sendChat(text);
      toast.success(`File "${file.name}" shared in chat`);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  // ---- Guest lobby ----
  const [knocks, setKnocks] = useState<Knock[]>([]);
  const prevKnocksCount = useRef(0);
  const isHostRef = useRef(isHost);
  isHostRef.current = isHost;
  useEffect(() => {
    if (!isHostRef.current || !roomName) return;
    let alive = true;
    const poll = async () => {
      try {
        const r = await fetch(`${API_URL}/api/meetings/${encodeURIComponent(roomName)}/knocks`, { headers: authHeader() });
        if (r.ok && alive) {
          const list: Knock[] = await r.json();
          if (list.length > prevKnocksCount.current) {
            playMeetingAdminTone();
            const latest = list[list.length - 1];
            toast.info(`${latest.name} is waiting to join`, {
              duration: 15000,
              action: {
                label: "Admit",
                onClick: () => decideKnock(latest.id, "admitted"),
              },
            });
          }
          prevKnocksCount.current = list.length;
          setKnocks(list);
        }
      } catch {}
    };
    poll();
    const iv = setInterval(poll, 2000);
    return () => { alive = false; clearInterval(iv); };
  }, [roomName]);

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

  // ---- Media toggles ----
  const toggleMic = async () => {
    try {
      await micToggle.toggle();
    } catch (e: any) {
      toast.error(`Microphone failed — ${e?.message || "check browser permissions"}`);
    }
  };

  const toggleCamera = async () => {
    try {
      await camToggle.toggle();
    } catch (e: any) {
      toast.error(`Camera failed — ${e?.message || "check browser permissions"}`);
    }
  };

  const toggleScreenShare = async () => {
    // Default: anyone can share (meetingOpts.whoCanShare === "everyone").
    // If host restricted to host-only, block guests / non-hosts.
    if (meetingOpts.whoCanShare === "host" && !isHost) {
      toast.error("Screen sharing is restricted to the host");
      return;
    }
    try {
      await screenToggle.toggle();
    } catch (e: any) {
      if (e?.name !== "NotAllowedError" && !e?.message?.includes("Permission denied")) {
        toast.error(`Screen share failed — ${e?.message || "check permissions"}`);
      }
    }
  };

  const [ringingUserIds, setRingingUserIds] = useState<Record<string, boolean>>({});

  const invitePerson = async (userId: string, userName?: string) => {
    setRingingUserIds((prev) => ({ ...prev, [userId]: true }));
    try {
      const r = await fetch(`${API_URL}/api/calls/direct`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ callee_ids: [userId], title: meetingTitle, room_override: roomName }),
      });
      if (!r.ok) {
        const errJson = await r.json().catch(() => ({}));
        throw new Error(errJson.detail || "Failed to ring user");
      }
      toast.success(`Ringing ${userName || "employee"} into this meeting...`);
    } catch (e: any) {
      toast.error(e?.message || "Could not ring this person");
    } finally {
      setTimeout(() => {
        setRingingUserIds((prev) => {
          const copy = { ...prev };
          delete copy[userId];
          return copy;
        });
      }, 6000);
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

  const spotlightTile = useMemo(() => {
    if (pinnedIdentity) {
      const found = tiles.find((t) => t.identity === pinnedIdentity);
      if (found) return found;
    }
    if (speaker) {
      const found = tiles.find((t) => t.identity === speaker);
      if (found) return found;
    }
    return tiles[0] || null;
  }, [tiles, pinnedIdentity, speaker]);

  const otherSpotlightTiles = useMemo(() => {
    if (!spotlightTile) return [];
    return tiles.filter((t) => t.identity !== spotlightTile.identity);
  }, [tiles, spotlightTile]);

  // Filtered chat messages
  const filteredChat = useMemo(() => {
    if (!chatSearch.trim()) return chatMsgs;
    const s = chatSearch.toLowerCase();
    return chatMsgs.filter((m) => m.text.toLowerCase().includes(s) || m.name.toLowerCase().includes(s));
  }, [chatMsgs, chatSearch]);

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-background text-foreground font-sans select-none flex-col">
      {/* CSS Animation for Google Meet floating reactions */}

      {/* Remote audio playback */}
      <div className="hidden">
        {micTracks.map((ref: TrackReference) => (
          <AudioTrack key={`aud-${ref.publication.trackSid}`} trackRef={ref} />
        ))}
      </div>



      {/* Floating Guest Knock Admission Banner (docked below header, not over grid) */}
      {isHost && knocks.length > 0 && (
        <div className="absolute top-[60px] left-1/2 -translate-x-1/2 z-50 flex flex-col gap-2 min-w-[340px] max-w-md rounded-2xl bg-black border border-white/20 p-4 shadow-2xl animate-in slide-in-from-top-4 duration-300">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-white animate-pulse" />
              <span className="text-[13px] font-semibold text-white">Someone wants to join this call</span>
            </div>
            <span className="rounded-full bg-white/10 text-white text-[10px] font-bold px-2 py-0.5 border border-white/15">
              {knocks.length} waiting
            </span>
          </div>
          <div className="space-y-2 mt-1 max-h-60 overflow-y-auto">
            {knocks.map((k) => (
              <div key={k.id} className="flex items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-xl p-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar className="h-8 w-8">
                    <AvatarFallback className="bg-white text-black text-[12px] font-bold">
                      {nameInitials(k.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-white truncate">{k.name}</div>
                    <div className="text-[10px] text-white/50">External Guest</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => decideKnock(k.id, "denied")}
                    className="rounded-full px-3 py-1 text-[11px] font-medium text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    Deny
                  </button>
                  <button
                    type="button"
                    onClick={() => decideKnock(k.id, "admitted")}
                    className="rounded-full bg-white hover:bg-white/90 px-3.5 py-1 text-[11px] font-semibold text-black transition-colors shadow"
                  >
                    Admit
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* RAISED HAND NOTIFICATION (below docked header) */}
      {(() => {
        const othersRaised = Object.entries(raisedHands)
          .filter(([id, raised]) => raised && id !== (localParticipant?.identity || "me"))
          .map(([id]) => {
            const p = participants.find((pp) => pp.identity === id);
            return formatDisplayName(p?.name || id);
          });
        if (othersRaised.length === 0) return null;
        return (
          <div className="absolute top-[60px] left-4 z-30 flex items-center gap-2 rounded-full bg-[#fbbc04]/20 border border-[#fbbc04]/40 px-3 py-1.5 shadow-lg animate-in slide-in-from-top-2 duration-200">
            <span className="text-sm">✋</span>
            <span className="text-[11px] font-semibold text-[#fbbc04]">
              {othersRaised.length === 1
                ? `${othersRaised[0]} raised hand`
                : `${othersRaised.length} people raised hands`}
            </span>
          </div>
        );
      })()}

      {/* TOP HEADER BAR — dashboard palette so it never overlaps the video grid and matches app theme */}
      <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-3">
        {/* Left cluster: back, title, add people, room code, timer */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            onClick={onLeave}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted hover:bg-muted/80 text-foreground border border-border shadow-sm transition-colors"
            title="Leave meeting"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          {/* Title with dropdown / inline edit */}
          <Popover
            open={isEditingTitle}
            onOpenChange={(open) => {
              setIsEditingTitle(open);
              if (open) setTitleDraft(meetingTitle);
            }}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                className="flex min-w-0 items-center gap-1.5 px-3 py-1 rounded-full bg-muted hover:bg-muted/80 border border-border text-foreground transition-colors group cursor-pointer"
                title="Click to rename meeting"
              >
                <span className="text-[13px] font-semibold tracking-tight max-w-[150px] sm:max-w-[220px] lg:max-w-xs truncate">
                  {meetingTitle}
                </span>
                <Pencil className="h-3 w-3 text-muted-foreground group-hover:text-foreground transition-colors shrink-0" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-72 p-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold">Meeting Title</label>
                  <span className="text-[10px] text-muted-foreground">Enter to save</span>
                </div>
                <Input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && saveTitle()}
                  className="h-8 text-[12px]"
                  placeholder="e.g. Sprint Planning, Standup…"
                  autoFocus
                />
                <div className="flex justify-end gap-2 pt-1">
                  <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => setIsEditingTitle(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" className="h-7 text-[11px]" onClick={saveTitle}>
                    Save
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>

          {/* Quick Add People button in top bar */}
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="flex shrink-0 items-center gap-1.5 px-3 py-1 rounded-full bg-secondary hover:bg-secondary/80 border border-border text-secondary-foreground text-[11px] font-medium transition-colors cursor-pointer shadow-sm"
            title="Add employee to meeting"
          >
            <UserPlus className="h-3 w-3" />
            <span className="hidden sm:inline">Add people</span>
          </button>

          {/* Room code — click to copy join link */}
          <button
            type="button"
            onClick={copyInviteLink}
            className="hidden sm:flex shrink-0 items-center gap-1 px-2 py-1 rounded-full bg-muted hover:bg-muted/80 border border-border text-[10px] font-mono text-muted-foreground hover:text-foreground transition-colors"
            title="Click to copy joining link"
          >
            <LinkIcon className="h-2.5 w-2.5" />
            <span className="max-w-[80px] truncate">{roomName}</span>
          </button>

          {/* Live Duration Timer Badge */}
          <div className="flex shrink-0 items-center gap-1.5 px-2.5 py-1 rounded-full bg-muted border border-border text-[11px] font-medium text-muted-foreground tabular-nums">
            <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
            <span>{callDuration}</span>
          </div>
        </div>

        {/* Right cluster: REC, fullscreen, minimize */}
        <div className="flex shrink-0 items-center gap-2">
          {isRecording && (
            <span className="flex items-center gap-1.5 rounded-full border border-destructive/40 bg-destructive/10 px-3 py-1 text-[11px] font-semibold text-destructive shadow-sm">
              <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" /> REC {recDuration}
            </span>
          )}
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-muted hover:bg-muted/80 text-foreground border border-border shadow-sm transition-colors"
              title="Minimize meeting"
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* MAIN VIEW: VIDEO STAGE + RIGHT SIDEBAR */}
      <div className="relative flex flex-1 w-full min-h-0 overflow-hidden">
        {/* VIDEO STAGE AREA */}
        <div className="relative flex-1 h-full w-full flex items-center justify-center p-2 sm:p-3 overflow-hidden">
          {sharing ? (
            /* Google Meet Presentation Stage: Full-bleed maximized presentation */
            <div className="relative w-full h-full flex flex-col md:flex-row items-stretch overflow-hidden gap-2">
              {/* Main Presentation Screen */}
              <div className="relative flex-1 w-full h-full min-h-0 min-w-0 flex items-center justify-center rounded-2xl overflow-hidden border border-white/10 bg-black/95 shadow-2xl">
                <VideoTrack
                  trackRef={screenTracks[0]}
                  className={cn("h-full w-full", presentationFit === "cover" ? "object-cover" : "object-contain")}
                />

                {/* Google Meet Presenter Banner */}
                <div className="absolute top-3 left-3 z-20 flex items-center gap-2 rounded-full border border-white/15 bg-black/80 px-3.5 py-1.5 backdrop-blur-md shadow-lg text-[12px]">
                  <Monitor className="h-3.5 w-3.5 text-sky-400" />
                  {isSelfPresenting ? (
                    <div className="flex items-center gap-2.5">
                      <span className="font-medium text-white">You are presenting to everyone</span>
                      <button
                        type="button"
                        onClick={toggleScreenShare}
                        className="rounded-full bg-[#ea4335] hover:bg-[#d9382b] text-white px-3 py-0.5 text-[11px] font-semibold transition-transform hover:scale-105 shadow"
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

                {/* Fit / Fill Toggle */}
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
                  <div className="absolute bottom-4 right-4 z-20 hidden sm:block w-48 h-32 rounded-2xl overflow-hidden border border-white/15 bg-[#28292c]/95 backdrop-blur-xl shadow-2xl transition-transform hover:scale-105">
                    <SoloOrTileCard
                      tile={otherTile || tiles[0]}
                      speaking={speaker === (otherTile || tiles[0]).identity}
                      raised={!!raisedHands[(otherTile || tiles[0]).identity]}
                      isSolo={false}
                      className="h-full w-full rounded-2xl"
                    />
                  </div>
                )}
              </div>

              {/* Multi-Attendee Sidebar Filmstrip when >2 participants */}
              {tiles.length > 2 && (
                <div className="hidden md:flex flex-col gap-2 w-48 shrink-0 h-full overflow-y-auto pr-1">
                  {tiles.map((t) => (
                    <SoloOrTileCard
                      key={t.identity}
                      tile={t}
                      speaking={speaker === t.identity}
                      raised={!!raisedHands[t.identity]}
                      isSolo={false}
                      className="h-32 shrink-0 rounded-2xl"
                    />
                  ))}
                </div>
              )}
            </div>
          ) : isSolo ? (
            /* Google Meet Solo Stage: Clean Rounded Card matching Screenshot 3 with Virtual Background */
            <div
              className={cn(
                "relative w-full h-full max-w-6xl max-h-[86vh] rounded-3xl overflow-hidden border bg-gradient-to-b from-[#242724] to-[#1a1c1a] flex items-center justify-center shadow-2xl",
                raisedHands[tiles[0]?.identity]
                  ? "border-[#fbbc04] ring-2 ring-[#fbbc04]/50 shadow-[0_0_28px_rgba(251,188,4,0.55)]"
                  : "border-white/10",
              )}
            >
              {tiles[0]?.camRef ? (
                <div className="relative h-full w-full z-10">
                  <VideoTrack
                    trackRef={tiles[0].camRef}
                    className="h-full w-full object-cover rounded-3xl"
                  />
                </div>
              ) : (
                <div className="relative z-10 flex flex-col items-center justify-center animate-in fade-in zoom-in-95 duration-200">
                  <Avatar className="h-32 w-32 border-2 border-white/10 shadow-2xl ring-4 ring-white/5">
                    <AvatarFallback className="bg-[#202124] text-white text-4xl font-semibold">
                      {nameInitials(tiles[0]?.name || "User")}
                    </AvatarFallback>
                  </Avatar>
                </div>
              )}

              {/* Participant Name at bottom-left (Screenshot 3) */}
              <div className="absolute bottom-5 left-6 z-20">
                <span className="text-[15px] font-semibold tracking-wide text-white drop-shadow">
                  {tiles[0]?.name || "You"}
                </span>
              </div>

              {/* Green/Muted Mic Icon at top-right (Screenshot 3) */}
              <div className="absolute top-5 right-6 z-20 flex items-center justify-center h-8 w-8 rounded-full bg-black/40 backdrop-blur-md border border-white/10 shadow">
                {isMicrophoneEnabled ? (
                  <Mic className="h-4 w-4 text-emerald-400" />
                ) : (
                  <MicOff className="h-4 w-4 text-rose-400" />
                )}
              </div>

              {/* Hand raised highlight for solo tile */}
              {raisedHands[tiles[0]?.identity] && (
                <>
                  <div className="pointer-events-none absolute inset-0 z-10 rounded-3xl bg-[#fbbc04]/[0.07] ring-1 ring-[#fbbc04]/30" />
                  <span className="absolute left-5 top-5 z-20 flex items-center gap-1.5 rounded-full bg-[#fbbc04] px-3 py-1.5 text-[12px] font-bold leading-none text-[#202124] shadow-lg">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#202124]/10">
                      <Hand className="h-3.5 w-3.5" />
                    </span>
                    Hand raised
                  </span>
                  <span className="absolute right-16 top-5 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-[#fbbc04] text-[16px] leading-none text-[#202124] shadow-xl ring-2 ring-white/30 animate-bounce">
                    ✋
                  </span>
                </>
              )}

              {/* Floating Solo Helper Banner: Add People / Copy Link */}
              <div className="absolute top-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 rounded-full border border-white/10 bg-black/60 px-3.5 py-1.5 backdrop-blur-md shadow-xl text-[12px] text-white/90">
                <span className="hidden sm:inline text-white/70">You're the only one here</span>
                <button
                  type="button"
                  onClick={() => setInviteOpen(true)}
                  className="flex items-center gap-1 rounded-full bg-white hover:bg-white/90 text-black px-3 py-1 text-[11px] font-semibold transition-colors shadow cursor-pointer"
                >
                  <UserPlus className="h-3 w-3" /> Add people
                </button>
                <button
                  type="button"
                  onClick={copyInviteLink}
                  className="flex items-center gap-1 rounded-full bg-white/10 hover:bg-white/20 text-white px-2.5 py-1 text-[11px] transition-colors cursor-pointer"
                >
                  <Copy className="h-3 w-3" /> Copy link
                </button>
              </div>
            </div>
          ) : layoutMode === "spotlight" && spotlightTile ? (
            /* Google Meet Spotlight Layout: Focused Speaker Canvas + Bottom Ribbon */
            <div className="relative flex flex-col h-full w-full gap-2.5 p-2 overflow-hidden">
              {/* Primary Spotlight Tile */}
              <div className="relative flex-1 min-h-0 w-full rounded-2xl overflow-hidden shadow-2xl">
                <SoloOrTileCard
                  tile={spotlightTile}
                  speaking={speaker === spotlightTile.identity}
                  raised={!!raisedHands[spotlightTile.identity]}
                  isSolo={true}
                  virtualBg={spotlightTile.isYou ? virtualBg : undefined}
                  className="h-full w-full rounded-2xl"
                />
              </div>

              {/* Bottom Ribbon of Other Participants */}
              {otherSpotlightTiles.length > 0 && (
                <div className="flex items-center gap-2.5 h-28 shrink-0 overflow-x-auto py-1 px-1">
                  {otherSpotlightTiles.map((t) => (
                    <div
                      key={t.identity}
                      className="h-full w-44 shrink-0 cursor-pointer transition-transform hover:scale-[1.03]"
                      onClick={() => setPinnedIdentity(t.identity)}
                      title="Click to spotlight this participant"
                    >
                      <SoloOrTileCard
                        tile={t}
                        speaking={speaker === t.identity}
                        raised={!!raisedHands[t.identity]}
                        isSolo={false}
                        virtualBg={t.isYou ? virtualBg : undefined}
                        className="h-full w-full rounded-xl hover:border-sky-400/60"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : layoutMode === "sidebar" && spotlightTile ? (
            /* Google Meet Sidebar Layout: Main Stage + Vertical Filmstrip */
            <div className="relative flex flex-col md:flex-row h-full w-full gap-2.5 p-2 overflow-hidden">
              {/* Main Stage */}
              <div className="relative flex-1 min-h-0 min-w-0 h-full rounded-2xl overflow-hidden shadow-2xl">
                <SoloOrTileCard
                  tile={spotlightTile}
                  speaking={speaker === spotlightTile.identity}
                  raised={!!raisedHands[spotlightTile.identity]}
                  isSolo={true}
                  virtualBg={spotlightTile.isYou ? virtualBg : undefined}
                  className="h-full w-full rounded-2xl"
                />
              </div>

              {/* Vertical Filmstrip Column */}
              {otherSpotlightTiles.length > 0 && (
                <div className="hidden md:flex flex-col gap-2 w-52 shrink-0 h-full overflow-y-auto pr-1">
                  {otherSpotlightTiles.map((t) => (
                    <div
                      key={t.identity}
                      className="h-32 shrink-0 cursor-pointer transition-transform hover:scale-[1.02]"
                      onClick={() => setPinnedIdentity(t.identity)}
                      title="Click to focus this participant"
                    >
                      <SoloOrTileCard
                        tile={t}
                        speaking={speaker === t.identity}
                        raised={!!raisedHands[t.identity]}
                        isSolo={false}
                        virtualBg={t.isYou ? virtualBg : undefined}
                        className="h-full w-full rounded-xl hover:border-sky-400/60"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* Google Meet Auto Tiled Grid */
            <div
              className="grid h-full w-full content-center gap-3 p-2 overflow-y-auto"
              style={{
                gridTemplateColumns: `repeat(${tiles.length <= 4 ? 2 : tiles.length <= 9 ? 3 : 4}, minmax(0, 1fr))`,
                gridAutoRows: "minmax(180px, 1fr)",
              }}
            >
              {tiles.map((t) => (
                <SoloOrTileCard
                  key={t.identity}
                  tile={t}
                  speaking={speaker === t.identity}
                  raised={!!raisedHands[t.identity]}
                  isSolo={false}
                  virtualBg={t.isYou ? virtualBg : undefined}
                  className="h-full w-full rounded-2xl"
                />
              ))}
            </div>
          )}
        </div>

        {/* RIGHT DRAWER: CHAT, PEOPLE, MEETING DETAILS */}
        {panel !== "none" && (
          <aside className="relative z-40 flex h-full w-[360px] shrink-0 flex-col border-l border-white/15 bg-black text-white shadow-2xl animate-in slide-in-from-right-4 duration-200">
            {/* Drawer Header with Interactive Tabs */}
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 px-4">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPanel("chat")}
                  className={cn(
                    "flex items-center gap-2 px-3 py-2.5 text-[13px] font-medium transition-colors border-b-2",
                    panel === "chat"
                      ? "border-white text-white font-semibold"
                      : "border-transparent text-white/60 hover:text-white"
                  )}
                >
                  <MessageSquare className="h-4 w-4" />
                  <span>Chat</span>
                  {unreadChat > 0 && panel !== "chat" && (
                    <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setPanel("people")}
                  className={cn(
                    "flex items-center gap-2 px-3 py-2.5 text-[13px] font-medium transition-colors border-b-2",
                    panel === "people"
                      ? "border-white text-white font-semibold"
                      : "border-transparent text-white/60 hover:text-white"
                  )}
                >
                  <Users className="h-4 w-4" />
                  <span>People ({participants.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPanel("info")}
                  className={cn(
                    "flex items-center gap-1.5 px-2.5 py-2.5 text-[13px] font-medium transition-colors border-b-2",
                    panel === "info"
                      ? "border-white text-white font-semibold"
                      : "border-transparent text-white/60 hover:text-white"
                  )}
                  title="Meeting info"
                >
                  <Info className="h-4 w-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPanel("none")}
                className="flex h-8 w-8 items-center justify-center rounded-full text-white/60 hover:text-white hover:bg-white/10 transition-colors"
                title="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* CHAT DRAWER */}
            {panel === "chat" && (
              <div className="flex flex-col h-full min-h-0">
                <div className="bg-[#2d2f31] p-3 text-[11px] text-white/70 border-b border-white/5">
                  Messages can only be seen by people in the call and are deleted when the call ends.
                </div>

                <div className="flex items-center gap-2 px-4 py-2 border-b border-white/5">
                  <div className="relative flex-1">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/40" />
                    <Input
                      className="h-8 pl-8 pr-2.5 bg-[#2d2f31] border-white/10 text-[12px] text-white placeholder:text-white/40 rounded-lg"
                      placeholder="Search messages…"
                      value={chatSearch}
                      onChange={(e) => setChatSearch(e.target.value)}
                    />
                    {chatSearch && (
                      <button onClick={() => setChatSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-white/40 hover:text-white">
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                <ScrollArea className="flex-1 min-h-0 px-4 py-2">
                  <div className="space-y-3 pb-2">
                    {filteredChat.length === 0 ? (
                      <div className="pt-12 text-center text-[12px] text-white/40">
                        <MessageSquare className="h-8 w-8 mx-auto mb-2 opacity-30" />
                        {chatSearch ? "No messages match search." : "No messages yet. Send a message to everyone."}
                      </div>
                    ) : (
                      /* Date Separator (Today) */
                      <div className="flex items-center justify-center my-3">
                        <span className="px-3 py-0.5 rounded-full bg-white/5 border border-white/5 text-[10px] text-white/50 font-medium tracking-wider">
                          Today
                        </span>
                      </div>
                    )}

                    {filteredChat.map((msg) => (
                      <div key={msg.id} className={cn("flex flex-col group", msg.mine ? "items-end" : "items-start")}>
                        {msg.mine ? (
                          <div className="flex flex-col items-end max-w-[85%]">
                            <span className="text-[9px] text-white/40 font-mono mb-0.5 pr-1">
                              {new Date(msg.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                            </span>
                            <div className="rounded-2xl rounded-tr-xs bg-white px-3.5 py-2 text-[13px] leading-relaxed text-black font-medium shadow-sm">
                              <span className="whitespace-pre-wrap break-words">{msg.text}</span>
                            </div>
                            <span className="text-[9px] text-white/40 font-mono mt-0.5 pr-1">
                              ✓ Seen
                            </span>
                          </div>
                        ) : (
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
                              <div className="rounded-2xl rounded-tl-xs bg-white/10 border border-white/10 px-3.5 py-2 text-[13px] leading-relaxed text-white shadow-sm">
                                <span className="whitespace-pre-wrap break-words">{msg.text}</span>
                              </div>

                              {/* Emoji reactions */}
                              {msg.reactions && Object.keys(msg.reactions).length > 0 && (
                                <div className="flex items-center gap-1 mt-1">
                                  {Object.entries(msg.reactions).map(([emoji, count]) => (
                                    <button
                                      key={emoji}
                                      onClick={() => addReaction(msg.id, emoji)}
                                      className="flex items-center gap-1 rounded-full border border-white/10 bg-white/10 px-2 py-0.5 text-[11px] text-white/80 hover:bg-white/20"
                                    >
                                      <span>{emoji}</span>
                                      <span className="text-[9px] text-white/60">{count}</span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </ScrollArea>

                {/* Compose input */}
                <div className="shrink-0 p-3 border-t border-white/15 bg-black">
                  <div className="relative flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1">
                    <Input
                      className="h-8 flex-1 bg-transparent border-none text-[12px] text-white placeholder:text-white/40 focus-visible:ring-0 focus-visible:ring-offset-0 px-2"
                      placeholder="Type a message..."
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && sendChat()}
                    />
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => {
                          const picker = document.getElementById("chat-emoji-picker");
                          if (picker) picker.style.display = picker.style.display === "none" ? "block" : "none";
                        }}
                        className="p-1 text-white/60 hover:text-white transition-colors"
                        title="Add emoji"
                      >
                        <Smile className="h-4 w-4" />
                      </button>
                      <div
                        id="chat-emoji-picker"
                        className="hidden absolute bottom-full right-0 mb-2 p-2 bg-black border border-white/20 rounded-xl flex gap-1 shadow-2xl z-[999]"
                      >
                        {["👍", "❤️", "👏", "😂", "🎉", "🔥", "🙌", "✨", "😊", "🤔", "😎", "💪"].map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() => {
                              setDraft((prev) => prev + em);
                              const picker = document.getElementById("chat-emoji-picker");
                              if (picker) picker.style.display = "none";
                            }}
                            className="p-1.5 hover:bg-white/15 rounded-lg text-base"
                          >
                            {em}
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      onChange={handleFileUpload}
                      accept="*/*"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="p-1 text-white/60 hover:text-white transition-colors"
                      title="Attach file"
                    >
                      <Paperclip className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => sendChat()}
                      disabled={!draft.trim()}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-black hover:bg-white/90 disabled:opacity-30 transition-opacity ml-0.5 shadow font-bold"
                      title="Send message"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* PEOPLE DRAWER */}
            {panel === "people" && (
              <div className="flex flex-col h-full min-h-0 p-4 space-y-4">
                <Button
                  className="w-full gap-2 rounded-full bg-white hover:bg-white/90 text-black text-[12px] font-semibold h-9 shadow"
                  onClick={() => setInviteOpen(true)}
                >
                  <Users className="h-4 w-4" /> Add people
                </Button>

                <ScrollArea className="flex-1 min-h-0">
                  <div className="space-y-3">
                    {/* Waiting Guests Knock List */}
                    {isHost && knocks.length > 0 && (
                      <div className="rounded-2xl border border-white/20 bg-white/5 p-3 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[12px] font-semibold text-white">
                            Waiting in lobby ({knocks.length})
                          </span>
                          <span className="text-[10px] text-white/60">External Guests</span>
                        </div>
                        <div className="space-y-1.5">
                          {knocks.map((k) => (
                            <div key={k.id} className="flex items-center justify-between gap-2 rounded-xl bg-black/40 border border-white/10 p-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <Avatar className="h-7 w-7 shrink-0">
                                  <AvatarFallback className="bg-white text-black text-[10px] font-bold">
                                    {nameInitials(k.name)}
                                  </AvatarFallback>
                                </Avatar>
                                <span className="text-[12px] font-medium text-white truncate">{k.name}</span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 px-2 text-[10px] text-white/70 hover:text-white"
                                  onClick={() => decideKnock(k.id, "denied")}
                                >
                                  Deny
                                </Button>
                                <Button
                                  size="sm"
                                  className="h-6 px-2 text-[10px] bg-white hover:bg-white/90 text-black font-semibold"
                                  onClick={() => decideKnock(k.id, "admitted")}
                                >
                                  Admit
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {participants.map((p) => {
                      const name = formatDisplayName(p.name || p.identity);
                      const isYou = p.identity === localParticipant?.identity;
                      const hasCam = cameraTracks.some((t) => t.participant.identity === p.identity && !t.publication.isMuted);
                      return (
                        <div key={p.identity} className="flex items-center justify-between gap-2 rounded-xl p-2 hover:bg-[#2d2f31] transition-colors">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar className="h-8 w-8">
                              <AvatarFallback className={cn("text-[11px] font-semibold", getAvatarColor(name))}>
                                {nameInitials(name)}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium text-white truncate">
                                {name} {isYou && <span className="text-white/50 text-[11px]">(You)</span>}
                              </div>
                              <span className="text-[10px] text-white/50">{isYou ? "Meeting host" : "Attendee"}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 text-white/60">
                            {hasCam ? <Video className="h-3.5 w-3.5 text-emerald-400" /> : <VideoOff className="h-3.5 w-3.5" />}
                            <Mic className="h-3.5 w-3.5" />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </ScrollArea>
              </div>
            )}

            {/* MEETING DETAILS DRAWER */}
            {panel === "info" && (
              <div className="p-5 space-y-5">
                <div>
                  <h3 className="text-[14px] font-semibold text-white">Joining info</h3>
                  <p className="text-[12px] text-white/70 mt-1">
                    {window.location.origin}/meet/{encodeURIComponent(roomName)}
                  </p>
                  <Button
                    variant="outline"
                    className="mt-3 gap-2 rounded-full border-white/20 bg-transparent text-white hover:bg-white/10 text-[12px] h-8"
                    onClick={copyInviteLink}
                  >
                    <Copy className="h-3.5 w-3.5" /> Copy joining info
                  </Button>
                </div>

                <div className="border-t border-white/10 pt-4">
                  <h4 className="text-[12px] font-medium text-white/60">Meeting host</h4>
                  <p className="text-[13px] font-semibold text-white mt-0.5">
                    {formatDisplayName(localParticipant?.name || "Host")}
                  </p>
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* BOTTOM BAR - CLEAN BLACK & WHITE */}
      <TooltipProvider delayDuration={200}>
        <div className="h-14 shrink-0 w-full bg-black border-t border-white/15 px-4 sm:px-6 flex items-center justify-between z-30 select-none">
          {/* LEFT: TIME ONLY */}
          <div className="hidden sm:flex items-center min-w-[100px]">
            <span className="text-[13px] font-medium text-white/80 tabular-nums">
              {clockTime}
            </span>
          </div>

          {/* CENTER: ICONIC CIRCULAR CONTROLS */}
          <div className="flex items-center gap-2 sm:gap-2.5 mx-auto">
            {/* Mic Button with Split Dropdown */}
            <div className="flex items-center rounded-full bg-white/10 border border-white/10 p-0.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggleMic}
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                      isMicrophoneEnabled ? "text-white hover:bg-white/10" : "bg-[#ea4335] text-white hover:bg-[#d9382b]",
                    )}
                  >
                    {isMicrophoneEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{isMicrophoneEnabled ? "Turn off microphone" : "Turn on microphone"}</TooltipContent>
              </Tooltip>
              <QuickMicPopover room={room} onOpenSettings={() => setSettingsOpen(true)}>
                <button
                  type="button"
                  className="flex h-9 w-5 items-center justify-center rounded-r-full text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                  title="Audio options & presets"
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
                    "flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                    isCameraEnabled ? "bg-white/10 text-white hover:bg-white/20 border border-white/10" : "bg-[#ea4335] text-white hover:bg-[#d9382b]",
                  )}
                >
                  {isCameraEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">{isCameraEnabled ? "Turn off camera" : "Turn on camera"}</TooltipContent>
            </Tooltip>

            {/* Present Screen Button */}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={toggleScreenShare}
                  className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-full transition-all",
                    isScreenShareEnabled
                      ? "bg-white text-black hover:bg-white/90 shadow-lg ring-2 ring-white/50 font-semibold"
                      : "bg-white/10 text-white hover:bg-white/20 border border-white/10",
                  )}
                >
                  <ScreenShare className="h-4 w-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">{isScreenShareEnabled ? "Stop presenting" : "Present now"}</TooltipContent>
            </Tooltip>

            {/* Raise Hand Button */}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={toggleHand}
                  className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                    handRaised ? "bg-white text-black shadow-md font-semibold" : "bg-white/10 text-white hover:bg-white/20 border border-white/10",
                  )}
                >
                  <Hand className="h-4 w-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">{handRaised ? "Lower hand" : "Raise hand"}</TooltipContent>
            </Tooltip>

            {/* 1-Click Meeting Record Button */}
            {isHost && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggleRecording}
                    className={cn(
                      "flex h-9 items-center justify-center rounded-full transition-all",
                      isRecording
                        ? "bg-[#ea4335] text-white shadow-lg animate-pulse hover:bg-[#d9382b] px-3 min-w-[76px]"
                        : "w-9 bg-white/10 text-white hover:bg-white/20 border border-white/10",
                    )}
                  >
                    {isRecording ? (
                      <span className="flex items-center gap-1.5 text-[11px] font-mono font-bold">
                        <Square className="h-3 w-3 fill-current" />
                        {recDuration}
                      </span>
                    ) : (
                      <Circle className="h-4 w-4 text-white fill-current" />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{isRecording ? `Stop recording (${recDuration})` : "Record meeting (1-click auto)"}</TooltipContent>
              </Tooltip>
            )}

            {/* More Options Menu (Three dots ⋮) */}
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 border border-white/10 transition-colors"
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="top">More options</TooltipContent>
              </Tooltip>
              <DropdownMenuContent side="top" align="center" className="w-64 bg-[hsl(240_5%_9%)] text-white border border-white/20 shadow-2xl p-1.5 space-y-1 z-[110]">

                {/* 1. Choose Layout Submenu */}
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="cursor-pointer hover:bg-white/10 focus:bg-white/10 text-white">
                    <LayoutGrid className="mr-2 h-4 w-4 text-white" />
                    <span>Choose layout</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-56 bg-[hsl(240_5%_9%)] border border-white/20 text-white p-1 space-y-1 z-[120]">
                    <DropdownMenuItem
                      onClick={() => updateLayout("grid")}
                      className={cn(
                        "cursor-pointer justify-between hover:bg-white/10 focus:bg-white/10",
                        layoutMode === "grid" && "bg-white/15 font-semibold text-white",
                      )}
                    >
                      <span className="flex items-center gap-2"><LayoutGrid className="h-4 w-4" /> Tiled (Grid)</span>
                      {layoutMode === "grid" && <Check className="h-3.5 w-3.5 text-primary" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => updateLayout("spotlight")}
                      className={cn(
                        "cursor-pointer justify-between hover:bg-white/10 focus:bg-white/10",
                        layoutMode === "spotlight" && "bg-white/15 font-semibold text-white",
                      )}
                    >
                      <span className="flex items-center gap-2"><Focus className="h-4 w-4" /> Spotlight</span>
                      {layoutMode === "spotlight" && <Check className="h-3.5 w-3.5 text-primary" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => updateLayout("sidebar")}
                      className={cn(
                        "cursor-pointer justify-between hover:bg-white/10 focus:bg-white/10",
                        layoutMode === "sidebar" && "bg-white/15 font-semibold text-white",
                      )}
                    >
                      <span className="flex items-center gap-2"><Columns className="h-4 w-4" /> Sidebar Filmstrip</span>
                      {layoutMode === "sidebar" && <Check className="h-3.5 w-3.5 text-primary" />}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator className="bg-white/10" />
                    <DropdownMenuItem
                      onClick={() => setLayoutModalOpen(true)}
                      className="cursor-pointer hover:bg-white/10 focus:bg-white/10 text-white/70 text-[12px]"
                    >
                      <Sliders className="mr-2 h-3.5 w-3.5" /> All layout settings…
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>

                {/* 2. Choose Background Submenu */}
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="cursor-pointer hover:bg-white/10 focus:bg-white/10 text-white">
                    <Sparkles className="mr-2 h-4 w-4 text-white" />
                    <span>Choose background</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-60 bg-[hsl(240_5%_9%)] border border-white/20 text-white p-1 space-y-1 z-[120]">
                    <DropdownMenuItem
                      onClick={() => {
                        const cfg = { type: "none" as const };
                        setVirtualBg(cfg);
                        saveVirtualBackground(cfg);
                        toast.success("Background effects turned off");
                      }}
                      className={cn(
                        "cursor-pointer justify-between hover:bg-white/10 focus:bg-white/10",
                        virtualBg.type === "none" && "bg-white/15 font-semibold text-white",
                      )}
                    >
                      <span className="flex items-center gap-2"><Ban className="h-4 w-4" /> None (Off)</span>
                      {virtualBg.type === "none" && <Check className="h-3.5 w-3.5 text-primary" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        const cfg = { type: "blur-slight" as const };
                        setVirtualBg(cfg);
                        saveVirtualBackground(cfg);
                        toast.success("Slight blur background applied");
                      }}
                      className={cn(
                        "cursor-pointer justify-between hover:bg-white/10 focus:bg-white/10",
                        virtualBg.type === "blur-slight" && "bg-white/15 font-semibold text-white",
                      )}
                    >
                      <span className="flex items-center gap-2"><Eye className="h-4 w-4" /> Slight Blur</span>
                      {virtualBg.type === "blur-slight" && <Check className="h-3.5 w-3.5 text-primary" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        const cfg = { type: "blur-heavy" as const };
                        setVirtualBg(cfg);
                        saveVirtualBackground(cfg);
                        toast.success("Heavy blur background applied");
                      }}
                      className={cn(
                        "cursor-pointer justify-between hover:bg-white/10 focus:bg-white/10",
                        virtualBg.type === "blur-heavy" && "bg-white/15 font-semibold text-white",
                      )}
                    >
                      <span className="flex items-center gap-2"><Sparkles className="h-4 w-4" /> Heavy Blur</span>
                      {virtualBg.type === "blur-heavy" && <Check className="h-3.5 w-3.5 text-primary" />}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator className="bg-white/10" />
                    {PRESET_BACKGROUNDS.slice(0, 3).map((p) => (
                      <DropdownMenuItem
                        key={p.id}
                        onClick={() => {
                          const cfg = { type: "preset" as const, url: p.url, id: p.id, name: p.name };
                          setVirtualBg(cfg);
                          saveVirtualBackground(cfg);
                          toast.success(`${p.name} background applied`);
                        }}
                        className={cn(
                          "cursor-pointer justify-between hover:bg-white/10 focus:bg-white/10",
                          virtualBg.id === p.id && "bg-white/15 font-semibold text-white",
                        )}
                      >
                        <span className="flex items-center gap-2 truncate"><ImageIcon className="h-4 w-4 shrink-0" /> {p.name}</span>
                        {virtualBg.id === p.id && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator className="bg-white/10" />
                    <DropdownMenuItem
                      onClick={() => setBgModalOpen(true)}
                      className="cursor-pointer hover:bg-white/10 focus:bg-white/10 text-white/70 text-[12px]"
                    >
                      <Sliders className="mr-2 h-3.5 w-3.5" /> All visual effects…
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>

                <DropdownMenuSeparator className="bg-white/10" />

                <DropdownMenuItem onClick={() => { setTitleDraft(meetingTitle); setIsEditingTitle(true); }} className="cursor-pointer hover:bg-white/10 focus:bg-white/10 text-white">
                  <Pencil className="mr-2 h-4 w-4 text-white" /> Rename meeting
                </DropdownMenuItem>
                {isHost && (
                  <DropdownMenuItem onClick={toggleRecording} className="cursor-pointer hover:bg-white/10 focus:bg-white/10 text-white">
                    {isRecording ? <Square className="mr-2 h-4 w-4 text-rose-500 fill-current" /> : <Circle className="mr-2 h-4 w-4 text-rose-500 fill-current" />}
                    {isRecording ? `Stop recording (${recDuration})` : "Record meeting"}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={copyInviteLink} className="cursor-pointer hover:bg-white/10 focus:bg-white/10 text-white">
                  <Copy className="mr-2 h-4 w-4" /> Copy joining info
                </DropdownMenuItem>
                <DropdownMenuItem onClick={clearMeetingChat} className="cursor-pointer hover:bg-white/10 focus:bg-white/10 text-rose-400">
                  <Trash2 className="mr-2 h-4 w-4" /> Clear chat
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Leave / End Call Button */}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onLeave}
                  className="flex h-9 px-5 items-center justify-center rounded-full bg-[#ea4335] text-white hover:bg-[#d9382b] transition-transform hover:scale-105 shadow-lg ml-1"
                  aria-label="Leave call"
                >
                  <PhoneOff className="h-4 w-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">Leave call</TooltipContent>
            </Tooltip>
          </div>

          {/* RIGHT: PANEL BUTTONS */}
          <div className="flex items-center gap-1 sm:gap-2 min-w-[100px] justify-end">
            {/* Meeting Details Button */}
            <button
              type="button"
              onClick={() => setPanel(panel === "info" ? "none" : "info")}
              className={cn(
                "flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                panel === "info" ? "bg-white text-black font-semibold shadow-md" : "text-white/80 hover:bg-white/10 hover:text-white",
              )}
              title="Meeting details"
            >
              <Info className="h-4 w-4" />
            </button>

            {/* People Button */}
            <button
              type="button"
              onClick={() => setPanel(panel === "people" ? "none" : "people")}
              className={cn(
                "relative flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                panel === "people" ? "bg-white text-black font-semibold shadow-md" : "text-white/80 hover:bg-white/10 hover:text-white",
              )}
              title="People"
            >
              <Users className="h-4 w-4" />
              <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-white text-black border border-black px-1 text-[9px] font-bold">
                {participants.length}
              </span>
            </button>

            {/* Chat Button */}
            <button
              type="button"
              onClick={() => setPanel(panel === "chat" ? "none" : "chat")}
              className={cn(
                "relative flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                panel === "chat" ? "bg-white text-black font-semibold shadow-md" : "text-white/80 hover:bg-white/10 hover:text-white",
              )}
              title="Chat"
            >
              <MessageSquare className="h-4 w-4" />
              {panel !== "chat" && unreadChat > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-white text-black border border-black px-1 text-[9px] font-bold">
                  {unreadChat}
                </span>
              )}
            </button>

            {/* Invite people Button (host only) */}
            {isHost && (
              <button
                type="button"
                onClick={() => setInviteOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-white/80 hover:bg-white/10 hover:text-white transition-colors"
                title="Invite people"
              >
                <UserPlus className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </TooltipProvider>

      {/* Microsoft Teams / Google Meet Style Comprehensive Meeting Settings Modal */}
      <AudioDeviceSettingsModal
        room={room}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onRecordingSettingsChanged={() => {}}
        onMeetingOptionsChanged={(opts) => {
          setMeetingOpts(opts);
          // Broadcast to peers if host — so default "everyone can share" can be toggled host-only and enforced for guests
          if (isHost && room) {
            try {
              room.localParticipant.publishData(
                new TextEncoder().encode(JSON.stringify({ type: "meeting_options_update", options: opts })),
                { reliable: true },
              );
            } catch {}
          }
        }}
        onDataSaverChanged={(v) => setDataSaver(v)}
        isHost={isHost}
      />

      {/* Internal Employee Call Invite Dialog — dashboard palette, call button fully visible */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-md w-[calc(100vw-1.5rem)] bg-popover text-popover-foreground border border-border shadow-2xl flex flex-col max-h-[90vh] p-0 gap-0 overflow-hidden">
          <DialogHeader className="shrink-0 px-5 pt-5 pb-3 border-b border-border bg-muted/20">
            <DialogTitle className="text-[14px] font-semibold flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-primary" /> Add someone to this meeting
            </DialogTitle>
            <p className="text-[11px] text-muted-foreground mt-1">
              Colleagues will receive an incoming call ringtone to join <span className="text-foreground font-medium">"{meetingTitle}"</span>.
            </p>
          </DialogHeader>
          <div className="flex-1 overflow-hidden px-5 py-4 min-h-0">
            <InviteList
              currentParticipants={participants}
              ringingUserIds={ringingUserIds}
              onPick={(uid, name) => invitePerson(uid, name)}
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* Google Meet Style Layout Switcher Dialog */}
      <LayoutSwitcherModal
        open={layoutModalOpen}
        onOpenChange={setLayoutModalOpen}
        currentMode={layoutMode}
        onSelectMode={updateLayout}
      />

      {/* Google Meet / Teams Style Virtual Background & Effects Modal */}
      <VirtualBackgroundModal
        open={bgModalOpen}
        onOpenChange={setBgModalOpen}
        currentConfig={virtualBg}
        onApply={(cfg) => setVirtualBg(cfg)}
      />
    </div>
  );
}

/* ---------- Layout Switcher Modal Component ---------- */

function LayoutSwitcherModal({
  open,
  onOpenChange,
  currentMode,
  onSelectMode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentMode: "grid" | "spotlight" | "sidebar";
  onSelectMode: (mode: "grid" | "spotlight" | "sidebar") => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md bg-popover text-popover-foreground border border-border shadow-2xl p-0 overflow-hidden font-sans">
        <DialogHeader className="px-5 pt-4 pb-2 border-b border-border bg-muted/20">
          <DialogTitle className="flex items-center gap-2 text-[15px] font-semibold">
            <LayoutGrid className="h-4 w-4 text-primary" />
            Change Layout
          </DialogTitle>
          <p className="text-[11px] text-muted-foreground">
            Choose how participants are displayed. Synchronizes with live composite recording.
          </p>
        </DialogHeader>

        <div className="p-5 space-y-3">
          {/* 1. Tiled / Grid */}
          <button
            type="button"
            onClick={() => {
              onSelectMode("grid");
              onOpenChange(false);
            }}
            className={`w-full flex items-start gap-3.5 p-3 rounded-xl border text-left transition-all ${
              currentMode === "grid"
                ? "border-primary bg-primary/10 text-foreground shadow-sm ring-1 ring-primary/20"
                : "border-border bg-muted/20 text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 border border-primary/20 text-primary">
              <LayoutGrid className="h-5 w-5" />
            </div>
            <div className="flex-1">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold">Tiled (Auto Grid)</span>
                {currentMode === "grid" && (
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground shadow font-bold">
                    <Check className="h-2.5 w-2.5 stroke-[3]" />
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                Shows all participants evenly in a balanced grid. Recommended for team syncs.
              </p>
            </div>
          </button>

          {/* 2. Spotlight */}
          <button
            type="button"
            onClick={() => {
              onSelectMode("spotlight");
              onOpenChange(false);
            }}
            className={`w-full flex items-start gap-3.5 p-3 rounded-xl border text-left transition-all ${
              currentMode === "spotlight"
                ? "border-primary bg-primary/10 text-foreground shadow-sm ring-1 ring-primary/20"
                : "border-border bg-muted/20 text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 border border-primary/20 text-primary">
              <Focus className="h-5 w-5" />
            </div>
            <div className="flex-1">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold">Spotlight (Active Speaker)</span>
                {currentMode === "spotlight" && (
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground shadow font-bold">
                    <Check className="h-2.5 w-2.5 stroke-[3]" />
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                The active speaker or pinned participant takes the main canvas. Focuses on the presenter.
              </p>
            </div>
          </button>

          {/* 3. Sidebar */}
          <button
            type="button"
            onClick={() => {
              onSelectMode("sidebar");
              onOpenChange(false);
            }}
            className={`w-full flex items-start gap-3.5 p-3 rounded-xl border text-left transition-all ${
              currentMode === "sidebar"
                ? "border-primary bg-primary/10 text-foreground shadow-sm ring-1 ring-primary/20"
                : "border-border bg-muted/20 text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 border border-primary/20 text-primary">
              <Columns className="h-5 w-5" />
            </div>
            <div className="flex-1">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold">Sidebar (Stage & Filmstrip)</span>
                {currentMode === "sidebar" && (
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground shadow font-bold">
                    <Check className="h-2.5 w-2.5 stroke-[3]" />
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                Active speaker is presented in main center canvas, with attendees in a vertical filmstrip.
              </p>
            </div>
          </button>
        </div>

        <div className="px-5 py-2.5 border-t border-border bg-muted/30 flex items-center justify-between text-[11px] text-muted-foreground">
          <span>Synced with Markom Composite Egress</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="h-7 text-[11px]"
          >
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Participant Tile Card Component (Google Meet Style) ---------- */

function SoloOrTileCard({
  tile,
  speaking,
  raised,
  isSolo,
  virtualBg: _virtualBg,
  className,
}: {
  tile: { identity: string; name: string; camRef: TrackReference | null; isYou: boolean };
  speaking: boolean;
  raised: boolean;
  isSolo: boolean;
  virtualBg?: VirtualBackgroundConfig;
  className?: string;
}) {
  // Virtual background is now applied via LiveKit BackgroundProcessor (segmentation replace), not CSS mix-blend.
  // Rendering is clean — processor already replaced background on the track itself.
  return (
    <div
      className={cn(
        "relative min-h-0 overflow-hidden rounded-2xl transition-all duration-200 border border-white/10 bg-zinc-950 shadow-md flex items-center justify-center group",
        speaking && !raised
          ? "border-2 border-white shadow-[0_0_20px_rgba(255,255,255,0.35)] ring-1 ring-white/50"
          : "",
        raised
          ? "border-2 border-[#fbbc04] shadow-[0_0_24px_rgba(251,188,4,0.55)] ring-2 ring-[#fbbc04]/50"
          : "",
        className,
      )}
    >
      {tile.camRef ? (
        <VideoTrack
          trackRef={tile.camRef}
          className="relative z-10 h-full w-full object-cover rounded-2xl"
        />
      ) : (
        <div
          className={cn(
            "relative z-10 flex h-full w-full flex-col items-center justify-center p-4 transition-all duration-200",
            isSolo ? "bg-zinc-900" : "bg-zinc-950",
          )}
        >
          <div className="relative">
            <Avatar className={cn(isSolo ? "h-28 w-28 sm:h-36 sm:w-36" : "h-16 w-16 sm:h-20 sm:w-20", "shadow-xl ring-2 ring-white/20")}>
              <AvatarFallback
                className={cn(
                  "font-bold text-black bg-white",
                  isSolo ? "text-3xl sm:text-4xl" : "text-lg sm:text-xl",
                )}
              >
                {nameInitials(tile.name)}
              </AvatarFallback>
            </Avatar>
            {speaking && (
              <span className="absolute -inset-1.5 rounded-full border-2 border-white animate-ping opacity-50 pointer-events-none" />
            )}
          </div>
        </div>
      )}

      {/* Hand Raised — highly visible highlight on video grid */}
      {raised && (
        <>
          {/* subtle amber wash + pulse ring */}
          <div className="pointer-events-none absolute inset-0 z-10 rounded-2xl bg-[#fbbc04]/[0.08] ring-1 ring-[#fbbc04]/30" />
          <span className="pointer-events-none absolute inset-0 z-10 rounded-2xl animate-pulse ring-2 ring-[#fbbc04]/25" />
          {/* top-left pill with animated hand */}
          <span className="absolute left-2.5 top-2.5 z-20 flex items-center gap-1.5 rounded-full bg-[#fbbc04] px-2.5 py-1 text-[11px] font-bold leading-none text-[#202124] shadow-lg">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#202124]/10">
              <Hand className="h-3.5 w-3.5" />
            </span>
            Hand
          </span>
          {/* top-right large hand icon */}
          <span className="absolute right-2.5 top-2.5 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-[#fbbc04] text-[16px] leading-none text-[#202124] shadow-xl ring-2 ring-white/30 animate-bounce">
            ✋
          </span>
        </>
      )}

      {/* Floating Name Badge */}
      <div className="absolute bottom-3 left-3 z-20 flex items-center gap-1.5 rounded-lg bg-black/75 px-2.5 py-1 backdrop-blur-md border border-white/10 text-[11px] font-medium text-white shadow max-w-[80%]">
        <span className="truncate">{tile.name}</span>
        {tile.isYou && (
          <span className="shrink-0 text-[10px] text-white/60 font-semibold">
            (you)
          </span>
        )}
      </div>
    </div>
  );
}

/* ---------- Internal Invite List Component ---------- */

function InviteList({
  onPick,
  currentParticipants = [],
  ringingUserIds = {},
}: {
  onPick: (uid: string, name?: string) => void;
  currentParticipants?: any[];
  ringingUserIds?: Record<string, boolean>;
}) {
  const { people, loading } = useDirectory();
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();

  // Determine which participant identities are in this room
  const inMeetingSet = useMemo(() => {
    const s = new Set<string>();
    for (const p of currentParticipants) {
      if (p?.identity) s.add(String(p.identity).toLowerCase());
      if (p?.name) s.add(String(p.name).toLowerCase());
    }
    return s;
  }, [currentParticipants]);

  const list = (people || []).filter(
    (p: any) =>
      p.user_id &&
      p.user_id !== user?.id &&
      (!needle ||
        (p.full_name || "").toLowerCase().includes(needle) ||
        (p.email || "").toLowerCase().includes(needle) ||
        (p.designation || "").toLowerCase().includes(needle)),
  );

  return (
    <div className="flex flex-col gap-3 h-full">
      <div className="relative shrink-0">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
        <Input
          className="h-9 pl-8 text-[12px] bg-background border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-primary"
          placeholder="Type a name or email to search..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus
        />
      </div>
      <ScrollArea className="flex-1 min-h-0 max-h-[340px]">
        <div className="space-y-1.5 pr-2 pb-3">
          {loading && list.length === 0 && (
            <p className="py-6 text-center text-[12px] text-muted-foreground">Loading employees...</p>
          )}
          {!loading && needle && list.length === 0 && (
            <p className="py-6 text-center text-[12px] text-muted-foreground">No employees match "{q}"</p>
          )}
          {!loading && !needle && list.length === 0 && (
            <p className="py-6 text-center text-[12px] text-muted-foreground">No employees found in directory</p>
          )}
          {list.map((p: any) => {
            const uid = String(p.user_id).toLowerCase();
            const fullName = (p.full_name || "").toLowerCase();
            const email = (p.email || "").toLowerCase();
            const isAlreadyIn = inMeetingSet.has(uid) || (fullName && inMeetingSet.has(fullName)) || (email && inMeetingSet.has(email));
            const isRinging = !!ringingUserIds[p.user_id];

            return (
              <div
                key={p.user_id}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 bg-muted/20 hover:bg-muted/40 text-foreground border border-border transition-colors overflow-visible"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <Avatar className="h-8 w-8 shrink-0">
                    <AvatarFallback className="text-[11px] font-bold bg-primary/15 text-primary">
                      {nameInitials(p.full_name || "")}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-[12px] truncate">{p.full_name || "Unknown"}</div>
                    {p.designation ? (
                      <div className="text-[10px] text-muted-foreground truncate">{p.designation}</div>
                    ) : (
                      p.email && <div className="text-[10px] text-muted-foreground truncate">{p.email}</div>
                    )}
                  </div>
                </div>

                <div className="shrink-0 ml-2 flex items-center">
                  {isAlreadyIn ? (
                    <span className="inline-flex items-center text-[10px] font-medium text-emerald-600 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-full whitespace-nowrap">
                      In meeting
                    </span>
                  ) : isRinging ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-600 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-full animate-pulse whitespace-nowrap">
                      <PhoneCall className="h-2.5 w-2.5" /> Ringing…
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      className="h-7 px-3.5 text-[11px] font-semibold bg-primary hover:bg-primary/90 text-primary-foreground rounded-full gap-1 shadow-sm whitespace-nowrap shrink-0 min-w-[66px] justify-center transition-transform active:scale-95"
                      onClick={() => onPick(p.user_id, p.full_name)}
                    >
                      <PhoneCall className="h-3 w-3" /> Ring
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}

export { MeetingRoom };

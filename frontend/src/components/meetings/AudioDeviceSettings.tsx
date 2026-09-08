import { useEffect, useState, useRef, useCallback } from "react";
import { Track, type Room, type LocalAudioTrack } from "livekit-client";
import { isKrispNoiseFilterSupported, KrispNoiseFilter } from "@livekit/krisp-noise-filter";
import {
  Mic,
  Volume2,
  Video,
  Settings2,
  Check,
  Sparkles,
  Sliders,
  Play,
  CircleDot,
  Radio,
  ShieldAlert,
  Users,
  MessageSquare,
  Smile,
  Monitor,
  Download,
  CloudUpload,
  Layers,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  type RecordingSettings,
  loadSavedRecordingSettings,
  saveRecordingSettings,
  DEFAULT_RECORDING_SETTINGS,
} from "./MeetingRecorder";

export interface AudioSettingsState {
  preset: "voice" | "studio" | "aggressive";
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  enhancedNoiseCancellation: boolean;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettingsState = {
  preset: "voice",
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  enhancedNoiseCancellation: true,
};

let activeKrispProcessor: any = null;

export async function applyAudioSettingsToRoom(
  room?: Room | null,
  settings?: AudioSettingsState
) {
  if (!room || !settings) return;
  try {
    const pub = room.localParticipant?.getTrackPublication(Track.Source.Microphone);
    const audioTrack = pub?.track as LocalAudioTrack | undefined;
    if (!audioTrack) return;

    // Apply native WebRTC media constraints
    try {
      const mst = audioTrack.mediaStreamTrack;
      if (mst && mst.applyConstraints) {
        await mst.applyConstraints({
          noiseSuppression: settings.noiseSuppression,
          echoCancellation: settings.echoCancellation,
          autoGainControl: settings.autoGainControl,
        });
      }
    } catch {}

    // Apply Krisp AI noise filter processor
    if (typeof window !== "undefined" && isKrispNoiseFilterSupported()) {
      if (settings.enhancedNoiseCancellation) {
        if (!activeKrispProcessor) {
          activeKrispProcessor = KrispNoiseFilter();
          await audioTrack.setProcessor(activeKrispProcessor);
        } else if (typeof activeKrispProcessor.setEnabled === "function") {
          await activeKrispProcessor.setEnabled(true);
        }
      } else if (activeKrispProcessor && typeof activeKrispProcessor.setEnabled === "function") {
        await activeKrispProcessor.setEnabled(false);
      }
    }
  } catch (err) {
    console.warn("Could not apply audio settings to room track:", err);
  }
}

export function loadSavedAudioSettings(): AudioSettingsState {
  try {
    const savedPreset = (localStorage.getItem("mk_audio_preset") as any) || "voice";
    const ns = localStorage.getItem("mk_noise_suppression") !== "false";
    const ec = localStorage.getItem("mk_echo_cancellation") !== "false";
    const agc = localStorage.getItem("mk_auto_gain") !== "false";
    const enc = localStorage.getItem("mk_enhanced_noise") !== "false";
    return {
      preset: savedPreset,
      noiseSuppression: ns,
      echoCancellation: ec,
      autoGainControl: agc,
      enhancedNoiseCancellation: enc,
    };
  } catch {
    return DEFAULT_AUDIO_SETTINGS;
  }
}

export function saveAudioSettings(settings: AudioSettingsState) {
  try {
    localStorage.setItem("mk_audio_preset", settings.preset);
    localStorage.setItem("mk_noise_suppression", String(settings.noiseSuppression));
    localStorage.setItem("mk_echo_cancellation", String(settings.echoCancellation));
    localStorage.setItem("mk_auto_gain", String(settings.autoGainControl));
    localStorage.setItem("mk_enhanced_noise", String(settings.enhancedNoiseCancellation));
  } catch {}
}

export interface MeetingOptionsState {
  whoCanShare: "everyone" | "host";
  allowAttendeesUnmute: boolean;
  allowChat: boolean;
  allowReactions: boolean;
  requireGuestKnock: boolean;
}

export const DEFAULT_MEETING_OPTIONS: MeetingOptionsState = {
  whoCanShare: "everyone",
  allowAttendeesUnmute: true,
  allowChat: true,
  allowReactions: true,
  requireGuestKnock: true,
};

export function loadSavedMeetingOptions(): MeetingOptionsState {
  try {
    const whoCanShare = (localStorage.getItem("mk_mtg_share") as any) || "everyone";
    const allowAttendeesUnmute = localStorage.getItem("mk_mtg_unmute") !== "false";
    const allowChat = localStorage.getItem("mk_mtg_chat") !== "false";
    const allowReactions = localStorage.getItem("mk_mtg_reactions") !== "false";
    const requireGuestKnock = localStorage.getItem("mk_mtg_knock") !== "false";
    return {
      whoCanShare,
      allowAttendeesUnmute,
      allowChat,
      allowReactions,
      requireGuestKnock,
    };
  } catch {
    return DEFAULT_MEETING_OPTIONS;
  }
}

export function saveMeetingOptions(options: MeetingOptionsState) {
  try {
    localStorage.setItem("mk_mtg_share", options.whoCanShare);
    localStorage.setItem("mk_mtg_unmute", String(options.allowAttendeesUnmute));
    localStorage.setItem("mk_mtg_chat", String(options.allowChat));
    localStorage.setItem("mk_mtg_reactions", String(options.allowReactions));
    localStorage.setItem("mk_mtg_knock", String(options.requireGuestKnock));
  } catch {}
}

// ---- Data Saver (backed by user_settings service, localStorage fallback for offline) ----
const API_URL = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

function authHeader(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export function loadSavedDataSaver(): boolean {
  try {
    return localStorage.getItem("mk_data_saver") === "true";
  } catch {
    return false;
  }
}

export function saveDataSaverLocal(v: boolean) {
  try {
    localStorage.setItem("mk_data_saver", String(v));
  } catch {}
}

export async function fetchDataSaver(): Promise<boolean | null> {
  try {
    const h = authHeader();
    if (!h.Authorization) return null;
    const r = await fetch(`${API_URL}/api/settings/me`, { headers: h });
    if (!r.ok) return null;
    const j = await r.json();
    return !!j.data_saver;
  } catch {
    return null;
  }
}

export async function persistDataSaver(v: boolean): Promise<void> {
  try {
    saveDataSaverLocal(v);
    const h = authHeader();
    if (!h.Authorization) return;
    await fetch(`${API_URL}/api/settings/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...h },
      body: JSON.stringify({ data_saver: v }),
    }).catch(() => {});
  } catch {}
}

export function playSpeakerTestTone() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playNote = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.2, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };

    playNote(523.25, now, 0.25); // C5
    playNote(659.25, now + 0.2, 0.25); // E5
    playNote(783.99, now + 0.4, 0.45); // G5

    setTimeout(() => {
      try {
        void ctx.close();
      } catch {}
    }, 1200);
  } catch {
    toast.info("Could not play test sound in this browser");
  }
}

interface AudioDeviceSettingsProps {
  room?: Room | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSettingsChanged?: (settings: AudioSettingsState) => void;
  onRecordingSettingsChanged?: (settings: RecordingSettings) => void;
  onMeetingOptionsChanged?: (options: MeetingOptionsState) => void;
  onDataSaverChanged?: (enabled: boolean) => void;
  isHost?: boolean;
}

/**
 * Microsoft Teams-Style Comprehensive Meeting Settings Modal
 */
export function AudioDeviceSettingsModal({
  room,
  open,
  onOpenChange,
  onSettingsChanged,
  onRecordingSettingsChanged,
  onMeetingOptionsChanged,
  onDataSaverChanged,
  isHost = true,
}: AudioDeviceSettingsProps) {
  const [activeTab, setActiveTab] = useState("devices");

  // Device lists
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);

  // Selected device IDs
  const [selectedMic, setSelectedMic] = useState<string>("");
  const [selectedSpeaker, setSelectedSpeaker] = useState<string>("");
  const [selectedCam, setSelectedCam] = useState<string>("");

  // States
  const [settings, setSettings] = useState<AudioSettingsState>(loadSavedAudioSettings);
  const [recSettings, setRecSettings] = useState<RecordingSettings>(loadSavedRecordingSettings);
  const [meetingOpts, setMeetingOpts] = useState<MeetingOptionsState>(loadSavedMeetingOptions);
  const [mirrorVideo, setMirrorVideo] = useState(true);
  const [dataSaver, setDataSaver] = useState(() => loadSavedDataSaver());
  const [micLevel, setMicLevel] = useState(0);

  const previewStreamRef = useRef<MediaStream | null>(null);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const animationFrameRef = useRef<number | null>(null);

  // Refresh hardware devices
  const refreshDevices = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter((d) => d.kind === "audioinput");
      const speakers = devices.filter((d) => d.kind === "audiooutput");
      const cams = devices.filter((d) => d.kind === "videoinput");

      setAudioInputs(mics);
      setAudioOutputs(speakers);
      setVideoInputs(cams);

      const savedMic = localStorage.getItem("mk_mic_device");
      if (savedMic && mics.some((m) => m.deviceId === savedMic)) {
        setSelectedMic(savedMic);
      } else if (mics.length > 0 && !selectedMic) {
        setSelectedMic(mics[0].deviceId);
      }

      const savedSpeaker = localStorage.getItem("mk_speaker_device");
      if (savedSpeaker && speakers.some((s) => s.deviceId === savedSpeaker)) {
        setSelectedSpeaker(savedSpeaker);
      } else if (speakers.length > 0 && !selectedSpeaker) {
        setSelectedSpeaker(speakers[0].deviceId);
      }

      const savedCam = localStorage.getItem("mk_camera_device");
      if (savedCam && cams.some((c) => c.deviceId === savedCam)) {
        setSelectedCam(savedCam);
      } else if (cams.length > 0 && !selectedCam) {
        setSelectedCam(cams[0].deviceId);
      }
    } catch (err) {
      console.warn("Could not enumerate devices:", err);
    }
  }, [selectedMic, selectedSpeaker, selectedCam]);

  useEffect(() => {
    if (open) {
      void refreshDevices();
      setSettings(loadSavedAudioSettings());
      setRecSettings(loadSavedRecordingSettings());
      setMeetingOpts(loadSavedMeetingOptions());
      const local = loadSavedDataSaver();
      setDataSaver(local);
      void fetchDataSaver().then((remote) => {
        if (remote !== null && remote !== local) {
          setDataSaver(remote);
          saveDataSaverLocal(remote);
          onDataSaverChanged?.(remote);
        }
      });
    }
  }, [open, refreshDevices, onDataSaverChanged]);

  // Live microphone input level meter
  useEffect(() => {
    if (!open || activeTab !== "devices") {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        void audioContextRef.current.close();
        audioContextRef.current = null;
      }
      return;
    }

    let active = true;
    let stream: MediaStream | null = null;

    const setupMicMeter = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: selectedMic ? { exact: selectedMic } : undefined,
            noiseSuppression: settings.noiseSuppression,
            echoCancellation: settings.echoCancellation,
            autoGainControl: settings.autoGainControl,
          },
        });

        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        const ctx = new AudioCtx();
        audioContextRef.current = ctx;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        const source = ctx.createMediaStreamSource(stream);
        source.connect(analyser);

        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        const updateMeter = () => {
          if (!active) return;
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const avg = sum / dataArray.length;
          const percent = Math.min(100, Math.round((avg / 128) * 100));
          setMicLevel(percent);
          animationFrameRef.current = requestAnimationFrame(updateMeter);
        };

        updateMeter();
      } catch {
        setMicLevel(0);
      }
    };

    void setupMicMeter();

    return () => {
      active = false;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        void audioContextRef.current.close();
        audioContextRef.current = null;
      }
    };
  }, [open, activeTab, selectedMic, settings]);

  // Live Camera preview
  useEffect(() => {
    if (!open || activeTab !== "devices") {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
      }
      return;
    }

    let active = true;
    const startCamPreview = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: selectedCam ? { exact: selectedCam } : undefined,
            width: { ideal: 640 },
            height: { ideal: 360 },
          },
        });

        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        previewStreamRef.current = stream;
        if (videoPreviewRef.current) {
          videoPreviewRef.current.srcObject = stream;
        }
      } catch {}
    };

    void startCamPreview();

    return () => {
      active = false;
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
      }
    };
  }, [open, activeTab, selectedCam]);

  const handleMicChange = async (deviceId: string) => {
    setSelectedMic(deviceId);
    localStorage.setItem("mk_mic_device", deviceId);
    if (room) {
      try {
        await room.switchActiveDevice("audioinput", deviceId);
        toast.success("Microphone updated");
      } catch (err: any) {
        toast.error(`Could not switch mic: ${err.message}`);
      }
    }
  };

  const handleSpeakerChange = async (deviceId: string) => {
    setSelectedSpeaker(deviceId);
    localStorage.setItem("mk_speaker_device", deviceId);
    if (room) {
      try {
        await room.switchActiveDevice("audiooutput", deviceId);
        toast.success("Speaker updated");
      } catch (err: any) {
        toast.error(`Could not switch speaker: ${err.message}`);
      }
    }
  };

  const handleCamChange = async (deviceId: string) => {
    setSelectedCam(deviceId);
    localStorage.setItem("mk_camera_device", deviceId);
    if (room) {
      try {
        await room.switchActiveDevice("videoinput", deviceId);
        toast.success("Camera updated");
      } catch (err: any) {
        toast.error(`Could not switch camera: ${err.message}`);
      }
    }
  };

  const applyPreset = (preset: "voice" | "studio" | "aggressive") => {
    let next: AudioSettingsState;
    if (preset === "voice") {
      next = { preset: "voice", noiseSuppression: true, echoCancellation: true, autoGainControl: true, enhancedNoiseCancellation: false };
    } else if (preset === "studio") {
      next = { preset: "studio", noiseSuppression: false, echoCancellation: false, autoGainControl: false, enhancedNoiseCancellation: false };
    } else {
      next = { preset: "aggressive", noiseSuppression: true, echoCancellation: true, autoGainControl: true, enhancedNoiseCancellation: true };
    }
    setSettings(next);
    saveAudioSettings(next);
    onSettingsChanged?.(next);
    toast.success(`Audio preset: ${preset.toUpperCase()}`);
  };

  const updateSetting = (key: keyof AudioSettingsState, val: boolean) => {
    const next = { ...settings, [key]: val };
    setSettings(next);
    saveAudioSettings(next);
    onSettingsChanged?.(next);
  };

  const updateRecSetting = (key: keyof RecordingSettings, val: any) => {
    const next = { ...recSettings, [key]: val };
    setRecSettings(next);
    saveRecordingSettings(next);
    onRecordingSettingsChanged?.(next);
  };

  const updateMeetingOpt = (key: keyof MeetingOptionsState, val: any) => {
    const next = { ...meetingOpts, [key]: val };
    setMeetingOpts(next);
    saveMeetingOptions(next);
    onMeetingOptionsChanged?.(next);
    toast.success("Meeting option updated");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl bg-card text-card-foreground border-border/80 shadow-2xl p-0 overflow-hidden font-sans">
        <DialogHeader className="px-5 pt-4 pb-2 border-b border-border/50">
          <DialogTitle className="flex items-center gap-2 text-[15px] font-semibold">
            <Settings2 className="h-4 w-4 text-primary" />
            Meeting Settings
          </DialogTitle>
          <p className="text-[11px] text-muted-foreground">
            Configure your devices, recording behavior, and host meeting permissions.
          </p>
        </DialogHeader>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full flex flex-col">
          {/* Navigation Bar */}
          <TabsList className="grid w-full grid-cols-4 h-9 rounded-none border-b border-border/40 bg-muted/30 px-3">
            <TabsTrigger value="devices" className="text-[12px] gap-1.5 data-[state=active]:bg-background">
              <Sliders className="h-3.5 w-3.5" /> Devices
            </TabsTrigger>
            <TabsTrigger value="recording" className="text-[12px] gap-1.5 data-[state=active]:bg-background">
              <CircleDot className="h-3.5 w-3.5 text-destructive" /> Recording
            </TabsTrigger>
            <TabsTrigger value="options" className="text-[12px] gap-1.5 data-[state=active]:bg-background">
              <ShieldAlert className="h-3.5 w-3.5" /> Options
            </TabsTrigger>
            <TabsTrigger value="general" className="text-[12px] gap-1.5 data-[state=active]:bg-background">
              <Layers className="h-3.5 w-3.5" /> General
            </TabsTrigger>
          </TabsList>

          <div className="p-5 max-h-[68vh] overflow-y-auto">
            {/* 1. DEVICES TAB */}
            <TabsContent value="devices" className="space-y-4 m-0">
              {/* Microphone Selection */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                    <Mic className="h-3.5 w-3.5 text-primary" /> Microphone
                  </Label>
                  <span className="text-[10px] text-muted-foreground">
                    {audioInputs.length} detected
                  </span>
                </div>
                <Select value={selectedMic} onValueChange={handleMicChange}>
                  <SelectTrigger className="h-8 text-[12px] bg-background">
                    <SelectValue placeholder="Select microphone" />
                  </SelectTrigger>
                  <SelectContent>
                    {audioInputs.map((d) => (
                      <SelectItem key={d.deviceId || "default"} value={d.deviceId} className="text-[12px]">
                        {d.label || `Microphone ${d.deviceId.slice(0, 5)}`}
                      </SelectItem>
                    ))}
                    {audioInputs.length === 0 && (
                      <SelectItem value="default" className="text-[12px]">Default Microphone</SelectItem>
                    )}
                  </SelectContent>
                </Select>

                {/* Live Mic Level VU Meter */}
                <div className="pt-1">
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground mb-1">
                    <span>Microphone input level</span>
                    <span className="font-mono">{micLevel}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full transition-all duration-75 bg-primary"
                      style={{
                        width: `${micLevel}%`,
                        backgroundColor:
                          micLevel > 75 ? "hsl(var(--destructive))" : micLevel > 40 ? "hsl(var(--primary))" : "hsl(var(--success))",
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Speaker Selection */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                    <Volume2 className="h-3.5 w-3.5 text-primary" /> Speaker / Audio Output
                  </Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-5 px-1.5 text-[10px] gap-1 text-primary hover:text-primary"
                    onClick={playSpeakerTestTone}
                  >
                    <Play className="h-2.5 w-2.5 fill-current" /> Test speaker sound
                  </Button>
                </div>
                <Select value={selectedSpeaker} onValueChange={handleSpeakerChange}>
                  <SelectTrigger className="h-8 text-[12px] bg-background">
                    <SelectValue placeholder="Select speaker" />
                  </SelectTrigger>
                  <SelectContent>
                    {audioOutputs.map((d) => (
                      <SelectItem key={d.deviceId || "default"} value={d.deviceId} className="text-[12px]">
                        {d.label || `Speaker ${d.deviceId.slice(0, 5)}`}
                      </SelectItem>
                    ))}
                    {audioOutputs.length === 0 && (
                      <SelectItem value="default" className="text-[12px]">System Default Speaker</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>

              {/* Audio Presets */}
              <div className="space-y-2 pt-2 border-t border-border/50">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  <Sparkles className="h-3 w-3 text-primary" /> Audio Mode Presets
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => applyPreset("voice")}
                    className={`flex flex-col items-center rounded-lg border p-2 text-center transition-all ${
                      settings.preset === "voice"
                        ? "border-primary bg-primary/10 text-foreground shadow-sm"
                        : "border-border/60 bg-background/50 hover:bg-muted text-muted-foreground"
                    }`}
                  >
                    <span className="text-[11px] font-medium">Standard Voice</span>
                    <span className="text-[9px] opacity-70">Balanced voice chat</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset("studio")}
                    className={`flex flex-col items-center rounded-lg border p-2 text-center transition-all ${
                      settings.preset === "studio"
                        ? "border-primary bg-primary/10 text-foreground shadow-sm"
                        : "border-border/60 bg-background/50 hover:bg-muted text-muted-foreground"
                    }`}
                  >
                    <span className="text-[11px] font-medium">Studio / Hi-Fi</span>
                    <span className="text-[9px] opacity-70">Raw fidelity audio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset("aggressive")}
                    className={`flex flex-col items-center rounded-lg border p-2 text-center transition-all ${
                      settings.preset === "aggressive"
                        ? "border-primary bg-primary/10 text-foreground shadow-sm"
                        : "border-border/60 bg-background/50 hover:bg-muted text-muted-foreground"
                    }`}
                  >
                    <span className="text-[11px] font-medium">Anti-Noise</span>
                    <span className="text-[9px] opacity-70">Noisy environments</span>
                  </button>
                </div>
              </div>

              {/* Individual Noise Suppression switches */}
              <div className="space-y-2.5 rounded-xl border border-primary/15 bg-primary/5 p-3">
                <div className="flex items-center justify-between pb-1 border-b border-border">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-primary" />
                    <div>
                      <div className="text-[12px] font-semibold flex items-center gap-1.5">
                        AI Noise Cancellation
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[9px] font-mono text-primary border border-primary/20">
                          Krisp DSP
                        </span>
                      </div>
                      <div className="text-[10px] text-muted-foreground">Neural noise cancellation removes background voices and fans</div>
                    </div>
                  </div>
                  <Switch
                    checked={settings.enhancedNoiseCancellation}
                    onCheckedChange={(checked) => {
                      updateSetting("enhancedNoiseCancellation", checked);
                      void applyAudioSettingsToRoom(room, { ...settings, enhancedNoiseCancellation: checked });
                    }}
                  />
                </div>

                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[12px] font-medium">WebRTC Noise Suppression</div>
                    <div className="text-[10px] text-muted-foreground">Filters out ambient room noise and keyboard typing</div>
                  </div>
                  <Switch
                    checked={settings.noiseSuppression}
                    onCheckedChange={(checked) => {
                      updateSetting("noiseSuppression", checked);
                      void applyAudioSettingsToRoom(room, { ...settings, noiseSuppression: checked });
                    }}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[12px] font-medium">Echo Cancellation</div>
                    <div className="text-[10px] text-muted-foreground">Prevents speaker feedback loop into mic</div>
                  </div>
                  <Switch
                    checked={settings.echoCancellation}
                    onCheckedChange={(checked) => updateSetting("echoCancellation", checked)}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[12px] font-medium">Auto Gain Control</div>
                    <div className="text-[10px] text-muted-foreground">Balances voice volume automatically</div>
                  </div>
                  <Switch
                    checked={settings.autoGainControl}
                    onCheckedChange={(checked) => updateSetting("autoGainControl", checked)}
                  />
                </div>
              </div>

              {/* Camera Selection & Preview */}
              <div className="space-y-2 pt-2 border-t border-border/50">
                <div className="flex items-center justify-between">
                  <Label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                    <Video className="h-3.5 w-3.5 text-primary" /> Camera
                  </Label>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">Mirror preview</span>
                    <Switch checked={mirrorVideo} onCheckedChange={setMirrorVideo} />
                  </div>
                </div>
                <Select value={selectedCam} onValueChange={handleCamChange}>
                  <SelectTrigger className="h-8 text-[12px] bg-background">
                    <SelectValue placeholder="Select camera" />
                  </SelectTrigger>
                  <SelectContent>
                    {videoInputs.map((d) => (
                      <SelectItem key={d.deviceId || "default"} value={d.deviceId} className="text-[12px]">
                        {d.label || `Camera ${d.deviceId.slice(0, 5)}`}
                      </SelectItem>
                    ))}
                    {videoInputs.length === 0 && (
                      <SelectItem value="default" className="text-[12px]">Default Camera</SelectItem>
                    )}
                  </SelectContent>
                </Select>

                <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black border border-border/60 mt-2">
                  <video
                    ref={videoPreviewRef}
                    autoPlay
                    playsInline
                    muted
                    className={`h-full w-full object-cover ${mirrorVideo ? "scale-x-[-1]" : ""}`}
                  />
                  <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-0.5 text-[10px] text-white backdrop-blur">
                    Live camera check
                  </span>
                </div>
              </div>
            </TabsContent>

            {/* 2. RECORDING TAB (NEW) */}
            <TabsContent value="recording" className="space-y-4 m-0">
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-3">
                <div className="flex items-center gap-2 text-[12px] font-medium text-foreground">
                  <CircleDot className="h-4 w-4 text-destructive" />
                  In-Meeting Recording Settings
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Choose how meeting sessions are captured and whether sound is recorded.
                </p>
              </div>

              {/* Recording Mode */}
              <div className="space-y-2">
                <Label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Recording Target / Mode
                </Label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => updateRecSetting("mode", "auto")}
                    className={`flex flex-col items-start rounded-lg border p-2.5 text-left transition-all ${
                      recSettings.mode === "auto"
                        ? "border-primary bg-primary/10 text-foreground shadow-sm"
                        : "border-border/60 bg-background/50 hover:bg-muted text-muted-foreground"
                    }`}
                  >
                    <span className="text-[11px] font-semibold flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-success" /> Auto In-Meet
                    </span>
                    <span className="text-[9px] mt-1 opacity-80 leading-tight">
                      No screen share prompt. Records meeting stage immediately.
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => updateRecSetting("mode", "audio")}
                    className={`flex flex-col items-start rounded-lg border p-2.5 text-left transition-all ${
                      recSettings.mode === "audio"
                        ? "border-primary bg-primary/10 text-foreground shadow-sm"
                        : "border-border/60 bg-background/50 hover:bg-muted text-muted-foreground"
                    }`}
                  >
                    <span className="text-[11px] font-semibold flex items-center gap-1">
                      <Radio className="h-3 w-3 text-sky-400" /> Audio Only
                    </span>
                    <span className="text-[9px] mt-1 opacity-80 leading-tight">
                      Instant sound capture. Zero video, tiny file size.
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => updateRecSetting("mode", "screen")}
                    className={`flex flex-col items-start rounded-lg border p-2.5 text-left transition-all ${
                      recSettings.mode === "screen"
                        ? "border-primary bg-primary/10 text-foreground shadow-sm"
                        : "border-border/60 bg-background/50 hover:bg-muted text-muted-foreground"
                    }`}
                  >
                    <span className="text-[11px] font-semibold flex items-center gap-1">
                      <Monitor className="h-3 w-3 text-amber-400" /> Full Desktop
                    </span>
                    <span className="text-[9px] mt-1 opacity-80 leading-tight">
                      Prompts browser to capture entire screen or external app.
                    </span>
                  </button>
                </div>
              </div>

              {/* Audio switches for recording */}
              <div className="space-y-3 rounded-lg border border-border/50 bg-muted/20 p-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[12px] font-medium flex items-center gap-1.5">
                      <Volume2 className="h-3.5 w-3.5 text-primary" /> Record Audio
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      Include meeting audio in the recording (turn off for silent video)
                    </div>
                  </div>
                  <Switch
                    checked={recSettings.includeAudio}
                    onCheckedChange={(checked) => updateRecSetting("includeAudio", checked)}
                  />
                </div>

                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[12px] font-medium flex items-center gap-1.5">
                      <Mic className="h-3.5 w-3.5 text-primary" /> Include My Microphone
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      Captures your voice along with other attendees
                    </div>
                  </div>
                  <Switch
                    checked={recSettings.includeMyMic}
                    disabled={!recSettings.includeAudio}
                    onCheckedChange={(checked) => updateRecSetting("includeMyMic", checked)}
                  />
                </div>
              </div>

              {/* Cloud storage info */}
              <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                <div className="flex items-center gap-2">
                  <CloudUpload className="h-4 w-4 text-primary" />
                  <div>
                    <div className="text-[12px] font-medium">Cloud Recording Storage</div>
                    <div className="text-[10px] text-muted-foreground">
                      Recordings are automatically saved to cloud storage and appear in your dashboard.
                    </div>
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* 3. MEETING OPTIONS TAB (Microsoft Teams Style Host Permissions) */}
            <TabsContent value="options" className="space-y-4 m-0">
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                    Who can present / share screen?
                  </Label>
                  <Select
                    value={meetingOpts.whoCanShare}
                    onValueChange={(val) => updateMeetingOpt("whoCanShare", val)}
                  >
                    <SelectTrigger className="h-8 text-[12px] bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="everyone" className="text-[12px]">Everyone in meeting</SelectItem>
                      <SelectItem value="host" className="text-[12px]">Host & co-hosts only</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-3 rounded-lg border border-border/50 bg-muted/20 p-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[12px] font-medium">Allow Attendees to Unmute</div>
                      <div className="text-[10px] text-muted-foreground">
                        When disabled, only host can grant speaking permission
                      </div>
                    </div>
                    <Switch
                      checked={meetingOpts.allowAttendeesUnmute}
                      onCheckedChange={(checked) => updateMeetingOpt("allowAttendeesUnmute", checked)}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[12px] font-medium">Meeting In-Call Chat</div>
                      <div className="text-[10px] text-muted-foreground">
                        Enable or disable chat sidebar for participants
                      </div>
                    </div>
                    <Switch
                      checked={meetingOpts.allowChat}
                      onCheckedChange={(checked) => updateMeetingOpt("allowChat", checked)}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[12px] font-medium">Live Emoji Reactions</div>
                      <div className="text-[10px] text-muted-foreground">
                        Allow participants to react with 👍, ❤️, 🎉
                      </div>
                    </div>
                    <Switch
                      checked={meetingOpts.allowReactions}
                      onCheckedChange={(checked) => updateMeetingOpt("allowReactions", checked)}
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[12px] font-medium">Guest Lobby (Knock Admission)</div>
                      <div className="text-[10px] text-muted-foreground">
                        External guests must knock and be admitted by host
                      </div>
                    </div>
                    <Switch
                      checked={meetingOpts.requireGuestKnock}
                      onCheckedChange={(checked) => updateMeetingOpt("requireGuestKnock", checked)}
                    />
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* 4. GENERAL TAB */}
            <TabsContent value="general" className="space-y-4 m-0">
              <div className="space-y-3 rounded-lg border border-border/50 bg-muted/20 p-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[12px] font-medium">Data Saver / Low Bandwidth Mode</div>
                    <div className="text-[10px] text-muted-foreground">
                      Reduces incoming video resolution to prioritize voice stability
                    </div>
                  </div>
                  <Switch
                    checked={dataSaver}
                    onCheckedChange={(v) => {
                      setDataSaver(v);
                      void persistDataSaver(v);
                      onDataSaverChanged?.(v);
                      toast.success(v ? "Data Saver enabled — lowering remote video quality" : "Data Saver disabled — full quality restored");
                    }}
                  />
                </div>
              </div>

              <div className="rounded-lg border border-border/50 bg-background/50 p-3 text-[11px] text-muted-foreground space-y-1">
                <div className="font-semibold text-foreground">Markom Workplace Calling</div>
                <p>Version 2.4.0 · WebRTC Engine via SFU</p>
                <p>All client-side audio processing uses 48kHz floating-point Web Audio DSP.</p>
              </div>
            </TabsContent>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

/** Quick popover right next to Mic button - Distinct standout theme */
export function QuickMicPopover({
  room,
  children,
  onOpenSettings,
}: {
  room?: Room | null;
  children: React.ReactNode;
  onOpenSettings: () => void;
}) {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [activeMic, setActiveMic] = useState<string>("");
  const [settings, setSettings] = useState<AudioSettingsState>(loadSavedAudioSettings);
  const [open, setOpen] = useState(false);
  const [micLevel, setMicLevel] = useState(0);

  const audioContextRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((devs) => {
        const audioDevs = devs.filter((d) => d.kind === "audioinput");
        setMics(audioDevs);
        const saved = localStorage.getItem("mk_mic_device");
        if (saved && audioDevs.some((d) => d.deviceId === saved)) {
          setActiveMic(saved);
        } else if (audioDevs.length > 0) {
          setActiveMic(audioDevs[0].deviceId);
        }
      })
      .catch(() => {});
    setSettings(loadSavedAudioSettings());
  }, [open]);

  // Live mic meter for QuickMicPopover
  useEffect(() => {
    if (!open) {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        void audioContextRef.current.close();
        audioContextRef.current = null;
      }
      return;
    }

    let active = true;
    let stream: MediaStream | null = null;

    const setupMeter = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: activeMic ? { exact: activeMic } : undefined,
            noiseSuppression: settings.noiseSuppression,
            echoCancellation: settings.echoCancellation,
            autoGainControl: settings.autoGainControl,
          },
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        const ctx = new AudioCtx();
        audioContextRef.current = ctx;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        const source = ctx.createMediaStreamSource(stream);
        source.connect(analyser);

        const data = new Uint8Array(analyser.frequencyBinCount);
        const loop = () => {
          if (!active) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / data.length;
          setMicLevel(Math.min(100, Math.round((avg / 128) * 100)));
          animFrameRef.current = requestAnimationFrame(loop);
        };
        loop();
      } catch {
        setMicLevel(0);
      }
    };

    void setupMeter();

    return () => {
      active = false;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        void audioContextRef.current.close();
        audioContextRef.current = null;
      }
    };
  }, [open, activeMic, settings]);

  const selectMic = async (deviceId: string) => {
    setActiveMic(deviceId);
    localStorage.setItem("mk_mic_device", deviceId);
    if (room) {
      try {
        await room.switchActiveDevice("audioinput", deviceId);
        toast.success("Microphone switched");
      } catch (e: any) {
        toast.error(`Failed to switch: ${e.message}`);
      }
    }
    setOpen(false);
  };

  const toggleNoiseCancellation = (checked: boolean) => {
    const next: AudioSettingsState = {
      ...settings,
      enhancedNoiseCancellation: checked,
      noiseSuppression: checked || settings.noiseSuppression,
    };
    setSettings(next);
    saveAudioSettings(next);
    void applyAudioSettingsToRoom(room, next);
    toast.success(checked ? "Krisp AI Noise Cancellation enabled" : "Noise Cancellation disabled");
  };

  const setPreset = (preset: "voice" | "studio" | "aggressive") => {
    const next: AudioSettingsState = {
      ...settings,
      preset,
      noiseSuppression: preset !== "studio",
      echoCancellation: preset !== "studio",
      autoGainControl: preset !== "studio",
      enhancedNoiseCancellation: preset === "aggressive" || (preset === "voice" && settings.enhancedNoiseCancellation),
    };
    setSettings(next);
    saveAudioSettings(next);
    void applyAudioSettingsToRoom(room, next);
    toast.success(`Preset: ${preset.toUpperCase()}`);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        side="top"
        align="center"
        className="w-80 p-3.5 bg-popover text-popover-foreground border border-border rounded-xl shadow-2xl space-y-3 z-[90] font-sans"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border pb-2 px-0.5">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-primary/10 border border-primary/20 text-primary">
              <Mic className="h-3.5 w-3.5" />
            </div>
            <span className="text-[12px] font-semibold tracking-wide">Microphone &amp; Sound</span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground rounded-md transition-colors"
            onClick={() => {
              setOpen(false);
              onOpenSettings();
            }}
          >
            Full settings
          </Button>
        </div>

        {/* Microphone device selection list */}
        <div className="space-y-1">
          <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-0.5">
            Active Mic ({mics.length})
          </div>
          <div className="max-h-36 overflow-y-auto space-y-1 pr-1 scrollbar-thin">
            {mics.map((m) => {
              const isSelected = m.deviceId === activeMic;
              return (
                <button
                  key={m.deviceId}
                  type="button"
                  onClick={() => selectMic(m.deviceId)}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[11px] transition-all ${
                    isSelected
                      ? "bg-primary/10 border border-primary/20 text-foreground font-medium shadow-sm"
                      : "border border-transparent hover:bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span className="truncate mr-2">
                    {m.label || `Microphone ${m.deviceId.slice(0, 5)}`}
                  </span>
                  {isSelected && (
                    <div className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </div>
                  )}
                </button>
              );
            })}
            {mics.length === 0 && (
              <p className="p-2 text-center text-[10px] text-muted-foreground">No microphones detected</p>
            )}
          </div>
        </div>

        {/* Live Input Level VU Meter */}
        <div className="space-y-1 px-0.5">
          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Input volume</span>
            <span className="font-mono">{micLevel}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted border border-border">
            <div
              className="h-full rounded-full transition-all duration-75"
              style={{
                width: `${micLevel}%`,
                backgroundColor:
                  micLevel > 75 ? "hsl(var(--destructive))" : micLevel > 40 ? "hsl(var(--primary))" : "hsl(var(--success))",
              }}
            />
          </div>
        </div>

        {/* Noise Cancellation Krisp Toggle */}
        <div className="flex items-center justify-between rounded-lg bg-muted/40 border border-border p-2.5 shadow-sm">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-primary/10 border border-primary/20 text-primary">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <div>
              <div className="text-[11px] font-semibold flex items-center gap-1.5">
                Noise Cancellation
                <span className="rounded bg-primary/10 px-1 py-0.5 text-[9px] font-mono text-primary border border-primary/20">
                  Krisp AI
                </span>
              </div>
              <div className="text-[9px] text-muted-foreground">Removes barking, typing &amp; voices</div>
            </div>
          </div>
          <Switch
            checked={settings.enhancedNoiseCancellation}
            onCheckedChange={toggleNoiseCancellation}
          />
        </div>

        {/* Audio Presets */}
        <div className="pt-0.5">
          <div className="text-[10px] font-medium text-muted-foreground mb-1.5 px-0.5">Audio Tuning Mode</div>
          <div className="grid grid-cols-3 gap-1.5">
            {(["voice", "studio", "aggressive"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPreset(p)}
                className={`rounded-lg border py-1.5 px-1 text-[10px] font-medium transition-all ${
                  settings.preset === p
                    ? "bg-primary text-primary-foreground border-primary shadow-sm"
                    : "bg-muted border-border text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                }`}
              >
                {p === "voice" ? "Standard" : p === "studio" ? "Studio" : "Anti-Noise"}
              </button>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

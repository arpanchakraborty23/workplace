import { toast } from "sonner";
import { apiUpload, apiCreate, apiList, apiUpdate } from "@/lib/api";
import { Track, type Room } from "livekit-client";
export interface RecordingSettings {
  mode: "auto" | "audio" | "screen";
  includeAudio: boolean;
  includeMyMic: boolean;
  autoDownload: boolean;
  autoUpload: boolean;
}

export const DEFAULT_RECORDING_SETTINGS: RecordingSettings = {
  mode: "auto",
  includeAudio: true,
  includeMyMic: true,
  autoDownload: true,
  autoUpload: true,
};

export function loadSavedRecordingSettings(): RecordingSettings {
  try {
    const mode = (localStorage.getItem("mk_rec_mode") as any) || "auto";
    const includeAudio = localStorage.getItem("mk_rec_audio") !== "false";
    const includeMyMic = localStorage.getItem("mk_rec_my_mic") !== "false";
    const autoDownload = localStorage.getItem("mk_rec_auto_download") !== "false";
    const autoUpload = localStorage.getItem("mk_rec_auto_upload") !== "false";
    return {
      mode: ["auto", "audio", "screen"].includes(mode) ? mode : "auto",
      includeAudio,
      includeMyMic,
      autoDownload,
      autoUpload,
    };
  } catch {
    return DEFAULT_RECORDING_SETTINGS;
  }
}

export function saveRecordingSettings(settings: RecordingSettings) {
  try {
    localStorage.setItem("mk_rec_mode", settings.mode);
    localStorage.setItem("mk_rec_audio", String(settings.includeAudio));
    localStorage.setItem("mk_rec_my_mic", String(settings.includeMyMic));
    localStorage.setItem("mk_rec_auto_download", String(settings.autoDownload));
    localStorage.setItem("mk_rec_auto_upload", String(settings.autoUpload));
  } catch {}
}

export interface RecordingOptions {
  roomName: string;
  room?: Room | null;
  settings?: RecordingSettings;
  onStateChange?: (isRecording: boolean, elapsedSeconds: number) => void;
}

export class MeetingRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private displayStream: MediaStream | null = null;
  private micStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private timerInterval: any = null;
  private animationFrameId: number | null = null;
  private offscreenCanvas: HTMLCanvasElement | null = null;
  private canvasCtx: CanvasRenderingContext2D | null = null;
  private tempVideoElements: HTMLVideoElement[] = [];
  private elapsedSeconds = 0;
  private isRecording = false;

  constructor(private options: RecordingOptions) {}

  public get recording(): boolean {
    return this.isRecording;
  }

  public get elapsed(): number {
    return this.elapsedSeconds;
  }

  public updateSettings(newSettings: RecordingSettings) {
    this.options.settings = newSettings;
  }

  public async start(): Promise<boolean> {
    if (this.isRecording) return true;

    const settings = this.options.settings || loadSavedRecordingSettings();

    try {
      let finalStream: MediaStream;

      if (settings.mode === "audio") {
        // ---- 1. AUDIO-ONLY RECORDING (Instant, 0 video, 0 prompts) ----
        finalStream = await this.setupAudioOnlyStream(settings);
      } else if (settings.mode === "screen") {
        // ---- 2. FULL DESKTOP / SCREEN RECORDING (Browser prompt) ----
        finalStream = await this.setupScreenStream(settings);
      } else {
        // ---- 3. AUTOMATIC IN-MEETING RECORDING (Default: 0 prompts!) ----
        finalStream = await this.setupAutoMeetingStream(settings);
      }

      // Select supported container / mime type
      const mimeTypes = [
        settings.mode === "audio"
          ? "audio/webm;codecs=opus"
          : "video/webm;codecs=vp9,opus",
        settings.mode === "audio" ? "audio/webm" : "video/webm;codecs=vp8,opus",
        settings.mode === "audio" ? "audio/mp4" : "video/webm",
        settings.mode === "audio" ? "audio/ogg" : "video/mp4",
      ];
      let selectedMime = "";
      for (const mime of mimeTypes) {
        if (MediaRecorder.isTypeSupported(mime)) {
          selectedMime = mime;
          break;
        }
      }

      this.mediaRecorder = new MediaRecorder(
        finalStream,
        selectedMime ? { mimeType: selectedMime } : undefined,
      );
      this.recordedChunks = [];

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          this.recordedChunks.push(event.data);
        }
      };

      this.mediaRecorder.start(1000); // 1-second chunks
      this.isRecording = true;
      this.elapsedSeconds = 0;

      this.timerInterval = setInterval(() => {
        this.elapsedSeconds++;
        this.options.onStateChange?.(true, this.elapsedSeconds);
      }, 1000);

      this.options.onStateChange?.(true, 0);
      toast.success(
        settings.mode === "audio"
          ? "Audio recording started"
          : "Automatic meeting recording started",
      );
      return true;
    } catch (err: any) {
      this.cleanup();
      if (err.name === "NotAllowedError" || err.message?.includes("Permission denied")) {
        toast.info("Recording cancelled — permission was not granted");
      } else {
        toast.error(`Could not start recording: ${err.message || "Unknown error"}`);
      }
      return false;
    }
  }

  /**
   * AUTOMATIC IN-MEETING RECORDER (NO SCREEN SHARE PROMPTS)
   * Captures the meeting stage directly onto an offscreen canvas at 30 FPS,
   * mixed with participant audio (if enabled).
   */
  private async setupAutoMeetingStream(settings: RecordingSettings): Promise<MediaStream> {
    const width = 1280;
    const height = 720;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    this.offscreenCanvas = canvas;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Could not initialize canvas recording context");
    this.canvasCtx = ctx;

    // Connect video elements for any active participant tracks
    this.tempVideoElements = [];
    const activeVideoSources: { name: string; video: HTMLVideoElement }[] = [];

    // Helper to wire track to hidden video
    const attachTrack = (track: MediaStreamTrack, name: string) => {
      const v = document.createElement("video");
      v.autoplay = true;
      v.muted = true;
      v.playsInline = true;
      v.srcObject = new MediaStream([track]);
      void v.play().catch(() => {});
      this.tempVideoElements.push(v);
      activeVideoSources.push({ name, video: v });
    };

    if (this.options.room) {
      // 1. Screen share tracks have highest priority
      this.options.room.remoteParticipants.forEach((p) => {
        p.videoTrackPublications.forEach((pub) => {
          if (pub.source === Track.Source.ScreenShare && pub.track?.mediaStreamTrack) {
            attachTrack(pub.track.mediaStreamTrack, `${p.name || p.identity} (Screen)`);
          }
        });
      });
      this.options.room.localParticipant.videoTrackPublications.forEach((pub) => {
        if (pub.source === Track.Source.ScreenShare && pub.track?.mediaStreamTrack) {
          attachTrack(pub.track.mediaStreamTrack, "Your Screen");
        }
      });

      // 2. Camera tracks
      if (activeVideoSources.length === 0) {
        this.options.room.remoteParticipants.forEach((p) => {
          p.videoTrackPublications.forEach((pub) => {
            if (pub.source === Track.Source.Camera && pub.track?.mediaStreamTrack) {
              attachTrack(pub.track.mediaStreamTrack, p.name || p.identity);
            }
          });
        });
        this.options.room.localParticipant.videoTrackPublications.forEach((pub) => {
          if (pub.source === Track.Source.Camera && pub.track?.mediaStreamTrack) {
            attachTrack(pub.track.mediaStreamTrack, `${this.options.room?.localParticipant.name || "You"} (You)`);
          }
        });
      }
    }

    // Start canvas render animation loop
    const roomTitle = this.options.roomName || "Markom Workplace Meeting";
    const startTime = Date.now();

    const drawFrame = () => {
      if (!this.isRecording && this.timerInterval === null && this.elapsedSeconds > 0) return;

      // Draw background
      ctx.fillStyle = "#0a0e14";
      ctx.fillRect(0, 0, width, height);

      // Draw active video sources or stylized placeholder
      if (activeVideoSources.length > 0) {
        const count = activeVideoSources.length;
        if (count === 1) {
          // Single full view
          const source = activeVideoSources[0];
          if (source.video.readyState >= 2) {
            ctx.drawImage(source.video, 0, 0, width, height);
          } else {
            this.drawPlaceholderCard(ctx, width / 2, height / 2, source.name);
          }
        } else {
          // Grid view
          const cols = count <= 2 ? 2 : count <= 4 ? 2 : 3;
          const rows = Math.ceil(count / cols);
          const cellW = width / cols;
          const cellH = height / rows;

          activeVideoSources.forEach((src, idx) => {
            const c = idx % cols;
            const r = Math.floor(idx / cols);
            const x = c * cellW;
            const y = r * cellH;

            if (src.video.readyState >= 2) {
              ctx.drawImage(src.video, x + 4, y + 4, cellW - 8, cellH - 8);
            } else {
              this.drawPlaceholderCard(ctx, x + cellW / 2, y + cellH / 2, src.name);
            }

            // Label tag
            ctx.fillStyle = "rgba(0, 0, 0, 0.65)";
            ctx.fillRect(x + 12, y + cellH - 32, 160, 20);
            ctx.fillStyle = "#ffffff";
            ctx.font = "11px Inter, sans-serif";
            ctx.fillText(src.name, x + 18, y + cellH - 18);
          });
        }
      } else {
        // Clean branded meeting stage card when cameras are off
        this.drawMeetingStage(ctx, width, height, roomTitle);
      }

      // Top-Left Watermark
      ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
      ctx.fillRect(16, 16, 260, 36);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.15)";
      ctx.strokeRect(16, 16, 260, 36);

      ctx.fillStyle = "#38bdf8";
      ctx.font = "bold 13px Inter, sans-serif";
      ctx.fillText("Markom Workplace", 26, 38);

      // Top-Right Live REC Badge
      const sec = Math.floor((Date.now() - startTime) / 1000);
      const mm = String(Math.floor(sec / 60)).padStart(2, "0");
      const ss = String(sec % 60).padStart(2, "0");

      ctx.fillStyle = "rgba(234, 67, 53, 0.25)";
      ctx.fillRect(width - 120, 16, 104, 30);
      ctx.strokeStyle = "rgba(234, 67, 53, 0.6)";
      ctx.strokeRect(width - 120, 16, 104, 30);

      // Pulsing red dot
      ctx.fillStyle = "#ea4335";
      ctx.beginPath();
      ctx.arc(width - 104, 31, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 12px Inter, monospace";
      ctx.fillText(`REC ${mm}:${ss}`, width - 92, 35);

      this.animationFrameId = requestAnimationFrame(drawFrame);
    };

    drawFrame();

    // Capture the canvas stream at 30 fps without any browser prompt
    const canvasStream = (canvas as any).captureStream ? (canvas as any).captureStream(30) : null;
    if (!canvasStream) throw new Error("Canvas video capture is not supported in this browser");

    const videoTrack = canvasStream.getVideoTracks()[0];

    // Mix audio if enabled
    const audioTracks = settings.includeAudio ? await this.mixAudioTracks(settings) : [];

    return new MediaStream([videoTrack, ...audioTracks]);
  }

  private drawMeetingStage(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    title: string,
  ) {
    // Subtle background gradient
    const grad = ctx.createRadialGradient(w / 2, h / 2, 80, w / 2, h / 2, w / 1.5);
    grad.addColorStop(0, "#16202c");
    grad.addColorStop(1, "#0a0e14");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Center participant / meeting circle
    const cx = w / 2;
    const cy = h / 2 - 20;

    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.arc(cx, cy, 64, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.15)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Initial
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 42px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const initial = (title[0] || "M").toUpperCase();
    ctx.fillText(initial, cx, cy);

    // Title text
    ctx.font = "bold 18px Inter, sans-serif";
    ctx.fillText(title, cx, cy + 95);

    ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
    ctx.font = "12px Inter, sans-serif";
    ctx.fillText("Active Meeting Recording", cx, cy + 120);

    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
  }

  private drawPlaceholderCard(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    name: string,
  ) {
    ctx.fillStyle = "#16202c";
    ctx.beginPath();
    ctx.arc(cx, cy, 40, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 20px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((name[0] || "U").toUpperCase(), cx, cy);
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
  }

  /**
   * AUDIO-ONLY RECORDING STREAM
   */
  private async setupAudioOnlyStream(settings: RecordingSettings): Promise<MediaStream> {
    const audioTracks = await this.mixAudioTracks(settings);
    if (audioTracks.length === 0) {
      throw new Error("No audio tracks available to record. Please ensure microphone is permitted or audio is enabled.");
    }
    return new MediaStream(audioTracks);
  }

  /**
   * FULL DESKTOP / SCREEN SHARING STREAM (Prompts user via browser dialog)
   */
  private async setupScreenStream(settings: RecordingSettings): Promise<MediaStream> {
    this.displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: "browser" } as any,
      audio: settings.includeAudio,
    });

    const videoTrack = this.displayStream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        if (this.isRecording) void this.stop();
      };
    }

    const audioTracks: MediaStreamTrack[] = [];
    if (settings.includeAudio) {
      const mixed = await this.mixAudioTracks(settings, this.displayStream.getAudioTracks());
      audioTracks.push(...mixed);
    }

    return new MediaStream([videoTrack, ...audioTracks]);
  }

  /**
   * MIX MULTI-TRACK AUDIO: Local Mic + Remote LiveKit Attendees + Optional Display Audio
   */
  private async mixAudioTracks(
    settings: RecordingSettings,
    additionalTracks: MediaStreamTrack[] = [],
  ): Promise<MediaStreamTrack[]> {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      this.audioContext = new AudioCtx();
      const destination = this.audioContext.createMediaStreamDestination();

      // 1. Add extra input tracks (e.g. system display audio)
      additionalTracks.forEach((t) => {
        try {
          const s = this.audioContext!.createMediaStreamSource(new MediaStream([t]));
          s.connect(destination);
        } catch {}
      });

      // 2. Add local microphone (if requested)
      if (settings.includeMyMic) {
        try {
          this.micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          const micSource = this.audioContext.createMediaStreamSource(this.micStream);
          micSource.connect(destination);
        } catch {
          console.info("Local microphone not captured for recording");
        }
      }

      // 3. Add all remote LiveKit participant tracks
      if (this.options.room) {
        this.options.room.remoteParticipants.forEach((participant) => {
          participant.audioTrackPublications.forEach((pub) => {
            if (pub.track && pub.track.mediaStreamTrack) {
              try {
                const remoteStream = new MediaStream([pub.track.mediaStreamTrack]);
                const remoteSource = this.audioContext!.createMediaStreamSource(remoteStream);
                remoteSource.connect(destination);
              } catch {}
            }
          });
        });
      }

      return destination.stream.getAudioTracks();
    } catch (e) {
      console.warn("Audio mixing fallback:", e);
      return [];
    }
  }

  public async stop(): Promise<Blob | null> {
    if (!this.isRecording || !this.mediaRecorder) {
      return null;
    }

    const settings = this.options.settings || loadSavedRecordingSettings();

    return new Promise<Blob | null>((resolve) => {
      this.mediaRecorder!.onstop = async () => {
        const mime = this.mediaRecorder?.mimeType || "video/webm";
        const isAudioOnly = settings.mode === "audio" || mime.startsWith("audio/");
        const extension = isAudioOnly
          ? mime.includes("mp4") ? "m4a" : "webm"
          : mime.includes("mp4") ? "mp4" : "webm";

        const blob = new Blob(this.recordedChunks, { type: mime });

        const safeRoom = this.options.roomName.replace(/[^a-zA-Z0-9_-]/g, "_") || "meeting";
        const dateStr = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        const filename = `recording-${safeRoom}-${dateStr}.${extension}`;

        // 1. Auto-download to device (if enabled)
        if (settings.autoDownload && blob.size > 0) {
          try {
            const downloadUrl = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.style.display = "none";
            a.href = downloadUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
              document.body.removeChild(a);
              URL.revokeObjectURL(downloadUrl);
            }, 2000);
            toast.success("Recording downloaded to your device");
          } catch (downloadErr) {
            console.warn("Local download failed:", downloadErr);
          }
        }

        // 2. Auto-upload to backend workplace files (if enabled)
        const token = localStorage.getItem("mk_token");
        if (settings.autoUpload && token && blob.size > 0) {
          try {
            const file = new File([blob], filename, { type: mime });
            const path = `recordings/${filename}`;
            const uploadRes = await apiUpload("workplace-files", file, path);
            if (uploadRes?.path || uploadRes?.url) {
              
              const rawUser = localStorage.getItem("mk_user");
              const userObj = rawUser ? JSON.parse(rawUser) : null;
              const userId = userObj?.user?.id || userObj?.id;

              if (userId) {
                try {
                  await apiCreate("workplace_files", {
                    uploaded_by: userId,
                    project_id: null,
                    client_id: null,
                    file_name: filename,
                    file_path: path,
                    file_size: file.size,
                    mime_type: file.type || "video/webm",
                    version: 1,
                    visibility: "private"
                  });

                  const meetings = (await apiList("meetings", "")) as any[];
                  const meeting = meetings?.find((m: any) => m.meeting_link === this.options.roomName || m.title === this.options.roomName || m.id === this.options.roomName);
                  if (meeting && meeting.id) {
                    await apiUpdate("meetings", `eq__id=${meeting.id}`, { recording_url: path });
                  }
                } catch (dbErr) {
                  console.info("Could not save to DB:", dbErr);
                }
              }

              toast.success("Recording saved to Workplace files");
            }
          } catch (uploadErr) {
            console.info("Cloud storage upload notice:", uploadErr);
          }
        }

        this.cleanup();
        resolve(blob);
      };

      try {
        this.mediaRecorder!.stop();
      } catch {
        this.cleanup();
        resolve(null);
      }
    });
  }

  private cleanup() {
    this.isRecording = false;
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.elapsedSeconds = 0;
    this.options.onStateChange?.(false, 0);

    if (this.displayStream) {
      this.displayStream.getTracks().forEach((t) => t.stop());
      this.displayStream = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    this.tempVideoElements.forEach((v) => {
      try {
        v.pause();
        v.srcObject = null;
      } catch {}
    });
    this.tempVideoElements = [];

    if (this.audioContext && this.audioContext.state !== "closed") {
      try {
        void this.audioContext.close();
      } catch {}
      this.audioContext = null;
    }
    this.offscreenCanvas = null;
    this.canvasCtx = null;
    this.mediaRecorder = null;
    this.recordedChunks = [];
  }
}

import { useState, useRef, useEffect, useCallback } from "react";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  AlertCircle,
  RefreshCw,
  Download,
  ExternalLink,
  FastForward,
  Rewind,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface VideoPlayerProps {
  src: string;
  fallbackUrls?: string[];
  poster?: string;
  title?: string;
  prompt?: string;
  className?: string;
  autoPlay?: boolean;
  loop?: boolean;
  onFullScreenChange?: (isFullscreen: boolean) => void;
}

function formatTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return "00:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

export function VideoPlayer({
  src,
  fallbackUrls = [],
  poster,
  title,
  prompt,
  className,
  autoPlay = false,
  loop = true,
  onFullScreenChange,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [currentSrcIndex, setCurrentSrcIndex] = useState(0);
  const candidateUrls = useRef<string[]>([]);

  useEffect(() => {
    const list = [src, ...fallbackUrls].filter(Boolean);
    const sanitizedList = list.map((u) => {
      if (typeof u === "string" && u.includes("commondatastorage.googleapis.com")) {
        return "/videos/sample_flower.mp4";
      }
      return u;
    });
    candidateUrls.current = Array.from(new Set(sanitizedList));
    setCurrentSrcIndex(0);
    setHasError(false);
  }, [src, fallbackUrls]);

  const activeUrl = candidateUrls.current[currentSrcIndex] || src;

  useEffect(() => {
    if (videoRef.current && activeUrl) {
      setIsLoading(true);
      setHasError(false);
      videoRef.current.load();
    }
  }, [activeUrl]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [showControls, setShowControls] = useState(true);
  const controlsTimeoutRef = useRef<number | null>(null);

  const handleMouseMove = () => {
    setShowControls(true);
    if (controlsTimeoutRef.current) {
      window.clearTimeout(controlsTimeoutRef.current);
    }
    if (isPlaying) {
      controlsTimeoutRef.current = window.setTimeout(() => {
        setShowControls(false);
      }, 2500);
    }
  };

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      video.play().catch((err) => {
        console.warn("Video play failed:", err);
      });
    } else {
      video.pause();
    }
  }, []);

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    setCurrentTime(video.currentTime);
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    setDuration(video.duration || 0);
    setIsLoading(false);
    setHasError(false);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;
    const newTime = parseFloat(e.target.value);
    video.currentTime = newTime;
    setCurrentTime(newTime);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    const newVol = parseFloat(e.target.value);
    setVolume(newVol);
    setIsMuted(newVol === 0);
    if (video) {
      video.volume = newVol;
      video.muted = newVol === 0;
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    video.muted = nextMuted;
    if (nextMuted) {
      video.volume = 0;
    } else {
      video.volume = volume || 1;
    }
  };

  const changeSpeed = (rate: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = rate;
    setPlaybackRate(rate);
  };

  const seekRelative = (seconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + seconds));
  };

  const toggleFullscreen = async () => {
    const container = containerRef.current;
    if (!container) return;

    try {
      if (!document.fullscreenElement) {
        await container.requestFullscreen();
        setIsFullscreen(true);
        onFullScreenChange?.(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
        onFullScreenChange?.(false);
      }
    } catch (e) {
      console.warn("Fullscreen toggle error:", e);
    }
  };

  useEffect(() => {
    const onFsChange = () => {
      const isFs = Boolean(document.fullscreenElement);
      setIsFullscreen(isFs);
      onFullScreenChange?.(isFs);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, [onFullScreenChange]);

  const handleVideoError = () => {
    const nextIndex = currentSrcIndex + 1;
    if (nextIndex < candidateUrls.current.length) {
      console.warn(
        `Video source ${candidateUrls.current[currentSrcIndex]} failed, trying fallback: ${candidateUrls.current[nextIndex]}`
      );
      setCurrentSrcIndex(nextIndex);
      setIsLoading(true);
      setHasError(false);
    } else {
      console.error("All video playback sources exhausted.");
      setHasError(true);
      setIsLoading(false);
      setIsPlaying(false);
    }
  };

  const retryPlayback = () => {
    setHasError(false);
    setIsLoading(true);
    setCurrentSrcIndex(0);
    if (videoRef.current) {
      videoRef.current.load();
      videoRef.current.play().catch(() => {});
    }
  };

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => isPlaying && setShowControls(false)}
      className={cn(
        "relative group select-none rounded-2xl overflow-hidden bg-black flex flex-col items-center justify-center border border-border/70 shadow-lg transition-all",
        isFullscreen ? "w-screen h-screen rounded-none border-0 fixed inset-0 z-50" : "w-full aspect-video",
        className
      )}
    >
      {/* HTML5 Video Element */}
      <video
        ref={videoRef}
        src={activeUrl}
        poster={poster}
        autoPlay={autoPlay}
        loop={loop}
        playsInline
        preload="metadata"
        onClick={togglePlay}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onWaiting={() => setIsLoading(true)}
        onPlaying={() => setIsLoading(false)}
        onError={handleVideoError}
        className={cn(
          "w-full h-full object-cover cursor-pointer transition-opacity",
          isFullscreen ? "object-contain max-h-screen" : ""
        )}
      />

      {/* Top Header Overlay (Badge + Title) */}
      <div
        className={cn(
          "absolute top-0 inset-x-0 p-3 flex items-center justify-between pointer-events-none transition-opacity duration-200 z-20 bg-gradient-to-b from-black/70 via-black/30 to-transparent",
          showControls || !isPlaying ? "opacity-100" : "opacity-0"
        )}
      >
        <div className="flex items-center gap-2 pointer-events-auto">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/30 backdrop-blur-md">
            <Sparkles className="h-3 w-3 text-rose-400" />
            Veo 2 • 60 FPS
          </span>
          {title && (
            <span className="text-[12px] font-medium text-white/90 truncate max-w-[260px] drop-shadow-sm">
              {title}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          <a
            href={activeUrl}
            target="_blank"
            rel="noreferrer"
            download="ai-generated-video.mp4"
            className="p-1.5 rounded-lg bg-black/50 hover:bg-black/80 text-white/80 hover:text-white border border-white/15 backdrop-blur-md transition-colors"
            title="Download MP4 Video"
          >
            <Download className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Center Play/Pause / Loading / Error Overlay */}
      {isLoading && !hasError && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 pointer-events-none z-10">
          <div className="flex flex-col items-center gap-2">
            <RefreshCw className="h-8 w-8 text-white/80 animate-spin" />
            <span className="text-[11px] font-medium text-white/80">Loading video...</span>
          </div>
        </div>
      )}

      {hasError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 p-4 text-center z-30">
          <AlertCircle className="h-10 w-10 text-rose-400 mb-2" />
          <h4 className="text-[14px] font-semibold text-white">Playback Error</h4>
          <p className="text-[12px] text-zinc-400 max-w-sm mt-1 mb-4">
            Could not stream video directly. Try retrying the player or open the source in a new tab.
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={retryPlayback}
              className="gap-1.5 text-[12px] h-8 bg-white/10 hover:bg-white/20 text-white border-white/20"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry Player
            </Button>
            <a
              href={activeUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 h-8"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Direct Link
            </a>
          </div>
        </div>
      )}

      {/* Big Animated Center Play Button when Paused */}
      {!isPlaying && !isLoading && !hasError && (
        <button
          type="button"
          onClick={togglePlay}
          className="absolute inset-0 m-auto h-14 w-14 rounded-full bg-rose-600/90 hover:bg-rose-600 hover:scale-110 text-white flex items-center justify-center shadow-2xl backdrop-blur-md transition-all z-20 cursor-pointer"
          title="Play Video"
        >
          <Play className="h-6 w-6 ml-1 fill-white" />
        </button>
      )}

      {/* Bottom Controls Bar (Clean, Compact, No Extra Dead Space) */}
      <div
        className={cn(
          "absolute bottom-0 inset-x-0 p-3 pt-8 bg-gradient-to-t from-black/95 via-black/50 to-transparent transition-opacity duration-200 z-20 flex flex-col gap-2",
          showControls || !isPlaying ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
      >
        {/* Seek / Progress Bar */}
        <div className="relative flex items-center w-full group/slider cursor-pointer">
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.1}
            value={currentTime}
            onChange={handleSeek}
            className="w-full h-1 bg-white/20 hover:h-1.5 rounded-full appearance-none cursor-pointer accent-blue-500 transition-all z-10"
            title="Seek video"
          />
          <div
            className="absolute left-0 top-0 bottom-0 bg-blue-500 rounded-full pointer-events-none"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Controls Row */}
        <div className="flex items-center justify-between gap-2 text-white">
          {/* Left: Play/Pause, Volume, Time */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              className="p-1 hover:bg-white/20 rounded-full transition-colors cursor-pointer"
              title={isPlaying ? "Pause" : "Play"}
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-white" />
              ) : (
                <Play className="h-4 w-4 fill-white ml-0.5" />
              )}
            </button>

            {/* Volume Control */}
            <div className="flex items-center gap-1 group/vol">
              <button
                type="button"
                onClick={toggleMute}
                className="p-1 hover:bg-white/20 rounded-full transition-colors text-white/90 cursor-pointer"
                title={isMuted ? "Unmute" : "Mute"}
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={handleVolumeChange}
                className="w-14 h-1 bg-white/30 rounded-full appearance-none cursor-pointer accent-white opacity-0 group-hover/vol:opacity-100 transition-opacity"
                title="Volume"
              />
            </div>

            {/* Time Stamp */}
            <div className="text-[11px] font-mono text-zinc-300 ml-1">
              <span>{formatTime(currentTime)}</span>
              <span className="text-zinc-500 mx-1">/</span>
              <span>{formatTime(duration)}</span>
            </div>
          </div>

          {/* Right: Fullscreen */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleFullscreen}
              className="p-1 hover:bg-white/20 rounded-full transition-colors text-white/90 hover:text-white cursor-pointer"
              title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
            >
              {isFullscreen ? (
                <Minimize className="h-4 w-4" />
              ) : (
                <Maximize className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}


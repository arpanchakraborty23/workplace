import { useEffect, useState, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Sparkles,
  Upload,
  Check,
  Trash2,
  Image as ImageIcon,
  Ban,
  Eye,
  Sliders,
} from "lucide-react";
import { toast } from "sonner";
import { apiUpload } from "@/lib/api";

export interface VirtualBackgroundConfig {
  type: "none" | "blur-slight" | "blur-heavy" | "preset" | "custom";
  url?: string;
  id?: string;
  name?: string;
}

export const PRESET_BACKGROUNDS = [
  {
    id: "office-modern",
    name: "Modern Executive Office",
    url: "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=1600&q=80",
    thumb: "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=320&q=60",
  },
  {
    id: "library-warm",
    name: "Cozy Bookshelf & Study",
    url: "https://images.unsplash.com/photo-1507842229458-57793d550e50?auto=format&fit=crop&w=1600&q=80",
    thumb: "https://images.unsplash.com/photo-1507842229458-57793d550e50?auto=format&fit=crop&w=320&q=60",
  },
  {
    id: "studio-loft",
    name: "Creative Loft Studio",
    url: "https://images.unsplash.com/photo-1524758631624-e2822e304c36?auto=format&fit=crop&w=1600&q=80",
    thumb: "https://images.unsplash.com/photo-1524758631624-e2822e304c36?auto=format&fit=crop&w=320&q=60",
  },
  {
    id: "penthouse-skyline",
    name: "Metropolis High-Rise",
    url: "https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=1600&q=80",
    thumb: "https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=320&q=60",
  },
  {
    id: "minimalist-cafe",
    name: "Artisan Coffee Corner",
    url: "https://images.unsplash.com/photo-1554118811-1e0d58224f24?auto=format&fit=crop&w=1600&q=80",
    thumb: "https://images.unsplash.com/photo-1554118811-1e0d58224f24?auto=format&fit=crop&w=320&q=60",
  },
  {
    id: "zen-plants",
    name: "Botanical Sunlit Lounge",
    url: "https://images.unsplash.com/photo-1513694203232-719a280e022f?auto=format&fit=crop&w=1600&q=80",
    thumb: "https://images.unsplash.com/photo-1513694203232-719a280e022f?auto=format&fit=crop&w=320&q=60",
  },
];

export function loadSavedVirtualBackground(): VirtualBackgroundConfig {
  try {
    const raw = localStorage.getItem("mk_virtual_background");
    if (raw) return JSON.parse(raw);
  } catch {}
  return { type: "none" };
}

export function saveVirtualBackground(cfg: VirtualBackgroundConfig) {
  try {
    localStorage.setItem("mk_virtual_background", JSON.stringify(cfg));
  } catch {}
}

export function loadSavedCustomBackgrounds(): { id: string; name: string; url: string }[] {
  try {
    const raw = localStorage.getItem("mk_custom_backgrounds");
    if (raw) return JSON.parse(raw);
  } catch {}
  return [];
}

export function saveCustomBackgrounds(list: { id: string; name: string; url: string }[]) {
  try {
    localStorage.setItem("mk_custom_backgrounds", JSON.stringify(list));
  } catch {}
}

interface VirtualBackgroundModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentConfig: VirtualBackgroundConfig;
  onApply: (config: VirtualBackgroundConfig) => void;
}

export function VirtualBackgroundModal({
  open,
  onOpenChange,
  currentConfig,
  onApply,
}: VirtualBackgroundModalProps) {
  const [activeConfig, setActiveConfig] = useState<VirtualBackgroundConfig>(currentConfig);
  const [customList, setCustomList] = useState<{ id: string; name: string; url: string }[]>(
    loadSavedCustomBackgrounds
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (open) {
      setActiveConfig(currentConfig);
      setCustomList(loadSavedCustomBackgrounds());
    }
  }, [open, currentConfig]);

  // Live camera preview in modal
  useEffect(() => {
    if (!open) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      return;
    }

    let isMounted = true;
    const startCam = async () => {
      try {
        const savedCam = localStorage.getItem("mk_camera_device");
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: savedCam ? { exact: savedCam } : undefined,
            width: { ideal: 640 },
            height: { ideal: 360 },
          },
        });
        if (!isMounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      } catch (err) {
        console.warn("Could not start camera preview:", err);
      }
    };

    void startCam();

    return () => {
      isMounted = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [open]);

  const handleSelect = (cfg: VirtualBackgroundConfig) => {
    setActiveConfig(cfg);
    saveVirtualBackground(cfg);
    onApply(cfg);
    toast.success(
      cfg.type === "none"
        ? "Background effect disabled"
        : cfg.type.startsWith("blur")
        ? "Camera blur applied"
        : "Virtual background applied"
    );
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Please upload an image file (PNG, JPG, WebP)");
      e.target.value = "";
      return;
    }

    if (file.size > 8 * 1024 * 1024) {
      toast.error("Image file is too large (max 8MB)");
      e.target.value = "";
      return;
    }

    // Try bucket upload first — gives a public URL that roams across devices.
    // Falls back to localStorage dataUrl if backend is unavailable or user is offline.
    const tryBucketUpload = async (): Promise<string | null> => {
      try {
        const token = localStorage.getItem("mk_token");
        if (!token) return null;
        // Resolve user id for per-user prefix
        let userId = "anon";
        try {
          const raw = localStorage.getItem("mk_user");
          const parsed = raw ? JSON.parse(raw) : null;
          userId = parsed?.user?.id || parsed?.id || userId;
        } catch {}
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const path = `virtual-backgrounds/${userId}/${Date.now()}-${safeName}`;
        const res: any = await apiUpload("workplace-files", file, path);
        // apiUpload returns { path, url, publicUrl, signedUrl } depending on backend
        const publicUrl =
          res?.publicUrl || res?.url || res?.signedUrl || (res?.path ? `${(import.meta.env.VITE_API_URL as string) || "http://localhost:8000"}/api/storage/workplace-files/content?path=${encodeURIComponent(res.path)}` : null);
        return publicUrl || null;
      } catch {
        return null;
      }
    };

    const bucketUrl = await tryBucketUpload();
    if (bucketUrl) {
      const id = `custom_${Date.now()}`;
      const item = { id, name: file.name.replace(/\.[^/.]+$/, ""), url: bucketUrl };
      const updated = [item, ...customList];
      setCustomList(updated);
      saveCustomBackgrounds(updated);
      handleSelect({ type: "custom", url: bucketUrl, id, name: item.name });
      toast.success("Custom background saved to your storage bucket");
      e.target.value = "";
      return;
    }

    // Fallback: localStorage dataUrl (not harmful — small, device-local, no backend load)
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const id = `custom_${Date.now()}`;
      const item = {
        id,
        name: file.name.replace(/\.[^/.]+$/, ""),
        url: dataUrl,
      };
      const updated = [item, ...customList];
      setCustomList(updated);
      saveCustomBackgrounds(updated);
      handleSelect({ type: "custom", url: dataUrl, id, name: item.name });
      toast.success("Custom background added (local)");
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleDeleteCustom = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = customList.filter((item) => item.id !== id);
    setCustomList(updated);
    saveCustomBackgrounds(updated);
    if (activeConfig.id === id) {
      handleSelect({ type: "none" });
    }
    toast.info("Custom background removed");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl bg-[#121212] text-white border border-white/15 shadow-[0_20px_60px_rgba(0,0,0,0.9)] p-0 overflow-hidden font-sans">
        <DialogHeader className="px-6 pt-5 pb-3 border-b border-white/10 bg-black">
          <DialogTitle className="flex items-center gap-2 text-[16px] font-semibold text-white">
            <Sparkles className="h-5 w-5 text-white" />
            Visual Effects & Backgrounds
          </DialogTitle>
          <p className="text-[12px] text-white/60">
            Blur your surroundings or choose a virtual background before or during the call.
          </p>
        </DialogHeader>

        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Real-time Preview Area */}
          <div className="relative aspect-video w-full max-w-lg mx-auto rounded-2xl overflow-hidden border border-white/15 bg-black shadow-2xl">
            {/* Background image under video if preset/custom */}
            {(activeConfig.type === "preset" || activeConfig.type === "custom") && activeConfig.url && (
              <img
                src={activeConfig.url}
                alt="Virtual Background Preview"
                className="absolute inset-0 h-full w-full object-cover z-0 transition-opacity duration-300"
              />
            )}

            {/* Video stream with blur or clean feed */}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`relative z-10 h-full w-full object-cover scale-x-[-1] transition-all duration-300 ${
                activeConfig.type === "blur-slight"
                  ? "blur-md opacity-90"
                  : activeConfig.type === "blur-heavy"
                  ? "blur-xl opacity-90"
                  : activeConfig.type === "preset" || activeConfig.type === "custom"
                  ? "mix-blend-luminosity opacity-85"
                  : ""
              }`}
            />

            {/* Live Indicator overlay */}
            <div className="absolute top-3 left-3 z-20 flex items-center gap-1.5 rounded-full bg-black/80 backdrop-blur-md px-2.5 py-1 text-[11px] text-white/90 border border-white/10 shadow">
              <span className="h-2 w-2 rounded-full bg-white animate-ping" />
              <span>Camera check</span>
            </div>

            {/* Current Active Label */}
            <div className="absolute bottom-3 left-3 z-20 rounded-lg bg-black/80 backdrop-blur-md px-2.5 py-1 text-[11px] text-white/90 border border-white/10">
              {activeConfig.type === "none" && "No background effect"}
              {activeConfig.type === "blur-slight" && "Slight blur"}
              {activeConfig.type === "blur-heavy" && "Heavy privacy blur"}
              {(activeConfig.type === "preset" || activeConfig.type === "custom") &&
                (activeConfig.name || "Virtual background active")}
            </div>
          </div>

          {/* Section: Blur and No Effect */}
          <div className="space-y-2">
            <Label className="text-[11px] font-semibold uppercase tracking-wider text-white/80 flex items-center gap-1.5">
              <Sliders className="h-3.5 w-3.5" /> Blur Options
            </Label>
            <div className="grid grid-cols-3 gap-3">
              {/* None */}
              <button
                type="button"
                onClick={() => handleSelect({ type: "none" })}
                className={`flex flex-col items-center justify-center p-3 rounded-xl border transition-all text-center ${
                  activeConfig.type === "none"
                    ? "border-white bg-white/10 text-white shadow-lg ring-1 ring-white"
                    : "border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Ban className="h-5 w-5 mb-1.5 text-white/60" />
                <span className="text-[12px] font-medium">None</span>
                <span className="text-[10px] text-white/40">Raw video feed</span>
              </button>

              {/* Slight Blur */}
              <button
                type="button"
                onClick={() => handleSelect({ type: "blur-slight" })}
                className={`flex flex-col items-center justify-center p-3 rounded-xl border transition-all text-center ${
                  activeConfig.type === "blur-slight"
                    ? "border-white bg-white/10 text-white shadow-lg ring-1 ring-white"
                    : "border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Eye className="h-5 w-5 mb-1.5 text-white/80" />
                <span className="text-[12px] font-medium">Slight Blur</span>
                <span className="text-[10px] text-white/40">Subtle depth</span>
              </button>

              {/* Heavy Blur */}
              <button
                type="button"
                onClick={() => handleSelect({ type: "blur-heavy" })}
                className={`flex flex-col items-center justify-center p-3 rounded-xl border transition-all text-center ${
                  activeConfig.type === "blur-heavy"
                    ? "border-white bg-white/10 text-white shadow-lg ring-1 ring-white"
                    : "border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Sparkles className="h-5 w-5 mb-1.5 text-white" />
                <span className="text-[12px] font-medium">Heavy Blur</span>
                <span className="text-[10px] text-white/40">Full privacy</span>
              </button>
            </div>
          </div>

          {/* Section: Preset Backgrounds */}
          <div className="space-y-2">
            <Label className="text-[11px] font-semibold uppercase tracking-wider text-white/80 flex items-center gap-1.5">
              <ImageIcon className="h-3.5 w-3.5" /> Curated Workplace Presets
            </Label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {PRESET_BACKGROUNDS.map((preset) => {
                const isSelected =
                  activeConfig.type === "preset" && activeConfig.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      handleSelect({
                        type: "preset",
                        id: preset.id,
                        name: preset.name,
                        url: preset.url,
                      })
                    }
                    className={`group relative aspect-video rounded-xl overflow-hidden border transition-all text-left ${
                      isSelected
                        ? "border-white ring-2 ring-white shadow-xl"
                        : "border-white/10 hover:border-white/30 hover:scale-[1.02]"
                    }`}
                  >
                    <img
                      src={preset.thumb}
                      alt={preset.name}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      loading="lazy"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent flex items-end p-2">
                      <span className="text-[11px] font-medium text-white truncate drop-shadow">
                        {preset.name}
                      </span>
                    </div>
                    {isSelected && (
                      <div className="absolute top-1.5 right-1.5 h-5 w-5 rounded-full bg-white flex items-center justify-center text-black shadow-md">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section: Custom Uploaded Backgrounds */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-[11px] font-semibold uppercase tracking-wider text-white/80 flex items-center gap-1.5">
                <Upload className="h-3.5 w-3.5" /> Custom Backgrounds
              </Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                className="h-7 text-[11px] gap-1 border-white/20 bg-white/5 hover:bg-white/10 text-white"
              >
                <Upload className="h-3 w-3" /> Upload picture
              </Button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/jpg"
              className="hidden"
              onChange={handleFileUpload}
            />

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {/* Upload Card */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="aspect-video rounded-xl border border-dashed border-white/20 bg-white/5 hover:bg-white/10 hover:border-white transition-all flex flex-col items-center justify-center gap-1 text-white/60 hover:text-white"
              >
                <Upload className="h-5 w-5" />
                <span className="text-[11px] font-medium">Upload from device</span>
                <span className="text-[9px] text-white/40">PNG, JPG, WebP</span>
              </button>

              {/* Uploaded items */}
              {customList.map((item) => {
                const isSelected =
                  activeConfig.type === "custom" && activeConfig.id === item.id;
                return (
                  <div
                    key={item.id}
                    onClick={() =>
                      handleSelect({
                        type: "custom",
                        id: item.id,
                        name: item.name,
                        url: item.url,
                      })
                    }
                    className={`group relative aspect-video rounded-xl overflow-hidden border cursor-pointer transition-all ${
                      isSelected
                        ? "border-white ring-2 ring-white shadow-xl"
                        : "border-white/10 hover:border-white/30"
                    }`}
                  >
                    <img
                      src={item.url}
                      alt={item.name}
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent flex items-end justify-between p-2">
                      <span className="text-[11px] font-medium text-white truncate max-w-[120px]">
                        {item.name}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteCustom(item.id, e)}
                        className="h-5 w-5 rounded bg-black/70 hover:bg-red-500/80 text-white/70 hover:text-white flex items-center justify-center transition-colors"
                        title="Delete custom image"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    {isSelected && (
                      <div className="absolute top-1.5 right-1.5 h-5 w-5 rounded-full bg-white flex items-center justify-center text-black shadow-md">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-6 py-3 border-t border-white/10 bg-black flex items-center justify-end">
          <Button
            type="button"
            onClick={() => onOpenChange(false)}
            className="bg-white hover:bg-white/90 text-black font-semibold text-[12px] h-8 px-5 rounded-lg transition-colors"
          >
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

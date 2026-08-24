import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Download, FileText, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

type FileRow = Tables<"workplace_files">;

// Dict-driven preview config — no if/else chains
const PREVIEW_KIND: Record<string, string> = {
  image: "image",
  pdf: "pdf",
  text: "text",
  video: "video",
  audio: "audio",
};

function kindOf(mime: string): string {
  const map: Record<string, string> = {
    "image/jpeg": "image", "image/png": "image", "image/webp": "image", "image/gif": "image", "image/svg+xml": "image",
    "application/pdf": "pdf",
    "text/plain": "text", "text/csv": "text", "application/json": "text",
    "video/mp4": "video", "video/webm": "video",
    "audio/mpeg": "audio", "audio/wav": "audio",
  };
  if (map[mime]) return map[mime];
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.includes("pdf")) return "pdf";
  return "other";
}

export function FilePreview({ file, open, onOpenChange }: { file: FileRow | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [textContent, setTextContent] = useState<string | null>(null);

  const load = async (f: FileRow) => {
    setLoading(true);
    setTextContent(null);
    const { data, error } = await supabase.storage.from("workplace-files").createSignedUrl(f.file_path, 3600);
    if (error || !data) {
      toast.error("Could not open file");
      setLoading(false);
      return;
    }
    const signedUrl = data.signedUrl;
    setUrl(signedUrl);
    // For text files, fetch content for inline preview
    if (kindOf(f.mime_type) === "text") {
      try {
        const res = await fetch(signedUrl);
        const txt = await res.text();
        setTextContent(txt.slice(0, 5000));
      } catch {}
    }
    setLoading(false);
  };

  // Trigger load when dialog opens with new file
  if (open && file && !url && !loading) {
    load(file);
  }
  if (!open && url) {
    // reset on close
    setTimeout(() => { setUrl(null); setTextContent(null); }, 200);
  }

  if (!file) return null;
  const kind = kindOf(file.mime_type);

  // Dict-driven renderer
  const renderers: Record<string, () => React.ReactNode> = {
    image: () => <img src={url!} alt={file.file_name} className="max-h-[70vh] max-w-full object-contain mx-auto rounded" />,
    pdf: () => <iframe src={url!} title={file.file_name} className="w-full h-[70vh] rounded border border-border" />,
    video: () => <video src={url!} controls className="w-full max-h-[70vh] rounded" />,
    audio: () => <audio src={url!} controls className="w-full mt-4" />,
    text: () => <pre className="max-h-[60vh] overflow-auto bg-muted p-3 rounded text-[12px] whitespace-pre-wrap">{textContent || "Loading..."}</pre>,
    other: () => (
      <div className="flex flex-col items-center gap-3 py-8">
        <FileText className="h-10 w-10 text-muted-foreground" />
        <p className="text-[13px]">Preview not available for this file type</p>
        <p className="text-[11px] text-muted-foreground">{file.mime_type}</p>
      </div>
    ),
  };

  const download = () => {
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = file.file_name;
    a.target = "_blank";
    a.click();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-[13px] truncate pr-6">{file.file_name}</DialogTitle>
          <p className="text-[11px] text-muted-foreground">{(file.file_size / 1024).toFixed(1)} KB · {file.mime_type}</p>
        </DialogHeader>
        {loading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="mt-2">{url ? (renderers[kind] ?? renderers.other)() : null}</div>
        )}
        <div className="flex justify-end gap-2 mt-3">
          <Button variant="outline" size="sm" className="h-7 text-[12px] gap-1.5" onClick={download}>
            <Download className="h-3.5 w-3.5" /> Download
          </Button>
          <Button size="sm" className="h-7 text-[12px]" onClick={() => onOpenChange(false)}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Download, FileText, Loader2 } from "lucide-react";
import type { Tables } from "@/lib/db-types";
import { apiSignedUrl, apiFileContent } from "@/lib/api";
import { toast } from "sonner";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

type FileRow = Tables<"workplace_files">;

const EXT_KIND: Record<string, string> = {
  docx: "docx",
  doc: "doc",
  xlsx: "xlsx",
  xls: "other",
  pptx: "pptx",
  ppt: "ppt",
  md: "markdown",
  markdown: "markdown",
};

function kindOf(mime: string, fileName: string): string {
  const map: Record<string, string> = {
    "image/jpeg": "image", "image/png": "image", "image/webp": "image", "image/gif": "image", "image/svg+xml": "image",
    "application/pdf": "pdf",
    "text/plain": "text", "text/csv": "text", "application/json": "text",
    "text/markdown": "markdown", "text/x-markdown": "markdown",
    "video/mp4": "video", "video/webm": "video",
    "audio/mpeg": "audio", "audio/wav": "audio",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "application/vnd.ms-excel": "xlsx",
    "application/msword": "doc",
    "application/vnd.ms-powerpoint": "ppt",
  };
  if (map[mime]) return map[mime];
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.includes("pdf")) return "pdf";
  const ext = (fileName || "").split(".").pop()?.toLowerCase() || "";
  if (EXT_KIND[ext]) return EXT_KIND[ext];
  return "other";
}

export function FilePreview({ file, open, onOpenChange }: { file: FileRow | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [sheetHtml, setSheetHtml] = useState<string | null>(null);
  const docxRef = useRef<HTMLDivElement>(null);

  // Reset + resolve signed URL whenever the dialog opens with a new file.
  // For images/videos we set a fast local /media fallback instantly, then upgrade to signedUrl.
  const getLocalFallbackUrl = (path: string) => {
    const prefix = "files";
    const normalized = path.startsWith(prefix + "/") ? path : `${prefix}/${path}`;
    const apiHost = (import.meta.env.VITE_API_URL as string) || "";
    if (apiHost && apiHost !== window.location.origin) return `${apiHost}/media/${normalized}`;
    return `/media/${normalized}`;
  };

  useEffect(() => {
    if (!open || !file) {
      if (!open) {
        const id = setTimeout(() => { setUrl(null); setTextContent(null); setSheetHtml(null); }, 150);
        return () => clearTimeout(id);
      }
      return;
    }
    let cancelled = false;
    const kind = kindOf(file.mime_type, file.file_name);
    // fast path for images/videos — show instantly via local fallback while signedUrl resolves
    if (kind === "image" || kind === "video" || kind === "audio") {
      setUrl(getLocalFallbackUrl(file.file_path));
      setLoading(false);
    } else {
      setLoading(true);
    }
    setTextContent(null);
    setSheetHtml(null);
    (async () => {
      try {
        const { signedUrl } = await apiSignedUrl("workplace-files", file.file_path, 3600);
        if (cancelled) return;
        if (!signedUrl) {
          if (kind !== "image" && kind !== "video" && kind !== "audio") {
            toast.error("Could not open file");
            setLoading(false);
          }
          return;
        }
        // upgrade to signed url (handles GCS); for local it will be same /media/... with prefix
        setUrl(signedUrl);
        if (kind === "text" || kind === "markdown") {
          // Use backend proxy to avoid CORS issues
          const txt = await apiFileContent("workplace-files", file.file_path, true);
          if (!cancelled) setTextContent(txt.slice(0, 50000));
        } else if (kind === "xlsx") {
          const res = await fetch(signedUrl);
          const buf = await res.arrayBuffer();
          const XLSX = await import("xlsx");
          const wb = XLSX.read(buf, { type: "array" });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const html = ws ? XLSX.utils.sheet_to_html(ws) : "<p>Empty sheet</p>";
          if (!cancelled) setSheetHtml(html);
        }
        if (!cancelled) setLoading(false);
      } catch {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, file]);

  // Render DOCX asynchronously once the container is mounted (kind known from url state).
  const kind = file ? kindOf(file.mime_type, file.file_name) : "other";

  useEffect(() => {
    if (kind !== "docx" || !url || !docxRef.current || !file) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(url);
        const buf = await res.arrayBuffer();
        const { renderAsync } = await import("docx-preview");
        if (!cancelled && docxRef.current) {
          await renderAsync(buf, docxRef.current, undefined, { inWrapper: true, ignoreWidth: true });
        }
        if (!cancelled) setLoading(false);
      } catch {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [kind, url, file]);

  if (!file) return null;

  const isDocx = kind === "docx";

  const renderers: Record<string, () => React.ReactNode> = {
    image: () => <img src={url!} alt={file.file_name} loading="eager" decoding="async" className="max-h-[70vh] max-w-full object-contain mx-auto rounded" />,
    pdf: () => <iframe src={url!} title={file.file_name} loading="eager" className="w-full h-[70vh] rounded border border-border" />,
    video: () => <video src={url!} controls preload="metadata" className="w-full max-h-[70vh] rounded" />,
    audio: () => <audio src={url!} controls preload="metadata" className="w-full mt-4" />,
    text: () => <pre className="max-h-[60vh] overflow-auto bg-muted p-3 rounded text-[12px] whitespace-pre-wrap font-mono">{textContent || "Loading..."}</pre>,
    markdown: () => (
      <div className="max-h-[70vh] overflow-auto rounded border border-border bg-card p-4 min-w-0">
        {textContent ? (
          <div className="prose prose-sm dark:prose-invert max-w-none text-[13px] min-w-0 overflow-hidden
            [&_table]:w-full [&_table]:border-collapse [&_table]:text-[12px]
            [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-medium [&_th]:bg-muted/50
            [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1
            [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-muted/50 [&_pre]:p-3
            [&_code]:text-[12px] [&_code]:bg-muted/50 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded
            [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:mt-4 [&_h1]:mb-2
            [&_h2]:text-base [&_h2]:font-semibold [&_h2]:mt-4 [&_h2]:mb-2
            [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1
            [&_p]:my-1.5 [&_p]:leading-relaxed
            [&_ul]:my-1.5 [&_ul]:pl-4 [&_ul]:list-disc
            [&_ol]:my-1.5 [&_ol]:pl-4 [&_ol]:list-decimal
            [&_li]:my-0.5
            [&_blockquote]:border-l-2 [&_blockquote]:border-primary/30 [&_blockquote]:pl-3 [&_blockquote]:italic [&_blockquote]:text-muted-foreground">
            <Markdown remarkPlugins={[remarkGfm]}>{textContent}</Markdown>
          </div>
        ) : (
          <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        )}
      </div>
    ),
    docx: () => <div ref={docxRef} className="max-h-[70vh] overflow-auto rounded border border-border bg-white p-4" />,
    doc: () => (
      <div className="flex flex-col items-center gap-3 py-8">
        <FileText className="h-10 w-10 text-muted-foreground" />
        <p className="text-[13px]">Legacy .doc format — downloading for local preview</p>
        <Button variant="outline" size="sm" className="h-7 text-[12px] gap-1.5" onClick={() => { if (url) window.open(url, "_blank"); }}>
          <Download className="h-3.5 w-3.5" /> Open in new tab
        </Button>
      </div>
    ),
    pptx: () => (
      <div className="max-h-[70vh] overflow-auto rounded border border-border bg-card">
        {url ? (
          <iframe src={url} title={file.file_name} className="w-full h-[70vh] border-0" />
        ) : (
          <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        )}
      </div>
    ),
    ppt: () => (
      <div className="flex flex-col items-center gap-3 py-8">
        <FileText className="h-10 w-10 text-muted-foreground" />
        <p className="text-[13px]">Legacy .ppt format — downloading for local preview</p>
        <Button variant="outline" size="sm" className="h-7 text-[12px] gap-1.5" onClick={() => { if (url) window.open(url, "_blank"); }}>
          <Download className="h-3.5 w-3.5" /> Open in new tab
        </Button>
      </div>
    ),
    xlsx: () => <div className="max-h-[70vh] overflow-auto rounded border border-border bg-card" dangerouslySetInnerHTML={{ __html: sheetHtml || "<p class='p-3 text-muted-foreground'>Loading...</p>" }} />,
    other: () => (
      <div className="flex flex-col items-center gap-3 py-8">
        <FileText className="h-10 w-10 text-muted-foreground" />
        <p className="text-[13px]">Preview not available for this file type</p>
        <p className="text-[11px] text-muted-foreground">{file.mime_type || "unknown type"}</p>
        <Button variant="outline" size="sm" className="h-7 text-[12px] gap-1.5" onClick={() => { if (url) window.open(url, "_blank"); }}>
          <Download className="h-3.5 w-3.5" /> Open in new tab
        </Button>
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
      <DialogContent className="max-w-3xl overflow-hidden">
        <DialogHeader>
          <DialogTitle className="text-[13px] truncate pr-6">{file.file_name}</DialogTitle>
          <p className="text-[11px] text-muted-foreground">{(file.file_size / 1024).toFixed(1)} KB · {file.mime_type}</p>
        </DialogHeader>
        {loading && !isDocx ? (
          <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="mt-2 min-w-0 overflow-hidden">{isDocx ? (renderers.docx)() : (url ? (renderers[kind] ?? renderers.other)() : null)}</div>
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

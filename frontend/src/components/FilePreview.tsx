import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Download, FileText, Loader2, ExternalLink, Presentation, Table,
  Music, AlertCircle, ZoomIn, ZoomOut, RotateCw, Maximize2, Copy, Check, Search
} from "lucide-react";
import { apiSignedUrl, apiFileBlob, apiFileContent, getFileContentUrl } from "@/lib/api";
import { toast } from "sonner";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { VideoPlayer } from "@/components/ui/video-player";

export interface FileLike {
  file_path: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
  id?: string;
  bucket?: string;
  [key: string]: any;
}

const EXT_KIND: Record<string, string> = {
  png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image",
  svg: "image", bmp: "image", ico: "image",
  mp4: "video", webm: "video", mov: "video", mkv: "video", m4v: "video",
  mp3: "audio", wav: "audio", ogg: "audio", m4a: "audio", aac: "audio",
  pdf: "pdf",
  docx: "docx", doc: "doc",
  xlsx: "xlsx", xls: "xlsx", csv: "xlsx",
  pptx: "pptx", ppt: "ppt",
  md: "markdown", markdown: "markdown",
  txt: "text",
  json: "code", js: "code", ts: "code", tsx: "code", jsx: "code", py: "code",
  sql: "code", html: "code", css: "code", yaml: "code", yml: "code",
};

export function kindOf(mimeOrName?: string, fileName?: string, filePath?: string): string {
  let m = (mimeOrName || "").toLowerCase().trim();
  let f = (fileName || "").toLowerCase().trim();
  const p = (filePath || "").toLowerCase().trim();

  // If first argument is actually a filename (e.g. "photo.png" or without MIME slash) and fileName wasn't passed:
  if (!fileName && (m.includes(".") || (!m.includes("/") && m.length > 0))) {
    f = m;
    m = "";
  }

  if (p.startsWith("recordings/")) return "video";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  if (m.includes("pdf")) return "pdf";
  if (m.includes("wordprocessingml") || f.endsWith(".docx")) return "docx";
  if (m.includes("spreadsheetml") || m.includes("ms-excel") || f.endsWith(".xlsx") || f.endsWith(".xls") || f.endsWith(".csv")) return "xlsx";
  if (m.includes("presentationml") || m.includes("powerpoint") || f.endsWith(".pptx")) return "pptx";
  if (f.endsWith(".ppt") || m.includes("powerpoint")) return "ppt";
  if (f.endsWith(".doc") || m.includes("msword")) return "doc";
  if (m.includes("markdown") || f.endsWith(".md") || f.endsWith(".markdown")) return "markdown";
  if (m.startsWith("text/") && (f.endsWith(".txt") || !f.includes("."))) return "text";

  const ext = f.split(".").pop() || "";
  if (EXT_KIND[ext]) return EXT_KIND[ext];
  return "other";
}

export function FilePreview({
  file,
  open,
  onOpenChange,
}: {
  file: FileLike | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [directUrl, setDirectUrl] = useState<string | null>(null);
  const [externalUrl, setExternalUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [sheets, setSheets] = useState<{ name: string; html: string; data?: any[] }[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [sheetSearch, setSheetSearch] = useState("");
  const [useGoogleViewer, setUseGoogleViewer] = useState(false);
  const [copied, setCopied] = useState(false);

  // Image controls
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  const docxRef = useRef<HTMLDivElement>(null);
  const currentBlobRef = useRef<string | null>(null);

  const fileName = file?.file_name || file?.file_path?.split("/").pop() || "Document";
  const kind = kindOf(file?.mime_type, fileName, file?.file_path);
  const bucket = file?.bucket || (file?.file_path?.startsWith("recordings/") ? "recordings" : "workplace-files");

  // Cleanup blob URL on unmount or file switch
  const cleanupBlob = () => {
    if (currentBlobRef.current) {
      URL.revokeObjectURL(currentBlobRef.current);
      currentBlobRef.current = null;
    }
  };

  useEffect(() => {
    if (!open || !file) {
      cleanupBlob();
      setBlobUrl(null);
      setDirectUrl(null);
      setExternalUrl(null);
      setTextContent(null);
      setSheets([]);
      setError(null);
      setZoom(1);
      setRotation(0);
      setUseGoogleViewer(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    cleanupBlob();
    setBlobUrl(null);
    setTextContent(null);
    setSheets([]);
    setActiveSheetIdx(0);
    setSheetSearch("");
    setZoom(1);
    setRotation(0);

    const isExternalOrDirect =
      file.file_path.startsWith("http://") ||
      file.file_path.startsWith("https://") ||
      file.file_path.startsWith("blob:") ||
      file.file_path.startsWith("data:") ||
      file.file_path.startsWith("/videos/");

    const streamContentUrl = isExternalOrDirect ? file.file_path : getFileContentUrl(bucket, file.file_path);
    setDirectUrl(streamContentUrl);

    (async () => {
      try {
        // 1. Resolve signed URL for Google Cloud Docs Viewer / direct links (only for internal paths)
        let publicLink: string | null = null;
        if (isExternalOrDirect) {
          publicLink = file.file_path;
          if (!cancelled) setExternalUrl(file.file_path);
        } else {
          try {
            const signed = await apiSignedUrl(bucket, file.file_path, 3600);
            if (signed?.signedUrl) {
              publicLink = signed.signedUrl;
              if (!cancelled) setExternalUrl(signed.signedUrl);
            }
          } catch {
            // ignore signed url error
          }
        }

        // 2. Direct render for images with direct URLs
        if (kind === "image" && isExternalOrDirect) {
          if (!cancelled) {
            setBlobUrl(file.file_path);
            setLoading(false);
          }
          return;
        }

        // 3. Fetch based on kind
        if (kind === "text" || kind === "markdown" || kind === "code") {
          try {
            const txt = await apiFileContent(bucket, file.file_path, true);
            if (!cancelled) {
              setTextContent(txt.slice(0, 150000));
              setLoading(false);
            }
          } catch (e: any) {
            if (!cancelled) {
              setError(e?.message || "Failed to load text content");
              setLoading(false);
            }
          }
          return;
        }

        // Videos and Audios stream directly from directUrl via HTTP Range requests
        if (kind === "video" || kind === "audio") {
          if (!cancelled) {
            setLoading(false);
          }
          return;
        }

        // Fetch binary blob for client-rendered formats (images, xlsx, docx, pdf)
        const blob = await apiFileBlob(bucket, file.file_path);
        if (cancelled) return;

        const objectUrl = URL.createObjectURL(blob);
        currentBlobRef.current = objectUrl;
        setBlobUrl(objectUrl);

        if (kind === "xlsx") {
          try {
            const buf = await blob.arrayBuffer();
            const XLSX = await import("xlsx");
            const wb = XLSX.read(buf, { type: "array" });
            const parsedSheets = wb.SheetNames.map((sheetName) => {
              const ws = wb.Sheets[sheetName];
              const html = ws ? XLSX.utils.sheet_to_html(ws) : "<p class='p-3 text-muted-foreground'>Empty sheet</p>";
              return { name: sheetName, html };
            });
            if (!cancelled) {
              setSheets(parsedSheets);
              setLoading(false);
            }
          } catch {
            // If XLSX fails, switch to Google Viewer fallback
            if (!cancelled) {
              setUseGoogleViewer(true);
              setLoading(false);
            }
          }
        } else if (kind === "docx") {
          try {
            const buf = await blob.arrayBuffer();
            const { renderAsync } = await import("docx-preview");
            if (!cancelled && docxRef.current) {
              docxRef.current.innerHTML = "";
              await renderAsync(buf, docxRef.current, undefined, {
                inWrapper: true,
                ignoreWidth: true,
              });
            }
            if (!cancelled) setLoading(false);
          } catch {
            if (!cancelled) {
              setUseGoogleViewer(true);
              setLoading(false);
            }
          }
        } else {
          if (!cancelled) setLoading(false);
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || "Failed to load preview");
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      cleanupBlob();
    };
  }, [open, file?.file_path, bucket, kind]);

  // Secondary DOCX container mount trigger
  useEffect(() => {
    if (kind === "docx" && blobUrl && docxRef.current && !loading && !useGoogleViewer) {
      (async () => {
        try {
          if (docxRef.current && docxRef.current.childElementCount === 0 && file) {
            const blob = await apiFileBlob(bucket, file.file_path);
            const buf = await blob.arrayBuffer();
            const { renderAsync } = await import("docx-preview");
            if (docxRef.current) {
              await renderAsync(buf, docxRef.current, undefined, {
                inWrapper: true,
                ignoreWidth: true,
              });
            }
          }
        } catch {}
      })();
    }
  }, [kind, blobUrl, loading, useGoogleViewer, file, bucket]);

  if (!file) return null;

  const downloadFile = () => {
    const targetUrl = externalUrl || blobUrl || directUrl;
    if (!targetUrl) return;
    const a = document.createElement("a");
    a.href = targetUrl;
    a.download = fileName;
    a.target = "_blank";
    a.click();
  };

  const handleCopyText = () => {
    if (textContent) {
      navigator.clipboard.writeText(textContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success("Copied to clipboard");
    }
  };

  // Google Cloud Docs Viewer URL for presentations, word, excel, pdf
  const googleViewerUrl = externalUrl && externalUrl.startsWith("http")
    ? `https://docs.google.com/viewer?url=${encodeURIComponent(externalUrl)}&embedded=true`
    : null;

  const renderContent = () => {
    if (loading) {
      return (
        <div className="flex flex-col items-center justify-center py-20 gap-3">
          <Loader2 className="h-7 w-7 animate-spin text-primary" />
          <span className="text-[13px] text-muted-foreground font-medium">Loading preview…</span>
        </div>
      );
    }

    if (error && !googleViewerUrl) {
      return (
        <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
          <AlertCircle className="h-10 w-10 text-destructive/80" />
          <div>
            <p className="text-[14px] font-medium">Could not load preview</p>
            <p className="text-[11px] text-muted-foreground mt-0.5">{error}</p>
          </div>
          <Button size="sm" variant="outline" className="h-8 text-[12px] gap-1.5 mt-2" onClick={downloadFile}>
            <Download className="h-3.5 w-3.5" /> Download file instead
          </Button>
        </div>
      );
    }

    // Google Viewer Fallback for complex docs or user toggle
    if (useGoogleViewer && googleViewerUrl) {
      return (
        <div className="w-full h-[72vh] rounded-lg border border-border overflow-hidden bg-background">
          <iframe
            src={googleViewerUrl}
            title={fileName}
            className="w-full h-full border-0"
          />
        </div>
      );
    }

    switch (kind) {
      case "image": {
        const imgSrc = blobUrl || directUrl;
        return (
          <div className="relative w-full h-full flex-1 flex items-center justify-center overflow-hidden bg-black/90 select-none">
            {/* Image Toolbar */}
            <div className="absolute top-3 right-3 z-10 flex items-center gap-1 bg-black/70 backdrop-blur-md rounded-lg p-1 border border-white/10 shadow-lg">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-white/80 hover:text-white hover:bg-white/20"
                onClick={() => setZoom((z) => Math.min(z + 0.25, 4))}
                title="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-white/80 hover:text-white hover:bg-white/20"
                onClick={() => setZoom((z) => Math.max(z - 0.25, 0.25))}
                title="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-white/80 hover:text-white hover:bg-white/20"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                title="Rotate 90°"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-white/80 hover:text-white hover:bg-white/20"
                onClick={() => { setZoom(1); setRotation(0); }}
                title="Reset zoom & rotation"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </Button>
            </div>

            {imgSrc ? (
              <div className="overflow-auto w-full h-full flex items-center justify-center p-2">
                <img
                  src={imgSrc}
                  alt={fileName}
                  style={{
                    transform: `scale(${zoom}) rotate(${rotation}deg)`,
                    transition: "transform 0.15s ease-out",
                  }}
                  className="max-h-[85vh] max-w-[94vw] object-contain rounded select-none shadow-2xl"
                />
              </div>
            ) : null}
          </div>
        );
      }

      case "video": {
        const videoSrc = directUrl || blobUrl;
        return (
          <div className="w-full h-full flex-1 flex items-center justify-center bg-black overflow-hidden p-2">
            {videoSrc ? (
              <VideoPlayer
                src={videoSrc}
                fallbackUrls={file?.fallback_urls || ["/videos/sample_flower.mp4", "https://vjs.zencdn.net/v/oceans.mp4"]}
                poster={file?.poster}
                title={fileName}
                className="max-h-[85vh] w-full max-w-5xl"
                autoPlay={false}
              />
            ) : (
              <p className="text-white/60 text-sm">Video source unavailable</p>
            )}
          </div>
        );
      }

      case "audio": {
        const audioSrc = directUrl || blobUrl;
        return (
          <div className="w-full h-full flex-1 flex flex-col items-center justify-center p-8 gap-6 bg-card/40">
            <div className="h-20 w-20 rounded-3xl bg-primary/10 flex items-center justify-center text-primary shadow-inner">
              <Music className="h-10 w-10" />
            </div>
            <div className="text-center max-w-lg">
              <p className="text-[17px] font-semibold">{fileName}</p>
              <p className="text-[12px] text-muted-foreground mt-1">Audio recording / playback · In-app media player</p>
            </div>
            {audioSrc && (
              <audio src={audioSrc} controls preload="metadata" className="w-full max-w-xl shadow-md rounded-lg" />
            )}
          </div>
        );
      }

      case "pdf": {
        const pdfSrc = blobUrl || directUrl;
        return (
          <div className="w-full h-full flex-1 flex flex-col bg-zinc-900 overflow-hidden">
            {pdfSrc ? (
              <iframe
                src={pdfSrc}
                title={fileName}
                className="w-full h-full flex-1 border-0"
              />
            ) : null}
          </div>
        );
      }

      case "docx":
      case "doc":
        return (
          <div className="w-full h-full flex-1 flex flex-col bg-muted/20 overflow-hidden">
            <div className="flex-1 overflow-y-auto p-4 sm:p-8">
              <div className="max-w-4xl mx-auto bg-white text-slate-900 shadow-xl rounded-xl p-8 sm:p-12 min-h-[75vh]">
                <div ref={docxRef} className="min-w-0 font-serif leading-relaxed" />
              </div>
            </div>
          </div>
        );

      case "xlsx":
        return (
          <div className="flex flex-col w-full h-full flex-1 bg-card overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-1.5 shrink-0">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                <Table className="h-4 w-4 text-emerald-500 mr-1 shrink-0" />
                {sheets.map((s, idx) => (
                  <button
                    key={s.name}
                    onClick={() => setActiveSheetIdx(idx)}
                    className={`h-6 px-3 rounded text-[11px] font-medium transition-colors shrink-0 ${
                      activeSheetIdx === idx
                        ? "bg-background text-foreground shadow-sm border border-border/50"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </div>
            <div
              className="flex-1 overflow-auto p-3 text-[12px]
                [&_table]:w-full [&_table]:border-collapse
                [&_th]:border [&_th]:border-border [&_th]:bg-muted/60 [&_th]:p-2 [&_th]:font-semibold [&_th]:text-left [&_th]:sticky [&_th]:top-0 [&_th]:z-10
                [&_td]:border [&_td]:border-border [&_td]:p-2 [&_td]:whitespace-nowrap [&_tr:hover]:bg-muted/30"
              dangerouslySetInnerHTML={{
                __html: sheets[activeSheetIdx]?.html || "<p class='p-4 text-muted-foreground'>No sheet data found</p>",
              }}
            />
          </div>
        );

      case "pptx":
      case "ppt": {
        return (
          <div className="w-full h-full flex-1 flex flex-col items-center justify-center p-8 gap-5 bg-card/60 text-center">
            <div className="h-20 w-20 rounded-3xl bg-amber-500/10 flex items-center justify-center text-amber-500 shadow-inner">
              <Presentation className="h-10 w-10" />
            </div>
            <div>
              <h4 className="text-[17px] font-semibold">{fileName}</h4>
              <p className="text-[12px] text-muted-foreground mt-1 max-w-md">
                PowerPoint Presentation ({((file.file_size || 0) / 1024).toFixed(0)} KB). Preview with Google Cloud Viewer or download to open.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 mt-2">
              {googleViewerUrl && (
                <Button
                  size="sm"
                  className="h-8 text-[12px] gap-1.5 bg-amber-600 hover:bg-amber-500 text-white"
                  onClick={() => setUseGoogleViewer(true)}
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Preview with Google Cloud Viewer
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-[12px] gap-1.5"
                onClick={downloadFile}
              >
                <Download className="h-3.5 w-3.5" /> Download presentation
              </Button>
            </div>
          </div>
        );
      }

      case "markdown":
        return (
          <div className="relative w-full h-full flex-1 overflow-y-auto bg-card p-6 sm:p-10 min-w-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleCopyText}
              className="fixed top-14 right-6 h-7 px-2 text-[11px] gap-1 bg-muted/70 hover:bg-muted shadow-sm z-10"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              {copied ? "Copied" : "Copy"}
            </Button>
            {textContent ? (
              <div className="max-w-4xl mx-auto prose prose-sm dark:prose-invert text-[13px] min-w-0
                [&_table]:w-full [&_table]:border-collapse [&_table]:text-[12px]
                [&_th]:border [&_th]:border-border [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold [&_th]:bg-muted/50
                [&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-1.5
                [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted/70 [&_pre]:p-4
                [&_code]:text-[12px] [&_code]:bg-muted/50 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded
                [&_h1]:text-xl [&_h1]:font-semibold [&_h1]:mt-4 [&_h1]:mb-2
                [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:mt-3.5 [&_h2]:mb-2
                [&_h3]:text-base [&_h3]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1
                [&_p]:my-2 [&_p]:leading-relaxed
                [&_ul]:my-2 [&_ul]:pl-4 [&_ul]:list-disc
                [&_ol]:my-2 [&_ol]:pl-4 [&_ol]:list-decimal
                [&_blockquote]:border-l-2 [&_blockquote]:border-primary/50 [&_blockquote]:pl-3.5 [&_blockquote]:italic [&_blockquote]:text-muted-foreground">
                <Markdown remarkPlugins={[remarkGfm]}>{textContent}</Markdown>
              </div>
            ) : (
              <div className="flex justify-center py-12">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            )}
          </div>
        );

      case "code":
      case "text":
        return (
          <div className="relative w-full h-full flex-1 overflow-hidden bg-zinc-950 text-zinc-100 flex flex-col">
            <div className="flex items-center justify-between px-4 py-1.5 bg-zinc-900 border-b border-zinc-800 text-[11px] shrink-0">
              <span className="text-zinc-400 font-mono">{fileName}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleCopyText}
                className="h-6 px-2 text-[11px] gap-1 text-zinc-300 hover:text-white hover:bg-zinc-800"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <pre className="flex-1 overflow-auto p-4 sm:p-6 text-[12px] font-mono whitespace-pre-wrap leading-relaxed select-text">
              {textContent || "Loading content…"}
            </pre>
          </div>
        );

      default:
        return (
          <div className="w-full h-full flex-1 flex flex-col items-center justify-center p-8 gap-4 bg-muted/10 text-center">
            <FileText className="h-14 w-14 text-muted-foreground/60" />
            <div>
              <p className="text-[16px] font-semibold">{fileName}</p>
              <p className="text-[12px] text-muted-foreground mt-0.5">
                {file.mime_type || "Binary file"} · {((file.file_size || 0) / 1024).toFixed(1)} KB
              </p>
            </div>
            <div className="flex items-center gap-2 mt-2">
              {googleViewerUrl && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-[12px] gap-1.5"
                  onClick={() => setUseGoogleViewer(true)}
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Try Google Cloud Viewer
                </Button>
              )}
              <Button size="sm" className="h-8 text-[12px] gap-1.5" onClick={downloadFile}>
                <Download className="h-3.5 w-3.5" /> Download file
              </Button>
            </div>
          </div>
        );
    }
  };

  const fileSizeLabel = file.file_size
    ? `${(file.file_size / 1024).toFixed(1)} KB`
    : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[96vw] max-w-[1550px] h-[95vh] max-h-[95vh] overflow-hidden flex flex-col p-0 rounded-xl border-border/70 shadow-2xl bg-background/95 backdrop-blur-md">
        {/* Compact Header */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4 bg-card/60">
          <div className="flex items-center gap-2.5 min-w-0 pr-4">
            <DialogTitle className="truncate text-[14px] font-semibold">
              {fileName}
            </DialogTitle>
            <DialogDescription className="sr-only">
              File preview for {fileName}
            </DialogDescription>
            <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0 font-medium">
              {kind}
            </span>
            {fileSizeLabel && (
              <span className="text-[11px] text-muted-foreground hidden sm:inline shrink-0">
                {fileSizeLabel}
              </span>
            )}
            <span className="text-[11px] text-muted-foreground/60 hidden md:inline shrink-0">
              · {bucket}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 pr-8">
            {googleViewerUrl && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px] px-2.5 gap-1 font-medium"
                onClick={() => setUseGoogleViewer(!useGoogleViewer)}
              >
                <ExternalLink className="h-3 w-3" /> {useGoogleViewer ? "Native View" : "Google Cloud Viewer"}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px] px-2.5 gap-1 font-medium"
              onClick={downloadFile}
            >
              <Download className="h-3 w-3" /> Download
            </Button>
          </div>
        </div>

        {/* Maximized Content Viewport */}
        <div className="flex-1 min-h-0 w-full h-full p-0 overflow-hidden flex flex-col relative bg-muted/10">
          {renderContent()}
        </div>

        {/* Compact Footer */}
        <div className="flex h-9 shrink-0 items-center justify-between border-t border-border px-4 bg-card/60 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-2">
            <span className="capitalize font-medium">{kind} format</span>
            <span>•</span>
            <span className="truncate max-w-[200px]">{file.file_path}</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="h-6 text-[11px] px-2 hover:bg-muted"
              onClick={() => onOpenChange(false)}
            >
              Close
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

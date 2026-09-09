import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Download, FileText, Loader2, ExternalLink, Presentation, Table, Music, AlertCircle } from "lucide-react";
import { apiSignedUrl, apiFileBlob, apiFileContent } from "@/lib/api";
import { toast } from "sonner";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface FileLike {
  file_path: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
  id?: string;
  [key: string]: any;
}

const EXT_KIND: Record<string, string> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  svg: "image",
  bmp: "image",
  ico: "image",
  mp4: "video",
  webm: "video",
  mov: "video",
  mkv: "video",
  m4v: "video",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  m4a: "audio",
  aac: "audio",
  pdf: "pdf",
  docx: "docx",
  doc: "doc",
  xlsx: "xlsx",
  xls: "xlsx",
  csv: "xlsx",
  pptx: "pptx",
  ppt: "ppt",
  md: "markdown",
  markdown: "markdown",
  txt: "text",
  json: "code",
  js: "code",
  ts: "code",
  tsx: "code",
  jsx: "code",
  py: "code",
  sql: "code",
  html: "code",
  css: "code",
  yaml: "code",
  yml: "code",
};

function kindOf(mime?: string, fileName?: string, filePath?: string): string {
  const m = (mime || "").toLowerCase();
  const f = (fileName || "").toLowerCase();
  const p = (filePath || "").toLowerCase();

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
  const [externalUrl, setExternalUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [sheets, setSheets] = useState<{ name: string; html: string }[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  const docxRef = useRef<HTMLDivElement>(null);
  const currentBlobRef = useRef<string | null>(null);

  const fileName = file?.file_name || file?.file_path?.split("/").pop() || "Document";
  const kind = kindOf(file?.mime_type, fileName, file?.file_path);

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
      setExternalUrl(null);
      setTextContent(null);
      setSheets([]);
      setError(null);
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

    (async () => {
      try {
        // 1. Resolve signed URL (for direct link / Office preview)
        let publicLink: string | null = null;
        try {
          const signed = await apiSignedUrl("workplace-files", file.file_path, 3600);
          if (signed?.signedUrl) {
            publicLink = signed.signedUrl;
            if (!cancelled) setExternalUrl(signed.signedUrl);
          }
        } catch {
          // ignore signed url error, will fetch blob via proxy
        }

        // 2. Fetch authenticated content
        if (kind === "text" || kind === "markdown" || kind === "code") {
          const txt = await apiFileContent("workplace-files", file.file_path, true);
          if (!cancelled) {
            setTextContent(txt.slice(0, 100000));
            setLoading(false);
          }
          return;
        }

        // Fetch binary blob
        const blob = await apiFileBlob("workplace-files", file.file_path);
        if (cancelled) return;

        const objectUrl = URL.createObjectURL(blob);
        currentBlobRef.current = objectUrl;
        setBlobUrl(objectUrl);

        if (kind === "xlsx") {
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
        } else if (kind === "docx") {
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
  }, [open, file?.file_path]);

  // Secondary DOCX container mount trigger
  useEffect(() => {
    if (kind === "docx" && blobUrl && docxRef.current && !loading) {
      // Re-check container if it was unmounted during initial load
      (async () => {
        try {
          if (docxRef.current && docxRef.current.childElementCount === 0 && file) {
            const blob = await apiFileBlob("workplace-files", file.file_path);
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
  }, [kind, blobUrl, loading]);

  if (!file) return null;

  const downloadFile = () => {
    const targetUrl = blobUrl || externalUrl;
    if (!targetUrl) return;
    const a = document.createElement("a");
    a.href = targetUrl;
    a.download = fileName;
    a.target = "_blank";
    a.click();
  };

  const renderContent = () => {
    if (loading) {
      return (
        <div className="flex flex-col items-center justify-center py-16 gap-3">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
          <span className="text-[12px] text-muted-foreground">Loading preview…</span>
        </div>
      );
    }

    if (error) {
      return (
        <div className="flex flex-col items-center justify-center py-12 gap-3 text-center">
          <AlertCircle className="h-10 w-10 text-destructive/80" />
          <div>
            <p className="text-[13px] font-medium">Could not load preview</p>
            <p className="text-[11px] text-muted-foreground mt-0.5">{error}</p>
          </div>
          <Button size="sm" variant="outline" className="h-7 text-[12px] gap-1.5 mt-2" onClick={downloadFile}>
            <Download className="h-3.5 w-3.5" /> Download file instead
          </Button>
        </div>
      );
    }

    switch (kind) {
      case "image":
        return (
          <div className="flex items-center justify-center min-h-[250px] max-h-[72vh] overflow-auto bg-muted/20 rounded-md p-2">
            {blobUrl ? (
              <img
                src={blobUrl}
                alt={fileName}
                className="max-h-[70vh] max-w-full object-contain rounded shadow-sm"
              />
            ) : null}
          </div>
        );

      case "video":
        return (
          <div className="flex items-center justify-center min-h-[250px] max-h-[72vh] overflow-hidden bg-black/90 rounded-md">
            {blobUrl ? (
              <video
                src={blobUrl}
                controls
                autoPlay={false}
                preload="metadata"
                className="w-full max-h-[70vh] rounded"
              />
            ) : null}
          </div>
        );

      case "audio":
        return (
          <div className="flex flex-col items-center justify-center py-12 px-4 gap-4 bg-muted/30 rounded-md">
            <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
              <Music className="h-6 w-6 text-primary" />
            </div>
            <div className="text-center">
              <p className="text-[13px] font-medium">{fileName}</p>
              <p className="text-[11px] text-muted-foreground">Audio recording / playback</p>
            </div>
            {blobUrl && (
              <audio src={blobUrl} controls preload="metadata" className="w-full max-w-md mt-2" />
            )}
          </div>
        );

      case "pdf":
        return (
          <div className="w-full h-[72vh] rounded border border-border overflow-hidden">
            {blobUrl ? (
              <iframe
                src={blobUrl}
                title={fileName}
                className="w-full h-full border-0"
              />
            ) : null}
          </div>
        );

      case "docx":
        return (
          <div className="max-h-[72vh] overflow-auto rounded border border-border bg-white text-slate-900 p-6 docx-wrapper">
            <div ref={docxRef} className="min-w-0" />
          </div>
        );

      case "xlsx":
        return (
          <div className="flex flex-col max-h-[72vh] rounded border border-border bg-card overflow-hidden">
            {sheets.length > 1 && (
              <div className="flex items-center gap-1 border-b border-border bg-muted/40 px-3 py-1.5 overflow-x-auto shrink-0">
                <Table className="h-3.5 w-3.5 text-muted-foreground mr-1 shrink-0" />
                {sheets.map((s, idx) => (
                  <button
                    key={s.name}
                    onClick={() => setActiveSheetIdx(idx)}
                    className={`h-6 px-2.5 rounded text-[11px] font-medium transition-colors shrink-0 ${
                      activeSheetIdx === idx
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            )}
            <div
              className="flex-1 overflow-auto p-3 text-[12px]
                [&_table]:w-full [&_table]:border-collapse
                [&_th]:border [&_th]:border-border [&_th]:bg-muted/50 [&_th]:p-1.5 [&_th]:font-semibold [&_th]:text-left
                [&_td]:border [&_td]:border-border [&_td]:p-1.5 [&_td]:whitespace-nowrap"
              dangerouslySetInnerHTML={{
                __html: sheets[activeSheetIdx]?.html || "<p class='p-3 text-muted-foreground'>No sheet data</p>",
              }}
            />
          </div>
        );

      case "pptx":
      case "ppt": {
        const isPublicHttp = externalUrl && externalUrl.startsWith("http");
        const officeViewerUrl = isPublicHttp
          ? `https://view.officeapps.live.com/op/view.aspx?src=${encodeURIComponent(externalUrl)}`
          : null;

        return (
          <div className="flex flex-col items-center justify-center py-12 px-4 gap-4 bg-muted/20 border border-border rounded-lg text-center">
            <div className="h-16 w-16 rounded-xl bg-amber-500/10 flex items-center justify-center">
              <Presentation className="h-8 w-8 text-amber-500" />
            </div>
            <div>
              <h4 className="text-[14px] font-semibold">{fileName}</h4>
              <p className="text-[11px] text-muted-foreground mt-1 max-w-sm">
                PowerPoint presentation ({((file.file_size || 0) / 1024).toFixed(0)} KB). You can open it in Office Online Viewer or download for PowerPoint / Keynote.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
              {officeViewerUrl && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-[12px] gap-1.5"
                  onClick={() => window.open(officeViewerUrl, "_blank")}
                >
                  <ExternalLink className="h-3.5 w-3.5" /> View in Office Online
                </Button>
              )}
              <Button
                size="sm"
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
          <div className="max-h-[72vh] overflow-auto rounded border border-border bg-card p-5 min-w-0">
            {textContent ? (
              <div className="prose prose-sm dark:prose-invert max-w-none text-[13px] min-w-0 overflow-hidden
                [&_table]:w-full [&_table]:border-collapse [&_table]:text-[12px]
                [&_th]:border [&_th]:border-border [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold [&_th]:bg-muted/50
                [&_td]:border [&_td]:border-border [&_td]:px-2.5 [&_td]:py-1.5
                [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-muted/60 [&_pre]:p-3.5
                [&_code]:text-[12px] [&_code]:bg-muted/50 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded
                [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:mt-4 [&_h1]:mb-2
                [&_h2]:text-base [&_h2]:font-semibold [&_h2]:mt-3.5 [&_h2]:mb-2
                [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1
                [&_p]:my-2 [&_p]:leading-relaxed
                [&_ul]:my-2 [&_ul]:pl-4 [&_ul]:list-disc
                [&_ol]:my-2 [&_ol]:pl-4 [&_ol]:list-decimal
                [&_blockquote]:border-l-2 [&_blockquote]:border-primary/40 [&_blockquote]:pl-3.5 [&_blockquote]:italic [&_blockquote]:text-muted-foreground">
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
          <pre className="max-h-[72vh] overflow-auto bg-muted/40 p-4 rounded border border-border text-[12px] whitespace-pre-wrap font-mono leading-relaxed">
            {textContent || "Loading content…"}
          </pre>
        );

      default:
        return (
          <div className="flex flex-col items-center justify-center py-12 px-4 gap-3 bg-muted/20 border border-border rounded-lg text-center">
            <FileText className="h-10 w-10 text-muted-foreground" />
            <div>
              <p className="text-[13px] font-medium">Preview not available for this file type</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {file.mime_type || "binary file"} · {((file.file_size || 0) / 1024).toFixed(1)} KB
              </p>
            </div>
            <Button size="sm" variant="outline" className="h-7 text-[12px] gap-1.5 mt-2" onClick={downloadFile}>
              <Download className="h-3.5 w-3.5" /> Download file
            </Button>
          </div>
        );
    }
  };

  const fileSizeLabel = file.file_size
    ? `${(file.file_size / 1024).toFixed(1)} KB`
    : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-hidden flex flex-col p-4 sm:p-6">
        <DialogHeader className="shrink-0 pb-2">
          <DialogTitle className="text-[14px] font-semibold truncate pr-6">
            {fileName}
          </DialogTitle>
          <DialogDescription className="text-[11px] text-muted-foreground truncate">
            {[fileSizeLabel, file.mime_type || kind].filter(Boolean).join(" · ")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto my-1">
          {renderContent()}
        </div>

        <div className="flex items-center justify-between gap-2 pt-3 border-t border-border shrink-0">
          <span className="text-[11px] text-muted-foreground capitalize">
            Format: {kind}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[12px] gap-1.5"
              onClick={downloadFile}
              disabled={!blobUrl && !externalUrl}
            >
              <Download className="h-3.5 w-3.5" /> Download
            </Button>
            <Button
              size="sm"
              className="h-7 text-[12px]"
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


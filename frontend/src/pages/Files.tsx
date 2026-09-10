import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiList, apiCreate, apiDelete, apiUpload, apiStorageRemove, buildQuery, openSignedFile } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { PageShell, SectionCard, EmptyState } from "@/components/workplace/PageShell";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Eye, Upload, Search, Trash2, FileText, Loader2, X, CloudUpload,
  Image, FileCode, FileSpreadsheet, File, Share2, Video, Pencil, Brain
} from "lucide-react";
import type { Tables } from "@/lib/db-types";
import { toast } from "sonner";
import { FilePreview } from "@/components/FilePreview";
import { ShareFileDialog } from "@/components/ShareFileDialog";
import { RenameFileDialog } from "@/components/RenameFileDialog";

type FileRow = Tables<"workplace_files">;
type StagedFile = { id: number; file: File };

const CODE_EXTS = [".js",".ts",".tsx",".jsx",".py",".java",".go",".rs",".cpp",".c",".h",".css",".html",".json",".yaml",".yml",".toml",".xml",".sql",".sh",".md",".txt"];
const SHEET_EXTS = [".xlsx",".xls",".csv"];
const IMG_EXTS = [".png",".jpg",".jpeg",".gif",".webp",".svg",".bmp",".ico"];
const DOC_EXTS = [".pdf",".doc",".docx",".ppt",".pptx",".odt",".ods"];
const VIDEO_EXTS = [".mp4",".webm",".mov",".avi",".mkv",".m4a"];

const TYPE_TABS = [
  { key: "all", label: "All" },
  { key: "ai", label: "AI Generated" },
  { key: "docs", label: "Documents" },
  { key: "images", label: "Images" },
  { key: "videos", label: "Videos" },
  { key: "code", label: "Code" },
  { key: "sheets", label: "Sheets" },
  { key: "other", label: "Other" },
] as const;

function matchType(f: FileRow, tab: string): boolean {
  if (tab === "all") return true;
  if (tab === "ai") return (f as any).source === "ai";
  const n = (f.file_name || "").toLowerCase();
  const p = (f.file_path || "").toLowerCase();
  const m = (f.mime_type || "").toLowerCase();
  const isVideo = m.startsWith("video/") || VIDEO_EXTS.some((e) => n.endsWith(e)) || p.startsWith("recordings/");
  if (tab === "videos") return isVideo;
  if (tab === "docs") return m === "application/pdf" || DOC_EXTS.some((e) => n.endsWith(e));
  if (tab === "images") return m.startsWith("image/") || IMG_EXTS.some((e) => n.endsWith(e));
  if (tab === "code") return CODE_EXTS.some((e) => n.endsWith(e)) || m.startsWith("text/");
  if (tab === "sheets") return SHEET_EXTS.some((e) => n.endsWith(e));
  if (tab === "other") {
    return !isVideo && !m.startsWith("image/") && m !== "application/pdf"
      && !CODE_EXTS.some((e) => n.endsWith(e)) && !SHEET_EXTS.some((e) => n.endsWith(e))
      && !IMG_EXTS.some((e) => n.endsWith(e)) && !DOC_EXTS.some((e) => n.endsWith(e));
  }
  return true;
}

function fileIcon(f: FileRow) {
  const n = (f.file_name || "").toLowerCase();
  const p = (f.file_path || "").toLowerCase();
  const m = (f.mime_type || "").toLowerCase();
  const isVideo = m.startsWith("video/") || VIDEO_EXTS.some((e) => n.endsWith(e)) || p.startsWith("recordings/");
  if (isVideo) return <Video className="h-4 w-4 text-primary" />;
  if (m.startsWith("image/") || IMG_EXTS.some((e) => n.endsWith(e))) return <Image className="h-4 w-4 text-emerald-400" />;
  if (m === "application/pdf" || n.endsWith(".pdf")) return <FileText className="h-4 w-4 text-red-400" />;
  if (CODE_EXTS.some((e) => n.endsWith(e))) return <FileCode className="h-4 w-4 text-sky-400" />;
  if (SHEET_EXTS.some((e) => n.endsWith(e))) return <FileSpreadsheet className="h-4 w-4 text-green-400" />;
  return <File className="h-4 w-4 text-muted-foreground" />;
}

function fmtSize(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
}

export default function Files() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  const [typeTab, setTypeTab] = useState("all");
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [previewFile, setPreviewFile] = useState<FileRow | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [shareFile, setShareFile] = useState<FileRow | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [renameFile, setRenameFile] = useState<FileRow | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);

  const { data: files = [], refetch } = useQuery<FileRow[]>({
    queryKey: ["workplace_files", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      return (await apiList<FileRow>("workplace_files", buildQuery({
        eq__uploaded_by: user.id,
        order: "created_at.desc",
      }))) || [];
    },
    enabled: !!user?.id,
  });

  const stage = (list: FileList | null) => {
    if (!list) return;
    const next = Array.from(list).map((file) => ({ id: Date.now() + Math.random(), file }));
    setStaged((prev) => [...prev, ...next]);
  };

  const unstage = (id: number) => setStaged((prev) => prev.filter((s) => s.id !== id));

  const uploadAll = async () => {
    if (!user || staged.length === 0) return;
    const count = staged.length;
    // optimistic: show files instantly
    const optimisticRows: FileRow[] = staged.map((s) => ({
      id: `tmp-${s.id}`,
      file_name: s.file.name,
      file_path: `${user.id}/${Date.now()}-${s.file.name}`,
      file_size: s.file.size,
      mime_type: s.file.type || "application/octet-stream",
      uploaded_by: user.id,
      project_id: null,
      task_id: null,
      client_id: null,
      comment_id: null,
      version: 1,
      visibility: "private",
      created_at: new Date().toISOString(),
    } as unknown as FileRow));
    queryClient.setQueryData<FileRow[]>(["workplace_files", user.id], (old) => [...optimisticRows, ...(old || [])]);
    setStaged([]);
    setUploading(true);
    let failed = 0;
    let lastError = "";
    for (let i = 0; i < staged.length; i++) {
      const s = staged[i];
      const file = s.file;
      const path = `${user.id}/${Date.now()}-${file.name}`;
      let storedPath = path;
      try {
        const up = await apiUpload("workplace-files", file, path);
        storedPath = (up as any)?.path || path;
      } catch (err: any) {
        failed++;
        lastError = err?.message || "Storage upload failed";
        // remove optimistic for this file
        queryClient.setQueryData<FileRow[]>(["workplace_files", user.id], (old) => (old || []).filter((r) => r.id !== optimisticRows[i].id));
        continue;
      }
      const version = files.filter((f) => f.file_name === file.name).length + 1;
      try {
        const created = await apiCreate("workplace_files", {
          uploaded_by: user.id,
          project_id: null,
          file_name: file.name,
          file_path: storedPath,
          file_size: file.size,
          mime_type: file.type || "application/octet-stream",
          version,
          visibility: "private",
        }) as any;
        const real = created?.data || created;
        // replace optimistic with real
        queryClient.setQueryData<FileRow[]>(["workplace_files", user.id], (old) =>
          (old || []).map((r) => (r.id === optimisticRows[i].id ? { ...optimisticRows[i], ...(real || {}), file_path: storedPath } as FileRow : r))
        );
      } catch (err: any) {
        failed++;
        lastError = err?.message || "Database save failed";
        queryClient.setQueryData<FileRow[]>(["workplace_files", user.id], (old) => (old || []).filter((r) => r.id !== optimisticRows[i].id));
      }
    }
    setUploading(false);
    if (failed === 0) {
      toast.success(`${count} file(s) uploaded`);
    } else if (failed === count) {
      toast.error(`Upload failed: ${lastError}`);
    } else {
      toast.warning(`${count - failed} uploaded, ${failed} failed: ${lastError}`);
    }
    refetch();
  };

  const remove = async (f: FileRow) => {
    await apiStorageRemove("workplace-files", [f.file_path]);
    try {
      await apiDelete("workplace_files", `eq__id=${f.id}`);
    } catch (err: any) {
      return toast.error(err?.message || "Delete failed");
    }
    toast.success("File deleted");
    refetch();
  };

  const filtered = files.filter(
    (f) => f.file_name.toLowerCase().includes(q.toLowerCase()) && matchType(f, typeTab)
  );

  const counts: Record<string, number> = {
    all: files.length,
    ai: files.filter((f) => (f as any).source === "ai").length,
    docs: files.filter((f) => matchType(f, "docs")).length,
    images: files.filter((f) => matchType(f, "images")).length,
    videos: files.filter((f) => matchType(f, "videos")).length,
    code: files.filter((f) => matchType(f, "code")).length,
    sheets: files.filter((f) => matchType(f, "sheets")).length,
    other: files.filter((f) => matchType(f, "other")).length,
  };

  return (
    <PageShell
      title="My Files"
      actions={
        <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded bg-primary text-primary-foreground text-[12px] cursor-pointer">
          <Upload className="h-3.5 w-3.5" /> Upload
          <input type="file" multiple className="hidden" onChange={(e) => { stage(e.target.files); e.currentTarget.value = ""; }} />
        </label>
      }
    >
      {/* Search + type tabs */}
      <div className="flex flex-col gap-2">
        <div className="relative max-w-xs flex-1">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files" className="h-7 pl-7 text-[12px]" />
        </div>
        <div className="flex gap-1 flex-wrap">
          {TYPE_TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTypeTab(t.key)}
              className={`inline-flex items-center gap-1 h-6 px-2 rounded text-[11px] transition-colors ${
                typeTab === t.key
                  ? "bg-primary/15 text-primary font-medium"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {t.key === "images" && <Image className="h-3 w-3" />}
              {t.key === "videos" && <Video className="h-3 w-3" />}
              {t.key === "code" && <FileCode className="h-3 w-3" />}
              {t.key === "sheets" && <FileSpreadsheet className="h-3 w-3" />}
              {t.key === "docs" && <FileText className="h-3 w-3" />}
              {t.key === "all" && <File className="h-3 w-3" />}
              {t.key === "ai" && <Brain className="h-3 w-3 text-teal-400" />}
              {t.label}
              <span className="text-[9px] opacity-50">{counts[t.key]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Staged queue */}
      {staged.length > 0 && (
        <SectionCard title={`Ready to upload (${staged.length})`}>
          <div className="space-y-1.5">
            {staged.map((s) => (
              <div key={s.id} className="flex items-center gap-2 rounded border border-border px-2.5 py-2">
                <FileText className="h-4 w-4 text-primary shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] truncate">{s.file.name}</div>
                  <div className="text-[10px] text-muted-foreground">{fmtSize(s.file.size)}</div>
                </div>
                <button onClick={() => unstage(s.id)} disabled={uploading} className="text-muted-foreground hover:text-destructive disabled:opacity-40" title="Remove">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <Button size="sm" className="h-7 gap-1.5 text-[12px]" onClick={uploadAll} disabled={uploading}>
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudUpload className="h-3.5 w-3.5" />}
              {uploading ? "Uploading..." : `Upload ${staged.length} file(s)`}
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setStaged([])} disabled={uploading}>Cancel</Button>
          </div>
        </SectionCard>
      )}

      {/* File list */}
      <SectionCard title={`${filtered.length} file(s)`}>
        {filtered.length === 0 ? (
          <EmptyState text={files.length === 0 ? "No files uploaded yet." : "No files match your search."} />
        ) : (
          <div className="space-y-px">
            {filtered.map((f) => (
              <div key={f.id} className="group flex items-center gap-3 rounded px-2 py-2 hover:bg-muted transition-colors">
                {fileIcon(f)}
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-medium flex items-center gap-2">
                    <span className="truncate">{f.file_name}</span>
                    {(f as any).source === "ai" && (
                      <span className="px-1.5 py-0.5 text-[9px] bg-teal-500/15 text-teal-400 rounded border border-teal-500/20 font-semibold uppercase shrink-0 flex items-center gap-1">
                        <Brain className="h-2.5 w-2.5" /> AI
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-muted-foreground flex gap-2">
                    <span>{fmtSize(f.file_size)}</span>
                    <span>&middot;</span>
                    <span>{new Date(f.created_at).toLocaleDateString()}</span>
                    {f.version > 1 && <><span>&middot;</span><span className="text-primary/70">v{f.version}</span></>}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button onClick={() => openSignedFile({ file_path: f.file_path, file_name: f.file_name })} className="text-muted-foreground hover:text-primary" title="Download">
                    <CloudUpload className="h-3.5 w-3.5" />
                  </button>
                  <button onClick={() => { setPreviewFile(f); setPreviewOpen(true); }} className="text-muted-foreground hover:text-primary" title="Preview">
                    <Eye className="h-3.5 w-3.5" />
                  </button>
                  <button onClick={() => { setRenameFile(f); setRenameOpen(true); }} className="text-muted-foreground hover:text-primary" title="Rename">
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button onClick={() => { setShareFile(f); setShareOpen(true); }} className="text-muted-foreground hover:text-primary" title="Share to project or chat">
                    <Share2 className="h-3.5 w-3.5" />
                  </button>
                  {f.uploaded_by === user?.id && (
                    <button onClick={() => remove(f)} className="text-muted-foreground hover:text-destructive" title="Delete">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <FilePreview file={previewFile} open={previewOpen} onOpenChange={setPreviewOpen} />
      <ShareFileDialog file={shareFile} open={shareOpen} onOpenChange={setShareOpen} />
      <RenameFileDialog
        file={renameFile}
        open={renameOpen}
        onOpenChange={setRenameOpen}
        onRenamed={() => {
          queryClient.invalidateQueries({ queryKey: ["workplace_files"] });
        }}
      />
    </PageShell>
  );
}

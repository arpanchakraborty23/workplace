import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiList, apiCreate, apiDelete, apiUpload, apiStorageRemove, buildQuery } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory } from "@/hooks/use-workplace";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Eye, Download, Upload, Search, Trash2, FileText, Loader2, X, CloudUpload } from "lucide-react";
import type { Tables } from "@/lib/db-types";
import { toast } from "sonner";
import { FilePreview } from "@/components/FilePreview";

type FileRow = Tables<"workplace_files">;

type StagedFile = { id: number; file: File };

export default function Files() {
  const { user } = useAuth();
  const { nameOf } = useDirectory();
  const [q, setQ] = useState("");
  const [project, setProject] = useState("all");
  const [uploadTo, setUploadTo] = useState("none");
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [previewFile, setPreviewFile] = useState<FileRow | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const { data: files = [], refetch } = useQuery<FileRow[]>({
    queryKey: ["workplace_files"],
    queryFn: () => apiList<FileRow>("workplace_files", buildQuery({ order: "created_at.desc" })) as Promise<FileRow[]>,
  });

  const { data: projects = [] } = useQuery<Tables<"projects">[]>({
    queryKey: ["projects"],
    queryFn: () => apiList<Tables<"projects">>("projects", buildQuery({ order: "name.asc" })) as Promise<Tables<"projects">[]>,
  });

  const stage = (list: FileList | null) => {
    if (!list) return;
    const next = Array.from(list).map((file) => ({ id: Date.now() + Math.random(), file }));
    setStaged((prev) => [...prev, ...next]);
  };

  const unstage = (id: number) => setStaged((prev) => prev.filter((s) => s.id !== id));

  const uploadAll = async () => {
    if (!user || staged.length === 0) return;
    setUploading(true);
    let failed = 0;
    let lastError = "";
    for (const s of staged) {
      const file = s.file;
      const path = `${user.id}/${Date.now()}-${file.name}`;
      try {
        await apiUpload("workplace-files", file, path);
      } catch (err: any) {
        failed++;
        lastError = err?.message || "Storage upload failed";
        continue;
      }
      const version = files.filter((f) => f.file_name === file.name).length + 1;
      try {
        await apiCreate("workplace_files", {
          uploaded_by: user.id,
          project_id: uploadTo === "none" ? null : uploadTo,
          file_name: file.name,
          file_path: path,
          file_size: file.size,
          mime_type: file.type,
          version,
          visibility: "private",
        });
      } catch (err: any) {
        failed++;
        lastError = err?.message || "Database save failed";
      }
    }
    setUploading(false);
    setStaged([]);
    if (failed === 0) {
      toast.success(`${staged.length} file(s) uploaded`);
    } else if (failed === staged.length) {
      toast.error(`Upload failed: ${lastError}`);
    } else {
      toast.warning(`${staged.length - failed} uploaded, ${failed} failed: ${lastError}`);
    }
    refetch();
  };

  const openPreview = (f: FileRow) => {
    setPreviewFile(f);
    setPreviewOpen(true);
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

  const projectName = (id?: string | null) => projects.find((p) => p.id === id)?.name || "General";

  const filtered = files.filter(
    (f) => f.file_name.toLowerCase().includes(q.toLowerCase()) && (project === "all" || f.project_id === project)
  );

  return (
    <PageShell
      title="Files"
      actions={
        <div className="flex items-center gap-2">
          <Select value={uploadTo} onValueChange={setUploadTo}>
            <SelectTrigger className="h-7 w-[150px] text-[11px]"><SelectValue placeholder="Folder" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">General</SelectItem>
              {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded bg-primary text-primary-foreground text-[12px] cursor-pointer">
            <Upload className="h-3.5 w-3.5" /> Select files
            <input type="file" multiple className="hidden" onChange={(e) => { stage(e.target.files); e.currentTarget.value = ""; }} />
          </label>
        </div>
      }
    >
      <div className="flex flex-wrap gap-2">
        <div className="relative max-w-xs flex-1">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files" className="h-7 pl-7 text-[12px]" />
        </div>
        <Select value={project} onValueChange={setProject}>
          <SelectTrigger className="h-7 w-[160px] text-[12px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All folders</SelectItem>
            {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {staged.length > 0 && (
        <SectionCard title={`Ready to upload (${staged.length})`}>
          <div className="space-y-1.5">
            {staged.map((s) => (
              <div key={s.id} className="flex items-center gap-2 rounded border border-border px-2.5 py-2">
                <FileText className="h-4 w-4 text-primary shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] truncate">{s.file.name}</div>
                  <div className="text-[10px] text-muted-foreground">{(s.file.size / 1024).toFixed(0)} KB</div>
                </div>
                <button onClick={() => unstage(s.id)} disabled={uploading} className="text-muted-foreground hover:text-destructive disabled:opacity-40" title="Remove"><X className="h-3.5 w-3.5" /></button>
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

      <SectionCard title={`${filtered.length} file(s)`}>
        {filtered.length === 0 ? (
          <EmptyState text="No files found." />
        ) : (
          <div className="space-y-1">
            {filtered.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-3 rounded px-2 py-2 hover:bg-muted">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 text-primary shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12px] truncate">{f.file_name}</div>
                    <div className="text-[10px] text-muted-foreground">
                      {(f.file_size / 1024).toFixed(0)} KB Â· {nameOf(f.uploaded_by)} Â· {new Date(f.created_at).toLocaleDateString()}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Chip>{projectName(f.project_id)}</Chip>
                  <Chip tone="info">v{f.version}</Chip>
                  <button onClick={() => openPreview(f)} className="text-muted-foreground hover:text-primary" title="View in app"><Eye className="h-3.5 w-3.5" /></button>
                  {f.uploaded_by === user?.id && (
                    <button onClick={() => remove(f)} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
      <FilePreview file={previewFile} open={previewOpen} onOpenChange={setPreviewOpen} />
    </PageShell>
  );
}

import { useEffect, useState } from "react";
import { apiList, apiCreate, apiDelete, apiUpload, apiStorageRemove, buildQuery } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory } from "@/hooks/use-workplace";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Eye, Download, Upload, Search, Trash2, FileText } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";
import { FilePreview } from "@/components/FilePreview";

type FileRow = Tables<"workplace_files">;

export default function Files() {
  const { user } = useAuth();
  const { nameOf } = useDirectory();
  const [files, setFiles] = useState<FileRow[]>([]);
  const [projects, setProjects] = useState<Tables<"projects">[]>([]);
  const [q, setQ] = useState("");
  const [project, setProject] = useState("all");
  const [uploadTo, setUploadTo] = useState("none");
  const [uploading, setUploading] = useState(false);
  const [previewFile, setPreviewFile] = useState<FileRow | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const load = async () => {
    const [f, p] = await Promise.all([
      apiList<FileRow>("workplace_files", buildQuery({ order: "created_at.desc" })),
      apiList<Tables<"projects">>("projects", buildQuery({ order: "name.asc" })),
    ]);
    setFiles((f as FileRow[]) || []);
    setProjects((p as Tables<"projects">[]) || []);
  };

  useEffect(() => { load(); }, []);

  const upload = async (file: File) => {
    if (!user) return;
    setUploading(true);
    const path = `${user.id}/${Date.now()}-${file.name}`;
    try {
      await apiUpload("workplace-files", file, path);
    } catch (err: any) {
      setUploading(false);
      return toast.error(err?.message || "Upload failed");
    }
    const version = files.filter((f) => f.file_name === file.name).length + 1;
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
    setUploading(false);
    toast.success("File uploaded (private — only you can see it until shared)");
    load();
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
    load();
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
            <Upload className="h-3.5 w-3.5" /> {uploading ? "Uploading..." : "Upload"}
            <input type="file" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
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
                      {(f.file_size / 1024).toFixed(0)} KB · {nameOf(f.uploaded_by)} · {new Date(f.created_at).toLocaleDateString()}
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

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Share2, MessageSquare, FolderKanban, Loader2, Check, Search } from "lucide-react";
import { apiList, apiUpdate, buildQuery } from "@/lib/api";
import { toast } from "sonner";
import type { Tables } from "@/lib/db-types";

type FileRow = Tables<"workplace_files">;
type ProjectRow = Tables<"projects">;

interface ShareFileDialogProps {
  file: FileRow | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}

export function ShareFileDialog({ file, open, onOpenChange }: ShareFileDialogProps) {
  const [tab, setTab] = useState<"project" | "chat">("project");
  const [search, setSearch] = useState("");
  const [sharing, setSharing] = useState(false);
  const [done, setDone] = useState(false);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const { data: projects = [] } = useQuery<ProjectRow[]>({
    queryKey: ["projects"],
    queryFn: async () => (await apiList<ProjectRow>("projects", buildQuery({ order: "name.asc" }))) || [],
    enabled: open && tab === "project",
  });

  const filtered = projects.filter((p) =>
    p.name.toLowerCase().includes(search.toLowerCase())
  );

  const shareToProject = async (project: ProjectRow) => {
    if (!file) return;
    setSharing(true);
    try {
      await apiUpdate("workplace_files", `eq__id=${file.id}`, { project_id: project.id });
      await queryClient.invalidateQueries({ queryKey: ["workplace_files"], exact: false });
      toast.success(`Shared to "${project.name}"`);
      setDone(true);
      setTimeout(() => { onOpenChange(false); setDone(false); }, 800);
    } catch (err: any) {
      toast.error(err?.message || "Failed to share");
    } finally {
      setSharing(false);
    }
  };

  const shareToChat = () => {
    if (!file) return;
    navigate(`/chat?attach_file=${encodeURIComponent(file.file_path)}&attach_name=${encodeURIComponent(file.file_name)}`);
    onOpenChange(false);
  };

  const reset = () => {
    setDone(false);
    setSearch("");
    setTab("project");
  };

  if (!file) return null;

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="text-[13px] flex items-center gap-2">
            <Share2 className="h-4 w-4" /> Share "{file.file_name}"
          </DialogTitle>
        </DialogHeader>

        {/* Tab buttons */}
        <div className="flex gap-1 border-b border-border pb-2">
          <button
            onClick={() => setTab("project")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-[12px] transition-colors ${
              tab === "project" ? "bg-primary/15 text-primary font-medium" : "text-muted-foreground hover:bg-muted"
            }`}
          >
            <FolderKanban className="h-3.5 w-3.5" /> Project
          </button>
          <button
            onClick={() => setTab("chat")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-[12px] transition-colors ${
              tab === "chat" ? "bg-primary/15 text-primary font-medium" : "text-muted-foreground hover:bg-muted"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" /> Chat
          </button>
        </div>

        {tab === "project" ? (
          <div className="space-y-2">
            {done ? (
              <div className="flex items-center gap-2 py-6 justify-center text-[13px] text-primary">
                <Check className="h-4 w-4" /> Shared successfully
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search projects..."
                    className="w-full h-8 pl-7 pr-3 rounded border border-border bg-background text-[12px] outline-none focus:border-primary"
                  />
                </div>
                <div className="max-h-[300px] overflow-y-auto space-y-px">
                  {filtered.length === 0 ? (
                    <p className="text-[12px] text-muted-foreground py-4 text-center">No projects found</p>
                  ) : (
                    filtered.map((p) => (
                      <button
                        key={p.id}
                        disabled={sharing || file.project_id === p.id}
                        onClick={() => shareToProject(p)}
                        className={`w-full flex items-center gap-2 px-2.5 py-2 rounded text-left transition-colors ${
                          file.project_id === p.id
                            ? "bg-primary/10 text-primary cursor-default"
                            : "hover:bg-muted"
                        }`}
                      >
                        <FolderKanban className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[12px] truncate">{p.name}</div>
                          {p.client_name && <div className="text-[10px] text-muted-foreground">{p.client_name}</div>}
                        </div>
                        {file.project_id === p.id && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                        {sharing && <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />}
                      </button>
                    ))
                  )}
                </div>
                {file.project_id && (
                  <button
                    disabled={sharing}
                    onClick={async () => {
                      setSharing(true);
                      try {
                        await apiUpdate("workplace_files", `eq__id=${file.id}`, { project_id: null });
                        await queryClient.invalidateQueries({ queryKey: ["workplace_files"], exact: false });
                        toast.success("Removed from project");
                        setDone(true);
                        setTimeout(() => { onOpenChange(false); setDone(false); }, 800);
                      } catch { toast.error("Failed"); }
                      finally { setSharing(false); }
                    }}
                    className="w-full text-[11px] text-muted-foreground hover:text-destructive py-1.5"
                  >
                    Unlink from current project
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-[12px] text-muted-foreground">
              This will open Chat with the file pre-attached. Just hit Send.
            </p>
            <Button size="sm" className="h-8 gap-1.5 text-[12px] w-full" onClick={shareToChat}>
              <MessageSquare className="h-3.5 w-3.5" /> Open Chat with file
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

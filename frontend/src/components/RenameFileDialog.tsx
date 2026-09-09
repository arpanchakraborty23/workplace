import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { apiUpdate, buildQuery } from "@/lib/api";
import type { Tables } from "@/lib/db-types";

interface RenameFileDialogProps {
  file: Tables<"workplace_files"> | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRenamed?: (updatedFile: Tables<"workplace_files">) => void;
}

export function RenameFileDialog({ file, open, onOpenChange, onRenamed }: RenameFileDialogProps) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (file && open) {
      setName(file.file_name || "");
    }
  }, [file, open]);

  if (!file) return null;

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("File name cannot be empty");
      return;
    }
    if (trimmed === file.file_name) {
      onOpenChange(false);
      return;
    }

    setSaving(true);
    try {
      await apiUpdate(
        "workplace_files",
        buildQuery({ eq__id: file.id }),
        { file_name: trimmed }
      );
      toast.success("File renamed successfully");
      const updated = { ...file, file_name: trimmed };
      if (onRenamed) onRenamed(updated);
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || "Failed to rename file");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSave}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[14px]">
              <Pencil className="h-4 w-4 text-primary" />
              Rename file
            </DialogTitle>
            <DialogDescription className="text-[11px] text-muted-foreground">
              Enter a new name for this file. The extension should typically remain the same.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. quarterly-report.xlsx"
              className="h-8 text-[12px]"
              autoFocus
              disabled={saving}
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[12px]"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-7 text-[12px] gap-1"
              disabled={saving || !name.trim()}
            >
              {saving && <Loader2 className="h-3 w-3 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

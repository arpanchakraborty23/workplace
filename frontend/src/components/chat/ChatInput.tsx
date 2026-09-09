import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Paperclip, Send, X, Upload, FileText, Eye, Code2,
  Columns2, Loader2, Image, File, FolderOpen, Search,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type ViewMode = "raw" | "preview" | "split";

export interface AttachedFile {
  name: string;
  url?: string;
  uploading?: boolean;
  type?: string;
}

interface WorkspaceFile {
  id: string;
  file_name: string;
  file_path: string;
  file_size: number;
  mime_type?: string;
}

interface ChatInputProps {
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: () => void;
  sending?: boolean;
  canSend?: boolean;
  attachedFile: AttachedFile | null;
  onAttachFile: (file: AttachedFile) => void;
  onRemoveFile: () => void;
  onUploadLocal: (file: File) => void;
  workspaceFiles?: WorkspaceFile[];
  onPickWorkspaceFile?: (file: WorkspaceFile) => void;
  onSearchFiles?: (query: string) => void;
  searching?: boolean;
  onFilePickerOpenChange?: (open: boolean) => void;
  placeholder?: string;
  viewMode?: ViewMode;
  onViewModeChange?: (mode: ViewMode) => void;
}

function getFileIcon(name: string) {
  const ext = name.split(".").pop()?.toLowerCase() || "";
  if (["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp"].includes(ext)) return Image;
  if (["md", "txt", "doc", "docx", "pdf"].includes(ext)) return FileText;
  return File;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ChatInput({
  draft,
  onDraftChange,
  onSend,
  sending = false,
  canSend = true,
  attachedFile,
  onAttachFile,
  onRemoveFile,
  onUploadLocal,
  workspaceFiles = [],
  onPickWorkspaceFile,
  onSearchFiles,
  searching = false,
  onFilePickerOpenChange,
  placeholder = "Send a message...",
  viewMode,
  onViewModeChange,
}: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const [showFilePicker, setShowFilePicker] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [fileTab, setFileTab] = useState<"upload" | "files">("upload");
  const [fileSearch, setFileSearch] = useState("");

  const handleOpenChange = useCallback((open: boolean) => {
    setShowFilePicker(open);
    onFilePickerOpenChange?.(open);
    if (!open) {
      setFileTab("upload");
      setFileSearch("");
    }
  }, [onFilePickerOpenChange]);

  const handleTabChange = useCallback((tab: "upload" | "files") => {
    setFileTab(tab);
    if (tab === "files" && onSearchFiles) {
      onSearchFiles(fileSearch);
    }
  }, [fileSearch, onSearchFiles]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxH = 200;
    el.style.height = `${Math.min(el.scrollHeight, maxH)}px`;
    el.style.overflowY = el.scrollHeight > maxH ? "auto" : "hidden";
  }, [draft]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (canSend && !sending && !attachedFile?.uploading) onSend();
      }
    },
    [canSend, sending, attachedFile?.uploading, onSend]
  );

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      console.log("[ChatInput] Local file chosen from computer:", file.name, `(${file.size} bytes)`);
      onUploadLocal(file);
      setShowFilePicker(false);
      setFileTab("upload");
      setFileSearch("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    [onUploadLocal]
  );

  // Debounced server-side search
  const handleSearchChange = useCallback(
    (value: string) => {
      setFileSearch(value);
      if (onSearchFiles) {
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
        searchTimerRef.current = setTimeout(() => {
          console.log("[ChatInput] Searching files for:", value);
          onSearchFiles(value);
        }, 300);
      }
    },
    [onSearchFiles]
  );

  // Client-side fallback filter when no server search
  const filteredFiles = onSearchFiles
    ? workspaceFiles
    : workspaceFiles.filter((f) =>
        fileSearch ? f.file_name.toLowerCase().includes(fileSearch.toLowerCase()) : true
      );

  return (
    <div className="w-full max-w-3xl mx-auto px-4 pb-4">
      <div
        className={cn(
          "relative rounded-2xl border transition-all duration-200",
          "bg-card/80 backdrop-blur-xl shadow-lg",
          isFocused
            ? "border-[var(--ring)]/40 shadow-xl ring-1 ring-[var(--ring)]/20"
            : "border-border/60"
        )}
      >
        {/* Attached file preview */}
        {attachedFile && (
          <div className="flex items-center gap-2 px-4 pt-3 pb-0">
            <div className="flex items-center gap-2 rounded-lg bg-muted/50 border border-border/50 px-3 py-1.5 text-[11px] max-w-full">
              {(() => {
                const Icon = getFileIcon(attachedFile.name);
                return <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
              })()}
              <span className="truncate text-foreground/80">
                {attachedFile.name}
              </span>
              {attachedFile.uploading && (
                <Loader2 className="h-3 w-3 animate-spin text-muted-foreground shrink-0" />
              )}
              {!attachedFile.uploading && (
                <button
                  onClick={onRemoveFile}
                  className="ml-0.5 text-muted-foreground/50 hover:text-foreground transition-colors shrink-0"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Textarea */}
        <div className="flex items-end">
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            placeholder={placeholder}
            rows={1}
            className={cn(
              "flex-1 resize-none bg-transparent px-4 pt-3 pb-2 text-[13px] leading-relaxed",
              "placeholder:text-muted-foreground/50 focus:outline-none",
              "min-h-[40px] max-h-[200px]"
            )}
          />
        </div>

        {/* Bottom toolbar */}
        <div className="flex items-center justify-between px-3 pb-2.5 pt-0.5">
          <div className="flex items-center gap-0.5">
            {/* File attach button */}
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleFileChange}
            />
            <Popover open={showFilePicker} onOpenChange={handleOpenChange}>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/50"
                  title="Attach file"
                >
                  <Paperclip className="h-4 w-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 p-0 rounded-xl border-border/50 shadow-2xl">
                {/* Tab bar */}
                <div className="flex border-b border-border/50">
                  <button
                    onClick={() => handleTabChange("upload")}
                    className={cn(
                      "flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-[11px] font-medium transition-colors",
                      fileTab === "upload"
                        ? "text-foreground border-b-2 border-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Upload className="h-3 w-3" /> Upload
                  </button>
                  <button
                    onClick={() => handleTabChange("files")}
                    className={cn(
                      "flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-[11px] font-medium transition-colors",
                      fileTab === "files"
                        ? "text-foreground border-b-2 border-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <FolderOpen className="h-3 w-3" /> Files section
                    {workspaceFiles.length > 0 && (
                      <span className="ml-0.5 text-[9px] bg-muted rounded-full px-1.5 py-0.5">
                        {workspaceFiles.length}
                      </span>
                    )}
                  </button>
                </div>

                {/* Upload tab */}
                {fileTab === "upload" && (
                  <div className="p-3">
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full h-9 text-[11px] gap-1.5 justify-start rounded-lg border-dashed"
                      onClick={() => {
                        fileInputRef.current?.click();
                        handleOpenChange(false);
                      }}
                    >
                      <Upload className="h-3.5 w-3.5" /> Upload from computer
                    </Button>
                    <p className="text-[10px] text-muted-foreground/50 text-center mt-2">
                      Supports any file type
                    </p>
                  </div>
                )}

                {/* Files section tab */}
                {fileTab === "files" && (
                  <div>
                    {/* Search */}
                    <div className="px-3 pt-2.5 pb-1.5">
                      <div className="relative">
                        <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground/50" />
                        <Input
                          placeholder="Search files..."
                          value={fileSearch}
                          onChange={(e) => handleSearchChange(e.target.value)}
                          className="h-7 text-[11px] pl-7 bg-muted/30"
                        />
                        {searching && (
                          <Loader2 className="absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 animate-spin text-muted-foreground" />
                        )}
                      </div>
                    </div>

                    {filteredFiles.length > 0 ? (
                      <div className="max-h-[260px] overflow-y-auto pb-1">
                        {filteredFiles.map((f) => {
                          const Icon = getFileIcon(f.file_name);
                          return (
                            <button
                              key={f.id}
                              onClick={() => {
                                onPickWorkspaceFile?.(f);
                                handleOpenChange(false);
                              }}
                              className="flex w-full items-center gap-2.5 px-3 py-2 text-[11px] hover:bg-muted/50 transition-colors text-left"
                            >
                              <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                              <div className="flex-1 min-w-0">
                                <div className="truncate text-foreground">{f.file_name}</div>
                                <div className="text-[9px] text-muted-foreground">
                                  {formatSize(f.file_size)}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="px-3 py-8 text-center">
                        <FolderOpen className="h-8 w-8 mx-auto text-muted-foreground/20 mb-2" />
                        {fileSearch ? (
                          <p className="text-[11px] text-muted-foreground/60">No files match "{fileSearch}"</p>
                        ) : (
                          <>
                            <p className="text-[11px] text-muted-foreground/60">No files in your workspace</p>
                            <p className="text-[10px] text-muted-foreground/40 mt-0.5">
                              Upload files to attach them here
                            </p>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </PopoverContent>
            </Popover>

            {/* View mode toggles */}
            {onViewModeChange && (
              <div className="flex items-center border border-border/50 rounded-lg ml-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "h-7 w-7 rounded-l-lg rounded-r-none",
                    viewMode === "raw"
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                  )}
                  onClick={() => onViewModeChange("raw")}
                  title="Raw markdown"
                >
                  <Code2 className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "h-7 w-7 rounded-none border-x border-border/50",
                    viewMode === "preview"
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                  )}
                  onClick={() => onViewModeChange("preview")}
                  title="Preview"
                >
                  <Eye className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "h-7 w-7 rounded-r-lg rounded-l-none",
                    viewMode === "split"
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                  )}
                  onClick={() => onViewModeChange("split")}
                  title="Split view"
                >
                  <Columns2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </div>

          {/* Send button */}
          <Button
            size="icon"
            className={cn(
              "h-7 w-7 rounded-lg transition-all duration-200",
              canSend && !sending && !attachedFile?.uploading
                ? "bg-foreground text-background hover:bg-foreground/90 shadow-sm"
                : "bg-muted text-muted-foreground/40 cursor-not-allowed"
            )}
            onClick={() => {
              if (canSend && !sending && !attachedFile?.uploading) {
                onSend();
              }
            }}
            disabled={!canSend || sending || Boolean(attachedFile?.uploading)}
            title={attachedFile?.uploading ? "File uploading..." : "Send message"}
          >
            {sending || attachedFile?.uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
          </Button>
        </div>
      </div>

      {/* Hint text */}
      <p className="text-[10px] text-muted-foreground/40 text-center mt-1.5">
        Shift + Enter for new line
      </p>
    </div>
  );
}

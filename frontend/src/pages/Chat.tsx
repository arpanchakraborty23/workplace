import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiList, apiCreate, apiGet, apiUpload, buildQuery, authHeaders, openSignedFile } from "@/lib/api";
import { AppLayout } from "@/components/AppLayout";
import { useAuth } from "@/contexts/AuthContext";
import { useLiveCall } from "@/contexts/LiveCallContext";
import { useDirectory, initials } from "@/hooks/use-workplace";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Hash, Phone, Send, Loader2, ScrollText, FileText,
  Paperclip, Palette, X, Upload, Check, Sparkles, Bot,
} from "lucide-react";
import { ChatMessage } from "@/components/chat/ChatMessage";
import type { Tables } from "@/lib/db-types";

type Channel = Tables<"channels">;
type Message = Tables<"messages">;
type Policy = Tables<"policies">;

const WALLPAPERS = [
  { id: "nebula", label: "Nebula", class: "wallpaper-nebula", preview: "bg-gradient-to-br from-violet-950/40 via-[#0c0a1a] to-indigo-950/30" },
  { id: "midnight", label: "Midnight", class: "wallpaper-midnight", preview: "bg-gradient-to-br from-blue-950/40 via-[#060d1a] to-cyan-950/20" },
  { id: "forest", label: "Forest", class: "wallpaper-forest", preview: "bg-gradient-to-br from-emerald-950/30 via-[#050f0a] to-green-950/20" },
  { id: "sunset", label: "Sunset", class: "wallpaper-sunset", preview: "bg-gradient-to-br from-rose-950/30 via-[#0c0810] to-orange-950/20" },
  { id: "pure", label: "Pure Dark", class: "wallpaper-pure", preview: "bg-[#0c0b10]" },
  { id: "carbon", label: "Carbon", class: "wallpaper-carbon", preview: "bg-[#101010]" },
] as const;

const WP_KEY = "mk_chat_wallpaper";

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric" });
}

export default function Chat() {
  const { user } = useAuth();
  const live = useLiveCall();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { people, byId, loading } = useDirectory();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [activePolicyId, setActivePolicyId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── URL params for file sharing from Files page ──
  const [searchParams, setSearchParams] = useSearchParams();
  const attachFile = searchParams.get("attach_file");
  const attachName = searchParams.get("attach_name");

  useEffect(() => {
    if (attachFile && attachName) {
      setAttachedFile({ name: attachName, url: attachFile });
      setSearchParams({}, { replace: true });
    }
  }, [attachFile, attachName]);

  // ── Wallpaper ──
  const [wallpaper, setWallpaper] = useState<string>(() => localStorage.getItem(WP_KEY) || "nebula");
  const wpClass = WALLPAPERS.find((w) => w.id === wallpaper)?.class || "wallpaper-nebula";

  const changeWallpaper = useCallback((id: string) => {
    setWallpaper(id);
    localStorage.setItem(WP_KEY, id);
  }, []);

  // ── File attachment ──
  const [attachedFile, setAttachedFile] = useState<{ name: string; url?: string; uploading?: boolean } | null>(null);
  const [showFilePicker, setShowFilePicker] = useState(false);

  // Fetch workspace files for the picker (only current user's files)
  const { data: workspaceFiles = [] } = useQuery<{ id: string; file_name: string; file_path: string; file_size: number }[]>({
    queryKey: ["workspace_files"],
    queryFn: async () => {
      try {
        return (await apiList<{ id: string; file_name: string; file_path: string; file_size: number }>(
          "workplace_files", buildQuery({ eq__uploaded_by: user?.id, order: "created_at.desc", limit: 50 })
        )) || [];
      } catch { return []; }
    },
    enabled: showFilePicker && !!user?.id,
  });

  const handleLocalUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    setAttachedFile({ name: file.name, uploading: true });
    try {
      // Upload to storage backend (correct endpoint: /api/storage/workplace-files/upload)
      const uploadResult = await apiUpload("workplace-files", file);
      // Create a DB record so the file is trackable
      const dbFile = await apiCreate("workplace_files", {
        file_name: file.name,
        file_path: uploadResult.path,
        file_size: file.size,
        mime_type: file.type || "application/octet-stream",
        uploaded_by: user.id,
      }) as { id: string; file_name: string; file_path: string; file_size: number; mime_type: string };
      setAttachedFile({ name: file.name, url: dbFile.file_path, uploading: false });
    } catch {
      setAttachedFile({ name: file.name, uploading: false });
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [user]);

  const attachWorkspaceFile = useCallback((f: { id: string; file_name: string; file_path: string }) => {
    setAttachedFile({ name: f.file_name, url: f.file_path });
    setShowFilePicker(false);
  }, []);

  // ── Data ──
  const { data: channels = [] } = useQuery<Channel[]>({
    queryKey: ["channels"],
    queryFn: async () => {
      const data = await apiList<Channel>("channels", buildQuery({ order: "name.asc" }));
      return data || [];
    },
  });

  const { data: policies = [] } = useQuery<Policy[]>({
    queryKey: ["policies"],
    queryFn: async () => {
      try {
        return (await apiGet<Policy[]>("/api/policies")) || [];
      } catch { return []; }
    },
  });

  const { data: messages = [] } = useQuery<Message[]>({
    queryKey: ["messages", activeId ?? "none"],
    queryFn: async () => {
      if (!activeId) return [];
      const data = await apiList<Message>("messages", buildQuery({ eq__channel_id: activeId, order: "created_at.asc" }));
      return data || [];
    },
    enabled: !!activeId,
  });

  const selfId = user?.id;
  const selfName = user?.user_metadata?.full_name || user?.email || "You";

  const peers = useMemo(() => people.filter((p) => p.user_id !== selfId), [people, selfId]);

  useEffect(() => {
    if (loading || channels.length === 0 || activeId) return;
    const company = channels.find((c) => c.type === "company");
    if (company) setActiveId(company.id);
  }, [loading, channels, activeId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const openChannel = (id: string) => { setActivePolicyId(null); setActiveId(id); };
  const openPolicy = (id: string) => { setActiveId(null); setActivePolicyId(id); };

  const getOrCreateDm = async (peerId: string, peerName: string): Promise<Channel> => {
    const dmId = `dm:${[selfId, peerId].sort().join(":")}`;
    const existing = await apiList<Channel>("channels", buildQuery({ eq__id: dmId }), true);
    if (existing) return existing;
    const channel: Channel = { id: dmId, project_id: null, name: peerName, type: "dm", created_at: new Date().toISOString() };
    await apiCreate("channels", channel);
    await apiCreate("channel_members", { channel_id: dmId, user_id: selfId });
    await apiCreate("channel_members", { channel_id: dmId, user_id: peerId });
    queryClient.invalidateQueries({ queryKey: ["channels"], exact: false });
    return channel;
  };

  const openDm = async (peerId: string) => {
    const peer = byId[peerId];
    const channel = await getOrCreateDm(peerId, peer?.full_name || "Contact");
    setActiveId(channel.id);
  };

  const activeChannel = channels.find((c) => c.id === activeId);
  const activeTitle = activeChannel?.type === "dm" ? activeChannel.name : (activeChannel?.name || "");
  const activeKind = activeChannel?.type || "channel";
  const activePolicy = policies.find((p) => p.id === activePolicyId) || null;

  const send = async () => {
    if (!activeId || (!draft.trim() && !attachedFile) || !selfId) return;
    setSending(true);
    const text = draft.trim();
    // Build content — file info as markdown link for proper rendering
    let content = text;
    if (attachedFile) {
      const fileLink = attachedFile.url
        ? `[📄 ${attachedFile.name}](file:${attachedFile.url})`
        : `📄 ${attachedFile.name}`;
      content = text ? `${text}\n${fileLink}` : fileLink;
    }
    await apiCreate("messages", {
      channel_id: activeId,
      sender_id: selfId,
      content,
      file_id: attachedFile?.url || null,
    });
    setDraft("");
    setAttachedFile(null);
    queryClient.invalidateQueries({ queryKey: ["messages"], exact: false });
    setSending(false);
  };

  const startCall = async () => {
    if (!activeId || !selfId) return;
    const peerId = activeKind === "dm"
      ? activeId.replace(/^dm:/, "").split(":").find((id: string) => id !== selfId)
      : null;
    try {
      if (!peerId) throw new Error("no-peer");
      const authHeader = authHeaders();
      const r = await fetch(`${(import.meta.env.VITE_API_URL as string) || "http://localhost:8000"}/api/calls/direct`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader },
        body: JSON.stringify({ callee_ids: [peerId], title: `Call with ${activeTitle}` }),
      });
      if (!r.ok) throw new Error("ringing failed");
      const j = await r.json();
      await live.startCall(j.room);
    } catch {
      await live.startCall(`chat-${activeId.slice(-6)}`);
    }
  };

  return (
    <AppLayout>
      <div className="flex h-full">
        {/* ── Sidebar ── */}
        <aside className={`w-60 shrink-0 flex-col border-r border-border bg-card ${activeId ? "hidden md:flex" : "flex"}`}>
          <div className="px-3 h-11 flex items-center border-b border-border">
            <span className="text-[13px] font-medium">Chat</span>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[10px] gap-1 text-primary hover:bg-primary/10"
              onClick={() => navigate("/ai")}
              title="Open AI Studio"
            >
              <Sparkles className="h-3 w-3" /> AI Studio
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto py-2">
            <div className="px-2 pb-2">
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start gap-2 h-7 text-[11px] font-semibold border-primary/30 text-primary hover:bg-primary/10"
                onClick={() => navigate("/ai")}
              >
                <Sparkles className="h-3.5 w-3.5" /> Multi-modal AI Studio
              </Button>
            </div>
            <div className="px-2 pb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Channels</div>
            <div className="space-y-px">
              {channels.filter((c) => c.type !== "dm").map((c) => (
                <button
                  key={c.id}
                  onClick={() => openChannel(c.id)}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-[12px] transition-colors ${
                    activeId === c.id ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {c.type === "policy" ? (
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
                  ) : (
                    <Hash className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate">{c.name}</span>
                  {c.type === "policy" && <span className="ml-auto text-[9px] px-1 bg-primary/20 text-primary rounded font-mono">AI</span>}
                  {c.type === "project" && <span className="ml-auto text-[10px] text-muted-foreground/60">proj</span>}
                </button>
              ))}
            </div>

            {policies.length > 0 && (
              <>
                <div className="px-2 pt-3 pb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Policies</div>
                <div className="space-y-px">
                  {policies.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => openPolicy(p.id)}
                      className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-[12px] transition-colors ${
                        activePolicyId === p.id ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      <ScrollText className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{p.title}</span>
                      {p.file_name && <FileText className="ml-auto h-3 w-3 shrink-0 text-muted-foreground/50" />}
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="px-2 pt-3 pb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Direct messages</div>
            <div className="space-y-px">
              {peers.map((p) => {
                const isDmActive = activeId === `dm:${[selfId, p.user_id].sort().join(":")}`;
                return (
                  <button
                    key={p.user_id}
                    onClick={() => openDm(p.user_id)}
                    className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-[12px] transition-colors ${
                      isDmActive ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    <Avatar className="h-5 w-5">
                      <AvatarFallback className="text-[9px] leading-none bg-muted text-muted-foreground">{initials(p.full_name)}</AvatarFallback>
                    </Avatar>
                    <span className="truncate">{p.full_name || "Contact"}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* ── Conversation ── */}
        <section className={`flex min-w-0 flex-1 flex-col ${activeId || activePolicyId ? "flex" : "hidden md:flex"}`}>
          {/* Header */}
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3 bg-card/70 backdrop-blur-sm">
            <div className="flex items-center gap-2 min-w-0">
              {activePolicy ? (
                <ScrollText className="h-4 w-4 text-primary" />
              ) : activeKind === "dm" ? (
                <Avatar className="h-5 w-5">
                  <AvatarFallback className="text-[9px] leading-none bg-muted text-muted-foreground">{initials(activeTitle)}</AvatarFallback>
                </Avatar>
              ) : (
                <Hash className="h-4 w-4 text-muted-foreground" />
              )}
              <span className="truncate text-[13px] font-medium">
                {activePolicy ? activePolicy.title : (activeTitle || "Select a conversation")}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {activeId && !activePolicy && (
                <Button size="sm" variant="outline" className="h-7 gap-1.5 text-[11px]" onClick={startCall}>
                  <Phone className="h-3 w-3" /> Call
                </Button>
              )}
              {/* Wallpaper picker */}
              {activeId && !activePolicy && (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button size="sm" variant="ghost" className="h-7 w-7 p-0">
                      <Palette className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-52 p-2">
                    <div className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide mb-2 px-1">Chat Wallpaper</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {WALLPAPERS.map((wp) => (
                        <button
                          key={wp.id}
                          onClick={() => changeWallpaper(wp.id)}
                          className={`group relative h-12 rounded-md border-2 transition-all ${wp.preview} ${
                            wallpaper === wp.id ? "border-primary ring-1 ring-primary/30" : "border-border hover:border-muted-foreground/40"
                          }`}
                          title={wp.label}
                        >
                          {wallpaper === wp.id && (
                            <Check className="absolute top-0.5 right-0.5 h-3 w-3 text-primary" />
                          )}
                          <span className="absolute bottom-0 inset-x-0 text-center text-[8px] text-foreground/60 bg-black/40 rounded-b-sm">{wp.label}</span>
                        </button>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </div>
          </div>

          {/* Policy view */}
          {activePolicy ? (
            <div className={`${wpClass} chat-bg flex-1 overflow-y-auto px-4 py-4`}>
              <div className="mx-auto max-w-2xl rounded-lg border border-border bg-card p-4">
                <div className="flex items-center gap-2 mb-1">
                  <Badge variant="secondary" className="h-4 px-1.5 text-[9px]">Company policy</Badge>
                  {activePolicy.updated_at && <span className="text-[10px] text-muted-foreground">Updated {fmtDateTime(activePolicy.updated_at)}</span>}
                </div>
                <h2 className="text-[15px] font-medium mb-2">{activePolicy.title}</h2>
                <div className="text-[13px] leading-relaxed whitespace-pre-wrap text-foreground/90">{activePolicy.body || "No content yet."}</div>
                {activePolicy.file_path && activePolicy.file_name && (
                  <Button size="sm" variant="outline" className="mt-3 h-7 gap-1.5 text-[11px]" onClick={() => openSignedFile({ file_path: activePolicy.file_path!, file_name: activePolicy.file_name! })}>
                    <FileText className="h-3 w-3" /> Download {activePolicy.file_name}
                  </Button>
                )}
                <div className="mt-4 pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-muted-foreground">
                    Have questions about this policy? Ask our Policy AI Agent directly in the channel.
                  </p>
                  <Button
                    size="sm"
                    className="h-7 gap-1.5 text-[11px] bg-primary text-primary-foreground shadow-xs"
                    onClick={() => openChannel(`policy:${activePolicy.id}`)}
                  >
                    <Sparkles className="h-3 w-3" /> Ask Policy AI in Channel
                  </Button>
                </div>
              </div>
            </div>
          ) : !activeId ? (
            <div className="flex flex-1 items-center justify-center text-[12px] text-muted-foreground">
              Pick a channel or person to start chatting.
            </div>
          ) : (
            <>
              {/* Messages */}
              <div className={`${wpClass} chat-bg flex-1 overflow-y-auto px-3 py-3 space-y-3`}>
                {messages.length === 0 && (
                  <div className="pt-10 text-center text-[12px] text-white/40">
                    No messages yet. Say hello to <span className="text-white/70">{activeTitle}</span>!
                  </div>
                )}
                {messages.map((m) => {
                  const mine = m.sender_id === selfId;
                  const isPolicyAI = m.sender_id === "agent:policy-ai";
                  const sender = byId[m.sender_id];
                  // Parse file attachment from message content
                  const fileMatch = m.content?.match(/\[File: (.+?)(?:\s*\|\s*(.+?))?\]/);
                  const textContent = fileMatch ? m.content.replace(/\[File: .+?\]/, "").trim() : m.content;
                  return (
                    <div key={m.id} className={`flex gap-2.5 ${mine ? "justify-end" : ""}`}>
                      {!mine && (
                        <Avatar className="h-6 w-6 shrink-0 mt-0.5">
                          {isPolicyAI ? (
                            <AvatarFallback className="text-[9px] leading-none bg-violet-600 text-white shadow-xs">
                              <Sparkles className="h-3.5 w-3.5" />
                            </AvatarFallback>
                          ) : (
                            <AvatarFallback className="text-[9px] leading-none bg-white/10 text-white/60">
                              {initials(sender?.full_name || "U")}
                            </AvatarFallback>
                          )}
                        </Avatar>
                      )}
                      <div className={`max-w-[70%] rounded-xl px-3 py-2 ${
                        mine
                          ? "bg-primary/90 text-white rounded-br-sm"
                          : isPolicyAI
                          ? "bg-violet-950/40 border border-violet-500/30 text-white/95 rounded-bl-sm backdrop-blur-sm"
                          : "bg-white/[0.08] backdrop-blur-sm text-white/90 rounded-bl-sm border border-white/[0.06]"
                      }`}>
                        {!mine && (
                          <div className="mb-0.5 text-[10px] font-medium text-white/50 flex items-center gap-1">
                            {isPolicyAI ? (
                              <span className="text-violet-400 font-semibold flex items-center gap-1">
                                <Sparkles className="h-2.5 w-2.5" /> Policy AI Assistant
                              </span>
                            ) : (
                              sender?.full_name || "Unknown"
                            )}
                          </div>
                        )}
                        {textContent && <ChatMessage content={textContent} isMine={mine} />}
                        {fileMatch && (
                          <div className={`mt-1.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] ${
                            mine ? "bg-white/15" : "bg-white/[0.06] border border-white/[0.06]"
                          }`}>
                            <FileText className="h-3.5 w-3.5 shrink-0 text-white/60" />
                            <span className="truncate text-white/80">{fileMatch[1]}</span>
                            {fileMatch[2] && (
                              <button
                                onClick={() => openSignedFile({ file_path: fileMatch[2]!, file_name: fileMatch[1] })}
                                className="ml-auto shrink-0 text-[9px] text-primary-foreground/70 hover:text-white underline"
                              >
                                Open
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      {mine && (
                        <Avatar className="h-6 w-6 shrink-0">
                          <AvatarFallback className="text-[9px] leading-none bg-primary/30 text-white">{initials(selfName)}</AvatarFallback>
                        </Avatar>
                      )}
                    </div>
                  );
                })}
                <div ref={endRef} />
              </div>

              {/* Input area */}
              <div className="shrink-0 border-t border-border p-2.5 bg-card/50 backdrop-blur-sm">
                {/* Attached file preview */}
                {attachedFile && (
                  <div className="mb-2 flex items-center gap-2 rounded-lg bg-white/[0.04] border border-white/[0.06] px-3 py-1.5 text-[11px]">
                    <FileText className="h-3.5 w-3.5 text-primary" />
                    <span className="truncate text-white/70">
                      {attachedFile.name}
                      {attachedFile.uploading && " (uploading...)"}
                    </span>
                    <button onClick={() => setAttachedFile(null)} className="ml-auto text-white/30 hover:text-white/60">
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}
                <div className="flex gap-2">
                  {/* File attach */}
                  <input ref={fileInputRef} type="file" className="hidden" onChange={handleLocalUpload} />
                  <Popover open={showFilePicker} onOpenChange={setShowFilePicker}>
                    <PopoverTrigger asChild>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 w-8 p-0 shrink-0 text-muted-foreground hover:text-foreground"
                        title="Attach file"
                      >
                        <Paperclip className="h-4 w-4" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-72 p-0">
                      <div className="p-2 border-b border-border">
                        <div className="text-[11px] font-medium mb-2">Attach a file</div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full h-8 text-[11px] gap-1.5 justify-start"
                          onClick={() => { fileInputRef.current?.click(); setShowFilePicker(false); }}
                        >
                          <Upload className="h-3 w-3" /> Upload from computer
                        </Button>
                      </div>
                      {workspaceFiles.length > 0 && (
                        <div className="max-h-[240px] overflow-y-auto">
                          <div className="px-2 py-1.5 text-[9px] uppercase tracking-wider text-muted-foreground sticky top-0 bg-card">Files section</div>
                          {workspaceFiles.map((f) => (
                            <button
                              key={f.id}
                              onClick={() => attachWorkspaceFile(f)}
                              className="flex w-full items-center gap-2 px-2 py-1.5 text-[11px] hover:bg-muted transition-colors text-left"
                            >
                              <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              <div className="flex-1 min-w-0">
                                <div className="truncate text-foreground">{f.file_name}</div>
                                <div className="text-[9px] text-muted-foreground">{(f.file_size / 1024).toFixed(0)} KB</div>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </PopoverContent>
                  </Popover>

                  <Input
                    className="h-8 text-[12px]"
                    placeholder={`Message ${activeKind === "dm" ? activeTitle : "#" + activeTitle}`}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                  />
                  <Button size="sm" className="h-8 gap-1.5 text-[12px]" onClick={send} disabled={sending || (!draft.trim() && !attachedFile)}>
                    {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </AppLayout>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiList, apiCreate, apiGet, apiUpload, buildQuery, authHeaders, openSignedFile, getFileContentUrl } from "@/lib/api";
import { AppLayout } from "@/components/AppLayout";
import { useAuth } from "@/contexts/AuthContext";
import { useLiveCall } from "@/contexts/LiveCallContext";
import { useDirectory, initials } from "@/hooks/use-workplace";
import { useChatUnread, previewText } from "@/hooks/use-chat-unread";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Hash, Phone, Send, Loader2, ScrollText, FileText,
  Paperclip, Palette, X, Upload, Check, Sparkles,
  Users, Plus, Trash2, ShieldCheck, FileDown, CloudUpload,
  Star, PanelLeftClose, PanelLeft, Clock, Eye, Download, Play, Music,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { getTeamPresence, presenceMeta, type Presence } from "@/lib/presence";
import { PresenceDot } from "@/components/PresenceDot";
import { ChatMessage } from "@/components/chat/ChatMessage";
import { ChatInput, type ViewMode } from "@/components/chat/ChatInput";
import { FilePreview, kindOf, type FileLike } from "@/components/FilePreview";
import type { Tables } from "@/lib/db-types";

type Channel = Tables<"channels">;
type Message = Tables<"messages"> & {
  _source?: "stream" | "db";
  _status?: "pending" | "committed";
};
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

function fmtPreviewTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "short" });
}

function UnreadBadge({ count }: { count: number }) {
  if (!count || count <= 0) return null;
  const label = count > 99 ? "99+" : String(count);
  return (
    <span
      className="ml-auto shrink-0 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-primary text-primary-foreground text-[10px] font-semibold leading-none"
      title={`${count} unread message${count === 1 ? "" : "s"}`}
    >
      {label}
    </span>
  );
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
  const [viewMode, setViewMode] = useState<ViewMode>("raw");
  const [activePolicyId, setActivePolicyId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [previewFile, setPreviewFile] = useState<FileLike | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const handleOpenPreview = useCallback((file: { name: string; path: string; mime?: string }) => {
    setPreviewFile({
      file_name: file.name,
      file_path: file.path,
      mime_type: file.mime,
      bucket: file.path.startsWith("recordings/") ? "recordings" : "workplace-files",
    });
    setPreviewOpen(true);
  }, []);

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

  // ── Private group create state ──
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [selectedMembers, setSelectedMembers] = useState<Set<string>>(new Set());
  const [selectedProjectId, setSelectedProjectId] = useState<string>("__none__");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // ── Collapsible sub-sidebar (makes chat bigger) ──
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem("mk_chat_sidebar_collapsed") === "true"; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem("mk_chat_sidebar_collapsed", String(sidebarCollapsed)); } catch {}
  }, [sidebarCollapsed]);

  // Fetch workspace files for the picker (with backend search)
  const [fileSearchQuery, setFileSearchQuery] = useState("");
  const { data: workspaceFiles = [], isFetching: searchingFiles } = useQuery<{ id: string; file_name: string; file_path: string; file_size: number; mime_type?: string }[]>({
    queryKey: ["chat_workspace_files", user?.id, fileSearchQuery, activeId],
    queryFn: async () => {
      try {
        const query = buildQuery({
          q: fileSearchQuery.trim() || undefined,
          channel_id: activeId || undefined,
          limit: 50,
        });
        console.log("[Chat] Loading workspace files from /api/chat/files with query:", query);
        const res = await apiGet<{ id: string; file_name: string; file_path: string; file_size: number; mime_type?: string }[]>(`/api/chat/files${query}`);
        console.log(`[Chat] Loaded ${res?.length || 0} files from /api/chat/files:`, res);
        return res || [];
      } catch (apiErr) {
        console.warn("[Chat] /api/chat/files failed, falling back to apiList:", apiErr);
        const params: Record<string, string | number> = {
          order: "created_at.desc",
          limit: 50,
        };
        if (fileSearchQuery.trim()) {
          params.ilike__file_name = fileSearchQuery.trim();
        }
        return (await apiList<{ id: string; file_name: string; file_path: string; file_size: number }>(
          "workplace_files", buildQuery(params)
        )) || [];
      }
    },
    enabled: !!user?.id,
    placeholderData: (prev) => prev,
  });

  // Projects for private group association (optional)
  const { data: projects = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["projects_list_for_chat"],
    queryFn: async () => {
      try {
        return (await apiList<{ id: string; name: string }>("projects", buildQuery({ order: "name.asc", limit: 100 }))) || [];
      } catch { return []; }
    },
    enabled: showCreateGroup,
  });

  const handleLocalUpload = useCallback(async (fileOrEvent: File | React.ChangeEvent<HTMLInputElement>) => {
    const file = fileOrEvent instanceof File ? fileOrEvent : fileOrEvent?.target?.files?.[0];
    if (!file || !user) {
      console.warn("[Chat] handleLocalUpload: file or user is missing", { file: !!file, user: !!user });
      return;
    }
    console.log("[Chat] handleLocalUpload starting for:", file.name, `(${file.size} bytes)`);
    setAttachedFile({ name: file.name, uploading: true });
    try {
      const uploadResult = await apiUpload("workplace-files", file);
      console.log("[Chat] apiUpload successful:", uploadResult);
      const uploadedPath = uploadResult?.path || uploadResult?.fullPath || "";
      let finalPath = uploadedPath;
      try {
        const dbFile = await apiCreate("workplace_files", {
          file_name: file.name,
          file_path: uploadedPath,
          file_size: file.size,
          mime_type: file.type || "application/octet-stream",
          uploaded_by: user.id,
        }) as { id?: string; file_name?: string; file_path?: string } | null;
        console.log("[Chat] workplace_files DB record created:", dbFile);
        if (dbFile?.file_path) {
          finalPath = dbFile.file_path;
        }
      } catch (dbErr) {
        console.warn("[Chat] Could not record file in workplace_files table:", dbErr);
      }
      console.log("[Chat] Attached file ready:", { name: file.name, url: finalPath });
      setAttachedFile({ name: file.name, url: finalPath, uploading: false });
      queryClient.invalidateQueries({ queryKey: ["chat_workspace_files"] });
      queryClient.invalidateQueries({ queryKey: ["workspace_files"] });
      toast({ title: "File attached", description: file.name });
    } catch (err: any) {
      console.error("[Chat] handleLocalUpload error:", err);
      setAttachedFile(null);
      toast({ title: "Upload failed", description: err?.message || "Could not upload file", variant: "destructive" });
    }
  }, [user, queryClient]);

  const attachWorkspaceFile = useCallback((f: { id: string; file_name: string; file_path: string }) => {
    console.log("[Chat] Attaching existing workspace file:", f);
    setAttachedFile({ name: f.file_name, url: f.file_path, uploading: false });
    toast({ title: "File attached", description: f.file_name });
  }, []);

  // ── Data ──
  const { data: channels = [] } = useQuery<Channel[]>({
    queryKey: ["channels"],
    queryFn: async () => {
      try {
        // Use chat endpoint which enforces strict member-only visibility for private groups
        // Even admins cannot see groups they are not added to
        const data = await apiGet<Channel[]>("/api/chat/channels");
        return data || [];
      } catch {
        // fallback to generic (filtered server-side as well)
        const data = await apiList<Channel>("channels", buildQuery({ order: "name.asc" }));
        return data || [];
      }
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

  const { unreadOf, totalUnread, markRead, markAllRead, byChannel: overviewByChannel } = useChatUnread();

  // Mark the open channel read whenever its messages load / change
  useEffect(() => {
    if (activeId && unreadOf(activeId) > 0) {
      void markRead(activeId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, messages.length]);

  const peers = useMemo(() => people.filter((p) => p.user_id !== selfId), [people, selfId]);

  // Live login-status per teammate (heartbeat-driven) so anyone can see at a
  // glance whether a person is available, busy, in a meeting, on leave, etc.
  const { data: presenceList = [] } = useQuery<Presence[]>({
    queryKey: ["presence", "team"],
    queryFn: async () => {
      try {
        return await getTeamPresence();
      } catch {
        return [];
      }
    },
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
    staleTime: 30000,
  });
  const presenceByUser = useMemo(() => {
    const m: Record<string, Presence> = {};
    presenceList.forEach((p) => { m[p.user_id] = p; });
    return m;
  }, [presenceList]);

  // ── Favorites (pinned to top) ──
  const favKey = useMemo(() => `mk_chat_favorites:${selfId || "anon"}`, [selfId]);
  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(`mk_chat_favorites:${selfId || "anon"}`);
      return new Set(raw ? JSON.parse(raw) : []);
    } catch { return new Set(); }
  });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(favKey);
      setFavorites(new Set(raw ? JSON.parse(raw) : []));
    } catch {}
  }, [favKey]);
  const toggleFavorite = useCallback((id: string) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try { localStorage.setItem(favKey, JSON.stringify(Array.from(next))); } catch {}
      return next;
    });
  }, [favKey]);
  const isFavorite = useCallback((id: string) => favorites.has(id), [favorites]);

  // Derived channel groups
  const companyChannels = useMemo(() => channels.filter((c) => c.type === "company"), [channels]);
  const projectChannels = useMemo(() => channels.filter((c) => c.type === "project"), [channels]);
  const privateChannels = useMemo(() => channels.filter((c) => (c.type as string) === "private" || (c.type as string) === "group" || (c.type as string) === "private_group"), [channels]);
  const otherChannels = useMemo(() => channels.filter((c) => !["company", "project", "private", "group", "private_group", "dm"].includes((c.type as string))), [channels]);

  // Channels removed from sidebar — don't auto-select hidden company channel.
  // User picks from Favorites / Groups / DMs directly.

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const openChannel = (id: string) => { setActivePolicyId(null); setActiveId(id); };
  const openPolicy = (id: string) => { setActiveId(null); setActivePolicyId(id); };

  const getOrCreateDm = async (peerId: string, peerName: string): Promise<Channel> => {
    if (!selfId || !peerId) {
      throw new Error("Invalid user ID for direct message");
    }
    const dmId = `dm:${[selfId, peerId].sort().join(":")}`;

    // 1. Check in-memory channels state first
    const inMem = channels.find((c) => c.id === dmId);
    if (inMem) return inMem;

    // 2. Query API
    try {
      const existing = await apiList<Channel>("channels", buildQuery({ eq__id: dmId }), true);
      if (existing) return existing;
    } catch {
      // ignore read error and proceed to ensure/heal channel
    }

    // 3. Create or heal channel
    const channel: Channel = { id: dmId, project_id: null, name: peerName, type: "dm", created_at: new Date().toISOString() };
    try {
      await apiCreate("channels", channel);
    } catch (err) {
      // Channel may already exist on backend — continue to ensure memberships
      const errMsg = err instanceof Error ? err.message : String(err);
      console.warn("Channel create info:", errMsg);
    }

    // 4. Ensure memberships exist
    try {
      await apiCreate("channel_members", { channel_id: dmId, user_id: selfId });
    } catch { /* already member */ }
    try {
      await apiCreate("channel_members", { channel_id: dmId, user_id: peerId });
    } catch { /* already member */ }

    queryClient.invalidateQueries({ queryKey: ["channels"], exact: false });
    return channel;
  };

  const openDm = async (peerId: string) => {
    if (!peerId) return;
    try {
      const peer = byId[peerId];
      const channel = await getOrCreateDm(peerId, peer?.full_name || "Contact");
      setActiveId(channel.id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to initialize conversation";
      toast({ title: "Could not open chat", description: msg, variant: "destructive" });
    }
  };

  const activeChannel = channels.find((c) => c.id === activeId);
  const activeTitle = activeChannel?.type === "dm" ? activeChannel.name : (activeChannel?.name || "");
  const activeKind = activeChannel?.type || "channel";
  const isPrivateGroup = activeChannel ? ["private", "group", "private_group"].includes(activeChannel.type as string) : false;
  const activePolicy = policies.find((p) => p.id === activePolicyId) || null;
  // Peer on the other side of an open DM — drives the header status line.
  const activePeerId = activeKind === "dm" && activeId
    ? activeId.replace(/^dm:/, "").split(":").find((id) => id !== selfId) || null
    : null;
  const activePeerPresence = activePeerId ? presenceByUser[activePeerId] : undefined;

  const toggleMember = (uid: string) => {
    setSelectedMembers((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const handleCreateGroup = async () => {
    if (!groupName.trim()) {
      toast({ title: "Group name required", variant: "destructive" });
      return;
    }
    if (selectedMembers.size === 0) {
      toast({ title: "Select at least one member", description: "Add people who should see this temp group", variant: "destructive" });
      return;
    }
    setCreatingGroup(true);
    try {
      const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
      const token = localStorage.getItem("mk_token");
      const res = await fetch(`${API}/api/chat/channels`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          name: groupName.trim(),
          type: "private",
          project_id: selectedProjectId && selectedProjectId !== "__none__" ? selectedProjectId : null,
          member_ids: Array.from(selectedMembers),
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.detail || "Failed to create group");
      }
      const ch: Channel = await res.json();
      queryClient.invalidateQueries({ queryKey: ["channels"] });
      setShowCreateGroup(false);
      setGroupName("");
      setSelectedMembers(new Set());
      setSelectedProjectId("__none__");
      toast({ title: "Group created", description: `"${ch.name}" — only added members can see it (even admins outside cannot) — everyone inside is admin.` });
      setActiveId(ch.id);
    } catch (e: any) {
      toast({ title: "Failed to create group", description: e.message, variant: "destructive" });
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleDeleteGroup = async (channelId: string) => {
    if (!confirm("Delete this temp group? All messages will be removed. This cannot be undone.")) return;
    setDeletingId(channelId);
    try {
      const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
      const token = localStorage.getItem("mk_token");
      const res = await fetch(`${API}/api/chat/channels/${encodeURIComponent(channelId)}`, {
        method: "DELETE",
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.detail || "Delete failed");
      }
      toast({ title: "Group deleted" });
      if (activeId === channelId) setActiveId(null);
      queryClient.invalidateQueries({ queryKey: ["channels"] });
      queryClient.invalidateQueries({ queryKey: ["messages"] });
    } catch (e: any) {
      toast({ title: "Delete failed", description: e.message, variant: "destructive" });
    } finally {
      setDeletingId(null);
    }
  };

  const send = async () => {
    if (!activeId || (!draft.trim() && !attachedFile) || !selfId) return;
    if (attachedFile?.uploading) {
      toast({ title: "Please wait", description: "File is still uploading..." });
      return;
    }
    setSending(true);
    const text = draft.trim();
    const fileToAttach = attachedFile;
    let content = text;
    if (fileToAttach) {
      const tag = fileToAttach.url
        ? `[File: ${fileToAttach.name} | ${fileToAttach.url}]`
        : `[File: ${fileToAttach.name}]`;
      content = text ? `${text}\n\n${tag}` : tag;
    }

    console.log("[Chat] Sending message:", {
      channel_id: activeId,
      text,
      attachedFile: fileToAttach,
      content,
    });

    const tempId = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const tempMsg: Message = {
      id: tempId,
      channel_id: activeId,
      sender_id: selfId,
      content,
      file_id: fileToAttach?.url || null,
      created_at: new Date().toISOString(),
      _source: "stream",
      _status: "pending",
    };

    // Optimistically show message immediately in chat with Stream status
    queryClient.setQueryData<Message[]>(["messages", activeId], (old = []) => [...old, tempMsg]);

    setDraft("");
    setAttachedFile(null);

    try {
      const res = await apiCreate("messages", {
        id: tempId,
        channel_id: activeId,
        sender_id: selfId,
        content,
        file_id: fileToAttach?.url || null,
      });
      console.log("[Chat] Message created on server:", res);
      if (res?.id && res.id !== tempId) {
        queryClient.setQueryData<Message[]>(["messages", activeId], (old = []) =>
          old.map((m) => (m.id === tempId ? { ...m, id: res.id, _source: res.queued ? "stream" : "db" } : m))
        );
      }
      queryClient.invalidateQueries({ queryKey: ["messages", activeId] });
    } catch (err) {
      console.error("[Chat] Failed to send message:", err);
      const errMsg = err instanceof Error ? err.message : "Send failed";
      toast({ title: "Failed to send message", description: errMsg, variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  const downloadMarkdown = (title: string, content: string) => {
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/\s+/g, "_")}.md`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: "Downloaded markdown file" });
  };

  const saveMarkdownToBucket = async (title: string, content: string) => {
    try {
      const apiHost = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
      const res = await fetch(`${apiHost}/api/ai/save-markdown`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
        },
        body: JSON.stringify({ title, content }),
      });
      if (res.ok) {
        const data = await res.json();
        toast({
          title: "Stored in Cloud Bucket",
          description: `Persisted to ${data.bucket} (${data.file_name})`,
        });
      } else {
        throw new Error("Failed to save to bucket");
      }
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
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
        {/* ── Sidebar (hideable to make chat bigger) ── */}
        <aside className={`w-60 shrink-0 flex-col border-r border-border bg-card ${sidebarCollapsed ? "hidden" : activeId ? "hidden md:flex" : "flex"}`}>
          <div className="px-3 h-11 flex items-center justify-between border-b border-border">
            <span className="text-[13px] font-medium flex items-center gap-1.5">
              Chat
              {totalUnread > 0 && (
                <span
                  className="min-w-[16px] h-4 px-1 grid place-items-center rounded-full bg-primary text-primary-foreground text-[10px] font-semibold leading-none"
                  title={`${totalUnread} unread message${totalUnread === 1 ? "" : "s"} across conversations`}
                >
                  {totalUnread > 99 ? "99+" : totalUnread}
                </span>
              )}
            </span>
            <div className="flex items-center">
              {totalUnread > 0 && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => void markAllRead()}
                  title="Mark all as read"
                  aria-label="Mark all messages as read"
                >
                  <Check className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setSidebarCollapsed(true)}
                title="Hide sidebar — expand chat"
                aria-label="Hide sidebar"
              >
                <PanelLeftClose className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto py-2">
            {/* Favorites — pinned to top */}
            {(() => {
              const favPrivate = privateChannels.filter((c) => isFavorite(c.id));
              const favPolicies = policies.filter((p) => isFavorite(`policy:${p.id}`));
              const favPeers = peers.filter((p) => isFavorite(`dm:${[selfId, p.user_id].sort().join(":")}`));
              const hasFavs = favPrivate.length + favPolicies.length + favPeers.length > 0;
              if (!hasFavs) return null;
              return (
                <div className="mb-2">
                  <div className="px-2 pb-1 flex items-center gap-1 text-[10px] uppercase tracking-wide text-amber-600 dark:text-amber-400">
                    <Star className="h-3 w-3 fill-amber-500 text-amber-500" /> Favorites
                  </div>
                  <div className="space-y-px px-1">
                    {favPrivate.map((c) => {
                      const unread = unreadOf(c.id);
                      const row = overviewByChannel[c.id];
                      return (
                      <button
                        key={`fav-${c.id}`}
                        onClick={() => openChannel(c.id)}
                        className={`flex w-full flex-col gap-0.5 rounded px-2 py-1.5 text-[12px] transition-colors ${
                          activeId === c.id ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20" : "text-foreground hover:bg-muted"
                        }`}
                      >
                        <span className="flex w-full items-center gap-2 min-w-0">
                          <Users className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <span className="truncate">{c.name}</span>
                          <Star className="ml-auto h-3 w-3 fill-amber-500 text-amber-500" />
                          {unread > 0 && <UnreadBadge count={unread} />}
                        </span>
                        {unread > 0 && row?.last_message_preview && (
                          <span className="flex w-full items-center gap-2 pl-6 text-[10px] text-muted-foreground truncate">
                            <span className="truncate">{previewText(row.last_message_preview)}</span>
                            <span className="ml-auto shrink-0 text-[9px]">{fmtPreviewTime(row.last_message_at)}</span>
                          </span>
                        )}
                      </button>
                      );
                    })}
                    {favPolicies.map((p) => (
                      <button
                        key={`fav-policy-${p.id}`}
                        onClick={() => openPolicy(p.id)}
                        className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-[12px] transition-colors ${
                          activePolicyId === p.id ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20" : "text-foreground hover:bg-muted"
                        }`}
                      >
                        <ScrollText className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span className="truncate">{p.title}</span>
                        <Star className="ml-auto h-3 w-3 fill-amber-500 text-amber-500" />
                      </button>
                    ))}
                    {favPeers.map((p) => {
                      const dmId = `dm:${[selfId, p.user_id].sort().join(":")}`;
                      const isActive = activeId === dmId;
                      const unread = unreadOf(dmId);
                      const row = overviewByChannel[dmId];
                      return (
                        <button
                          key={`fav-dm-${p.user_id}`}
                          onClick={() => openDm(p.user_id)}
                          className={`flex w-full flex-col gap-0.5 rounded px-2 py-1.5 text-[12px] transition-colors ${
                            isActive ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20" : "text-foreground hover:bg-muted"
                          }`}
                        >
                          <span className="flex w-full items-center gap-2 min-w-0">
                            <span className="relative inline-flex shrink-0">
                              <Avatar className="h-5 w-5">
                                <AvatarFallback className="text-[9px] leading-none bg-muted text-muted-foreground">{initials(p.full_name)}</AvatarFallback>
                              </Avatar>
                              <PresenceDot status={presenceByUser[p.user_id]?.effective_status} size="xs" className="absolute -bottom-0.5 -right-0.5" />
                            </span>
                            <span className="truncate">{p.full_name || "Contact"}</span>
                            <Star className="ml-auto h-3 w-3 fill-amber-500 text-amber-500" />
                            {unread > 0 && <UnreadBadge count={unread} />}
                          </span>
                          {unread > 0 && row?.last_message_preview && (
                            <span className="flex w-full items-center gap-2 pl-7 text-[10px] text-muted-foreground truncate">
                              <span className="truncate">{previewText(row.last_message_preview)}</span>
                              <span className="ml-auto shrink-0 text-[9px]">{fmtPreviewTime(row.last_message_at)}</span>
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mx-2 mt-2 border-b border-border" />
                </div>
              );
            })()}

            {/* Private / Temp Groups — invite-only */}
            <div className="px-2 pb-1 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                <Users className="h-3 w-3" /> Groups
              </span>
              <button
                onClick={() => setShowCreateGroup(true)}
                className="h-5 w-5 grid place-items-center rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                title="Create temp group"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-px px-1">
              {privateChannels.length === 0 && (
                <div className="px-1 py-1.5 text-[11px] text-muted-foreground/60 leading-tight">
                  Invite-only groups for projects. Only added members can see them — even admins outside cannot. Everyone inside is admin and can delete.
                </div>
              )}
              {privateChannels.map((c) => {
                const fav = isFavorite(c.id);
                const unread = unreadOf(c.id);
                const row = overviewByChannel[c.id];
                return (
                <div
                  key={c.id}
                  className={`group flex w-full items-start gap-1 rounded px-1.5 py-1 transition-colors ${
                    activeId === c.id ? "bg-sidebar-accent text-sidebar-accent-foreground" : unread > 0 ? "text-foreground" : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <button
                    onClick={() => openChannel(c.id)}
                    className="flex flex-1 flex-col gap-0.5 min-w-0 text-left"
                  >
                    <span className="flex w-full items-center gap-2 min-w-0">
                      <Users className="h-3.5 w-3.5 shrink-0" />
                      <span className={`truncate text-[12px] ${unread > 0 ? "font-medium text-foreground" : ""}`}>{c.name}</span>
                      <span className="ml-auto hidden sm:inline text-[9px] px-1 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/20">private</span>
                      {unread > 0 && <UnreadBadge count={unread} />}
                    </span>
                    {unread > 0 && row?.last_message_preview && (
                      <span className="flex w-full items-center gap-2 pl-6 text-[10px] text-muted-foreground truncate">
                        <span className="truncate">{previewText(row.last_message_preview)}</span>
                        <span className="ml-auto shrink-0 text-[9px]">{fmtPreviewTime(row.last_message_at)}</span>
                      </span>
                    )}
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); toggleFavorite(c.id); }}
                    className={`h-6 w-6 grid place-items-center rounded hover:bg-amber-500/10 transition-colors ${fav ? "text-amber-500" : "text-muted-foreground/40 hover:text-amber-500 opacity-0 group-hover:opacity-100"}`}
                    title={fav ? "Remove from favorites" : "Add to favorites — will appear at top"}
                  >
                    <Star className={`h-3.5 w-3.5 ${fav ? "fill-amber-500" : ""}`} />
                  </button>
                  <button
                    onClick={() => handleDeleteGroup(c.id)}
                    disabled={deletingId === c.id}
                    className="opacity-0 group-hover:opacity-100 h-6 w-6 grid place-items-center rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-all disabled:opacity-50"
                    title="Delete group (all members are admin)"
                  >
                    {deletingId === c.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                  </button>
                </div>
                );
              })}
            </div>
            <div className="px-2 pt-2">
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start gap-1.5 h-7 text-[11px] text-muted-foreground hover:text-foreground border border-dashed border-border hover:border-primary/30"
                onClick={() => setShowCreateGroup(true)}
              >
                <Plus className="h-3 w-3" /> New temp group
              </Button>
            </div>

            {policies.length > 0 && (
              <>
                <div className="px-2 pt-3 pb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Policies</div>
                <div className="space-y-px">
                  {policies.map((p) => {
                    const fav = isFavorite(`policy:${p.id}`);
                    return (
                    <div key={p.id} className={`group flex w-full items-center gap-1 rounded px-1 py-0.5 transition-colors ${activePolicyId === p.id ? "bg-sidebar-accent text-sidebar-accent-foreground" : "hover:bg-muted"}`}>
                      <button
                        onClick={() => openPolicy(p.id)}
                        className={`flex flex-1 items-center gap-2 rounded px-2 py-1.5 text-[12px] transition-colors text-left ${activePolicyId === p.id ? "text-sidebar-accent-foreground" : "text-muted-foreground"}`}
                      >
                        <ScrollText className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{p.title}</span>
                        {p.file_name && <FileText className="h-3 w-3 shrink-0 text-muted-foreground/50" />}
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); toggleFavorite(`policy:${p.id}`); }}
                        className={`h-6 w-6 mr-1 grid place-items-center rounded hover:bg-amber-500/10 transition-colors ${fav ? "text-amber-500" : "text-muted-foreground/40 hover:text-amber-500 opacity-0 group-hover:opacity-100"}`}
                        title={fav ? "Remove from favorites" : "Add to favorites"}
                      >
                        <Star className={`h-3.5 w-3.5 ${fav ? "fill-amber-500" : ""}`} />
                      </button>
                    </div>
                    );
                  })}
                </div>
              </>
            )}

            <div className="px-2 pt-3 pb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Direct messages</div>
            <div className="space-y-px">
              {peers.map((p) => {
                const dmId = `dm:${[selfId, p.user_id].sort().join(":")}`;
                const isDmActive = activeId === dmId;
                const fav = isFavorite(dmId);
                const unread = unreadOf(dmId);
                const row = overviewByChannel[dmId];
                return (
                  <div key={p.user_id} className={`group flex w-full items-start gap-1 rounded transition-colors ${isDmActive ? "bg-sidebar-accent text-sidebar-accent-foreground" : unread > 0 ? "text-foreground" : "hover:bg-muted"}`}>
                    <button
                      onClick={() => openDm(p.user_id)}
                      className={`flex flex-1 flex-col gap-0.5 min-w-0 rounded px-2 py-1.5 text-[12px] transition-colors text-left ${isDmActive ? "text-sidebar-accent-foreground" : "text-muted-foreground"}`}
                    >
                      <span className="flex w-full items-center gap-2 min-w-0">
                        <span className="relative inline-flex shrink-0">
                          <Avatar className="h-5 w-5">
                            <AvatarFallback className="text-[9px] leading-none bg-muted text-muted-foreground">{initials(p.full_name)}</AvatarFallback>
                          </Avatar>
                          <PresenceDot status={presenceByUser[p.user_id]?.effective_status} size="xs" className="absolute -bottom-0.5 -right-0.5" />
                        </span>
                        <span className={`truncate ${unread > 0 ? "font-medium text-foreground" : ""}`}>{p.full_name || "Contact"}</span>
                        <UnreadBadge count={unread} />
                      </span>
                      {unread > 0 && row?.last_message_preview && (
                        <span className="flex w-full items-center gap-2 pl-7 text-[10px] text-muted-foreground truncate">
                          <span className="truncate">{previewText(row.last_message_preview)}</span>
                          <span className="ml-auto shrink-0 text-[9px]">{fmtPreviewTime(row.last_message_at)}</span>
                        </span>
                      )}
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); toggleFavorite(dmId); }}
                      className={`h-6 w-6 mr-1 grid place-items-center rounded hover:bg-amber-500/10 transition-colors ${fav ? "text-amber-500" : "text-muted-foreground/40 hover:text-amber-500 opacity-0 group-hover:opacity-100"}`}
                      title={fav ? "Remove from favorites" : "Add to favorites — will appear at top"}
                    >
                      <Star className={`h-3.5 w-3.5 ${fav ? "fill-amber-500" : ""}`} />
                    </button>
                  </div>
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
              <Button
                variant="ghost"
                size="icon"
                className={`h-7 w-7 shrink-0 ${sidebarCollapsed ? "" : "hidden md:flex"}`}
                onClick={() => setSidebarCollapsed((v) => !v)}
                title={sidebarCollapsed ? "Show sidebar" : "Hide sidebar — make chat bigger"}
                aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
              >
                {sidebarCollapsed ? <PanelLeft className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              </Button>
              {activePolicy ? (
                <ScrollText className="h-4 w-4 text-primary" />
              ) : isPrivateGroup ? (
                <Users className="h-4 w-4 text-amber-600" />
              ) : activeKind === "dm" ? (
                <span className="relative inline-flex shrink-0">
                  <Avatar className="h-5 w-5">
                    <AvatarFallback className="text-[9px] leading-none bg-muted text-muted-foreground">{initials(activeTitle)}</AvatarFallback>
                  </Avatar>
                  <PresenceDot status={activePeerPresence?.effective_status} size="xs" className="absolute -bottom-0.5 -right-0.5" />
                </span>
              ) : (
                <Hash className="h-4 w-4 text-muted-foreground" />
              )}
              <span className="truncate text-[13px] font-medium">
                {activePolicy ? activePolicy.title : (activeTitle || "Select a conversation")}
              </span>
              {activeKind === "dm" && activePeerPresence && (
                <span className="hidden sm:inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                  <PresenceDot status={activePeerPresence.effective_status} size="xs" className="ring-0" />
                  {presenceMeta(activePeerPresence.effective_status).label}
                </span>
              )}
              {isPrivateGroup && (
                <Badge variant="secondary" className="h-5 text-[10px] gap-1 bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20">
                  <ShieldCheck className="h-3 w-3" /> Private — all members admin
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {isPrivateGroup && activeId && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 text-[11px] text-destructive hover:text-destructive hover:bg-destructive/10"
                  onClick={() => handleDeleteGroup(activeId)}
                  disabled={deletingId === activeId}
                >
                  {deletingId === activeId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  Delete group
                </Button>
              )}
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
                  <div className="mt-3 flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1.5 text-[11px]"
                      onClick={() => handleOpenPreview({ name: activePolicy.file_name!, path: activePolicy.file_path! })}
                    >
                      <Eye className="h-3 w-3" /> View {activePolicy.file_name}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1.5 text-[11px]"
                      onClick={() => openSignedFile({ file_path: activePolicy.file_path!, file_name: activePolicy.file_name! })}
                    >
                      <Download className="h-3 w-3" /> Download
                    </Button>
                  </div>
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
            <div className={`${wpClass} chat-bg relative flex-1 min-h-0`}>
              {/* Messages — scrollable, padded at bottom so they don't hide behind the floating input */}
              <div className="absolute inset-0 overflow-y-auto px-3 pt-3 pb-24 space-y-3">
                {messages.length === 0 && (
                  <div className="pt-10 text-center text-[12px] text-white/40">
                    No messages yet. Say hello to <span className="text-white/70">{activeTitle}</span>!
                    {isPrivateGroup && <div className="mt-1 text-[11px] text-amber-300/70">Invite-only — only members see this. Everyone here is admin.</div>}
                  </div>
                )}
                {messages.map((m) => {
                  const mine = m.sender_id === selfId;
                  const isPolicyAI = m.sender_id === "agent:policy-ai";
                  const sender = byId[m.sender_id];
                  const tagMatch = m.content?.match(/\[File:\s*(.+?)(?:\s*\|\s*(.+?))?\]/i);
                  const mdMatch = m.content?.match(/\[(?:📄\s*)?(.+?)\]\(file:(.+?)\)/i);
                  const fileInfo = tagMatch
                    ? { name: tagMatch[1]?.trim() || "File", path: tagMatch[2]?.trim() || m.file_id || "" }
                    : mdMatch
                    ? { name: mdMatch[1]?.trim() || "File", path: mdMatch[2]?.trim() || m.file_id || "" }
                    : m.file_id
                    ? { name: m.file_id.split("/").pop()?.replace(/^[0-9a-fA-F-]{32,36}[-_]/, "") || "Attached file", path: m.file_id }
                    : null;

                  let textContent = m.content || "";
                  if (tagMatch) textContent = textContent.replace(/\[File:\s*.+?(?:\s*\|\s*.+?)?\]/gi, "").trim();
                  if (mdMatch) textContent = textContent.replace(/\[(?:📄\s*)?.+?\]\(file:.+?\)/gi, "").trim();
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
                          ? "bg-zinc-800 text-white border border-zinc-700/80 rounded-br-sm shadow-xs"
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
                        {isPolicyAI && textContent && (
                          <div className="flex items-center gap-2 mt-2 pt-1.5 border-t border-violet-500/20 text-[10px]">
                            <button
                              onClick={() => downloadMarkdown("policy_ai_answer", textContent)}
                              className="inline-flex items-center gap-1 text-violet-300 hover:text-white transition-colors"
                              title="Download response as .md file"
                            >
                              <FileDown className="h-3 w-3" /> Download .md
                            </button>
                            <span className="text-white/20">•</span>
                            <button
                              onClick={() => saveMarkdownToBucket("policy_ai_answer", textContent)}
                              className="inline-flex items-center gap-1 text-violet-300 hover:text-white transition-colors"
                              title="Store in Google Cloud Storage Bucket"
                            >
                              <CloudUpload className="h-3 w-3" /> Save to Bucket
                            </button>
                          </div>
                        )}
                        {fileInfo && (() => {
                          const kind = kindOf(fileInfo.name);
                          const fileBucket = fileInfo.path.startsWith("recordings/") ? "recordings" : "workplace-files";
                          const contentUrl = getFileContentUrl(fileBucket, fileInfo.path);

                          if (kind === "image") {
                            return (
                              <div className="mt-2 space-y-1">
                                <div
                                  onClick={() => handleOpenPreview({ name: fileInfo.name, path: fileInfo.path })}
                                  className="group relative cursor-pointer overflow-hidden rounded-lg border border-white/10 bg-black/40 hover:border-primary/50 transition-all max-w-sm inline-block"
                                >
                                  <img
                                    src={contentUrl}
                                    alt={fileInfo.name}
                                    className="max-h-64 w-auto max-w-full object-cover rounded-lg transition-transform duration-200 group-hover:scale-[1.02]"
                                    loading="lazy"
                                  />
                                  <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100">
                                    <span className="rounded-full bg-black/80 px-2.5 py-1 text-[11px] text-white flex items-center gap-1 shadow-md font-medium">
                                      <Eye className="h-3.5 w-3.5" /> View image
                                    </span>
                                  </div>
                                </div>
                                <div className="flex items-center justify-between text-[10px] text-white/70 px-0.5 max-w-sm">
                                  <span className="truncate max-w-[200px]">{fileInfo.name}</span>
                                  <button
                                    onClick={() => openSignedFile({ file_path: fileInfo.path, file_name: fileInfo.name })}
                                    className="hover:text-white underline font-medium"
                                  >
                                    Download
                                  </button>
                                </div>
                              </div>
                            );
                          }

                          if (kind === "video") {
                            return (
                              <div className="mt-2 space-y-1.5 max-w-md">
                                <div className="overflow-hidden rounded-lg border border-white/10 bg-black/60 shadow-inner">
                                  <video
                                    src={contentUrl}
                                    controls
                                    preload="metadata"
                                    className="max-h-72 w-full rounded-lg bg-black"
                                  />
                                </div>
                                <div className="flex items-center justify-between text-[10px] text-white/70 px-0.5">
                                  <span className="truncate max-w-[220px] font-medium">{fileInfo.name}</span>
                                  <div className="flex items-center gap-2">
                                    <button
                                      onClick={() => handleOpenPreview({ name: fileInfo.name, path: fileInfo.path, mime: "video/mp4" })}
                                      className="hover:text-white underline font-medium flex items-center gap-0.5"
                                    >
                                      <Eye className="h-3 w-3" /> Fullscreen
                                    </button>
                                    <span>•</span>
                                    <button
                                      onClick={() => openSignedFile({ file_path: fileInfo.path, file_name: fileInfo.name })}
                                      className="hover:text-white underline font-medium"
                                    >
                                      Download
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          }

                          if (kind === "audio") {
                            return (
                              <div className="mt-2 space-y-1 max-w-xs">
                                <div className="rounded-lg border border-white/10 bg-white/5 p-2 backdrop-blur-sm">
                                  <div className="flex items-center gap-2 mb-1.5 text-[11px] font-medium text-white/90">
                                    <Music className="h-3.5 w-3.5 text-primary" />
                                    <span className="truncate flex-1">{fileInfo.name}</span>
                                  </div>
                                  <audio src={contentUrl} controls className="w-full h-8" preload="metadata" />
                                </div>
                                <div className="flex items-center justify-end text-[10px] text-white/70 px-0.5">
                                  <button
                                    onClick={() => openSignedFile({ file_path: fileInfo.path, file_name: fileInfo.name })}
                                    className="hover:text-white underline font-medium"
                                  >
                                    Download
                                  </button>
                                </div>
                              </div>
                            );
                          }

                          // Documents (docx, xlsx, pptx, pdf, text, code, etc.)
                          return (
                            <div className={`mt-2 flex items-center gap-2.5 rounded-lg px-3 py-2 text-[11px] border transition-colors ${
                              mine ? "bg-white/10 border-white/15 hover:bg-white/15" : "bg-white/[0.06] border-white/10 hover:bg-white/[0.09]"
                            }`}>
                              <FileText className="h-4 w-4 shrink-0 text-primary" />
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-white/95 font-medium">{fileInfo.name}</div>
                                <div className="text-[10px] text-white/50 uppercase tracking-wider">{fileInfo.name.split('.').pop() || "FILE"}</div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0 ml-2">
                                <button
                                  onClick={() => handleOpenPreview({ name: fileInfo.name, path: fileInfo.path })}
                                  className="h-6 px-2 text-[10px] text-white/90 hover:text-white hover:bg-white/15 rounded flex items-center gap-1 border border-white/10 bg-white/5 transition-colors"
                                >
                                  <Eye className="h-3 w-3" /> Preview
                                </button>
                                <button
                                  onClick={() => openSignedFile({ file_path: fileInfo.path, file_name: fileInfo.name })}
                                  className="h-6 w-6 grid place-items-center text-white/70 hover:text-white hover:bg-white/15 rounded border border-white/10 bg-white/5 transition-colors"
                                  title="Download"
                                >
                                  <Download className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })()}
                        <div className="flex items-center justify-end gap-1.5 mt-1 text-[9px] text-white/40 select-none">
                          {m.created_at && (
                            <span>{new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                          )}
                          {mine && (
                            <span className={`inline-flex items-center ${m._source === "stream" || m._status === "pending" ? "text-white/30" : "text-emerald-400/90"}`}>
                              {m._source === "stream" || m._status === "pending" ? (
                                <Clock className="h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <Check className="h-2.5 w-2.5" />
                              )}
                            </span>
                          )}
                        </div>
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

              {/* Input area — floats over the wallpaper */}
              <div className="absolute bottom-0 left-0 right-0 z-10">
                <ChatInput
                  draft={draft}
                  onDraftChange={setDraft}
                  onSend={send}
                  sending={sending}
                  canSend={!!activeId && (!!draft.trim() || !!attachedFile)}
                  attachedFile={attachedFile}
                  onAttachFile={setAttachedFile}
                  onRemoveFile={() => setAttachedFile(null)}
                  onUploadLocal={handleLocalUpload}
                  workspaceFiles={workspaceFiles}
                  onPickWorkspaceFile={attachWorkspaceFile}
                  onSearchFiles={setFileSearchQuery}
                  searching={searchingFiles}
                  onFilePickerOpenChange={setShowFilePicker}
                  placeholder={`Message ${activeKind === "dm" ? activeTitle : "#" + activeTitle}`}
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                />
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Create Temp Group Dialog */}
      <Dialog open={showCreateGroup} onOpenChange={(o) => { setShowCreateGroup(o); if (!o) { setGroupName(""); setSelectedMembers(new Set()); setSelectedProjectId("__none__"); } }}>
        <DialogContent className="sm:max-w-[480px] max-h-[90vh] overflow-y-auto flex flex-col p-6">
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-[15px] flex items-center gap-2"><Users className="h-4 w-4" /> Create temp group</DialogTitle>
            <DialogDescription className="text-[12px]">
              Invite-only group for a project. <b>Only added members can see it</b> — even admins not in the group cannot. Everyone inside is admin and can delete the group.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-3 flex-1 min-h-0">
            <div className="space-y-1.5">
              <Label className="text-[12px]">Group name *</Label>
              <Input placeholder="e.g. Website Redesign — sprint sync" value={groupName} onChange={(e) => setGroupName(e.target.value)} className="h-8 text-[13px]" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12px]">Project (optional)</Label>
              <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
                <SelectTrigger className="h-8 text-[13px]"><SelectValue placeholder="No project" /></SelectTrigger>
                <SelectContent className="z-[110]">
                  <SelectItem value="__none__">No project</SelectItem>
                  {projects.length === 0 ? (
                    <div className="px-2 py-2 text-[11px] text-muted-foreground">No projects found</div>
                  ) : projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">Attach to a project for context (does not auto-add project members).</p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12px]">Members * — everyone added is admin</Label>
              <div className="rounded-md border border-border max-h-[220px] overflow-y-auto divide-y divide-border/50 overscroll-contain">
                {peers.length === 0 ? (
                  <div className="px-3 py-6 text-center text-[12px] text-muted-foreground">No colleagues found</div>
                ) : peers.map((p) => (
                  <label key={p.user_id} className="flex items-center gap-2.5 px-3 py-2 hover:bg-muted/50 cursor-pointer">
                    <Checkbox checked={selectedMembers.has(p.user_id)} onCheckedChange={() => toggleMember(p.user_id)} />
                    <Avatar className="h-6 w-6">
                      <AvatarFallback className="text-[9px] bg-muted">{initials(p.full_name)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] leading-none truncate">{p.full_name}</div>
                      <div className="text-[11px] text-muted-foreground truncate">{p.email}</div>
                    </div>
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span>{selectedMembers.size} selected — only they (plus you) will see this group. Admins not selected cannot see it.</span>
              </div>
            </div>
          </div>
          <DialogFooter className="shrink-0 pt-2">
            <Button variant="ghost" onClick={() => setShowCreateGroup(false)} className="h-8 text-[12px]">Cancel</Button>
            <Button onClick={handleCreateGroup} disabled={creatingGroup} className="h-8 text-[12px] gap-1.5">
              {creatingGroup ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Create group
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <FilePreview file={previewFile} open={previewOpen} onOpenChange={setPreviewOpen} />
    </AppLayout>
  );
}

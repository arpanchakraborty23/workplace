import { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { AppLayout } from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { authHeaders } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  Sparkles,
  Zap,
  Globe,
  Image as ImageIcon,
  Video as VideoIcon,
  FileText,
  Plus,
  Trash2,
  Copy,
  Check,
  Download,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  ArrowUp,
  PanelLeftClose,
  PanelLeft,
  Maximize2,
  Square,
  Cpu,
  Database,
  ThumbsUp,
  ThumbsDown,
  RotateCcw,
  Paperclip,
  X,
  Brain,
  Play,
  Eye,
} from "lucide-react";
import { ChatMessage } from "@/components/chat/ChatMessage";
import { FilePreview, type FileLike } from "@/components/FilePreview";

interface WebSource {
  title: string;
  url: string;
  snippet: string;
  domain: string;
}

interface MediaPayload {
  type: "image" | "video";
  url: string;
  poster?: string;
  prompt?: string;
  master_prompt?: string;
  resolution?: string;
  duration?: string;
  aspect_ratio?: string;
  camera?: string;
}

export interface AttachedFile {
  name: string;
  size: number;
  type: string;
  url: string;
}

interface AIMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  mode?: "chat" | "latest" | "gemini-2.5" | "web" | "image" | "video" | "policy";
  modelName?: string;
  media?: MediaPayload;
  chain_of_thought?: Record<string, string>;
  attachments?: AttachedFile[];
  sources?: WebSource[];
  createdAt: string;
}

interface ChatSession {
  id: string;
  title: string;
  mode: "chat" | "latest" | "gemini-2.5" | "web" | "image" | "video" | "policy";
  messages: AIMessage[];
  updatedAt: string;
}

const MODES = [
  {
    id: "chat" as const,
    label: "Gemini 3.6 Flash",
    shortLabel: "3.6 Flash",
    badge: "⚡ Primary",
    icon: Sparkles,
    color: "text-blue-500",
    bgColor: "bg-blue-500/10 border-blue-500/20",
    placeholder: "Ask Gemini anything, draft emails, debug code...",
    description: "Ultra-fast next-gen reasoning, code, and multimodal agent",
  },
  {
    id: "latest" as const,
    label: "Gemini Flash Latest",
    shortLabel: "Flash Latest",
    badge: "🚀 Frontier",
    icon: Zap,
    color: "text-emerald-500",
    bgColor: "bg-emerald-500/10 border-emerald-500/20",
    placeholder: "Ask complex multi-step reasoning questions...",
    description: "Always pinned to the latest frontier model release",
  },
  {
    id: "gemini-2.5" as const,
    label: "Gemini 2.5 Flash",
    shortLabel: "2.5 Flash",
    badge: "🛡️ Stable",
    icon: Cpu,
    color: "text-amber-500",
    bgColor: "bg-amber-500/10 border-amber-500/20",
    placeholder: "Chat with enterprise stable Gemini 2.5...",
    description: "High-throughput enterprise AI backed by Vertex AI",
  },
  {
    id: "web" as const,
    label: "Google Search Grounding",
    shortLabel: "Web Search",
    badge: "🌐 Live Web",
    icon: Globe,
    color: "text-cyan-500",
    bgColor: "bg-cyan-500/10 border-cyan-500/20",
    placeholder: "Search live web data, research topics, recent news...",
    description: "Browses the internet to deliver cited, grounded facts",
  },
  {
    id: "policy" as const,
    label: "Policy & HR Agent",
    shortLabel: "Policy Agent",
    badge: "📋 Workplace",
    icon: FileText,
    color: "text-violet-500",
    bgColor: "bg-violet-500/10 border-violet-500/20",
    placeholder: "Ask about company policies, leave rules, attendance hours...",
    description: "Grounded directly in internal workplace handbook documents",
  },
  {
    id: "image" as const,
    label: "Imagen 3 Studio",
    shortLabel: "Image Gen",
    badge: "🎨 Visual",
    icon: ImageIcon,
    color: "text-pink-500",
    bgColor: "bg-pink-500/10 border-pink-500/20",
    placeholder: "Describe the image to generate (e.g. Glass skyscraper at twilight, 8k)...",
    description: "Creates photorealistic 1024x1024 images with prompt alignment",
  },
  {
    id: "video" as const,
    label: "Veo 2 Video Studio",
    shortLabel: "Video Gen",
    badge: "🎬 Motion",
    icon: VideoIcon,
    color: "text-rose-500",
    bgColor: "bg-rose-500/10 border-rose-500/20",
    placeholder: "Describe a video scene (e.g. Drone flight through city at 60fps)...",
    description: "Generates high-definition cinematic motion video sequences",
  },
] as const;

type ModeId = (typeof MODES)[number]["id"];

const PROMPT_SUGGESTIONS: Record<ModeId, { title: string; prompt: string }[]> = {
  chat: [
    { title: "Sprint Summary", prompt: "Draft a concise weekly engineering sprint summary highlighting key deliverables and blockers." },
    { title: "Optimize React Code", prompt: "Show best practices for optimizing React component re-renders with clean examples." },
    { title: "Executive Proposal", prompt: "Write a 3-paragraph executive proposal for modernizing our internal workplace software." },
    { title: "PostgreSQL Indexing", prompt: "Explain B-tree vs GIN indexes and when to use composite indexes in PostgreSQL." },
  ],
  latest: [
    { title: "Microservices vs Monolith", prompt: "Compare asynchronous microservices architecture vs modular monolith with real-world trade-offs." },
    { title: "FastAPI Background Worker", prompt: "Write a production-ready FastAPI background task pattern with Redis queue." },
    { title: "Streaming API Contract", prompt: "Design an elegant REST + SSE streaming API contract for an enterprise AI assistant." },
    { title: "JWT Security Audit", prompt: "Review common JWT vulnerabilities and how to mitigate token tampering." },
  ],
  "gemini-2.5": [
    { title: "Status Update", prompt: "Draft a clear corporate status report on attendance and project milestones." },
    { title: "Follow-up Email", prompt: "Compose a polite follow-up email to project stakeholders regarding quarterly deliverables." },
    { title: "Code Refactor", prompt: "Show how to refactor complex if/else chains into a clean dictionary dispatcher." },
    { title: "Alembic Migrations", prompt: "Explain how Alembic autogenerate compares SQLAlchemy models against database tables." },
  ],
  web: [
    { title: "AI Model Trends 2026", prompt: "What are the latest developments in generative AI models and agentic workflows this month?" },
    { title: "Today's Tech Headlines", prompt: "Search for today's top headlines in enterprise cloud computing and AI." },
    { title: "HRMS Software Market", prompt: "Research growth trends and user expectations in modern workplace HRMS platforms." },
    { title: "React 19 Features", prompt: "What are the key new features and hooks introduced in React 19?" },
  ],
  policy: [
    { title: "Working Hours", prompt: "What are the standard daily working hours and attendance check-in timings?" },
    { title: "Leave & WFH Rules", prompt: "What is the policy for applying for Casual Leave and Work From Home?" },
    { title: "Late Arrival Policy", prompt: "What is the late arrival grace period before it impacts attendance?" },
    { title: "Expense Reimbursement", prompt: "What is the procedure for submitting travel and internet allowances?" },
  ],
  image: [
    { title: "Tech Office", prompt: "Ultra-modern architectural workspace with floor-to-ceiling glass, ambient neon violet lighting, 8k resolution" },
    { title: "Minimalist Logo", prompt: "Sleek minimalist geometric vector logo for an AI automation startup on a dark carbon background" },
    { title: "Cyberpunk City", prompt: "Futuristic metropolitan skyline at twilight with flying vehicles, holographic signs, volumetric fog" },
    { title: "Product Concept", prompt: "Futuristic ergonomic wireless desk gadget, brushed titanium finish, soft studio lighting, photorealistic" },
  ],
  video: [
    { title: "Drone Skyscraper", prompt: "Cinematic drone shot soaring past modern glass skyscraper towers at golden hour sunset, 60fps" },
    { title: "Cyber Highway", prompt: "High-speed night drive through illuminated neon highway with light trails and reflection puddles" },
    { title: "Nature Sunrise", prompt: "Slow pan across misty mountain peak with morning sunrise breaking through clouds, 4k cinematic" },
    { title: "Neural Flow", prompt: "Macro abstract 3D visualization of glowing digital neural network nodes pulsing with data streams" },
  ],
};

const STORAGE_KEY = "markom_ai_studio_sessions_v3";

export default function AIStudio() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [mode, setMode] = useState<ModeId>("chat");
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [likedIds, setLikedIds] = useState<Record<string, "up" | "down">>({});
  const [previewFile, setPreviewFile] = useState<FileLike | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<AttachedFile[]>([]);
  const [cotOpen, setCotOpen] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const reader = new FileReader();
      reader.onload = (event) => {
        const dataUrl = event.target?.result as string;
        setPendingAttachments((prev) => [
          ...prev,
          {
            name: f.name,
            size: f.size,
            type: f.type || "application/octet-stream",
            url: dataUrl,
          },
        ]);
      };
      reader.readAsDataURL(f);
    }
    e.target.value = "";
  };

  // Persistent Chat Sessions
  const [sessions, setSessions] = useState<ChatSession[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });

  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed: ChatSession[] = JSON.parse(saved);
        return parsed.length > 0 ? parsed[0].id : null;
      }
    } catch {}
    return null;
  });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Sync sessions to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
    } catch {}
  }, [sessions]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const messages = useMemo(() => activeSession?.messages || [], [activeSession]);

  // Current Mode Info
  const currentModeConfig = useMemo(
    () => MODES.find((m) => m.id === mode) || MODES[0],
    [mode]
  );

  // Auto-scroll to bottom
  useEffect(() => {
    if (scrollAreaRef.current) {
      scrollAreaRef.current.scrollTop = scrollAreaRef.current.scrollHeight;
    }
  }, [messages, loading]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`;
    }
  }, [prompt]);

  // Sync mode with active session if changed
  useEffect(() => {
    if (activeSession && activeSession.mode !== mode) {
      setMode(activeSession.mode);
    }
  }, [activeSessionId]);

  const startNewChat = () => {
    setActiveSessionId(null);
    setPrompt("");
    textareaRef.current?.focus();
  };

  const deleteSession = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeSessionId === id) setActiveSessionId(null);
    toast({ title: "Conversation deleted" });
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
    toast({ title: "Copied to clipboard" });
  };

  const handleThumb = (msgId: string, type: "up" | "down") => {
    setLikedIds((prev) => ({
      ...prev,
      [msgId]: prev[msgId] === type ? undefined! : type,
    }));
  };

  const handleStopGeneration = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setLoading(false);
  };

  const handleSend = async (overridePrompt?: string) => {
    const textToSend = (overridePrompt || prompt).trim();
    if ((!textToSend && pendingAttachments.length === 0) || loading) return;

    const currentAttachments = [...pendingAttachments];
    setPrompt("");
    setPendingAttachments([]);
    setLoading(true);

    const userMsg: AIMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: textToSend || (currentAttachments.length > 0 ? `Shared ${currentAttachments.length} attachment(s)` : ""),
      attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
      createdAt: new Date().toISOString(),
    };

    let targetSessionId = activeSessionId;
    let updatedMessages = [...messages, userMsg];

    if (!targetSessionId) {
      targetSessionId = `session-${Date.now()}`;
      const newSession: ChatSession = {
        id: targetSessionId,
        title: (textToSend || currentAttachments[0]?.name || "New Chat").slice(0, 36),
        mode,
        messages: [userMsg],
        updatedAt: new Date().toISOString(),
      };
      setSessions((prev) => [newSession, ...prev]);
      setActiveSessionId(targetSessionId);
    } else {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === targetSessionId
            ? { ...s, messages: updatedMessages, updatedAt: new Date().toISOString() }
            : s
        )
      );
    }

    const apiHost = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

    // ── Image or Video Generation (via POST /api/ai/chat) ──
    if (mode === "image" || mode === "video") {
      try {
        const res = await fetch(`${apiHost}/api/ai/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders(),
          },
          body: JSON.stringify({
            message: textToSend,
            model_mode: mode,
            session_id: targetSessionId,
            history: messages.slice(-4).map((m) => ({ role: m.role, content: m.content })),
          }),
        });

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.detail || "AI generation failed");
        }

        const data = await res.json();
        let resolvedMedia = data.media;
        if (resolvedMedia?.url && resolvedMedia.url.startsWith("/")) {
          const token = localStorage.getItem("mk_token") || localStorage.getItem("token") || "";
          const delim = resolvedMedia.url.includes("?") ? "&" : "?";
          const authParam = token ? `${delim}token=${encodeURIComponent(token)}` : "";
          resolvedMedia = {
            ...resolvedMedia,
            url: `${apiHost}${resolvedMedia.url}${authParam}`,
          };
        }

        const aiMsg: AIMessage = {
          id: `ai-${Date.now()}`,
          role: "assistant",
          content: data.text || "",
          mode: data.mode || mode,
          modelName: data.model || currentModeConfig.label,
          media: resolvedMedia,
          chain_of_thought: data.chain_of_thought,
          sources: data.sources,
          createdAt: new Date().toISOString(),
        };

        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetSessionId
              ? { ...s, messages: [...s.messages, aiMsg], updatedAt: new Date().toISOString() }
              : s
          )
        );
      } catch (e: any) {
        const errorMsg: AIMessage = {
          id: `ai-err-${Date.now()}`,
          role: "assistant",
          content: `⚠️ **Generation Error**: ${e.message || "Failed to generate media. Please try again."}`,
          mode,
          modelName: currentModeConfig.label,
          createdAt: new Date().toISOString(),
        };
        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetSessionId ? { ...s, messages: [...s.messages, errorMsg] } : s
          )
        );
        toast({ title: "AI Error", description: e.message, variant: "destructive" });
      } finally {
        setLoading(false);
        setTimeout(() => textareaRef.current?.focus(), 100);
      }
      return;
    }

    // ── Text Modalities: Real-Time Token Streaming (ChatGPT / Gemini style) ──
    const aiMsgId = `ai-${Date.now()}`;
    const initialAiMsg: AIMessage = {
      id: aiMsgId,
      role: "assistant",
      content: "",
      mode,
      modelName: currentModeConfig.label,
      createdAt: new Date().toISOString(),
    };

    // Pre-insert placeholder for live streaming text
    setSessions((prev) =>
      prev.map((s) =>
        s.id === targetSessionId
          ? { ...s, messages: [...s.messages, initialAiMsg], updatedAt: new Date().toISOString() }
          : s
      )
    );

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    try {
      const response = await fetch(`${apiHost}/api/ai/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
        },
        signal: abortController.signal,
        body: JSON.stringify({
          message: textToSend,
          model_mode: mode,
          session_id: targetSessionId,
          history: messages.slice(-4).map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      if (!response.ok || !response.body) {
        // Fallback to standard chat endpoint if streaming fails
        const fallbackRes = await fetch(`${apiHost}/api/ai/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({
            message: textToSend,
            model_mode: mode,
            session_id: targetSessionId,
            history: messages.slice(-4).map((m) => ({ role: m.role, content: m.content })),
          }),
        });
        const fallbackData = await fallbackRes.json();
        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetSessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === aiMsgId
                      ? {
                          ...m,
                          content: fallbackData.text || "",
                          modelName: fallbackData.model || currentModeConfig.label,
                          sources: fallbackData.sources,
                        }
                      : m
                  ),
                }
              : s
          )
        );
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let accumulatedText = "";
      let finalModel = currentModeConfig.label;
      let streamedSources: WebSource[] | undefined = undefined;
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || ""; // Keep partial line in buffer

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith("data: ")) {
            try {
              const payload = JSON.parse(trimmed.slice(6));
              if (payload.sources && Array.isArray(payload.sources)) {
                streamedSources = payload.sources;
                setSessions((prev) =>
                  prev.map((s) =>
                    s.id === targetSessionId
                      ? {
                          ...s,
                          messages: s.messages.map((m) =>
                            m.id === aiMsgId ? { ...m, sources: streamedSources } : m
                          ),
                        }
                      : s
                  )
                );
              }
              if (payload.error) {
                accumulatedText += `\n⚠️ ${payload.error}`;
                setSessions((prev) =>
                  prev.map((s) =>
                    s.id === targetSessionId
                      ? {
                          ...s,
                          messages: s.messages.map((m) =>
                            m.id === aiMsgId ? { ...m, content: accumulatedText } : m
                          ),
                        }
                      : s
                  )
                );
              }
              if (payload.chunk) {
                accumulatedText += payload.chunk;
                setSessions((prev) =>
                  prev.map((s) =>
                    s.id === targetSessionId
                      ? {
                          ...s,
                          messages: s.messages.map((m) =>
                            m.id === aiMsgId ? { ...m, content: accumulatedText } : m
                          ),
                        }
                      : s
                  )
                );
              }
              if (payload.model) {
                finalModel = payload.model;
              }
            } catch {}
          }
        }
      }

      // Finalize message with model name and citations
      setSessions((prev) =>
        prev.map((s) =>
          s.id === targetSessionId
            ? {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === aiMsgId
                    ? {
                        ...m,
                        modelName: finalModel,
                        sources: streamedSources || m.sources,
                      }
                    : m
                ),
              }
            : s
        )
      );
    } catch (e: any) {
      if (e.name === "AbortError") return;
      setSessions((prev) =>
        prev.map((s) =>
          s.id === targetSessionId
            ? {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === aiMsgId
                    ? {
                        ...m,
                        content: `⚠️ **Generation Error**: ${e.message || "Failed to generate response."}`,
                      }
                    : m
                ),
              }
            : s
        )
      );
    } finally {
      setLoading(false);
      abortControllerRef.current = null;
      setTimeout(() => textareaRef.current?.focus(), 100);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <AppLayout>
      <div className="flex h-[calc(100vh-3.5rem)] overflow-hidden bg-background">
        {/* ── Left Sidebar (ChatGPT Style) ── */}
        <aside
          className={cn(
            "border-r border-border bg-card/70 flex flex-col transition-all duration-200 shrink-0",
            sidebarOpen ? "w-64" : "w-0 overflow-hidden border-none"
          )}
        >
          {/* New Chat Button */}
          <div className="p-3 border-b border-border/70 flex items-center gap-2">
            <Button
              onClick={startNewChat}
              className="w-full justify-start gap-2 h-9 text-[12px] bg-primary/10 text-primary hover:bg-primary/20 border border-primary/20 shadow-none font-medium"
            >
              <Plus className="h-4 w-4" /> New chat
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
              onClick={() => setSidebarOpen(false)}
              title="Close sidebar"
            >
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          </div>

          {/* Session List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
            <div className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Recent Conversations
            </div>
            {sessions.length === 0 ? (
              <div className="px-2 py-8 text-center text-[12px] text-muted-foreground">
                No past chats yet.
              </div>
            ) : (
              sessions.map((s) => {
                const isActive = s.id === activeSessionId;
                const mConf = MODES.find((m) => m.id === s.mode) || MODES[0];
                const Icon = mConf.icon;
                return (
                  <div
                    key={s.id}
                    onClick={() => setActiveSessionId(s.id)}
                    className={cn(
                      "group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[12px] cursor-pointer transition-colors",
                      isActive
                        ? "bg-accent text-accent-foreground font-medium"
                        : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className={cn("h-3.5 w-3.5 shrink-0", mConf.color)} />
                      <span className="truncate">{s.title || "Untitled Chat"}</span>
                    </div>
                    <button
                      onClick={(e) => deleteSession(s.id, e)}
                      className="opacity-0 group-hover:opacity-100 p-1 hover:text-destructive rounded transition-opacity"
                      title="Delete chat"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer Link to Settings AI Usage */}
          <div className="p-3 border-t border-border/70 bg-card/40">
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-2 h-8 text-[11px] text-muted-foreground hover:text-foreground"
              onClick={() => navigate("/settings?tab=ai-usage")}
            >
              <Database className="h-3.5 w-3.5 text-primary" />
              <span>AI Usage & Analytics</span>
            </Button>
          </div>
        </aside>

        {/* ── Main Chat Area (ChatGPT / Gemini Centered Stream) ── */}
        <main className="flex-1 flex flex-col min-w-0 bg-background relative">
          {/* Header */}
          <header className="h-12 border-b border-border/70 px-4 flex items-center justify-between gap-3 bg-background/80 backdrop-blur-md shrink-0 sticky top-0 z-10">
            <div className="flex items-center gap-2">
              {!sidebarOpen && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  onClick={() => setSidebarOpen(true)}
                  title="Open sidebar"
                >
                  <PanelLeft className="h-4 w-4" />
                </Button>
              )}

              {/* Model Dropdown Selector (ChatGPT / Gemini style) */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-border/80 bg-muted/30 hover:bg-muted/60 text-[12.5px] font-medium transition-colors">
                    <currentModeConfig.icon className={cn("h-3.5 w-3.5", currentModeConfig.color)} />
                    <span className="font-semibold text-foreground">{currentModeConfig.label}</span>
                    <ChevronDown className="h-3 w-3 text-muted-foreground ml-0.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-80 p-1.5 space-y-1">
                  <div className="px-2 py-1 text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                    Select Model & Engine
                  </div>
                  {MODES.map((m) => {
                    const Icon = m.icon;
                    const isSelected = mode === m.id;
                    return (
                      <DropdownMenuItem
                        key={m.id}
                        onClick={() => setMode(m.id)}
                        className={cn(
                          "flex items-start gap-2.5 p-2 rounded-lg cursor-pointer transition-colors",
                          isSelected
                            ? "bg-accent text-accent-foreground font-medium"
                            : "hover:bg-muted/60 text-foreground"
                        )}
                      >
                        <div className={cn("mt-0.5 p-1.5 rounded-md border", m.bgColor)}>
                          <Icon className={cn("h-3.5 w-3.5", m.color)} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[12px] font-semibold">{m.label}</span>
                            {isSelected && <Check className="h-3 w-3 text-primary" />}
                          </div>
                          <p className="text-[10px] text-muted-foreground leading-snug">{m.description}</p>
                        </div>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={startNewChat}
                className="h-8 text-[11px] gap-1.5 text-muted-foreground hover:text-foreground"
              >
                <Plus className="h-3.5 w-3.5" /> <span className="hidden sm:inline">New Chat</span>
              </Button>
            </div>
          </header>

          {/* ── Conversational Stream ── */}
          <div ref={scrollAreaRef} className="flex-1 overflow-y-auto px-4 md:px-6 py-6">
            {messages.length === 0 ? (
              /* ChatGPT / Gemini Welcoming Empty State */
              <div className="max-w-2xl mx-auto py-16 flex flex-col items-center text-center">
                <div className="h-12 w-12 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-500 to-amber-500 flex items-center justify-center text-white shadow-md mb-4">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  What can I help with today?
                </h1>
                <p className="text-[13px] text-muted-foreground max-w-md mt-1 mb-8">
                  Using <span className="font-semibold text-foreground">{currentModeConfig.label}</span>. {currentModeConfig.description}.
                </p>

                {/* Preset Suggestions */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full text-left">
                  {PROMPT_SUGGESTIONS[mode]?.map((item, idx) => (
                    <button
                      key={idx}
                      onClick={() => handleSend(item.prompt)}
                      className="p-3.5 rounded-2xl border border-border/80 bg-card/60 hover:bg-muted/40 hover:border-border transition-all text-left flex flex-col justify-between group"
                    >
                      <div className="text-[12.5px] font-semibold text-foreground group-hover:text-primary transition-colors">
                        {item.title}
                      </div>
                      <div className="text-[11.5px] text-muted-foreground line-clamp-2 mt-1">
                        "{item.prompt}"
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              /* Message Thread */
              <div className="max-w-3xl mx-auto space-y-6 pb-28">
                {messages.map((m) => {
                  const isUser = m.role === "user";
                  return (
                    <div
                      key={m.id}
                      className={cn("flex gap-3 text-[14px] leading-relaxed", isUser ? "justify-end" : "justify-start")}
                    >
                      {/* Assistant Avatar */}
                      {!isUser && (
                        <div className="h-7 w-7 rounded-full bg-primary/10 text-primary border border-primary/20 flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
                          <Sparkles className="h-3.5 w-3.5" />
                        </div>
                      )}

                      <div className={cn("flex flex-col min-w-0 max-w-[88%]", isUser ? "items-end" : "items-start")}>
                        {/* Message Content Bubble */}
                        <div
                          className={cn(
                            isUser
                              ? "rounded-[22px] bg-muted/80 dark:bg-[#2f2f32] text-foreground px-4 py-2.5 shadow-none border border-border/40"
                              : "text-foreground w-full py-0.5"
                          )}
                        >
                          {/* Markdown Text */}
                          <ChatMessage content={m.content || (loading && !isUser ? "..." : "")} isMine={isUser} />

                          {/* Attached Files Pill Grid */}
                          {m.attachments && m.attachments.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap gap-2">
                              {m.attachments.map((att, attIdx) => (
                                <div
                                  key={attIdx}
                                  className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-border/70 bg-background/80 hover:bg-background shadow-xs text-[12px] transition-colors"
                                >
                                  <FileText className="h-4 w-4 text-primary shrink-0" />
                                  <div className="flex flex-col min-w-0 max-w-[180px]">
                                    <span className="truncate font-medium text-foreground">{att.name}</span>
                                    <span className="text-[10px] text-muted-foreground">
                                      {att.size ? `${Math.round(att.size / 1024)} KB` : "File"}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 ml-1 shrink-0">
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-6 w-6 rounded-md hover:bg-muted"
                                      onClick={() =>
                                        setPreviewFile({
                                          file_name: att.name,
                                          file_path: att.url,
                                          mime_type: att.type,
                                          file_size: att.size,
                                        })
                                      }
                                      title="Preview file"
                                    >
                                      <Eye className="h-3.5 w-3.5 text-primary" />
                                    </Button>
                                    <a
                                      href={att.url}
                                      download={att.name}
                                      className="h-6 w-6 flex items-center justify-center rounded-md hover:bg-muted text-muted-foreground hover:text-foreground"
                                      title="Download file"
                                    >
                                      <Download className="h-3.5 w-3.5" />
                                    </a>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {/* Visual Chain of Thought (CoT) Breakdown */}
                          {m.chain_of_thought && (
                            <div className="mt-3 rounded-xl border border-primary/25 bg-primary/5 dark:bg-primary/10 overflow-hidden text-[12px]">
                              <button
                                type="button"
                                onClick={() => setCotOpen((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                                className="w-full flex items-center justify-between px-3 py-2 text-left font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer"
                              >
                                <span className="flex items-center gap-1.5">
                                  <Brain className="h-3.5 w-3.5 text-primary animate-pulse" />
                                  <span>Visual Chain of Thought (CoT) Director Reasoning</span>
                                </span>
                                <span className="text-[11px] opacity-70 flex items-center gap-1">
                                  {cotOpen[m.id] ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                                </span>
                              </button>
                              {cotOpen[m.id] && (
                                <div className="p-3 pt-1 border-t border-primary/15 space-y-2 text-muted-foreground text-[11.5px]">
                                  {m.chain_of_thought.subject && (
                                    <div><span className="font-semibold text-foreground">🎯 Subject & Intent:</span> {m.chain_of_thought.subject}</div>
                                  )}
                                  {m.chain_of_thought.composition && (
                                    <div><span className="font-semibold text-foreground">📐 Composition & Lens:</span> {m.chain_of_thought.composition}</div>
                                  )}
                                  {m.chain_of_thought.lighting && (
                                    <div><span className="font-semibold text-foreground">💡 Lighting Science:</span> {m.chain_of_thought.lighting}</div>
                                  )}
                                  {m.chain_of_thought.texture && (
                                    <div><span className="font-semibold text-foreground">✨ Textures & Fidelity:</span> {m.chain_of_thought.texture}</div>
                                  )}
                                  {m.chain_of_thought.motion && (
                                    <div><span className="font-semibold text-foreground">🎥 Motion Choreography:</span> {m.chain_of_thought.motion}</div>
                                  )}
                                  {m.media?.master_prompt && (
                                    <div className="p-2 rounded-lg bg-background/80 border border-border/60 text-foreground font-mono text-[10.5px] break-words">
                                      <span className="font-sans font-semibold text-primary block mb-0.5">Master Refined Prompt:</span>
                                      {m.media.master_prompt}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Image Generation Display */}
                          {m.media && m.media.type === "image" && (
                            <div className="mt-3 rounded-2xl overflow-hidden border border-border bg-black/30 p-2 space-y-2">
                              <div
                                className="relative group rounded-xl overflow-hidden cursor-pointer"
                                onClick={() =>
                                  setPreviewFile({
                                    id: m.id,
                                    file_name: `${m.media?.prompt ? m.media.prompt.slice(0, 30).replace(/[^a-zA-Z0-9_-]/g, "_") : "artwork"}.png`,
                                    file_path: m.media?.url || "",
                                    mime_type: "image/png",
                                    file_size: 0,
                                  })
                                }
                              >
                                <img
                                  src={m.media.url}
                                  alt={m.media.prompt || "Generated artwork"}
                                  className="w-full max-h-[440px] object-cover rounded-xl transition-transform duration-300 group-hover:scale-[1.01]"
                                  loading="lazy"
                                />
                                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                  <span className="bg-background/90 text-foreground border border-border px-3 py-1.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 shadow-md">
                                    <Maximize2 className="h-3 w-3" /> Full View
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
                                <span className="font-mono text-[10px]">{m.media.resolution || "1024x1024"} PNG</span>
                                <div className="flex items-center gap-3">
                                  <button
                                    onClick={() =>
                                      setPreviewFile({
                                        id: m.id,
                                        file_name: `${m.media?.prompt ? m.media.prompt.slice(0, 30).replace(/[^a-zA-Z0-9_-]/g, "_") : "artwork"}.png`,
                                        file_path: m.media?.url || "",
                                        mime_type: "image/png",
                                        file_size: 0,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 text-primary hover:underline font-medium cursor-pointer"
                                  >
                                    <Eye className="h-3 w-3" /> Full Preview
                                  </button>
                                  <a
                                    href={m.media.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    download="imagen3-artwork.png"
                                    className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground font-medium"
                                  >
                                    <Download className="h-3 w-3" /> Download High-Res
                                  </a>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Video Generation Display */}
                          {m.media && m.media.type === "video" && (
                            <div className="mt-3 rounded-2xl overflow-hidden border border-border bg-black/60 p-2 space-y-2">
                              <div className="relative group rounded-xl overflow-hidden bg-black">
                                <video
                                  src={m.media.url}
                                  poster={m.media.poster}
                                  controls
                                  playsInline
                                  className="w-full max-h-[380px] rounded-xl bg-black object-contain"
                                />
                                <button
                                  onClick={() =>
                                    setPreviewFile({
                                      id: m.id,
                                      file_name: `${m.media?.prompt ? m.media.prompt.slice(0, 30).replace(/[^a-zA-Z0-9_-]/g, "_") : "motion"}.mp4`,
                                      file_path: m.media?.url || "",
                                      mime_type: "video/mp4",
                                      file_size: 0,
                                    })
                                  }
                                  className="absolute top-2.5 right-2.5 bg-black/70 hover:bg-black/90 text-white border border-white/20 px-2.5 py-1 rounded-full text-[11px] font-medium flex items-center gap-1.5 shadow-md backdrop-blur-xs transition-all z-10 cursor-pointer"
                                  title="Open full-screen video preview"
                                >
                                  <Maximize2 className="h-3 w-3" /> Full Preview
                                </button>
                              </div>
                              <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
                                <span className="font-mono text-[10px]">Veo 2 • 60 FPS • {m.media.camera || "Dynamic Motion"}</span>
                                <div className="flex items-center gap-3">
                                  <button
                                    onClick={() =>
                                      setPreviewFile({
                                        id: m.id,
                                        file_name: `${m.media?.prompt ? m.media.prompt.slice(0, 30).replace(/[^a-zA-Z0-9_-]/g, "_") : "motion"}.mp4`,
                                        file_path: m.media?.url || "",
                                        mime_type: "video/mp4",
                                        file_size: 0,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 text-primary hover:underline font-medium cursor-pointer"
                                  >
                                    <Eye className="h-3 w-3" /> Watch Fullscreen
                                  </button>
                                  <a
                                    href={m.media.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    download="veo2-motion.mp4"
                                    className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground font-medium"
                                  >
                                    <Download className="h-3 w-3" /> Download MP4
                                  </a>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Web Search Sources Pill Grid */}
                          {m.sources && m.sources.length > 0 && (
                            <div className="mt-3 pt-2.5 border-t border-border/50">
                              <div className="text-[11px] font-semibold text-muted-foreground mb-1.5 flex items-center gap-1">
                                <Globe className="h-3 w-3 text-cyan-500" /> Sources
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {m.sources.map((s, sIdx) => (
                                  <a
                                    key={sIdx}
                                    href={s.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-border/80 bg-muted/40 hover:bg-muted text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                                  >
                                    <span className="truncate max-w-[160px]">{s.title || s.domain}</span>
                                    <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                                  </a>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Subtle Action Bar Below Assistant Response (ChatGPT / Gemini style) */}
                        {!isUser && m.content && (
                          <div className="flex items-center gap-1 mt-1.5 text-muted-foreground text-[11px] px-1 opacity-70 hover:opacity-100 transition-opacity">
                            {/* Copy button */}
                            <button
                              onClick={() => handleCopy(m.content, m.id)}
                              className="p-1.5 hover:text-foreground hover:bg-muted/50 rounded-md transition-colors"
                              title="Copy response"
                            >
                              {copiedId === m.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>

                            {/* Thumbs up */}
                            <button
                              onClick={() => handleThumb(m.id, "up")}
                              className={cn(
                                "p-1.5 hover:text-foreground hover:bg-muted/50 rounded-md transition-colors",
                                likedIds[m.id] === "up" ? "text-primary" : ""
                              )}
                              title="Good response"
                            >
                              <ThumbsUp className="h-3.5 w-3.5" />
                            </button>

                            {/* Thumbs down */}
                            <button
                              onClick={() => handleThumb(m.id, "down")}
                              className={cn(
                                "p-1.5 hover:text-foreground hover:bg-muted/50 rounded-md transition-colors",
                                likedIds[m.id] === "down" ? "text-destructive" : ""
                              )}
                              title="Bad response"
                            >
                              <ThumbsDown className="h-3.5 w-3.5" />
                            </button>

                            {/* Model name stamp */}
                            <span className="text-[10px] text-muted-foreground/60 ml-2 font-mono">
                              {m.modelName || currentModeConfig.label}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Streaming / Generation loader */}
                {loading && messages.length > 0 && messages[messages.length - 1].role === "user" && (
                  <div className="flex gap-3 text-[13px] items-center text-muted-foreground">
                    <div className="h-7 w-7 rounded-full bg-primary/10 text-primary border border-primary/20 flex items-center justify-center shrink-0">
                      <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                    </div>
                    <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
                      <span className="h-2 w-2 rounded-full bg-primary animate-ping" />
                      <span>Thinking...</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── ChatGPT / Gemini Iconic Floating Bottom Input Bar ── */}
          <div className="absolute bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-background via-background/95 to-transparent pointer-events-none">
            <div className="max-w-3xl mx-auto pointer-events-auto">
              {/* The Input Card */}
              <div className="rounded-[26px] bg-muted/40 dark:bg-[#212124] border border-border/80 focus-within:border-primary/50 shadow-md backdrop-blur-sm transition-all p-3 space-y-2">
                {/* Pending Attachments Strip */}
                {pendingAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 p-1 pb-2 border-b border-border/40">
                    {pendingAttachments.map((att, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-background border border-border text-[11px] shadow-xs"
                      >
                        <FileText className="h-3 w-3 text-primary shrink-0" />
                        <span className="truncate max-w-[140px] font-medium">{att.name}</span>
                        <button
                          type="button"
                          onClick={() => setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <Textarea
                  ref={textareaRef}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={currentModeConfig.placeholder}
                  disabled={loading}
                  rows={1}
                  className="w-full bg-transparent border-0 text-[14px] text-foreground placeholder:text-muted-foreground focus-visible:ring-0 resize-none min-h-[42px] max-h-[200px] p-1 leading-relaxed"
                />

                {/* Bottom Controls inside the Input Card */}
                <div className="flex items-center justify-between pt-1">
                  {/* Left: Quick Mode Selector & File Attachment */}
                  <div className="flex items-center gap-1.5">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-background/60 hover:bg-background border border-border/60 text-[11px] font-medium text-foreground transition-colors cursor-pointer">
                          <currentModeConfig.icon className={cn("h-3 w-3", currentModeConfig.color)} />
                          <span>{currentModeConfig.shortLabel}</span>
                          <ChevronDown className="h-2.5 w-2.5 text-muted-foreground" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-56 p-1">
                        {MODES.map((m) => (
                          <DropdownMenuItem
                            key={m.id}
                            onClick={() => setMode(m.id)}
                            className={cn(
                              "flex items-center gap-2 text-[11.5px] cursor-pointer",
                              mode === m.id ? "font-semibold text-primary" : ""
                            )}
                          >
                            <m.icon className={cn("h-3.5 w-3.5", m.color)} />
                            <span>{m.label}</span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>

                    {/* Hidden file input */}
                    <input
                      type="file"
                      ref={fileInputRef}
                      onChange={handleFileUpload}
                      multiple
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-background/60 hover:bg-background border border-border/60 text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                      title="Attach file, image, or document to analyze"
                    >
                      <Paperclip className="h-3 w-3" />
                      <span className="hidden sm:inline">Attach</span>
                    </button>
                  </div>

                  {/* Right: Round Send / Stop Button */}
                  <div className="flex items-center gap-1.5">
                    {loading ? (
                      <Button
                        onClick={handleStopGeneration}
                        size="icon"
                        className="h-8 w-8 rounded-full bg-foreground text-background hover:bg-foreground/90 transition-all shadow-xs cursor-pointer"
                        title="Stop generation"
                      >
                        <Square className="h-3 w-3 fill-current" />
                      </Button>
                    ) : (
                      <Button
                        onClick={() => handleSend()}
                        disabled={!prompt.trim() && pendingAttachments.length === 0}
                        size="icon"
                        className={cn(
                          "h-8 w-8 rounded-full transition-all shadow-xs",
                          prompt.trim() || pendingAttachments.length > 0
                            ? "bg-primary text-primary-foreground hover:scale-105 active:scale-95 cursor-pointer"
                            : "bg-muted text-muted-foreground opacity-50 cursor-not-allowed"
                        )}
                        title="Send message"
                      >
                        <ArrowUp className="h-4 w-4 stroke-[2.5]" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {/* Sub-disclaimer */}
              <div className="text-[11px] text-muted-foreground/70 text-center mt-2">
                Gemini can make mistakes. Verify important workplace details.
              </div>
            </div>
          </div>
        </main>
      </div>

      {/* Edge-to-edge File & Media Preview Modal */}
      <FilePreview
        file={previewFile}
        open={!!previewFile}
        onOpenChange={(open) => !open && setPreviewFile(null)}
      />
    </AppLayout>
  );
}

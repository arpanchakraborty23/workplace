import { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { AppLayout } from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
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
} from "lucide-react";
import { ChatMessage } from "@/components/chat/ChatMessage";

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
  resolution?: string;
  duration?: string;
  aspect_ratio?: string;
  camera?: string;
}

interface AIMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  mode?: "chat" | "latest" | "gemini-2.5" | "web" | "image" | "video" | "policy";
  modelName?: string;
  media?: MediaPayload;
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
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);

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
    if (!textToSend || loading) return;

    setPrompt("");
    setLoading(true);

    const userMsg: AIMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: textToSend,
      createdAt: new Date().toISOString(),
    };

    let targetSessionId = activeSessionId;
    let updatedMessages = [...messages, userMsg];

    if (!targetSessionId) {
      targetSessionId = `session-${Date.now()}`;
      const newSession: ChatSession = {
        id: targetSessionId,
        title: textToSend.slice(0, 36) + (textToSend.length > 36 ? "..." : ""),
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
          const token = localStorage.getItem("token") || localStorage.getItem("access_token") || "";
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

                          {/* Image Generation Display */}
                          {m.media && m.media.type === "image" && (
                            <div className="mt-3 rounded-2xl overflow-hidden border border-border bg-black/30 p-2 space-y-2">
                              <div
                                className="relative group rounded-xl overflow-hidden cursor-pointer"
                                onClick={() => setPreviewImage(m.media?.url || null)}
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
                                <a
                                  href={m.media.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  download="imagen3-artwork.png"
                                  className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                                >
                                  <Download className="h-3 w-3" /> Download High-Res
                                </a>
                              </div>
                            </div>
                          )}

                          {/* Video Generation Display */}
                          {m.media && m.media.type === "video" && (
                            <div className="mt-3 rounded-2xl overflow-hidden border border-border bg-black/60 p-2 space-y-2">
                              <video
                                src={m.media.url}
                                poster={m.media.poster}
                                controls
                                playsInline
                                className="w-full max-h-[380px] rounded-xl bg-black object-contain"
                              />
                              <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
                                <span className="font-mono text-[10px]">Veo 2 • 60 FPS</span>
                                <a
                                  href={m.media.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  download="veo2-motion.mp4"
                                  className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                                >
                                  <Download className="h-3 w-3" /> Download MP4
                                </a>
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
                  {/* Left: Quick Mode Selector */}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-background/60 hover:bg-background border border-border/60 text-[11px] font-medium text-foreground transition-colors">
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
                          className={cn("flex items-center gap-2 text-[11.5px] cursor-pointer", mode === m.id ? "font-semibold text-primary" : "")}
                        >
                          <m.icon className={cn("h-3.5 w-3.5", m.color)} />
                          <span>{m.label}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {/* Right: Round Send / Stop Button */}
                  <div className="flex items-center gap-1.5">
                    {loading ? (
                      <Button
                        onClick={handleStopGeneration}
                        size="icon"
                        className="h-8 w-8 rounded-full bg-foreground text-background hover:bg-foreground/90 transition-all shadow-xs"
                        title="Stop generation"
                      >
                        <Square className="h-3 w-3 fill-current" />
                      </Button>
                    ) : (
                      <Button
                        onClick={() => handleSend()}
                        disabled={!prompt.trim()}
                        size="icon"
                        className={cn(
                          "h-8 w-8 rounded-full transition-all shadow-xs",
                          prompt.trim()
                            ? "bg-primary text-primary-foreground hover:scale-105 active:scale-95"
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

      {/* Fullscreen Image Lightbox */}
      <Dialog open={!!previewImage} onOpenChange={(open) => !open && setPreviewImage(null)}>
        <DialogContent className="max-w-4xl p-3 bg-black/95 border-zinc-800">
          <DialogTitle className="sr-only">Artwork Preview</DialogTitle>
          <DialogDescription className="sr-only">Full resolution view of generated artwork</DialogDescription>
          {previewImage && (
            <div className="relative flex flex-col items-center">
              <img
                src={previewImage}
                alt="Artwork preview"
                className="max-h-[80vh] w-auto rounded-xl object-contain"
              />
              <div className="mt-3 flex items-center justify-between w-full px-2">
                <span className="text-[11px] text-zinc-400 font-mono">1024x1024 PNG</span>
                <a
                  href={previewImage}
                  target="_blank"
                  rel="noreferrer"
                  download="ai-artwork.png"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-800 text-zinc-200 hover:bg-zinc-700 rounded-lg text-[12px] font-medium transition-colors"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </a>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}

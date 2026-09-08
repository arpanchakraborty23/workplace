import { useState, useEffect, useRef, useMemo } from "react";
import { AppLayout } from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Dialog, DialogContent } from "@/components/ui/dialog";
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
  Sparkles, Globe, Image as ImageIcon, Video as VideoIcon, FileText,
  Send, Plus, Trash2, Copy, Check, Download, ExternalLink, RefreshCw,
  Bot, User, Play, ChevronDown, ArrowUp, PanelLeftClose, PanelLeft,
  Maximize2, X, Compass, CornerDownLeft, Info,
} from "lucide-react";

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
  mode?: "chat" | "web" | "image" | "video" | "policy";
  modelName?: string;
  media?: MediaPayload;
  sources?: WebSource[];
  createdAt: string;
}

interface ChatSession {
  id: string;
  title: string;
  mode: "chat" | "web" | "image" | "video" | "policy";
  messages: AIMessage[];
  updatedAt: string;
}

const MODES = [
  {
    id: "chat" as const,
    label: "Gemini 2.5 Flash",
    shortLabel: "Chat",
    badge: "⚡ Reasoning & Code",
    icon: Sparkles,
    color: "text-amber-500",
    bgColor: "bg-amber-500/10 border-amber-500/20",
    placeholder: "Ask anything, brainstorm ideas, write content, or debug code...",
    description: "Ultra-fast text, code, and reasoning AI",
  },
  {
    id: "web" as const,
    label: "Web Search Agent",
    shortLabel: "Web Search",
    badge: "🌐 Real-Time Web",
    icon: Globe,
    color: "text-blue-500",
    bgColor: "bg-blue-500/10 border-blue-500/20",
    placeholder: "Search live web data, research topics, recent news with cited sources...",
    description: "Browses the internet to deliver grounded facts and links",
  },
  {
    id: "image" as const,
    label: "Imagen 3 Studio",
    shortLabel: "Image Gen",
    badge: "🎨 AI Image Gen",
    icon: ImageIcon,
    color: "text-purple-500",
    bgColor: "bg-purple-500/10 border-purple-500/20",
    placeholder: "Describe the image to generate (e.g. Modern glass skyscraper at sunset, 8k, cinematic)...",
    description: "Creates photorealistic images and digital illustrations",
  },
  {
    id: "video" as const,
    label: "Veo 2 Video Studio",
    shortLabel: "Video Gen",
    badge: "🎬 AI Video Gen",
    icon: VideoIcon,
    color: "text-emerald-500",
    bgColor: "bg-emerald-500/10 border-emerald-500/20",
    placeholder: "Describe a video scene (e.g. Drone flight through a neon cyber city at 60fps)...",
    description: "Generates high-definition cinematic video clips",
  },
  {
    id: "policy" as const,
    label: "Policy & HR Agent",
    shortLabel: "Company Policy",
    badge: "📋 Workplace RAG",
    icon: FileText,
    color: "text-indigo-500",
    bgColor: "bg-indigo-500/10 border-indigo-500/20",
    placeholder: "Ask about company policies, leave guidelines, working hours, or allowances...",
    description: "Answers grounded directly in internal company documentation",
  },
] as const;

type ModeId = (typeof MODES)[number]["id"];

const PROMPT_SUGGESTIONS: Record<ModeId, { title: string; prompt: string }[]> = {
  chat: [
    { title: "Sprint Summary", prompt: "Draft a concise weekly engineering sprint summary highlighting achievements and blockers." },
    { title: "Debug Code", prompt: "How do I optimize React re-renders using useMemo and useCallback with clean examples?" },
    { title: "Proposal Pitch", prompt: "Write a 3-paragraph executive proposal for modernizing our internal workplace software." },
    { title: "SQL Optimization", prompt: "Show best practices for PostgreSQL indexing when handling millions of rows." },
  ],
  web: [
    { title: "AI Model Trends 2026", prompt: "What are the latest developments in generative video and agentic AI models this month?" },
    { title: "Tech News Today", prompt: "Search for today's top tech headlines in cloud computing and enterprise SaaS." },
    { title: "Market Research", prompt: "Research the growth trends of AI tools in modern workplace HRMS platforms." },
    { title: "Framework Updates", prompt: "What are the key new features in React 19 and Vite 6?" },
  ],
  image: [
    { title: "Tech Office", prompt: "Ultra-modern architectural workspace with floor-to-ceiling glass, ambient neon violet lighting, 8k resolution" },
    { title: "Minimalist Logo", prompt: "Sleek minimalist geometric vector logo for an AI automation startup on a dark carbon background" },
    { title: "Cyberpunk City", prompt: "Futuristic metropolitan skyline at twilight with flying vehicles, holographic signs, cinematic volumetric fog" },
    { title: "Product Concept", prompt: "Futuristic ergonomic wireless desk gadget, brushed titanium finish, soft studio lighting, photorealistic" },
  ],
  video: [
    { title: "Drone Skyscraper", prompt: "Cinematic drone shot soaring past modern glass skyscraper towers at golden hour sunset, 60fps" },
    { title: "Cyber Highway", prompt: "High-speed night drive through illuminated neon highway with light trails and reflection puddles" },
    { title: "Nature Sunrise", prompt: "Slow pan across misty mountain peak with morning sunrise breaking through clouds, 4k cinematic" },
    { title: "Tech Data Flow", prompt: "Macro abstract 3D visualization of glowing digital neural network nodes pulsing with data streams" },
  ],
  policy: [
    { title: "Working Hours", prompt: "What are the daily working hours and attendance check-in timings?" },
    { title: "Leave & WFH Rules", prompt: "What is the policy for applying for Casual Leave and Work From Home?" },
    { title: "Code of Conduct", prompt: "What guidelines should employees follow regarding company intellectual property and communication?" },
    { title: "Probation Details", prompt: "What is the notice period and probation duration according to HR policies?" },
  ],
};

const STORAGE_KEY_SESSIONS = "mk_ai_sessions_v1";

export default function AIStudio() {
  const { user, profile } = useAuth();
  const [mode, setMode] = useState<ModeId>("chat");
  const [sessions, setSessions] = useState<ChatSession[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_SESSIONS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Active session
  const activeSession = useMemo(() => {
    return sessions.find((s) => s.id === activeSessionId) || null;
  }, [sessions, activeSessionId]);

  const messages = activeSession ? activeSession.messages : [];

  // Persist sessions
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_SESSIONS, JSON.stringify(sessions));
    } catch {}
  }, [sessions]);

  // Auto scroll down
  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const currentModeConfig = useMemo(() => {
    return MODES.find((m) => m.id === mode) || MODES[0];
  }, [mode]);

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
      // Create new session
      targetSessionId = `session-${Date.now()}`;
      const newSession: ChatSession = {
        id: targetSessionId,
        title: textToSend.slice(0, 42) + (textToSend.length > 42 ? "..." : ""),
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

    try {
      const apiHost = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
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
        throw new Error(errJson.detail || "AI response generation failed");
      }

      const data = await res.json();

      const aiMsg: AIMessage = {
        id: `ai-${Date.now()}`,
        role: "assistant",
        content: data.text || "",
        mode: data.mode || mode,
        modelName: data.model || currentModeConfig.label,
        media: data.media,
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
        content: `⚠️ **Generation Error**: ${e.message || "Failed to generate response. Please try again."}`,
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
        {/* ── Sessions Sidebar ── */}
        <aside
          className={cn(
            "border-r border-border bg-card/60 flex flex-col transition-all duration-200 shrink-0",
            sidebarOpen ? "w-64" : "w-0 overflow-hidden border-none"
          )}
        >
          {/* New Chat Button */}
          <div className="p-3 border-b border-border flex items-center gap-2">
            <Button
              onClick={startNewChat}
              className="w-full justify-start gap-2 h-9 text-[12px] bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm"
            >
              <Plus className="h-4 w-4" /> New conversation
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-foreground shrink-0"
              onClick={() => setSidebarOpen(false)}
              title="Close history sidebar"
            >
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          </div>

          {/* Sessions List */}
          <ScrollArea className="flex-1 px-2 py-2">
            {sessions.length === 0 ? (
              <div className="py-8 text-center px-4">
                <Compass className="h-6 w-6 text-muted-foreground/50 mx-auto mb-2" />
                <p className="text-[12px] font-medium text-muted-foreground">No conversations yet</p>
                <p className="text-[10px] text-muted-foreground/70 mt-0.5">Start chatting or choose a prompt suggestion.</p>
              </div>
            ) : (
              <div className="space-y-1">
                <p className="px-2 py-1 text-[10px] uppercase font-bold tracking-wider text-muted-foreground">Recent Chats</p>
                {sessions.map((s) => {
                  const isActive = s.id === activeSessionId;
                  const ModeIcon = MODES.find((m) => m.id === s.mode)?.icon || Sparkles;
                  return (
                    <div
                      key={s.id}
                      onClick={() => {
                        setActiveSessionId(s.id);
                        setMode(s.mode);
                      }}
                      className={cn(
                        "group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[12px] transition-colors cursor-pointer",
                        isActive
                          ? "bg-primary/10 text-primary font-medium border border-primary/20"
                          : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ModeIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                        <span className="truncate">{s.title}</span>
                      </div>
                      <button
                        onClick={(e) => deleteSession(s.id, e)}
                        className="opacity-0 group-hover:opacity-100 hover:text-destructive p-1 rounded transition-opacity shrink-0"
                        title="Delete chat"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </ScrollArea>

          {/* Model info footer */}
          <div className="p-3 border-t border-border bg-muted/20">
            <div className="flex items-center gap-2">
              <div className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-[11px] font-medium text-foreground">Gemini & Multi-modal</span>
              <span className="text-[10px] text-muted-foreground ml-auto">v2.5</span>
            </div>
          </div>
        </aside>

        {/* ── Main Chat Area ── */}
        <main className="flex-1 flex flex-col min-w-0 bg-background relative">
          {/* Top Bar Header */}
          <header className="h-13 border-b border-border px-4 flex items-center justify-between gap-3 bg-card/40 backdrop-blur-md shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {!sidebarOpen && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  onClick={() => setSidebarOpen(true)}
                  title="Open history sidebar"
                >
                  <PanelLeft className="h-4 w-4" />
                </Button>
              )}

              {/* Model Selector Dropdown */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    className="h-8 gap-2 px-2.5 text-[12px] font-semibold border-border hover:bg-muted/50"
                  >
                    <currentModeConfig.icon className={cn("h-4 w-4", currentModeConfig.color)} />
                    <span>{currentModeConfig.label}</span>
                    <Badge variant="secondary" className="text-[9px] px-1 py-0 h-4 font-normal">
                      {currentModeConfig.badge}
                    </Badge>
                    <ChevronDown className="h-3 w-3 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-72 p-1.5 space-y-1">
                  <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Select AI Model Mode</div>
                  {MODES.map((m) => {
                    const Icon = m.icon;
                    const isSelected = mode === m.id;
                    return (
                      <DropdownMenuItem
                        key={m.id}
                        onClick={() => setMode(m.id)}
                        className={cn(
                          "flex items-start gap-2.5 p-2 rounded-md cursor-pointer transition-colors",
                          isSelected ? "bg-primary/10 text-primary font-medium" : "hover:bg-muted/50"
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

            {/* Quick Mode Switch Pills */}
            <div className="hidden lg:flex items-center gap-1 bg-muted/40 p-0.5 rounded-lg border border-border/70">
              {MODES.map((m) => {
                const isSelected = mode === m.id;
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    onClick={() => setMode(m.id)}
                    className={cn(
                      "flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] transition-all font-medium",
                      isSelected
                        ? "bg-background text-foreground shadow-xs font-semibold"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Icon className={cn("h-3 w-3", isSelected ? m.color : "text-muted-foreground")} />
                    <span>{m.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <Button
              variant="ghost"
              size="sm"
              onClick={startNewChat}
              className="h-8 text-[11px] gap-1.5 text-muted-foreground hover:text-foreground"
            >
              <Plus className="h-3.5 w-3.5" /> <span className="hidden sm:inline">New Chat</span>
            </Button>
          </header>

          {/* Message List */}
          <div className="flex-1 overflow-y-auto px-4 md:px-8 py-6 space-y-6">
            {messages.length === 0 ? (
              // Empty State (ChatGPT / Gemini Hero)
              <div className="max-w-2xl mx-auto py-10 flex flex-col items-center text-center">
                <div className={cn("h-14 w-14 rounded-2xl flex items-center justify-center border shadow-lg mb-4", currentModeConfig.bgColor)}>
                  <currentModeConfig.icon className={cn("h-7 w-7", currentModeConfig.color)} />
                </div>
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  How can I help you today?
                </h1>
                <p className="text-[13px] text-muted-foreground max-w-md mt-1 mb-8">
                  Using <strong className="text-foreground font-semibold">{currentModeConfig.label}</strong>. {currentModeConfig.description}.
                </p>

                {/* Preset Suggestions */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full text-left">
                  {PROMPT_SUGGESTIONS[mode].map((item, idx) => (
                    <button
                      key={idx}
                      onClick={() => handleSend(item.prompt)}
                      className="group p-3 rounded-xl border border-border/80 bg-card hover:border-primary/50 hover:bg-muted/30 transition-all text-left flex flex-col justify-between"
                    >
                      <div className="text-[12px] font-semibold text-foreground group-hover:text-primary transition-colors">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-muted-foreground line-clamp-2 mt-1">
                        "{item.prompt}"
                      </div>
                      <div className="flex items-center gap-1 text-[10px] text-primary/70 mt-2 font-mono">
                        <span>Click to run</span> <CornerDownLeft className="h-2.5 w-2.5" />
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              // Message Feed
              <div className="max-w-3xl mx-auto space-y-6">
                {messages.map((m) => {
                  const isUser = m.role === "user";
                  return (
                    <div
                      key={m.id}
                      className={cn("flex gap-3.5 text-[13px] leading-relaxed", isUser ? "justify-end" : "justify-start")}
                    >
                      {!isUser && (
                        <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                          <Bot className="h-4 w-4" />
                        </div>
                      )}

                      <div
                        className={cn(
                          "flex flex-col gap-2 max-w-[85%] rounded-2xl p-4 shadow-xs",
                          isUser
                            ? "bg-primary text-primary-foreground rounded-br-xs"
                            : "bg-card border border-border text-foreground rounded-bl-xs"
                        )}
                      >
                        {/* Assistant Header Tag */}
                        {!isUser && (
                          <div className="flex items-center justify-between gap-2 border-b border-border/50 pb-1.5 text-[11px] text-muted-foreground">
                            <div className="flex items-center gap-1.5 font-medium text-foreground">
                              <Sparkles className="h-3 w-3 text-primary" />
                              <span>{m.modelName || "AI Assistant"}</span>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => handleCopy(m.content, m.id)}
                                className="p-1 hover:text-foreground rounded transition-colors"
                                title="Copy content"
                              >
                                {copiedId === m.id ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Text Content */}
                        <div className="whitespace-pre-wrap leading-relaxed">
                          {m.content}
                        </div>

                        {/* Generated Image Output */}
                        {m.media && m.media.type === "image" && (
                          <div className="mt-2 space-y-2 rounded-xl overflow-hidden border border-border bg-black/40 p-2">
                            <div className="relative group rounded-lg overflow-hidden cursor-pointer" onClick={() => setPreviewImage(m.media?.url || null)}>
                              <img
                                src={m.media.url}
                                alt={m.media.prompt || "AI generated artwork"}
                                className="w-full max-h-[420px] object-cover rounded-lg transition-transform duration-300 group-hover:scale-[1.01]"
                                loading="lazy"
                              />
                              <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                                <span className="bg-background/90 text-foreground px-3 py-1.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5">
                                  <Maximize2 className="h-3 w-3" /> Full View
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center justify-between pt-1 px-1 text-[11px] text-muted-foreground">
                              <span className="font-mono text-[10px]">{m.media.resolution || "1024x1024"} PNG</span>
                              <a
                                href={m.media.url}
                                target="_blank"
                                rel="noreferrer"
                                download="ai-generated-image.png"
                                className="flex items-center gap-1 text-primary hover:underline font-medium"
                              >
                                <Download className="h-3 w-3" /> Download High-Res
                              </a>
                            </div>
                          </div>
                        )}

                        {/* Generated Video Output */}
                        {m.media && m.media.type === "video" && (
                          <div className="mt-2 space-y-2 rounded-xl overflow-hidden border border-border bg-black/60 p-2">
                            <video
                              src={m.media.url}
                              poster={m.media.poster}
                              controls
                              playsInline
                              className="w-full max-h-[380px] rounded-lg bg-black object-contain"
                            />
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 px-1 text-[11px] text-muted-foreground">
                              <div className="flex items-center gap-2">
                                <Badge variant="secondary" className="text-[9px] font-mono">{m.media.duration || "00:05"}</Badge>
                                <span className="text-[10px]">{m.media.aspect_ratio || "16:9"}</span>
                              </div>
                              <a
                                href={m.media.url}
                                target="_blank"
                                rel="noreferrer"
                                download="ai-generated-video.mp4"
                                className="flex items-center gap-1 text-primary hover:underline font-medium"
                              >
                                <Download className="h-3 w-3" /> Download MP4
                              </a>
                            </div>
                          </div>
                        )}

                        {/* Web Search Sources */}
                        {m.sources && m.sources.length > 0 && (
                          <div className="mt-2 pt-2 border-t border-border/50">
                            <p className="text-[11px] font-semibold text-muted-foreground mb-1.5 flex items-center gap-1.5">
                              <Globe className="h-3 w-3 text-blue-500" /> Cited Sources ({m.sources.length})
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {m.sources.map((src, sIdx) => (
                                <a
                                  key={sIdx}
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-2 rounded-lg border border-border/60 bg-muted/20 hover:bg-muted/50 transition-colors flex flex-col justify-between group"
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[10px] font-mono text-muted-foreground truncate">{src.domain}</span>
                                    <ExternalLink className="h-2.5 w-2.5 text-muted-foreground group-hover:text-primary shrink-0" />
                                  </div>
                                  <p className="text-[11px] font-medium text-foreground line-clamp-1 group-hover:text-primary mt-0.5">{src.title}</p>
                                </a>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {isUser && (
                        <Avatar className="h-8 w-8 shrink-0 mt-0.5">
                          <AvatarFallback className="bg-primary/20 text-primary text-[11px] font-bold">
                            {profile?.full_name ? profile.full_name[0].toUpperCase() : "U"}
                          </AvatarFallback>
                        </Avatar>
                      )}
                    </div>
                  );
                })}

                {/* Loading / Generating Indicator */}
                {loading && (
                  <div className="flex gap-3.5 justify-start text-[13px]">
                    <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm animate-pulse">
                      <Bot className="h-4 w-4" />
                    </div>
                    <div className="bg-card border border-border rounded-2xl rounded-bl-xs p-4 flex items-center gap-2.5 text-muted-foreground shadow-xs">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
                      <span className="text-[12px] font-medium">
                        {mode === "image" ? "Generating high-resolution AI artwork..." : mode === "video" ? "Rendering AI cinematic video clip..." : mode === "web" ? "Searching live web & synthesizing sources..." : "Thinking & generating response..."}
                      </span>
                    </div>
                  </div>
                )}
                <div ref={scrollRef} />
              </div>
            )}
          </div>

          {/* Input Prompt Section */}
          <div className="p-3 md:p-4 border-t border-border bg-card/60 backdrop-blur-md">
            <div className="max-w-3xl mx-auto">
              <div className="relative rounded-2xl border border-border bg-background shadow-sm focus-within:ring-2 focus-within:ring-primary/40 focus-within:border-primary transition-all">
                <Textarea
                  ref={textareaRef}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={handleKeyDown}
                  rows={2}
                  placeholder={currentModeConfig.placeholder}
                  className="w-full resize-none border-0 bg-transparent px-3.5 pt-3 pb-11 text-[13px] placeholder:text-muted-foreground/60 focus-visible:ring-0 focus-visible:ring-offset-0"
                />

                <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className={cn("text-[10px] gap-1 px-2 py-0.5 font-medium", currentModeConfig.bgColor)}>
                      <currentModeConfig.icon className={cn("h-3 w-3", currentModeConfig.color)} />
                      {currentModeConfig.shortLabel}
                    </Badge>
                  </div>

                  <Button
                    onClick={() => handleSend()}
                    disabled={!prompt.trim() || loading}
                    size="sm"
                    className="h-8 w-8 p-0 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-30 shadow-xs"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              <p className="text-center text-[10px] text-muted-foreground mt-2">
                MarKom AI Studio &middot; Multi-modal intelligence (Gemini, Web, Imagen & Veo) &middot; Always verify vital facts.
              </p>
            </div>
          </div>

          {/* Image Full-screen Zoom Modal */}
          <Dialog open={!!previewImage} onOpenChange={(open) => !open && setPreviewImage(null)}>
            <DialogContent className="max-w-4xl p-2 bg-black/90 border-zinc-800">
              {previewImage && (
                <div className="relative flex flex-col items-center">
                  <img src={previewImage} alt="Fullscreen preview" className="max-h-[85vh] w-auto rounded-lg object-contain" />
                  <div className="mt-2 flex items-center gap-3">
                    <a
                      href={previewImage}
                      target="_blank"
                      rel="noreferrer"
                      download="ai-generated.png"
                      className="text-white bg-primary px-3 py-1 rounded-md text-[12px] font-medium flex items-center gap-1.5"
                    >
                      <Download className="h-3.5 w-3.5" /> Download
                    </a>
                  </div>
                </div>
              )}
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </AppLayout>
  );
}

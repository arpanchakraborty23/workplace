import { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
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
  FolderOpen,
  Play,
  Eye,
  History,
  Search,
  Upload,
  MoreHorizontal,
  Mic,
} from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { ChatMessage } from "@/components/chat/ChatMessage";
import { FilePreview, type FileLike } from "@/components/FilePreview";
import { VideoPlayer } from "@/components/ui/video-player";

interface WebSource {
  title: string;
  url: string;
  snippet: string;
  domain: string;
}

interface MediaPayload {
  type: "image" | "video";
  url: string;
  fallback_urls?: string[];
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

export interface DocExport {
  format: "docx" | "xlsx" | "pptx" | "txt";
  url: string;
  file_name: string;
  file_id: string;
}

interface AIMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  mode?: "chat" | "latest" | "gemini-2.5" | "web" | "image" | "video" | "policy" | "research";
  modelName?: string;
  media?: MediaPayload;
  chain_of_thought?: Record<string, string>;
  attachments?: AttachedFile[];
  sources?: WebSource[];
  docs?: DocExport[];
  createdAt: string;
}

interface ChatSession {
  id: string;
  title: string;
  mode: "chat" | "latest" | "gemini-2.5" | "web" | "image" | "video" | "policy" | "research";
  messages: AIMessage[];
  updatedAt: string;
}

const MODES = [
  {
    id: "chat" as const,
    label: "Gemini 3.6 Flash",
    shortLabel: "Gemini 3.6",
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
    shortLabel: "Gemini 2.5",
    badge: "🛡️ Stable",
    icon: Cpu,
    color: "text-amber-500",
    bgColor: "bg-amber-500/10 border-amber-500/20",
    placeholder: "Chat with enterprise stable Gemini 2.5...",
    description: "High-throughput enterprise AI backed by Vertex AI",
  },
  {
    id: "research" as const,
    label: "Research Agent",
    shortLabel: "Research",
    badge: "🔬 Deep Analysis",
    icon: Brain,
    color: "text-teal-400",
    bgColor: "bg-teal-400/10 border-teal-400/20",
    placeholder: "Enter a topic for comprehensive deep research analysis...",
    description: "Deep multi-source research with structured reports",
  },
  {
    id: "web" as const,
    label: "Google Search Grounding",
    shortLabel: "Google Search",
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
    shortLabel: "Policy AI",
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
    shortLabel: "Imagen 3",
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
    shortLabel: "Veo 2",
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
  research: [
    { title: "AI Code Generation Impact", prompt: "Deep research on the impact of agentic AI coding assistants on software developer productivity." },
    { title: "Next-Gen UI Paradigms", prompt: "Comprehensive analysis of generative UI and dynamic interfaces in modern web apps." },
    { title: "Zero Trust Security", prompt: "Detailed report on implementing Zero Trust Architecture in enterprise environments." },
    { title: "Green Software Eng", prompt: "Research the latest trends and practices in Green Software Engineering to reduce carbon footprints." },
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
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState("");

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

  // Persistent Chat Sessions (stored videos are always real per-prompt
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const { session } = useAuth();
  const apiHost = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

  // Load sessions from DB on mount and restore active thread
  useEffect(() => {
    if (!session?.access_token) return;
    fetch(`${apiHost}/api/ai/sessions`, {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) {
          const parsed: ChatSession[] = data.map((d: any) => ({
            id: d.id,
            title: d.title,
            mode: (d.mode || "chat") as ChatSession["mode"],
            messages: JSON.parse(d.history_json || "[]"),
            updatedAt: d.updated_at || new Date().toISOString(),
          }));
          setSessions(parsed);

          const paramId = searchParams.get("session");
          if (paramId && parsed.some((s) => s.id === paramId)) {
            setActiveSessionId(paramId);
            const found = parsed.find((s) => s.id === paramId);
            if (found?.mode) setMode(found.mode);
          } else if (parsed.length > 0 && !activeSessionId) {
            setActiveSessionId(parsed[0].id);
            if (parsed[0]?.mode) setMode(parsed[0].mode);
          }
        }
      })
      .catch(console.error);
  }, [session?.access_token]);

  // Sync active session changes to DB (debounced to avoid spamming during streaming chunks)
  useEffect(() => {
    if (!session?.access_token || !activeSessionId) return;
    const active = sessions.find((s) => s.id === activeSessionId);
    if (!active || active.messages.length === 0) return;

    const timer = setTimeout(() => {
      fetch(`${apiHost}/api/ai/sessions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: active.id,
          title: active.title,
          history_json: JSON.stringify(active.messages),
        }),
      }).catch(console.error);
    }, 800);

    return () => clearTimeout(timer);
  }, [sessions, activeSessionId, session?.access_token, apiHost]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const messages = useMemo(() => activeSession?.messages || [], [activeSession]);

  const filteredSessions = useMemo(() => {
    if (!historySearch.trim()) return sessions;
    const q = historySearch.toLowerCase();
    return sessions.filter(
      (s) => s.title.toLowerCase().includes(q) || s.mode.toLowerCase().includes(q)
    );
  }, [sessions, historySearch]);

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

  const selectSession = (s: ChatSession) => {
    setActiveSessionId(s.id);
    if (s.mode) setMode(s.mode);
    setSearchParams({ session: s.id });
    setHistoryOpen(false);
  };

  const startNewChat = () => {
    setActiveSessionId(null);
    setPrompt("");
    setSearchParams({});
    textareaRef.current?.focus();
  };

  const deleteSession = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeSessionId === id) {
      setActiveSessionId(null);
      setSearchParams({});
    }
    if (session?.access_token) {
      fetch(`${apiHost}/api/ai/sessions/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      }).catch(console.error);
    }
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
      setSearchParams({ session: targetSessionId });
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

    // ── Smart Routing (Intent Detection) ──
    const isImageIntent =
      mode === "image" ||
      /^(generate|create|make|draw)\s+(an?\s+)?(image|picture|photo|artwork)/i.test(textToSend) ||
      /(image|picture)\s+of\s+/i.test(textToSend);
    const isVideoIntent =
      mode === "video" ||
      /^(generate|create|make|render)\s+(an?\s+)?(video|animation|clip)/i.test(textToSend) ||
      /(video|clip)\s+of\s+/i.test(textToSend);
    const isResearchIntent = 
      mode === "research" || 
      /^(research|deep dive|comprehensive analysis|deeply analyze)\s+/i.test(textToSend);
    const isLatestIntent = 
      mode === "latest" || 
      /(latest|recent|news|today|current events|search the web for)\b/i.test(textToSend);

    let effectiveMode = mode;
    if (isImageIntent) effectiveMode = "image";
    else if (isVideoIntent) effectiveMode = "video";
    else if (isResearchIntent) effectiveMode = "research";
    else if (isLatestIntent && mode !== "web") effectiveMode = "latest";

    // Use non-streaming endpoint for media and deep research
    if (effectiveMode === "image" || effectiveMode === "video" || effectiveMode === "research") {
      try {
        const res = await fetch(`${apiHost}/api/ai/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders(),
          },
          body: JSON.stringify({
            message: textToSend,
            model_mode: effectiveMode,
            session_id: targetSessionId,
            history: messages.slice(-4).map((m) => ({ role: m.role, content: m.content })),
            files: currentAttachments.map(a => ({
              file_name: a.name,
              mime_type: a.type,
              data: a.url.split(",")[1] || ""
            }))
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
          docs: data.docs,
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
          mode: effectiveMode,
          modelName: effectiveMode === "image" ? "Imagen 3 Studio" : effectiveMode === "video" ? "Veo 2 Video Studio" : currentModeConfig.label,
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
          model_mode: effectiveMode,
          session_id: targetSessionId,
          history: messages.slice(-16).map((m) => ({ role: m.role, content: m.content })),
          files: currentAttachments.map(a => ({
            file_name: a.name,
            mime_type: a.type,
            data: a.url.split(",")[1] || ""
          }))
        }),
      });

      if (!response.ok || !response.body) {
        // Fallback to standard chat endpoint if streaming fails
        const fallbackRes = await fetch(`${apiHost}/api/ai/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({
            message: textToSend,
            model_mode: effectiveMode,
            session_id: targetSessionId,
            history: messages.slice(-16).map((m) => ({ role: m.role, content: m.content })),
            files: currentAttachments.map(a => ({
              file_name: a.name,
              mime_type: a.type,
              data: a.url.split(",")[1] || ""
            }))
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
      let streamedDocs: DocExport[] | undefined = undefined;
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
              if (payload.docs && Array.isArray(payload.docs)) {
                streamedDocs = payload.docs;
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

      // Finalize message with model name, citations, and docs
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
                        docs: streamedDocs || m.docs,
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
      <div className="flex flex-col h-full w-full min-h-0 overflow-hidden bg-background">
        {/* ── Slide-Out History Sheet (Drawer) ── */}
        <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
          <SheetContent side="left" className="w-80 sm:w-96 p-0 flex flex-col h-full bg-card border-r border-border">
            <div className="p-3.5 border-b border-border/70 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-[13px] text-foreground">
                <History className="h-4 w-4 text-primary" />
                <span>Conversations History</span>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  startNewChat();
                  setHistoryOpen(false);
                }}
                className="h-7 px-2.5 text-[11px] gap-1 shadow-none"
              >
                <Plus className="h-3 w-3" /> New Chat
              </Button>
            </div>

            {/* Search past conversations */}
            <div className="p-3 border-b border-border/50">
              <div className="relative">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search past conversations..."
                  className="w-full pl-8 pr-3 py-1.5 text-[12px] rounded-lg bg-background border border-border/80 text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
                />
              </div>
            </div>

            {/* Past Sessions List */}
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {filteredSessions.length === 0 ? (
                <div className="py-16 text-center text-[12px] text-muted-foreground">
                  {historySearch ? "No conversations match your search." : "No saved conversations yet."}
                </div>
              ) : (
                filteredSessions.map((s) => {
                  const isActive = s.id === activeSessionId;
                  const mConf = MODES.find((m) => m.id === s.mode) || MODES[0];
                  const Icon = mConf.icon;
                  return (
                    <div
                      key={s.id}
                      onClick={() => selectSession(s)}
                      className={cn(
                        "group flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-[12px] cursor-pointer transition-colors",
                        isActive
                          ? "bg-accent text-accent-foreground font-semibold"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={cn("p-1 rounded-md border shrink-0", mConf.bgColor)}>
                          <Icon className={cn("h-3 w-3", mConf.color)} />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="truncate max-w-[190px] sm:max-w-[220px] font-medium text-foreground leading-tight">
                            {s.title || "Untitled Chat"}
                          </span>
                          <span className="text-[10px] text-muted-foreground mt-0.5">
                            {new Date(s.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })} • {s.messages.length} msg
                          </span>
                        </div>
                      </div>
                      <button
                        onClick={(e) => deleteSession(s.id, e)}
                        className="opacity-0 group-hover:opacity-100 p-1.5 hover:text-destructive hover:bg-destructive/10 rounded-md transition-all"
                        title="Delete conversation"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="p-3 border-t border-border/70 bg-card/60">
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start gap-2 h-8 text-[11px] text-muted-foreground hover:text-foreground"
                onClick={() => {
                  navigate("/settings?tab=ai-usage");
                  setHistoryOpen(false);
                }}
              >
                <Database className="h-3.5 w-3.5 text-primary" />
                <span>AI Usage & Analytics</span>
              </Button>
            </div>
          </SheetContent>
        </Sheet>

        {/* ── Top Bar (Iconic Minimal Header with Share & Actions) ── */}
        <header className="h-11 shrink-0 px-3 sm:px-4 flex items-center justify-between border-b border-border/40 bg-background/50 select-none backdrop-blur-sm">
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setHistoryOpen(true)}
              className="h-8 px-2.5 gap-1.5 text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 rounded-xl"
              title="Open chat history"
            >
              <History className="h-3.5 w-3.5 text-primary" />
              <span>History</span>
              {sessions.length > 0 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted font-mono">
                  {sessions.length}
                </span>
              )}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={startNewChat}
              className="h-8 px-2.5 gap-1.5 text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 rounded-xl"
              title="Start a new chat"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Chat</span>
            </Button>
          </div>

          {/* Active Conversation Title */}
          {activeSession && (
            <div className="text-[12px] font-medium text-muted-foreground/80 truncate max-w-[200px] sm:max-w-md">
              {activeSession.title}
            </div>
          )}

          {/* Top Right Controls (Share, More, Reset) */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                if (navigator.clipboard) {
                  navigator.clipboard.writeText(window.location.href);
                  toast({ title: "Link copied", description: "Chat link copied to clipboard." });
                }
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors cursor-pointer"
              title="Share conversation"
            >
              <Upload className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Share</span>
            </button>

            {messages.length > 0 && (
              <button
                onClick={startNewChat}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 text-[12px] flex items-center gap-1 transition-colors"
                title="Start fresh conversation"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline text-[11px]">Reset</span>
              </button>
            )}

            <button
              onClick={() => navigate("/settings?tab=ai-usage")}
              className="p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
              title="More options"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* ── Main Chat Canvas Area (Input bar floats & overlaps over stream like /chat) ── */}
        <div className="relative flex-1 min-h-0 w-full overflow-hidden">
          {/* Conversational Stream (Scrolls smoothly underneath floating input) */}
          <div ref={scrollAreaRef} className="absolute inset-0 overflow-y-auto px-4 md:px-8 pt-5 pb-36">
          {messages.length === 0 ? (
            /* Welcoming Empty State */
            <div className="max-w-3xl mx-auto py-12 flex flex-col items-center text-center">
              <div className="h-12 w-12 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-500 to-amber-500 flex items-center justify-center text-white shadow-md mb-4">
                <Sparkles className="h-6 w-6" />
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                What can I help with today?
              </h1>
              <p className="text-[13px] text-muted-foreground max-w-md mt-1 mb-8">
                Using <span className="font-semibold text-foreground">{currentModeConfig.label}</span>. {currentModeConfig.description}.
              </p>

              {/* Mode quick selector chips */}
              <div className="flex flex-wrap items-center justify-center gap-2 mb-8 max-w-xl">
                {MODES.map((m) => {
                  const Icon = m.icon;
                  const isSelected = mode === m.id;
                  return (
                    <button
                      key={m.id}
                      onClick={() => setMode(m.id)}
                      className={cn(
                        "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-medium border transition-all cursor-pointer",
                        isSelected
                          ? "bg-primary text-primary-foreground border-primary shadow-xs"
                          : "bg-muted/30 hover:bg-muted/60 text-muted-foreground hover:text-foreground border-border/70"
                      )}
                    >
                      <Icon className={cn("h-3 w-3", isSelected ? "text-primary-foreground" : m.color)} />
                      <span>{m.shortLabel}</span>
                    </button>
                  );
                })}
              </div>

              {/* Preset Suggestions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full text-left">
                {PROMPT_SUGGESTIONS[mode]?.map((item, idx) => (
                  <button
                    key={idx}
                    onClick={() => handleSend(item.prompt)}
                    className="p-3.5 rounded-2xl border border-border/80 bg-card/60 hover:bg-muted/40 hover:border-border transition-all text-left flex flex-col justify-between group cursor-pointer"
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
            /* Message Thread (Iconic ChatGPT / Gemini Center Column) */
            <div className="max-w-3xl mx-auto space-y-7 pb-6">
                {messages.map((m) => {
                  const isUser = m.role === "user";
                  return (
                    <div
                      key={m.id}
                      className={cn("flex gap-3.5 text-[15px] leading-relaxed", isUser ? "justify-end" : "justify-start")}
                    >
                      {/* Assistant Avatar */}
                      {!isUser && (
                        <div className="h-7 w-7 rounded-full bg-gradient-to-tr from-blue-500/20 via-indigo-500/20 to-purple-500/20 border border-primary/25 text-primary flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                          <Sparkles className="h-3.5 w-3.5" />
                        </div>
                      )}

                      <div className={cn("flex flex-col min-w-0", isUser ? "items-end max-w-[85%] sm:max-w-[78%]" : "items-start w-full")}>
                        {/* Message Content (Vibrant Blue Pill for User from Screenshot) */}
                        <div
                          className={cn(
                            isUser
                              ? "rounded-3xl bg-[#1d4ed8] text-white px-5 py-2.5 text-[15px] leading-relaxed shadow-sm font-normal"
                              : "text-foreground w-full py-0.5"
                          )}
                        >
                          {/* Markdown Text (Clearly Visible) */}
                          {m.content && (
                            <ChatMessage content={m.content} isMine={isUser} />
                          )}
                          {!m.content && loading && !isUser && (
                            <div className="flex items-center gap-2 text-muted-foreground text-[13px] py-1">
                              <Sparkles className="h-4 w-4 animate-spin text-primary shrink-0" />
                              <span>
                                {mode === "image"
                                  ? "🎨 Rendering ultra-HD artwork with Imagen 3..."
                                  : mode === "video"
                                  ? "🎬 Composing cinematic scene with Veo 2..."
                                  : mode === "web"
                                  ? "🌐 Searching live web and synthesizing..."
                                  : mode === "policy"
                                  ? "📋 Querying company policies..."
                                  : "Generating response..."}
                              </span>
                            </div>
                          )}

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

                          {/* Image Generation Display — with skeleton shimmer while loading */}
                          {m.media && m.media.type === "image" && (
                            <div className="mt-3 max-w-xl rounded-2xl overflow-hidden border border-border/70 bg-card/60 shadow-md">
                              <div
                                className="relative group overflow-hidden cursor-pointer bg-black/30"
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
                                {/* Skeleton shimmer shown until image loads */}
                                <img
                                  src={m.media.url}
                                  alt={m.media.prompt || "Generated artwork"}
                                  className="w-full max-h-[520px] object-cover transition-transform duration-300 group-hover:scale-[1.01]"
                                  loading="lazy"
                                  onError={(e) => {
                                    // Try alt_url on error
                                    const altUrl = (m.media as any)?.alt_url;
                                    if (altUrl && (e.target as HTMLImageElement).src !== altUrl) {
                                      (e.target as HTMLImageElement).src = altUrl;
                                    }
                                  }}
                                  onLoadStart={(e) => {
                                    const el = e.target as HTMLImageElement;
                                    el.style.opacity = "0";
                                    el.parentElement?.classList.add("animate-pulse", "bg-muted/40");
                                  }}
                                  onLoad={(e) => {
                                    const el = e.target as HTMLImageElement;
                                    el.style.transition = "opacity 0.4s ease";
                                    el.style.opacity = "1";
                                    el.parentElement?.classList.remove("animate-pulse", "bg-muted/40");
                                  }}
                                  style={{ minHeight: "260px" }}
                                />
                                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                  <span className="bg-background/90 text-foreground border border-border px-3 py-1.5 rounded-full text-[12px] font-semibold flex items-center gap-1.5 shadow-md">
                                    <Maximize2 className="h-3.5 w-3.5" /> Full View
                                  </span>
                                </div>
                              </div>
                              <div className="p-3 flex items-center justify-between border-t border-border/60 text-[12px] text-muted-foreground bg-card/40">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-[11px] font-medium">{m.media.resolution || "1536x1536"}</span>
                                  <span className="px-1.5 py-0.5 rounded-md bg-pink-500/10 text-pink-500 text-[10px] font-semibold border border-pink-500/20">
                                    {(m.media as any).quality || "Ultra HD"}
                                  </span>
                                </div>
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
                                    className="inline-flex items-center gap-1.5 text-primary hover:underline font-medium cursor-pointer"
                                  >
                                    <Eye className="h-3.5 w-3.5" /> Full Preview
                                  </button>
                                  <a
                                    href={m.media.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    download="imagen3-artwork.png"
                                    className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground font-medium"
                                  >
                                    <Download className="h-3.5 w-3.5" /> Download Hi-Res
                                  </a>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Video Generation Display with Cinematic Quality Metadata */}
                          {m.media && m.media.type === "video" && (
                            <div className="mt-3 max-w-xl w-full">
                              <VideoPlayer
                                src={m.media.url}
                                fallbackUrls={m.media.fallback_urls || []}
                                poster={m.media.poster}
                                title={m.media.prompt ? `AI Video: ${m.media.prompt.slice(0, 32)}...` : undefined}
                                prompt={m.media.prompt}
                                autoPlay={false}
                                className="shadow-xl border border-white/10"
                              />

                              {/* Quality / Cinematic Metadata Row */}
                              <div className="mt-1.5 flex items-center gap-2 px-1 flex-wrap">
                                <span className="px-1.5 py-0.5 rounded-md bg-rose-500/10 text-rose-400 text-[10px] font-semibold border border-rose-500/20">
                                  🎬 {(m.media as any).quality || "Full HD 1080p"}
                                </span>
                                <span className="px-1.5 py-0.5 rounded-md bg-violet-500/10 text-violet-400 text-[10px] font-semibold border border-violet-500/20">
                                  ⚡ {(m.media as any).fps || "60"} FPS
                                </span>
                                <span className="px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground text-[10px] font-medium border border-border/60">
                                  {m.media.aspect_ratio || "16:9 Landscape"}
                                </span>
                                {m.media.duration && (
                                  <span className="text-[10px] text-muted-foreground ml-auto font-mono">
                                    ~{m.media.duration}s
                                  </span>
                                )}
                              </div>

                              {/* Prominently Visible Prompt / Motion Description */}
                              {(m.media.camera || m.media.prompt) && (
                                <div className="mt-2 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.08] text-[12.5px] text-muted-foreground leading-relaxed">
                                  <span className="font-semibold text-foreground">🎥 Director Prompt: </span>
                                  <span>{m.media.camera || m.media.prompt}</span>
                                </div>
                              )}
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
                        {!isUser && (m.content || m.media) && (
                          <div className="flex items-center gap-1.5 mt-2 text-muted-foreground text-[12px] px-1 opacity-80 hover:opacity-100 transition-opacity">
                            {/* Copy button */}
                            <button
                              onClick={() => handleCopy(m.content || m.media?.prompt || "", m.id)}
                              className="p-1.5 hover:text-foreground hover:bg-muted/60 rounded-lg transition-colors cursor-pointer"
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

                        {/* Doc Export & Saved to Files Bar */}
                        {!isUser && (
                          <>
                            {m.docs && m.docs.length > 0 && (
                              <div className="mt-2.5 flex flex-wrap gap-1.5 items-center">
                                {m.docs.map((d) => (
                                  <a
                                    key={d.format}
                                    href={d.url}
                                    download={d.file_name}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border/70 bg-muted/40 hover:bg-muted text-[11px] font-medium transition-colors text-muted-foreground hover:text-foreground"
                                  >
                                    <Download className="h-3 w-3" /> {d.format.toUpperCase()}
                                  </a>
                                ))}
                                <a href="/files" className="ml-2 text-[11px] text-teal-500 hover:text-teal-400 font-medium hover:underline flex items-center gap-1.5 transition-colors">
                                  <FolderOpen className="h-3.5 w-3.5" /> Saved to Files ✓
                                </a>
                              </div>
                            )}
                            
                            {/* For Images & Videos, just show the Saved link */}
                            {m.media && (!m.docs || m.docs.length === 0) && (
                              <div className="mt-2.5 flex items-center">
                                <a href="/files" className="inline-flex text-[11px] text-teal-500 hover:text-teal-400 font-medium hover:underline items-center gap-1.5 transition-colors">
                                  <FolderOpen className="h-3.5 w-3.5" /> Saved to Files ✓
                                </a>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Streaming / Generation loader (Iconic Sketching it out Dot-Matrix from screenshot) */}
                {loading && messages.length > 0 && messages[messages.length - 1].role === "user" && (
                  <div className="space-y-3 py-3 max-w-md">
                    <div className="text-[15px] font-medium text-foreground tracking-tight flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-blue-500 animate-ping" />
                      <span>Sketching it out</span>
                    </div>

                    {/* Animated Pulsing Dot Matrix */}
                    <div className="relative w-72 sm:w-80 h-40 rounded-2xl bg-black/60 border border-white/10 p-3.5 flex flex-col justify-between overflow-hidden shadow-2xl backdrop-blur-md">
                      <div className="grid grid-cols-12 gap-2">
                        {Array.from({ length: 60 }).map((_, i) => (
                          <div
                            key={i}
                            className={cn(
                              "h-1.5 w-1.5 rounded-full transition-all duration-700",
                              (i * 3 + (i % 7)) % 4 === 0
                                ? "bg-blue-400 animate-pulse shadow-[0_0_8px_rgba(96,165,250,0.8)]"
                                : "bg-blue-700/30"
                            )}
                            style={{ animationDelay: `${(i % 12) * 90}ms` }}
                          />
                        ))}
                      </div>
                      <div className="flex justify-center">
                        <div className="h-6 w-11 rounded-full bg-white/10 border border-white/10 flex items-center justify-center text-zinc-300 text-[11px] font-mono tracking-widest">
                          •••
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── Floating Overlapping Input Bar (Matches Chat UI & Modern ChatGPT) ── */}
          <div className="absolute bottom-0 inset-x-0 z-20 pointer-events-none pb-4 pt-10 px-4 bg-gradient-to-t from-background via-background/85 to-transparent">
            <div className="max-w-2xl mx-auto space-y-2 pointer-events-auto">
              {/* Pending Attachments Strip */}
              {pendingAttachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 px-3 py-1.5 rounded-2xl bg-muted/30 border border-border/50">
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

              {/* The Iconic Capsule from screenshot: + | Ask anything | Think | (↑) */}
              <div className="rounded-full bg-[#1e1e21] dark:bg-[#1b1b1e] border border-white/15 focus-within:border-white/30 shadow-xl transition-all px-3.5 py-1.5 flex items-center gap-2">
                {/* Plus (+) Button for Attachment / Tools */}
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
                  className="h-8 w-8 rounded-full hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                  title="Attach files or media"
                >
                  <Plus className="h-4 w-4" />
                </button>

                {/* Textarea with Ask anything placeholder */}
                <Textarea
                  ref={textareaRef}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask anything"
                  disabled={loading}
                  rows={1}
                  className="flex-1 bg-transparent border-0 text-[14.5px] text-white placeholder:text-zinc-500 focus-visible:ring-0 resize-none min-h-[36px] max-h-[160px] py-1.5 px-1 leading-snug shadow-none"
                />

                {/* Right controls: Think mode pill and Round Send Button (No Mic, exact screenshot match) */}
                <div className="flex items-center gap-2 shrink-0">
                  {/* Model Selector Pill */}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[12px] font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
                        title={`Selected AI Engine: ${currentModeConfig.label}`}
                      >
                        <currentModeConfig.icon className={cn("h-3.5 w-3.5", currentModeConfig.color)} />
                        <span>{currentModeConfig.shortLabel}</span>
                        <ChevronDown className="h-2.5 w-2.5 text-zinc-400" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56 p-1 bg-[#1e1e21] border-white/15 text-white">
                      {MODES.map((m) => (
                        <DropdownMenuItem
                          key={m.id}
                          onClick={() => setMode(m.id)}
                          className={cn(
                            "flex items-center gap-2 text-[12px] cursor-pointer hover:bg-white/10 text-zinc-200",
                            mode === m.id ? "font-semibold text-blue-400 bg-white/5" : ""
                          )}
                        >
                          <m.icon className={cn("h-3.5 w-3.5", m.color)} />
                          <span>{m.label}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {/* Circular Send / Stop Button */}
                  {loading ? (
                    <Button
                      onClick={handleStopGeneration}
                      size="icon"
                      className="h-8 w-8 rounded-full bg-[#1d4ed8] hover:bg-[#1e40af] text-white transition-all shadow-md cursor-pointer flex items-center justify-center shrink-0"
                      title="Stop generation"
                    >
                      <Square className="h-3 w-3 fill-current text-white" />
                    </Button>
                  ) : (
                    <Button
                      onClick={() => handleSend()}
                      disabled={!prompt.trim() && pendingAttachments.length === 0}
                      size="icon"
                      className={cn(
                        "h-8 w-8 rounded-full transition-all flex items-center justify-center shrink-0 cursor-pointer",
                        prompt.trim() || pendingAttachments.length > 0
                          ? "bg-[#1d4ed8] hover:bg-[#2563eb] text-white shadow-md hover:scale-105 active:scale-95"
                          : "bg-[#2f2f32] text-zinc-500 hover:text-zinc-300"
                      )}
                      title="Send message"
                    >
                      <ArrowUp className="h-4 w-4 stroke-[2.5]" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Sub-disclaimer */}
              <div className="text-[11px] text-muted-foreground/60 text-center select-none">
                Gemini can make mistakes. Verify important workplace details.
              </div>
            </div>
          </div>
        </div>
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

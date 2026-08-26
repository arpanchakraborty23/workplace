import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiList, apiCreate, buildQuery } from "@/lib/api";
import { AppLayout } from "@/components/AppLayout";
import { useAuth } from "@/contexts/AuthContext";
import { useLiveCall } from "@/contexts/LiveCallContext";
import { useDirectory, initials } from "@/hooks/use-workplace";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hash, Phone, Send, Video, Loader2 } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";

type Channel = Tables<"channels">;
type Message = Tables<"messages">;

export default function Chat() {
  const { user } = useAuth();
  const live = useLiveCall();
  const navigate = useNavigate();
  const { people, byId, loading } = useDirectory();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const selfId = user?.id;
  const selfName = user?.user_metadata?.full_name || user?.email || "You";

  // Everyone except the current user is a DM target.
  const peers = useMemo(() => people.filter((p) => p.user_id !== selfId), [people, selfId]);

  const loadChannels = async () => {
    const data = await apiList<Channel>("channels", buildQuery({ order: "name.asc" }));
    setChannels(data || []);
  };

  const loadMessages = async (channelId: string) => {
    const data = await apiList<Message>("messages", buildQuery({ eq__channel_id: channelId, order: "created_at.asc" }));
    setMessages(data || []);
  };

  useEffect(() => {
    loadChannels();
  }, []);

  // Seed an initial channel selection once the directory + channels are ready.
  useEffect(() => {
    if (loading || channels.length === 0 || activeId) return;
    const company = channels.find((c) => c.type === "company");
    if (company) {
      setActiveId(company.id);
      loadMessages(company.id);
    }
  }, [loading, channels, activeId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const openChannel = async (id: string) => {
    setActiveId(id);
    await loadMessages(id);
  };

  const getOrCreateDm = async (peerId: string, peerName: string): Promise<Channel> => {
    const dmId = `dm:${[selfId, peerId].sort().join(":")}`;
    const existing = await apiList<Channel>("channels", buildQuery({ eq__id: dmId }), true);
    if (existing) return existing;
    const channel: Channel = { id: dmId, project_id: null, name: peerName, type: "dm", created_at: new Date().toISOString() };
    await apiCreate("channels", channel);
    await apiCreate("channel_members", { channel_id: dmId, user_id: selfId });
    await apiCreate("channel_members", { channel_id: dmId, user_id: peerId });
    return channel;
  };

  const openDm = async (peerId: string) => {
    const peer = byId[peerId];
    const channel = await getOrCreateDm(peerId, peer?.full_name || "Contact");
    await loadChannels();
    setActiveId(channel.id);
    await loadMessages(channel.id);
  };

  const activeChannel = channels.find((c) => c.id === activeId);
  const activeTitle = activeChannel?.type === "dm" ? activeChannel.name : (activeChannel?.name || "");
  const activeKind = activeChannel?.type || "channel";

  const send = async () => {
    if (!activeId || !draft.trim() || !selfId) return;
    setSending(true);
    const text = draft.trim();
    await apiCreate("messages", { channel_id: activeId, sender_id: selfId, content: text, file_id: null });
    setDraft("");
    await loadMessages(activeId);
    setSending(false);
  };

  const startCall = async () => {
    if (!activeId || !selfId) return;
    // DM channel id format: dm:<sortedIds> — resolve peer for ringing
    const peerId = activeKind === "dm"
      ? activeId.replace(/^dm:/, "").split(":").find((id: string) => id !== selfId)
      : null;
    try {
      if (!peerId) throw new Error("no-peer");
      const h = await (await import("@/integrations/supabase/client")).supabase.auth.getSession();
      const authHeader = h.data.session ? { Authorization: `Bearer ${h.data.session.access_token}` } : {};
      // Trigger backend ringing — returns the shared room both sides join.
      // The call opens as a full-screen layer / mini-widget; you stay in chat.
      const r = await fetch(`${(import.meta.env.VITE_API_URL as string) || "http://localhost:8000"}/api/calls/direct`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader },
        body: JSON.stringify({ callee_ids: [peerId], title: `Call with ${activeTitle}` }),
      });
      if (!r.ok) throw new Error("ringing failed");
      const j = await r.json();
      await live.startCall(j.room);
      return;
    } catch {
      // Fallback: ephemeral room (no ringing)
      await live.startCall(`chat-${activeId.slice(-6)}`);
    }
  };

  return (
    <AppLayout>
      <div className="flex h-full">
        {/* Channel / DM list */}
        <aside className={`w-60 shrink-0 flex-col border-r border-border bg-card ${activeId ? "hidden md:flex" : "flex"}`}>
          <div className="px-3 h-11 flex items-center border-b border-border">
            <span className="text-[13px] font-medium">Chat</span>
          </div>
          <div className="flex-1 overflow-y-auto py-2">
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
                  <Hash className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{c.name}</span>
                  {c.type === "project" && <span className="ml-auto text-[10px] text-muted-foreground/60">proj</span>}
                </button>
              ))}
            </div>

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

        {/* Conversation */}
        <section className={`flex min-w-0 flex-1 flex-col ${activeId ? "flex" : "hidden md:flex"}`}>
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
            <div className="flex items-center gap-2 min-w-0">
              {activeKind === "dm" ? (
                <Avatar className="h-5 w-5">
                  <AvatarFallback className="text-[9px] leading-none bg-muted text-muted-foreground">{initials(activeTitle)}</AvatarFallback>
                </Avatar>
              ) : (
                <Hash className="h-4 w-4 text-muted-foreground" />
              )}
              <span className="truncate text-[13px] font-medium">{activeTitle || "Select a conversation"}</span>
            </div>
            <div className="flex items-center gap-1.5">
              {activeId && (
                <Button size="sm" variant="outline" className="h-7 gap-1.5 text-[11px]" onClick={startCall}>
                  <Phone className="h-3 w-3" /> Call
                </Button>
              )}
              <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-[11px]" onClick={() => navigate("/meetings")}>
                <Video className="h-3 w-3" /> New meeting
              </Button>
            </div>
          </div>

          {!activeId ? (
            <div className="flex flex-1 items-center justify-center text-[12px] text-muted-foreground">
              Pick a channel or person to start chatting.
            </div>
          ) : (
            <>
              <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
                {messages.length === 0 && (
                  <div className="pt-10 text-center text-[12px] text-muted-foreground">
                    No messages yet. Say hello to <span className="text-foreground">{activeTitle}</span>!
                  </div>
                )}
                {messages.map((m) => {
                  const mine = m.sender_id === selfId;
                  const sender = byId[m.sender_id];
                  return (
                    <div key={m.id} className={`flex gap-2.5 ${mine ? "justify-end" : ""}`}>
                      {!mine && (
                        <Avatar className="h-6 w-6 shrink-0">
                          <AvatarFallback className="text-[9px] leading-none bg-muted text-muted-foreground">
                            {initials(sender?.full_name || "U")}
                          </AvatarFallback>
                        </Avatar>
                      )}
                      <div className={`max-w-[70%] rounded-lg px-2.5 py-1.5 ${mine ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                        {!mine && <div className="mb-0.5 text-[10px] font-medium text-muted-foreground">{sender?.full_name || "Unknown"}</div>}
                        <div className="text-[12px] break-words whitespace-pre-wrap">{m.content}</div>
                      </div>
                      {mine && (
                        <Avatar className="h-6 w-6 shrink-0">
                          <AvatarFallback className="text-[9px] leading-none bg-primary/20 text-primary">{initials(selfName)}</AvatarFallback>
                        </Avatar>
                      )}
                    </div>
                  );
                })}
                <div ref={endRef} />
              </div>

              <div className="shrink-0 border-t border-border p-2.5">
                <div className="flex gap-2">
                  <Input
                    className="h-8 text-[12px]"
                    placeholder={`Message ${activeKind === "dm" ? activeTitle : "#" + activeTitle}`}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && send()}
                  />
                  <Button size="sm" className="h-8 gap-1.5 text-[12px]" onClick={send} disabled={sending || !draft.trim()}>
                    {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Send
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

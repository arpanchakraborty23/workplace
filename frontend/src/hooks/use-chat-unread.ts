import { useCallback, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";

export interface ChatOverviewRow {
  channel_id: string;
  unread_count: number;
  last_message_at: string | null;
  last_message_preview: string;
  last_sender_id: string | null;
}

const OVERVIEW_KEY = ["chat_overview"];

/** Strip file tags / markdown links down to a short human preview. */
export function previewText(raw: string | null | undefined): string {
  if (!raw) return "";
  let s = raw
    .replace(/\[File:\s*(.+?)(?:\s*\|\s*.+?)?\]/gi, "📎 $1")
    .replace(/\[(?:📄\s*)?(.+?)\]\(file:.+?\)/gi, "📎 $1")
    .replace(/[*_`>#-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > 60) s = `${s.slice(0, 60)}…`;
  return s;
}

export function useChatUnread() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: overview = [], isLoading } = useQuery<ChatOverviewRow[]>({
    queryKey: OVERVIEW_KEY,
    queryFn: async () => {
      try {
        return (await apiGet<ChatOverviewRow[]>("/api/chat/overview")) || [];
      } catch {
        return [];
      }
    },
    enabled: !!user?.id,
    refetchInterval: 7000,
    staleTime: 3000,
    placeholderData: (prev) => prev,
  });

  const byChannel = useMemo(() => {
    const map: Record<string, ChatOverviewRow> = {};
    for (const row of overview) map[row.channel_id] = row;
    return map;
  }, [overview]);

  const unreadOf = useCallback(
    (channelId: string) => byChannel[channelId]?.unread_count ?? 0,
    [byChannel]
  );

  const totalUnread = useMemo(
    () => overview.reduce((sum, r) => sum + (r.unread_count || 0), 0),
    [overview]
  );

  useEffect(() => {
    const base = "Markom Workplace";
    document.title = totalUnread > 0 ? `(${totalUnread > 99 ? "99+" : totalUnread}) ${base}` : base;
    return () => {
      document.title = base;
    };
  }, [totalUnread]);

  const markRead = useCallback(
    async (channelId: string) => {
      if (!channelId || !user?.id) return;
      // Optimistic clear so the badge disappears instantly
      queryClient.setQueryData<ChatOverviewRow[]>(OVERVIEW_KEY, (old = []) =>
        old.map((r) => (r.channel_id === channelId ? { ...r, unread_count: 0 } : r))
      );
      try {
        const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
        const token = localStorage.getItem("mk_token");
        await fetch(`${API}/api/chat/channels/${encodeURIComponent(channelId)}/read`, {
          method: "POST",
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        });
      } catch {
        // badge will correct itself on next poll
      } finally {
        queryClient.invalidateQueries({ queryKey: OVERVIEW_KEY });
      }
    },
    [queryClient, user?.id]
  );

  const markAllRead = useCallback(async () => {
    queryClient.setQueryData<ChatOverviewRow[]>(OVERVIEW_KEY, (old = []) =>
      old.map((r) => ({ ...r, unread_count: 0 }))
    );
    try {
      const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
      const token = localStorage.getItem("mk_token");
      await fetch(`${API}/api/chat/read-all`, {
        method: "POST",
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
    } catch {
      // ignore
    } finally {
      queryClient.invalidateQueries({ queryKey: OVERVIEW_KEY });
    }
  }, [queryClient]);

  return { overview, byChannel, unreadOf, totalUnread, markRead, markAllRead, loading: isLoading };
}

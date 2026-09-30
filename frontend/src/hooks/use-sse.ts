import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

/**
 * Opens a single SSE connection to the backend's /api/events stream and, on
 * every table-change event, invalidates the matching React Query cache key so
 * mounted `useQuery` hooks refetch only the affected table — no polling, no
 * repeated full-page reloads. Reconnects automatically on error/close.
 *
 * Mount once at the app root (inside QueryClientProvider).
 */
export function useSSE() {
  const queryClient = useQueryClient();

  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      es = new EventSource(`${API}/api/events`);
      es.onopen = () => {
        // connected
      };
      es.onmessage = (ev: MessageEvent) => {
        try {
          interface ChatItem {
            id: string;
            channel_id?: string;
            content?: string;
            sender_id?: string;
            created_at?: string;
            _source?: "stream" | "db";
            _status?: "pending" | "committed";
            [key: string]: unknown;
          }

          const msg = JSON.parse(ev.data) as {
            type?: string;
            table?: string;
            op?: string;
            id?: string;
            data?: {
              channel_id?: string;
              id?: string;
              status?: string;
              message?: ChatItem;
            };
          };
          if (msg.table === "messages") {
            const channelId = msg.data?.channel_id;
            if (channelId) {
              if (msg.op === "pending" && msg.data?.message) {
                // Instantly inject pending stream message into TanStack cache
                queryClient.setQueryData<ChatItem[]>(["messages", channelId], (old = []) => {
                  const exists = old.some((m) => m.id === msg.data?.message?.id);
                  if (exists) {
                    return old.map((m) => (m.id === msg.data?.message?.id ? { ...m, ...msg.data?.message } : m));
                  }
                  return [...old, { ...msg.data.message, _source: "stream", _status: "pending" }];
                });
                return;
              } else if (msg.op === "db_committed") {
                // Update status from "stream" to "db"
                queryClient.setQueryData<ChatItem[]>(["messages", channelId], (old = []) => {
                  return old.map((m) => (m.id === msg.id ? { ...m, _source: "db", _status: "committed" } : m));
                });
                return;
              }
            }
          }
          if (msg.table) {
            queryClient.invalidateQueries({ queryKey: [msg.table], exact: false });
          }
          if (msg.table === "messages" || msg.table === "channels" || msg.table === "chat_overview") {
            queryClient.invalidateQueries({ queryKey: ["chat_overview"] });
          }
        } catch {
          // malformed event — ignore
        }
      };
      es.onerror = () => {
        es?.close();
        // Backoff reconnect so we don't hammer the server while it's down.
        if (!closed && retryTimer === null) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            connect();
          }, 3000);
        }
      };
    };

    connect();

    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      es?.close();
    };
  }, [queryClient]);
}

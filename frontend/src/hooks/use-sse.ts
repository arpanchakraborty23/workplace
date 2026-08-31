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
          const msg = JSON.parse(ev.data) as {
            type?: string;
            table?: string;
          };
          if (msg.table) {
            queryClient.invalidateQueries({ queryKey: [msg.table], exact: false });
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

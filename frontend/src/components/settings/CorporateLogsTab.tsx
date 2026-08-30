import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { apiGet } from "@/lib/api";
import { Loader2, Activity, ShieldAlert } from "lucide-react";
import type { Tables } from "@/lib/db-types";

type AuditRow = Tables<"audit_logs">;

const ACTION_TONE: Record<string, string> = {
  create: "text-success",
  update: "text-info",
  delete: "text-destructive",
  check_in: "text-success",
  check_out: "text-warning",
};

function fmtWhen(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function CorporateLogsTab() {
  const { isAdmin } = useAuth();
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isAdmin) return;
    (async () => {
      try {
        const data = await apiGet<AuditRow[]>(`/api/admin/activity-logs?limit=200`);
        setLogs(data || []);
      } catch (e: any) {
        // fallback to generic audit read if admin endpoint unavailable
        try {
          const data = await apiGet<AuditRow[]>(`/api/audit-logs?limit=200`);
          setLogs(data || []);
        } catch {
          setLogs([]);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [isAdmin]);

  if (!isAdmin) return null;
  if (loading) return <div className="flex justify-center py-12"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  const refresh = async () => {
    setLoading(true);
    try {
      const data = await apiGet<AuditRow[]>(`/api/admin/activity-logs?limit=200`);
      setLogs(data || []);
    } catch (e: any) {
      setLogs([]);
    }
    setLoading(false);
  };

  return (
    <div className="px-4 md:px-6 py-4">
      <div className="flex items-center justify-between mb-1">
        <p className="text-[12px] text-muted-foreground font-medium">Corporate Activity Log</p>
        <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={refresh} disabled={loading}>
          {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />} Refresh
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground mb-3">
        Policy publishes, employee actions, and system events — newest first.
      </p>

      {logs.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <ShieldAlert className="h-6 w-6 text-muted-foreground/40 mb-2" />
          <p className="text-[12px] text-muted-foreground">No recorded activity yet.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">User</th>
                <th className="px-3 py-2 font-medium">Action</th>
                <th className="px-3 py-2 font-medium">Entity</th>
                <th className="px-3 py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                  <td className="px-3 py-1.5 whitespace-nowrap text-muted-foreground">{fmtWhen(l.created_at)}</td>
                  <td className="px-3 py-1.5">{l.user_name || l.user_email || l.user_id}</td>
                  <td className="px-3 py-1.5">
                    <span className={ACTION_TONE[l.action] || "text-muted-foreground"}>{l.action}</span>
                  </td>
                  <td className="px-3 py-1.5">
                    <Badge variant="outline" className="h-4 px-1 text-[9px]">{l.entity_type}</Badge>
                  </td>
                  <td className="px-3 py-1.5 text-muted-foreground max-w-[40ch] truncate">{l.details || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

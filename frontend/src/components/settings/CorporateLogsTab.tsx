import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { apiGet } from "@/lib/api";
import {
  Loader2,
  Activity,
  ShieldAlert,
  Search,
  Code2,
  Copy,
  Check,
  Calendar,
  User as UserIcon,
  Globe,
  Tag,
  FileJson,
} from "lucide-react";
import type { Tables } from "@/lib/db-types";

type AuditRow = Tables<"audit_logs">;

const ACTION_TONE: Record<string, { badge: string; text: string }> = {
  create: { badge: "bg-success/15 text-success border-success/20", text: "text-success" },
  update: { badge: "bg-info/15 text-info border-info/20", text: "text-info" },
  delete: { badge: "bg-destructive/15 text-destructive border-destructive/20", text: "text-destructive" },
  check_in: { badge: "bg-success/15 text-success border-success/20", text: "text-success" },
  check_out: { badge: "bg-warning/15 text-warning border-warning/20", text: "text-warning" },
};

function fmtWhen(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function parseJsonSafe(raw?: string | null): any {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getHumanReadableDetails(entityType: string, action: string, parsed: any): string {
  if (!parsed || typeof parsed !== "object") return "";
  
  const parts = [];
  
  if (parsed.file_name) parts.push(`File: ${parsed.file_name}`);
  else if (parsed.name) parts.push(`Name: ${parsed.name}`);
  else if (parsed.title) parts.push(`Title: ${parsed.title}`);
  else if (parsed.room_name) parts.push(`Room: ${parsed.room_name}`);
  else if (parsed.email) parts.push(`Email: ${parsed.email}`);
  
  if (parsed.status) parts.push(`Status: ${parsed.status}`);
  if (parsed.role) parts.push(`Role: ${parsed.role}`);

  if (parts.length > 0) return parts.join(" • ");

  const excludeKeys = ["id", "user_id", "created_at", "updated_at", "project_id", "task_id", "company_id"];
  const relevantKeys = Object.keys(parsed).filter(k => !excludeKeys.includes(k) && parsed[k] !== null && parsed[k] !== "");
  
  if (relevantKeys.length > 0) {
    return relevantKeys.slice(0, 3).map(k => {
      const cleanKey = k.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
      return `${cleanKey}: ${String(parsed[k]).slice(0, 40)}`;
    }).join(" • ");
  }

  return action === "delete" ? "Record deleted" : "Record updated";
}

export function CorporateLogsTab() {
  const { isAdmin } = useAuth();
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedLog, setSelectedLog] = useState<AuditRow | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    (async () => {
      try {
        const data = await apiGet<AuditRow[]>(`/api/admin/activity-logs?limit=200`);
        setLogs(data || []);
      } catch (e: any) {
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

  const filtered = useMemo(() => {
    if (!search.trim()) return logs;
    const q = search.toLowerCase();
    return logs.filter(
      (l) =>
        (l.action && l.action.toLowerCase().includes(q)) ||
        (l.entity_type && l.entity_type.toLowerCase().includes(q)) ||
        (l.user_name && l.user_name.toLowerCase().includes(q)) ||
        (l.user_email && l.user_email.toLowerCase().includes(q)) ||
        (l.details && l.details.toLowerCase().includes(q)) ||
        (l.entity_id && l.entity_id.toLowerCase().includes(q))
    );
  }, [logs, search]);

  const handleCopyJson = (content: string) => {
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!isAdmin) return null;
  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const selectedParsedJson = selectedLog ? parseJsonSafe(selectedLog.details) : null;
  const formattedJsonString = selectedParsedJson
    ? JSON.stringify(selectedParsedJson, null, 2)
    : selectedLog?.details || "{}";

  return (
    <div className="px-4 md:px-6 py-4 space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-0.5">
            <Activity className="h-4 w-4 text-primary" />
            <p className="text-[13px] font-semibold">Corporate Activity & Audit Logs</p>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Complete audit trail of system writes, policy changes, employee updates, and access records.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter logs..."
              className="h-7 w-48 sm:w-60 pl-8 text-[11px]"
            />
          </div>
          <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" onClick={refresh} disabled={loading}>
            {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />} Refresh
          </Button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center rounded-lg border border-border bg-card p-6">
          <ShieldAlert className="h-8 w-8 text-muted-foreground/40 mb-2" />
          <p className="text-[13px] font-medium text-foreground">No recorded activity found</p>
          <p className="text-[11px] text-muted-foreground">
            {search ? "No events matched your search query." : "System activity will be logged here automatically."}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-3 py-2.5 font-medium">Timestamp</th>
                  <th className="px-3 py-2.5 font-medium">User</th>
                  <th className="px-3 py-2.5 font-medium">Action</th>
                  <th className="px-3 py-2.5 font-medium">Entity</th>
                  <th className="px-3 py-2.5 font-medium">Details / Payload</th>
                  <th className="px-3 py-2.5 font-medium text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filtered.map((l) => {
                  const parsed = parseJsonSafe(l.details);
                  const tone = ACTION_TONE[l.action] || {
                    badge: "bg-muted text-muted-foreground border-border",
                    text: "text-muted-foreground",
                  };
                  return (
                    <tr
                      key={l.id}
                      onClick={() => setSelectedLog(l)}
                      className="cursor-pointer transition-colors hover:bg-muted/40"
                    >
                      <td className="px-3 py-2 whitespace-nowrap text-muted-foreground text-[11px] font-mono">
                        {fmtWhen(l.created_at)}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-foreground text-[12px]">
                          {l.user_name || l.user_email || "System User"}
                        </div>
                        {l.user_email && l.user_name && (
                          <div className="text-[10px] text-muted-foreground">{l.user_email}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${tone.badge}`}>
                          {l.action}
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-mono capitalize">
                          {l.entity_type}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground max-w-[280px]">
                        {parsed && typeof parsed === "object" ? (
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[11px] text-foreground/80">
                              {getHumanReadableDetails(l.entity_type, l.action, parsed)}
                            </span>
                          </div>
                        ) : (
                          <span className="truncate block text-[11px]">
                            {l.details || "—"}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 gap-1 px-2 text-[10px] text-primary hover:text-primary hover:bg-primary/10"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedLog(l);
                          }}
                        >
                          Inspect
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-border px-3 py-2 text-[11px] text-muted-foreground bg-muted/20">
            <span>Showing {filtered.length} of {logs.length} logged events</span>
            <span>Click any row to inspect full JSON payload</span>
          </div>
        </div>
      )}

      {/* JSON Viewer Dialog Modal */}
      <Dialog open={!!selectedLog} onOpenChange={(open) => !open && setSelectedLog(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col p-0 overflow-hidden">
          <DialogHeader className="px-5 pt-5 pb-3 border-b border-border bg-card">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Search className="h-4 w-4 text-primary" />
                <DialogTitle className="text-[14px]">Audit Log Inspector</DialogTitle>
              </div>
              {selectedLog && (
                <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${ACTION_TONE[selectedLog.action]?.badge || "bg-muted text-muted-foreground"}`}>
                  {selectedLog.action}
                </span>
              )}
            </div>
            <DialogDescription className="text-[11px] text-muted-foreground">
              Detailed payload and audit attributes captured for this event.
            </DialogDescription>
          </DialogHeader>

          {selectedLog && (
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Event Meta Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-lg border border-border bg-muted/30 p-2.5">
                  <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mb-1">
                    <Tag className="h-3 w-3" /> Entity Type
                  </div>
                  <div className="text-[12px] font-medium capitalize">{selectedLog.entity_type || "—"}</div>
                  {selectedLog.entity_id && (
                    <div className="text-[10px] font-mono text-muted-foreground truncate mt-0.5" title={selectedLog.entity_id}>
                      ID: {selectedLog.entity_id}
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-border bg-muted/30 p-2.5">
                  <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mb-1">
                    <UserIcon className="h-3 w-3" /> Initiated By
                  </div>
                  <div className="text-[12px] font-medium truncate">{selectedLog.user_name || "System"}</div>
                  <div className="text-[10px] text-muted-foreground truncate mt-0.5" title={selectedLog.user_email || selectedLog.user_id}>
                    {selectedLog.user_email || selectedLog.user_id}
                  </div>
                </div>

                <div className="rounded-lg border border-border bg-muted/30 p-2.5">
                  <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mb-1">
                    <Calendar className="h-3 w-3" /> Timestamp
                  </div>
                  <div className="text-[11px] font-mono font-medium">{fmtWhen(selectedLog.created_at)}</div>
                </div>

                <div className="rounded-lg border border-border bg-muted/30 p-2.5">
                  <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mb-1">
                    <Globe className="h-3 w-3" /> Source IP
                  </div>
                  <div className="text-[11px] font-mono font-medium">{selectedLog.ip_address || "127.0.0.1"}</div>
                </div>
              </div>

              {/* Human Readable Details Card */}
              {selectedParsedJson && typeof selectedParsedJson === "object" && (
                <div className="rounded-lg border border-border bg-card">
                  <div className="px-4 py-2.5 border-b border-border bg-muted/20">
                    <h3 className="text-[12px] font-medium">Record Details</h3>
                  </div>
                  <div className="p-4 grid gap-4 sm:grid-cols-2 text-[12px]">
                    {Object.entries(selectedParsedJson).map(([k, v]) => {
                      if (v === null || v === "") return null;
                      // Ignore raw UUIDs for relation fields (e.g. project_id, assigned_to) to keep it clean, unless it's the only info
                      if (k.endsWith("_id") && typeof v === "string" && v.length > 20) return null;
                      if (k === "id") return null;
                      
                      const cleanKey = k.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
                      return (
                        <div key={k} className="space-y-1">
                          <span className="text-[10px] text-muted-foreground uppercase tracking-wider">{cleanKey}</span>
                          <div className="font-medium break-words">
                            {typeof v === "object" ? JSON.stringify(v) : String(v)}
                          </div>
                        </div>
                      );
                    })}
                    {Object.keys(selectedParsedJson).length === 0 && (
                      <div className="text-muted-foreground italic col-span-2">No additional fields recorded.</div>
                    )}
                  </div>
                </div>
              )}

              {/* Formatted JSON Payload Card (Collapsible style or just below) */}
              <div className="rounded-lg border border-border bg-[#0d1117] text-[#e6edf3] overflow-hidden shadow-inner">
                <div className="flex items-center justify-between px-3 py-2 bg-[#161b22] border-b border-[#30363d] text-[11px]">
                  <div className="flex items-center gap-2">
                    <FileJson className="h-3.5 w-3.5 text-blue-400" />
                    <span className="font-mono text-slate-300">payload.json</span>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 gap-1.5 px-2 text-[11px] text-slate-300 hover:text-white hover:bg-slate-700/60"
                    onClick={() => handleCopyJson(formattedJsonString)}
                  >
                    {copied ? (
                      <>
                        <Check className="h-3 w-3 text-green-400" />
                        <span className="text-green-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy JSON</span>
                      </>
                    )}
                  </Button>
                </div>
                <div className="p-3 overflow-x-auto max-h-[350px]">
                  <pre className="font-mono text-[12px] leading-relaxed select-text whitespace-pre text-[#58a6ff]">
                    <code>{formattedJsonString}</code>
                  </pre>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

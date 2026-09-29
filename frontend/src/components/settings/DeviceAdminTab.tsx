import { useEffect, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import {
  fetchAllDevices, revokeDevice, mapsLink, coordsLabel,
  type DeviceSession,
} from "@/lib/device";
import { getTeamPresence, type Presence } from "@/lib/presence";
import { PresenceDot } from "@/components/PresenceDot";
import { Loader2, Search, MonitorSmartphone, MapPin, Ban } from "lucide-react";

function ago(iso?: string | null): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "—";
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Manager/HR oversight: every employee's devices + last known location + live status. */
export function DeviceAdminTab() {
  const { isAdmin } = useAuth();
  const [devices, setDevices] = useState<DeviceSession[]>([]);
  const [presence, setPresence] = useState<Record<string, Presence>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [revoking, setRevoking] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [devs, team] = await Promise.all([
        fetchAllDevices(),
        getTeamPresence().catch(() => [] as Presence[]),
      ]);
      setDevices(devs);
      const m: Record<string, Presence> = {};
      team.forEach((p) => { m[p.user_id] = p; });
      setPresence(m);
    } catch {
      setDevices([]);
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
    const iv = setInterval(() => void load(), 60000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return devices;
    return devices.filter((d) =>
      [d.user_name, d.user_email, d.device_name, d.location_label, d.ip_address]
        .filter(Boolean).join(" ").toLowerCase().includes(q)
    );
  }, [devices, search]);

  const onRevoke = async (d: DeviceSession) => {
    if (!isAdmin) return;
    setRevoking(d.device_id);
    try {
      await revokeDevice(d.device_id);
      toast({ title: "Device signed out", description: d.device_name || d.device_id });
      await load();
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Revoke failed", variant: "destructive" });
    }
    setRevoking(null);
  };

  if (loading) {
    return <div className="flex justify-center py-12"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;
  }

  return (
    <div className="px-4 md:px-6 py-4 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-0.5">
            <MonitorSmartphone className="h-4 w-4 text-primary" />
            <p className="text-[13px] font-semibold">Employee devices & locations</p>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Only devices whose owners opted into location sharing show a location. Statuses are live login states.
          </p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter devices…"
            className="h-7 w-48 sm:w-60 pl-8 text-[11px]" />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-12 text-center text-[12px] text-muted-foreground border border-border rounded-lg bg-card">
          No devices found.
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-3 py-2.5 font-medium">Employee</th>
                  <th className="px-3 py-2.5 font-medium">Device</th>
                  <th className="px-3 py-2.5 font-medium">Location</th>
                  <th className="px-3 py-2.5 font-medium">Last seen</th>
                  {isAdmin && <th className="px-3 py-2.5 font-medium text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filtered.map((d) => (
                  <tr key={d.id} className="hover:bg-muted/40">
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <PresenceDot status={presence[d.user_id]?.effective_status} size="xs" className="ring-0" />
                        <span className="font-medium text-foreground">{d.user_name || "—"}</span>
                      </div>
                      {d.user_email && <div className="text-[10px] text-muted-foreground pl-3.5">{d.user_email}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <div className="text-foreground">{d.device_name || "Unknown"}</div>
                      <div className="text-[10px] text-muted-foreground font-mono">{d.ip_address || "—"}</div>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground max-w-[220px]">
                      {d.location_label ? (
                        <span className="flex items-center gap-1 text-foreground">
                          <MapPin className="h-3 w-3 text-muted-foreground shrink-0" />
                          <span className="truncate">{d.location_label}</span>
                        </span>
                      ) : d.latitude != null && d.longitude != null ? (
                        <a href={mapsLink(d.latitude, d.longitude)} target="_blank" rel="noreferrer"
                          className="text-primary hover:underline font-mono text-[11px]">
                          {coordsLabel(d.latitude, d.longitude)}
                        </a>
                      ) : (
                        <span className="italic">off</span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-[11px] text-muted-foreground">
                      {ago(d.last_seen)}
                      {!d.is_active && <Badge variant="outline" className="ml-1.5 text-[9px] h-4 px-1">revoked</Badge>}
                    </td>
                    {isAdmin && (
                      <td className="px-3 py-2 text-right">
                        {d.is_active && (
                          <Button size="sm" variant="ghost" disabled={revoking === d.device_id}
                            onClick={() => onRevoke(d)}
                            className="h-6 gap-1 px-2 text-[10px] text-muted-foreground hover:text-destructive">
                            {revoking === d.device_id
                              ? <Loader2 className="h-3 w-3 animate-spin" />
                              : <><Ban className="h-3 w-3" /> Sign out</>}
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground bg-muted/20">
            Showing {filtered.length} of {devices.length} devices · auto-refreshes every minute
          </div>
        </div>
      )}
    </div>
  );
}

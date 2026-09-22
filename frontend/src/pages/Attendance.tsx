import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useAttendance } from "@/hooks/use-attendance";
import { useDirectory, fmtTime, todayISO } from "@/hooks/use-workplace";
import { PageShell, StatCard, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LogIn, LogOut, CalendarCheck, Clock, Home as HomeIcon, Download } from "lucide-react";
import type { Tables } from "@/lib/db-types";

type Row = Tables<"attendance">;

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
function authHeaders(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

const statusTone = (s: string): "success" | "warning" | "destructive" | "info" | "muted" =>
  s === "present"
    ? "success"
    : s === "late"
    ? "warning"
    : s === "early_leave" || s === "early-leave"
    ? "warning"
    : s === "absent"
    ? "destructive"
    : s === "half-day"
    ? "info"
    : "muted";

const statusLabel = (s: string): string =>
  s === "early_leave" || s === "early-leave"
    ? "Early Leave"
    : s === "half-day"
    ? "Half Day"
    : s.charAt(0).toUpperCase() + s.slice(1);

const hours = (r: Row) =>
  r.check_in && r.check_out
    ? (new Date(r.check_out).getTime() - new Date(r.check_in).getTime()) / 3600000
    : 0;

export default function Attendance() {
  const { user, isManager } = useAuth();
  const { today, checkIn, checkOut, todayOffInfo } = useAttendance();
  const { people, nameOf } = useDirectory();
  const [month, setMonth] = useState(() => todayISO().slice(0, 7));
  const [who, setWho] = useState<string>("me");
  const [mode, setMode] = useState("office");

  const range = useMemo(() => {
    const start = `${month}-01`;
    const [y, m] = month.split("-").map(Number);
    const ny = m === 12 ? y + 1 : y;
    const nm = m === 12 ? 1 : m + 1;
    return { start, end: `${ny}-${String(nm).padStart(2, "0")}-01` };
  }, [month]);

  const { data: allRows = [] } = useQuery<Row[]>({
    queryKey: ["attendance", who, today],
    queryFn: async () => {
      try {
        let url = `${API}/api/g/attendance?order=work_date.desc`;
        if (who === "me") url += `&user_id=${user!.id}`;
        else if (who !== "all") url += `&user_id=${who}`;
        const res = await fetch(url, { headers: authHeaders() });
        return res.ok ? ((await res.json()) as Row[]) : [];
      } catch {
        return [];
      }
    },
    enabled: !!user,
  });

  const rows = useMemo(
    () => allRows.filter((r) => r.work_date >= range.start && r.work_date < range.end),
    [allRows, range],
  );

  const stats = useMemo(() => {
    const present = rows.filter((r) => r.status === "present").length;
    const late = rows.filter((r) => r.status === "late").length;
    const early = rows.filter((r) => r.status === "early_leave" || r.status === "early-leave").length;
    const wfh = rows.filter((r) => r.work_mode === "remote").length;
    const total = rows.reduce((s, r) => s + hours(r), 0);
    return { present, late, early, wfh, total };
  }, [rows]);

  const exportCsv = () => {
    const head = "date,employee,check_in,check_out,status,mode,hours\n";
    const body = rows
      .map((r) => [r.work_date, nameOf(r.user_id), fmtTime(r.check_in), fmtTime(r.check_out), r.status, r.work_mode, hours(r).toFixed(2)].join(","))
      .join("\n");
    const url = URL.createObjectURL(new Blob([head + body], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `attendance-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <PageShell
      title="Attendance"
      actions={
        <div className="flex items-center gap-2">
          {todayOffInfo?.isOffDay && !today?.check_in ? (
            <div className="flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] font-medium text-amber-500">
              <CalendarCheck className="h-3.5 w-3.5" />
              Office Off Today ({todayOffInfo.holidayName})
            </div>
          ) : !today?.check_in ? (
            <>
              <Select value={mode} onValueChange={setMode}>
                <SelectTrigger className="h-7 w-[110px] text-[12px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="office">Office</SelectItem>
                  <SelectItem value="remote">Remote</SelectItem>
                  <SelectItem value="hybrid">Hybrid</SelectItem>
                </SelectContent>
              </Select>
              <Button size="sm" className="h-7 text-[12px] gap-1.5" onClick={() => checkIn(mode)}><LogIn className="h-3.5 w-3.5" /> Check in</Button>
            </>
          ) : !today.check_out ? (
            <Button size="sm" variant="outline" className="h-7 text-[12px] gap-1.5" onClick={checkOut}><LogOut className="h-3.5 w-3.5" /> Check out</Button>
          ) : today.status === "early_leave" || today.status === "early-leave" ? (
            <Chip tone="warning">Early leave • Done</Chip>
          ) : (
            <Chip tone="success">Day complete</Chip>
          )}
        </div>
      }
    >
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard label="Present days" value={stats.present} icon={CalendarCheck} tone="success" />
        <StatCard label="Late arrivals" value={stats.late} icon={Clock} tone="warning" />
        <StatCard label="Early leaves" value={stats.early} icon={Clock} tone="warning" />
        <StatCard label="Remote days" value={stats.wfh} icon={HomeIcon} tone="info" />
        <StatCard label="Total hours" value={stats.total.toFixed(1)} icon={Clock} />
      </div>

      <SectionCard
        title="Monthly log"
        action={
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="h-7 rounded border border-border bg-background px-2 text-[11px]"
            />
            {isManager && (
              <Select value={who} onValueChange={setWho}>
                <SelectTrigger className="h-7 w-[140px] text-[11px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="me">My attendance</SelectItem>
                  <SelectItem value="all">Whole team</SelectItem>
                  {people.map((p) => <SelectItem key={p.user_id} value={p.user_id}>{p.full_name || "Unnamed"}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <button onClick={exportCsv} className="text-[11px] text-primary hover:underline inline-flex items-center gap-1">
              <Download className="h-3 w-3" /> CSV
            </button>
          </div>
        }
      >
        {rows.length === 0 ? (
          <EmptyState text="No attendance records for this month." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-[10px] uppercase text-muted-foreground border-b border-border">
                  <th className="text-left font-medium py-1.5">Date</th>
                  {who !== "me" && <th className="text-left font-medium">Employee</th>}
                  <th className="text-left font-medium">In</th>
                  <th className="text-left font-medium">Out</th>
                  <th className="text-left font-medium">Hours</th>
                  <th className="text-left font-medium">Mode</th>
                  <th className="text-left font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const isAuto = (r.notes || "").includes("Auto checkout");
                  return (
                  <tr key={r.id} className="border-b border-border/50 last:border-0">
                    <td className="py-1.5">{r.work_date}</td>
                    {who !== "me" && <td>{nameOf(r.user_id)}</td>}
                    <td>{fmtTime(r.check_in)}</td>
                    <td>
                      <span className="inline-flex items-center gap-1.5">
                        {fmtTime(r.check_out)}
                        {isAuto && <span className="text-[9px] font-semibold tracking-wide uppercase bg-warning/15 text-warning border border-warning/20 rounded px-1 py-0.5 leading-none">Auto 9 PM</span>}
                      </span>
                    </td>
                    <td>{hours(r) ? hours(r).toFixed(1) : "—"}</td>
                    <td className="capitalize text-muted-foreground">{r.work_mode}</td>
                    <td><Chip tone={statusTone(r.status)}>{statusLabel(r.status)}</Chip></td>
                  </tr>
                );})}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </PageShell>
  );
}

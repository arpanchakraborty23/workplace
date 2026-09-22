import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useAttendance } from "@/hooks/use-attendance";
import { useDirectory, fmtTime, todayISO } from "@/hooks/use-workplace";
import { PageShell, StatCard, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { LogIn, LogOut, CalendarCheck, Clock, Home as HomeIcon, Download, CalendarDays, Ban } from "lucide-react";
import type { Tables } from "@/lib/db-types";
import { apiList, buildQuery } from "@/lib/api";

type Row = Tables<"attendance">;
type LeaveReq = Tables<"leave_requests">;

type DisplayRow = {
  id: string;
  type: "attendance" | "leave" | "absent";
  user_id: string;
  work_date: string;
  check_in?: string | null;
  check_out?: string | null;
  hours: number;
  work_mode: string;
  status: string;
  notes?: string | null;
};

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
function authHeaders(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

const statusTone = (s: string): "success" | "warning" | "destructive" | "info" | "muted" => {
  const sl = s.toLowerCase();
  if (sl === "present") return "success";
  if (sl === "late" || sl === "early_leave" || sl === "early-leave") return "warning";
  if (sl === "absent") return "destructive";
  if (sl === "half-day") return "info";
  if (sl === "leave" || sl === "wfh") return "info";
  return "muted";
};

const statusLabel = (s: string): string => {
  if (s === "early_leave" || s === "early-leave") return "Early Leave";
  if (s === "half-day") return "Half Day";
  if (s.toLowerCase() === "wfh") return "WFH";
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const hours = (r: Row) =>
  r.check_in && r.check_out
    ? (new Date(r.check_out).getTime() - new Date(r.check_in).getTime()) / 3600000
    : 0;

function getWeekLabel(dateStr: string) {
  const d = new Date(dateStr + "T00:00:00");
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(d.setDate(diff));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  
  const mFmt = (dt: Date) => dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${mFmt(monday)} - ${mFmt(sunday)}`;
}

export default function Attendance() {
  const { user, isManager } = useAuth();
  const { today, checkIn, checkOut, todayOffInfo } = useAttendance();
  const { people, nameOf } = useDirectory();
  const [month, setMonth] = useState(() => todayISO().slice(0, 7));
  const [who, setWho] = useState<string>("me");
  const [mode, setMode] = useState("office");
  const [viewTab, setViewTab] = useState<"daily" | "weekly">("daily");

  const range = useMemo(() => {
    const start = `${month}-01`;
    const [y, m] = month.split("-").map(Number);
    const ny = m === 12 ? y + 1 : y;
    const nm = m === 12 ? 1 : m + 1;
    return { start, end: `${ny}-${String(nm).padStart(2, "0")}-01` };
  }, [month]);

  // Fetch Attendance
  const { data: allRows = [] } = useQuery<Row[]>({
    queryKey: ["attendance", who, range.start],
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

  // Fetch Leaves to merge into attendance
  const { data: allLeaves = [] } = useQuery<LeaveReq[]>({
    queryKey: ["leave_requests", who, range.start],
    queryFn: async () => {
      try {
        const base: any = { eq__status: "approved" };
        if (who === "me") base.eq__user_id = user!.id;
        else if (who !== "all") base.eq__user_id = who;
        return apiList<LeaveReq>("leave_requests", buildQuery(base));
      } catch {
        return [];
      }
    },
    enabled: !!user,
  });

  // Combine and process rows
  const combined = useMemo(() => {
    const finalRows: DisplayRow[] = [];
    const attMap = new Set<string>();

    // 1. Add attendance records
    allRows.forEach((r) => {
      if (r.work_date >= range.start && r.work_date < range.end) {
        attMap.add(`${r.user_id}-${r.work_date}`);
        finalRows.push({
          id: r.id,
          type: "attendance",
          user_id: r.user_id,
          work_date: r.work_date,
          check_in: r.check_in,
          check_out: r.check_out,
          hours: hours(r),
          work_mode: r.work_mode,
          status: r.status,
          notes: r.notes,
        });
      }
    });

    // 2. Expand leaves into daily rows
    const leaveDays: DisplayRow[] = [];
    allLeaves.forEach((lv) => {
      let curr = new Date((lv.from_date || "") + "T00:00:00");
      const end = new Date((lv.to_date || "") + "T00:00:00");
      while (curr <= end) {
        const dStr = curr.toISOString().split("T")[0];
        if (dStr >= range.start && dStr < range.end) {
          // Skip weekends
          if (curr.getDay() !== 0 && curr.getDay() !== 6) {
            leaveDays.push({
              id: `leave-${lv.id}-${dStr}`,
              type: "leave",
              user_id: lv.user_id,
              work_date: dStr,
              hours: 0,
              work_mode: lv.is_wfh ? "remote" : "out",
              status: lv.is_wfh ? "WFH" : "Leave",
            });
          }
        }
        curr.setDate(curr.getDate() + 1);
      }
    });

    // 3. Add leaves only if no attendance was recorded that day
    leaveDays.forEach((l) => {
      if (!attMap.has(`${l.user_id}-${l.work_date}`)) {
        attMap.add(`${l.user_id}-${l.work_date}`);
        finalRows.push(l);
      }
    });

    // 4. Fill in missing weekdays as "Absent" (only if looking at a single person)
    if (who !== "all" && user) {
      const targetUser = who === "me" ? user.id : who;
      const todayStr = todayISO();
      // Don't mark future days as absent
      const maxDate = range.end > todayStr ? todayStr : new Date(new Date(range.end).getTime() - 86400000).toISOString().split("T")[0];
      
      let curr = new Date(range.start + "T00:00:00");
      const max = new Date(maxDate + "T00:00:00");
      while (curr < max) { // < max because we shouldn't auto-mark today as absent until tomorrow
        const dStr = curr.toISOString().split("T")[0];
        if (curr.getDay() !== 0 && curr.getDay() !== 6) {
          if (!attMap.has(`${targetUser}-${dStr}`)) {
            finalRows.push({
              id: `absent-${targetUser}-${dStr}`,
              type: "absent",
              user_id: targetUser,
              work_date: dStr,
              hours: 0,
              work_mode: "—",
              status: "Absent",
            });
          }
        }
        curr.setDate(curr.getDate() + 1);
      }
    }

    // Sort descending by date
    finalRows.sort((a, b) => b.work_date.localeCompare(a.work_date));
    return finalRows;
  }, [allRows, allLeaves, range, who, user]);

  // Overall Stats
  const stats = useMemo(() => {
    const present = combined.filter((r) => r.type === "attendance" && r.status !== "absent").length;
    const late = combined.filter((r) => r.status === "late").length;
    const leaves = combined.filter((r) => r.type === "leave").length;
    const absents = combined.filter((r) => r.type === "absent" || r.status === "absent").length;
    const totalHours = combined.reduce((s, r) => s + r.hours, 0);
    return { present, late, leaves, absents, totalHours };
  }, [combined]);

  // Weekly Aggregation
  const weeklyStats = useMemo(() => {
    const weeks: Record<string, { daysWorked: number; hoursWorked: number; leaves: number; absents: number; sortKey: string }> = {};
    
    combined.forEach((r) => {
      const wLabel = getWeekLabel(r.work_date);
      if (!weeks[wLabel]) {
        // use Monday of that week as sort key
        const d = new Date(r.work_date + "T00:00:00");
        const day = d.getDay();
        const monday = new Date(d.setDate(d.getDate() - day + (day === 0 ? -6 : 1))).toISOString().split("T")[0];
        weeks[wLabel] = { daysWorked: 0, hoursWorked: 0, leaves: 0, absents: 0, sortKey: monday };
      }
      
      if (r.type === "attendance" && r.status !== "absent") {
        weeks[wLabel].daysWorked += 1;
        weeks[wLabel].hoursWorked += r.hours;
      } else if (r.type === "leave") {
        weeks[wLabel].leaves += 1;
      } else if (r.type === "absent" || r.status === "absent") {
        weeks[wLabel].absents += 1;
      }
    });
    
    return Object.entries(weeks).sort((a, b) => b[1].sortKey.localeCompare(a[1].sortKey));
  }, [combined]);

  const exportCsv = () => {
    const head = "date,employee,check_in,check_out,status,mode,hours\n";
    const body = combined
      .map((r) => [r.work_date, nameOf(r.user_id), r.check_in ? fmtTime(r.check_in) : "—", r.check_out ? fmtTime(r.check_out) : "—", r.status, r.work_mode, r.hours.toFixed(2)].join(","))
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
        <StatCard label="Days Worked" value={stats.present} icon={CalendarCheck} tone="success" />
        <StatCard label="Leaves / WFH" value={stats.leaves} icon={HomeIcon} tone="info" />
        <StatCard label="Absences" value={stats.absents} icon={Ban} tone="destructive" />
        <StatCard label="Late Arrivals" value={stats.late} icon={Clock} tone="warning" />
        <StatCard label="Total Hours" value={stats.totalHours.toFixed(1)} icon={Clock} />
      </div>

      <Tabs value={viewTab} onValueChange={(v) => setViewTab(v as typeof viewTab)} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-card p-2 rounded-lg border border-border">
          <TabsList className="h-8">
            <TabsTrigger value="daily" className="text-[12px] h-6 px-4">Daily Log</TabsTrigger>
            <TabsTrigger value="weekly" className="text-[12px] h-6 px-4">Weekly Summary</TabsTrigger>
          </TabsList>

          <div className="flex items-center gap-2">
            <Select value={month} onValueChange={setMonth}>
              <SelectTrigger className="h-7 w-[140px] text-[11px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Array.from({ length: 12 }).map((_, i) => {
                  const d = new Date();
                  d.setDate(1);
                  d.setMonth(d.getMonth() - i);
                  const val = d.toISOString().slice(0, 7);
                  const lbl = d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
                  return <SelectItem key={val} value={val}>{lbl}</SelectItem>;
                })}
              </SelectContent>
            </Select>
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
        </div>

        <TabsContent value="weekly" className="m-0">
          <SectionCard title="Weekly Breakdown">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {weeklyStats.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState text="No records for this month." />
                </div>
              ) : (
                weeklyStats.map(([label, data]) => (
                  <div key={label} className="flex flex-col rounded-md border border-border bg-background overflow-hidden">
                    <div className="bg-muted/40 px-3 py-2 border-b border-border flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-foreground">{label}</span>
                      <span className="text-[11px] font-bold text-primary bg-primary/10 px-2 py-0.5 rounded-full">{data.hoursWorked.toFixed(1)} hrs</span>
                    </div>
                    <div className="p-3 grid grid-cols-2 gap-y-3 text-[12px]">
                      <div className="flex flex-col gap-1">
                        <span className="text-[10px] uppercase text-muted-foreground font-semibold">Days Worked</span>
                        <span className="flex items-center gap-1.5 text-foreground font-medium"><CalendarCheck className="h-3.5 w-3.5 text-green-500" /> {data.daysWorked}</span>
                      </div>
                      <div className="flex flex-col gap-1">
                        <span className="text-[10px] uppercase text-muted-foreground font-semibold">Leaves / WFH</span>
                        <span className="flex items-center gap-1.5 text-foreground font-medium"><CalendarDays className="h-3.5 w-3.5 text-blue-400" /> {data.leaves}</span>
                      </div>
                      <div className="flex flex-col gap-1">
                        <span className="text-[10px] uppercase text-muted-foreground font-semibold">Absences</span>
                        <span className="flex items-center gap-1.5 text-foreground font-medium"><Ban className="h-3.5 w-3.5 text-red-400" /> {data.absents}</span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="daily" className="m-0">
          <SectionCard title="Monthly Daily Log">
            {combined.length === 0 ? (
              <EmptyState text="No attendance or leave records for this month." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="text-[10px] uppercase text-muted-foreground border-b border-border">
                      <th className="text-left font-medium py-1.5 px-2">Date</th>
                      {who !== "me" && <th className="text-left font-medium px-2">Employee</th>}
                      <th className="text-left font-medium px-2">In</th>
                      <th className="text-left font-medium px-2">Out</th>
                      <th className="text-right font-medium px-2">Hours</th>
                      <th className="text-left font-medium px-2">Mode</th>
                      <th className="text-left font-medium px-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {combined.map((r) => {
                      const isAuto = (r.notes || "").includes("Auto checkout");
                      return (
                      <tr key={r.id} className={`border-b border-border/40 last:border-0 hover:bg-muted/40 transition-colors ${r.type === "absent" ? "opacity-75" : ""}`}>
                        <td className="py-1.5 px-2 whitespace-nowrap">{r.work_date}</td>
                        {who !== "me" && <td className="py-1.5 px-2 max-w-[120px] truncate" title={nameOf(r.user_id)}>{nameOf(r.user_id)}</td>}
                        
                        <td className="py-1.5 px-2 text-muted-foreground">{r.check_in ? fmtTime(r.check_in) : "—"}</td>
                        <td className="py-1.5 px-2">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="text-muted-foreground">{r.check_out ? fmtTime(r.check_out) : "—"}</span>
                            {isAuto && <span className="text-[9px] font-semibold tracking-wide uppercase bg-warning/15 text-warning border border-warning/20 rounded px-1 py-0.5 leading-none">Auto</span>}
                          </span>
                        </td>
                        
                        <td className="py-1.5 px-2 text-right font-mono">
                          {r.hours > 0 ? (
                            <>
                              {r.hours.toFixed(1)}<span className="text-[10px] text-muted-foreground ml-0.5">h</span>
                            </>
                          ) : "—"}
                        </td>
                        <td className="py-1.5 px-2 capitalize text-muted-foreground">{r.work_mode}</td>
                        <td className="py-1.5 px-2"><Chip tone={statusTone(r.status)}>{statusLabel(r.status)}</Chip></td>
                      </tr>
                    );})}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}

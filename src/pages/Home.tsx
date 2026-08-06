import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useAttendance } from "@/hooks/use-attendance";
import { useDirectory, todayISO, fmtTime, TASK_STATUS_LABELS } from "@/hooks/use-workplace";
import { PageShell, StatCard, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import {
  CheckSquare,
  Clock,
  CalendarDays,
  Users,
  Video,
  FileText,
  LogIn,
  LogOut,
  Plus,
} from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";

export default function Home() {
  const { user, profile, isManager } = useAuth();
  const { today, checkIn, checkOut } = useAttendance();
  const { nameOf } = useDirectory();

  const [tasks, setTasks] = useState<Tables<"tasks">[]>([]);
  const [meetings, setMeetings] = useState<Tables<"meetings">[]>([]);
  const [pending, setPending] = useState<Tables<"leave_requests">[]>([]);
  const [balances, setBalances] = useState<Tables<"leave_balances">[]>([]);
  const [presentToday, setPresentToday] = useState(0);
  const [projects, setProjects] = useState<Tables<"projects">[]>([]);

  useEffect(() => {
    if (!user) return;
    const load = async () => {
      const [t, m, p, b, a, pr] = await Promise.all([
        supabase.from("tasks").select("*").eq("assigned_to", user.id).neq("status", "done").order("due_date"),
        supabase.from("meetings").select("*").gte("scheduled_at", new Date().toISOString()).order("scheduled_at").limit(5),
        supabase.from("leave_requests").select("*").eq("status", "pending"),
        supabase.from("leave_balances").select("*").eq("user_id", user.id),
        supabase.from("attendance").select("id").eq("work_date", todayISO()),
        supabase.from("projects").select("*").eq("status", "active"),
      ]);
      setTasks(t.data || []);
      setMeetings(m.data || []);
      setPending(p.data || []);
      setBalances(b.data || []);
      setPresentToday((a.data || []).length);
      setProjects(pr.data || []);
    };
    load();
  }, [user]);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 12) return "Good morning";
    if (h < 17) return "Good afternoon";
    return "Good evening";
  }, []);

  const dueToday = tasks.filter((t) => t.due_date && t.due_date <= todayISO()).length;
  const leaveLeft = balances.reduce((s, b) => s + (Number(b.total) - Number(b.used)), 0);

  return (
    <PageShell title="Home">
      <div>
        <h2 className="text-[18px] font-medium">
          {greeting}, {profile?.full_name?.split(" ")[0] || "there"}
        </h2>
        <p className="text-[12px] text-muted-foreground">Here's what's happening in your workplace today.</p>
      </div>

      {/* Quick actions */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
        {today?.check_in && !today?.check_out ? (
          <Button size="sm" variant="outline" className="h-9 text-[12px] gap-1.5" onClick={checkOut}>
            <LogOut className="h-3.5 w-3.5" /> Check Out
          </Button>
        ) : today?.check_out ? (
          <Button size="sm" variant="outline" className="h-9 text-[12px] gap-1.5" disabled>
            <Clock className="h-3.5 w-3.5" /> Day complete
          </Button>
        ) : (
          <Button size="sm" className="h-9 text-[12px] gap-1.5" onClick={() => checkIn("office")}>
            <LogIn className="h-3.5 w-3.5" /> Check In
          </Button>
        )}
        <Button asChild size="sm" variant="outline" className="h-9 text-[12px] gap-1.5">
          <Link to="/tasks"><Plus className="h-3.5 w-3.5" /> Log Task</Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-9 text-[12px] gap-1.5">
          <Link to="/leave"><CalendarDays className="h-3.5 w-3.5" /> Apply Leave</Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-9 text-[12px] gap-1.5">
          <Link to="/daily-log"><FileText className="h-3.5 w-3.5" /> Daily Log</Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-9 text-[12px] gap-1.5">
          <Link to="/meetings"><Video className="h-3.5 w-3.5" /> Start Meeting</Link>
        </Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Tasks Due Today" value={dueToday} hint={`${tasks.length} open in total`} icon={CheckSquare} tone="warning" />
        <StatCard
          label="Attendance"
          value={today?.check_in ? fmtTime(today.check_in) : "Not in"}
          hint={today?.check_out ? `Out ${fmtTime(today.check_out)}` : today?.status ? `Status: ${today.status}` : "Check in to start"}
          icon={Clock}
          tone={today?.check_in ? "success" : "muted" as "primary"}
        />
        <StatCard label="Leave Balance" value={leaveLeft} hint="days remaining" icon={CalendarDays} tone="info" />
        <StatCard
          label={isManager ? "Pending Approvals" : "Team Present"}
          value={isManager ? pending.length : presentToday}
          hint={isManager ? "awaiting your action" : "checked in today"}
          icon={Users}
          tone="primary"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard
          title="My Tasks"
          action={<Link to="/tasks" className="text-[11px] text-primary hover:underline">View all</Link>}
        >
          {tasks.length === 0 ? (
            <EmptyState text="No open tasks. Nice." />
          ) : (
            <div className="space-y-1.5">
              {tasks.slice(0, 6).map((t) => (
                <Link
                  key={t.id}
                  to="/tasks"
                  className="flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-muted"
                >
                  <div className="min-w-0">
                    <div className="text-[12px] truncate">{t.title}</div>
                    <div className="text-[10px] text-muted-foreground">
                      {TASK_STATUS_LABELS[t.status]} {t.due_date ? `· due ${t.due_date}` : ""}
                    </div>
                  </div>
                  <Chip tone={t.priority === "high" ? "destructive" : t.priority === "medium" ? "warning" : "muted"}>
                    {t.priority}
                  </Chip>
                </Link>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Upcoming Meetings"
          action={<Link to="/meetings" className="text-[11px] text-primary hover:underline">View all</Link>}
        >
          {meetings.length === 0 ? (
            <EmptyState text="Nothing scheduled." />
          ) : (
            <div className="space-y-1.5">
              {meetings.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-muted">
                  <div className="min-w-0">
                    <div className="text-[12px] truncate">{m.title}</div>
                    <div className="text-[10px] text-muted-foreground">
                      {new Date(m.scheduled_at).toLocaleString()} · {nameOf(m.created_by)}
                    </div>
                  </div>
                  {m.meeting_link && (
                    <a href={m.meeting_link} target="_blank" rel="noreferrer" className="text-[11px] text-primary hover:underline">
                      Join
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Active Projects"
          action={<Link to="/projects" className="text-[11px] text-primary hover:underline">View all</Link>}
        >
          {projects.length === 0 ? (
            <EmptyState text="No active projects yet." />
          ) : (
            <div className="space-y-1.5">
              {projects.slice(0, 6).map((p) => (
                <Link key={p.id} to={`/projects/${p.id}`} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-muted">
                  <span className="text-[12px] truncate">{p.name}</span>
                  <span className="text-[10px] text-muted-foreground">{p.client_name || "Internal"}</span>
                </Link>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title={isManager ? "Approvals Waiting" : "My Leave Requests"}
          action={<Link to="/approvals" className="text-[11px] text-primary hover:underline">Open inbox</Link>}
        >
          {pending.filter((r) => (isManager ? true : r.user_id === user?.id)).length === 0 ? (
            <EmptyState text="Nothing pending." />
          ) : (
            <div className="space-y-1.5">
              {pending
                .filter((r) => (isManager ? true : r.user_id === user?.id))
                .slice(0, 6)
                .map((r) => (
                  <div key={r.id} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-muted">
                    <span className="text-[12px] truncate">
                      {nameOf(r.user_id)} · {r.is_wfh ? "WFH" : "Leave"}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {r.from_date} → {r.to_date}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </SectionCard>
      </div>
    </PageShell>
  );
}

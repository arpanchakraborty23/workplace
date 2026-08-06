import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useDirectory, todayISO } from "@/hooks/use-workplace";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Log = Tables<"daily_logs">;

export default function DailyLogs() {
  const { user, isManager } = useAuth();
  const { nameOf } = useDirectory();
  const [projects, setProjects] = useState<Tables<"projects">[]>([]);
  const [logs, setLogs] = useState<Log[]>([]);
  const [teamLogs, setTeamLogs] = useState<Log[]>([]);
  const [form, setForm] = useState({ worked_on: "", blockers: "", plan_tomorrow: "", project_id: "none" });
  const [existingId, setExistingId] = useState<string | null>(null);

  const load = async () => {
    if (!user) return;
    const [p, l, t] = await Promise.all([
      supabase.from("projects").select("*").order("name"),
      supabase.from("daily_logs").select("*").eq("user_id", user.id).order("log_date", { ascending: false }).limit(30),
      supabase.from("daily_logs").select("*").neq("user_id", user.id).eq("log_date", todayISO()),
    ]);
    setProjects(p.data || []);
    setLogs(l.data || []);
    setTeamLogs(t.data || []);
    const todayLog = (l.data || []).find((x) => x.log_date === todayISO());
    if (todayLog) {
      setExistingId(todayLog.id);
      setForm({
        worked_on: todayLog.worked_on,
        blockers: todayLog.blockers,
        plan_tomorrow: todayLog.plan_tomorrow,
        project_id: todayLog.project_id || "none",
      });
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [user]);

  const save = async () => {
    if (!user) return;
    const payload = {
      user_id: user.id,
      log_date: todayISO(),
      worked_on: form.worked_on,
      blockers: form.blockers,
      plan_tomorrow: form.plan_tomorrow,
      project_id: form.project_id === "none" ? null : form.project_id,
    };
    const { error } = existingId
      ? await supabase.from("daily_logs").update(payload).eq("id", existingId)
      : await supabase.from("daily_logs").insert(payload);
    if (error) return toast.error(error.message);
    toast.success("Daily log saved");
    load();
  };

  const projectName = (id?: string | null) => projects.find((p) => p.id === id)?.name || "General";

  return (
    <PageShell title="Daily Logs">
      <SectionCard title={`Today · ${todayISO()}`} action={<Button size="sm" className="h-6 px-2 text-[11px]" onClick={save}>{existingId ? "Update" : "Save"}</Button>}>
        <div className="space-y-3">
          <div>
            <Label className="text-[11px]">Project</Label>
            <Select value={form.project_id} onValueChange={(v) => setForm({ ...form, project_id: v })}>
              <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">General</SelectItem>
                {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div><Label className="text-[11px]">What I worked on</Label>
            <Textarea rows={3} className="text-[12px]" value={form.worked_on} onChange={(e) => setForm({ ...form, worked_on: e.target.value })} /></div>
          <div><Label className="text-[11px]">Blockers</Label>
            <Textarea rows={2} className="text-[12px]" value={form.blockers} onChange={(e) => setForm({ ...form, blockers: e.target.value })} /></div>
          <div><Label className="text-[11px]">Plan for tomorrow</Label>
            <Textarea rows={2} className="text-[12px]" value={form.plan_tomorrow} onChange={(e) => setForm({ ...form, plan_tomorrow: e.target.value })} /></div>
        </div>
      </SectionCard>

      {isManager && (
        <SectionCard title="Team logs today">
          {teamLogs.length === 0 ? <EmptyState text="No team logs submitted today." /> : (
            <div className="space-y-2">
              {teamLogs.map((l) => (
                <div key={l.id} className="rounded border border-border p-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px]">{nameOf(l.user_id)}</span>
                    <Chip>{projectName(l.project_id)}</Chip>
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground whitespace-pre-wrap">{l.worked_on || "—"}</p>
                  {l.blockers && <p className="mt-1 text-[11px] text-destructive">Blocked: {l.blockers}</p>}
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      )}

      <SectionCard title="My history">
        {logs.length === 0 ? <EmptyState text="No logs yet." /> : (
          <div className="space-y-2">
            {logs.map((l) => (
              <div key={l.id} className="rounded border border-border p-2">
                <div className="flex items-center gap-2">
                  <span className="text-[12px]">{l.log_date}</span>
                  <Chip>{projectName(l.project_id)}</Chip>
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground whitespace-pre-wrap">{l.worked_on || "—"}</p>
                {l.blockers && <p className="mt-1 text-[11px] text-destructive">Blocked: {l.blockers}</p>}
                {l.plan_tomorrow && <p className="mt-1 text-[11px] text-muted-foreground">Next: {l.plan_tomorrow}</p>}
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </PageShell>
  );
}

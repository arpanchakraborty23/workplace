import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { todayISO } from "@/hooks/use-workplace";
import { PageShell, StatCard, KpiStrip, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Plus, Pencil, Trash2, Clock, AlertTriangle, NotebookPen, CalendarCheck2 } from "lucide-react";
import { format, subDays, parseISO, isValid } from "date-fns";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Log = Tables<"daily_logs">;
type Entry = Tables<"log_entries">;

interface DraftEntry {
  key: string;
  time: string;
  description: string;
  duration: string;
  files: File[];
}

const emptyEntry = (): DraftEntry => ({ key: Math.random().toString(36).slice(2), time: "", description: "", duration: "", files: [] });

function minutesOf(time: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

function fmtMinutes(total: number): string {
  if (total <= 0) return "0m";
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h${m > 0 ? ` ${m}m` : ""}` : `${m}m`;
}

function shortDate(d: string): string {
  const p = parseISO(d);
  return isValid(p) ? format(p, "MMM d") : d;
}

export default function Worksheet() {
  const { user } = useAuth();
  const [projects, setProjects] = useState<Tables<"projects">[]>([]);
  const [logs, setLogs] = useState<Log[]>([]);
  const [entriesByLog, setEntriesByLog] = useState<Record<string, Entry[]>>({});
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    log_date: todayISO(),
    project_id: "none",
    blockers: "",
    plan_tomorrow: "",
  });
  const [draftEntries, setDraftEntries] = useState<DraftEntry[]>([]);

  const load = async () => {
    if (!user) return;
    const [p, l, e] = await Promise.all([
      supabase.from("projects").select("*").order("name"),
      supabase.from("daily_logs").select("*").eq("user_id", user.id).order("log_date", { ascending: false }).limit(60),
      supabase.from("log_entries").select("*"),
    ]);
    setProjects(p.data || []);
    setLogs(l.data || []);
    const map: Record<string, Entry[]> = {};
    (e.data || []).forEach((ent) => {
      (map[ent.log_id] = map[ent.log_id] || []).push(ent);
    });
    Object.values(map).forEach((arr) => arr.sort((a, b) => a.time.localeCompare(b.time)));
    setEntriesByLog(map);
  };

    useEffect(() => { load(); /* eslint-disable-next-line */ }, [user]);

  const entriesFor = (id: string) => entriesByLog[id] || [];

  const todayEntries = useMemo(() => {
    const today = todayISO();
    return logs.filter((l) => l.log_date === today);
  }, [logs]);

  const timeToday = useMemo(() => {
    let mins = 0;
    todayEntries.forEach((l) => (entriesByLog[l.id] || []).forEach((e) => (mins += minutesOf(e.time))));
    return mins;
  }, [todayEntries, entriesByLog]);

  const logsLast7 = useMemo(() => {
    const cutoff = subDays(new Date(), 6);
    return logs.filter((l) => isValid(parseISO(l.log_date)) && parseISO(l.log_date) >= cutoff).length;
  }, [logs]);

  const blockersCount = useMemo(() => logs.filter((l) => l.blockers && l.blockers.trim()).length, [logs]);

  const projectName = (id?: string | null) => projects.find((p) => p.id === id)?.name || "General";

  const openNew = () => {
    setEditingId(null);
    setForm({ log_date: todayISO(), project_id: "none", blockers: "", plan_tomorrow: "" });
    setDraftEntries([emptyEntry()]);
    setOpen(true);
  };

  const openEdit = (l: Log) => {
    setEditingId(l.id);
    setForm({
      log_date: l.log_date,
      project_id: l.project_id || "none",
      blockers: l.blockers,
      plan_tomorrow: l.plan_tomorrow,
    });
    const existing = entriesFor(l.id);
    setDraftEntries(existing.length ? existing.map((e) => ({ key: e.id, time: e.time, description: e.description, duration: "", files: [] })) : [emptyEntry()]);
    setOpen(true);
  };

  const updateEntry = (key: string, patch: Partial<DraftEntry>) =>
    setDraftEntries((prev) => prev.map((e) => (e.key === key ? { ...e, ...patch } : e)));

  const save = async () => {
    if (!user) return;
    const valid = draftEntries.filter((e) => e.description.trim());
    if (valid.length === 0) return toast.error("Add at least one worked-on entry");
    if (valid.some((e) => !/^\d{1,2}:\d{2}$/.test(e.time))) return toast.error("Every entry needs a time (HH:mm)");

    const worked_on = valid.map((e) => `${e.time} ${e.description.trim()}`).join("\n");
    const parent: Partial<Log> = {
      user_id: user.id,
      log_date: form.log_date,
      project_id: form.project_id === "none" ? null : form.project_id,
      worked_on,
      blockers: form.blockers,
      plan_tomorrow: form.plan_tomorrow,
    };

    let logId = editingId ?? "";
    if (editingId) {
      const { error } = await supabase.from("daily_logs").update(parent).eq("id", editingId);
      if (error) return toast.error(error.message);
      logId = editingId;
    } else {
      logId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `log-${Date.now()}`;
      const { error } = await supabase.from("daily_logs").insert({ ...parent, id: logId } as Partial<Log>);
      if (error) return toast.error(error.message);
    }

    if (editingId) {
      const { error: delErr } = await supabase.from("log_entries").delete().eq("log_id", editingId);
      if (delErr) return toast.error(delErr.message);
    }
    for (const e of valid) {
      const { data: inserted, error: insErr } = await supabase.from("log_entries").insert({
        log_id: logId,
        time: e.time,
        description: e.description.trim(),
        duration: (e as any).duration?.trim() || null,
      } as any).select().single();
      if (insErr) return toast.error(insErr.message);
      // optional files per entry
      const files: File[] = (e as any).files || [];
      for (const f of files) {
        try {
          const fd = new FormData();
          fd.append("file", f);
          const token = localStorage.getItem("mk_token");
          const upRes = await fetch(`${(import.meta.env.VITE_API_URL as string) || "http://localhost:8000"}/api/storage/workplace-files/upload`, {
            method: "POST",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            body: fd,
          });
          const upJson: any = await upRes.json().catch(() => ({}));
          const path = upJson.path || upJson.fullPath || f.name;
          await supabase.from("workplace_files").insert({
            file_name: f.name,
            file_path: path,
            file_size: f.size,
            mime_type: f.type || "application/octet-stream",
            uploaded_by: user!.id,
            log_entry_id: (inserted as any)?.id || null,
            project_id: form.project_id === "none" ? null : form.project_id,
          } as any);
        } catch {}
      }
    }

    toast.success(editingId ? "Worksheet updated" : "Worksheet saved");
    setOpen(false);
    load();
  };

  const removeLog = async (l: Log) => {
    if (!confirm(`Delete worksheet entry for ${l.log_date}?`)) return;
    await supabase.from("log_entries").delete().eq("log_id", l.id);
    await supabase.from("daily_logs").delete().eq("id", l.id);
    toast.success("Entry deleted");
    load();
  };

  return (
    <PageShell
      title="Worksheet"
      actions={
        <Button size="sm" className="h-7 text-[12px] gap-1.5" onClick={openNew}>
          <Plus className="h-3.5 w-3.5" /> New Log
        </Button>
      }
    >
      <KpiStrip
        cells={[
          <StatCard key="today" label="Entries today" value={todayEntries.length} hint={todayEntries.length ? `${todayEntries.length} on ${shortDate(todayISO())}` : "No entries today yet"} icon={NotebookPen} />,
          <StatCard key="time" label="Time logged today" value={fmtMinutes(timeToday)} hint={timeToday ? "Across today's entries" : "Add an entry to log time"} icon={Clock} />,
          <StatCard key="week" label="Logs · last 7 days" value={logsLast7} hint="Worksheet entries this week" icon={CalendarCheck2} />,
          <StatCard key="blockers" label="Blockers flagged" value={blockersCount} hint="Across all worksheet entries" tone={blockersCount ? "destructive" : "success"} icon={AlertTriangle} />,
        ]}
      />

      <SectionCard title="My Logs" action={<span className="text-[11px] text-muted-foreground">{logs.length} entry(ies)</span>}>
        {logs.length === 0 ? (
          <EmptyState text="No worksheet entries yet. Start with 'New Log'." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[11px]">Date</TableHead>
                  <TableHead className="text-[11px]">Time(s)</TableHead>
                  <TableHead className="text-[11px]">Project</TableHead>
                  <TableHead className="text-[11px]">Worked on</TableHead>
                  <TableHead className="text-[11px]">Blockers</TableHead>
                  <TableHead className="text-[11px] w-16"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((l) => (
                  <TableRow key={l.id} className="cursor-pointer" onClick={() => openEdit(l)}>
                    <TableCell className="text-[11px] whitespace-nowrap">{shortDate(l.log_date)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex flex-wrap gap-1">
                        {entriesFor(l.id).length === 0 && <span className="text-[10px] text-muted-foreground">—</span>}
                        {entriesFor(l.id).map((e) => (
                          <Chip key={e.id}>{e.time}</Chip>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-[11px] whitespace-nowrap"><Chip tone="primary">{projectName(l.project_id)}</Chip></TableCell>
                    <TableCell className="text-[12px] max-w-[260px]">
                      <div className="space-y-0.5">
                        {entriesFor(l.id).map((e) => (
                          <div key={e.id} className="truncate text-[11px]">{e.description}</div>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-[11px] max-w-[140px] truncate">
                      {l.blockers ? <span className="text-destructive">{l.blockers}</span> : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="ghost" className="h-6 w-6 p-0" onClick={(e) => { e.stopPropagation(); openEdit(l); }} aria-label="Edit entry">
                          <Pencil className="h-3 w-3" />
                        </Button>
                        <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-destructive" onClick={(e) => { e.stopPropagation(); removeLog(l); }} aria-label="Delete entry">
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle className="text-[14px]">{editingId ? "Edit worksheet entry" : "New worksheet log"}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-[11px]">Date</Label>
                <Input type="date" className="h-8 text-[12px]" value={form.log_date} onChange={(e) => setForm({ ...form, log_date: e.target.value })} />
              </div>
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
            </div>

            <div>
              <Label className="text-[11px]">Entries</Label>
              <div className="mt-1 space-y-2">
                {draftEntries.map((e, i) => (
                  <div key={e.key} className="flex flex-col gap-1.5 rounded border border-border/60 p-2">
                    <div className="flex items-center gap-2">
                      <Input type="time" className="h-8 w-[92px] shrink-0 text-[12px]" value={e.time} onChange={(ev) => updateEntry(e.key, { time: ev.target.value })} aria-label={`Entry ${i + 1} time`} />
                      <Input className="h-8 text-[12px] flex-1" value={e.description} onChange={(ev) => updateEntry(e.key, { description: ev.target.value })} placeholder="What did you work on?" />
                      <Button size="sm" variant="ghost" className="h-8 w-8 shrink-0 p-0 text-muted-foreground" onClick={() => setDraftEntries((prev) => prev.filter((x) => x.key !== e.key))} aria-label="Remove entry">
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <div className="flex items-center gap-2">
                      <Input className="h-7 w-[110px] text-[11px]" placeholder="Duration e.g. 1h 30m" value={e.duration} onChange={(ev) => updateEntry(e.key, { duration: ev.target.value })} aria-label="Duration" />
                      <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                        <input type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx" className="hidden" onChange={(ev) => { const fs = Array.from(ev.target.files || []); if (fs.length) updateEntry(e.key, { files: [...(e.files || []), ...fs] }); ev.target.value = ""; }} />
                        <span className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-muted">📎 {e.files?.length ? `${e.files.length} file(s)` : "Attach (optional)"}</span>
                      </label>
                      {e.files?.length ? <span className="text-[10px] text-muted-foreground truncate">{e.files.map(f=>f.name).join(", ")}</span> : null}
                    </div>
                  </div>
                ))}
              </div>
              <Button size="sm" variant="outline" className="mt-2 h-7 text-[12px] gap-1" onClick={() => setDraftEntries((prev) => [...prev, emptyEntry()])}>
                <Plus className="h-3.5 w-3.5" /> Add entry
              </Button>
            </div>

            <div>
              <Label className="text-[11px]">Blockers</Label>
              <Input className="h-8 text-[12px]" value={form.blockers} onChange={(e) => setForm({ ...form, blockers: e.target.value })} placeholder="Anything blocking your work (optional)" />
            </div>
            <div>
              <Label className="text-[11px]">Plan for tomorrow</Label>
              <Textarea rows={2} className="text-[12px]" value={form.plan_tomorrow} onChange={(e) => setForm({ ...form, plan_tomorrow: e.target.value })} placeholder="What's next? (optional)" />
            </div>
          </div>
          <DialogFooter>
            <Button size="sm" className="h-8 text-[12px]" onClick={save}>{editingId ? "Update" : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
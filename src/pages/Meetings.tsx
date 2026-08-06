import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Video, Trash2 } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Meeting = Tables<"meetings">;

export default function Meetings() {
  const { user } = useAuth();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [projects, setProjects] = useState<Tables<"projects">[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    title: "",
    agenda: "",
    scheduled_at: new Date(Date.now() + 3600000).toISOString().slice(0, 16),
    duration_minutes: 30,
    meeting_link: "",
    project_id: "none",
  });

  const load = async () => {
    const [m, p] = await Promise.all([
      supabase.from("meetings").select("*").order("scheduled_at", { ascending: true }),
      supabase.from("projects").select("*").order("name"),
    ]);
    setMeetings(m.data || []);
    setProjects(p.data || []);
  };

  useEffect(() => { load(); }, []);

  const create = async () => {
    if (!user || !form.title.trim()) return;
    const { error } = await supabase.from("meetings").insert({
      title: form.title,
      agenda: form.agenda,
      scheduled_at: new Date(form.scheduled_at).toISOString(),
      duration_minutes: Number(form.duration_minutes),
      meeting_link: form.meeting_link,
      project_id: form.project_id === "none" ? null : form.project_id,
      created_by: user.id,
    });
    if (error) return toast.error(error.message);
    toast.success("Meeting scheduled");
    setOpen(false);
    load();
  };

  const remove = async (id: string) => {
    const { error } = await supabase.from("meetings").delete().eq("id", id);
    if (error) return toast.error(error.message);
    load();
  };

  const now = Date.now();
  const upcoming = meetings.filter((m) => new Date(m.scheduled_at).getTime() >= now);
  const past = meetings.filter((m) => new Date(m.scheduled_at).getTime() < now).reverse();
  const projectName = (id?: string | null) => projects.find((p) => p.id === id)?.name;

  const Row = ({ m }: { m: Meeting }) => (
    <div className="flex items-center justify-between gap-3 rounded px-2 py-2 hover:bg-muted">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-[12px] truncate">{m.title}</span>
          {m.project_id && <Chip>{projectName(m.project_id)}</Chip>}
        </div>
        <div className="text-[11px] text-muted-foreground">
          {new Date(m.scheduled_at).toLocaleString()} · {m.duration_minutes} min
        </div>
        {m.agenda && <div className="text-[11px] text-muted-foreground mt-0.5 line-clamp-1">{m.agenda}</div>}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {m.meeting_link && (
          <a href={m.meeting_link} target="_blank" rel="noreferrer" className="text-[11px] text-primary hover:underline inline-flex items-center gap-1">
            <Video className="h-3 w-3" /> Join
          </a>
        )}
        {m.created_by === user?.id && (
          <button onClick={() => remove(m.id)} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
        )}
      </div>
    </div>
  );

  return (
    <PageShell
      title="Meetings"
      actions={
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button size="sm" className="h-7 text-[12px] gap-1.5"><Plus className="h-3.5 w-3.5" /> Schedule</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle className="text-[14px]">Schedule meeting</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div><Label className="text-[11px]">Title</Label>
                <Input className="h-8 text-[12px]" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
              <div><Label className="text-[11px]">Agenda</Label>
                <Textarea rows={3} className="text-[12px]" value={form.agenda} onChange={(e) => setForm({ ...form, agenda: e.target.value })} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><Label className="text-[11px]">When</Label>
                  <Input type="datetime-local" className="h-8 text-[12px]" value={form.scheduled_at} onChange={(e) => setForm({ ...form, scheduled_at: e.target.value })} /></div>
                <div><Label className="text-[11px]">Duration (min)</Label>
                  <Input type="number" className="h-8 text-[12px]" value={form.duration_minutes} onChange={(e) => setForm({ ...form, duration_minutes: Number(e.target.value) })} /></div>
              </div>
              <div><Label className="text-[11px]">Meeting link</Label>
                <Input className="h-8 text-[12px]" placeholder="https://meet.markom.app/..." value={form.meeting_link} onChange={(e) => setForm({ ...form, meeting_link: e.target.value })} /></div>
              <div><Label className="text-[11px]">Project</Label>
                <Select value={form.project_id} onValueChange={(v) => setForm({ ...form, project_id: v })}>
                  <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select></div>
            </div>
            <DialogFooter><Button size="sm" className="h-8 text-[12px]" onClick={create}>Schedule</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      }
    >
      <SectionCard title="Upcoming">
        {upcoming.length === 0 ? <EmptyState text="No upcoming meetings." /> : <div className="space-y-1">{upcoming.map((m) => <Row key={m.id} m={m} />)}</div>}
      </SectionCard>
      <SectionCard title="Past">
        {past.length === 0 ? <EmptyState text="No past meetings." /> : <div className="space-y-1">{past.map((m) => <Row key={m.id} m={m} />)}</div>}
      </SectionCard>
    </PageShell>
  );
}

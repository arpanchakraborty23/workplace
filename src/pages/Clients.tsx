import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { PageShell, Chip, EmptyState, KpiStrip, StatCard } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Plus, Search, ArrowRight } from "lucide-react";
import { initials } from "@/hooks/use-workplace";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Client = Tables<"clients">;

export default function Clients() {
  const { isManager } = useAuth();
  const [clients, setClients] = useState<Client[]>([]);
  const [counts, setCounts] = useState<Record<string, { total: number; active: number }>>({});
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", contact_person: "", contact_email: "", industry: "" });

  const load = async () => {
    const [{ data: c }, { data: p }] = await Promise.all([
      supabase.from("clients").select("*").order("name", { ascending: true }),
      supabase.from("projects").select("client_id, status"),
    ]);
    setClients(c || []);
    const m: Record<string, { total: number; active: number }> = {};
    (p || []).forEach((row) => {
      if (!row.client_id) return;
      m[row.client_id] = m[row.client_id] || { total: 0, active: 0 };
      m[row.client_id].total += 1;
      if (row.status === "active") m[row.client_id].active += 1;
    });
    setCounts(m);
  };

  useEffect(() => { load(); }, []);

  const create = async () => {
    if (!form.name.trim()) return;
    await supabase.from("clients").insert({
      name: form.name.trim(),
      contact_person: form.contact_person.trim() || null,
      contact_email: form.contact_email.trim() || null,
      industry: form.industry.trim() || null,
    });
    toast.success("Client added");
    setOpen(false);
    setForm({ name: "", contact_person: "", contact_email: "", industry: "" });
    load();
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clients.filter((c) =>
      !q
      || c.name.toLowerCase().includes(q)
      || (c.contact_person || "").toLowerCase().includes(q)
      || (c.contact_email || "").toLowerCase().includes(q)
      || (c.industry || "").toLowerCase().includes(q),
    );
  }, [clients, query]);

  const totalProjects = clients.reduce((s, c) => s + (counts[c.id]?.total || 0), 0);
  const activeProjects = clients.reduce((s, c) => s + (counts[c.id]?.active || 0), 0);
  const withWork = clients.filter((c) => (counts[c.id]?.total || 0) > 0).length;

  return (
    <PageShell
      title="Clients"
      actions={
        isManager && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" className="h-7 text-[12px] gap-1.5"><Plus className="h-3.5 w-3.5" /> New Client</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader><DialogTitle className="text-[14px]">Add client</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div>
                  <Label className="text-[11px]">Company name</Label>
                  <Input className="h-8 text-[12px]" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-[11px]">Contact person</Label>
                    <Input className="h-8 text-[12px]" value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} />
                  </div>
                  <div>
                    <Label className="text-[11px]">Contact email</Label>
                    <Input className="h-8 text-[12px]" value={form.contact_email} onChange={(e) => setForm({ ...form, contact_email: e.target.value })} />
                  </div>
                </div>
                <div>
                  <Label className="text-[11px]">Industry</Label>
                  <Input className="h-8 text-[12px]" value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} />
                </div>
              </div>
              <DialogFooter><Button size="sm" className="h-8 text-[12px]" onClick={create}>Add</Button></DialogFooter>
            </DialogContent>
          </Dialog>
        )
      }
    >
      <KpiStrip
        cells={[
          <StatCard key="clients" label="Clients" value={clients.length} hint={`${withWork} with active projects`} />,
          <StatCard key="projects" label="Projects" value={totalProjects} hint="across all clients" />,
          <StatCard key="active" label="Active projects" value={activeProjects} tone="success" hint="currently in flight" />,
          <StatCard key="contacts" label="Contacts" value={clients.filter((c) => c.contact_email).length} hint="with a contact email" />,
        ]}
      />

      <div className="overflow-hidden rounded-md border border-border bg-card">
        <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/30 px-3 h-9">
          <h2 className="text-[12px] font-medium">
            All clients
            <span className="ml-1.5 rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{filtered.length}</span>
          </h2>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search clients"
              className="h-6 w-48 pl-6 text-[11px]"
            />
          </div>
        </div>

        {clients.length === 0 ? (
          <div className="p-3"><EmptyState text="No clients yet." /></div>
        ) : filtered.length === 0 ? (
          <div className="p-3"><EmptyState text="No clients match your search." /></div>
        ) : (
          <div className="divide-y divide-border">
            {filtered.map((c) => (
              <Link
                key={c.id}
                to={`/clients/${c.id}`}
                className="group flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted/60"
              >
                <Avatar className="h-7 w-7 shrink-0 rounded-md ring-1 ring-border">
                  <AvatarFallback className="rounded-md bg-primary/10 text-[10px] font-medium text-primary">{initials(c.name)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium">{c.name}</span>
                    {c.industry && <Chip tone="info">{c.industry}</Chip>}
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    {c.contact_person || "No contact"}
                    {c.contact_email ? ` · ${c.contact_email}` : ""}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[13px] font-medium leading-tight">{counts[c.id]?.total || 0}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {counts[c.id]?.active ? `${counts[c.id].active} active` : "no projects"}
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </Link>
            ))}
          </div>
        )}
      </div>
    </PageShell>
  );
}

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { PageShell, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Plus, Building2 } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Client = Tables<"clients">;

export default function Clients() {
  const { isManager } = useAuth();
  const [clients, setClients] = useState<Client[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", contact_person: "", contact_email: "", industry: "" });

  const load = async () => {
    const [{ data: c }, { data: p }] = await Promise.all([
      supabase.from("clients").select("*").order("name", { ascending: true }),
      supabase.from("projects").select("client_id"),
    ]);
    setClients(c || []);
    const m: Record<string, number> = {};
    (p || []).forEach((row) => {
      if (row.client_id) m[row.client_id] = (m[row.client_id] || 0) + 1;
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
      {clients.length === 0 ? (
        <EmptyState text="No clients yet." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {clients.map((c) => (
            <Link key={c.id} to={`/clients/${c.id}`} className="rounded-md border border-border bg-card p-3 hover:border-primary transition-colors">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Building2 className="h-4 w-4 text-primary shrink-0" />
                  <span className="text-[13px] font-medium truncate">{c.name}</span>
                </div>
                {c.industry && <Chip tone="info">{c.industry}</Chip>}
              </div>
              <div className="mt-2 space-y-0.5 text-[11px] text-muted-foreground">
                <div className="truncate">{c.contact_person || "No contact"}{c.contact_email ? ` · ${c.contact_email}` : ""}</div>
              </div>
              <div className="mt-3 text-[10px] text-muted-foreground">{counts[c.id] || 0} projects</div>
            </Link>
          ))}
        </div>
      )}
    </PageShell>
  );
}

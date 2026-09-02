import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiList, apiCreate, apiDelete, buildQuery } from "@/lib/api";
import { useOptimisticDelete } from "@/hooks/use-optimistic-delete";
import { useOptimisticCreate } from "@/hooks/use-optimistic-create";
import { useAuth } from "@/contexts/AuthContext";
import { PageShell, Chip, EmptyState, KpiStrip, StatCard } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Plus, Search, ArrowRight, FolderKanban, Trash2 } from "lucide-react";
import { initials } from "@/hooks/use-workplace";
import type { Tables } from "@/lib/db-types";
import { toast } from "sonner";

type Client = Tables<"clients">;

export default function Clients() {
  const { isManager, isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", contact_person: "", contact_email: "", phone: "", industry: "", address: "", status: "active", notes: "", logo_url: "" });

  const { data: clients = [] } = useQuery<Client[]>({
    queryKey: ["clients"],
    queryFn: async () => {
      const c = await apiList<Client>("clients", buildQuery({ order: "name.asc" }));
      return c || [];
    },
  });

  const { data: allProjects = [] } = useQuery<Tables<"projects">[]>({
    queryKey: ["projects"],
    queryFn: async () => {
      return (await apiList<Tables<"projects">>("projects")) || [];
    },
  });

  const deleteMutation = useOptimisticDelete({
    queryKey: ["clients"],
    deleteFn: (id) => apiDelete("clients", `eq__id=${id}`),
  });

  const createMutation = useOptimisticCreate<Client>({
    queryKey: ["clients"],
    createFn: (data) => apiCreate("clients", data),
  });

  const counts = useMemo(() => {
    const m: Record<string, { total: number; active: number }> = {};
    allProjects.forEach((row) => {
      if (!row.client_id) return;
      m[row.client_id] = m[row.client_id] || { total: 0, active: 0 };
      m[row.client_id].total += 1;
      if (row.status === "active") m[row.client_id].active += 1;
    });
    return m;
  }, [allProjects]);

  const projectsByClient = useMemo(() => {
    const byClient: Record<string, { id: string; name: string; status: string }[]> = {};
    allProjects.forEach((row) => {
      if (!row.client_id) return;
      (byClient[row.client_id] = byClient[row.client_id] || []).push({ id: row.id, name: row.name, status: row.status });
    });
    return byClient;
  }, [allProjects]);

  const onLogoFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setForm((f) => ({ ...f, logo_url: String(reader.result) }));
    reader.readAsDataURL(file);
  };

  const create = async () => {
    if (!form.name.trim()) return;
    createMutation.mutate({
      name: form.name.trim(),
      contact_person: form.contact_person.trim() || null,
      contact_email: form.contact_email.trim() || null,
      phone: form.phone.trim() || null,
      industry: form.industry.trim() || null,
      address: form.address.trim() || null,
      status: form.status,
      notes: form.notes.trim() || null,
      logo_url: form.logo_url || null,
    });
    setOpen(false);
    setForm({ name: "", contact_person: "", contact_email: "", phone: "", industry: "", address: "", status: "active", notes: "", logo_url: "" });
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

  const deleteClient = (e: React.MouseEvent, c: Client) => {
    e.preventDefault();
    e.stopPropagation();
    const projectCount = counts[c.id]?.total || 0;
    const msg = projectCount > 0
      ? `Delete client "${c.name}" and its ${projectCount} project(s)? This cannot be undone.`
      : `Delete client "${c.name}"? This cannot be undone.`;
    if (!window.confirm(msg)) return;
    deleteMutation.mutate(c.id);
  };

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
                <div className="flex items-center gap-3">
                  <Avatar className="h-10 w-10 rounded-md ring-1 ring-border">
                    {form.logo_url ? (
                      <AvatarImage src={form.logo_url} alt="" className="object-cover" />
                    ) : (
                      <AvatarFallback className="rounded-md bg-primary/10 text-[12px] font-medium text-primary">{(form.name || "C").trim()[0]}</AvatarFallback>
                    )}
                  </Avatar>
                  <div className="flex-1">
                    <Label className="text-[11px]">Logo</Label>
                    <Input type="file" accept="image/*" className="h-8 text-[11px]" onChange={(e) => onLogoFile(e.target.files?.[0])} />
                  </div>
                </div>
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
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-[11px]">Phone</Label>
                    <Input className="h-8 text-[12px]" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                  </div>
                  <div>
                    <Label className="text-[11px]">Status</Label>
                    <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                      <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active" className="text-[12px]">Active</SelectItem>
                        <SelectItem value="prospect" className="text-[12px]">Prospect</SelectItem>
                        <SelectItem value="inactive" className="text-[12px]">Inactive</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-[11px]">Industry</Label>
                    <Input className="h-8 text-[12px]" value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} />
                  </div>
                  <div>
                    <Label className="text-[11px]">Address</Label>
                    <Input className="h-8 text-[12px]" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                  </div>
                </div>
                <div>
                  <Label className="text-[11px]">Notes</Label>
                  <Textarea rows={2} className="text-[12px]" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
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
                  {c.logo_url ? (
                    <AvatarImage src={c.logo_url} alt={c.name} className="object-cover" />
                  ) : (
                    <AvatarFallback className="rounded-md bg-primary/10 text-[10px] font-medium text-primary">{initials(c.name)}</AvatarFallback>
                  )}
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium">{c.name}</span>
                    {c.status === "active" && <Chip tone="success">{c.status}</Chip>}
                    {c.status === "prospect" && <Chip tone="info">{c.status}</Chip>}
                    {c.status === "inactive" && <Chip tone="muted">{c.status}</Chip>}
                    {c.industry && <Chip tone="muted">{c.industry}</Chip>}
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    {c.contact_person || "No contact"}
                    {c.contact_email ? ` Â· ${c.contact_email}` : ""}
                  </div>
                  {counts[c.id]?.total ? (
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      {(projectsByClient[c.id] || []).map((p) => (
                        <span
                          key={p.id}
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                            p.status === "active"
                              ? "bg-primary/10 text-primary"
                              : p.status === "on-hold"
                                ? "bg-warning/10 text-warning"
                                : "bg-muted text-muted-foreground"
                          }`}
                        >
                          <FolderKanban className="h-2.5 w-2.5" />
                          {p.name}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-1 text-[10px] text-muted-foreground">No projects yet.</div>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[13px] font-medium leading-tight">{counts[c.id]?.total || 0}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {counts[c.id]?.active ? `${counts[c.id].active} active` : "projects"}
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                {isAdmin && (
                  <button onClick={(e) => deleteClient(e, c)} className="shrink-0 p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors opacity-0 group-hover:opacity-100" title="Delete client">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </Link>
            ))}
          </div>
        )}
      </div>
    </PageShell>
  );
}

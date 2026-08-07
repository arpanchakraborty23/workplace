import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { PageShell, SectionCard, Chip, EmptyState } from "@/components/workplace/PageShell";
import { Button } from "@/components/ui/button";
import { Loader2, FolderKanban, Mail, Building2 } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";

type Client = Tables<"clients">;
type Project = Tables<"projects">;

const statusTone = (s: string): "success" | "warning" | "muted" =>
  s === "active" ? "success" : s === "on-hold" ? "warning" : "muted";

export default function ClientDetail() {
  const { id } = useParams<{ id: string }>();
  const [client, setClient] = useState<Client | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      if (!id) return;
      const [c, p] = await Promise.all([
        supabase.from("clients").select("*").eq("id", id).maybeSingle(),
        supabase.from("projects").select("*").eq("client_id", id).order("created_at", { ascending: false }),
      ]);
      setClient(c.data);
      setProjects(p.data || []);
      setLoading(false);
    };
    load();
  }, [id]);

  if (loading) return <PageShell title="Client"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></PageShell>;
  if (!client) return <PageShell title="Client"><EmptyState text="Client not found." /></PageShell>;

  return (
    <PageShell title={client.name}>
      <div className="rounded-md border border-border bg-card p-3">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-primary" />
          <span className="text-[13px] font-medium">{client.name}</span>
          {client.industry && <Chip tone="info">{client.industry}</Chip>}
        </div>
        <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">
          {client.contact_person && <div>{client.contact_person}</div>}
          {client.contact_email && (
            <a href={`mailto:${client.contact_email}`} className="inline-flex items-center gap-1 text-primary hover:underline">
              <Mail className="h-3 w-3" /> {client.contact_email}
            </a>
          )}
          {!client.contact_person && !client.contact_email && <div>No contact details.</div>}
        </div>
      </div>

      <SectionCard
        title={`Projects (${projects.length})`}
        action={<Link to="/projects" className="text-[11px] text-primary hover:underline">All projects</Link>}
      >
        {projects.length === 0 ? <EmptyState text="No projects linked to this client." /> : (
          <div className="space-y-1">
            {projects.map((p) => (
              <Link key={p.id} to={`/projects/${p.id}`} className="flex items-center justify-between gap-2 rounded px-2 py-2 hover:bg-muted">
                <div className="flex items-center gap-2 min-w-0">
                  <FolderKanban className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span className="text-[12px] truncate">{p.name}</span>
                </div>
                <Chip tone={statusTone(p.status)}>{p.status}</Chip>
              </Link>
            ))}
          </div>
        )}
      </SectionCard>
    </PageShell>
  );
}

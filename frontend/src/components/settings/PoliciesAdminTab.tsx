import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { apiGet, apiUpload, openSignedFile } from "@/lib/api";
import {
  Plus, Loader2, FileText, Trash2, Upload, Send, ScrollText, Pencil, Save, Eye,
  Sparkles, MessageSquare,
} from "lucide-react";
import type { Tables } from "@/lib/db-types";

type Policy = Tables<"policies">;

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

function useAdminPolicies() {
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [loading, setLoading] = useState(true);
  const load = async () => {
    try {
      const data = await apiGet<Policy[]>("/api/policies/admin");
      setPolicies(data || []);
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Failed to load policies", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);
  return { policies, setPolicies, load, loading };
}

function policyRequest(draft: Partial<Policy>) {
  return {
    title: draft.title || "",
    body: draft.body || "",
    file_name: draft.file_name ?? null,
    file_path: draft.file_path ?? null,
    file_size: draft.file_size ?? 0,
    published: Boolean(draft.published),
  };
}

export function PoliciesAdminTab() {
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const { policies, setPolicies, load, loading } = useAdminPolicies();
  const [editing, setEditing] = useState<Policy | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Partial<Policy>>({ title: "", body: "", published: false });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!isAdmin) return null;

  const startCreate = () => {
    setCreating(true);
    setEditing(null);
    setDraft({ title: "", body: "", published: false });
  };

  const startEdit = (p: Policy) => {
    setEditing(p);
    setCreating(false);
    setDraft({ ...p });
  };

  const cancel = () => {
    setCreating(false);
    setEditing(null);
    setDraft({ title: "", body: "", published: false });
  };

  const handleFile = async (file: File) => {
    const isDoc = /\.(pdf|docx|doc|txt|md)$/i.test(file.name);
    if (!isDoc && file.type !== "application/pdf") {
      toast({ title: "Invalid file", description: "Supported formats: PDF, Word (DOCX), Text (TXT, MD).", variant: "destructive" });
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      toast({ title: "File too large", description: "Document must be under 15 MB.", variant: "destructive" });
      return;
    }
    setUploading(true);
    try {
      const path = `policies/${Date.now()}-${file.name}`;
      await apiUpload("workplace-files", file, path);

      // Auto-extract text if text or markdown
      if (file.type.startsWith("text/") || /\.(txt|md)$/i.test(file.name)) {
        try {
          const text = await file.text();
          if (text && !draft.body) {
            setDraft((d) => ({ ...d, body: text, file_name: file.name, file_path: path, file_size: file.size }));
            setUploading(false);
            toast({ title: "Document uploaded", description: `${file.name} attached & text populated.` });
            return;
          }
        } catch {}
      }

      setDraft((d) => ({ ...d, file_name: file.name, file_path: path, file_size: file.size }));
      toast({ title: "Document uploaded", description: `${file.name} attached successfully.` });
    } catch (e: any) {
      toast({ title: "Upload failed", description: e?.message, variant: "destructive" });
    }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = "";
  };

  const save = async () => {
    if (!draft.title?.trim()) {
      toast({ title: "Title required", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const t = getTokenSafe();
      if (editing) {
        const res = await fetch(`${API}/api/policies/admin/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
          body: JSON.stringify(policyRequest(draft)),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Update failed");
        toast({ title: "Policy updated", description: draft.published ? "Published to Chat" : "Saved as draft" });
      } else {
        const res = await fetch(`${API}/api/policies/admin`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
          body: JSON.stringify(policyRequest(draft)),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Create failed");
        toast({ title: "Policy created", description: draft.published ? "Published to Chat" : "Saved as draft" });
      }
      cancel();
      await load();
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Save failed", variant: "destructive" });
    }
    setSaving(false);
  };

  const togglePublish = async (p: Policy) => {
    setSaving(true);
    try {
      const t = getTokenSafe();
      const res = await fetch(`${API}/api/policies/admin/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) },
        body: JSON.stringify({ ...policyRequest(p), published: !p.published }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Update failed");
      toast({ title: p.published ? "Unpublished" : "Published to Chat" });
      await load();
    } catch (e: any) {
      toast({ title: "Error", description: e?.message, variant: "destructive" });
    }
    setSaving(false);
  };

  const removePolicy = async (p: Policy) => {
    const confirmed = window.confirm(`Delete policy "${p.title}"? This cannot be undone.`);
    if (!confirmed) return;
    try {
      const t = getTokenSafe();
      const res = await fetch(`${API}/api/policies/admin/${p.id}`, {
        method: "DELETE",
        headers: t ? { Authorization: `Bearer ${t}` } : {},
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Delete failed");
      setPolicies((arr) => arr.filter((x) => x.id !== p.id));
      toast({ title: "Policy deleted" });
    } catch (e: any) {
      toast({ title: "Error", description: e?.message, variant: "destructive" });
    }
  };

  const openAttached = async (p: Policy) => {
    if (!p.file_path) return;
    try {
      await openSignedFile({ file_path: p.file_path, file_name: p.file_name || "policy.pdf" });
    } catch (e: any) {
      toast({ title: "Could not open file", description: e?.message, variant: "destructive" });
    }
  };

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="divide-y divide-border">
      <div className="px-4 md:px-6 py-4">
        <div className="flex items-center justify-between mb-1">
          <p className="text-[12px] text-muted-foreground font-medium">Corporate Polices</p>
          {!creating && !editing && (
            <Button size="sm" variant="outline" className="h-7 gap-1.5 text-[11px]" onClick={startCreate}>
              <Plus className="h-3.5 w-3.5" /> New policy
            </Button>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground mb-3">
          Publish HR, Attendance and other company policies here — they appear as read-only announcements in Chat for everyone.
        </p>

        {(creating || editing) && (
          <div className="space-y-3 rounded-md border border-border p-3 max-w-xl">
            <div className="space-y-1">
              <Label className="text-[12px]">Title</Label>
              <Input className="h-8 text-[13px]" value={draft.title || ""} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="e.g. HR Policy" />
            </div>
            <div className="space-y-1">
              <Label className="text-[12px]">Content</Label>
              <Textarea rows={5} className="text-[12px]" value={draft.body || ""} onChange={(e) => setDraft({ ...draft, body: e.target.value })} placeholder="Full policy text — shown to every employee in Chat." />
            </div>
            <div className="space-y-1">
              <Label className="text-[12px]">Attachment (optional PDF)</Label>
              <div className="flex items-center gap-2">
                <input ref={fileRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])} />
                <Button size="sm" variant="outline" className="h-7 gap-1.5 text-[11px]" onClick={() => fileRef.current?.click()} disabled={uploading}>
                  {uploading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />} Upload PDF
                </Button>
                {draft.file_name && (
                  <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                    <FileText className="h-3.5 w-3.5" />{draft.file_name}
                    <button className="text-destructive hover:underline" onClick={() => setDraft({ ...draft, file_name: null, file_path: null, file_size: 0 })}>remove</button>
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Switch checked={Boolean(draft.published)} onCheckedChange={(v) => setDraft({ ...draft, published: v })} className="scale-90" />
                <span className="text-[12px]">{draft.published ? "Published — visible to all in Chat" : "Draft — not yet visible"}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={cancel} disabled={saving}>Cancel</Button>
                <Button size="sm" className="h-7 gap-1.5 text-[11px]" onClick={save} disabled={saving}>
                  {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />} Save
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="px-4 md:px-6 py-4 space-y-1.5">
        <p className="text-[12px] text-muted-foreground font-medium mb-2">All policies &middot; {policies.length}</p>
        {policies.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">No policies yet. Create one to start publishing company announcements.</p>
        ) : (
          policies.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 rounded-md border border-border p-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <ScrollText className="h-4 w-4 shrink-0 text-primary" />
                <div className="min-w-0">
                  <p className="text-[13px] font-medium truncate">{p.title}</p>
                  <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mt-0.5">
                    <Badge variant={p.published ? "secondary" : "outline"} className="h-4 px-1 text-[9px]">
                      {p.published ? "Published" : "Draft"}
                    </Badge>
                    <span className="flex items-center gap-1 text-primary font-mono text-[9px]">
                      <Sparkles className="h-2.5 w-2.5" /> AI Channel
                    </span>
                    {p.file_name && <span className="flex items-center gap-0.5"><FileText className="h-3 w-3" />{p.file_name}</span>}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 gap-1 text-[10px] text-primary border-primary/30 hover:bg-primary/10"
                  onClick={() => navigate("/chat")}
                  title="Open Chat Channel for this policy"
                >
                  <MessageSquare className="h-3 w-3" /> AI Chat
                </Button>
                {p.published ? (
                  <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[10px]" onClick={() => togglePublish(p)} disabled={saving}>Unpublish</Button>
                ) : (
                  <Button size="sm" variant="ghost" className="h-6 gap-1 px-1.5 text-[10px] text-success" onClick={() => togglePublish(p)} disabled={saving}>
                    <Send className="h-2.5 w-2.5" /> Publish
                  </Button>
                )}
                {p.file_path && (
                  <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[10px]" onClick={() => openAttached(p)}>
                    <Eye className="h-3 w-3" /> View
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="h-6 w-6 p-0" onClick={() => startEdit(p)} title="Edit"><Pencil className="h-3 w-3" /></Button>
                <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive" onClick={() => removePolicy(p)} title="Delete"><Trash2 className="h-3 w-3" /></Button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function getTokenSafe(): string | null {
  return localStorage.getItem("mk_token");
}

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

export function warmBackend(): void {
  void fetch(`${API}/health`, { method: "GET", cache: "no-store" }).catch(() => undefined);
}

export function authHeaders(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export function getToken(): string | null {
  return localStorage.getItem("mk_token");
}

export function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  });
  const s = p.toString();
  return s ? `?${s}` : "";
}

export async function apiList<T = any>(table: string, query?: string): Promise<T[]>;
export async function apiList<T = any>(table: string, query: string | undefined, single: true): Promise<T | null>;
export async function apiList<T = any>(table: string, query = "", single = false): Promise<T[] | T | null> {
  const res = await fetch(`${API}/api/g/${table}${query}`, { headers: authHeaders() });
  if (!res.ok) return single ? null : [];
  const data = await res.json();
  const arr = Array.isArray(data) ? data : data ? [data] : [];
  if (single) return (arr[0] ?? null) as T;
  return arr as T[];
}

export async function apiGet<T = any>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: authHeaders() });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Request failed");
  return res.json();
}

export async function apiPut<T = any>(path: string, payload: any): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Request failed");
  return res.json();
}

export async function apiCreate(table: string, payload: any) {
  const res = await fetch(`${API}/api/g/${table}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.detail || `Create failed (${res.status})`);
  return json?.data ?? json;
}

export async function apiUpdate(table: string, query: string, payload: any) {
  const res = await fetch(`${API}/api/g/${table}?${query}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.detail || `Update failed (${res.status})`);
  return json?.data ?? json;
}

export async function apiDelete(table: string, query: string) {
  const res = await fetch(`${API}/api/g/${table}?${query}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.detail || `Delete failed (${res.status})`);
  return json?.data ?? json;
}

export async function apiUpload(bucket: string, file: File, path?: string) {
  const form = new FormData();
  form.append("file", file);
  if (path) form.append("path", path);
  const res = await fetch(`${API}/api/storage/${bucket}/upload`, {
    method: "POST",
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) throw new Error((await res.json()).detail || "Upload failed");
  return res.json();
}

export async function apiSignedUrl(bucket: string, path: string, expires = 60) {
  const token = localStorage.getItem("mk_token");
  const tokenParam = token ? `&token=${encodeURIComponent(token)}` : "";
  const res = await fetch(
    `${API}/api/storage/${bucket}/signed-url?path=${encodeURIComponent(path)}&expires=${expires}`,
    { headers: authHeaders() }
  );
  const fallback = `${API}/api/storage/${bucket}/content?path=${encodeURIComponent(path)}${tokenParam}`;
  if (!res.ok) {
    return { signedUrl: fallback, publicUrl: fallback, fallback: true };
  }
  const data = await res.json().catch(() => null);
  if (data?.signedUrl) {
    let signedUrl = data.signedUrl;
    if (signedUrl.startsWith("/api/storage/") || signedUrl.includes("/api/storage/")) {
      const glue = signedUrl.includes("?") ? "&" : "?";
      if (token && !signedUrl.includes("token=")) {
        signedUrl = `${signedUrl}${glue}token=${encodeURIComponent(token)}`;
      }
    }
    if (signedUrl.startsWith("/")) {
      signedUrl = `${API}${signedUrl}`;
    }
    return { ...data, signedUrl, publicUrl: signedUrl };
  }
  return { signedUrl: fallback, publicUrl: fallback, fallback: true };
}

export function getFileContentUrl(bucket: string, path: string): string {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://") || path.startsWith("blob:") || path.startsWith("data:")) {
    return path;
  }
  if (path.startsWith("/")) {
    return `${API}${path}`;
  }
  const token = localStorage.getItem("mk_token");
  const tokenParam = token ? `&token=${encodeURIComponent(token)}` : "";
  return `${API}/api/storage/${bucket}/content?path=${encodeURIComponent(path)}${tokenParam}`;
}

export async function apiFileBlob(bucket: string, path: string): Promise<Blob> {
  if (path.startsWith("blob:") || path.startsWith("data:")) {
    const res = await fetch(path);
    return res.blob();
  }
  if (path.startsWith("http://") || path.startsWith("https://")) {
    const res = await fetch(path);
    if (!res.ok) throw new Error("Failed to fetch file content");
    return res.blob();
  }
  if (path.startsWith("/")) {
    const res = await fetch(`${API}${path}`, { headers: authHeaders() });
    if (!res.ok) throw new Error("Failed to fetch file content");
    return res.blob();
  }
  const token = localStorage.getItem("mk_token");
  const tokenParam = token ? `&token=${encodeURIComponent(token)}` : "";
  const res = await fetch(
    `${API}/api/storage/${bucket}/content?path=${encodeURIComponent(path)}${tokenParam}`,
    { headers: authHeaders() }
  );
  if (!res.ok) throw new Error("Failed to fetch file content");
  return res.blob();
}

export async function apiFileContent(bucket: string, path: string, asText = false): Promise<string> {
  if (path.startsWith("http://") || path.startsWith("https://")) {
    const res = await fetch(path);
    if (!res.ok) throw new Error("Failed to fetch file content");
    return res.text();
  }
  if (path.startsWith("/")) {
    const res = await fetch(`${API}${path}`, { headers: authHeaders() });
    if (!res.ok) throw new Error("Failed to fetch file content");
    return res.text();
  }
  const token = localStorage.getItem("mk_token");
  const tokenParam = token ? `&token=${encodeURIComponent(token)}` : "";
  const res = await fetch(
    `${API}/api/storage/${bucket}/content?path=${encodeURIComponent(path)}${asText ? "&as_text=true" : ""}${tokenParam}`,
    { headers: authHeaders() }
  );
  if (!res.ok) throw new Error("Failed to fetch file content");
  return res.text();
}

export async function apiUploadTaskFile(taskId: string, file: File, uploadedBy: string) {
  const path = `${uploadedBy}/${taskId}/${Date.now()}-${file.name}`;
  const up = await apiUpload("workplace-files", file, path);
  const storedPath = (up as any)?.path || path;
  return apiCreate("workplace_files", {
    task_id: taskId,
    project_id: null,
    client_id: null,
    uploaded_by: uploadedBy,
    file_name: file.name,
    file_path: storedPath,
    file_size: file.size,
    mime_type: file.type || "application/octet-stream",
    version: 1,
    visibility: "private",
  });
}

export async function openSignedFile(file: { file_path: string; file_name?: string }) {
  const data = await apiSignedUrl("workplace-files", file.file_path);
  const a = document.createElement("a");
  a.href = data.signedUrl;
  a.download = file.file_name || "download";
  a.target = "_blank";
  a.click();
}

export async function apiRpc<T = any>(name: string, payload: any = {}): Promise<{ data: T | null; error: any }> {
  const res = await fetch(`${API}/api/rpc/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(payload || {}),
  });
  if (!res.ok) {
    let detail = "RPC failed";
    try {
      detail = (await res.json()).detail || detail;
    } catch {}
    return { data: null, error: detail };
  }
  const j = await res.json().catch(() => ({ data: null, error: null }));
  return { data: j.data ?? null, error: j.error ?? null };
}

export async function apiStorageRemove(bucket: string, paths: string[]): Promise<{ error: any }> {
  if (!paths.length) return { error: null };
  const q = paths.map((p) => `paths=${encodeURIComponent(p)}`).join("&");
  const res = await fetch(`${API}/api/storage/${bucket}?${q}`, { method: "DELETE", headers: authHeaders() });
  if (!res.ok) {
    let detail = "Delete failed";
    try { detail = (await res.json()).detail || detail; } catch {}
    return { error: detail };
  }
  return { error: null };
}

export async function apiUpdatePassword(newPassword: string): Promise<void> {
  const raw = localStorage.getItem("mk_user");
  const email = raw ? JSON.parse(raw)?.user?.email : undefined;
  if (!email) throw new Error("Not signed in");
  const res = await fetch(`${API}/api/auth/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ email, new_password: newPassword }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Password update failed");
}

export async function apiSignUp(email: string, password: string, fullName?: string): Promise<{ user_id: string }> {
  const res = await fetch(`${API}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, full_name: fullName }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Signup failed");
  const j = await res.json();
  return { user_id: j.user?.id };
}

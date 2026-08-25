const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";

export function authHeaders(): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export async function apiList<T = any>(table: string, query = ""): Promise<T[]> {
  const res = await fetch(`${API}/api/g/${table}${query}`, { headers: authHeaders() });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : data ? [data] : [];
}

export async function apiCreate(table: string, payload: any) {
  const res = await fetch(`${API}/api/g/${table}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error((await res.json()).detail || "Create failed");
  return (await res.json()).data;
}

export async function apiUpdate(table: string, query: string, payload: any) {
  const res = await fetch(`${API}/api/g/${table}?${query}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error((await res.json()).detail || "Update failed");
  return res.json();
}

export async function apiDelete(table: string, query: string) {
  const res = await fetch(`${API}/api/g/${table}?${query}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error((await res.json()).detail || "Delete failed");
  return res.json();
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
  const res = await fetch(
    `${API}/api/storage/${bucket}/signed-url?path=${encodeURIComponent(path)}&expires=${expires}`,
    { headers: authHeaders() }
  );
  if (!res.ok) throw new Error((await res.json()).detail || "Signed URL failed");
  return res.json();
}

export async function apiUploadTaskFile(taskId: string, file: File, uploadedBy: string) {
  const path = `${uploadedBy}/${taskId}/${Date.now()}-${file.name}`;
  await apiUpload("workplace-files", file, path);
  return apiCreate("workplace_files", {
    task_id: taskId,
    project_id: null,
    client_id: null,
    uploaded_by: uploadedBy,
    file_name: file.name,
    file_path: path,
    file_size: file.size,
    mime_type: file.type,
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

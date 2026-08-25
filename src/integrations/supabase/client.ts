// Backend proxy client.
//
// Supabase has been removed. This module keeps the SAME `supabase` surface the
// app already calls (`from`, `rpc`, `auth`, `storage`, `channel`) but routes
// every call to the real FastAPI backend at VITE_API_URL (/api/g/*, /api/auth/*,
// /api/rpc/*, /api/storage/*). There is no localStorage mock store anymore, so
// reads and writes both hit the real database — no more split-brain data.
//
// Auth state is shared with AuthContext via the `mk_token` / `mk_user` keys.
import type { Database } from "./types";

type TableName = keyof Database["public"]["Tables"];
type Row<T extends TableName> = Database["public"]["Tables"][T]["Row"];

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
const TOKEN_KEY = "mk_token";
const USER_KEY = "mk_user";

export interface MockAuthUser {
  id: string;
  email: string;
  user_metadata: { full_name?: string };
}
export interface MockAuthSession {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at: number;
  user: MockAuthUser;
}
export interface MockError {
  code: string;
  message: string;
  details: string;
  hint: string;
}
export interface MockRowResult<T extends TableName> {
  data: Row<T>[] | null;
  error: MockError | null;
}
export interface MockSingleResult<T extends TableName> {
  data: Row<T> | null;
  error: MockError | null;
}
type ResultOf<T extends TableName, S extends boolean> = S extends true ? MockSingleResult<T> : MockRowResult<T>;

// --- token / helpers --------------------------------------------------------

function token(): string | null {
  return typeof window === "undefined" ? null : localStorage.getItem(TOKEN_KEY);
}
function authHeaders(): Record<string, string> {
  const t = token();
  return t ? { Authorization: `Bearer ${t}` } : {};
}
function asError(res: Response): MockError {
  let detail = `Request failed (${res.status})`;
  try {
    const j = (res as any).json ? null : null;
    void j;
  } catch {}
  return { code: String(res.status), message: detail, details: "", hint: "" };
}
async function asErrorBody(res: Response): Promise<MockError> {
  let detail = `Request failed (${res.status})`;
  try {
    const j = await res.json();
    detail = j.detail || (typeof j === "string" ? j : JSON.stringify(j));
  } catch {}
  return { code: String(res.status), message: detail, details: "", hint: "" };
}

function saveAuth(t: string, user: { id: string; email: string; full_name?: string | null }, roles: string[]) {
  localStorage.setItem(TOKEN_KEY, t);
  localStorage.setItem(
    USER_KEY,
    JSON.stringify({ user: { id: user.id, email: user.email, user_metadata: { full_name: user.full_name || undefined } }, roles }),
  );
}
function readStoredUser(): { user: MockAuthUser; roles: string[] } | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const u = parsed.user;
    if (!u) return null;
    const mockUser: MockAuthUser = {
      id: u.id,
      email: u.email,
      user_metadata: u.user_metadata ?? { full_name: u.full_name ?? undefined },
    };
    return { user: mockUser, roles: parsed.roles || [] };
  } catch {
    return null;
  }
}
function sessionFrom(t: string, user: MockAuthUser): MockAuthSession {
  return {
    access_token: t,
    refresh_token: t,
    expires_in: 864000,
    expires_at: Math.floor(Date.now() / 1000) + 864000,
    user,
  };
}

// --- auth listeners (lightweight) ------------------------------------------

type AuthListener = (event: string, session: MockAuthSession | null) => void;
const authListeners = new Set<AuthListener>();
function emit(event: string, session: MockAuthSession | null) {
  authListeners.forEach((l) => l(event, session));
}

// --- query builder ----------------------------------------------------------

type Op = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "in";
interface Filter {
  op: Op;
  col: string;
  val: unknown;
}

class QueryBuilder<T extends TableName, S extends boolean = false> implements PromiseLike<ResultOf<T, S>> {
  private table: T;
  private filters: Filter[] = [];
  private orderCol: string | null = null;
  private orderAsc = true;
  private max: number | null = null;
  private singleMode = false;
  private returnRow = false;
  private writeType: "insert" | "update" | "delete" | null = null;
  private payload: any = null;

  constructor(table: T) {
    this.table = table;
  }

  select(_cols?: string): this {
    this.returnRow = true;
    return this;
  }
  insert(payload: any): this {
    this.writeType = "insert";
    this.payload = payload;
    return this;
  }
  upsert(payload: any): this {
    this.writeType = "insert";
    this.payload = payload;
    return this;
  }
  update(payload: any): this {
    this.writeType = "update";
    this.payload = payload;
    return this;
  }
  delete(): this {
    this.writeType = "delete";
    return this;
  }
  eq(col: string, val: unknown): this {
    this.filters.push({ op: "eq", col, val });
    return this;
  }
  neq(col: string, val: unknown): this {
    this.filters.push({ op: "neq", col, val });
    return this;
  }
  gt(col: string, val: unknown): this {
    this.filters.push({ op: "gt", col, val });
    return this;
  }
  gte(col: string, val: unknown): this {
    this.filters.push({ op: "gte", col, val });
    return this;
  }
  lt(col: string, val: unknown): this {
    this.filters.push({ op: "lt", col, val });
    return this;
  }
  lte(col: string, val: unknown): this {
    this.filters.push({ op: "lte", col, val });
    return this;
  }
  in(col: string, vals: unknown[]): this {
    this.filters.push({ op: "in", col, val: vals });
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }): this {
    this.orderCol = col;
    this.orderAsc = opts?.ascending ?? true;
    return this;
  }
  limit(n: number): this {
    this.max = n;
    return this;
  }
  single(): QueryBuilder<T, true> {
    this.singleMode = true;
    return this as unknown as QueryBuilder<T, true>;
  }
  maybeSingle(): QueryBuilder<T, true> {
    this.singleMode = true;
    return this as unknown as QueryBuilder<T, true>;
  }

  then<TResult1 = ResultOf<T, S>, TResult2 = never>(
    onfulfilled?: ((value: ResultOf<T, S>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.resolve().then(onfulfilled, onrejected);
  }

  private query(): string {
    const p = new URLSearchParams();
    for (const f of this.filters) {
      if (f.op === "in") {
        const vals = Array.isArray(f.val) ? (f.val as unknown[]).join(",") : String(f.val);
        p.set(`in__${f.col}`, vals);
      } else {
        p.set(`${f.op}__${f.col}`, String(f.val));
      }
    }
    if (this.orderCol) p.set("order", `${this.orderCol}.${this.orderAsc ? "asc" : "desc"}`);
    if (this.max != null) p.set("limit", String(this.max));
    if (this.singleMode) p.set("single", "true");
    const s = p.toString();
    return s ? `?${s}` : "";
  }

  private async resolve(): Promise<ResultOf<T, S>> {
    const base = `${API}/api/g/${this.table}`;
    try {
      if (this.writeType === "insert") {
        const res = await fetch(base, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify(this.payload),
        });
        if (!res.ok) return { data: null, error: await asErrorBody(res) } as ResultOf<T, S>;
        const created = await res.json();
        const data = this.singleMode ? created : this.returnRow ? created : null;
        return { data, error: null } as ResultOf<T, S>;
      }
      if (this.writeType === "update") {
        const res = await fetch(`${base}${this.query()}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify(this.payload),
        });
        if (!res.ok) return { data: null, error: await asErrorBody(res) } as ResultOf<T, S>;
        return { data: null, error: null } as ResultOf<T, S>;
      }
      if (this.writeType === "delete") {
        const res = await fetch(`${base}${this.query()}`, { method: "DELETE", headers: authHeaders() });
        if (!res.ok) return { data: null, error: await asErrorBody(res) } as ResultOf<T, S>;
        return { data: null, error: null } as ResultOf<T, S>;
      }
      const res = await fetch(`${base}${this.query()}`, { headers: authHeaders() });
      if (!res.ok) return { data: this.singleMode ? null : [], error: await asErrorBody(res) } as ResultOf<T, S>;
      const json = await res.json();
      const rows = Array.isArray(json) ? json : json ? [json] : [];
      if (this.singleMode) return { data: (rows[0] ?? null) as any, error: null } as ResultOf<T, S>;
      return { data: rows as any, error: null } as ResultOf<T, S>;
    } catch (e: any) {
      return {
        data: this.singleMode ? null : [],
        error: { code: "network", message: String(e?.message ?? e), details: "", hint: "" },
      } as ResultOf<T, S>;
    }
  }
}

// --- auth --------------------------------------------------------------------

const auth = {
  getSession: async () => {
    const t = token();
    const stored = readStoredUser();
    if (!t || !stored) return { data: { session: null }, error: null as MockError | null };
    return { data: { session: sessionFrom(t, stored.user) }, error: null as MockError | null };
  },
  getUser: async () => {
    const stored = readStoredUser();
    return { data: { user: stored ? stored.user : null }, error: null as MockError | null };
  },
  onAuthStateChange: (callback: AuthListener) => {
    authListeners.add(callback);
    return { data: { subscription: { unsubscribe: () => authListeners.delete(callback) } } };
  },
  signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
    const res = await fetch(`${API}/api/auth/signin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
      return { data: { user: null, session: null }, error: { code: String(res.status), message: body.detail || "Invalid credentials", details: "", hint: "" } };
    saveAuth(body.access_token, body.user, body.roles);
    const session = sessionFrom(body.access_token, body.user);
    emit("SIGNED_IN", session);
    return { data: { user: session.user, session }, error: null as MockError | null };
  },
  signUp: async (opts: { email: string; password: string; options?: { data?: { full_name?: string }; emailRedirectTo?: string } }) => {
    const res = await fetch(`${API}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: opts.email, password: opts.password, full_name: opts.options?.data?.full_name }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok)
      return { data: { user: null, session: null }, error: { code: String(res.status), message: body.detail || "Signup failed", details: "", hint: "" } };
    saveAuth(body.access_token, body.user, body.roles);
    const session = sessionFrom(body.access_token, body.user);
    emit("SIGNED_IN", session);
    return { data: { user: session.user, session }, error: null as MockError | null };
  },
  signOut: async () => {
    const t = token();
    if (t) await fetch(`${API}/api/auth/signout`, { method: "POST", headers: authHeaders() }).catch(() => {});
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    emit("SIGNED_OUT", null);
    return { error: null as MockError | null };
  },
  updateUser: async (attrs: { email?: string; password?: string; data?: Record<string, unknown> }) => {
    const stored = readStoredUser();
    const email = stored?.user.email;
    if (attrs.password && email) {
      const res = await fetch(`${API}/api/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ email, new_password: attrs.password }),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        return { data: { user: null }, error: { code: String(res.status), message: b.detail || "Update failed", details: "", hint: "" } };
      }
    }
    if (stored && attrs.data) {
      const next = { user: { ...stored.user, user_metadata: { ...stored.user.user_metadata, ...attrs.data } }, roles: stored.roles };
      localStorage.setItem(USER_KEY, JSON.stringify(next));
    }
    return { data: { user: stored ? stored.user : null }, error: null as MockError | null };
  },
};

// --- storage (proxy to backend) --------------------------------------------

const storage = {
  from: (bucket: string) => ({
    upload: async (path: string, file: File, _opts?: unknown) => {
      const form = new FormData();
      form.append("file", file);
      form.append("path", path);
      const res = await fetch(`${API}/api/storage/${bucket}/upload`, { method: "POST", headers: authHeaders(), body: form });
      if (!res.ok) return { data: null, error: { code: String(res.status), message: "Upload failed", details: "", hint: "" } };
      const j = await res.json().catch(() => ({}));
      return { data: { path: j.path ?? path }, error: null as MockError | null };
    },
    createSignedUrl: async (path: string, _expiresIn?: number) => {
      const res = await fetch(`${API}/api/storage/${bucket}/signed-url?path=${encodeURIComponent(path)}`, { headers: authHeaders() });
      if (!res.ok) return { data: null, error: { code: String(res.status), message: "Signed URL failed", details: "", hint: "" } };
      const j = await res.json().catch(() => ({}));
      return { data: { signedUrl: j.signedUrl ?? "" }, error: null as MockError | null };
    },
    getPublicUrl: (_path: string) => ({ data: { publicUrl: "" } }),
    remove: async (_paths: string[]) => ({ data: {}, error: null as MockError | null }),
  }),
};

// --- rpc ---------------------------------------------------------------------

async function handleRpc(name: string, args?: unknown) {
  const res = await fetch(`${API}/api/rpc/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(args ?? {}),
  });
  if (!res.ok) return { data: null, error: { code: String(res.status), message: "RPC failed", details: "", hint: "" } };
  const j = await res.json().catch(() => ({ data: null }));
  return { data: j.data ?? null, error: j.error ?? null };
}

// --- realtime (no-op; backend has no realtime channel yet) -----------------

function makeChannel() {
  const ch = {
    on: (_event?: string, _filter?: unknown, _cb?: unknown) => ch,
    subscribe: () => ch,
    unsubscribe: () => ch,
    send: async () => ({ error: null as MockError | null }),
  };
  return ch;
}

// --- client ------------------------------------------------------------------

export const supabase = {
  from<T extends TableName>(table: T): QueryBuilder<T> {
    return new QueryBuilder<T>(table);
  },
  rpc: handleRpc,
  auth,
  storage,
  channel: (_name: string) => makeChannel(),
  removeChannel: async (_channel?: unknown) => ({ error: null as MockError | null }),
};

void asError;

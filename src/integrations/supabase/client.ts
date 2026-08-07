// Mock/local data layer.
//
// The original app talked to Supabase directly (auth + Postgres + Storage).
// That connection config has been removed so it can be wired to a real
// backend later. Until then, this module returns a chainable mock that
// resolves every query to empty data and provides a localStorage-backed
// "sign in" so the app still boots and pages render empty states.
//
// The mock mirrors the old Supabase surface (`from`, `rpc`, `auth`,
// `storage`, `channel`) so pages compile and run unchanged. When the real
// backend exists, replace this module with a thin fetch-based client that
// exposes the same surface. The rest of the app imports `supabase` from
// here only.
import type { Database } from "./types";

type TableName = keyof Database["public"]["Tables"];
type Row<T extends TableName> = Database["public"]["Tables"][T]["Row"];
type Functions = Database["public"]["Functions"];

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

// Kept as a real shape (never actually returned) so callers that read
// `error.message` etc. compile. Runtime always resolves `error: null`.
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

type ResultOf<T extends TableName, Single extends boolean> = Single extends true
  ? MockSingleResult<T>
  : MockRowResult<T>;

/** Chainable query builder that always resolves to empty/safe data. */
export class MockBuilder<T extends TableName, Single extends boolean = false>
  implements PromiseLike<ResultOf<T, Single>>
{
  private mode: "select" | "write";
  private singleMode: boolean;

  constructor(mode: "select" | "write" = "select", single = false) {
    this.mode = mode;
    this.singleMode = single;
  }

  select(..._cols: string[]): this {
    this.mode = "select";
    return this;
  }

  eq(_column: string, _value: unknown): this {
    return this;
  }

  neq(_column: string, _value: unknown): this {
    return this;
  }

  gt(_column: string, _value: unknown): this {
    return this;
  }

  gte(_column: string, _value: unknown): this {
    return this;
  }

  lt(_column: string, _value: unknown): this {
    return this;
  }

  lte(_column: string, _value: unknown): this {
    return this;
  }

  in(_column: string, _values: unknown[]): this {
    return this;
  }

  order(_column: string, _opts?: { ascending?: boolean }): this {
    return this;
  }

  limit(_count: number): this {
    return this;
  }

  single(): MockBuilder<T, true> {
    return new MockBuilder<T, true>(this.mode, true);
  }

  maybeSingle(): MockBuilder<T, true> {
    return new MockBuilder<T, true>(this.mode, true);
  }

  insert(_payload: unknown): MockBuilder<T, false> {
    return new MockBuilder<T, false>("write", false);
  }

  upsert(_payload: unknown): MockBuilder<T, false> {
    return new MockBuilder<T, false>("write", false);
  }

  update(_payload: unknown): MockBuilder<T, false> {
    return new MockBuilder<T, false>("write", false);
  }

  delete(): MockBuilder<T, false> {
    return new MockBuilder<T, false>("write", false);
  }

  then<TResult1 = ResultOf<T, Single>, TResult2 = never>(
    onfulfilled?: ((value: ResultOf<T, Single>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.resolve().then(onfulfilled, onrejected);
  }

  private resolve(): Promise<ResultOf<T, Single>> {
    if (this.mode === "write" || this.singleMode) {
      return Promise.resolve({ data: null, error: null } as ResultOf<T, Single>);
    }
    return Promise.resolve({ data: [] as Row<T>[], error: null } as ResultOf<T, Single>);
  }
}

// --- auth (local, no network) ------------------------------------------------

const SESSION_KEY = "mk_mock_session";

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `mock-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readSession(): MockAuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as MockAuthSession) : null;
  } catch {
    return null;
  }
}

function makeSession(email: string, fullName?: string): MockAuthSession {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: `mock-${uid()}`,
    refresh_token: `mock-refresh-${uid()}`,
    expires_in: 3600,
    expires_at: now + 3600,
    user: { id: uid(), email, user_metadata: { full_name: fullName } },
  };
}

type AuthListener = (event: string, session: MockAuthSession | null) => void;
const authListeners = new Set<AuthListener>();

function emit(event: string, session: MockAuthSession | null) {
  authListeners.forEach((listener) => listener(event, session));
}

function persistSession(session: MockAuthSession | null) {
  if (typeof window === "undefined") return;
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
  emit(session ? "SIGNED_IN" : "SIGNED_OUT", session);
}

const auth = {
  getSession: async () => ({ data: { session: readSession() }, error: null as MockError | null }),
  getUser: async () => ({ data: { user: readSession()?.user ?? null }, error: null as MockError | null }),
  onAuthStateChange: (callback: AuthListener) => {
    authListeners.add(callback);
    return {
      data: {
        subscription: {
          unsubscribe: () => {
            authListeners.delete(callback);
          },
        },
      },
    };
  },
  signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
    if (!email || !password) {
      return { data: { user: null, session: null }, error: null as MockError | null };
    }
    const session = makeSession(email);
    persistSession(session);
    return { data: { user: session.user, session }, error: null as MockError | null };
  },
  signUp: async (opts: {
    email: string;
    password: string;
    options?: { data?: { full_name?: string }; emailRedirectTo?: string };
  }) => {
    const session = makeSession(opts.email, opts.options?.data?.full_name);
    persistSession(session);
    return { data: { user: session.user, session }, error: null as MockError | null };
  },
  signOut: async () => {
    persistSession(null);
    return { error: null as MockError | null };
  },
  updateUser: async (attrs: { email?: string; password?: string; data?: Record<string, unknown> }) => {
    const current = readSession();
    if (current) {
      const user: MockAuthUser = {
        ...current.user,
        email: attrs.email ?? current.user.email,
        user_metadata: { ...current.user.user_metadata, ...(attrs.data ?? {}) },
      };
      persistSession({ ...current, user });
      return { data: { user }, error: null as MockError | null };
    }
    return { data: { user: null }, error: null as MockError | null };
  },
};

// --- storage (no-op) ----------------------------------------------------------

const storage = {
  from: (_bucket: string) => ({
    upload: async (_path: string, _file: unknown, _opts?: unknown) => ({
      data: { path: _path as string },
      error: null as MockError | null,
    }),
    createSignedUrl: async (_path: string, _expiresIn?: number) => ({
      data: { signedUrl: "" },
      error: null as MockError | null,
    }),
    getPublicUrl: (_path: string) => ({ data: { publicUrl: "" } }),
    remove: async (_paths: string[]) => ({ data: {}, error: null as MockError | null }),
  }),
};

// --- realtime (no-op) ---------------------------------------------------------

interface MockRealtimeChannel {
  on: (event: string, opts: Record<string, unknown>, callback: (payload: unknown) => void) => MockRealtimeChannel;
  subscribe: (callback?: (status: string) => void) => MockRealtimeChannel;
  unsubscribe: () => MockRealtimeChannel;
  send: (payload: Record<string, unknown>) => Promise<{ error: MockError | null }>;
}

function makeChannel(): MockRealtimeChannel {
  const channel = {
    on: () => channel,
    subscribe: () => channel,
    unsubscribe: () => channel,
    send: async () => ({ error: null as MockError | null }),
  };
  return channel;
}

// --- client ----------------------------------------------------------------

export const supabase = {
  from<T extends TableName>(table: T): MockBuilder<T> {
    return new MockBuilder<T>("select", false);
  },
  rpc<F extends keyof Functions>(
    _name: F,
    _args?: unknown,
  ): Promise<{ data: Functions[F]["Returns"] | null; error: MockError | null }> {
    return Promise.resolve({ data: null, error: null });
  },
  auth,
  storage,
  channel: (_name: string) => makeChannel(),
  removeChannel: async (_channel: unknown) => ({ error: null as MockError | null }),
};

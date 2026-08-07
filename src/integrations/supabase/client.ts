// Mock/local data layer.
//
// Supabase has been removed (no backend is wired yet) so this module is a
// hand-written mock that mirrors the old Supabase surface (`from`, `rpc`,
// `auth`, `storage`, `channel`). Unlike a pure stub, it keeps a
// localStorage-backed table store so the app is actually usable end-to-end
// in demo: reads return real (seeded) rows, writes mutate the store, and
// auth is local.
//
// On first sign-in it seeds a small demo dataset (colleagues, projects,
// tasks, issues, clients, channels, attendance) so every module has
// something to show. When the real backend lands, replace this module with
// a fetch-based client exposing the same surface and delete the seeding.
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

// --- table store -------------------------------------------------------------

const STORE_PREFIX = "mk_mock_table_";

function readRows<T extends TableName>(table: T): Row<T>[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORE_PREFIX + table);
    return raw ? (JSON.parse(raw) as Row<T>[]) : [];
  } catch {
    return [];
  }
}

function writeRows(table: TableName, rows: unknown[]): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORE_PREFIX + table, JSON.stringify(rows));
}

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `mock-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type Filter = { col: string; op: "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "in"; val: unknown };

function compareValues(a: unknown, b: unknown): number {
  return (a as string | number) > (b as string | number) ? 1 : (a as string | number) < (b as string | number) ? -1 : 0;
}

function matches(row: Record<string, unknown>, f: Filter): boolean {
  const a = row[f.col];
  switch (f.op) {
    case "eq": return a === f.val;
    case "neq": return a !== f.val;
    case "gt": return a != null && compareValues(a, f.val) > 0;
    case "gte": return a != null && compareValues(a, f.val) >= 0;
    case "lt": return a != null && compareValues(a, f.val) < 0;
    case "lte": return a != null && compareValues(a, f.val) <= 0;
    case "in": return Array.isArray(f.val) && f.val.includes(a);
  }
}

function compare(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

// After-project / after-membership hooks keep chat channels in sync with the
// project roster (mirrors the planned backend behavior).
function ensureChannelMembers(channelId: string, userIds: string[]) {
  const members = readRows<"channel_members">("channel_members");
  const existing = new Set(members.filter((m) => m.channel_id === channelId).map((m) => m.user_id));
  userIds.forEach((userId) => {
    if (!existing.has(userId)) {
      members.push({ id: uid(), channel_id: channelId, user_id: userId, created_at: new Date().toISOString() });
    }
  });
  writeRows("channel_members", members);
}

function channelForProject(projectId: string): string | null {
  return readRows<"channels">("channels").find((c) => c.type === "project" && c.project_id === projectId)?.id ?? null;
}

// --- query builder -----------------------------------------------------------

export class MockBuilder<T extends TableName, Single extends boolean = false>
  implements PromiseLike<ResultOf<T, Single>>
{
  private table: T;
  private filters: Filter[] = [];
  private orderCol: string | null = null;
  private orderAsc = true;
  private max: number | null = null;
  private mode: "select" | "write";
  private singleMode: boolean;
  private writeOp: { type: "insert" | "upsert" | "update" | "delete"; payload?: Partial<Row<T>> & Record<string, unknown> } | null = null;

  constructor(mode: "select" | "write" = "select", single = false, table?: T) {
    this.table = table as T;
    this.mode = mode;
    this.singleMode = single;
  }

  select(..._cols: string[]): this {
    // `.insert(payload).select().single()` style chains expect the write to
    // have happened before the select reads rows back.
    if (this.writeOp) this.executeWrite();
    this.mode = "select";
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push({ col, op: "eq", val });
    return this;
  }

  neq(col: string, val: unknown): this {
    this.filters.push({ col, op: "neq", val });
    return this;
  }

  gt(col: string, val: unknown): this {
    this.filters.push({ col, op: "gt", val });
    return this;
  }

  gte(col: string, val: unknown): this {
    this.filters.push({ col, op: "gte", val });
    return this;
  }

  lt(col: string, val: unknown): this {
    this.filters.push({ col, op: "lt", val });
    return this;
  }

  lte(col: string, val: unknown): this {
    this.filters.push({ col, op: "lte", val });
    return this;
  }

  in(col: string, vals: unknown[]): this {
    this.filters.push({ col, op: "in", val: vals });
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

  single(): MockBuilder<T, true> {
    return new MockBuilder<T, true>("select", true, this.table);
  }

  maybeSingle(): MockBuilder<T, true> {
    return new MockBuilder<T, true>("select", true, this.table);
  }

  insert(payload: Partial<Row<T>> & Record<string, unknown>): MockBuilder<T, false> {
    this.writeOp = { type: "insert", payload };
    this.mode = "write";
    return this as unknown as MockBuilder<T, false>;
  }

  upsert(payload: Partial<Row<T>> & Record<string, unknown>): MockBuilder<T, false> {
    this.writeOp = { type: "upsert", payload };
    this.mode = "write";
    return this as unknown as MockBuilder<T, false>;
  }

  update(payload: Partial<Row<T>> & Record<string, unknown>): MockBuilder<T, false> {
    this.writeOp = { type: "update", payload };
    this.mode = "write";
    return this as unknown as MockBuilder<T, false>;
  }

  delete(): MockBuilder<T, false> {
    this.writeOp = { type: "delete" };
    this.mode = "write";
    return this as unknown as MockBuilder<T, false>;
  }

  then<TResult1 = ResultOf<T, Single>, TResult2 = never>(
    onfulfilled?: ((value: ResultOf<T, Single>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.resolve().then(onfulfilled, onrejected);
  }

  private resolve(): Promise<ResultOf<T, Single>> {
    if (this.mode === "write") {
      this.executeWrite();
      return Promise.resolve({ data: null, error: null } as ResultOf<T, Single>);
    }
    let rows = readRows(this.table).filter((r) =>
      this.filters.every((f) => matches(r as unknown as Record<string, unknown>, f)),
    );
    if (this.orderCol) {
      rows = rows.sort((x, y) => {
        const c = compare((x as Record<string, unknown>)[this.orderCol!], (y as Record<string, unknown>)[this.orderCol!]);
        return this.orderAsc ? c : -c;
      });
    }
    if (this.max != null) rows = rows.slice(0, this.max);
    if (this.singleMode) {
      return Promise.resolve({ data: rows[0] ?? null, error: null } as ResultOf<T, Single>);
    }
    return Promise.resolve({ data: rows, error: null } as ResultOf<T, Single>);
  }

  private executeWrite() {
    if (!this.writeOp) return;
    const { type, payload } = this.writeOp;
    if (type === "insert" || type === "upsert") {
      applyInsert(this.table, payload || {});
      return;
    }
    const rows = readRows(this.table);
    if (type === "update") {
      const touched = rows.filter((r) => this.filters.every((f) => matches(r as unknown as Record<string, unknown>, f)));
      touched.forEach((r) => {
        Object.assign(r, payload);
        (r as Record<string, unknown>).updated_at = new Date().toISOString();
      });
    } else if (type === "delete") {
      const kept = rows.filter((r) => !this.filters.every((f) => matches(r as unknown as Record<string, unknown>, f)));
      writeRows(this.table, kept);
      return;
    }
    writeRows(this.table, rows);
  }
}

function applyInsert(table: TableName, payload: Record<string, unknown>) {
  const rows = readRows(table) as unknown as Record<string, unknown>[];
  const row: Record<string, unknown> = { ...payload };
  if (!row.id) row.id = uid();
  if (!row.created_at) row.created_at = new Date().toISOString();
  rows.push(row);
  writeRows(table, rows);

  // Keep project channels in sync (planned backend behavior).
  if (table === "projects") {
    const projectId = row.id as string;
    const channelId = uid();
    writeRows("channels", [
      ...readRows<"channels">("channels"),
      { id: channelId, project_id: projectId, name: (row.name as string) || "Project", type: "project", created_at: new Date().toISOString() },
    ]);
    ensureChannelMembers(channelId, row.created_by ? [row.created_by as string] : []);
  }
  if (table === "project_members") {
    const projectId = row.project_id as string;
    const channelId = channelForProject(projectId);
    if (channelId) ensureChannelMembers(channelId, [row.user_id as string]);
  }
}

// --- auth (local, no network) ------------------------------------------------

const SESSION_KEY = "mk_mock_session";
const SEED_KEY = "mk_mock_seeded_v1";

type AuthListener = (event: string, session: MockAuthSession | null) => void;
const authListeners = new Set<AuthListener>();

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

function emit(event: string, session: MockAuthSession | null) {
  authListeners.forEach((listener) => listener(event, session));
}

function persistSession(session: MockAuthSession | null) {
  if (typeof window === "undefined") return;
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
  emit(session ? "SIGNED_IN" : "SIGNED_OUT", session);
}

function createProfile(user: MockAuthUser) {
  // Reuse an existing profile for this email (preserving its user_id, role and
  // reporting manager) so that admin-created accounts survive a later sign-in.
  // Only seed a default `admin` role when this is a genuinely new profile.
  const profiles = readRows<"profiles">("profiles");
  const existing = profiles.find((p) => p.email === user.email);

  if (existing) {
    // Fill in any directory fields that were blanked for a freshly created account.
    if (!existing.full_name) existing.full_name = user.user_metadata.full_name || user.email.split("@")[0] || "User";
    existing.email = user.email;
    existing.updated_at = new Date().toISOString();
    writeRows("profiles", profiles);
    // Re-seed role only if none exists yet.
    const roles = readRows<"user_roles">("user_roles");
    if (!roles.some((r) => r.user_id === existing.user_id)) {
      roles.push({ id: uid(), user_id: existing.user_id, role: "admin" });
      writeRows("user_roles", roles);
    }
    seedWorksheet(existing.user_id);
    return;
  }

  const profilesList = profiles.filter((p) => p.email !== user.email);
  profilesList.push({
    id: uid(),
    user_id: user.id,
    full_name: user.user_metadata.full_name || user.email.split("@")[0] || "User",
    email: user.email,
    department: "Engineering",
    designation: "Member",
    employment_type: "full-time",
    join_date: new Date().toISOString().slice(0, 10),
    avatar_url: null,
    manager_id: null,
    job_title: null,
    phone: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  writeRows("profiles", profilesList);

  // Default admin role for the signing-in person (the demo admin).
  const roles = readRows<"user_roles">("user_roles").filter((r) => r.user_id !== user.id);
  roles.push({ id: uid(), user_id: user.id, role: "admin" });
  writeRows("user_roles", roles);

  seedWorksheet(user.id);
}

// Demo worksheet entries so the personal Worksheet page isn't empty on first login.
function seedWorksheet(userId: string) {
  const existing = readRows<"daily_logs">("daily_logs").some((l) => l.user_id === userId);
  if (existing) return;

  const projects = readRows<"projects">("projects");
  const projectId = (name: string) => projects.find((p) => p.name === name)?.id ?? null;

  const seedDays: { back: number; worked: { time: string; description: string }[]; blockers: string }[] = [
    {
      back: 3,
      worked: [
        { time: "09:15", description: "Stand-up and sprint review" },
        { time: "10:00", description: "Homepage hero redesign" },
        { time: "14:30", description: "Brand tokens in Tailwind config" },
      ],
      blockers: "",
    },
    {
      back: 2,
      worked: [
        { time: "09:00", description: "Reviewed PRs from the team" },
        { time: "11:00", description: "Checkout flow implementation" },
        { time: "15:00", description: "SEO meta strategy doc" },
      ],
      blockers: "Awaiting design sign-off on hero",
    },
    {
      back: 1,
      worked: [
        { time: "08:45", description: "Bug triage and QA review" },
        { time: "10:30", description: "Usage analytics module" },
      ],
      blockers: "",
    },
  ];

  seedDays.forEach((day) => {
    const d = new Date();
    d.setDate(d.getDate() - day.back);
    if (d.getDay() === 0 || d.getDay() === 6) return;
    const logId = uid();
    const created = d.toISOString();
    writeRows("daily_logs", [
      ...readRows<"daily_logs">("daily_logs"),
      {
        id: logId,
        user_id: userId,
        log_date: created.slice(0, 10),
        project_id: projectId("Website Redesign"),
        worked_on: day.worked.map((w) => `${w.time} ${w.description}`).join("\n"),
        blockers: day.blockers,
        plan_tomorrow: "Continue checkout flow, prep launch notes.",
        created_at: created,
        updated_at: created,
      },
    ]);
    const entries = day.worked.map((w) => ({
      id: uid(),
      log_id: logId,
      time: w.time,
      description: w.description,
      created_at: created,
    }));
    writeRows("log_entries", [...readRows<"log_entries">("log_entries"), ...entries]);
  });
}

function seedDemoData() {
  if (typeof window === "undefined") return;
  if (localStorage.getItem(SEED_KEY)) return;

  const now = new Date().toISOString();
  const mkId = () => uid();

  // Colleagues + roles.
  const colleagues = [
    { full_name: "Priya Patel", email: "priya@markom.app", role: "manager" as const, designation: "Engineering Manager", department: "Engineering" },
    { full_name: "Alex Rivera", email: "alex@markom.app", role: "user" as const, designation: "Product Engineer", department: "Engineering" },
    { full_name: "Sam Chen", email: "sam@markom.app", role: "user" as const, designation: "Frontend Engineer", department: "Engineering" },
    { full_name: "Jordan Lee", email: "jordan@markom.app", role: "user" as const, designation: "Product Designer", department: "Design" },
    { full_name: "Maya Rao", email: "maya@markom.app", role: "manager" as const, designation: "HR Manager", department: "People" },
  ];
  const teamProfiles = colleagues.map((c) => ({
    id: mkId(),
    user_id: mkId(),
    full_name: c.full_name,
    email: c.email,
    department: c.department,
    designation: c.designation,
    employment_type: "full-time" as const,
    join_date: new Date(Date.now() - 200 * 86400000).toISOString().slice(0, 10),
    avatar_url: null,
    manager_id: null,
    job_title: c.designation,
    phone: null,
    created_at: now,
    updated_at: now,
  }));
  // Reporting lines (indexes are stable: 0=Priya[Mgr], 1=Alex, 2=Sam, 3=Jordan, 4=Maya[Mgr]).
  // Priya & Maya sit at the top of the org; everyone else reports into a manager.
  teamProfiles[1].manager_id = teamProfiles[0].user_id;
  teamProfiles[2].manager_id = teamProfiles[0].user_id;
  teamProfiles[3].manager_id = teamProfiles[4].user_id;
  const teamRoles = teamProfiles.map((p) => ({ id: mkId(), user_id: p.user_id, role: colleagues.find((c) => c.full_name === p.full_name)!.role }));

  // Clients.
  const clients = [
    { id: mkId(), name: "Acme Corp", contact_person: "Dana White", contact_email: "dana@acme.example", phone: "+1 (415) 555-0134", industry: "Retail", address: "100 Market St, San Francisco, CA 94103", status: "active", notes: "Priority enterprise account; multi-region rollouts.", logo_url: null, created_at: now },
    { id: mkId(), name: "Northwind Ltd", contact_person: "Omar Farouk", contact_email: "omar@northwind.example", phone: "+31 10 555 0188", industry: "Logistics", address: "8 Harbour Way, Rotterdam, NL", status: "active", notes: "Expanding into EU delivery markets in Q4.", logo_url: null, created_at: now },
    { id: mkId(), name: "Skyline Media", contact_person: "Lena Kim", contact_email: "lena@skyline.example", phone: "+1 (212) 555-0107", industry: "Media", address: "221 Broadcast Ave, New York, NY", status: "prospect", notes: "Evaluating our platform; contact via Lena.", logo_url: null, created_at: now },
  ];

  // Projects (+ client linkage + auto project channels).
  const projects = [
    { id: mkId(), name: "Website Redesign", client_name: "Acme Corp", client_id: clients[0].id, description: "Rebuild marketing site with new brand system.", status: "active", priority: "high", lead_id: teamProfiles[0].user_id, budget: 45000, notes: "Phase 1 by Sept; CMS training for Dana's team.", created_by: teamProfiles[0].user_id, start_date: "2026-04-01", end_date: null, created_at: now, updated_at: now },
    { id: mkId(), name: "Mobile App", client_name: "Northwind Ltd", client_id: clients[1].id, description: "Field operations app for delivery teams.", status: "active", priority: "medium", lead_id: teamProfiles[1].user_id, budget: 92000, notes: "Pilot in 3 cities before national rollout.", created_by: teamProfiles[1].user_id, start_date: "2026-05-10", end_date: null, created_at: now, updated_at: now },
    { id: mkId(), name: "Internal Dashboard", client_name: null, client_id: null, description: "Company analytics portal.", status: "completed", priority: "low", lead_id: teamProfiles[0].user_id, budget: 0, notes: "Internal tool; no client billing.", created_by: teamProfiles[0].user_id, start_date: "2026-01-15", end_date: "2026-06-30", created_at: now, updated_at: now },
  ];
  const projectChannels = projects
    .filter((p) => p.status === "active")
    .map((p) => ({ id: mkId(), project_id: p.id, name: p.name, type: "project" as const, created_at: now }));
  const projectMembers = [
    ...projects.slice(0, 2).map((p) => teamProfiles.slice(0, 4).map((t) => ({ id: mkId(), project_id: p.id, user_id: t.user_id, role_in_project: "member", created_at: now }))).flat(),
  ];

  // Tasks across projects (drives task + project-health analytics).
  // task_type lets a project track non-technical work (design, marketing, sales, ops, HR) too.
  const taskDefs: { title: string; project_id: string; assigned_to: string; status: string; priority: string; task_type: string; due_date: string | null }[] = [
    { title: "Homepage hero redesign", project_id: projects[0].id, assigned_to: teamProfiles[3].user_id, status: "done", priority: "high", task_type: "design", due_date: "2026-07-20" },
    { title: "Brand tokens in Tailwind config", project_id: projects[0].id, assigned_to: teamProfiles[1].user_id, status: "done", priority: "medium", task_type: "engineering", due_date: "2026-07-18" },
    { title: "Checkout flow implementation", project_id: projects[0].id, assigned_to: teamProfiles[1].user_id, status: "in_progress", priority: "high", task_type: "engineering", due_date: "2026-08-02" },
    { title: "SEO meta strategy", project_id: projects[0].id, assigned_to: teamProfiles[2].user_id, status: "todo", priority: "medium", task_type: "marketing", due_date: "2026-08-05" },
    { title: "Product launch announcement", project_id: projects[0].id, assigned_to: teamProfiles[4].user_id, status: "todo", priority: "low", task_type: "marketing", due_date: "2026-08-12" },
    { title: "Offline sync for route plans", project_id: projects[1].id, assigned_to: teamProfiles[2].user_id, status: "in_progress", priority: "high", task_type: "engineering", due_date: "2026-07-25" },
    { title: "Push notifications", project_id: projects[1].id, assigned_to: teamProfiles[1].user_id, status: "blocked", priority: "medium", task_type: "engineering", due_date: "2026-07-10" },
    { title: "Driver onboarding screens", project_id: projects[1].id, assigned_to: teamProfiles[3].user_id, status: "todo", priority: "low", task_type: "design", due_date: "2026-08-10" },
    { title: "Field pilot rollout plan", project_id: projects[1].id, assigned_to: teamProfiles[4].user_id, status: "todo", priority: "high", task_type: "operations", due_date: "2026-08-15" },
    { title: "Usage analytics module", project_id: projects[2].id, assigned_to: teamProfiles[0].user_id, status: "done", priority: "medium", task_type: "engineering", due_date: "2026-06-25" },
  ];
  // Spread completion dates across the last 30 days so completion trends chart.
  let doneIdx = 0;
  const doneCount = taskDefs.filter((t) => t.status === "done").length;
  const tasks = taskDefs.map((t) => {
    let completed_at: string | null = null;
    if (t.status === "done") {
      const offsetDays = Math.round((doneIdx / Math.max(doneCount, 1)) * 29);
      doneIdx++;
      const d = new Date();
      d.setDate(d.getDate() - offsetDays);
      completed_at = d.toISOString();
    }
    return {
      id: mkId(), title: t.title, project_id: t.project_id, assigned_to: t.assigned_to, status: t.status,
      priority: t.priority, task_type: t.task_type, due_date: t.due_date, description: "", created_by: teamProfiles[0].user_id,
      completed_at, created_at: now, updated_at: now,
    };
  });

  // Checklist items (Planner-style sub-tasks) for a few tasks so board/detail show progress.
  const checklistDefs: { task: number; items: { title: string; done: boolean }[] }[] = [
    { task: 0, items: [{ title: "Sketch hero layout", done: true }, { title: "Build static hero", done: true }, { title: "Responsive breakpoints", done: true }, { title: "A11y pass", done: false }] },
    { task: 2, items: [{ title: "Cart page", done: true }, { title: "Payment form", done: true }, { title: "Order summary", done: false }, { title: "Error states", done: false }] },
    { task: 3, items: [{ title: "Keyword audit", done: true }, { title: "Meta templates", done: false }] },
    { task: 5, items: [{ title: "Sync engine prototype", done: true }, { title: "Conflict resolution", done: false }, { title: "Offline queue", done: false }] },
    { task: 6, items: [{ title: "Permissions flow", done: true }, { title: "Token refresh", done: false }] },
    { task: 7, items: [{ title: "Wireframes", done: true }, { title: "Visual design", done: false }] },
  ];
  const checklist = checklistDefs
    .map((d) => d.items.map((it) => ({ id: mkId(), task_id: tasks[d.task].id, title: it.title, done: it.done, created_at: now })))
    .flat();

  // A couple of task-scoped attachments (workplace_files.task_id) so detail panes show paperclip counts.
  const taskFiles = [
    { id: mkId(), task_id: tasks[2].id, uploaded_by: teamProfiles[1].user_id, file_name: "checkout-flow.png", file_path: `${teamProfiles[1].user_id}/checkout-flow.png`, file_size: 482711, mime_type: "image/png", project_id: projects[0].id, client_id: null, version: 1, visibility: "project", created_at: now },
    { id: mkId(), task_id: tasks[5].id, uploaded_by: teamProfiles[2].user_id, file_name: "sync-spec.pdf", file_path: `${teamProfiles[2].user_id}/sync-spec.pdf`, file_size: 120594, mime_type: "application/pdf", project_id: projects[1].id, client_id: null, version: 1, visibility: "project", created_at: now },
  ];

  // Client-scoped documents (contracts, briefs) so the client page shows files too.
  const clientFiles = [
    { id: mkId(), task_id: null, uploaded_by: teamProfiles[0].user_id, file_name: "acme-master-sa.pdf", file_path: `${teamProfiles[0].user_id}/acme-master-sa.pdf`, file_size: 845213, mime_type: "application/pdf", project_id: projects[0].id, client_id: clients[0].id, version: 1, visibility: "project", created_at: now },
    { id: mkId(), task_id: null, uploaded_by: teamProfiles[1].user_id, file_name: "northwind-sow.pdf", file_path: `${teamProfiles[1].user_id}/northwind-sow.pdf`, file_size: 120944, mime_type: "application/pdf", project_id: projects[1].id, client_id: clients[1].id, version: 1, visibility: "project", created_at: now },
  ];

  // Issues (replaces bug-tracker context, scoped to projects).
  const issueDefs: { project_id: string; title: string; severity: string; status: string; assignee: number; task?: number }[] = [
    { project_id: projects[0].id, title: "Hero image shifts on Safari", severity: "high", status: "open", assignee: 2, task: 2 },
    { project_id: projects[0].id, title: "Form validation message clipped", severity: "medium", status: "in_progress", assignee: 1 },
    { project_id: projects[1].id, title: "App crashes on cold start", severity: "critical", status: "open", assignee: 2, task: 4 },
    { project_id: projects[1].id, title: "Location permission prompt missing", severity: "low", status: "resolved", assignee: 3 },
    { project_id: projects[2].id, title: "Chart tooltips overlap", severity: "medium", status: "resolved", assignee: 0 },
  ];
  const issues = issueDefs.map((d) => ({
    id: mkId(), project_id: d.project_id, task_id: d.task != null ? tasks[d.task].id : null,
    raised_by: teamProfiles[1].user_id, title: d.title, description: "Reported from QA review.",
    severity: d.severity, status: d.status, assignee_id: teamProfiles[d.assignee].user_id,
    created_at: now, resolved_at: d.status === "resolved" ? "2026-07-01T00:00:00Z" : null,
  }));

  // Attendance for the last 14 weekdays (drives attendance trend analytics).
  const attendance: unknown[] = [];
  for (let i = 14; i >= 1; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const dateStr = d.toISOString().slice(0, 10);
    teamProfiles.forEach((p, idx) => {
      const inH = 8 + (idx % 3);
      attendance.push({
        id: mkId(), user_id: p.user_id, work_date: dateStr,
        check_in: `${dateStr}T${String(inH).padStart(2, "0")}:15:00.000Z`,
        check_out: `${dateStr}T18:05:00.000Z`,
        status: idx % 5 === 4 ? "late" : "present",
        work_mode: idx % 3 === 1 ? "remote" : "office",
        notes: "", created_at: now, updated_at: now,
      });
    });
  }

  // Company channel + messages.
  const companyChannel = { id: mkId(), project_id: null, name: "General", type: "company" as const, created_at: now };
  const companyMemberIds = [teamProfiles[0].user_id, teamProfiles[1].user_id, teamProfiles[2].user_id, teamProfiles[3].user_id, teamProfiles[4].user_id];
  const messages = [
    { id: mkId(), channel_id: companyChannel.id, sender_id: teamProfiles[4].user_id, content: "Welcome to Markom Workplace! This is the company-wide channel.", file_id: null, created_at: now },
    { id: mkId(), channel_id: companyChannel.id, sender_id: teamProfiles[0].user_id, content: "Stand-up moved to 9:30am starting Monday.", file_id: null, created_at: now },
  ];

  writeRows("profiles", [...teamProfiles]);
  writeRows("user_roles", [...teamRoles]);
  writeRows("clients", clients);
  writeRows("projects", projects);
  writeRows("channels", [...projectChannels, companyChannel]);
  writeRows("project_members", projectMembers);
  writeRows("tasks", tasks);
  writeRows("task_checklist", checklist);
  writeRows("workplace_files", [...taskFiles, ...clientFiles]);
  writeRows("issues", issues);
  writeRows("attendance", attendance);

  // Leave types + 2026 balances: 11 casual + 11 sick per employee.
  const year = new Date().getFullYear();
  const leaveTypes = [
    { id: mkId(), name: "Casual Leave", default_annual_quota: 11, is_paid: true, created_at: now },
    { id: mkId(), name: "Sick Leave", default_annual_quota: 11, is_paid: true, created_at: now },
  ];
  const casualId = leaveTypes[0].id;
  const sickId = leaveTypes[1].id;
  const leaveBalances: { id: string; user_id: string; leave_type_id: string; total: number; used: number; year: number; created_at: string; updated_at: string }[] = [];
  teamProfiles.forEach((p) => {
    leaveBalances.push({ id: mkId(), user_id: p.user_id, leave_type_id: casualId, total: 11, used: 0, year, created_at: now, updated_at: now });
    leaveBalances.push({ id: mkId(), user_id: p.user_id, leave_type_id: sickId, total: 11, used: 0, year, created_at: now, updated_at: now });
  });
  writeRows("leave_types", leaveTypes);
  writeRows("leave_balances", leaveBalances);

  // Demo pending requests from direct reports so managers see approval work in dashboard.
  const leaveRequests = [
    { id: mkId(), user_id: teamProfiles[1].user_id, leave_type_id: casualId, from_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10), to_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10), reason: "Doctor appointment", is_wfh: false, status: "pending", approver_id: null, approver_comment: "", decided_at: null, created_at: now, updated_at: now },
    { id: mkId(), user_id: teamProfiles[3].user_id, leave_type_id: null, from_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10), to_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10), reason: "Working remotely while visiting parent", is_wfh: true, status: "pending", approver_id: null, approver_comment: "", decided_at: null, created_at: now, updated_at: now },
  ];
  writeRows("leave_requests", leaveRequests);
  writeRows("messages", messages);
  ensureChannelMembers(companyChannel.id, companyMemberIds);
  projectChannels.forEach((ch) => {
    const proj = projects.find((p) => p.id === ch.project_id)!;
    ensureChannelMembers(ch.id, projectMembers.filter((m) => m.project_id === proj.id).map((m) => m.user_id));
  });

  localStorage.setItem(SEED_KEY, "1");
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
    seedDemoData();
    const session = makeSession(email);
    createProfile(session.user);
    persistSession(session);
    return { data: { user: session.user, session }, error: null as MockError | null };
  },
  signUp: async (opts: {
    email: string;
    password: string;
    options?: { data?: { full_name?: string }; emailRedirectTo?: string };
  }) => {
    seedDemoData();
    const session = makeSession(opts.email, opts.options?.data?.full_name);
    createProfile(session.user);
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

// --- realtime (no-op; realtime chat is simulated via `storage` events) -------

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

// --- rpc ---------------------------------------------------------------------

async function handleRpc(name: keyof Functions, args?: unknown) {
  if (name === "get_team_members") {
    const profiles = readRows<"profiles">("profiles");
    const roles = readRows<"user_roles">("user_roles");
    const roleByUser = new Map(roles.map((r) => [r.user_id, r.role]));
    const members = profiles.map((p) => ({
      user_id: p.user_id,
      full_name: p.full_name,
      avatar_url: p.avatar_url || "",
      job_title: p.job_title || p.designation || "",
      role: roleByUser.get(p.user_id) || "user",
    }));
    return Promise.resolve({ data: members, error: null as MockError | null });
  }
  if (name === "has_role") {
    const { _role, _user_id } = (args || {}) as { _role?: string; _user_id?: string };
    const has = readRows<"user_roles">("user_roles").some((r) => r.user_id === _user_id && r.role === _role);
    return Promise.resolve({ data: has, error: null as MockError | null });
  }
  return Promise.resolve({ data: null, error: null as MockError | null });
}

// --- client ----------------------------------------------------------------

export const supabase = {
  from<T extends TableName>(table: T): MockBuilder<T> {
    return new MockBuilder<T>("select", false, table);
  },
  rpc: handleRpc,
  auth,
  storage,
  channel: (_name: string) => makeChannel(),
  removeChannel: async (_channel: unknown) => ({ error: null as MockError | null }),
};

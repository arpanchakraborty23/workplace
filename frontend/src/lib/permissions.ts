// Page-level permission keys + default matrix. Mirrors backend/app/core/roles.py.

export const PAGE_KEYS = [
  "home",
  "analytics",
  "ai_studio",
  "tasks",
  "worksheet",
  "calendar",
  "projects",
  "clients",
  "chat",
  "meetings",
  "files",
  "team",
  "attendance",
  "leaves",
  "performance",
  "settings",
] as const;

export type PageKey = (typeof PAGE_KEYS)[number];

export const PAGE_LABELS: Record<PageKey, string> = {
  home: "Home",
  analytics: "Analytics",
  ai_studio: "AI Studio",
  tasks: "My Tasks",
  worksheet: "Worksheet",
  calendar: "Calendar",
  projects: "Projects",
  clients: "Clients",
  chat: "Chat",
  meetings: "Meetings",
  files: "Files",
  team: "Employees",
  attendance: "Attendance",
  leaves: "Leave & WFH",
  performance: "HR & Performance Analysis",
  settings: "Settings",
};

export const ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  hr: "HR",
  manager: "Manager",
  team_lead: "Team Lead",
  employee: "Employee",
};

const allTrue = Object.fromEntries(PAGE_KEYS.map((k) => [k, true])) as Record<PageKey, boolean>;

export const DEFAULT_PERMISSIONS: Record<string, Record<PageKey, boolean>> = {
  admin: allTrue,
  hr: {
    home: true, analytics: true, ai_studio: false, tasks: true, worksheet: true, calendar: true,
    projects: true, clients: false, // HR has no access to clients; projects are scoped to involved ones
    chat: true, meetings: true, files: true,
    team: true, attendance: true, leaves: true,
    performance: true, settings: true,
  },
  // Manager gets everything EXCEPT AI Studio (admin-only by default;
  // grant it per-role or per-user in Settings → Access Control).
  manager: { ...allTrue, ai_studio: false },
  team_lead: {
    home: true, analytics: true, ai_studio: false, tasks: true, worksheet: true, calendar: true,
    projects: true, clients: false,
    chat: true, meetings: true, files: true,
    team: true, attendance: true, leaves: true,
    performance: true, settings: false,
  },
  employee: {
    home: true, analytics: false, ai_studio: false, tasks: true, worksheet: true, calendar: true,
    projects: false, clients: false,
    chat: true, meetings: true, files: true,
    team: false, attendance: false, leaves: false,
    performance: false, settings: true,
  },
};

const ROLE_RANK: Record<string, number> = { employee: 1, team_lead: 2, manager: 3, hr: 4, admin: 5 };

// Fallback used when the backend /api/permissions call is unavailable (stale
// backend or transient error) so users are never locked out of their defaults.
export function resolveFallbackPermissions(roles: string[]): Record<string, boolean> {
  const role = roles
    .slice()
    .sort((a, b) => (ROLE_RANK[b] ?? 0) - (ROLE_RANK[a] ?? 0))[0] ?? "employee";
  return { ...(DEFAULT_PERMISSIONS[role] ?? DEFAULT_PERMISSIONS.employee) };
}
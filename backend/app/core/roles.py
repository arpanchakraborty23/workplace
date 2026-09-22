"""Central RBAC roles + hierarchy — single source of truth.

Roles: admin > manager > team_lead > employee
- employee:   own workspace only (tasks, worksheet, attendance, chat, meetings)
- team_lead:  + projects they lead/are members of (no clients)
- manager:    + all projects and clients
- admin:      everything incl. role management
"""

ROLES = ("admin", "hr", "manager", "team_lead", "employee")

ROLE_RANK: dict[str, int] = {"employee": 1, "team_lead": 2, "manager": 3, "hr": 4, "admin": 5}

# Legacy aliases accepted on read (migrated to employee)
LEGACY_ALIASES: dict[str, str] = {"user": "employee", "moderator": "team_lead"}

# Tables blocked entirely for employees (they have their own workspace pages).
# `projects` is intentionally NOT blocked: employees may read the projects they
# are connected to (lead / member / assignee) — scoping is enforced in generic.py.
# NOTE: leave_types + company_holidays are READABLE by everyone (needed to apply
# for leave and show holidays on the calendar) but writes are admin-only via
# ADMIN_ONLY_WRITE_TABLES below.
# `clients` is scoped in generic.py: users only read clients for projects they deal with.
EMPLOYEE_BLOCKED_TABLES = {"project_members"}

# Tables readable by all authenticated users, but only admin (or HR where permitted) may create/update/delete.
ADMIN_ONLY_WRITE_TABLES = {"leave_types", "company_holidays", "company_settings"}

# Tables blocked for team_lead (clients scoped dynamically via generic.py)
TEAM_LEAD_BLOCKED_TABLES: set[str] = set()

# Tables blocked for HR (clients scoped dynamically via generic.py)
HR_BLOCKED_TABLES: set[str] = set()

# ---------------------------------------------------------------
# Page-level permissions (frontend navigation + route gating)
# ---------------------------------------------------------------
# All pages that can be permission-gated. Admin is special: it always
# has full access regardless of role_permissions rows (admin can only
# lose access to a page via an explicit user_permissions.granted=false).
PAGE_KEYS = (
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
)

# Fallback defaults used when no role_permissions row is stored for a role+page.
# Admin-row paths (home/tasks/worksheet/calendar/chat/meetings/files) map here —
# these are always granted via the `admin` override in resolve_permissions,
# but listing them keeps the matrix complete.
DEFAULT_PERMISSIONS: dict[str, dict[str, bool]] = {
    "admin": {k: True for k in PAGE_KEYS},
    "hr": {
        "home": True,
        "analytics": True,
        "ai_studio": True,  # HR has full access to AI Studio & Policy AI
        "tasks": True,
        "worksheet": True,
        "calendar": True,
        "projects": True,  # Scoped strictly to projects HR is involved in (enforced in API)
        "clients": False,  # Blocked: HR has zero access to clients
        "chat": True,
        "meetings": True,
        "files": True,
        "team": True,
        "attendance": True,
        "leaves": True,
        "performance": True,
        "settings": True,
    },
    # Manager gets everything EXCEPT AI Studio (admin-only by default).
    "manager": {k: (k != "ai_studio") for k in PAGE_KEYS},
    "team_lead": {
        "home": True,
        "analytics": True,
        "ai_studio": False,  # Admin-only by default; grant via Settings → Access Control
        "tasks": True,
        "worksheet": True,
        "calendar": True,
        "projects": True,
        "clients": False,
        "chat": True,
        "meetings": True,
        "files": True,
        "team": True,
        "attendance": True,
        "leaves": True,
        "performance": True,
        "settings": True,
    },
    "employee": {
        "home": True,
        "analytics": False,
        "ai_studio": False,  # Admin-only by default; grant via Settings → Access Control
        "tasks": True,
        "worksheet": True,
        "calendar": True,
        "projects": False,
        "clients": False,
        "chat": True,
        "meetings": True,
        "files": True,
        "team": False,
        "attendance": False,
        "leaves": False,
        "performance": False,
        "settings": True,
    },
}


def resolve_permissions(
    roles: list[str],
    role_rows: list[tuple[str, str, bool]],  # (role, page_key, granted) from role_permissions
    user_rows: list[tuple[str, str, bool]],  # (user_id, page_key, granted) from user_permissions
    user_id: str = "",
) -> dict[str, bool]:
    """Compute the effective page permissions for a user.

    Precedence (highest wins):
      1. user_permissions override for this user (grant OR deny — works for admins too)
      2. admin: always True (admins can only be restricted via a user override)
      3. role_permissions row for the user's primary role
      4. DEFAULT_PERMISSIONS fallback for that role
    """
    role_map = {(r, pk): g for r, pk, g in role_rows}
    user_map = {pk: g for uid, pk, g in user_rows if uid == user_id}

    # Pick the highest-ranking role the user holds
    role = max(
        (normalize_role(r) for r in roles), key=lambda r: ROLE_RANK.get(r, 0), default="employee"
    )

    result: dict[str, bool] = {}
    for pk in PAGE_KEYS:
        # 1. explicit per-user override (grant or deny)
        if pk in user_map:
            result[pk] = user_map[pk]
            continue
        # 2. admin always has access unless explicitly denied above
        if role == "admin":
            result[pk] = True
            continue
        # 3. role_permissions override
        if (role, pk) in role_map:
            result[pk] = role_map[(role, pk)]
            continue
        # 4. default
        result[pk] = DEFAULT_PERMISSIONS.get(role, {}).get(pk, False)
    return result


def normalize_role(role: str | None) -> str:
    """Map legacy role names to current ones."""
    if not role:
        return "employee"
    normalized = LEGACY_ALIASES.get(role, role)
    return normalized if normalized in ROLES else "employee"


def is_privileged(roles: list[str]) -> bool:
    """manager/admin — full projects+clients access."""
    return any(r in ("admin", "manager") for r in roles)


def max_rank(roles: list[str]) -> int:
    return max((ROLE_RANK.get(normalize_role(r), 0) for r in roles), default=0)

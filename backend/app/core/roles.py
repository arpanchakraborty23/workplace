"""Central RBAC roles + hierarchy — single source of truth.

Roles: admin > manager > team_lead > employee
- employee:   own workspace only (tasks, worksheet, attendance, chat, meetings)
- team_lead:  + projects they lead/are members of (no clients)
- manager:    + all projects and clients
- admin:      everything incl. role management
"""

ROLES = ("admin", "manager", "team_lead", "employee")

ROLE_RANK: dict[str, int] = {"employee": 1, "team_lead": 2, "manager": 3, "admin": 4}

# Legacy aliases accepted on read (migrated to employee)
LEGACY_ALIASES: dict[str, str] = {"user": "employee", "moderator": "team_lead"}

# Tables blocked entirely for employees (they have their own workspace pages).
# `projects` is intentionally NOT blocked: employees may read the projects they
# are connected to (lead / member / assignee) — scoping is enforced in generic.py.
# NOTE: leave_types + company_holidays are READABLE by everyone (needed to apply
# for leave and show holidays on the calendar) but writes are admin-only via
# ADMIN_ONLY_WRITE_TABLES below.
EMPLOYEE_BLOCKED_TABLES = {"clients", "project_members"}

# Tables readable by all authenticated users, but only admin may create/update/delete.
ADMIN_ONLY_WRITE_TABLES = {"leave_types", "company_holidays"}

# Tables blocked for team_lead (clients are manager/admin only)
TEAM_LEAD_BLOCKED_TABLES = {"clients"}


def normalize_role(role: str | None) -> str:
    """Map legacy role names to current ones."""
    if not role:
        return "employee"
    return LEGACY_ALIASES.get(role, role)


def is_privileged(roles: list[str]) -> bool:
    """manager/admin — full projects+clients access."""
    return any(r in ("admin", "manager") for r in roles)


def max_rank(roles: list[str]) -> int:
    return max((ROLE_RANK.get(normalize_role(r), 0) for r in roles), default=0)

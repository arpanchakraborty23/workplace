"""Project CRUD & analytics — role-gated.

GET /api/projects        — list projects (role-gated via generic.py already)
GET /api/projects/analytics  — KPI + chart data for dashboard (manager/team_lead/admin)
"""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import and_, desc, func, or_, select, true
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ist import now_ist
from app.core.roles import is_privileged, normalize_role
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.project import Project, ProjectMember
from app.models.task import Task

router = APIRouter(prefix="/api", tags=["projects"])


@router.get("", name="list_projects")
async def list_projects(
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """List projects respecting role gating (enforced by generic.py TABLE_MAP)."""
    from app.models.project import Project as _Project

    stmt = select(_Project)
    role = normalize_role(user.get("role"))
    if role == "team_lead" and not is_privileged(user.get("roles", [])):
        uid = user.get("user_id")
        subq = select(Project.id).where(
            or_(
                Project.lead_id == uid,
                Project.id.in_(
                    select(ProjectMember.project_id).where(ProjectMember.user_id == uid)
                ),
            )
        )
        stmt = stmt.where(Project.id.in_(subq))
    res = await db.execute(stmt)
    return res.scalars().all()


@router.get("/analytics", name="projects_analytics")
async def projects_analytics(
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Analytics KPI + chart data for Projects page.

    Access: admin / manager / team_lead only.
    Returns dict with KPI cards and chart data for the analysis strip.
    """
    role = normalize_role(user.get("role"))
    if not is_privileged(user.get("roles", [])) and role not in ("employee",):
        raise HTTPException(
            status_code=403, detail="Forbidden: analytics require manager/team_lead/admin access"
        )

    uid = user.get("user_id")

    # ---- Determine which projects this user can see ----
    if role == "team_lead" and not is_privileged(user.get("roles", [])):
        my_project_ids = (
            (
                await db.execute(
                    select(Project.id).where(
                        or_(
                            Project.lead_id == uid,
                            Project.id.in_(
                                select(ProjectMember.project_id).where(ProjectMember.user_id == uid)
                            ),
                        )
                    )
                )
            )
            .scalars()
            .all()
        )
    else:
        my_project_ids = (await db.execute(select(Project.id))).scalars().all()

    # ---- KPI queries ----
    # Total projects (all, or filtered for team_lead)
    if role == "team_lead" and not is_privileged(user.get("roles", [])):
        total_projects = len(my_project_ids)
    else:
        total_projects = (await db.execute(select(func.count(Project.id)))).scalar_one()

    # Projects by status (from all accessible projects)
    status_rows = (
        await db.execute(
            select(Project.status, func.count(Project.id).label("cnt"))
            .where(Project.id.in_(my_project_ids) if my_project_ids else true())
            .group_by(Project.status)
        )
    ).all()
    status_map = {s or "unknown": c for s, c in status_rows}

    active_projects = status_map.get("active", 0) + status_map.get("in_progress", 0)
    on_hold_projects = status_map.get("on_hold", 0)
    completed_projects = status_map.get("completed", 0)

    # ---- Tasks aggregation over accessible projects ----
    if role == "team_lead" and not is_privileged(user.get("roles", [])):
        task_total = (
            await db.execute(
                select(func.count(Task.id))
                .select_from(Task)
                .where(Task.project_id.in_(my_project_ids))
            )
        ).scalar_one()
    else:
        task_total = (await db.execute(select(func.count(Task.id)))).scalar_one()

    # Completed tasks (status='done')
    completed_total = (
        await db.execute(
            select(func.count(Task.id))
            .select_from(Task)
            .where(
                and_(
                    Task.project_id.in_(my_project_ids) if my_project_ids else true(),
                    Task.status == "done",
                )
            )
        )
    ).scalar_one()

    # Overdue tasks (due_date < now and not done)
    try:
        overdue_total = (
            await db.execute(
                select(func.count(Task.id))
                .select_from(Task)
                .where(
                    and_(
                        Task.project_id.in_(my_project_ids) if my_project_ids else true(),
                        Task.due_date < now_ist(),
                        Task.status != "done",
                    )
                )
            )
        ).scalar_one()
    except Exception:
        # Fallback: tasks with due_date in the past and not done
        overdue_total = (
            await db.execute(
                select(func.count(Task.id))
                .select_from(Task)
                .where(and_(Task.due_date < func.current_timestamp(), Task.status != "done"))
            )
        ).scalar_one()

    # ---- Chart data ----
    # Status distribution donut
    status_rows2 = (
        await db.execute(
            select(Project.status, func.count(Project.id).label("cnt"))
            .where(Project.id.in_(my_project_ids) if my_project_ids else true())
            .group_by(Project.status)
        )
    ).all()
    status_labels = [s or "unknown" for s, _ in status_rows2]
    status_values = [c for _, c in status_rows2]

    # Tasks per project bar (top 8 projects by task count)
    tasks_proj_rows = (
        await db.execute(
            select(Project.name, func.count(Task.id).label("task_cnt"))
            .select_from(Project)
            .outerjoin(Task, Task.project_id == Project.id)
            .where(Project.id.in_(my_project_ids) if my_project_ids else true())
            .group_by(Project.id)
            .order_by(desc(func.count(Task.id)))
            .limit(8)
        )
    ).all()
    proj_names = [n or "—" for n, _ in tasks_proj_rows]
    proj_task_counts = [c or 0 for _, c in tasks_proj_rows]

    # Project completion percentages (top 8) — SQLAlchemy-compatible
    from sqlalchemy import case

    proj_comp_rows = (
        await db.execute(
            select(
                Project.id,
                Project.name,
                func.count(Task.id).label("total"),
                func.count(case((Task.status == "done", 1))).label("done"),
            )
            .outerjoin(Task, Task.project_id == Project.id)
            .where(Project.id.in_(my_project_ids) if my_project_ids else true())
            .group_by(Project.id)
            .limit(8)
        )
    ).all()

    comp_labels = []
    comp_data = []
    for pid, name, total, done in proj_comp_rows:
        pct = round((done / total * 100) if total and total > 0 else 0, 1)
        comp_labels.append(name or f"Project {str(pid)[:8]}")
        comp_data.append(pct)

    return {
        # KPI cards
        "kpis": {
            "total_projects": total_projects,
            "active_projects": active_projects,
            "on_hold_projects": on_hold_projects,
            "completed_projects": completed_projects,
            "total_tasks": task_total,
            "completed_tasks": completed_total,
            "overdue_tasks": overdue_total,
        },
        # Chart data
        "chart": {
            "status_labels": status_labels,
            "status_values": status_values,
            "tasks_per_project_labels": proj_names,
            "tasks_per_project_data": proj_task_counts,
            "project_completion_labels": comp_labels,
            "project_completion_data": comp_data,
        },
    }

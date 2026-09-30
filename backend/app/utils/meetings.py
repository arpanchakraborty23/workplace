from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import is_privileged
from app.models.project import Project, ProjectMember
from app.models.task import Task, TaskAssignee


async def _can_access_client(db: AsyncSession, user: dict, client_id: str | None) -> bool:
    if not client_id:
        return True
    roles = user.get("roles", [])
    if is_privileged(roles) or any(r in ("admin", "manager") for r in roles):
        return True
    uid = user.get("user_id")
    has_proj = (
        (
            await db.execute(
                select(Project.id).where(
                    Project.client_id == client_id,
                    or_(
                        Project.lead_id == uid,
                        Project.created_by == uid,
                        Project.id.in_(
                            select(ProjectMember.project_id).where(ProjectMember.user_id == uid)
                        ),
                    ),
                )
            )
        )
        .scalars()
        .first()
    )
    if has_proj is not None:
        return True

    # Also check if user has tasks in a project belonging to this client
    has_task_proj = (
        (
            await db.execute(
                select(Project.id).where(
                    Project.client_id == client_id,
                    Project.id.in_(
                        select(Task.project_id).where(
                            Task.id.in_(
                                select(TaskAssignee.task_id).where(TaskAssignee.user_id == uid)
                            )
                        )
                    ),
                )
            )
        )
        .scalars()
        .first()
    )
    return has_task_proj is not None


ROOM_PREFIX = {"call": "call", "meeting": "mtg", "project": "proj"}


def _room_name(kind: str, meeting_id: str, extra: str | None = None) -> str:
    prefix = ROOM_PREFIX.get(kind, "mtg")
    return f"{prefix}:{meeting_id}" + (f":{extra}" if extra else "")

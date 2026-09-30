import asyncio
import uuid
from datetime import datetime

from sqlalchemy import select

from app.core.security import hash_password
from app.db.session import async_session
from app.models.hr import LeaveBalance, LeaveType
from app.models.project import Client, Project
from app.models.task import Task, TaskAssignee
from app.models.user import Profile, UserAccount, UserRole
from app.models.workplace import Channel, ChannelMember

colleagues = [
    {
        "full_name": "Priya Patel",
        "email": "priya@markom.app",
        "role": "manager",
        "department": "Engineering",
        "designation": "Engineering Manager",
    },
    {
        "full_name": "Alex Rivera",
        "email": "alex@markom.app",
        "role": "user",
        "department": "Engineering",
        "designation": "Product Engineer",
    },
    {
        "full_name": "Sam Chen",
        "email": "sam@markom.app",
        "role": "user",
        "department": "Engineering",
        "designation": "Frontend Engineer",
    },
    {
        "full_name": "Jordan Lee",
        "email": "jordan@markom.app",
        "role": "user",
        "department": "Design",
        "designation": "Product Designer",
    },
    {
        "full_name": "Maya Rao",
        "email": "maya@markom.app",
        "role": "manager",
        "department": "People",
        "designation": "HR Manager",
    },
]

clients_cfg: list[dict[str, str]] = [
    {"name": "Acme Corp", "status": "active", "contact_person": "Ada Lovelace"},
    {"name": "Northwind Ltd", "status": "active", "contact_person": "Bob Stone"},
    {"name": "Skyline Media", "status": "prospect", "contact_person": "Cara Lee"},
]

proj_cfg: list[dict[str, str | None]] = [
    {
        "name": "Website Redesign",
        "client": "Acme Corp",
        "status": "active",
        "priority": "high",
        "lead": "Priya Patel",
    },
    {
        "name": "Mobile App",
        "client": "Northwind Ltd",
        "status": "active",
        "priority": "medium",
        "lead": "Alex Rivera",
    },
    {
        "name": "Internal Dashboard",
        "client": None,
        "status": "completed",
        "priority": "low",
        "lead": "Priya Patel",
    },
]

tasks_cfg = [
    {
        "title": "Homepage hero redesign",
        "project": "Website Redesign",
        "assignees": ["Jordan Lee"],
        "status": "done",
        "priority": "high",
        "task_type": "design",
    },
    {
        "title": "Checkout flow implementation",
        "project": "Website Redesign",
        "assignees": ["Alex Rivera", "Sam Chen"],
        "status": "in_progress",
        "priority": "high",
        "task_type": "engineering",
    },
    {
        "title": "Brand tokens in Tailwind config",
        "project": "Website Redesign",
        "assignees": ["Sam Chen"],
        "status": "todo",
        "priority": "medium",
        "task_type": "engineering",
    },
    {
        "title": "SEO meta strategy doc",
        "project": "Website Redesign",
        "assignees": ["Maya Rao"],
        "status": "blocked",
        "priority": "medium",
        "task_type": "marketing",
    },
    {
        "title": "Mobile onboarding flow",
        "project": "Mobile App",
        "assignees": ["Jordan Lee", "Alex Rivera"],
        "status": "todo",
        "priority": "high",
        "task_type": "design",
    },
    {
        "title": "Usage analytics module",
        "project": "Internal Dashboard",
        "assignees": ["Sam Chen"],
        "status": "in_progress",
        "priority": "medium",
        "task_type": "engineering",
    },
]


def _seed_profiles(db) -> dict[str, str]:
    uid_map = {c["full_name"]: str(uuid.uuid4()) for c in colleagues}

    db.add_all(
        [
            Profile(
                user_id=uid_map[c["full_name"]],
                full_name=c["full_name"],
                email=c["email"],
                department=c["department"],
                designation=c["designation"],
                employment_type="full-time",
            )
            for c in colleagues
        ]
    )

    db.add_all([UserRole(user_id=uid_map[c["full_name"]], role=c["role"]) for c in colleagues])
    db.add_all(
        [
            UserAccount(
                email=c["email"],
                password_hash=hash_password("password123"),
                user_id=uid_map[c["full_name"]],
            )
            for c in colleagues
        ]
    )

    return uid_map


def _seed_clients(db) -> dict[str, str]:
    client_ids = {cfg["name"]: str(uuid.uuid4()) for cfg in clients_cfg}
    db.add_all(
        [
            Client(
                id=client_ids[c["name"]],
                name=c["name"],
                status=c["status"],
                contact_person=c["contact_person"],
            )
            for c in clients_cfg
        ]
    )
    return client_ids


def _seed_projects(db, uid_map, client_ids) -> dict[str, str]:
    proj_ids = {str(pc["name"]): str(uuid.uuid4()) for pc in proj_cfg}
    db.add_all(
        [
            Project(
                id=proj_ids[str(pc["name"])],
                name=pc["name"],
                status=pc["status"],
                priority=pc["priority"],
                client_id=client_ids.get(pc["client"]),  # type: ignore[arg-type]
                client_name=pc["client"],
                lead_id=uid_map.get(pc["lead"]),
                created_by=uid_map["Priya Patel"],
            )
            for pc in proj_cfg
        ]
    )
    return proj_ids


def _seed_channels(db, uid_map, proj_ids):
    company_id = str(uuid.uuid4())
    db.add(Channel(id=company_id, name="General", type="company"))
    db.add_all([ChannelMember(channel_id=company_id, user_id=uid) for uid in uid_map.values()])

    pnames = ["Website Redesign", "Mobile App"]
    cids = {pname: str(uuid.uuid4()) for pname in pnames}
    db.add_all(
        [
            Channel(id=cids[pname], name=pname, type="project", project_id=proj_ids[pname])
            for pname in pnames
        ]
    )

    for pname in pnames:
        db.add_all(
            [
                ChannelMember(channel_id=cids[pname], user_id=uid_map[m])
                for m in ["Priya Patel", "Alex Rivera", "Sam Chen", "Jordan Lee"]
            ]
        )


async def _seed_tasks(db, uid_map, proj_ids):
    for tc in tasks_cfg:
        t = Task(
            title=tc["title"],
            project_id=proj_ids.get(tc["project"]),
            created_by=uid_map["Priya Patel"],
            status=tc["status"],
            priority=tc["priority"],
            task_type=tc["task_type"],
        )
        db.add(t)
        await db.flush()
        db.add_all(
            [
                TaskAssignee(task_id=t.id, user_id=uid_map[a])
                for a in tc.get("assignees", [])
                if a in uid_map
            ]
        )


def _seed_leaves(db, uid_map):
    lt1, lt2 = str(uuid.uuid4()), str(uuid.uuid4())
    db.add_all(
        [
            LeaveType(id=lt1, name="Casual Leave", default_annual_quota=11),
            LeaveType(id=lt2, name="Sick Leave", default_annual_quota=11),
        ]
    )
    year = datetime.utcnow().year

    db.add_all(
        [
            LeaveBalance(user_id=uid, leave_type_id=lt, total=11, used=0, year=year)
            for uid in uid_map.values()
            for lt in (lt1, lt2)
        ]
    )


async def seed(db):
    if (await db.execute(select(Profile))).scalars().first():
        print("Seed skipped: profiles already exist")
        return

    uid_map = _seed_profiles(db)
    client_ids = _seed_clients(db)
    proj_ids = _seed_projects(db, uid_map, client_ids)
    await db.flush()

    _seed_channels(db, uid_map, proj_ids)
    await _seed_tasks(db, uid_map, proj_ids)
    _seed_leaves(db, uid_map)

    await db.commit()
    print("Seed complete")


if __name__ == "__main__":
    asyncio.run(seed(async_session()))

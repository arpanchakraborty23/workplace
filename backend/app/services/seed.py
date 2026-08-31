"""Seed demo data — port of client.ts seedDemoData + seedWorksheet using dict-driven configs."""

import uuid
from datetime import datetime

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

seed_days = [
    {
        "back": 3,
        "worked": [
            {"time": "09:15", "description": "Stand-up and sprint review"},
            {"time": "10:00", "description": "Homepage hero redesign"},
            {"time": "14:30", "description": "Brand tokens in Tailwind config"},
        ],
        "blockers": "",
    },
    {
        "back": 2,
        "worked": [
            {"time": "09:00", "description": "Reviewed PRs from the team"},
            {"time": "11:00", "description": "Checkout flow implementation"},
            {"time": "15:00", "description": "SEO meta strategy doc"},
        ],
        "blockers": "Awaiting design sign-off on hero",
    },
    {
        "back": 1,
        "worked": [
            {"time": "08:45", "description": "Bug triage and QA review"},
            {"time": "10:30", "description": "Usage analytics module"},
        ],
        "blockers": "",
    },
]


async def seed(db):
    from sqlalchemy import select

    from app.core.security import hash_password
    from app.models.hr import LeaveBalance, LeaveType
    from app.models.project import Client, Project
    from app.models.task import Task, TaskAssignee
    from app.models.user import Profile, UserAccount, UserRole
    from app.models.workplace import Channel, ChannelMember

    # Guard
    existing = await db.execute(select(Profile))
    if existing.scalars().first():
        print("Seed skipped: profiles already exist")
        return

    uid_map: dict[str, str] = {}
    for c in colleagues:
        uid = str(uuid.uuid4())
        uid_map[c["full_name"]] = uid
        db.add(
            Profile(
                user_id=uid,
                full_name=c["full_name"],
                email=c["email"],
                department=c["department"],
                designation=c["designation"],
                employment_type="full-time",
            )
        )
        db.add(UserRole(user_id=uid, role=c["role"]))
        db.add(
            UserAccount(email=c["email"], password_hash=hash_password("password123"), user_id=uid)
        )

    # Clients dict-driven
    clients_cfg = [
        {"name": "Acme Corp", "status": "active", "contact_person": "Ada Lovelace"},
        {"name": "Northwind Ltd", "status": "active", "contact_person": "Bob Stone"},
        {"name": "Skyline Media", "status": "prospect", "contact_person": "Cara Lee"},
    ]
    client_ids: dict[str, str] = {}
    for cfg in clients_cfg:
        cid = str(uuid.uuid4())
        client_ids[cfg["name"]] = cid
        db.add(
            Client(
                id=cid, name=cfg["name"], status=cfg["status"], contact_person=cfg["contact_person"]
            )
        )

    # Projects
    proj_cfg = [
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
    proj_ids: dict[str, str] = {}
    for pc in proj_cfg:
        pid = str(uuid.uuid4())
        proj_ids[pc["name"]] = pid
        db.add(
            Project(
                id=pid,
                name=pc["name"],
                status=pc["status"],
                priority=pc["priority"],
                client_id=client_ids.get(pc["client"]),
                client_name=pc["client"],
                lead_id=uid_map.get(pc["lead"]),
                created_by=uid_map["Priya Patel"],
            )
        )

    await db.flush()

    # Channels + members
    company_id = str(uuid.uuid4())
    db.add(Channel(id=company_id, name="General", type="company"))
    for uid in uid_map.values():
        db.add(ChannelMember(channel_id=company_id, user_id=uid))
    for pname in ["Website Redesign", "Mobile App"]:
        cid = str(uuid.uuid4())
        db.add(Channel(id=cid, name=pname, type="project", project_id=proj_ids[pname]))
        for m in ["Priya Patel", "Alex Rivera", "Sam Chen", "Jordan Lee"]:
            db.add(ChannelMember(channel_id=cid, user_id=uid_map[m]))

    # Tasks dict-driven with multi-assignee support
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
    for tc in tasks_cfg:
        db.add(
            Task(
                title=tc["title"],
                project_id=proj_ids.get(tc["project"]),
                created_by=uid_map["Priya Patel"],
                status=tc["status"],
                priority=tc["priority"],
                task_type=tc["task_type"],
            )
        )
        # Add multi-assignees
        for assignee_name in tc.get("assignees", []):
            assignee_uid = uid_map.get(assignee_name)
            if assignee_uid:
                db.add(
                    TaskAssignee(
                        task_id=db.execute(select(Task).where(Task.title == tc["title"]))
                        .scalar()
                        .id,
                        user_id=assignee_uid,
                    )
                )

    # Leave types + balances
    lt1, lt2 = str(uuid.uuid4()), str(uuid.uuid4())
    db.add(LeaveType(id=lt1, name="Casual Leave", default_annual_quota=11))
    db.add(LeaveType(id=lt2, name="Sick Leave", default_annual_quota=11))
    year = datetime.utcnow().year
    for uid in uid_map.values():
        for lt in (lt1, lt2):
            db.add(LeaveBalance(user_id=uid, leave_type_id=lt, total=11, used=0, year=year))

    await db.commit()
    print("Seed complete")


if __name__ == "__main__":
    import asyncio

    from app.db.session import async_session

    asyncio.run(seed(async_session()))

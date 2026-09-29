
from pydantic import BaseModel


class EmployeeUpdate(BaseModel):
    full_name: str | None = None
    designation: str | None = None
    department: str | None = None
    employment_type: str | None = None
    join_date: str | None = None
    phone: str | None = None
    email: str | None = None
    manager_id: str | None = None
    role: str | None = None  # admin/manager/team_lead/employee
    avatar_url: str | None = None
    job_title: str | None = None


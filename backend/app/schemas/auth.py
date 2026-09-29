from pydantic import BaseModel, EmailStr


class SignUpRequest(BaseModel):
    email: EmailStr
    password: str
    full_name: str | None = None


class SignInRequest(BaseModel):
    email: EmailStr
    password: str


class AuthUser(BaseModel):
    id: str
    email: str
    full_name: str | None = None


class AuthResponse(BaseModel):
    user: AuthUser
    access_token: str
    token_type: str = "bearer"
    roles: list[str] = []


class InviteRequest(BaseModel):
    email: EmailStr
    full_name: str
    password: str
    role: str = "employee"
    department: str | None = None
    designation: str | None = None
    manager_id: str | None = None
    emp_no: str | None = None
    join_date: str | None = None
    employment_type: str | None = None
    job_title: str | None = None


class ResetRequest(BaseModel):
    email: EmailStr
    new_password: str | None = None


class BlockUserRequest(BaseModel):
    user_id: str
    blocked: bool = True


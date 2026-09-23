
def _allowed_fields(requester_roles: list[str], is_self: bool) -> set[str]:
    # Dict dispatch: admin and hr get full fields, self gets self set, else minimal
    if "admin" in requester_roles or "hr" in requester_roles:
        return FIELD_POLICY["admin"]
    if is_self:
        return FIELD_POLICY["self"]
    return set()  # non-admin/hr editing others = forbidden

FIELD_POLICY: dict[str, set[str]] = {
    "self": {
        "full_name",
        "designation",
        "department",
        "employment_type",
        "join_date",
        "phone",
        "email",
        "avatar_url",
        "job_title",
    },
    "admin": {
        "full_name",
        "designation",
        "department",
        "employment_type",
        "join_date",
        "phone",
        "email",
        "manager_id",
        "role",
        "avatar_url",
        "job_title",
    },
    "manager": {
        "full_name",
        "designation",
        "department",
        "phone",
        "avatar_url",
        "job_title",
    },  # managers cannot change role/manager_id except via admin
}

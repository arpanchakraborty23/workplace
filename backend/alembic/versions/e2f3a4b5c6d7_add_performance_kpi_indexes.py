"""add indexes backing performance KPI queries

Revision ID: e2f3a4b5c6d7
Revises: d1e2f3a4b5c6
Create Date: 2026-09-29

"""

from collections.abc import Sequence

from alembic import op

revision: str = "e2f3a4b5c6d7"
down_revision: str | None = "d1e2f3a4b5c6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(
        op.f("ix_task_comments_user_id"), "task_comments", ["user_id"], unique=False
    )
    op.create_index(
        op.f("ix_daily_logs_user_id_log_date"),
        "daily_logs",
        ["user_id", "log_date"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_daily_logs_user_id_log_date"), table_name="daily_logs")
    op.drop_index(op.f("ix_task_comments_user_id"), table_name="task_comments")

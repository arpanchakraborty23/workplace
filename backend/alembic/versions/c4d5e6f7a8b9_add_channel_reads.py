"""add channel_reads for chat unread badges

Revision ID: c4d5e6f7a8b9
Revises: a1b2c3d4e5f6
Create Date: 2026-09-22

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c4d5e6f7a8b9"
down_revision: str | None = "a1b2c3d4e5f6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "channel_reads",
        sa.Column("channel_id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("last_read_at", sa.DateTime(), nullable=True),
        sa.PrimaryKeyConstraint("channel_id", "user_id"),
    )
    op.create_index(
        op.f("ix_channel_reads_channel_id"), "channel_reads", ["channel_id"], unique=False
    )
    op.create_index(op.f("ix_channel_reads_user_id"), "channel_reads", ["user_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_channel_reads_user_id"), table_name="channel_reads")
    op.drop_index(op.f("ix_channel_reads_channel_id"), table_name="channel_reads")
    op.drop_table("channel_reads")

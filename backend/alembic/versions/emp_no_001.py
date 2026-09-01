"""add emp_no to profiles

Revision ID: emp_no_001
Revises:
Create Date: 2026-09-01
"""

import sqlalchemy as sa

from alembic import op

revision = "emp_no_001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("profiles", sa.Column("emp_no", sa.String(), nullable=True))


def downgrade() -> None:
    op.drop_column("profiles", "emp_no")

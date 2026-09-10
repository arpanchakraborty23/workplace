"""ai_usage_prompt_audit

Revision ID: a1b2c3d4e5f6
Revises: 7905c4a049f4
Create Date: 2026-09-10

Adds per-request audit columns so the AI Usage dashboard can show
WHICH user gave WHAT input, on WHICH model, at WHAT INR cost:
  - ai_usage_logs.user_email (nullable VARCHAR)
  - ai_usage_logs.prompt_preview (nullable TEXT, first ~500 chars of input)
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a1b2c3d4e5f6"
down_revision: Union[str, None] = "7905c4a049f4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("ai_usage_logs", sa.Column("user_email", sa.String(), nullable=True))
    op.add_column("ai_usage_logs", sa.Column("prompt_preview", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("ai_usage_logs", "prompt_preview")
    op.drop_column("ai_usage_logs", "user_email")

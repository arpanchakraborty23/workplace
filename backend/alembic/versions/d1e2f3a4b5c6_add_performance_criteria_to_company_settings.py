"""add performance criteria columns to company_settings

Admin-owned scoring criteria (score weights, tier cutoffs, KPI targets)
stored as TEXT JSON, following the user_settings.preferences precedent
for SQLite/Postgres portability. Parsed as dicts in the API layer.

Revision ID: d1e2f3a4b5c6
Revises: c4d5e6f7a8b9
Create Date: 2026-09-29

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d1e2f3a4b5c6"
down_revision: str | None = "c4d5e6f7a8b9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "company_settings", sa.Column("score_weights_json", sa.Text(), nullable=True)
    )
    op.add_column(
        "company_settings", sa.Column("tier_cutoffs_json", sa.Text(), nullable=True)
    )
    op.add_column(
        "company_settings", sa.Column("kpi_targets_json", sa.Text(), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("company_settings", "kpi_targets_json")
    op.drop_column("company_settings", "tier_cutoffs_json")
    op.drop_column("company_settings", "score_weights_json")

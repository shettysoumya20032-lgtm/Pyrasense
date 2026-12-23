"""Wind Shift: scheduled disruptions on sim configs, 'disrupt' operator action.

Revision ID: 5b1f3c9d2e7a
Revises: 0d621ca717c9
Create Date: 2026-12-20

SQLite cannot alter a CHECK constraint in place, so sim_operator_actions is rebuilt with
batch mode from an explicit table definition (rows are copied). Postgres alters it directly.
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "5b1f3c9d2e7a"
down_revision = "0d621ca717c9"
branch_labels = None
depends_on = None

JSON = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")
OLD = ("request_monitoring", "verify", "dismiss", "dispatch", "set_strategy")
NEW = OLD + ("disrupt",)


def _in(values) -> str:
    return "action IN (" + ",".join(f"'{v}'" for v in values) + ")"


def _actions_table(values) -> sa.Table:
    return sa.Table(
        "sim_operator_actions", sa.MetaData(),
        sa.Column("id", sa.BigInteger().with_variant(sa.Integer(), "sqlite"), autoincrement=True, nullable=False),
        sa.Column("run_id", sa.Text(), nullable=False),
        sa.Column("tick", sa.Integer(), nullable=False),
        sa.Column("action", sa.Text(), nullable=False),
        sa.Column("target_id", sa.Text(), nullable=False),
        sa.Column("payload", JSON, nullable=False),
        sa.Column("actor", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(_in(values), name="ck_sim_operator_actions_action"),
        sa.ForeignKeyConstraint(["run_id"], ["sim_runs.id"], name="fk_sim_operator_actions_run_id_sim_runs",
                                ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_sim_operator_actions"),
        sa.Index("ix_sim_actions_run_tick", "run_id", "tick"),
    )


def _set_actions(values) -> None:
    if op.get_bind().dialect.name == "sqlite":
        with op.batch_alter_table("sim_operator_actions", recreate="always",
                                  copy_from=_actions_table(values)):
            pass
    else:
        op.drop_constraint("ck_sim_operator_actions_action", "sim_operator_actions", type_="check")
        op.create_check_constraint("ck_sim_operator_actions_action", "sim_operator_actions", _in(values))


def upgrade() -> None:
    op.add_column("sim_configs", sa.Column("disruptions", JSON, nullable=False, server_default=sa.text("'[]'")))
    _set_actions(NEW)


def downgrade() -> None:
    op.execute("DELETE FROM sim_operator_actions WHERE action = 'disrupt'")
    _set_actions(OLD)
    with op.batch_alter_table("sim_configs") as batch:
        batch.drop_column("disruptions")

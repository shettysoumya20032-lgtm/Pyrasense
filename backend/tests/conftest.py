"""Test fixtures: a throwaway SQLite DB built by the real migration, loader and seed."""
from __future__ import annotations

from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from app import db as dbmod
from app.config import BACKEND_DIR, get_settings

SID = "nilgiris_public_2021"


@pytest.fixture(scope="session")
def db_url(tmp_path_factory) -> str:
    path: Path = tmp_path_factory.mktemp("db") / "test.db"
    url = f"sqlite:///{path.as_posix()}"
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.attributes["url"] = url
    cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")
    dbmod.configure(url)
    from app.services import loader, seed
    with dbmod.SessionLocal() as s, s.begin():
        loader.load(s, get_settings().data_path, SID)
    with dbmod.SessionLocal() as s, s.begin():
        seed.seed(s, SID)
    from app.services.sim import warmup
    with dbmod.SessionLocal() as s, s.begin():
        warmup.run_warmup(s, SID)
    return url


@pytest.fixture()
def session(db_url):
    with dbmod.SessionLocal() as s:
        yield s


@pytest.fixture()
def reset_snapshot(db_url):
    """Re-seed before a test that changes the demo snapshot."""
    from app.services import seed
    with dbmod.SessionLocal() as s, s.begin():
        seed.seed(s, SID)


@pytest.fixture()
def client(db_url, reset_snapshot):
    from app.main import app
    with TestClient(app) as c:
        yield c

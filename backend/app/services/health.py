"""Live service status for GET /health and bootstrap.services."""
from __future__ import annotations

import importlib.util

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..models import ServiceStatus

# Python ports that exist in this backend. A model row says `connected` when its port is importable.
MODEL_PORTS = {"Fire risk model": "app.services.risk", "Spread simulator": "app.services.spread"}


def _db_status(db: Session) -> tuple[bool, str]:
    try:
        db.execute(text("SELECT 1"))
        name = db.get_bind().dialect.name
        return True, {"postgresql": "Postgres", "sqlite": "SQLite"}.get(name, name)
    except Exception as exc:  # pragma: no cover - only when the DB is down
        return False, type(exc).__name__


def service_status(db: Session) -> list[dict]:
    ok, dbname = _db_status(db)
    out = [{"name": "Backend API", "kind": "api", "status": "connected" if ok else "degraded",
            "detail": f"FastAPI on :8000, {dbname} {'OK' if ok else 'unreachable'}"}]
    if not ok:
        return out
    for s in db.scalars(select(ServiceStatus).order_by(ServiceStatus.ordinal, ServiceStatus.name)):
        if s.name == "Backend API":
            continue
        status, detail = s.status, s.detail
        if s.name in MODEL_PORTS:
            present = importlib.util.find_spec(MODEL_PORTS[s.name]) is not None
            status = "connected" if present else "not_connected"
            if not present:
                detail = "Python port not built yet"
        elif s.name == "Wildlife anomaly model":
            from . import wildlife_ml           # trained artefact in ai_engine/, loaded and hash-checked once
            ok, ml_detail = wildlife_ml.status()
            status = "connected" if ok else s.status
            detail = ml_detail if ok else f"{s.detail}. {ml_detail}"
        out.append({"name": s.name, "kind": s.kind, "status": status, "detail": detail})
    return out

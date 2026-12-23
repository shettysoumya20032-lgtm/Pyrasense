"""FastAPI app: CORS, routers under /api/v1, uniform error format, startup check."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy import text
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import db as dbmod
from .config import get_settings
from .db import get_db
from .routers import anomalies, ml, scenarios, sim, spread
from .services.common import APIError
from .services.health import service_status

log = logging.getLogger("pyrasense")
API = "/api/v1"


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        with dbmod.engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        log.info("database reachable: %s", dbmod.engine.url.render_as_string(hide_password=True))
    except Exception as exc:  # keep serving so /health can report the problem
        log.error("database not reachable at startup: %s", exc)
    yield


app = FastAPI(title="PYRASENSE API", version="0.1.0", lifespan=lifespan,
              description="Simulation-based wildfire monitoring. Landscape inputs are real public data; "
                          "everything that happens on it is simulated and uncalibrated.")
app.add_middleware(CORSMiddleware, allow_origins=get_settings().cors_list, allow_credentials=False,
                   allow_methods=["*"], allow_headers=["*"])


def _err(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


@app.exception_handler(APIError)
async def api_error(_: Request, exc: APIError):
    return _err(exc.status, exc.code, exc.message)


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    loc = ".".join(str(p) for p in first.get("loc", ()) if p != "body")
    return _err(422, "VALIDATION_ERROR", f"{loc}: {first.get('msg', 'invalid input')}" if loc else
                first.get("msg", "invalid input"))


@app.exception_handler(StarletteHTTPException)
async def http_error(_: Request, exc: StarletteHTTPException):
    code = {404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED"}.get(exc.status_code, "HTTP_ERROR")
    return _err(exc.status_code, code, str(exc.detail))


@app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
def root():
    """The address uvicorn prints opens the interactive API docs instead of a 404."""
    return RedirectResponse(url="/docs")


@app.get(f"{API}/health", tags=["health"])
def health(db: Session = Depends(get_db)):
    return service_status(db)


app.include_router(scenarios.router, prefix=API)
app.include_router(anomalies.router, prefix=API)
app.include_router(spread.router, prefix=API)
app.include_router(sim.router, prefix=API)
app.include_router(ml.router, prefix=API)

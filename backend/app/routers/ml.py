"""Trained wildlife-movement anomaly model (ai_engine/). Scores describe unusual movement, never fire."""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, File, Form, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from ..services import wildlife_ml
from ..services.common import APIError

router = APIRouter(prefix="/ml", tags=["ml"])
MAX_ROWS = 50_000
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
CANONICAL = {"animal_id", "timestamp", "lat", "lon", "species", "observation_id", "visible", "outlier", "temperature"}


class ScoreOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")
    column_map: dict[str, str] | None = Field(None, description="canonical field -> your column name")
    default_species: str | None = Field(None, max_length=120)
    crs: str | None = Field(None, pattern=r"^EPSG:\d{4,6}$")
    assume_tz: str = Field("UTC", max_length=64, description="time zone of timestamps without an offset")
    dayfirst: bool | None = Field(None, description="dates like 03/04/2021 are 3 April (true) or 4 March (false); "
                                                    "detected from the data when omitted")
    single_track: bool = False
    include_normal: bool = True


class ScoreRequest(ScoreOptions):
    observations: list[dict[str, Any]] = Field(..., min_length=1, max_length=MAX_ROWS)


def _run(df, opts: ScoreOptions) -> dict:
    ok, detail = wildlife_ml.status()
    if not ok:
        raise APIError(503, "MODEL_UNAVAILABLE", detail)
    if opts.column_map:
        bad = set(opts.column_map) - CANONICAL
        if bad:
            raise APIError(422, "VALIDATION_ERROR", f"column_map: unknown field(s) {sorted(bad)}; use {sorted(CANONICAL)}")
    try:
        return wildlife_ml.score(df, mapping=opts.column_map, default_species=opts.default_species, crs=opts.crs,
                                 assume_tz=opts.assume_tz, dayfirst=opts.dayfirst, single_track=opts.single_track,
                                 include_normal=opts.include_normal)
    except wildlife_ml.schema_error_type() as exc:
        raise APIError(422, "VALIDATION_ERROR", str(exc)) from None
    except (ValueError, KeyError) as exc:
        raise APIError(422, "VALIDATION_ERROR", f"could not read the observations: {exc}") from None


@router.get("/wildlife/model")
def model_card():
    ok, detail = wildlife_ml.status()
    if not ok:
        raise APIError(503, "MODEL_UNAVAILABLE", detail)
    _, card = wildlife_ml.model()
    keep = ("model_name", "model_version", "pipeline_version", "created_utc", "algorithm", "task", "output",
            "features", "feature_window", "split", "thresholds", "limitations")
    td = card["training_data"]
    return {**{k: card[k] for k in keep},
            "training_data": {k: td[k] for k in ("source", "file", "sha256", "species", "column_mapping")},
            "evaluation": wildlife_ml.evaluation_summary(card["model_version"]), "status": detail}


@router.post("/wildlife/score")
def score(body: ScoreRequest):
    import pandas as pd
    return _run(pd.DataFrame.from_records(body.observations), body)


@router.post("/wildlife/score-csv")
async def score_csv(file: UploadFile = File(...), column_map: str | None = Form(None),
                    default_species: str | None = Form(None), crs: str | None = Form(None),
                    assume_tz: str = Form("UTC"), dayfirst: bool | None = Form(None),
                    single_track: bool = Form(False), include_normal: bool = Form(False)):
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise APIError(413, "PAYLOAD_TOO_LARGE", f"file larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB")
    try:
        cmap = json.loads(column_map) if column_map else None
        opts = ScoreOptions(column_map=cmap, default_species=default_species, crs=crs, assume_tz=assume_tz,
                            dayfirst=dayfirst, single_track=single_track, include_normal=include_normal)
    except (json.JSONDecodeError, ValueError) as exc:
        raise APIError(422, "VALIDATION_ERROR", f"options: {exc}") from None
    name = (file.filename or "").lower()
    if name.endswith((".xlsx", ".xls", ".xlsm", ".ods")):
        raise APIError(422, "VALIDATION_ERROR", "spreadsheet files aren't read directly: save the sheet as CSV "
                                                "(File > Save As > CSV UTF-8) and upload that file")
    try:
        df = wildlife_ml.read_upload(data, "\t" if name.endswith((".tsv", ".tab")) else None)
    except Exception as exc:  # noqa: BLE001 - any parser failure is a client error
        raise APIError(422, "VALIDATION_ERROR", f"could not parse the file as CSV/TSV: {exc}") from None
    if len(df) > MAX_ROWS * 10:
        raise APIError(413, "PAYLOAD_TOO_LARGE", f"more than {MAX_ROWS * 10:,} rows; score offline with "
                                                 "python -m ai_engine.inference.predict")
    return _run(df, opts)

"""Trained wildlife model API. Synthetic tracks here test the API contract only, not model performance."""
from __future__ import annotations

import io

import numpy as np
import pandas as pd

API = "/api/v1"


def tracks(n_animals=2, days=3, seed=0):
    rng = np.random.default_rng(seed)
    n = days * 48
    out = []
    for a in range(n_animals):
        t = pd.Timestamp("2021-03-01", tz="UTC") + pd.to_timedelta(np.arange(n) * 30, unit="min")
        sp = rng.gamma(2.0, 0.1, n)
        hd = np.cumsum(rng.normal(0, 0.6, n))
        y, x = np.cumsum(sp * 1800 * np.sin(hd)), np.cumsum(sp * 1800 * np.cos(hd))
        out.append(pd.DataFrame({"collar_id": f"E{a}", "species": "Asian elephant",
                                 "datetime": t.strftime("%Y-%m-%dT%H:%M:%SZ"),
                                 "latitude": 11.5 + y / 111_320, "longitude": 76.45 + x / 109_000}))
    return pd.concat(out, ignore_index=True)


def test_model_card(client):
    r = client.get(f"{API}/ml/wildlife/model")
    assert r.status_code == 200
    card = r.json()
    assert card["model_version"] == "1.0.0" and card["algorithm"]["name"] == "IsolationForest"
    assert card["training_data"]["species"] == ["Loxodonta africana"]
    assert card["evaluation"]["synthetic_injection"]["what"].startswith("SYNTHETIC")
    assert any("never indicates a fire" in x for x in card["limitations"])


def test_score_json_any_column_names(client):
    df = tracks()
    r = client.post(f"{API}/ml/wildlife/score", json={"observations": df.to_dict("records")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert len(body["results"]) == len(df)
    assert body["summary"]["column_mapping"]["animal_id"] == "collar_id"
    first_scored = next(x for x in body["results"] if x["anomaly_score"] is not None)
    for key in ("observation_id", "species", "location", "timestamp", "anomaly_score", "score_percentile",
                "classification", "model_version", "features", "top_deviations", "data_quality"):
        assert key in first_scored
    assert first_scored["classification"] in {"normal", "unusual", "anomalous"}
    assert "not a probability" in body["summary"]["interpretation"]


def test_score_validation_errors(client):
    bad = tracks().drop(columns=["latitude"]).head(5)
    r = client.post(f"{API}/ml/wildlife/score", json={"observations": bad.to_dict("records")})
    assert r.status_code == 422 and "latitude" in r.json()["error"]["message"]
    r = client.post(f"{API}/ml/wildlife/score",
                    json={"observations": tracks().head(3).to_dict("records"), "column_map": {"colour": "x"}})
    assert r.status_code == 422 and "unknown field" in r.json()["error"]["message"]
    r = client.post(f"{API}/ml/wildlife/score", json={"observations": []})
    assert r.status_code == 422


def test_score_csv_upload_returns_flagged_and_unscored_only(client):
    df = tracks(seed=4)
    buf = io.BytesIO(df.to_csv(index=False, sep=";").encode())
    r = client.post(f"{API}/ml/wildlife/score-csv", files={"file": ("organisers.csv", buf, "text/csv")},
                    data={"column_map": '{"animal_id": "collar_id"}'})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["summary"]["input_rows"] == len(df) and body["summary"]["include_normal"] is False
    assert all(x["classification"] != "normal" for x in body["results"])


def test_score_csv_accepts_collar_exports(client):
    """Windows-1252 text with degree signs, ';' separators, comma decimals and dd.mm.yyyy dates."""
    df = tracks(seed=5)
    t = pd.to_datetime(df["datetime"], utc=True)
    export = pd.DataFrame({"CollarID": df["collar_id"], "UTC_Date": t.dt.strftime("%d.%m.%Y"),
                           "UTC_Time": t.dt.strftime("%H:%M:%S"),
                           "Latitude [°]": df["latitude"].map(lambda v: f"{v:.7f}".replace(".", ",")),
                           "Longitude [°]": df["longitude"].map(lambda v: f"{v:.7f}".replace(".", ","))})
    buf = io.BytesIO(export.to_csv(index=False, sep=";").encode("cp1252"))
    r = client.post(f"{API}/ml/wildlife/score-csv", files={"file": ("collar.csv", buf, "text/csv")},
                    data={"default_species": "Asian elephant", "include_normal": "true", "dayfirst": "true"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["summary"]["column_mapping"]["animal_id"] == "CollarID"
    assert body["summary"]["data_quality_counts"].get("ok") == len(df)
    assert body["results"][0]["timestamp"] == "2021-03-01T00:00:00Z"


def test_score_csv_rejects_spreadsheets_with_a_fix(client):
    r = client.post(f"{API}/ml/wildlife/score-csv", files={"file": ("tracks.xlsx", io.BytesIO(b"PK\x03\x04"), "application/octet-stream")})
    assert r.status_code == 422 and "save the sheet as CSV" in r.json()["error"]["message"]


def test_health_reports_trained_model(client):
    rows = {s["name"]: s for s in client.get(f"{API}/health").json()}
    w = rows["Wildlife anomaly model"]
    assert w["status"] == "connected" and "1.0.0" in w["detail"] and "rule-based" in w["detail"]

"""Other people's files: the same track in different export formats must give the same result.

Synthetic tracks exercise the CODE only; they are never evidence of model performance."""
import numpy as np
import pandas as pd
import pytest

from ai_engine.inference.predict import score_table
from ai_engine.pipeline import load_table
from ai_engine.preprocessing.schema import SchemaError, detect_dayfirst, parse_coordinate, to_canonical
from ai_engine.preprocessing.taxonomy import canonical, group

from .conftest import synthetic_tracks


def _num(v):
    return np.nan if v is None else float(v)


def _scores(res):
    return np.array([_num(r["anomaly_score"]) for r in res["results"]])


@pytest.fixture(scope="module")
def track():
    return synthetic_tracks(n_animals=2, days=3, seed=11)


@pytest.fixture(scope="module")
def reference(track):
    return score_table(track, mapping={"animal_id": "collar"})


def test_vectronic_style_export_with_utc_and_local_pairs(track, reference):
    t = pd.to_datetime(track["time"], utc=True)
    local = t.dt.tz_convert("Asia/Kolkata")
    df = pd.DataFrame({"No": range(len(track)), "CollarID": track["collar"],
                       "UTC_Date": t.dt.strftime("%d.%m.%Y"), "UTC_Time": t.dt.strftime("%H:%M:%S"),
                       "LMT_Date": local.dt.strftime("%d.%m.%Y"), "LMT_Time": local.dt.strftime("%H:%M:%S"),
                       "Latitude [°]": track["lat"], "Longitude [°]": track["lng"], "Height [m]": 1200.0})
    sr = to_canonical(df)
    assert sr.mapping["animal_id"] == "CollarID" and sr.mapping["timestamp"] == "<derived>"
    assert any("UTC_Date" in w for w in sr.warnings)                       # the UTC pair wins over local time
    assert any(w.startswith("dates read as day/month/year") for w in sr.warnings)   # 01.03.2021 is ambiguous;
    # the day-first reading gives a continuous track, the other one jumps a month between days
    assert sr.frame["timestamp"].iloc[0] == t.iloc[0]
    res = score_table(df, default_species="Asian elephant")                # collar exports carry no species
    assert np.allclose(_scores(res), _scores(reference), equal_nan=True)


def test_indian_day_first_local_time(track, reference):
    t = pd.to_datetime(track["time"], utc=True).dt.tz_convert("Asia/Kolkata")
    df = pd.DataFrame({"Animal ID": track["collar"], "Date Time": t.dt.strftime("%d/%m/%Y %H:%M"),
                       "Lat": track["lat"], "Long": track["lng"], "Species": "Asian elephant"})
    res = score_table(df, mapping={"timestamp": "Date Time"}, assume_tz="Asia/Kolkata")
    assert res["summary"]["data_quality_counts"].get("ok") == len(df)
    assert np.allclose(_scores(res), _scores(reference), equal_nan=True)


@pytest.mark.parametrize("date_col,time_col", [("Fix_Date", "Fix_Time"), ("Date_UTC", "Time_UTC")])
def test_time_only_column_is_not_mistaken_for_the_timestamp(date_col, time_col):
    df = pd.DataFrame({"Collar": ["c1", "c1"], date_col: ["2021-03-01", "2021-03-01"],
                       time_col: ["10:00:00", "10:30:00"], "Latitude": [11.4, 11.41], "Longitude": [76.7, 76.71]})
    sr = to_canonical(df)
    assert sr.mapping["timestamp"] == "<derived>"
    assert list(sr.frame["timestamp"]) == [pd.Timestamp("2021-03-01T10:00:00Z"), pd.Timestamp("2021-03-01T10:30:00Z")]
    full = df.assign(**{time_col: ["2021-03-01 10:00:00", "2021-03-01 10:30:00"]})
    assert to_canonical(full).frame["timestamp"].iloc[1] == pd.Timestamp("2021-03-01T10:30:00Z")


def test_comma_decimals_and_hemisphere_letters():
    s = pd.Series(["11,5012", "11.5 N", "0.5 S", " 76.45°E", "76.45 W", "abc", None])
    v = parse_coordinate(s)
    assert np.allclose(v[:5], [11.5012, 11.5, -0.5, 76.45, -76.45]) and np.isnan(v[5]) and np.isnan(v[6])
    assert np.allclose(parse_coordinate(pd.Series([1.5, -2.0])), [1.5, -2.0])


def test_damaged_seconds_are_repaired_to_the_minute():
    df = pd.DataFrame({"id": ["a"] * 3, "timestamp": ["2019-01-01 00:00:0S", "2019-01-01 01:00:0S", "2019-01-01 02:01:0S"],
                       "lat": [34.0, 34.001, 34.002], "lon": [-97.2, -97.2, -97.2]})
    ts = to_canonical(df, {"animal_id": "id"}).frame["timestamp"]
    assert ts.notna().all() and ts.iloc[2] == pd.Timestamp("2019-01-01T02:01:00Z")


def test_day_month_order_detection():
    assert detect_dayfirst(pd.Series(["13/03/2021 10:00", "01/04/2021 10:00"])) == (True, True)
    assert detect_dayfirst(pd.Series(["03/13/2021 10:00"])) == (False, True)
    assert detect_dayfirst(pd.Series(["03/04/2021 10:00"])) == (None, True)          # ambiguous
    assert detect_dayfirst(pd.Series(["2021-03-04T10:00:00Z"])) == (None, False)
    sr = to_canonical(pd.DataFrame({"id": ["a"], "timestamp": ["03/04/2021 10:00"], "lat": [1.0], "lon": [2.0]}),
                      {"animal_id": "id"})
    assert any("ambiguous" in w for w in sr.warnings)                     # one row: nothing to decide from
    us = to_canonical(pd.DataFrame({"id": ["a"] * 3, "timestamp": ["03/04/2021 23:00", "03/05/2021 00:00",
                                                                   "03/05/2021 01:00"],
                                    "lat": [1.0] * 3, "lon": [2.0] * 3}), {"animal_id": "id"})
    assert us.frame["timestamp"].iloc[1] == pd.Timestamp("2021-03-05T00:00:00Z")   # month/day keeps it continuous
    forced = to_canonical(pd.DataFrame({"id": ["a"], "timestamp": ["03/04/2021 10:00"], "lat": [1.0], "lon": [2.0]}),
                          {"animal_id": "id"}, dayfirst=True)
    assert forced.frame["timestamp"].iloc[0] == pd.Timestamp("2021-04-03T10:00:00Z")


def test_semicolon_csv_in_windows_1252_with_degree_signs(tmp_path, track, reference):
    df = track.rename(columns={"lat": "Latitude °", "lng": "Longitude °"})
    p = tmp_path / "export.csv"
    p.write_bytes(df.to_csv(index=False, sep=";").encode("cp1252"))
    raw, _ = load_table(str(p))
    assert list(raw.columns) == list(df.columns)
    res = score_table(raw, mapping={"animal_id": "collar"})
    assert np.allclose(_scores(res), _scores(reference), equal_nan=True)


def test_unsorted_rows_and_extra_columns_do_not_matter(track, reference):
    shuffled = track.assign(battery=3.6, note="x").sample(frac=1.0, random_state=3)
    res = score_table(shuffled, mapping={"animal_id": "collar"})
    by_row = {r["source_row"]: _num(r["anomaly_score"]) for r in res["results"]}
    original_rows = shuffled.index.to_numpy()                             # source_row i = shuffled row i
    remapped = [by_row[i] for i in np.argsort(original_rows)]
    assert np.allclose(remapped, _scores(reference), equal_nan=True)


def test_spreadsheet_files_get_an_actionable_message(tmp_path):
    p = tmp_path / "tracks.xlsx"
    p.write_bytes(b"PK")
    with pytest.raises(SystemExit, match="Save the sheet as CSV"):
        load_table(str(p))


def test_missing_columns_still_explained():
    with pytest.raises(SchemaError, match="latitude"):
        to_canonical(pd.DataFrame({"tag": ["a"], "datetime": ["2021-01-01"], "lon": [1.0]}))


def test_species_names_resolve_to_scientific_names_and_families():
    assert canonical("Wild boar") == canonical("feral hog") == "Sus scrofa"
    assert canonical("Asian elephant") == "Elephas maximus" and group("Asian elephant") == "Elephantidae"
    assert group("Gaur") == "Bovidae" and group("sambar") == "Cervidae" and group("Indian leopard") == "Felidae"
    assert group("Dhole") == "Canidae" and group("sloth bear") == "Ursidae"
    assert canonical("Rangifer tarandus caribou") == "Rangifer tarandus"
    assert canonical("Some new beetle") == "Some new beetle" and group("Some new beetle") is None

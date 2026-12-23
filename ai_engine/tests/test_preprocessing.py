import numpy as np
import pandas as pd
import pytest

from ai_engine.preprocessing.clean import clean
from ai_engine.preprocessing.schema import SchemaError, to_canonical


def test_movebank_headers_are_detected():
    df = pd.DataFrame({"event-id": [1, 2], "visible": ["true", "false"], "timestamp": ["2007-08-13 00:30:00.000"] * 2,
                       "location-long": [31.8, 31.9], "location-lat": [-24.8, -24.9],
                       "individual-taxon-canonical-name": ["Loxodonta africana"] * 2,
                       "individual-local-identifier": ["AM105", "AM105"], "external-temperature": [24.0, 23.0]})
    r = to_canonical(df)
    assert r.mapping["animal_id"] == "individual-local-identifier" and r.mapping["lat"] == "location-lat"
    assert r.mapping["observation_id"] == "event-id" and r.mapping["visible"] == "visible"
    assert list(r.frame["visible"]) == [True, False]


def test_generic_headers_date_plus_time_and_timezone():
    df = pd.DataFrame({"Collar ID": ["E-01"], "Species": ["Asian elephant"], "Date": ["2021-03-12"],
                       "Time": ["05:30:00"], "Latitude": [11.5], "Longitude": [76.45]})
    r = to_canonical(df, assume_tz="Asia/Kolkata")
    assert r.mapping["animal_id"] == "Collar ID" and r.mapping["timestamp"] == "<derived>"
    assert r.frame["timestamp"].iloc[0] == pd.Timestamp("2021-03-12T00:00:00Z")      # IST 05:30 = 00:00 UTC


def test_epoch_milliseconds_and_explicit_mapping():
    df = pd.DataFrame({"tag": ["x", "x"], "ts_ms": [1615507200000, 1615509000000], "Y": [11.5, 11.51], "X": [76.4, 76.41]})
    r = to_canonical(df, {"timestamp": "ts_ms", "lat": "Y", "lon": "X"}, default_species="Gaur")
    assert r.frame["timestamp"].iloc[0] == pd.Timestamp("2021-03-12T00:00:00Z")
    assert set(r.frame["species"]) == {"Gaur"}


def test_projected_coordinates_need_a_crs():
    df = pd.DataFrame({"id2": ["a"], "timestamp": ["2021-03-12T00:00:00Z"], "easting": [656000.0], "northing": [1274900.0]})
    m = {"animal_id": "id2", "lon": "easting", "lat": "northing"}
    with pytest.raises(SchemaError, match="projected"):
        to_canonical(df, m)
    r = to_canonical(df, m, crs="EPSG:32643")
    assert abs(r.frame["lat"].iloc[0] - 11.5293) < 0.001 and abs(r.frame["lon"].iloc[0] - 76.4305) < 0.001


def test_missing_individual_is_explained_and_single_track_works():
    df = pd.DataFrame({"decimalLatitude": [11.5], "decimalLongitude": [76.4], "eventDate": ["2021-03-12T00:00:00"]})
    with pytest.raises(SchemaError, match="individual"):
        to_canonical(df)
    assert to_canonical(df, single_track=True).frame["animal_id"].iloc[0] == "track-1"
    with pytest.raises(SchemaError, match="no such column"):
        to_canonical(df, {"lat": "nope"})


def test_cleaning_flags_every_bad_row():
    t = pd.date_range("2021-03-12", periods=8, freq="30min", tz="UTC")
    df = pd.DataFrame({"id": ["a"] * 8, "timestamp": t.strftime("%Y-%m-%dT%H:%M:%SZ"),
                       "lat": [11.5, 11.5001, 11.5002, 95.0, 0.0, 12.5, 11.5004, 11.5005],
                       "lon": [76.4, 76.4001, 76.4002, 76.4, 0.0, 77.5, 76.4004, 76.4005]})
    df = pd.concat([df, df.iloc[[1]]], ignore_index=True)                 # duplicate of row 1
    sr = to_canonical(df, {"animal_id": "id"})
    cdf, status, summary = clean(sr.frame)
    assert status[3] == "invalid_coordinates" and status[4] == "invalid_coordinates"
    assert status[5] == "implausible_speed"            # ~165 km out and back (>15 m/s both ways, rows 3-4 dropped)
    assert status[8] == "duplicate"
    assert summary["clean_rows"] == 5 and len(cdf) == 5
    assert cdf["timestamp"].is_monotonic_increasing

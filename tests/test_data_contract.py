"""Contract regression tests, including a simulated organiser schema switch."""
import csv
import hashlib
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from adapt_organizer import adapt, convert_value
from validate_data import validate_pack

# The v1 pack (schema_version 1.0). The backend uses the newer pack at data/prepared/nilgiris_public_2021/,
# which the database was built from; scripts/validate_data.py reads both manifest formats.
SAMPLE = ROOT / "data/prepared/nilgiris_public_2021_v1"
NEWER = ROOT / "data/prepared/nilgiris_public_2021"


def read_rows(path):
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def write_rows(path, rows):
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader(); w.writerows(rows)


def refresh_hash(folder, name):
    path = folder / "manifest.json"
    m = json.loads(path.read_text())
    m["files"][name]["sha256"] = hashlib.sha256((folder/name).read_bytes()).hexdigest()
    path.write_text(json.dumps(m), encoding="utf-8")


class ContractTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name) / "pack"
        shutil.copytree(SAMPLE, self.folder)

    def test_public_pack(self):
        report = validate_pack(self.folder)
        self.assertEqual(report["errors"], [])
        self.assertFalse(report["simulation_ready"])

    def test_duplicate_cell_rejected(self):
        p = self.folder / "terrain.csv"
        rows = read_rows(p)
        rows[-1] = rows[0].copy()
        write_rows(p, rows); refresh_hash(self.folder, p.name)
        self.assertTrue(any("duplicate grid cell" in e for e in validate_pack(self.folder)["errors"]))

    def test_weather_gap_rejected(self):
        p = self.folder / "weather.csv"
        rows = read_rows(p); rows.pop(10)
        write_rows(p, rows); refresh_hash(self.folder, p.name)
        self.assertTrue(any("timestamps" in e for e in validate_pack(self.folder)["errors"]))

    def test_nan_rejected(self):
        p = self.folder / "weather.csv"
        rows = read_rows(p); rows[0]["temperature_c"] = "NaN"
        write_rows(p, rows); refresh_hash(self.folder, p.name)
        self.assertTrue(any("non-finite" in e for e in validate_pack(self.folder)["errors"]))

    def test_tampered_file_rejected(self):
        with (self.folder / "weather.csv").open("a") as f:
            f.write("\n")
        self.assertTrue(any("checksum mismatch" in e for e in validate_pack(self.folder)["errors"]))

    def test_wrong_units_range_rejected(self):
        p = self.folder / "weather.csv"
        rows = read_rows(p); rows[0]["soil_moisture_0_7cm_m3_m3"] = "35"
        write_rows(p, rows); refresh_hash(self.folder, p.name)
        self.assertTrue(any("out-of-range" in e for e in validate_pack(self.folder)["errors"]))

    def test_newer_pack_validates(self):
        report = validate_pack(NEWER)
        self.assertEqual(report["errors"], [])
        self.assertEqual(report["manifest_format"], "prepare_public_data")
        self.assertEqual(report["counts"], {"terrain.csv": 4096, "weather.csv": 1416, "fire_observations.csv": 1})

    def test_newer_pack_weather_gap_rejected(self):
        folder = Path(self.temp.name) / "newer"
        shutil.copytree(NEWER, folder)
        p = folder / "weather.csv"
        rows = read_rows(p); rows.pop(10)
        write_rows(p, rows); refresh_hash(folder, p.name)
        errors = validate_pack(folder)["errors"]
        self.assertTrue(any("timestamps" in e for e in errors))
        self.assertTrue(any("manifest declares 1416" in e for e in errors))

    def test_unknown_manifest_format_named(self):
        path = self.folder / "manifest.json"
        m = json.loads(path.read_text())
        del m["schema_version"]
        path.write_text(json.dumps(m), encoding="utf-8")
        errors = validate_pack(self.folder)["errors"]
        self.assertEqual(len(errors), 1)
        self.assertIn("unknown manifest format", errors[0])

    def test_unknown_category_and_fractional_index_rejected(self):
        with self.assertRaises(ValueError):
            convert_value({"cover": "unknown"}, {"source": "cover", "lookup": {"forest": 10}})
        with self.assertRaises(ValueError):
            convert_value({"x": "2.5"}, {"source": "x", "type": "integer"})

    def test_missing_values_not_filled_silently(self):
        with self.assertRaises(ValueError):
            convert_value({"moisture": "-9999"}, {"source": "moisture", "type": "number", "missing_values": ["-9999"]})

    def test_organizer_mapping_renames_columns_and_converts_units(self):
        # Deliberately different CSV headings and km/h wind. This is a test
        # fixture, not a claim to have seen the actual organiser schema.
        manifest = json.loads((SAMPLE / "manifest.json").read_text())
        mapping = {"template": False, "manifest": manifest, "tables": {}}
        for name in ["terrain.csv", "weather.csv", "fire_observations.csv"]:
            rows = read_rows(SAMPLE / name)
            fields = {k: {"source": "incoming_" + k} for k in rows[0]}
            source_rows = [{"incoming_" + k: v for k, v in row.items()} for row in rows]
            if name == "weather.csv":
                for row in source_rows:
                    row["incoming_wind_speed_m_s"] = str(float(row["incoming_wind_speed_m_s"]) * 3.6)
                fields["wind_speed_m_s"].update(type="number", scale=1/3.6)
            source_path = Path(self.temp.name) / name
            write_rows(source_path, source_rows)
            mapping["tables"][name] = {"source_file": name, "fields": fields}
        path = Path(self.temp.name) / "mapping.json"
        path.write_text(json.dumps(mapping), encoding="utf-8")
        dest = Path(self.temp.name) / "converted"
        report = adapt(path, dest)
        self.assertEqual(report["errors"], [])
        self.assertAlmostEqual(float(read_rows(dest/"weather.csv")[0]["wind_speed_m_s"]),
                               float(read_rows(SAMPLE/"weather.csv")[0]["wind_speed_m_s"]))


if __name__ == "__main__":
    unittest.main()

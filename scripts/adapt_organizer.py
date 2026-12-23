"""Map equivalent organiser CSV fields to the shared contract, then validate.

No automatic guessing of units, missing values, class codes or moisture meaning.
New formats or semantics require explicit adapter work.
"""
import argparse
import csv
import hashlib
import json
import math
from pathlib import Path

from validate_data import HEADERS, validate_pack


def convert_value(row, rule):
    if "literal" in rule:
        return rule["literal"]
    value = row[rule["source"]]
    if value is None or value.strip() in rule.get("missing_values", [""]):
        if rule.get("nullable", False):
            return ""
        raise ValueError(f"missing required source value: {rule['source']}")
    if "lookup" in rule:
        if value not in rule["lookup"]:
            raise ValueError(f"unmapped category {value!r} in {rule['source']}")
        return rule["lookup"][value]
    kind = rule.get("type", "string")
    if kind == "string":
        return value
    if kind not in {"number", "integer"}:
        raise ValueError(f"unsupported conversion type: {kind}")
    value = float(value) * rule.get("scale", 1) + rule.get("offset", 0)
    if not math.isfinite(value):
        raise ValueError("non-finite converted number")
    if kind == "integer":
        if not value.is_integer():
            raise ValueError("fractional grid index or integer field")
        return int(value)
    return value


def adapt(mapping_path, output):
    mapping_path, output = Path(mapping_path).resolve(), Path(output).resolve()
    mapping = json.loads(mapping_path.read_text(encoding="utf-8"))
    if mapping.get("template", True):
        raise ValueError("Example template: replace placeholders and set template=false only after inspecting actual data")
    if output.exists() and any(output.iterdir()):
        raise ValueError("Output must be an empty/new folder; existing packs are preserved")
    manifest = mapping["manifest"]
    manifest["source_kind"] = "organizer"
    manifest["simulation_ready"] = False
    manifest["files"], manifest["sources"] = {}, []
    # Convert in memory before creating output, so a bad field does not emit half a table.
    tables = {}
    for target, required in HEADERS.items():
        spec = mapping["tables"].get(target)
        if spec is None:
            if target != "fire_observations.csv":
                raise ValueError(f"Missing table mapping: {target}")
            tables[target] = (required, [])
            manifest.setdefault("limitations", []).append("No satellite fire observations supplied; header-only table is not evidence of zero fire.")
            continue
        path = (mapping_path.parent / spec["source_file"]).resolve()
        with path.open(encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            headers = reader.fieldnames or []
            if len(headers) != len(set(headers)):
                raise ValueError(f"Duplicate source headers: {path.name}")
            fields = spec["fields"]
            if set(required) - set(fields):
                raise ValueError(f"Missing target fields for {target}: {set(required)-set(fields)}")
            sources = {rule["source"] for rule in fields.values() if "source" in rule}
            if sources - set(headers):
                raise ValueError(f"Missing source columns in {path.name}: {sources-set(headers)}")
            rows = []
            for line, row in enumerate(reader, 2):
                try:
                    rows.append({key: convert_value(row, rule) for key, rule in fields.items()})
                except (ValueError, TypeError, KeyError) as exc:
                    raise ValueError(f"{path.name}:{line}: {exc}") from exc
            tables[target] = (list(fields), rows)
        with path.open("rb") as f:
            manifest["sources"].append({"file": str(path), "sha256": hashlib.file_digest(f, "sha256").hexdigest()})
    output.mkdir(parents=True, exist_ok=True)
    for name, (fields, rows) in tables.items():
        path = output / name
        with path.open("w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=fields)
            w.writeheader(); w.writerows(rows)
        with path.open("rb") as f:
            manifest["files"][name] = {"sha256": hashlib.file_digest(f, "sha256").hexdigest()}
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    report = validate_pack(output)
    (output / "validation_report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("mapping", type=Path)
    p.add_argument("output", type=Path)
    a = p.parse_args()
    report = adapt(a.mapping, a.output)
    print(json.dumps(report, indent=2))
    raise SystemExit(bool(report["errors"]))

"""Registry of the public datasets the model uses. Files go to data/raw/ (gitignored) and are verified by hash."""
from __future__ import annotations

from ..config import RAW

MOVEBANK_API = "https://datarepository.movebank.org/server/api/core/bitstreams/{}/content"
FIRMS_URL = "https://firms.modaps.eosdis.nasa.gov/data/country/modis/{y}/modis_{y}_South_Africa.csv"

SOURCES = {
    "kruger_elephants": {
        "title": "ThermochronTracking Elephants Kruger 2007 (Movebank Data Repository)",
        "role": "training and evaluation data (real GPS telemetry)",
        "species": "Loxodonta africana (African savanna elephant), 14 adult females (herd leaders)",
        "licence": "CC0 1.0 Universal",
        "citation": "Slotow R, Thaker M, Vanak AT (2019) Data from: Fine-scale tracking of ambient temperature and "
                    "movement reveals shuttling behavior of elephants to water. Movebank Data Repository. "
                    "https://doi.org/10.5441/001/1.403h24q5",
        "paper": "Thaker M, Gupte PR, Prins HHT, Slotow R, Vanak AT (2019) Frontiers in Ecology and Evolution 7:4. "
                 "https://doi.org/10.3389/fevo.2019.00004",
        "dir": RAW / "movebank" / "kruger_thermochron_2007",
        "files": [
            {"name": "ThermochronTracking Elephants Kruger 2007.csv",
             "url": MOVEBANK_API.format("10240da1-0a99-42bf-a34f-eff15883bbfb"), "bytes": 43776326,
             "sha256": "21a3306571de0a1f25e335c8235be2f5b3f24fb7e44ea8a80087d14a4c554a5d"},
            {"name": "ThermochronTracking Elephants Kruger 2007-reference-data.csv",
             "url": MOVEBANK_API.format("715e38b3-1339-4f8c-a997-c27c219de4c9"), "bytes": 4780,
             "sha256": "3b40f5166aed434a357820ec96c2c8ce0455899a92a62ab0a0519b46397f42b1"},
            {"name": "README.txt", "url": MOVEBANK_API.format("09bb9678-356b-4bff-a950-cfa9217fc240"), "bytes": 12143,
             "sha256": "17a926e3085df4b112a3ec03e799aac7ffd5edca0f2bbf9183cc5911050c588a"},
        ],
    },
    "firms_south_africa": {
        "title": "NASA FIRMS MODIS Collection 6.1 active fire archive, South Africa 2007-2009",
        "role": "real-world weak validation only (are scores higher near satellite fire detections?)",
        "species": None,
        "licence": "NASA open data; acknowledge LANCE FIRMS (DOI 10.5067/FIRMS/MODIS/MCD14ML)",
        "citation": "NASA FIRMS, MODIS Collection 6.1 standard product (MCD14ML), country archive.",
        "dir": RAW / "firms",
        "files": [
            {"name": "modis_2007_South_Africa.csv", "url": FIRMS_URL.format(y=2007), "bytes": 4184310,
             "sha256": "84b302be49863e4916848bf049731c6c49d9cc5f6b8a8a605084d4521fdd7fc7"},
            {"name": "modis_2008_South_Africa.csv", "url": FIRMS_URL.format(y=2008), "bytes": 3802320,
             "sha256": "105b13c0b20453874b2f121778898e33a4d39f1c7a53ad074211b0b4085451f8"},
            {"name": "modis_2009_South_Africa.csv", "url": FIRMS_URL.format(y=2009), "bytes": 3658731,
             "sha256": "f54cbfa80cda43b81f14c010c5b85a1c25618262367e45f4c108d01d9dfb111d"},
        ],
    },
}

# Multi-dataset model (training/train_multi.py): more public GPS datasets, one entry each.
from .movebank_extra import EXTRA_STRESS, EXTRA_TRAINING, MOVEBANK_EXTRA  # noqa: E402

for _key, _e in MOVEBANK_EXTRA.items():
    SOURCES[_key] = {"title": _e["title"], "role": "training/evaluation data for the multi-dataset model",
                     "species": _e["species"], "licence": _e["licence"], "citation": _e["citation"], "doi": _e["doi"],
                     "dir": RAW / "movebank_extra" / _e["dir_name"],
                     "files": [{k: f[k] for k in ("name", "url", "bytes", "sha256")} for f in _e["files"]]}
SOURCES["kruger_elephants"]["doi"] = "doi:10.5441/001/1.403h24q5"

# Populations the multi-dataset model trains on (one species in one dataset file). Kruger first.
TRAINING_POPULATIONS = [{"key": "kruger_elephants", "source": "kruger_elephants",
                         "file": SOURCES["kruger_elephants"]["files"][0]["name"]}]
TRAINING_POPULATIONS += [{"key": k, "source": k, "file": f} for k, f in EXTRA_TRAINING]
# Datasets with fixes every >= 2 h: not trained on; scored by the generalization study as a stress test.
STRESS_POPULATIONS = [{"key": k, "source": k, "file": f} for k, f in EXTRA_STRESS]

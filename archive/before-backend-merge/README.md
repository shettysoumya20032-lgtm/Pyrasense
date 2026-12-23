# PYRASENSE (Ooty Hacks 2026)

| Folder | What it is |
|---|---|
| `frontend/` | The website: story site, command centre, simulation engine and 3D view. Start here: [frontend/README.md](frontend/README.md) |
| `database/` | The PYRASENSE SQLite database the website runs on (`pyrasense_demo.db`), its SQL dump and its export notes |
| `docs/` | Data plan and the build specification (`PYRASENSE_HANDOFF.md`) |
| `data/`, `scripts/`, `config/`, `tests/` | The public data pack and the tools that built it (described below) |

Run the website: `cd frontend`, `npm install`, `npm run dev`, then open http://127.0.0.1:5173.

## Fireline data starter

A downloaded, offline-rebuildable development dataset and explicit CSV conversion
tools for the future organiser dataset. The website and its simulation engine live
in `frontend/`; this part is only the data.

Start with [the data plan and source details](docs/DATA_PLAN.md).
The sample pack is in `data/prepared/nilgiris_public_2021/`.

Verified on 19 December 2026:

- Live public land-cover, terrain, historical weather and fire archive downloads.
- 4,096 grid cells (64x64 at 100 m), 1,416 hourly weather/moisture records.
- One MODIS detection in the chosen area/date window. The raw India 2021 archive
  contains 111,267 detections; do not treat this one-event sample as an ML benchmark.
- Offline rebuild and validation passed.
- Nine tests passed, including a simulated organiser CSV rename and km/h-to-m/s conversion.
- Complete data directory is approximately 9.3 MB in decimal units.

```powershell
python -m pip install -r requirements-data.txt
python scripts/prepare_public_data.py --offline
python scripts/validate_data.py data/prepared/nilgiris_public_2021
python -m unittest discover -s tests -v
```

The existing cache permits the offline command immediately after installing any
missing packages. If starting without cached files, first run
`python scripts/prepare_public_data.py` with internet access.

For organiser files, copy and fill in `config/organizer_mapping.example.json`
from their actual specification, then run:

```powershell
python scripts/adapt_organizer.py config/organizer_mapping.json data/prepared/organizer
```

The example intentionally refuses to run until placeholders have been replaced
and `template` is set to `false`. This prevents guessed columns or units from
being mistaken for the official schema. Existing output packs are preserved.

**Status: READY for data integration practice; NOT READY for a complete simulation
or scientifically validated prediction.** Fuel parameters, ignition setup,
resource rules and validation labels must still be supplied or explicitly modelled.

All nine tests concern the data contract and adapters. They do not establish
wildfire model accuracy or compatibility with the unseen organiser dataset.

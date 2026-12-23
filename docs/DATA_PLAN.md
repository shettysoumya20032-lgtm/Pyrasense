# Fireline development data and organiser migration

This pack is for software integration and exploratory modelling. It does not
provide 100 m / 10 minute fire-spread ground truth, true ignition labels,
firefighting tactics, or resource outcomes. Organiser core datasets remain mandatory.

Update, 22 December 2026: the organisers' PS1 dataset has arrived. The website and its simulation do not use it, and it
is not part of this copy.

## Selected sources (checked 19 December 2026)

| Need | Selected source | Access and limitation |
|---|---|---|
| Vegetation classes | [ESA WorldCover 2021 v200](https://esa-worldcover.org/en/data-access) | Public AWS COG, approximately 10 m, CC BY 4.0. Class area fractions describe land cover, not tree density, biomass, fuel load, or fuel moisture. |
| Weather | [Open-Meteo historical API, ERA5-Seamless](https://open-meteo.com/en/docs/historical-weather-api) | No key for the non-commercial endpoint. Hourly temperature, humidity, wind and precipitation. Variable-dependent ERA5/ERA5-Land source resolution of 0.25/0.1 degrees. |
| Moisture | Same API, soil moisture at 0-7 cm | Modelled volumetric soil water in m3/m3. It is not live/dead fuel moisture and must not be renamed or converted to fuel moisture without a separate justified model. |
| Fire history | [NASA FIRMS country archive](https://firms.modaps.eosdis.nasa.gov/country/), MODIS India 2021 | Direct public CSV, verified against NASA's file index, 8,650,398 bytes. Nominal 1 km thermal detections; actual scan/track dimensions retained. Chosen for a small immediate download. |
| Terrain | [Copernicus DEM GLO-30](https://registry.opendata.aws/copernicus-dem/) | Public COG windows, approximately 30 m surface elevation. DSM includes vegetation/buildings and is not bare-earth terrain. |

FIRMS VIIRS is a useful later refinement: nominal 375 m detections and a different
confidence scale. NASA's 2021 India files are roughly 60 MB each. Do not map its
categorical confidence to a percentage as if measured. Neither sensor supplies
100 m ignition labels, continuous spread perimeters, or operational response records.

The [Open-Meteo free service terms](https://open-meteo.com/en/terms) restrict access
to non-commercial use and list limits below 10,000 calls/day, 5,000/hour,
600/minute, and 300,000/month. Data attribution is CC BY 4.0. Recheck terms if the
prototype becomes a commercial product. The cached sample takes one weather query;
the simulator should make zero external requests during a run.

WorldCover attribution: © ESA WorldCover project 2021 / Contains modified
Copernicus Sentinel data (2021) processed by ESA WorldCover consortium.
See the source page for the full dataset citation (Zanaga et al., 2022).
Weather attribution: Open-Meteo; ECMWF/Copernicus ERA5 and ERA5-Land.
Fire attribution: NASA FIRMS / LANCE / EOSDIS, MODIS Terra and Aqua.
DEM: Copernicus GLO-30; [provider licence](https://copernicus-dem-30m.s3.amazonaws.com/readme.html)
and attribution requirements apply. Keep these acknowledgements with redistribution.

## Sample area and files

The default scenario is centred at 11.50 N, 76.46 E, with dates 1 February through
31 March 2021. This is a development area, not an assertion about the event's
assigned location. The grid is EPSG:32643 (UTM 43N), exactly 64x64 at 100 m. Row 0
is north; column 0 is west. Projected origins and source hashes are in the manifest.

```
config/public_sample.json              # Explicit area, dates, sources
data/raw/public/                       # Original CSV/JSON and native raster crops
data/raw/organizer/                    # Add supplied files here, preserve originals
data/prepared/nilgiris_public_2021/
  manifest.json                        # Grid, provenance, native resolution, limitations
  terrain.csv                          # 4,096 cells; elevation, slope, land-cover fractions
  weather.csv                          # Hourly environmental records, explicit UTC and units
  fire_observations.csv                 # Satellite observations, NOT ignition truth
  validation_report.json               # Structural checks and missing simulation inputs
data/prepared/organizer/                # Independent converted organiser dataset
scripts/prepare_public_data.py         # Source adapters + local cache
scripts/validate_data.py               # Offline common-format validation
scripts/adapt_organizer.py              # Explicit CSV mapping adapter
config/organizer_mapping.example.json   # Example only; not the unknown official schema
```

## Run

From the workspace root in PowerShell:

```powershell
python -m pip install -r requirements-data.txt
python scripts/prepare_public_data.py
python scripts/prepare_public_data.py --offline
python scripts/validate_data.py data/prepared/nilgiris_public_2021
python -m unittest discover -s tests -v
```

The first command is needed only where the dependencies are missing. Public
preparation reads only small raster windows, caches them, and writes normalised
CSV files. Subsequent `--offline` builds require no internet. A failed download
does not become a completed cache file. Do not manually put partial files in raw/.

## Contract and switching datasets

Frontend and model code must consume normalised data, never provider column names.
Select the dataset folder using one application configuration value such as
`DATASET_DIR=data/prepared/organizer`. This is the integration convention to adopt;
there is no application backend in this workspace yet.

1. Keep original organiser files intact and read the data dictionary.
2. Identify scenario IDs, spatial reference, axis order, units, timestamps,
   missing-value markers, categorical codebooks, and source temporal intervals.
3. Map equivalent fields explicitly. Do not assume a column named `moisture`
   means soil moisture, or that `vegetation_density` is WorldCover tree fraction.
4. For CSVs with equivalent semantics, use the mapping adapter. For rasters,
   reproject to the declared metre-based grid. A new file format requires a new
   source reader, not frontend or simulation rewrites.
5. Preserve additional official fields (fuel, obstacles, per-cell weather,
   operational rules). Extend the shared contract deliberately when new semantics
   require it; do not discard official constraints to fit this temporary sample.
6. Validate a separate output pack. Then run a short integration simulation and
   a baseline/optimised pair before switching the application configuration.
7. Retrain/revalidate models if inputs, labels, geography or distributions change.

An adapter can handle format differences. It cannot guarantee that an unseen
dataset has the necessary variables or that a model generalises to it.

The CSV mapper supports explicit renaming, numeric scale/offset changes, integer
checks, category lookups, declared missing-value tokens and constant metadata.
It rejects missing required fields and unknown mapped categories. It does not
automatically infer geography, parse arbitrary timestamps, convert slope percent
to degrees, regrid rasters, or reconcile different moisture definitions.

The core terrain columns are row, col, elevation_m and slope_deg. WorldCover code
and fractions are optional source-derived columns; all class fractions must be
present and sum to one when supplied. Explicit vegetation_density_fraction and
fuel_moisture_kg_kg fields may be supplied separately if their meanings match the
data dictionary. Fuel moisture in kg water/kg dry fuel is not bounded by one.
The current validator's fire_observations.csv is MODIS-specific; official fire
states/ignitions or VIIRS observations must use a distinct adapter/table rather
than being disguised as MODIS detections.

The time interval is declared in manifest.weather.native_interval_seconds.
For a partial-day official scenario, add a manifest.time_range object with
start_utc and end_exclusive_utc as ISO UTC timestamps. If the organiser supplies
an unreferenced metric grid, use LOCAL_METRES and a declared local origin;
do not invent latitude/longitude. Per-cell weather currently requires extending
the spatial weather reader and validator, keeping the same model-facing accessor.

## Actual checks on the prepared pack

- Terrain: 4,096 unique cells; dominant class counts: tree 3,685, grass 334,
  built 62, cropland 15. These are class counts, not measured fuel quantities.
- Elevation 759.576-1,170.494 m; derived slope 0.127-28.611 degrees.
- Weather: 1,416 complete hourly records; air temperature 10.8-32.2 C;
  relative humidity 21-100%; modelled soil moisture 0.290-0.394 m3/m3.
- Regional precipitation series sums to 20.1 mm for the sample period.
- One MODIS detection in the AOI and date range. The full downloaded annual India
  archive has 111,267 records. A wider region/date window is needed for research.
- Offline rebuild succeeded. Nine tests passed: valid sample; duplicate cell;
  weather gap; non-finite value; checksum mismatch; incompatible moisture range;
  unknown category/fractional index; missing-value handling; and a renamed-column
  organiser fixture with wind-unit conversion. The adapter has not been run on actual organiser data.

The validator certifies structural consistency only. It never declares the
simulation ready on the basis of CSV validity alone.

## Time and spatial handling

- Reproject categorical land cover with nearest-neighbour, then aggregate class
  area fractions. Never bilinearly interpolate numeric class IDs. Public sample
  fractions are from a 10 m projected sampling grid, not exact polygon integration.
- Average elevation to 100 m and derive slope on the projected grid. Edge slopes
  use one-sided differences. This is a prototype terrain representation.
- Preserve hourly weather instead of creating supposedly observed 10-minute data.
  The simulator can hold instantaneous values at the most recent available time.
- Precipitation in the source is the preceding-hour total. For retrospective
  replay only, divide it across the six steps inside that same preceding hour;
  do not shift it to the next hour or repeat the full hourly total six times.
  This within-hour distribution is an assumption, not an observation. A forecast
  evaluation cannot use the hour-end value before it becomes available.
- For wind interpolation, interpolate east/north vector components, not degrees
  (359 and 1 degrees should not average to 180). Wind is a meteorological FROM
  direction, clockwise from north; propagation uses the corresponding TO vector.
- Use one regional weather series across the small sample grid and disclose that
  assumption. Do not present 4,096 independent weather/moisture measurements.
- UTC is the storage time basis. Display IST separately. Never drop timezone
  information while joining fire observations and weather.

## Honest prediction and evaluation

No detection is not a reliable negative fire label: cloud cover, satellite
overpass times and detection limits matter. Observation timestamps are not known
ignition times. The MODIS assigned grid cell is a point index, not a 100 m footprint.
Do not turn an observed footprint into exact burned hectares.

This two-month, one-area sample is too small for a credible general wildfire
predictor. Use it to verify loading, units, joins, maps and reproducible model
interfaces. For training, collect broader data and use held-out event/region/time
splits, not random neighbouring rows. Annual 2021 land cover is useful for an
aligned-year demonstration, but can include post-event changes; use a prior-year
map for a strict forecast study. Reanalysis was also produced with information
unavailable in real time: retrospective simulation and historical forecasting
are different evaluation claims.

Fuel load, live/dead fuel moisture, unit capacities, speeds, cooldowns, barriers,
initial ignition scenarios and response outcomes are still missing. Any temporary
values belong in a separate, explicitly synthetic scenario configuration. Keep
real observations and assumed simulation parameters separate.

Team handoff: Shetty owns source adapters, validation and data/API contracts;
Thakur owns feature/label definitions and model validation; Kavy owns simulation
assumptions and integration; Parth consumes the shared outputs and displays
provenance and uncertainty.

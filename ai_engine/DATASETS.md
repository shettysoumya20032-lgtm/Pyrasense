# Dataset research report: wildlife movement anomaly model

The first part covers the data behind the multi-dataset models **2.0.0 and 2.1.0** (December 2026; both use the
same data). The original report for the single-dataset model 1.0.0 follows it unchanged.

## Multi-dataset models: where the data comes from

Surveyed 2026-12-21/22.

| Source | What was found | Used? |
|---|---|---|
| **Movebank Data Repository** (`datarepository.movebank.org`, DSpace 7 REST API) | 83 published data packages listed and read: title, DOI, licence, species, file list with byte sizes and MD5 checksums | **Yes**: 23 datasets |
| Hugging Face datasets | Searched for animal GPS / telemetry / collar / Movebank: only images, text and LLM datasets, no individual GPS tracks | No: nothing suitable |
| Kaggle | Downloads need a Kaggle account and an API token; creating accounts or entering keys on someone's behalf is not allowed here | No |
| GitHub | Not searched systematically. The Movebank Data Repository is the original publisher of these datasets and records each file's licence and checksum, so it was used directly | No |

**Selection rules** (applied to the 83 packages):

- Mammals with GPS fixes of individually identified animals.
- Licence **CC0 1.0** or **CC BY 4.0** only. CC BY-NC datasets (e.g. Etosha elephants) were left out.
- Wild animals only: cattle and other herded livestock were left out.
- Size: very large studies were left out to keep the download under 600 MB (Ya Ha Tinda elk full study 290 MB,
  SW Alberta elk 150 MB, Utah ungulates 4.9 M rows, baboons 19 M rows).
- **Fix interval decides the role.** The features use a 30-min grid and need fixes at most 2 h apart. Datasets
  with a median interval of at most 65 min are **training** populations. Coarser ones (2–4 h) are a **stress
  test** only.

**Download and verification.** Every file was downloaded from its repository URL in 4 MB range requests. Each
file was checked against the repository's byte size and MD5, and its SHA-256 recorded in
`datasets/movebank_extra.py`. The server cut long transfers short several times; the downloader detects and
repairs that, and `python -m ai_engine.datasets.fetch` does the same.

- 23 Movebank datasets, 69 files, 578.4 MB, plus the Kruger elephants and NASA FIRMS (registered earlier).
- `python -m ai_engine.datasets.fetch --verify` checks all 76 files (all **verified** on 2026-12-22).

**Data cleaning** is the same code path any user file goes through (`pipeline.prepare`): automatic column
mapping, the data owners' outlier flags, invalid coordinates, duplicates and a 15 m/s spike filter. Two datasets
needed attention:

- **Oklahoma wild pigs.** Timestamps are damaged in the source (`2019-01-01 00:00:0S`). The schema now repairs
  such values to the minute; nothing is dropped.
- **Lowland tapirs.** The file includes stationary **calibration collars** under the pseudo-species
  "calibration". They are excluded (`training/multi.py: NON_ANIMAL`).

### Training populations (17 populations, 12 species, 383 animals)

A population is one species in one dataset. Each one is split by whole animals: 25% held out for evaluation,
seed 42. Populations with fewer than 5 animals hold out the last 30% of each track instead.

| Population | Species | Animals | Clean fixes | Fix interval | Period | Region (lat, lon) | Licence | DOI |
|---|---|---|---|---|---|---|---|---|
| kruger_elephants | *Loxodonta africana* | 14 | 283,688 | 30 min | 2007-08-13 to 2009-08-12 | -25.4 to -24.0, 31.1 to 32.0 | CC0 1.0 | [10.5441/001/1.403h24q5](https://doi.org/10.5441/001/1.403h24q5) |
| black_bears_connecticut | *Ursus americanus* | 21 | 156,366 | 60 min | 2019-02-20 to 2021-04-13 | 41.5 to 42.1, -73.4 to -72.6 | **CC BY 4.0** | [10.5441/001/1.706](https://doi.org/10.5441/001/1.706) |
| buffalo_kruger | *Syncerus caffer* | 6 | 24,653 | 60 min | 2005-02-17 to 2006-12-31 | -25.2 to -24.1, 31.6 to 32.0 | CC0 1.0 | [10.5441/001/1.j900f88t](https://doi.org/10.5441/001/1.j900f88t) |
| cougars_coyotes_utah_idaho | *Canis latrans* | 16 | 195,982 | 5 min | 2004-12-27 to 2015-06-27 | 38.4 to 43.9, -112.8 to -112.0 | CC0 1.0 | [10.5441/001/1.7d8301h2](https://doi.org/10.5441/001/1.7d8301h2) |
| elephants_kenya_ste | *Loxodonta africana* | 2 | 23,494 | 60 min | 2008-03-22 to 2014-02-08 | 0.5 to 15.7, -3.1 to 37.6 (one elephant in Samburu, Kenya; one in Gourma, Mali) | CC0 1.0 | [10.5441/001/1.f321pf80](https://doi.org/10.5441/001/1.f321pf80) |
| elk_banff | *Cervus elaphus* | 31 | 138,425 | 60 min | 2001-12-13 to 2005-02-21 | 51.4 to 52.2, -116.4 to -115.3 | CC0 1.0 | [10.5441/001/1.k8s2g5v7](https://doi.org/10.5441/001/1.k8s2g5v7) |
| jackals_etosha | *Canis mesomelas* | 22 | 130,686 | 60 min | 2009-02-07 to 2011-01-16 | -19.3 to -18.8, 15.5 to 16.1 | CC0 1.0 | [10.5441/001/1.n1r7ds5r](https://doi.org/10.5441/001/1.n1r7ds5r) |
| jaguars_pantanal | *Panthera onca* | 13 | 42,912 | 60 min | 2011-12-01 to 2016-04-18 | -17.2 to -16.8, -57.6 to -57.3 | CC0 1.0 | [10.5441/001/1.3c4fv0m4](https://doi.org/10.5441/001/1.3c4fv0m4) |
| tapirs_brazil | *Tapirus terrestris* | 43 | 222,232 | 60 min | 2009-09-24 to 2019-10-19 | -21.8 to -19.2, -55.9 to -53.4 | CC0 1.0 | [10.5441/001/1.03ck4s52](https://doi.org/10.5441/001/1.03ck4s52) |
| whitetail_deer_florida | *Odocoileus virginianus* | 15 | 40,811 | 10 min | 2019-08-03 to 2019-09-05 | 28.1 to 28.2, -81.0 to -80.8 | CC0 1.0 | [10.5441/001/1.293](https://doi.org/10.5441/001/1.293) |
| whitetail_deer_virginia | *Odocoileus virginianus* | 34 | 559,823 | 60 min | 2019-01-14 to 2021-12-21 | 37.9 to 38.3, -80.0 to -79.5 | CC0 1.0 | [10.5441/001/1.718](https://doi.org/10.5441/001/1.718) |
| wild_pigs_florida | *Sus scrofa* | 10 | 79,165 | 30 min | 2019-06-27 to 2021-01-13 | 26.5 to 26.6, -81.2 to -81.1 | CC0 1.0 | [10.5441/001/1.719](https://doi.org/10.5441/001/1.719) |
| wild_pigs_oklahoma | *Sus scrofa* | 18 | 45,078 | 60 min | 2019-01-01 to 2020-04-01 | 34.0 to 34.1, -97.3 to -97.2 | CC0 1.0 | [10.5441/001/1.672](https://doi.org/10.5441/001/1.672) |
| wild_pigs_south_carolina | *Sus scrofa* | 16 | 13,939 | 60 min | 2023-04-09 to 2024-08-02 | 34.6 to 34.8, -82.9 to -82.8 | CC0 1.0 | [10.5441/001/1.667](https://doi.org/10.5441/001/1.667) |
| wildebeest_kenya | *Connochaetes taurinus* | 36 | 279,082 | 60 min | 2010-05-25 to 2013-01-15 | -3.0 to -1.1, 34.8 to 37.7 | CC0 1.0 | [10.5441/001/1.h0t27719](https://doi.org/10.5441/001/1.h0t27719) |
| wolves_alberta_bc | *Canis lupus* | 68 | 174,443 | 61 min | 2000-01-25 to 2011-06-22 | 50.5 to 55.3, -121.4 to -114.9 | **CC BY 4.0** | [10.5441/001/1.662](https://doi.org/10.5441/001/1.662) |
| wolves_yellowstone | *Canis lupus* | 18 | 23,604 | 60 min | 2019-01-01 to 2020-05-16 | 44.1 to 45.2, -111.2 to -109.9 | CC0 1.0 | [10.5441/001/1.717](https://doi.org/10.5441/001/1.717) |

Totals: 2,434,383 clean fixes and 3,250,667 scorable 3-h windows. Training uses at most 40,000 windows per
population, drawn evenly over its animals, so the largest studies don't dominate.

The cougar/coyote dataset also contains 2 cougars with fixes about 4–5 h apart: they produce no scorable windows,
so that population is coyotes only.

### Stress-test datasets (never used for training)

| Dataset | Species | Fix interval | Licence | DOI |
|---|---|---|---|---|
| cougars_utah | *Puma concolor* | 120 min | CC0 1.0 | [10.5441/001/1.712](https://doi.org/10.5441/001/1.712) |
| moose_wyoming | *Alces alces* | 120 min | CC0 1.0 | [10.5441/001/1.714](https://doi.org/10.5441/001/1.714) |
| mule_deer_wyoming | *Odocoileus hemionus* | 120 min | CC0 1.0 | [10.5441/001/1.708](https://doi.org/10.5441/001/1.708) |
| wolves_alberta_latham | *Canis lupus* | 120 min | CC0 1.0 | [10.5441/001/1.7vr1k987](https://doi.org/10.5441/001/1.7vr1k987) |
| reindeer_iceland | *Rangifer tarandus* | 180 min | CC0 1.0 | [10.5441/001/1.vp4cf4qg](https://doi.org/10.5441/001/1.vp4cf4qg) |
| feral_horses_wyoming | *Equus ferus* | 240 min | CC0 1.0 | [10.5441/001/1.4q2t4fn8](https://doi.org/10.5441/001/1.4q2t4fn8) |
| pronghorn_wyoming | *Antilocapra americana* | 240 min | CC0 1.0 | [10.5441/001/1.74pf3n2p](https://doi.org/10.5441/001/1.74pf3n2p) |

### What is still missing

- **No Nilgiris data, and no open tracks of Asian elephant, gaur, sambar, chital, tiger or leopard** were found
  (the earlier search below found none on Movebank either).
- These species are covered by relatives in the training data: other elephants, wild pigs, deer, bovids, canids
  and big cats. The model's taxonomy (`preprocessing/taxonomy.py`) maps them to those families. When their own
  data is supplied (at least about 10 animal-days), it is compared with its own normal movement.

### Citations

The CC BY 4.0 datasets **must** be credited; the CC0 ones are credited as good practice. They are listed in
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) and in each model card (`training_data.datasets`).

---

# Single-dataset model 1.0.0 (original report)

Researched 2026-12-19/20 from official repository records: the Movebank Data Repository API, data-package
READMEs and NASA FIRMS archives.

Every fact below marked **verified** was read from the official record or measured on the downloaded file.
Facts marked **listed** come from a repository search listing or a search-engine summary and were not checked
further. Nothing here is invented. If a number is missing, it was not established.

## What the model needs

To learn movement, the model needs **individual trajectories**: repeated GPS positions of the same animal over
time. That means an individual id, a timestamp, latitude and longitude. Occurrence records (GBIF) and
camera-trap detections don't identify individuals across time, so speed, straightness and range features can't
be computed from them.

None of the candidate datasets contains verified wildfire labels. The model therefore learns *normal*
movement and flags departures from it. It does not detect fire.

## Candidates

| Dataset | Source / DOI | Species | Size | Coverage | Licence | Status | Suitability |
|---|---|---|---|---|---|---|---|
| **ThermochronTracking Elephants Kruger 2007** (Slotow, Thaker & Vanak 2019) | Movebank Data Repository, [doi:10.5441/001/1.403h24q5](https://doi.org/10.5441/001/1.403h24q5); paper [doi:10.3389/fevo.2019.00004](https://doi.org/10.3389/fevo.2019.00004) | *Loxodonta africana*, 14 adult females (herd leaders, from the reference data) | **283,688 GPS fixes**; CSV 43,776,326 B | Kruger NP, South Africa; lat −25.38 to −23.98, lon 31.06 to 32.00; **2007-08-13 to 2009-08-12** | **CC0 1.0** | **verified** (downloaded, profiled) | **Selected.** Real, regular 30-min telemetry with a collar temperature sensor, and an open licence |
| African elephants in Etosha NP (Tsalyuk et al. 2018) | Movebank Data Repository, doi:10.5441/001/1.3nj3qj45 | *Loxodonta africana* | not checked | Etosha NP, Namibia | **CC BY-NC 4.0** (repository listing) | listed | Possible second training or validation set; non-commercial licence |
| Wild pig GPS, Oklahoma rangeland | Movebank Data Repository, doi:10.5441/001/1.672 | *Sus scrofa* | not checked | Oklahoma, USA | CC0 1.0 (listing) | listed | Candidate for a wild boar reference (a PyraSense species) |
| GPS tracking of wild pigs in southern Florida (2019–2021) | Movebank Data Repository, doi:10.5441/001/1.719 | *Sus scrofa* | not checked | Florida, USA | CC0 1.0 (listing) | listed | As above |
| Invasive wild pig movement, South Carolina | Movebank Data Repository, doi:10.5441/001/1.667 | *Sus scrofa* | 16 individuals, hourly GPS, 2023–2024 (search summary) | South Carolina, USA | CC0 1.0 (listing) | listed | As above |
| Barn owls before/after wildfire (Huysman et al. 2021) | Movebank Data Repository, doi:10.5441/001/1.82b5h1rk | *Tyto alba*, 32 birds (search summary) | not checked | Vineyards, California | not checked | listed | The only fire-response telemetry found. It is birds, not our mammals, so not used |
| Sundaic elephants (Peninsular Malaysia, Borneo) | Dryad, [doi:10.5061/dryad.sj3tx967x](https://datadryad.org/dataset/doi:10.5061/dryad.sj3tx967x) | *Elephas maximus* | the study used 600,000+ fixes from 102 elephants (search summary); the files appear to be home ranges and rasters | SE Asia | not checked | listed | Probably no raw fixes; not usable without checking |
| Asian elephant, gaur, chital in Movebank Data Repository | repository search API | *Elephas maximus*, *Bos gaurus*, *Axis axis* | **0 matching items** ("Elephas", "Bos gaurus"); "Axis axis" returned only unrelated studies | — | — | **verified** (search) | No open trajectories found for the PyraSense species |
| GBIF occurrences | gbif.org | many | not counted | global | per record (CC0 / CC BY / CC BY-NC) | general knowledge | **Unsuitable for movement features**: no individual tracks. Useful only for species presence/range priors |
| Camera-trap datasets (e.g. LILA BC) | — | many | — | — | — | not evaluated this round | No individual identity over time; relevant to a camera-activity model, not this one |

**Validation-only data:** NASA FIRMS MODIS Collection 6.1, South Africa archives 2007, 2008, 2009.

- 4,184,310 B, 3,802,320 B and 3,658,731 B respectively; **verified**, with SHA-256 recorded in `datasets/sources.py`.
- NASA open data (cite LANCE FIRMS, DOI 10.5067/FIRMS/MODIS/MCD14ML).
- Inside the elephants' extent ±0.25° over the study period, with confidence ≥ 30: **2,788 detections**.

## Data quality of the selected dataset (measured)

| Check | Result |
|---|---|
| Rows / columns | 283,688 / 11 (`event-id, visible, timestamp, location-long, location-lat, external-temperature, sensor-type, individual-taxon-canonical-name, tag-local-identifier, individual-local-identifier, study-name`) |
| Missing values | 0 in every column |
| Data-owner outlier flags | `visible` = TRUE for all rows |
| Duplicates (animal + timestamp) | 0 |
| Invalid / (0,0) coordinates | 0 |
| Spike filter (> 15 m/s in and out) | 0 removed |
| Fix interval | median 30 min. Percentiles: 1st 29, 5th 30, 95th 90, 99th 210 min (gaps from missed fixes) |
| Fixes per animal | 10,157 (AM306) to 31,721 (AM91) |
| Collar temperature | 6–47 °C. Measured on the collar, not air temperature; **not used** as a feature, because other datasets won't have it |
| Scorable 3-h windows after resampling | 285,766 (67% of 30-min grid points; the rest fall in gaps > 2 h or lack 6 h of history) |

## Why this dataset, and what that costs

- It is real, regular, long (2 years) and open (CC0). It has enough individuals (14) to hold whole animals out
  for testing.
- **Domain shift.** These are African savanna elephants in Kruger, not Asian elephants, gaur, chital or wild
  boar in the Nilgiris. The model's notion of "normal" is that of these animals.
  - For other species, scores are scaled on the species' own data when there is enough of it ("self
    reference"). Otherwise the training statistics are used ("global reference", flagged low trust).
  - Retraining on local data, such as the organisers' data, is the intended fix and takes under a minute.

## Acquisition

```powershell
.venv\Scripts\python.exe -m ai_engine.datasets.fetch
```

```powershell
.venv\Scripts\python.exe -m ai_engine.datasets.fetch --verify
```

Files go to `data/raw/movebank/kruger_thermochron_2007/` and `data/raw/firms/`, which git ignores. Each file
is checked against the byte size and SHA-256 recorded in `datasets/sources.py`.

Cite:

- Slotow R, Thaker M, Vanak AT (2019) *Data from: Fine-scale tracking of ambient temperature and movement
  reveals shuttling behavior of elephants to water.* Movebank Data Repository. doi:10.5441/001/1.403h24q5
- Thaker M, Gupte PR, Prins HHT, Slotow R, Vanak AT (2019) *Frontiers in Ecology and Evolution* 7:4.
- NASA FIRMS MODIS C6.1 (MCD14ML).

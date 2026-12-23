# PyraSense AI engine: wildlife movement anomaly models

Trained, tested unsupervised ML models. They learn what normal animal movement looks like from **real GPS
telemetry**, and score how unusual new movement is.

- They flag *unusual behaviour*. They never say why, and they never say there is a fire.
- In PyraSense, a flagged animal is a reason to point cameras and sensors at that place.

| Model | Trained on | Use it for |
|---|---|---|
| **1.0.0** (backend default) | 14 Kruger elephants | Kruger-like elephant data; it is the best model on its own data |
| **2.1.0** | 17 populations of 12 species from 17 public datasets | any other species, region or collar schedule ([details](#multi-dataset-model-210)) |
| 2.0.0 | same data as 2.1.0 | superseded by 2.1.0; kept so its reports can be reproduced |

## Single-dataset model 1.0.0

| | |
|---|---|
| Algorithm | Isolation Forest (scikit-learn 1.10.0), 300 trees, 256 samples per tree, seed 42 |
| Training data | 14 GPS-collared African savanna elephants, Kruger NP, 2007–2009, 283,688 fixes, CC0 (see [DATASETS.md](DATASETS.md)) |
| Split | 10 animals train / **4 animals held out** (AM110, AM254, AM255, AM307); no trajectory is in both |
| Artefact | `saved_models/wildlife_iforest/1.0.0/model.joblib` (1.2 MB) + `model_card.json` (SHA-256 checked on load) |
| Reproducible | Retraining from scratch gives a bit-identical model (verified) |
| Evaluation | [reports/evaluation_1.0.0.json](reports/evaluation_1.0.0.json), [reports/model_comparison.json](reports/model_comparison.json) |

## Architecture

```
tracking file / JSON / CSV upload (any column names)
  -> preprocessing/schema.py   map columns -> animal_id, timestamp(UTC), lat, lon [, species, id]
  -> preprocessing/clean.py    drop + flag: missing, bad time, invalid coords, source outliers, duplicates, GPS spikes
  -> feature_engineering/      per animal: local metres, 30-min grid (no interpolation across gaps > 2 h),
                               3 h and 24 h window features
  -> models/anomaly.py         species-relative robust scaling -> Isolation Forest -> score, percentile, class,
                               descriptive pattern, top 3 deviations
  -> inference/predict.py      one result per input row (or the reason it could not be scored)
  -> backend /api/v1/ml/...    FastAPI endpoints; /health shows the model as connected
  -> PyraSense frontend        (operator investigates with cameras/sensors; only an operator verifies anything)
```

Training (`training/`), evaluation (`evaluation/`) and inference (`inference/`) are separate entry points. They
share one preprocessing and feature code path (`pipeline.py`), so features are computed the same way in
training and in production.

## Features: what the model looks at, and why

Only positions and times are used, so any tracking file works. The features are standard movement-ecology
descriptors, all computed on a regular 30-min grid. That makes data with 5-min, 30-min or 1-h fixes comparable;
a test checks this.

| Feature (log-transformed where heavy-tailed) | Meaning | Why it matters |
|---|---|---|
| speed now / mean / max over 3 h | step speeds | flight, running, unusual activity |
| straightness over 3 h | net displacement ÷ path length | directed escape vs foraging/meandering |
| net displacement over 3 h | how far it actually got | sustained relocation |
| distance from the previous day's centroid; same ÷ that day's spread | range departure | leaving the area it was using |
| 3 h speed ÷ previous day's median speed | change vs its own recent behaviour | sudden change for this individual |
| local solar hour (sin/cos, from longitude) | time of day that works in any time zone | movement at unusual hours |

Each feature is scaled per species with its training median and IQR before entering the forest. Species and
the collar temperature are deliberately **not** model inputs: species is handled by the scaling, and other
datasets won't have the temperature sensor.

## Why Isolation Forest (measured, not assumed)

Five methods were compared on the **training animals only**, using 5-fold cross-validation grouped by animal.
In each fold, synthetic anomalies were injected into the validation animals' real tracks.

| Method | ROC-AUC | PR-AUC | Scoring speed |
|---|---|---|---|
| Local Outlier Factor | 0.891 ± 0.020 | 0.485 ± 0.073 | 46 µs/window |
| **Isolation Forest** | **0.890 ± 0.008** | **0.478 ± 0.038** | **17 µs/window** |
| One-Class SVM | 0.855 ± 0.015 | 0.434 ± 0.034 | 13 µs/window |
| Robust Gaussian (MCD) | 0.839 ± 0.016 | 0.216 ± 0.024 | <1 µs/window |
| Robust z-score baseline (no learning) | 0.799 ± 0.018 | 0.201 ± 0.010 | <1 µs/window |

Isolation Forest and LOF are tied. Isolation Forest was chosen because:

- its results vary half as much between folds;
- it scores about 3× faster;
- it trains on all data (LOF needed a 20k subsample);
- it has no neighbour-count parameter to tune.

An autoencoder or LSTM was not built. There are 10 features, no labels and one day of hackathon. Deep models
would add tuning risk without a way to show they are better.

## Evaluation of 1.0.0 (all on the 4 held-out elephants unless stated)

**A. Real held-out tracks.** 92,426 windows. The model flagged 4.65% as *unusual or above* and 0.96% as
*anomalous*. The thresholds were set at the 95th and 99th percentile of out-of-fold training scores, so 5% and
1% are expected.

- Per animal: 4.5–5.0%. The thresholds carry over to animals the model never saw.
- These are **alert rates, not false-positive rates**. There are no ground-truth labels, and real tracks
  contain real unusual events.

**B. Synthetic sensitivity test.** This is not real-world accuracy.

- 549 events were injected into the held-out real tracks; the magnitudes are relative to each animal's own
  95th-percentile speed. 5,500 positive windows out of 71,398 (base rate 7.7%).
- Overall ROC-AUC 0.870, PR-AUC 0.394.

| Threshold | Precision | Recall | F1 | False-positive rate | TP / FP / FN / TN |
|---|---|---|---|---|---|
| unusual (p95) | 0.445 | 0.442 | 0.443 | 0.046 | 2,429 / 3,033 / 3,071 / 62,865 |
| anomalous (p99) | 0.557 | 0.145 | 0.230 | 0.010 | 797 / 633 / 4,703 / 65,265 |

| Injected pattern | ROC-AUC | Recall at *unusual* | Recall at *anomalous* |
|---|---|---|---|
| strong flight (3× top speed, 2 h) | 0.940 | 0.77 | 0.46 |
| moderate flight (1.5×, 3 h) | 0.864 | 0.36 | 0.06 |
| erratic fast movement (2×, 2 h) | 0.824 | 0.35 | 0.04 |
| night movement (1.5×, 2 h at 22:00) | 0.849 | 0.30 | 0.03 |

In plain terms:

- Strong, sustained flight is caught well.
- Subtle changes mostly are not.
- Negatives are real data, so "false positives" may include genuinely unusual real behaviour.

**C. Real-world weak validation against NASA FIRMS fire detections.** The question: are elephants scored as
more unusual within 5 km of a fire detected in the previous 24 h? This was tested with out-of-fold scores
for all 14 animals (285,766 windows) and 2,788 detections.

- **No reliable association.** One-sided Mann–Whitney p = 0.88.
- In the same month, the unusual-alert rate near fires was 1.0 point lower than far from them.
- The 0–2 km bin shows 9.1% (95% CI 4.2–18.5%), but it has only 66 windows.
- The saved model on the 4 test animals agrees (p = 0.12, month-matched −1.3 points).

This is reported because it matters: **in this data, unusual elephant movement is not by itself evidence of
fire.** That is exactly why PyraSense treats an anomaly as a prompt to look with cameras and sensors, never as a
fire alert. Caveats: many Kruger fires are prescribed burns, MODIS sees about 4 overpasses a day at 1 km, and
elephants may ignore or even approach fires.

## Multi-dataset model 2.1.0

The same features and algorithm as 1.0.0, trained on many species, so that it works on tracking data from
species, places and collar schedules it has never seen.

| | |
|---|---|
| Algorithm | 17 Isolation Forests, one per training population (60 trees each, 256 samples per tree, seed 42), merged into one model of 1,020 trees in which every population counts equally |
| Training data | 17 populations (one species in one study), 12 species, 383 animals, 2,434,383 clean GPS fixes, 3.25 million windows; at most 40,000 windows per population. CC0 / CC BY 4.0, listed in [DATASETS.md](DATASETS.md) |
| Held out | 25% of the animals of every population (93 animals). A study with fewer than 5 animals holds out the last 30% of each track |
| Scaling | each population with its own median and IQR |
| Classes | percentile among the reference population's own scores: 95th or above is *unusual*, 99th or above *anomalous* |
| Artefact | `saved_models/wildlife_iforest/2.1.0/model.joblib` (4.5 MB) + `model_card.json` |
| Reports | [reports/evaluation_2.1.0.json](reports/evaluation_2.1.0.json), [reports/generalization_2.1.0.json](reports/generalization_2.1.0.json) |
| Serve it | `$env:WILDLIFE_MODEL_DIR = "ai_engine\saved_models\wildlife_iforest\2.1.0"`; the backend default is still 1.0.0 |

### What happens to a file it has never seen

1. **The file is read whatever its layout.** Supported:
   - any column names; comma, semicolon or tab separators; UTF-8, Windows-1252 or Latin-1 text;
   - dates as dd/mm or mm/dd: the order that gives continuous tracks wins, and the response says which;
   - separate date and time columns, and epoch seconds or milliseconds;
   - N/S/E/W and comma-decimal coordinates;
   - seconds damaged in the source file, and rows in any order.

   Excel files must be saved as CSV first; the API says so.
2. **Each species is compared with its own normal movement.** With at least 500 scorable windows of a species
   (about 10 animal-days of fixes at most 2 h apart), it is scaled with its own median and IQR and classified
   against its own scores (`species_reference: self`). Smaller inputs fall back in order to:
   - the same species in the training data;
   - the same taxonomic family (chital → deer);
   - all training data (low trust; the response says so).

   Each fallback uses the score distribution that was stored for that reference at training time.
3. **The merged forest scores every window.**

**Checked on real data.** Three held-out wild pigs (4,261 real fixes) were written five ways:

- a Movebank CSV;
- a collar-maker export (semicolons, Windows-1252, comma decimals, dd.mm.yyyy with UTC and local columns);
- an Indian field sheet (dd/mm/yyyy in IST, N/E coordinates);
- JSON lines with epoch milliseconds;
- a shuffled TSV.

All five give identical scores and classes for all 3,780 scored fixes. With the ID column removed (one track),
98% of classes agree. That is expected: a single animal is then compared only with itself.

### How the recipe was chosen

Every candidate was trained on 16 populations and tested on the 17th, once for each population (leave one
population out). Settings for this comparison: pooled forests had 150 trees, per-population forests 60; each
population contributed at most 20,000 training windows; at most 15 animals were used per synthetic test.

The two measures:

- **Alert rate:** the share of the unseen population's real windows flagged by fixed thresholds.
- **ROC-AUC:** how well synthetic events injected into its tracks are ranked (median of the 17 populations).

| Candidate | Alert rate on the unseen population (aim 5%) | Within 2–10% | ROC-AUC |
|---|---|---|---|
| Robust scaling, one pooled forest | 0.0–13.5% | 9 of 17 | 0.883 |
| Rank (quantile) scaling, one pooled forest (= 2.0.0) | 4.1–6.4% | 17 of 17 | 0.863 |
| Rank scaling + time-of-day activity feature | 3.8–6.7% | 17 of 17 | 0.850 |
| Rank scaling, robust above the 90th percentile | 0.7–10.0% | 11 of 17 | 0.884 |
| Rank scaling, one forest per population | 4.2–6.1% | 17 of 17 | 0.861 |
| **Robust scaling, one forest per population (= 2.1.0)** | 0.7–15.7% with fixed thresholds; **5% by design** with per-population classes | — | **0.904** |

What this showed:

- **Robust scaling ranks extreme events better,** because it keeps how far an extreme value lies from the bulk.
  With fixed thresholds, though, a new population's alert rate then depends on how heavy-tailed its movement
  is (0–16%). Rank scaling fixed the rate but lost sensitivity; that is why 2.0.0 was superseded.
- **Under robust scaling, one forest per population beats one pooled forest** (0.904 vs 0.883). Under rank
  scaling it makes no difference.
- **Classifying each population against its own scores** fixes the alert rate while keeping the better
  ranking. 2.1.0 combines both changes.
- **The time-of-day activity feature made things worse** and was dropped.

### Evaluation of 2.1.0

**A. Held-out real tracks.** 821,585 windows from 93 animals never seen in training, plus the last 30% of two
tracks. 5.00% were *unusual or above* and 1.00% *anomalous*. That is by design, because each population is
classified against its own scores.

The informative check is the path that small inputs take. The same animals were classified against their
species' training statistics and stored training scores:

- 4.0% were flagged overall, 1.1–15.8% per population.
- The outlier is Florida white-tailed deer (15.8%). Its species reference pools deer from Florida (fixes every
  10 min) and Virginia (every 60 min).

**B. Synthetic sensitivity test.** Events were injected into the held-out tracks of all 17 populations. This
is not real-world accuracy.

| | 2.0.0 | 2.1.0 |
|---|---|---|
| ROC-AUC (all populations pooled) | 0.841 | **0.872** |
| PR-AUC | 0.340 | **0.436** |
| Precision / recall at *unusual* | 0.41 / 0.31 | **0.52 / 0.40** |
| ROC-AUC, strong flight (3× top speed, 2 h) | 0.937 | **0.952** |
| ROC-AUC, moderate flight (1.5×, 3 h) | 0.840 | **0.869** |
| ROC-AUC, erratic fast movement (2×, 2 h) | 0.797 | **0.843** |
| ROC-AUC, night movement (1.5×, 2 h at 22:00) | 0.785 | **0.820** |

Per-population ROC-AUC ranges from 0.76 (Alberta–BC wolves) to 0.95 (wildebeest). 2.1.0 is better than 2.0.0
in 13 of 17 populations, and worse for both wolf populations, the tapirs and the coyotes.

**C. NASA FIRMS (Kruger).** There is no reliable association between anomaly scores and fires within 5 km
(out-of-fold Mann–Whitney p = 0.76). That is the same conclusion as for 1.0.0.

**D. Kruger head to head.** Both models were scored on the same 4 held-out elephants with the same injected
events.

| Model | ROC-AUC | PR-AUC | Recall at *unusual* |
|---|---|---|---|
| 1.0.0 | 0.870 | 0.394 | 0.44 |
| 2.1.0 | 0.848 | 0.384 | 0.34 |

The specialist is still better on its own data, so for Kruger-like elephants keep 1.0.0.

### On populations it has never seen

The full recipe was refitted 17 times. Each time one population was left out and then scored as if a stranger
had uploaded it ([report](reports/generalization_2.1.0.json)). The windows and injected events are the same in
every row, so the rows compare directly.

| Model | Alert rate on the unseen population (aim 5%) | Synthetic ROC-AUC, median (lowest) |
|---|---|---|
| **2.1.0** | 5.0% in all 17 (by design) | **0.889** (0.767) |
| 2.0.0 recipe | 3.7–6.0% | 0.846 (0.806) |
| 1.0.0 as released (Kruger elephants only; 16 populations) | 0.45–15.6%; only 8 of 16 between 2% and 10% | 0.901 (0.813) |
| 2.1.0 with the trained species' statistics instead of its own | 1.3–22.8% where the species is also in another training population | 0.862 |

What this means:

- **2.1.0 versus 2.0.0.** 2.1.0 ranks injected events clearly better: it is ahead in 13 of 17 populations. Its
  alert rate is the same everywhere.
- **The Kruger-only 1.0.0 still ranks injected events slightly better** on 14 of the 16 populations it never
  saw (median 0.901 vs 0.889). More training data did not make the forest more sensitive to these patterns.
  What makes a model work on other data is comparing each population with its own normal movement and
  calibrating against it. With fixed thresholds, 1.0.0's alert rates swing from 0.45% to 15.6%.
- **Weakest populations:** wolves (0.77–0.78), coyotes and tapirs (0.81–0.82). On those, 2.0.0 and 1.0.0 do
  better.
- **Small inputs are less reliable.** For a species that is in the training data but comes from another region,
  a small input is classified less reliably: 1.3–22.8% alerts. Send at least 500 windows of each species (about
  10 animal-days) so the input becomes its own reference.

**Stress test.** These datasets were never trained on.

- Recorded every 2 h: cougars (ROC-AUC 0.92), moose (0.91), mule deer (0.93) and Alberta wolves (0.79). They are
  scored, with a low-trust note.
- Recorded every 3–4 h: reindeer, feral horses and pronghorn give no windows at all, because the features need
  fixes at most 2 h apart.

### Limitations of 2.1.0

- **No labels exist.** Synthetic results measure sensitivity to the injected patterns, not real-world accuracy.
- **Classes are relative.** In an input big enough to be its own reference, about 5% of windows are always
  flagged. If most of a file is unusual, only its most unusual 5% is flagged. Send recent fixes together with at
  least about 10 days of history.
- **No Nilgiris data.** There are no open tracks of Asian elephant, gaur, sambar, chital, tiger or leopard.
  They are covered by related species, and by their own data when it is supplied.
- **Fix interval.** Fixes more than 2 h apart can't be used. Data recorded every 2 h is scored, with a
  low-trust note.
- **Where it is weaker.** 1.0.0 is better on Kruger elephants. On the synthetic test, 2.1.0 is weaker than 2.0.0
  for wolves, tapirs and coyotes.
- **No causes.** It says nothing about why an animal moved, and it never indicates a fire.

## Output (per observation)

```json
{
  "observation_id": "row-146", "animal_id": "E-01", "species": "Asian elephant",
  "timestamp": "2007-08-16T02:01:00Z", "location": {"lat": -24.29537, "lon": 31.82127},
  "anomaly_score": 0.61598, "score_percentile": 99.2, "classification": "anomalous",
  "pattern": "unusual_feature_combination", "model_version": "wildlife_iforest 1.0.0",
  "features": {"speed_now_m_s": 0.0042, "speed_mean_3h_m_s": 0.0119, "straightness_3h": 0.046,
               "net_displacement_3h_m": 5.9, "distance_from_24h_centroid_m": 2107.2, "local_solar_hour": 4.12,
               "window_end_utc": "2007-08-16T02:00:00Z", "...": "..."},
  "top_deviations": [{"feature": "net_disp_3h", "description": "net displacement over 3 h", "value": 5.92,
                      "typical": 830.86, "unit": "m", "robust_z": -3.74}, "..."],
  "species_reference": "self", "data_quality": "ok"
}
```

This is real output of the code, from a format test that relabelled real Kruger fixes as "Asian elephant" with
India-time timestamps.

| Field | Meaning |
|---|---|
| `anomaly_score` | −IsolationForest.score_samples. Higher means more unusual. **Not a probability** and not calibrated |
| `score_percentile` | 1.0.0 / 2.0.0: rank among out-of-fold training scores. 2.1.0: rank among the reference population's own scores (the species' windows in this input, or its stored training scores) |
| `classification` | `normal` < p95 ≤ `unusual` < p99 ≤ `anomalous`; `not_scored` when the features could not be computed |
| `pattern` | descriptive only: `rapid_directed_movement`, `range_departure`, `erratic_fast_movement`, `unusual_activity_for_time_of_day`, `unusual_inactivity`, `unusual_feature_combination` |
| `top_deviations` | the 3 features furthest from the species' typical values (robust z) |
| `species_reference` | `trained` (species in training data), `self` (scaled on its own data, needs ≥ 500 windows; multi-dataset models use it first for every species), `group` (multi-dataset models: a trained species of the same family), `global` (too little data and no relative in the training data, low trust) |
| `data_quality` | `ok`, `insufficient_history_or_gap`, `invalid_coordinates`, `duplicate`, `implausible_speed`, `unparseable_timestamp`, `missing_required_field`, `flagged_outlier_by_source` |

## Using the organisers' data (or any tracking file)

**Quickest path: one command.** Put the file in `adapt_inbox\` at the repo root (created on the first run) or
pass its path. The runner checks the file, compares base / adapted / from-scratch on held-out animals, and saves
the adapted model only if it is calibrated and at least as good as the base model. It then evaluates the model
and prints the line that serves it. The summary goes to `reports/adapt_run_<version>.txt`. The simplest file
layout is [templates/tracking_template.csv](templates/tracking_template.csv).

```powershell
.venv\Scripts\python.exe -m ai_engine.adapt_my_data --tz Asia/Kolkata --species "Asian elephant"
```

Options: a file path as the first argument, `--version`, `--map field=column`, `--crs`, `--single-track`,
`--skip-compare` and `--force-adapt`. The steps below do the same thing one at a time.

Required: an **individual id, timestamp, latitude and longitude**. Column names are auto-detected:

- Movebank style (`individual-local-identifier`, `location-lat`);
- GBIF style (`decimalLatitude`);
- plain names (`collar`, `datetime`, `lat`/`lng`);
- separate `Date` + `Time` columns, and epoch seconds or milliseconds.

Override any mapping with `--map field=column`. Naive timestamps can be given a time zone with `--tz`, and
projected coordinates converted with `--crs EPSG:xxxxx`.

1. Check the file. This shows the detected mapping, data-quality counts, fix intervals, how much is scorable,
   and what to do next:

   ```powershell
   .venv\Scripts\python.exe -m ai_engine.preprocessing.inspect --data path\to\organisers.csv --tz Asia/Kolkata
   ```

2. Score it with the released model:

   ```powershell
   .venv\Scripts\python.exe -m ai_engine.inference.predict --data path\to\organisers.csv --tz Asia/Kolkata --out results.json
   ```

3. Recommended for new species or regions: train a dedicated model on their data (under a minute). It holds
   out whole animals, or the last 30% of each track if there are fewer than 5 animals:

   ```powershell
   .venv\Scripts\python.exe -m ai_engine.training.train --data path\to\organisers.csv --version org-1.0.0 --tz Asia/Kolkata
   ```

   ```powershell
   .venv\Scripts\python.exe -m ai_engine.evaluation.evaluate --model ai_engine\saved_models\wildlife_iforest\org-1.0.0
   ```

   Or **adapt** the released model to their data instead of starting from zero (see *Domain adaptation* below):

   ```powershell
   .venv\Scripts\python.exe -m ai_engine.training.adapt --data path\to\organisers.csv --version org-adapt-1.0.0 --tz Asia/Kolkata
   ```

   To choose between the released model, the adapted one and a from-scratch one, compare them on held-out
   animals from the same file (about 1 min):

   ```powershell
   .venv\Scripts\python.exe -m ai_engine.evaluation.adaptation_study --data path\to\organisers.csv --tz Asia/Kolkata
   ```

4. To serve it, set the environment variable in the shell that starts uvicorn, then restart the backend.
   A relative path is resolved from the repo root. `backend/.env` does not work here, because that file is only
   read into the backend's own settings.

   ```powershell
   $env:WILDLIFE_MODEL_DIR = "ai_engine\saved_models\wildlife_iforest\org-1.0.0"
   ```

What won't work, and the tool says so: files with **no individual identity**, such as GBIF occurrences or
camera-trap detections, can't produce movement features. Fixes more than 2 h apart are also not scored, unless
you retrain with `--max-gap-min`. Training never overwrites an existing version.

## Domain adaptation (`training/adapt.py`)

Adaptation starts from a trained model and fits it to a new domain (species, region or collar schedule) using
only the new data's training split. It has three steps:

1. **Feature alignment.** The per-species median/IQR reference is re-fitted on the target windows. The target's
   typical movement then lands in the scaled space the base trees learned.
2. **Forest augmentation.** The 300 base trees are kept unchanged. `--target-trees` (default 300) new trees are
   grown on target windows with scikit-learn `warm_start`. Each score averages over all 600 trees.
3. **Threshold recalibration.** p95/p99 come from out-of-fold scores on the target training animals.

New trees need at least 256 windows in every cross-validation fold. With less data, the command falls back to
alignment + recalibration and records that in the model card (`adaptation.note`). The output is a normal
artefact: `predict`, `evaluate` and the backend (`WILDLIFE_MODEL_DIR`) use it unchanged. The model card adds
`adapted_from` (base version and SHA-256) and `adaptation`.

**Stand-in study (no organisers' data yet).** The target was the 4 Kruger elephants the base model never saw.
Each model trained on the first 70% of each track (or its first N days) and was tested on the last 30%. The
numbers below are from [reports/adaptation_study_kruger_standin.json](reports/adaptation_study_kruger_standin.json).
A second injection seed (`..._injectseed99.json`) moves every number by at most 0.01. ROC-AUC and PR-AUC are on
**synthetic** injected anomalies.

| Target data per animal | Model | Alert rate (unusual+, aim 5%) | ROC-AUC | PR-AUC | Recall at unusual |
|---|---|---|---|---|---|
| — | base 1.0.0 as-is | 4.22% | 0.878 | 0.385 | 0.435 |
| 1 day (172 windows) | align (no new trees: too little data) | **0.95%** (miscalibrated) | 0.895 | 0.422 | 0.140 |
| 1 day | scratch | **1.45%** (miscalibrated) | 0.908 | 0.480 | 0.307 |
| 3 days (556) | adapted | 3.72% | 0.913 | 0.513 | 0.547 |
| 3 days | scratch | 3.30% | 0.913 | 0.527 | 0.534 |
| 30 days (4,489) | adapted | 4.60% | 0.910 | 0.503 | 0.588 |
| 30 days | scratch | 4.78% | 0.906 | 0.499 | 0.572 |
| all (66,968) | adapted (= `adapt-kruger-1.0.0`) | 3.94% | 0.891 | 0.438 | 0.471 |
| all | scratch | 3.60% | 0.889 | 0.446 | 0.452 |

What this shows:

- Fitting to the target animals helps. With 3 or more days per animal, every target-fitted model beats the
  unchanged base model on the synthetic test: ROC-AUC 0.878 → about 0.91, PR-AUC 0.385 → about 0.50.
- **Adapted and scratch are tied here.** That is expected: the stand-in is the same species in the same park, so
  the base trees add little the target data doesn't already have. The base trees should matter more with
  genuine domain shift and little data, but that is untested until real other-species data is available.
- **1 day per animal is too little.** Thresholds from 172 windows flag 1–1.5% instead of 5%. Below about 3 days per
  animal, keep the base model.
- More data was not monotonically better. Using all of the training span scored lower than its first 30 days,
  probably because two years of seasons widen what counts as normal. This is one stand-in with one training seed.
  Re-run the study on the organisers' file before choosing a model there.

## API handoff report (Wildlife anomaly ML)

| | |
|---|---|
| Provider | in-house (`ai_engine/`), served by the PyraSense FastAPI backend; no external API, no key |
| Auth / rate limits | none (local hackathon backend); 50,000 observations per JSON request, 25 MB per CSV upload |
| `GET /api/v1/ml/wildlife/model` | model card: version, algorithm, features, split, thresholds, limitations, evaluation summary |
| `POST /api/v1/ml/wildlife/score` | body `{"observations": [{...any columns...}], "column_map"?: {"lat": "Y"}, "default_species"?, "crs"?: "EPSG:32643", "assume_tz"?: "UTC", "single_track"?: false, "include_normal"?: true}` → `{"model", "summary", "results": [...]}` (one result per input row) |
| `POST /api/v1/ml/wildlife/score-csv` | multipart `file` (CSV/TSV, any delimiter) + the same options as form fields (`column_map` as a JSON string). Returns only non-normal and unscored rows by default (`include_normal=false`) |
| Errors | `{"error": {"code", "message"}}`. `422 VALIDATION_ERROR`: a required field is missing (the message says which), unknown `column_map` field, or unreadable file. `413 PAYLOAD_TOO_LARGE`. `503 MODEL_UNAVAILABLE`: artefact missing, failed its hash check, or pandas/scikit-learn not installed |
| Env vars | `WILDLIFE_MODEL_DIR` (optional; defaults to v1.0.0; `ai_engine\saved_models\wildlife_iforest\2.1.0` serves the multi-dataset model) |
| Dependencies | pandas 3.1.2, scikit-learn 1.10.0, joblib 1.6.0, scipy 1.18.1 (pinned in `backend/requirements.txt`) |
| Health | `GET /api/v1/health`: "Wildlife anomaly model" is `connected` when the artefact loads and verifies |
| Tests | `backend/tests/test_ml_api.py` (7) and `ai_engine/tests` (41). All pass, as does the full backend suite (71) |
| Not in `frontend/src/types/index.ts` | these are new endpoints. Parth needs a `WildlifeScoreResult` type matching the output above |
| Status | **READY** for scoring tracking data. **Not wired into the simulation engine** (see limitations) |

## What it learns, what it cannot do

- **Learns:** the joint distribution of speed, straightness, displacement, range use and time of day for the
  training animals.
- **Cannot determine:** the cause of unusual movement (fire, predators, people, vehicles, water, weather,
  mating), whether a fire exists, or a calibrated probability of anything.
- **Requires:** id + time + lat + lon; fixes at most 2 h apart; 6 h of history before a fix can be scored.
- **Limitations:**
  - **Domain shift.** The model was trained on African elephants in Kruger; Asian elephants, gaur, chital and
    wild boar in the Nilgiris are different. Use self reference or, better, retrain on local data.
  - No labelled anomalies exist. Section B uses synthetic injections, and section C found no fire association.
  - The 5% / 1% alert rates are a design choice.
  - The simulation engine produces **camera-trap detections, not GPS tracks**, so `sim/detector.py`
    (rule-based) still drives simulated anomalies. Connecting this model to the engine needs simulated collar
    fixes; that is a proposed next step, not done.

## Retrain and reproduce from scratch

```powershell
.venv\Scripts\python.exe -m pip install -r ai_engine\requirements.txt
```

```powershell
.venv\Scripts\python.exe -m ai_engine.datasets.fetch
```

```powershell
.venv\Scripts\python.exe -m ai_engine.evaluation.compare_models --data kruger
```

```powershell
.venv\Scripts\python.exe -m ai_engine.training.train --data kruger --version 1.0.1
```

```powershell
.venv\Scripts\python.exe -m ai_engine.evaluation.evaluate --model ai_engine\saved_models\wildlife_iforest\1.0.1 --firms
```

```powershell
.venv\Scripts\python.exe -m pytest ai_engine\tests -q
```

Each version gets its own folder; training refuses to overwrite one. Version 1.0.0 was retrained from scratch
into a temporary folder and matched exactly: thresholds, score quantiles, reference statistics, scores and file
size. Training takes 10–30 s, comparison about 1 min, and evaluation with FIRMS about 1 min on this laptop.

**Multi-dataset models.** `fetch` downloads all 23 datasets: 578 MB in checked 4 MB pieces, with each file
verified against the repository's size and MD5 and its recorded SHA-256. The first training run caches
movement windows in `data/cache/` (git-ignored).

```powershell
.venv\Scripts\python.exe -m ai_engine.training.train_multi --version 2.1.1
```

```powershell
.venv\Scripts\python.exe -m ai_engine.evaluation.evaluate_multi --model ai_engine\saved_models\wildlife_iforest\2.1.1
```

```powershell
.venv\Scripts\python.exe -m ai_engine.evaluation.generalization --model ai_engine\saved_models\wildlife_iforest\2.1.1 --compare-recipe quantile_pooled
```

`--recipe quantile_pooled` rebuilds the 2.0.0 recipe, and a rebuild of 2.0.0 matched it exactly: thresholds,
score quantiles, reference statistics, scores and classes. Timings on this laptop:

- training: about 1 min;
- `evaluate_multi`: about 3 min;
- `generalization`: about 15 min, since it refits each recipe 17 times.

## Secondary model: wildfire risk (assessed, not trained)

A trained ignition or risk model needs fire labels. In the PyraSense grid (6.4 × 6.4 km, March 2021), FIRMS
has **one** historical detection (`data/prepared/.../fire_observations.csv`). That isn't enough to train or
validate anything.

A defensible version would use FIRMS detections across a wider region and several years as positives, with
sampled non-fire cell-days, ERA5 weather, WorldCover and DEM as inputs. It would need spatial-block
cross-validation. It would predict *satellite-detected active fire occurrence*, which is not ignition
probability and not spread.

The existing rule-based risk index and the F.3 spread simulator are **not** trained ML models and are not
presented as such.

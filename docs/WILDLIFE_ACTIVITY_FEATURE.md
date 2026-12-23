# Wildlife activity and evidence review

Status: feature specified; existing frontend displays simulated anomalies.
User reports real camera/sensor feeds are available. Protocols, locations, sample
payloads, credentials and historical coverage have not been supplied or tested.

## Intended behaviour

1. Receive camera detections, sensor measurements and optional local sightings.
2. Compare animal activity against the same camera's historical activity for
   comparable times of day, accounting for camera uptime and sampling frequency.
3. Flag unusual activity for investigation. With insufficient history, report
   insufficient baseline rather than a reliable anomaly score.
4. Show nearby, fresh camera/sensor evidence and current weather context.
5. Let the reviewer record an explanation, dismiss the alert, or mark a suspected
   incident for further investigation. Movement alone never confirms a fire.

Detection counts are not population estimates. Deduplicate repeated frames using
camera-local track IDs; do not assume tracks across cameras identify the same
animal. Raw motion/PIR triggers do not establish that an animal was present.
Direction in image coordinates does not establish geographic direction without
camera calibration. Location is the camera coverage area unless localisation is
actually available.

## Feed contract to agree

Every event needs event_id, source_id, source_kind, observed_at_utc,
received_at_utc, location/coverage, provenance (live/recorded/simulated), quality
flags and a reference to its evidence. Preserve original observations locally.

Camera observations add camera-local track ID, detector/model version, label,
score and bounding box. Sensor observations add measurement name, value, unit,
calibration information and device health. Local sightings add observation time,
approximate location and reported evidence; they remain unverified reports.

Keep detector confidence, activity anomaly score and evidence assessments separate.
Do not manufacture a fire probability by averaging unrelated scores. Fresh,
independent smoke/thermal evidence can increase review priority, but weather risk
alone is not confirmation. Missing or stale feeds mean unavailable evidence,
not a safe area. Avoid double-counting one clip as independent corroboration.

## Integration with the current workspace

- Existing UI: frontend/src/modes/Wildlife.tsx.
- Existing data boundary: frontend/src/services/api.ts. Real mode currently
  raises a not-connected error; no feed is connected by this specification.
- Existing types: frontend/src/types/index.ts. Adapt normalised backend results
  into these types and extend them explicitly for unavailable/baseline states.
- Proposed backend responsibilities: feed adapters, timestamp and unit validation,
  deduplication, activity windows, baseline comparison, evidence association,
  device health and local recording/replay.
- Keep this optional and separate from mandatory fire simulation inputs. Recent
  live observations must not be correlated with the public sample's 2021 weather
  as if they describe the same event. Use matching times and locations.

For the first demo, connect one existing camera and one sensor source if available,
display activity and health, then demonstrate review of an activity spike with
supporting or contradicting evidence. Replay recorded inputs offline using their
original event timestamps; label replay visibly. No device commands are required.
The brief specifies software-only solutions: keep hardware deployment out of scope
and establish organiser acceptance of existing external feeds as supplementary data.

## Ownership and acceptance

- Shetty: protocol adapters, reconnection/backoff, bounded local cache, event API,
  duplicate handling, timestamps, units and source health.
- Thakur: animal detection/tracking, baseline requirements, anomaly method and
  evaluation on labelled footage. Model choice depends on actual footage.
- Kavy: evidence rules, simulator separation and end-to-end integration.
- Parth: live/recorded/simulated labels, movement timeline, evidence view and
  unavailable-feed/insufficient-history states in the existing wildlife screen.

Before claiming readiness, test normal activity, repeated detections, a real or
clearly labelled staged activity spike, insufficient baseline, disconnected feeds,
stale/future timestamps, wrong units, duplicate sensor messages and offline replay.
Movement-only alerts must remain unconfirmed. Measure false-alert rate and review
latency on suitable labelled recordings; no accuracy claim has been established.

## Required next input

Identify the camera protocol (for example RTSP, HTTP snapshots/video, or a provider
API), sensor protocol (for example MQTT or HTTP JSON), available measurement types,
sample payload/recording, source locations and amount of historical footage.
Supply credentials through local environment variables, not documentation/chat.

Background: USGS describes camera-placement, movement and detection-probability
biases in camera-trap inference:
https://www.usgs.gov/publications/camera-traps-and-mark-resight-models-value-ancillary-data-evaluating-assumptions

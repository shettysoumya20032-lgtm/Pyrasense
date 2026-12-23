"""Paths and pipeline constants shared by training, evaluation and inference."""
from __future__ import annotations

from pathlib import Path

PKG = Path(__file__).resolve().parent
ROOT = PKG.parent                                  # repository root
RAW = ROOT / "data" / "raw"                        # gitignored downloads
SAVED_MODELS = PKG / "saved_models"
REPORTS = PKG / "reports"
DEFAULT_MODEL_NAME = "wildlife_iforest"
DEFAULT_MODEL_VERSION = "1.0.0"

# Trajectory regularisation. Training data fixes are every 30 min, so features are defined on a 30-min grid.
GRID_MIN = 30                  # resampling interval (minutes)
MAX_GAP_MIN = 120              # interpolate only across gaps up to this length; longer gaps break the track
WINDOW_STEPS = 6               # short window = 6 x 30 min = 3 h
CONTEXT_STEPS = 48             # context window = 24 h
MIN_CONTEXT_POINTS = 12        # at least 6 h of earlier positions for the range features
STATIONARY_PATH_M = 30.0       # paths shorter than this in 3 h count as stationary (straightness 0)

# Cleaning
MAX_SPEED_M_S = 15.0           # spike filter: a fix reached AND left faster than this is a GPS error

# Species reference statistics
MIN_SELF_REFERENCE_WINDOWS = 500   # unseen species need this many scorable windows to be normalised on themselves

# Multi-dataset models are trained only on populations whose median fix interval is at most this (minutes);
# coarser inputs (e.g. one fix every 2-4 h) still get scored, with a low-trust warning.
TRAINED_MAX_FIX_INTERVAL_MIN = 65

FEATURES = [
    "log_speed_now", "log_speed_mean_3h", "log_speed_max_3h", "straightness_3h", "log_net_disp_3h",
    "log_dist_centroid_24h", "log_range_ratio_24h", "log_speed_ratio_24h", "hour_sin", "hour_cos",
]
SCALED_FEATURES = FEATURES[:8]     # hour_sin / hour_cos are already bounded and are not species-scaled

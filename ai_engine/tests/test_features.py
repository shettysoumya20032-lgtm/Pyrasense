import numpy as np
import pandas as pd

from ai_engine.config import FEATURES
from ai_engine.feature_engineering.trajectory import attach_to_observations, build_windows
from ai_engine.preprocessing.clean import clean
from ai_engine.preprocessing.schema import to_canonical


def straight_track(step_min=30, hours=48, speed=0.5, gap=None):
    n = int(hours * 60 / step_min) + 1
    t = pd.Timestamp("2021-03-12", tz="UTC") + pd.to_timedelta(np.arange(n) * step_min, unit="min")
    north_m = speed * np.arange(n) * step_min * 60
    df = pd.DataFrame({"id": "a", "timestamp": t, "lat": 11.5 + north_m / 111_195, "lon": 76.0})
    if gap:
        df = df[(df.timestamp < gap[0]) | (df.timestamp > gap[1])]
    cdf, _, _ = clean(to_canonical(df, {"animal_id": "id"}).frame)
    return cdf


def test_constant_straight_movement_features():
    w = build_windows(straight_track())
    s = w[w.scorable]
    assert len(s) > 40
    assert np.allclose(s["speed_now"], 0.5, rtol=0.01) and np.allclose(s["speed_mean_3h"], 0.5, rtol=0.01)
    assert np.allclose(s["straightness_3h"], 1.0, atol=1e-3)
    assert np.allclose(s["net_disp_3h"], 0.5 * 3 * 3600, rtol=0.01)
    assert np.allclose(s["speed_ratio_24h"], 1.0, rtol=0.02)
    assert np.isfinite(s[FEATURES].to_numpy()).all()


def test_solar_hour_uses_longitude():
    w = build_windows(straight_track())
    row = w[w.t == pd.Timestamp("2021-03-13", tz="UTC").timestamp()].iloc[0]
    assert abs(row["solar_hour"] - 76.0 / 15) < 1e-6                         # 00:00 UTC at 76E = 05:04 solar


def test_fix_interval_invariance():
    w30 = build_windows(straight_track(step_min=30)).set_index("t")
    w10 = build_windows(straight_track(step_min=10)).set_index("t")
    common = w30.index[w30.scorable].intersection(w10.index[w10.scorable])
    assert len(common) > 30
    assert np.allclose(w30.loc[common, FEATURES], w10.loc[common, FEATURES], atol=1e-6)


def test_long_gap_breaks_the_track():
    gap = (pd.Timestamp("2021-03-13 00:00", tz="UTC"), pd.Timestamp("2021-03-13 04:00", tz="UTC"))
    w = build_windows(straight_track(gap=gap))
    in_gap = (w.t > gap[0].timestamp()) & (w.t < gap[1].timestamp())
    just_after = (w.t >= gap[1].timestamp()) & (w.t < gap[1].timestamp() + 3 * 3600)
    assert not w.loc[in_gap, "scorable"].any() and not w.loc[just_after, "scorable"].any()
    assert w.loc[w.t > gap[1].timestamp() + 7 * 3600, "scorable"].all()


def test_observations_get_the_window_ending_at_or_before_them():
    cdf = straight_track(step_min=10)
    w = build_windows(cdf)
    obs = attach_to_observations(cdf, w)
    assert len(obs) == len(cdf)
    assert ((obs["t"] - obs["t_window"]).dropna().between(0, 1800)).all()

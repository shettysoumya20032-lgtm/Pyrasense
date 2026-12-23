"""Binary metrics for labelled (synthetic) evaluation sets."""
from __future__ import annotations

import numpy as np
from sklearn.metrics import average_precision_score, roc_auc_score


def at_threshold(y: np.ndarray, s: np.ndarray, thr: float) -> dict:
    pred = s >= thr
    tp, fp = int((pred & (y == 1)).sum()), int((pred & (y == 0)).sum())
    fn, tn = int((~pred & (y == 1)).sum()), int((~pred & (y == 0)).sum())
    prec = tp / (tp + fp) if tp + fp else 0.0
    rec = tp / (tp + fn) if tp + fn else 0.0
    return {"threshold": round(float(thr), 5), "precision": round(prec, 4), "recall": round(rec, 4),
            "f1": round(2 * prec * rec / (prec + rec), 4) if prec + rec else 0.0,
            "false_positive_rate": round(fp / (fp + tn), 4) if fp + tn else 0.0,
            "confusion_matrix": {"tp": tp, "fp": fp, "fn": fn, "tn": tn}}


def binary_report(y: np.ndarray, s: np.ndarray, thresholds: dict | None = None) -> dict:
    """y in {1, 0}; rows labelled -1 (ignored) or with NaN scores must be removed by the caller."""
    out = {"n": int(len(y)), "positives": int((y == 1).sum()), "base_rate": round(float((y == 1).mean()), 4)}
    if 0 < out["positives"] < len(y):
        out["roc_auc"] = round(float(roc_auc_score(y, s)), 4)
        out["pr_auc"] = round(float(average_precision_score(y, s)), 4)
    for name, thr in (thresholds or {}).items():
        out[name] = at_threshold(y, s, thr)
    return out

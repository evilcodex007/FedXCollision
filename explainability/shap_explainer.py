"""SHAP Explainable AI module for FedXCollision models.

- Random Forest: `shap.TreeExplainer` (exact for tree ensembles).
- Centralised and federated PyTorch MLPs: `shap.KernelExplainer` on the full
  pipeline (raw features -> scaler -> MLP -> softmax), so attributions are in
  terms of the raw feature values the operator sees.

v2 changes (see reports/ENGINEERING_REPORT.md):
- KernelSHAP used nsamples=80 for 20 features; two runs on the same input gave
  different top-5 features. Now nsamples=3000 (configurable) with a fixed random
  seed: attributions move by < 0.02 between sampling seeds (at 1000 samples the
  automatic L1 feature selection still dropped features at random), and a fixed
  seed makes each explanation exactly reproducible.
- Background = k-means summary of the TRAINING split only (v1 used every 50th
  row of the whole dataset, including test rows).
- Federated MLP is explained with the federated scaler (v1 used the centralised one).
- Feature-set aware (engineered / raw_state) and input validation.
- Global explanation (mean |SHAP| per feature over held-out test rows).

SHAP values are feature attributions for a model's output. They do not show
that a feature causes a collision.
"""

from __future__ import annotations

import threading
from typing import Any, Dict, List

import numpy as np
import shap
import torch

from federated.fl_runner import load_federated_bundle
from models.ml_pipeline import (
    MODEL_TYPES,
    NUM_CLASSES,
    check_feature_set,
    feature_vector,
    load_ml_artifacts,
    load_split,
)
from simulation.collision import COLLISION_LABELS

KERNEL_NSAMPLES = 3000
KERNEL_BACKGROUND_K = 20
SHAP_SEED = 0

_EXPLAINER_CACHE: Dict[str, Any] = {}
_GLOBAL_CACHE: Dict[str, Any] = {}
_LOCK = threading.RLock()


def _background(feature_set: str) -> Any:
    X_train, _, _, _ = load_split(feature_set)
    return shap.kmeans(X_train, KERNEL_BACKGROUND_K)


def _extract_class_shap_values(shap_vals: Any, pred_cls: int, row: int = 0) -> np.ndarray:
    """Normalise SHAP output across explainer return shapes to (n_features,)."""
    if isinstance(shap_vals, list):
        arr = np.asarray(shap_vals[pred_cls])
        return arr[row] if arr.ndim == 2 else arr
    arr = np.asarray(shap_vals)
    if arr.ndim == 3:  # (n_samples, n_features, n_classes)
        return arr[row, :, pred_cls]
    if arr.ndim == 2:
        return arr[row]
    return arr


def _extract_base_value(expected_value: Any, pred_cls: int) -> float:
    if isinstance(expected_value, (list, np.ndarray)):
        arr = np.asarray(expected_value).flatten()
        return float(arr[pred_cls]) if pred_cls < len(arr) else float(arr[0])
    return float(expected_value)


def _model_and_predict_fn(model_type: str, feature_set: str):
    """Return (predict_proba_fn over RAW features, explainer method label)."""
    if model_type == "federated_mlp":
        fb = load_federated_bundle(feature_set)
        mlp, scaler = fb["model"], fb["scaler"]
        method = "KernelExplainer (Federated Global MLP, federated scaler)"
    else:
        art = load_ml_artifacts(feature_set)
        mlp, scaler = art["mlp"], art["scaler"]
        method = "KernelExplainer (Centralised PyTorch MLP)"
    mlp.eval()

    def predict_fn(x_raw: np.ndarray) -> np.ndarray:
        x_s = scaler.transform(np.asarray(x_raw, dtype=np.float32))
        with torch.no_grad():
            return torch.softmax(mlp(torch.tensor(x_s, dtype=torch.float32)), dim=1).numpy()

    return predict_fn, method


def _get_explainer(model_type: str, feature_set: str):
    key = f"{model_type}:{feature_set}"
    with _LOCK:
        if key in _EXPLAINER_CACHE:
            return _EXPLAINER_CACHE[key]
        if model_type == "random_forest":
            rf = load_ml_artifacts(feature_set)["rf"]
            entry = (shap.TreeExplainer(rf), rf.predict_proba, "TreeExplainer (exact Random Forest SHAP)")
        else:
            predict_fn, method = _model_and_predict_fn(model_type, feature_set)
            entry = (shap.KernelExplainer(predict_fn, _background(feature_set)), predict_fn, method)
        _EXPLAINER_CACHE[key] = entry
        return entry


def _shap_values(explainer: Any, model_type: str, X: np.ndarray, nsamples: int) -> Any:
    if model_type == "random_forest":
        return explainer.shap_values(X)
    np.random.seed(SHAP_SEED)  # KernelExplainer samples coalitions with np.random
    return explainer.shap_values(X, nsamples=nsamples, silent=True)


def explain_prediction(
    feature_row: Dict[str, Any],
    model_type: str = "random_forest",
    top_k: int = 10,
    feature_set: str = "engineered",
    nsamples: int = KERNEL_NSAMPLES,
) -> Dict[str, Any]:
    """Compute SHAP feature contributions for one observation, for the predicted class."""
    if model_type not in MODEL_TYPES:
        raise ValueError(f"Unknown model_type '{model_type}'. Expected one of {list(MODEL_TYPES)}")
    cols = check_feature_set(feature_set)
    vec = feature_vector(feature_row, cols)

    explainer, predict_fn, method = _get_explainer(model_type, feature_set)
    probs = np.asarray(predict_fn(vec))[0]
    pred_cls = int(np.argmax(probs))
    sv = _shap_values(explainer, model_type, vec, nsamples)
    cls_sv = _extract_class_shap_values(sv, pred_cls)
    base_val = _extract_base_value(explainer.expected_value, pred_cls)

    contributions: List[Dict[str, Any]] = []
    for idx, col in enumerate(cols):
        v = float(cls_sv[idx])
        contributions.append({
            "feature": col,
            "value": round(float(vec[0, idx]), 4),
            "shap_value": round(v, 5),
            "abs_shap": round(abs(v), 5),
            "direction": "positive" if v >= 0 else "negative",
        })
    contributions.sort(key=lambda x: x["abs_shap"], reverse=True)

    shap_sum = float(np.sum(cls_sv))
    return {
        "model_type": model_type,
        "feature_set": feature_set,
        "explainer_method": method,
        "nsamples": None if model_type == "random_forest" else nsamples,
        "predicted_class": pred_cls,
        "predicted_label": COLLISION_LABELS[pred_cls],
        "confidence": round(float(probs[pred_cls]), 4),
        "base_value": round(base_val, 4),
        # base_value + sum(shap) should equal the predicted-class probability (SHAP local accuracy)
        "additivity_check": round(base_val + shap_sum - float(probs[pred_cls]), 5),
        "probabilities": {COLLISION_LABELS[i]: round(float(probs[i]), 4) for i in range(NUM_CLASSES)},
        "top_features": contributions[:top_k],
        "all_features": contributions,
        "interpretation_note": "Feature attribution for this model's output; not evidence of causation.",
    }


def explain_global(
    model_type: str = "random_forest",
    feature_set: str = "engineered",
    n_rows: int = 100,
    nsamples: int = 1000,
) -> Dict[str, Any]:
    """Mean |SHAP| per feature (over all classes) on held-out test rows."""
    if model_type not in MODEL_TYPES:
        raise ValueError(f"Unknown model_type '{model_type}'. Expected one of {list(MODEL_TYPES)}")
    cols = check_feature_set(feature_set)
    key = f"{model_type}:{feature_set}:{n_rows}:{nsamples}"
    with _LOCK:
        if key in _GLOBAL_CACHE:
            return _GLOBAL_CACHE[key]
        _, X_test, _, y_test = load_split(feature_set)
        rng = np.random.default_rng(SHAP_SEED)
        idx = np.sort(rng.choice(len(X_test), size=min(n_rows, len(X_test)), replace=False))
        X = X_test[idx]
        explainer, _, method = _get_explainer(model_type, feature_set)
        sv = _shap_values(explainer, model_type, X, nsamples)
        if isinstance(sv, list):
            arr = np.stack([np.asarray(s) for s in sv], axis=-1)  # (n, f, c)
        else:
            arr = np.asarray(sv)
        mean_abs_by_class = np.abs(arr).mean(axis=0)  # (f, c)
        overall = mean_abs_by_class.mean(axis=1)
        order = np.argsort(-overall)
        out = {
            "model_type": model_type,
            "feature_set": feature_set,
            "explainer_method": method,
            "rows_explained": int(len(X)),
            "source": "held-out test split",
            "global_importance": [
                {
                    "feature": cols[i],
                    "mean_abs_shap": round(float(overall[i]), 5),
                    "by_class": {COLLISION_LABELS[c]: round(float(mean_abs_by_class[i, c]), 5) for c in range(NUM_CLASSES)},
                }
                for i in order
            ],
        }
        _GLOBAL_CACHE[key] = out
        return out


def invalidate_shap_cache() -> None:
    with _LOCK:
        _EXPLAINER_CACHE.clear()
        _GLOBAL_CACHE.clear()

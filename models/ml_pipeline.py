"""Centralized ML pipeline: Random Forest baseline + PyTorch MLP classifier.

v2 changes (see reports/ENGINEERING_REPORT.md):
- Fixed train/test split seed (DATA_SPLIT_SEED) shared by centralised and federated
  training, so their test sets are identical and comparisons are valid.
- Two feature sets: "engineered" (original 20 features) and "raw_state"
  (instantaneous AGV state only; see data.dataset_generator.RAW_STATE_COLUMNS).
- Extra metrics: weighted averages, ROC-AUC, hazard miss rate (safety-critical
  false negatives: a hazard class predicted as No Collision).
- Run configuration recorded (hyperparameters, seeds, dataset hash, versions).
- Artifacts cached in memory and written atomically.
- Input validation for inference.
"""

from __future__ import annotations

import json
import math
import os
import platform
import threading
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional, Tuple

import joblib
import numpy as np
import pandas as pd
import sklearn
import torch
import torch.nn as nn
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import (
    accuracy_score,
    precision_recall_fscore_support,
    confusion_matrix,
    roc_auc_score,
)
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler

from data.dataset_generator import (
    DATASET_PATH,
    FEATURE_COLUMNS,
    FEATURE_SETS,
    TARGET_COLUMN,
    file_sha256,
    load_or_generate_dataset,
)
from simulation.collision import COLLISION_LABELS

ARTIFACTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "artifacts")

# One fixed split for every experiment (centralised + federated). The `seed`
# arguments elsewhere only control model initialisation, shuffling and client
# partitioning, never which rows are held out for testing.
DATA_SPLIT_SEED = 42
TEST_SIZE = 0.2

NUM_CLASSES = 5
HAZARD_CLASSES = (1, 2, 3, 4)

RF_PARAMS = {"n_estimators": 120, "max_depth": 12, "n_jobs": 1}
MLP_PARAMS = {"hidden": [64, 32], "dropout": 0.15, "lr": 1e-3, "weight_decay": 1e-4, "batch_size": 64}


def _suffix(feature_set: str) -> str:
    return "" if feature_set == "engineered" else f"_{feature_set}"


def artifact_paths(feature_set: str = "engineered") -> Dict[str, str]:
    sfx = _suffix(feature_set)
    return {
        "rf": os.path.join(ARTIFACTS_DIR, f"rf_model{sfx}.joblib"),
        "scaler": os.path.join(ARTIFACTS_DIR, f"scaler{sfx}.joblib"),
        "mlp": os.path.join(ARTIFACTS_DIR, f"mlp_centralized{sfx}.pt"),
        "metrics": os.path.join(ARTIFACTS_DIR, f"ml_metrics{sfx}.json"),
    }


# Backwards-compatible module constants (engineered feature set)
RF_MODEL_PATH = artifact_paths()["rf"]
SCALER_PATH = artifact_paths()["scaler"]
MLP_MODEL_PATH = artifact_paths()["mlp"]
METRICS_PATH = artifact_paths()["metrics"]


def check_feature_set(feature_set: str) -> List[str]:
    if feature_set not in FEATURE_SETS:
        raise ValueError(f"Unknown feature_set '{feature_set}'. Expected one of {list(FEATURE_SETS)}")
    return FEATURE_SETS[feature_set]


class CollisionMLP(nn.Module):
    """Feed-forward PyTorch classifier compatible with FedAvg weight averaging."""

    def __init__(self, input_dim: int = len(FEATURE_COLUMNS), num_classes: int = NUM_CLASSES) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(input_dim, 64),
            nn.ReLU(),
            nn.Dropout(0.15),
            nn.Linear(64, 32),
            nn.ReLU(),
            nn.Linear(32, num_classes),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


# ---------------------------------------------------------------------------
# Atomic persistence helpers
# ---------------------------------------------------------------------------

def atomic_joblib_dump(obj: Any, path: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    joblib.dump(obj, tmp)
    os.replace(tmp, path)


def atomic_torch_save(state: Any, path: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    torch.save(state, tmp)
    os.replace(tmp, path)


def atomic_json_dump(obj: Any, path: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2)
    os.replace(tmp, path)


def environment_info() -> Dict[str, str]:
    import flwr  # noqa: WPS433 (optional, but listed in requirements)
    try:
        import shap
        shap_v = shap.__version__
    except Exception:  # pragma: no cover
        shap_v = "not installed"
    return {
        "python": platform.python_version(),
        "platform": platform.platform(),
        "numpy": np.__version__,
        "pandas": pd.__version__,
        "scikit_learn": sklearn.__version__,
        "torch": torch.__version__,
        "torch_device": "cpu",
        "cuda_available": str(torch.cuda.is_available()),
        "flwr": flwr.__version__,
        "shap": shap_v,
    }


# ---------------------------------------------------------------------------
# Data split and metrics
# ---------------------------------------------------------------------------

def load_split(feature_set: str = "engineered") -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Return X_train, X_test, y_train, y_test using the fixed DATA_SPLIT_SEED."""
    cols = check_feature_set(feature_set)
    df = load_or_generate_dataset(seed=42)
    X = df[cols].to_numpy(dtype=np.float32)
    y = df[TARGET_COLUMN].to_numpy(dtype=np.int64)
    return train_test_split(X, y, test_size=TEST_SIZE, random_state=DATA_SPLIT_SEED, stratify=y)


def compute_classification_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    y_prob: Optional[np.ndarray] = None,
) -> Dict[str, Any]:
    labels = list(range(NUM_CLASSES))
    acc = float(accuracy_score(y_true, y_pred))
    prec_macro, rec_macro, f1_macro, _ = precision_recall_fscore_support(
        y_true, y_pred, labels=labels, average="macro", zero_division=0
    )
    prec_w, rec_w, f1_w, _ = precision_recall_fscore_support(
        y_true, y_pred, labels=labels, average="weighted", zero_division=0
    )
    prec_cls, rec_cls, f1_cls, support = precision_recall_fscore_support(
        y_true, y_pred, labels=labels, average=None, zero_division=0
    )
    cm = confusion_matrix(y_true, y_pred, labels=labels).tolist()

    per_class = []
    for c in labels:
        per_class.append({
            "class_id": c,
            "class_name": COLLISION_LABELS[c],
            "precision": round(float(prec_cls[c]), 4),
            "recall": round(float(rec_cls[c]), 4),
            "f1": round(float(f1_cls[c]), 4),
            "support": int(support[c]),
        })

    y_true = np.asarray(y_true)
    y_pred = np.asarray(y_pred)
    hazard = np.isin(y_true, HAZARD_CLASSES)
    safe = y_true == 0
    hazard_missed = int(np.sum(hazard & (y_pred == 0)))
    false_alarms = int(np.sum(safe & (y_pred != 0)))

    out: Dict[str, Any] = {
        "accuracy": round(acc, 4),
        "precision": round(float(prec_macro), 4),
        "recall": round(float(rec_macro), 4),
        "f1_score": round(float(f1_macro), 4),
        "precision_weighted": round(float(prec_w), 4),
        "recall_weighted": round(float(rec_w), 4),
        "f1_weighted": round(float(f1_w), 4),
        # Safety view: any hazard class (1-4) predicted as "No Collision".
        "hazard_miss_rate": round(hazard_missed / max(1, int(hazard.sum())), 4),
        "hazard_missed": hazard_missed,
        "hazard_total": int(hazard.sum()),
        "false_alarm_rate": round(false_alarms / max(1, int(safe.sum())), 4),
        "confusion_matrix": cm,
        "per_class": per_class,
    }
    if y_prob is not None and len(np.unique(y_true)) == NUM_CLASSES:
        try:
            out["roc_auc_ovr_macro"] = round(float(roc_auc_score(y_true, y_prob, multi_class="ovr", average="macro", labels=labels)), 4)
        except ValueError:
            pass
    return out


# ---------------------------------------------------------------------------
# Training
# ---------------------------------------------------------------------------

def _mlp_predict_proba(model: nn.Module, X_scaled: np.ndarray) -> np.ndarray:
    model.eval()
    with torch.no_grad():
        return torch.softmax(model(torch.tensor(X_scaled, dtype=torch.float32)), dim=1).numpy()


def _train_pytorch_mlp(
    X_train_scaled: np.ndarray,
    y_train: np.ndarray,
    X_test_scaled: np.ndarray,
    y_test: np.ndarray,
    epochs: int = 35,
    lr: float = 1e-3,
    seed: int = 42,
) -> Tuple[CollisionMLP, Dict[str, Any], List[Dict[str, float]]]:
    torch.manual_seed(seed)
    np.random.seed(seed)

    model = CollisionMLP(input_dim=X_train_scaled.shape[1], num_classes=NUM_CLASSES)
    criterion = nn.CrossEntropyLoss()
    optimizer = torch.optim.Adam(model.parameters(), lr=lr, weight_decay=MLP_PARAMS["weight_decay"])

    X_t = torch.tensor(X_train_scaled, dtype=torch.float32)
    y_t = torch.tensor(y_train, dtype=torch.long)
    X_val = torch.tensor(X_test_scaled, dtype=torch.float32)

    dataset = torch.utils.data.TensorDataset(X_t, y_t)
    gen = torch.Generator().manual_seed(seed)
    loader = torch.utils.data.DataLoader(dataset, batch_size=MLP_PARAMS["batch_size"], shuffle=True, generator=gen)

    # NOTE: the per-epoch "val_accuracy" history is computed on the held-out test
    # split for monitoring only; it is not used for early stopping or model
    # selection, so the final test metrics are not tuned on it.
    history: List[Dict[str, float]] = []
    for epoch in range(1, epochs + 1):
        model.train()
        total_loss = 0.0
        for xb, yb in loader:
            optimizer.zero_grad()
            logits = model(xb)
            loss = criterion(logits, yb)
            loss.backward()
            optimizer.step()
            total_loss += float(loss.item()) * len(xb)

        avg_loss = total_loss / max(1, len(X_train_scaled))
        model.eval()
        with torch.no_grad():
            val_preds = model(X_val).argmax(dim=1).numpy()
            val_acc = float(accuracy_score(y_test, val_preds))
        if epoch == 1 or epoch % 5 == 0 or epoch == epochs:
            history.append({"epoch": epoch, "loss": round(avg_loss, 4), "val_accuracy": round(val_acc, 4)})

    probs = _mlp_predict_proba(model, X_test_scaled)
    metrics = compute_classification_metrics(y_test, probs.argmax(axis=1), probs)
    return model, metrics, history


def train_centralized_models(
    test_size: float = TEST_SIZE,
    seed: int = 42,
    epochs: int = 35,
    feature_set: str = "engineered",
    save: bool = True,
) -> Dict[str, Any]:
    """Train Random Forest baseline and PyTorch MLP on the simulation dataset.

    `seed` controls model initialisation and shuffling. The train/test split is
    fixed by DATA_SPLIT_SEED so every run and every model is evaluated on the
    same held-out rows.
    """
    cols = check_feature_set(feature_set)
    if abs(test_size - TEST_SIZE) > 1e-9:
        raise ValueError(f"test_size is fixed at {TEST_SIZE} so centralised and federated results stay comparable")
    df = load_or_generate_dataset(seed=42)
    X_train, X_test, y_train, y_test = load_split(feature_set)

    # 1. Random Forest baseline (tree models are scale-invariant: raw features)
    rf = RandomForestClassifier(random_state=seed, **RF_PARAMS)
    rf.fit(X_train, y_train)
    rf_prob = rf.predict_proba(X_test)
    rf_metrics = compute_classification_metrics(y_test, rf_prob.argmax(axis=1), rf_prob)
    rf_importances = [
        {"feature": col, "importance": round(float(imp), 4)}
        for col, imp in sorted(zip(cols, rf.feature_importances_), key=lambda x: x[1], reverse=True)
    ]

    # 2. PyTorch MLP (centralized). Scaler fitted on the training split only.
    scaler = StandardScaler()
    X_train_scaled = scaler.fit_transform(X_train)
    X_test_scaled = scaler.transform(X_test)

    mlp, mlp_metrics, mlp_history = _train_pytorch_mlp(
        X_train_scaled, y_train, X_test_scaled, y_test, epochs=epochs, lr=MLP_PARAMS["lr"], seed=seed
    )

    summary = {
        "feature_set": feature_set,
        "dataset_rows": int(len(df)),
        "train_rows": int(len(X_train)),
        "test_rows": int(len(X_test)),
        "feature_columns": cols,
        "class_labels": {str(k): v for k, v in COLLISION_LABELS.items()},
        "random_forest": {**rf_metrics, "feature_importances": rf_importances},
        "centralized_mlp": {**mlp_metrics, "epochs": epochs, "history": mlp_history},
        "run_config": {
            "trained_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "model_seed": seed,
            "data_split_seed": DATA_SPLIT_SEED,
            "test_size": TEST_SIZE,
            "random_forest_params": RF_PARAMS,
            "mlp_params": {**MLP_PARAMS, "epochs": epochs},
            "dataset_path": os.path.basename(DATASET_PATH),
            "dataset_sha256": file_sha256(DATASET_PATH),
            "label_note": (
                "Labels come from the rule-based simulation labeller. With the engineered feature set "
                "the rule's inputs are model inputs, so these scores measure how well the model "
                "reproduces the rule, not real-world collision prediction."
            ),
            "environment": environment_info(),
        },
    }

    if save:
        paths = artifact_paths(feature_set)
        atomic_joblib_dump(rf, paths["rf"])
        atomic_joblib_dump(scaler, paths["scaler"])
        atomic_torch_save(mlp.state_dict(), paths["mlp"])
        atomic_json_dump(summary, paths["metrics"])
        invalidate_ml_cache(feature_set)

    return summary


# ---------------------------------------------------------------------------
# Artifact loading (cached) and inference
# ---------------------------------------------------------------------------

_CACHE: Dict[str, Dict[str, Any]] = {}
_CACHE_LOCK = threading.RLock()


def invalidate_ml_cache(feature_set: Optional[str] = None) -> None:
    with _CACHE_LOCK:
        if feature_set is None:
            _CACHE.clear()
        else:
            _CACHE.pop(feature_set, None)


def load_ml_artifacts(feature_set: str = "engineered") -> Dict[str, Any]:
    cols = check_feature_set(feature_set)
    with _CACHE_LOCK:
        if feature_set in _CACHE:
            return _CACHE[feature_set]
        paths = artifact_paths(feature_set)
        if not all(os.path.exists(p) for p in paths.values()):
            train_centralized_models(feature_set=feature_set)

        rf = joblib.load(paths["rf"])
        scaler = joblib.load(paths["scaler"])
        mlp = CollisionMLP(input_dim=len(cols))
        mlp.load_state_dict(torch.load(paths["mlp"], map_location="cpu", weights_only=True))
        mlp.eval()
        with open(paths["metrics"], "r", encoding="utf-8") as f:
            metrics = json.load(f)

        bundle = {"rf": rf, "scaler": scaler, "mlp": mlp, "metrics": metrics, "feature_columns": cols}
        _CACHE[feature_set] = bundle
        return bundle


def feature_vector(feature_row: Dict[str, Any], cols: List[str]) -> np.ndarray:
    """Validate and convert a feature dict into a (1, n_features) float32 array."""
    if not isinstance(feature_row, dict):
        raise ValueError("features must be a JSON object mapping feature name to number")
    missing = [c for c in cols if c not in feature_row]
    if missing:
        raise ValueError(f"Missing features: {missing}")
    vals = []
    for c in cols:
        try:
            v = float(feature_row[c])
        except (TypeError, ValueError):
            raise ValueError(f"Feature '{c}' is not numeric: {feature_row[c]!r}") from None
        if not math.isfinite(v):
            raise ValueError(f"Feature '{c}' is not finite: {v}")
        vals.append(v)
    return np.array([vals], dtype=np.float32)


MODEL_TYPES = ("random_forest", "centralized_mlp", "federated_mlp")


def predict_from_features(
    feature_row: Dict[str, Any],
    model_type: str = "random_forest",
    custom_mlp: CollisionMLP | None = None,
    feature_set: str = "engineered",
) -> Dict[str, Any]:
    """Run real inference on a single simulation feature dictionary.

    federated_mlp uses the federated model AND the federated scaler (v1 used the
    centralised scaler for the federated model, which breaks if either is retrained).
    `custom_mlp` is accepted for backward compatibility and ignored for federated_mlp.
    """
    if model_type not in MODEL_TYPES:
        raise ValueError(f"Unknown model_type '{model_type}'. Expected one of {list(MODEL_TYPES)}")
    cols = check_feature_set(feature_set)
    vec = feature_vector(feature_row, cols)

    if model_type == "random_forest":
        probs = load_ml_artifacts(feature_set)["rf"].predict_proba(vec)[0]
    else:
        if model_type == "federated_mlp":
            from federated.fl_runner import load_federated_bundle  # local import avoids a cycle
            fb = load_federated_bundle(feature_set=feature_set)
            mlp, scaler = fb["model"], fb["scaler"]
        else:
            art = load_ml_artifacts(feature_set)
            mlp = custom_mlp if custom_mlp is not None else art["mlp"]
            scaler = art["scaler"]
        probs = _mlp_predict_proba(mlp, scaler.transform(vec))[0]

    pred_cls = int(np.argmax(probs))
    return {
        "model_type": model_type,
        "feature_set": feature_set,
        "predicted_class": pred_cls,
        "predicted_label": COLLISION_LABELS[pred_cls],
        "confidence": round(float(probs[pred_cls]), 4),
        "probabilities": {COLLISION_LABELS[i]: round(float(probs[i]), 4) for i in range(NUM_CLASSES)},
    }


if __name__ == "__main__":
    for fs in FEATURE_SETS:
        res = train_centralized_models(feature_set=fs)
        for m in ("random_forest", "centralized_mlp"):
            r = res[m]
            print(f"[{fs}] {m}: acc {r['accuracy']} macro-F1 {r['f1_score']} hazard-miss {r['hazard_miss_rate']}")

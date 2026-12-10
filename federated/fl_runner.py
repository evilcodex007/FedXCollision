"""Three-client Federated Learning pipeline with Flower FedAvg and PyTorch MLP.

Simulates three industrial warehouses (Warehouse A, B, C) as in-process Flower
`NumPyClient`s. Aggregation uses Flower's `FedAvg.aggregate_fit` (sample-count
weighted parameter averaging) and `FedAvg.aggregate_evaluate`.

What this is: a single-process simulation of FedAvg. Real local training runs
on each client's partition and real parameter averaging is performed, but there
is no network transport, no separate client processes, no secure aggregation
and no differential privacy.

v2 changes (see reports/ENGINEERING_REPORT.md):
- Federated feature scaling: each client shares only (count, sum, sum of squares)
  of its local features; the server derives the global mean/std. v1 reused the
  centralised scaler, which was fitted on the pooled training data (a centralised
  step the federated setting is meant to avoid) and broke if the centralised
  model was retrained.
- Each client validates on its own local validation split. v1 gave every client
  a copy of the global test set.
- Federated evaluation is aggregated through Flower (`aggregate_evaluate`).
- The held-out global test split is identical to the centralised one
  (DATA_SPLIT_SEED), so the federated vs centralised comparison is like-for-like.
- Federated model and scaler saved together, atomically, per feature set.
"""

from __future__ import annotations

import json
import os
import threading
from collections import OrderedDict
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

import joblib
import numpy as np
import torch
import torch.nn as nn
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler

from flwr.client import NumPyClient
from flwr.common import (
    Code,
    EvaluateIns,
    EvaluateRes,
    FitIns,
    FitRes,
    GetParametersIns,
    GetParametersRes,
    GetPropertiesIns,
    GetPropertiesRes,
    Parameters,
    Status,
    ndarrays_to_parameters,
    parameters_to_ndarrays,
)
from flwr.server.client_proxy import ClientProxy
from flwr.server.strategy import FedAvg

from data.dataset_generator import FEATURE_SETS
from models.ml_pipeline import (
    ARTIFACTS_DIR,
    DATA_SPLIT_SEED,
    NUM_CLASSES,
    CollisionMLP,
    artifact_paths,
    atomic_joblib_dump,
    atomic_json_dump,
    atomic_torch_save,
    check_feature_set,
    compute_classification_metrics,
    environment_info,
    load_split,
)
from simulation.collision import COLLISION_LABELS

WAREHOUSE_NAMES = ["Warehouse A", "Warehouse B", "Warehouse C"]
LOCAL_VAL_FRACTION = 0.15


def fl_paths(feature_set: str = "engineered") -> Dict[str, str]:
    sfx = "" if feature_set == "engineered" else f"_{feature_set}"
    return {
        "model": os.path.join(ARTIFACTS_DIR, f"mlp_federated{sfx}.pt"),
        "scaler": os.path.join(ARTIFACTS_DIR, f"fl_scaler{sfx}.joblib"),
        "results": os.path.join(ARTIFACTS_DIR, f"fl_results{sfx}.json"),
    }


# Backwards-compatible constants (engineered feature set)
FL_MODEL_PATH = fl_paths()["model"]
FL_RESULTS_PATH = fl_paths()["results"]


def _get_parameters(model: nn.Module) -> List[np.ndarray]:
    return [val.detach().cpu().numpy().copy() for _, val in model.state_dict().items()]


def _set_parameters(model: nn.Module, parameters: List[np.ndarray]) -> None:
    keys = list(model.state_dict().keys())
    state_dict = OrderedDict({k: torch.tensor(v) for k, v in zip(keys, parameters)})
    model.load_state_dict(state_dict, strict=True)


def partition_client_data(
    X_train: np.ndarray,
    y_train: np.ndarray,
    distribution: str = "iid",
    seed: int = 42,
) -> List[Tuple[np.ndarray, np.ndarray]]:
    """Split training data across 3 warehouse clients (IID or label-skewed Non-IID)."""
    rng = np.random.default_rng(seed)
    n_clients = 3

    if distribution.lower() == "iid":
        client_indices: List[List[int]] = [[] for _ in range(n_clients)]
        for cls_id in range(NUM_CLASSES):
            cls_idx = np.where(y_train == cls_id)[0]
            rng.shuffle(cls_idx)
            splits = np.array_split(cls_idx, n_clients)
            for cid in range(n_clients):
                client_indices[cid].extend(splits[cid].tolist())
        result = []
        for idxs in client_indices:
            arr = np.array(idxs, dtype=np.int64)
            rng.shuffle(arr)
            result.append((X_train[arr], y_train[arr]))
        return result

    # Non-IID: fixed label-skew profile per warehouse (column-normalised shares).
    # Every client keeps some samples of every class (moderate skew, not pathological).
    proportions = np.array([
        [0.45, 0.55, 0.15, 0.15, 0.20],  # Warehouse A: heavy No Collision & Head-on aisles
        [0.30, 0.20, 0.60, 0.25, 0.25],  # Warehouse B: heavy Cross Junction traffic
        [0.25, 0.25, 0.25, 0.60, 0.55],  # Warehouse C: heavy Node Occupancy & Shelf Occupancy
    ])
    proportions = proportions / proportions.sum(axis=0, keepdims=True)

    client_indices = [[] for _ in range(n_clients)]
    for cls_id in range(NUM_CLASSES):
        cls_idx = np.where(y_train == cls_id)[0]
        rng.shuffle(cls_idx)
        n_total = len(cls_idx)
        c0 = int(round(proportions[0, cls_id] * n_total))
        c1 = int(round(proportions[1, cls_id] * n_total))
        client_indices[0].extend(cls_idx[:c0].tolist())
        client_indices[1].extend(cls_idx[c0 : c0 + c1].tolist())
        client_indices[2].extend(cls_idx[c0 + c1 :].tolist())

    result = []
    for idxs in client_indices:
        arr = np.array(idxs, dtype=np.int64)
        rng.shuffle(arr)
        result.append((X_train[arr], y_train[arr]))
    return result


class _LocalClientProxy(ClientProxy):
    """Minimal Flower ClientProxy so in-process results can be passed to FedAvg."""

    def __init__(self, cid: str) -> None:
        super().__init__(cid)

    def get_properties(self, ins: GetPropertiesIns, timeout: Optional[float], group_id: Optional[int]) -> GetPropertiesRes:
        return GetPropertiesRes(status=Status(code=Code.OK, message="OK"), properties={})

    def get_parameters(self, ins: GetParametersIns, timeout: Optional[float], group_id: Optional[int]) -> GetParametersRes:
        raise NotImplementedError

    def fit(self, ins: FitIns, timeout: Optional[float], group_id: Optional[int]) -> FitRes:
        raise NotImplementedError

    def evaluate(self, ins: EvaluateIns, timeout: Optional[float], group_id: Optional[int]) -> EvaluateRes:
        raise NotImplementedError

    def reconnect(self, ins: Any, timeout: Optional[float], group_id: Optional[int]) -> Any:
        raise NotImplementedError


def _weighted_metric_avg(metrics: List[Tuple[int, Dict[str, Any]]]) -> Dict[str, Any]:
    """Flower metrics aggregation: sample-weighted mean of every numeric metric."""
    total = sum(n for n, _ in metrics)
    out: Dict[str, Any] = {}
    if total == 0:
        return out
    keys = {k for _, m in metrics for k, v in m.items() if isinstance(v, (int, float))}
    for k in keys:
        out[k] = round(sum(n * float(m.get(k, 0.0)) for n, m in metrics) / total, 4)
    return out


class WarehouseFlowerClient(NumPyClient):
    """Flower NumPyClient representing an industrial warehouse edge node.

    Holds raw (unscaled) local data. Only feature statistics (count, sum, sum of
    squares) and model parameters are ever returned to the server.
    """

    def __init__(
        self,
        warehouse_name: str,
        X_local: np.ndarray,
        y_local: np.ndarray,
        local_epochs: int = 4,
        lr: float = 1e-3,
        seed: int = 42,
        val_fraction: float = LOCAL_VAL_FRACTION,
    ) -> None:
        self.warehouse_name = warehouse_name
        self.local_epochs = local_epochs
        self.lr = lr
        self.seed = seed
        strat = y_local if np.min(np.bincount(y_local, minlength=NUM_CLASSES)[np.unique(y_local)]) >= 2 else None
        self.X_train_raw, self.X_val_raw, self.y_train, self.y_val = train_test_split(
            X_local, y_local, test_size=val_fraction, random_state=seed, stratify=strat
        )
        self.X_train = self.X_train_raw
        self.X_val = self.X_val_raw
        self.model = CollisionMLP(input_dim=X_local.shape[1], num_classes=NUM_CLASSES)

    # -- federated statistics (pre-training round) --
    def local_feature_statistics(self) -> Tuple[int, np.ndarray, np.ndarray]:
        X = self.X_train_raw.astype(np.float64)
        return int(len(X)), X.sum(axis=0), (X ** 2).sum(axis=0)

    def set_scaler(self, scaler: StandardScaler) -> None:
        self.X_train = scaler.transform(self.X_train_raw).astype(np.float32)
        self.X_val = scaler.transform(self.X_val_raw).astype(np.float32)

    # -- Flower NumPyClient API --
    def get_parameters(self, config: Dict[str, Any]) -> List[np.ndarray]:
        return _get_parameters(self.model)

    def fit(self, parameters: List[np.ndarray], config: Dict[str, Any]) -> Tuple[List[np.ndarray], int, Dict[str, Any]]:
        _set_parameters(self.model, parameters)
        rnd = int(config.get("server_round", 0))
        torch.manual_seed(self.seed + rnd)

        criterion = nn.CrossEntropyLoss()
        optimizer = torch.optim.Adam(self.model.parameters(), lr=self.lr, weight_decay=1e-4)
        ds = torch.utils.data.TensorDataset(
            torch.tensor(self.X_train, dtype=torch.float32),
            torch.tensor(self.y_train, dtype=torch.long),
        )
        gen = torch.Generator().manual_seed(self.seed * 1000 + rnd)
        loader = torch.utils.data.DataLoader(ds, batch_size=32, shuffle=True, generator=gen)

        self.model.train()
        total_loss = 0.0
        total_samples = 0
        for _ in range(self.local_epochs):
            for xb, yb in loader:
                optimizer.zero_grad()
                loss = criterion(self.model(xb), yb)
                loss.backward()
                optimizer.step()
                total_loss += float(loss.item()) * len(xb)
                total_samples += len(xb)

        self.model.eval()
        with torch.no_grad():
            local_acc = float(np.mean(self.model(torch.tensor(self.X_train)).argmax(dim=1).numpy() == self.y_train))
            val_acc = float(np.mean(self.model(torch.tensor(self.X_val)).argmax(dim=1).numpy() == self.y_val))

        return (
            _get_parameters(self.model),
            int(len(self.X_train)),
            {
                "train_loss": round(total_loss / max(1, total_samples), 4),
                "local_accuracy": round(local_acc, 4),
                "val_accuracy": round(val_acc, 4),
            },
        )

    def evaluate(self, parameters: List[np.ndarray], config: Dict[str, Any]) -> Tuple[float, int, Dict[str, Any]]:
        _set_parameters(self.model, parameters)
        self.model.eval()
        with torch.no_grad():
            logits = self.model(torch.tensor(self.X_val, dtype=torch.float32))
            loss = float(nn.CrossEntropyLoss()(logits, torch.tensor(self.y_val, dtype=torch.long)).item())
            acc = float(np.mean(logits.argmax(dim=1).numpy() == self.y_val))
        return loss, int(len(self.X_val)), {"accuracy": round(acc, 4)}


def federated_scaler(clients: List[WarehouseFlowerClient]) -> Tuple[StandardScaler, Dict[str, Any]]:
    """Server-side: build a StandardScaler from aggregated client sums only."""
    stats = [c.local_feature_statistics() for c in clients]
    n = sum(s[0] for s in stats)
    total = sum(s[1] for s in stats)
    total_sq = sum(s[2] for s in stats)
    mean = total / n
    var = np.maximum(total_sq / n - mean ** 2, 0.0)
    scale = np.sqrt(var)
    scale[scale < 1e-12] = 1.0  # same convention as sklearn for constant features

    scaler = StandardScaler()
    scaler.mean_ = mean
    scaler.var_ = var
    scaler.scale_ = scale
    scaler.n_features_in_ = int(len(mean))
    scaler.n_samples_seen_ = int(n)
    return scaler, {"method": "federated sums (count, sum, sum of squares)", "samples": int(n)}


def run_federated_training(
    rounds: int = 8,
    local_epochs: int = 4,
    distribution: str = "iid",
    seed: int = 42,
    progress_callback: Optional[Callable[[Dict[str, Any]], None]] = None,
    feature_set: str = "engineered",
    save: bool = True,
) -> Dict[str, Any]:
    """Execute multi-round FedAvg across Warehouse A, B, and C using Flower's strategy."""
    cols = check_feature_set(feature_set)
    rounds = max(1, min(30, int(rounds)))
    local_epochs = max(1, min(15, int(local_epochs)))
    distribution = "non-iid" if distribution.lower() in ("non-iid", "non_iid", "noniid") else "iid"

    # Same held-out test rows as the centralised pipeline (fixed DATA_SPLIT_SEED).
    X_train, X_test, y_train, y_test = load_split(feature_set)
    partitions = partition_client_data(X_train, y_train, distribution=distribution, seed=seed)

    clients: List[WarehouseFlowerClient] = []
    proxies: List[_LocalClientProxy] = []
    for idx, wh_name in enumerate(WAREHOUSE_NAMES):
        Xc, yc = partitions[idx]
        clients.append(WarehouseFlowerClient(wh_name, Xc, yc, local_epochs=local_epochs, seed=seed + idx * 17))
        proxies.append(_LocalClientProxy(cid=f"client_{idx + 1}"))

    scaler, scaler_info = federated_scaler(clients)
    for c in clients:
        c.set_scaler(scaler)
    X_test_scaled = scaler.transform(X_test).astype(np.float32)

    client_profiles = []
    for idx, (c, (Xc, yc)) in enumerate(zip(clients, partitions)):
        client_profiles.append({
            "client_id": f"client_{idx + 1}",
            "name": c.warehouse_name,
            "samples": int(len(Xc)),
            "train_samples": int(len(c.X_train)),
            "local_val_samples": int(len(c.X_val)),
            "class_distribution": {COLLISION_LABELS[k]: int(np.sum(yc == k)) for k in range(NUM_CLASSES)},
        })

    torch.manual_seed(seed)
    global_model = CollisionMLP(input_dim=len(cols), num_classes=NUM_CLASSES)
    current_params: Parameters = ndarrays_to_parameters(_get_parameters(global_model))

    strategy = FedAvg(
        fraction_fit=1.0,
        fraction_evaluate=1.0,
        min_fit_clients=3,
        min_evaluate_clients=3,
        min_available_clients=3,
        initial_parameters=current_params,
        fit_metrics_aggregation_fn=_weighted_metric_avg,
        evaluate_metrics_aggregation_fn=_weighted_metric_avg,
    )

    round_history: List[Dict[str, Any]] = []
    criterion = nn.CrossEntropyLoss()
    global_probs = None

    for r in range(1, rounds + 1):
        ndarrays = parameters_to_ndarrays(current_params)
        fit_results: List[Tuple[ClientProxy, FitRes]] = []
        client_round_metrics: List[Dict[str, Any]] = []

        for proxy, client in zip(proxies, clients):
            updated, num_examples, metrics = client.fit(ndarrays, {"server_round": r})
            fit_results.append((proxy, FitRes(
                status=Status(code=Code.OK, message="OK"),
                parameters=ndarrays_to_parameters(updated),
                num_examples=num_examples,
                metrics=metrics,
            )))
            client_round_metrics.append({
                "client_id": proxy.cid,
                "name": client.warehouse_name,
                "samples": num_examples,
                "train_loss": metrics["train_loss"],
                "local_accuracy": metrics["local_accuracy"],
                "val_accuracy": metrics["val_accuracy"],  # client's OWN local validation split
            })

        aggregated_params, fit_agg = strategy.aggregate_fit(r, fit_results, [])
        if aggregated_params is not None:
            current_params = aggregated_params
        global_nd = parameters_to_ndarrays(current_params)
        _set_parameters(global_model, global_nd)

        # Federated evaluation: each client evaluates the new global model locally.
        eval_results: List[Tuple[ClientProxy, EvaluateRes]] = []
        for proxy, client in zip(proxies, clients):
            loss, n_val, m = client.evaluate(global_nd, {"server_round": r})
            eval_results.append((proxy, EvaluateRes(status=Status(code=Code.OK, message="OK"), loss=loss, num_examples=n_val, metrics=m)))
        fed_eval_loss, fed_eval_metrics = strategy.aggregate_evaluate(r, eval_results, [])

        # Held-out global test (simulation-only: a real deployment would have no such pooled set).
        global_model.eval()
        with torch.no_grad():
            logits = global_model(torch.tensor(X_test_scaled))
            global_loss = float(criterion(logits, torch.tensor(y_test, dtype=torch.long)).item())
            global_probs = torch.softmax(logits, dim=1).numpy()
        eval_metrics = compute_classification_metrics(y_test, global_probs.argmax(axis=1))

        round_entry = {
            "round": r,
            "global_loss": round(global_loss, 4),
            "global_accuracy": eval_metrics["accuracy"],
            "global_f1": eval_metrics["f1_score"],
            "federated_eval_loss": round(float(fed_eval_loss), 4) if fed_eval_loss is not None else None,
            "federated_eval_accuracy": fed_eval_metrics.get("accuracy"),
            "aggregated_train_loss": fit_agg.get("train_loss"),
            "participating_clients": len(fit_results),
            "clients": client_round_metrics,
        }
        round_history.append(round_entry)
        if progress_callback is not None:
            progress_callback(round_entry)

    final_eval = compute_classification_metrics(y_test, global_probs.argmax(axis=1), global_probs)

    central_cmp: Dict[str, Any] = {}
    central_metrics_path = artifact_paths(feature_set)["metrics"]
    if os.path.exists(central_metrics_path):
        with open(central_metrics_path, "r", encoding="utf-8") as f:
            cm = json.load(f)
        for key in ("random_forest", "centralized_mlp"):
            central_cmp[key] = {k: cm[key].get(k) for k in ("accuracy", "precision", "recall", "f1_score", "hazard_miss_rate")}
    central_cmp["federated_mlp"] = {k: final_eval.get(k) for k in ("accuracy", "precision", "recall", "f1_score", "hazard_miss_rate")}

    results = {
        "framework": "Flower (flwr) FedAvg strategy + PyTorch MLP, single-process simulation",
        "feature_set": feature_set,
        "distribution": distribution,
        "rounds": rounds,
        "local_epochs": local_epochs,
        "client_count": 3,
        "clients": client_profiles,
        "scaler": scaler_info,
        "round_history": round_history,
        "federated_global": final_eval,
        "centralized_comparison": central_cmp,
        "evaluation_note": (
            "global_* metrics use the same held-out test split as the centralised models "
            f"(split seed {DATA_SPLIT_SEED}); federated_eval_* metrics are the Flower-aggregated "
            "results of each client evaluating on its own local validation split."
        ),
        "run_config": {
            "trained_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "seed": seed,
            "data_split_seed": DATA_SPLIT_SEED,
            "local_val_fraction": LOCAL_VAL_FRACTION,
            "client_batch_size": 32,
            "client_lr": 1e-3,
            "environment": environment_info(),
        },
    }

    if save:
        paths = fl_paths(feature_set)
        atomic_torch_save(global_model.state_dict(), paths["model"])
        atomic_joblib_dump(scaler, paths["scaler"])
        atomic_json_dump(results, paths["results"])
        atomic_json_dump(results, paths["results"].replace(".json", f"_{distribution}.json"))
        invalidate_federated_cache(feature_set)

    return results


# ---------------------------------------------------------------------------
# Loading (cached)
# ---------------------------------------------------------------------------

_FL_CACHE: Dict[str, Dict[str, Any]] = {}
_FL_LOCK = threading.RLock()


def invalidate_federated_cache(feature_set: Optional[str] = None) -> None:
    with _FL_LOCK:
        if feature_set is None:
            _FL_CACHE.clear()
        else:
            _FL_CACHE.pop(feature_set, None)


def load_federated_bundle(feature_set: str = "engineered") -> Dict[str, Any]:
    """Return {"model", "scaler"} for the latest federated global model."""
    cols = check_feature_set(feature_set)
    with _FL_LOCK:
        if feature_set in _FL_CACHE:
            return _FL_CACHE[feature_set]
        paths = fl_paths(feature_set)
        if not (os.path.exists(paths["model"]) and os.path.exists(paths["scaler"])):
            run_federated_training(rounds=8, local_epochs=4, distribution="iid", feature_set=feature_set)
        model = CollisionMLP(input_dim=len(cols))
        model.load_state_dict(torch.load(paths["model"], map_location="cpu", weights_only=True))
        model.eval()
        bundle = {"model": model, "scaler": joblib.load(paths["scaler"])}
        _FL_CACHE[feature_set] = bundle
        return bundle


def load_federated_model(feature_set: str = "engineered") -> CollisionMLP:
    return load_federated_bundle(feature_set)["model"]


def load_or_run_federated_results(feature_set: str = "engineered") -> Dict[str, Any]:
    path = fl_paths(feature_set)["results"]
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    return run_federated_training(rounds=8, local_epochs=4, distribution="iid", feature_set=feature_set)


if __name__ == "__main__":
    for fs in FEATURE_SETS:
        out_niid = run_federated_training(rounds=8, local_epochs=4, distribution="non-iid", feature_set=fs)
        print(f"[{fs}] Non-IID global acc {out_niid['federated_global']['accuracy']} F1 {out_niid['federated_global']['f1_score']}")
        # IID last so the default saved model is the IID one
        out = run_federated_training(rounds=8, local_epochs=4, distribution="iid", feature_set=fs)
        print(f"[{fs}] IID global acc {out['federated_global']['accuracy']} F1 {out['federated_global']['f1_score']}")

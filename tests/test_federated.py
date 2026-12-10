import numpy as np
from flwr.common import Code, FitRes, Status, ndarrays_to_parameters, parameters_to_ndarrays
from flwr.server.strategy import FedAvg
from sklearn.preprocessing import StandardScaler

from federated.fl_runner import (WAREHOUSE_NAMES, WarehouseFlowerClient, _LocalClientProxy, federated_scaler,
                                 partition_client_data, run_federated_training)
from models.ml_pipeline import load_split


def test_fedavg_is_sample_weighted_mean():
    rng = np.random.default_rng(0)
    ws = [[rng.normal(size=(3, 2)).astype(np.float32)] for _ in range(3)]
    ns = [10, 30, 60]
    res = [(_LocalClientProxy(str(i)), FitRes(Status(Code.OK, ""), ndarrays_to_parameters(w), n, {}))
           for i, (w, n) in enumerate(zip(ws, ns))]
    agg, _ = FedAvg().aggregate_fit(1, res, [])
    manual = sum(w[0] * n for w, n in zip(ws, ns)) / sum(ns)
    assert np.allclose(parameters_to_ndarrays(agg)[0], manual, atol=1e-6)


def test_partitions_cover_training_set_without_overlap():
    X, _, y, _ = load_split()
    for dist in ("iid", "non-iid"):
        parts = partition_client_data(X, y, dist, seed=1)
        assert sum(len(p[1]) for p in parts) == len(y)
        assert all(len(np.unique(p[1])) == 5 for p in parts)


def test_federated_scaler_equals_pooled_statistics():
    X, _, y, _ = load_split()
    parts = partition_client_data(X, y, "non-iid", seed=1)
    clients = [WarehouseFlowerClient(n, Xc, yc) for n, (Xc, yc) in zip(WAREHOUSE_NAMES, parts)]
    fed, _ = federated_scaler(clients)
    pooled = StandardScaler().fit(np.vstack([c.X_train_raw for c in clients]))
    assert np.allclose(fed.mean_, pooled.mean_, atol=1e-5)
    assert np.allclose(fed.scale_, pooled.scale_, rtol=1e-4)


def test_federated_run_reports_rounds_and_learns():
    out = run_federated_training(rounds=3, local_epochs=2, distribution="non-iid", seed=5, save=False)
    assert len(out["round_history"]) == 3
    assert out["round_history"][-1]["federated_eval_accuracy"] is not None
    assert out["federated_global"]["accuracy"] > 0.5  # far above 0.2 chance for 5 balanced classes

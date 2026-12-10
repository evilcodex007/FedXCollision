"""End-to-end verification tests for FedXCollision backend, simulation, ML, FL, and SHAP."""

from __future__ import annotations

import os
import sys

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from backend.app import app
from simulation.scenarios import build_scenario
from simulation.collision import evaluate_simulation_collisions


def test_scenarios_and_collisions() -> None:
    expected = {
        "normal": 0,
        "head_on": 1,
        "cross": 2,
        "node_occupancy": 3,
        "shelf_occupancy": 4,
    }
    for sc_id, exp_cls in expected.items():
        agvs, shelves = build_scenario(sc_id, agv_count=3)
        detected = set()
        for step in range(60):  # 9 s of sim time (v2 kinematics: constant physical speed)
            res = evaluate_simulation_collisions(agvs, shelves)
            detected.add(res["dominant_class"])
            for agv in agvs:
                agv.update(0.15)
        assert exp_cls in detected, f"Scenario {sc_id} expected class {exp_cls}, observed {detected}"
    print("[PASS] All 5 collision scenario classes verified")


def test_flask_api() -> None:
    client = app.test_client()

    r = client.get("/api/health")
    assert r.status_code == 200 and r.get_json()["status"] == "ok"

    r = client.get("/api/simulation/scenarios")
    assert r.status_code == 200 and len(r.get_json()["scenarios"]) == 6

    r = client.post("/api/simulation/control", json={"scenario_id": "cross", "agv_count": 4, "speed_multiplier": 1.5})
    assert r.status_code == 200
    st = r.get_json()
    assert st["simulation"]["agv_count"] == 4
    assert st["simulation"]["scenario_id"] == "cross"

    r = client.post("/api/simulation/control", json={"action": "step", "dt": 0.4})
    assert r.status_code == 200 and r.get_json()["simulation"]["tick"] >= 1

    r = client.get("/api/dataset/summary?limit=10")
    assert r.status_code == 200 and r.get_json()["total_rows"] >= 1750

    r = client.get("/api/ml/metrics")
    assert r.status_code == 200
    ml = r.get_json()
    assert ml["random_forest"]["accuracy"] > 0.9
    assert ml["centralized_mlp"]["accuracy"] > 0.9

    r = client.post("/api/ml/predict", json={"model_type": "federated_mlp"})
    assert r.status_code == 200 and "predicted_label" in r.get_json()

    r = client.get("/api/federated/results")
    assert r.status_code == 200
    fl = r.get_json()["results"]
    assert fl["client_count"] == 3 and len(fl["clients"]) == 3

    for mtype in ("random_forest", "centralized_mlp", "federated_mlp"):
        r = client.get(f"/api/explain/live?model_type={mtype}")
        assert r.status_code == 200
        exp = r.get_json()
        assert len(exp["top_features"]) == 10

    # Reset back to clean default state
    client.post("/api/simulation/control", json={"scenario_id": "normal", "agv_count": 3, "speed_multiplier": 1.0})
    client.post("/api/simulation/control", json={"action": "reset"})
    print("[PASS] All Flask REST endpoints (Simulation, Dataset, ML, FL, SHAP) verified")


if __name__ == "__main__":
    test_scenarios_and_collisions()
    test_flask_api()

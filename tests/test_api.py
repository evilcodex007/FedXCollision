import pytest

from backend.app import app


@pytest.fixture(scope="module")
def client():
    return app.test_client()


def test_bad_inputs_return_400_json(client):
    assert client.get("/api/dataset/summary?limit=abc").status_code == 400
    assert client.post("/api/ml/predict", json={"model_type": "svm"}).status_code == 400
    assert client.post("/api/ml/predict", json={"features": {"agv1_x": 1}}).status_code == 400
    assert client.post("/api/simulation/control", json={"scenario_id": "nope"}).status_code == 400
    assert client.post("/api/simulation/control", json={"action": "fly"}).status_code == 400
    r = client.get("/api/explain/live?model_type=random_forest&feature_set=bogus")
    assert r.status_code == 400 and "feature_set" in r.get_json()["error"]
    assert client.post("/api/hardware/test", json={"state": "EXPLODE"}).status_code == 400


def test_feature_set_endpoints(client):
    m = client.get("/api/ml/metrics?feature_set=raw_state").get_json()
    assert m["feature_set"] == "raw_state" and "hazard_miss_rate" in m["random_forest"]
    r = client.get("/api/explain/live?model_type=federated_mlp&feature_set=raw_state&sample_index=3")
    assert r.status_code == 200 and r.get_json()["feature_set"] == "raw_state"


def test_live_prediction_reports_rule_agreement(client):
    client.post("/api/simulation/control", json={"scenario_id": "cross", "agv_count": 2})
    st = client.post("/api/simulation/control", json={"action": "step", "dt": 0.4}).get_json()
    assert st["ml_prediction"] is not None and "agrees_with_rule" in st["ml_prediction"]
    assert st["hardware_warning_level"] in ("SAFE", "WARNING", "DANGER")
    client.post("/api/simulation/control", json={"scenario_id": "normal", "agv_count": 3})


def test_system_info_and_global_shap(client):
    info = client.get("/api/system/info").get_json()
    assert info["dataset"]["sha256"] and "engineered" in info["models"]
    assert info["hardware"]["connected"] is False  # never claims hardware it does not have
    g = client.get("/api/explain/global?model_type=random_forest&n_rows=20")
    assert g.status_code == 200

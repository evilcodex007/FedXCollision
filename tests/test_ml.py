import numpy as np
import pytest

from data.dataset_generator import FEATURE_COLUMNS, load_or_generate_dataset
from models.ml_pipeline import (compute_classification_metrics, feature_vector, load_split,
                                predict_from_features, train_centralized_models)


def test_split_is_fixed_and_disjoint():
    a = load_split("engineered")
    b = load_split("engineered")
    assert np.array_equal(a[1], b[1])
    tr = {tuple(r) for r in a[0]}
    assert not any(tuple(r) in tr for r in a[1])


def test_hazard_miss_rate():
    y_true = np.array([0, 1, 2, 3, 4, 1])
    y_pred = np.array([0, 0, 2, 3, 4, 1])
    m = compute_classification_metrics(y_true, y_pred)
    assert m["hazard_missed"] == 1 and m["hazard_total"] == 5 and m["hazard_miss_rate"] == 0.2


def test_training_without_saving_is_deterministic():
    r1 = train_centralized_models(epochs=5, seed=3, save=False)
    r2 = train_centralized_models(epochs=5, seed=3, save=False)
    assert r1["random_forest"]["confusion_matrix"] == r2["random_forest"]["confusion_matrix"]
    assert r1["centralized_mlp"]["confusion_matrix"] == r2["centralized_mlp"]["confusion_matrix"]


@pytest.mark.parametrize("model_type", ["random_forest", "centralized_mlp", "federated_mlp"])
@pytest.mark.parametrize("feature_set", ["engineered", "raw_state"])
def test_prediction_on_dataset_row(model_type, feature_set):
    row = load_or_generate_dataset().iloc[0].to_dict()
    out = predict_from_features(row, model_type=model_type, feature_set=feature_set)
    assert abs(sum(out["probabilities"].values()) - 1.0) < 1e-3
    assert out["predicted_class"] in range(5)


def test_feature_validation():
    with pytest.raises(ValueError, match="Missing"):
        feature_vector({"agv1_x": 1.0}, FEATURE_COLUMNS)
    row = {c: 1.0 for c in FEATURE_COLUMNS}
    row["agv1_x"] = float("nan")
    with pytest.raises(ValueError, match="finite"):
        feature_vector(row, FEATURE_COLUMNS)
    with pytest.raises(ValueError, match="model_type"):
        predict_from_features({c: 1.0 for c in FEATURE_COLUMNS}, model_type="svm")

import pytest

from data.dataset_generator import load_or_generate_dataset
from explainability import shap_explainer as se


@pytest.mark.parametrize("model_type", ["random_forest", "centralized_mlp", "federated_mlp"])
def test_additivity_and_reproducibility(model_type):
    row = load_or_generate_dataset().iloc[5].to_dict()
    se.invalidate_shap_cache()
    a = se.explain_prediction(row, model_type, top_k=20)
    se.invalidate_shap_cache()
    b = se.explain_prediction(row, model_type, top_k=20)
    assert abs(a["additivity_check"]) < 1e-3
    assert [f["feature"] for f in a["top_features"]] == [f["feature"] for f in b["top_features"]]


def test_kernel_values_stable_across_sampling_seeds():
    """With nsamples=3000 attributions move by < 0.02 between sampling seeds (v1, nsamples=80: up to 0.07)."""
    row = load_or_generate_dataset().iloc[17].to_dict()
    runs = []
    for seed in (0, 1, 2):
        se.SHAP_SEED = seed
        se.invalidate_shap_cache()
        runs.append({f["feature"]: f["shap_value"] for f in se.explain_prediction(row, "centralized_mlp")["all_features"]})
    se.SHAP_SEED = 0
    se.invalidate_shap_cache()
    for r in runs[1:]:
        assert max(abs(r[k] - runs[0][k]) for k in r) < 0.02
    assert len({max(r, key=lambda k: abs(r[k])) for r in runs}) == 1  # same top feature


def test_global_importance_shape():
    g = se.explain_global("random_forest", n_rows=30)
    assert len(g["global_importance"]) == 20

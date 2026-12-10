
from data.dataset_generator import FEATURE_COLUMNS, RAW_STATE_COLUMNS, TARGET_COLUMN, generate_dataset, file_sha256


def test_generator_is_reproducible_and_balanced(tmp_path):
    p1, p2 = tmp_path / "a.csv", tmp_path / "b.csv"
    d1 = generate_dataset(samples_per_class=60, seed=7, save_path=str(p1))
    generate_dataset(samples_per_class=60, seed=7, save_path=str(p2))
    assert file_sha256(str(p1)) == file_sha256(str(p2))
    assert d1[TARGET_COLUMN].value_counts().to_dict() == {c: 60 for c in range(5)}
    assert set(FEATURE_COLUMNS + RAW_STATE_COLUMNS) <= set(d1.columns)
    assert not d1[FEATURE_COLUMNS + RAW_STATE_COLUMNS].isna().any().any()
    assert (tmp_path / "a.meta.json").exists()


def test_raw_state_excludes_lookahead_features():
    lookahead = {"min_future_distance", "time_to_cpa", "time_overlap", "arrival_diff", "route_overlap",
                 "node_occupancy", "shelf_occupancy", "min_shelf_dist", "arrival_time_1", "arrival_time_2"}
    assert not lookahead & set(RAW_STATE_COLUMNS)

"""Reproducible experiment suite for the FedXCollision report.

Run from the project root:  python -m experiments.run_experiments
Writes reports/experiment_results.json and reports/EXPERIMENT_RESULTS.md.
Every number in those files is produced by this script; nothing is hand-entered.
"""

from __future__ import annotations

import json
import logging
import os
import time
from typing import Any, Dict, List

import numpy as np
import pandas as pd
from sklearn.metrics import accuracy_score
from sklearn.tree import DecisionTreeClassifier

from data.dataset_generator import FEATURE_COLUMNS, FEATURE_SETS, TARGET_COLUMN, load_or_generate_dataset
from federated.fl_runner import run_federated_training
from models.ml_pipeline import compute_classification_metrics, environment_info, load_split, predict_from_features, train_centralized_models
from simulation.collision import (
    ACTUAL_DIST_THRESHOLD,
    POTENTIAL_DIST_THRESHOLD,
    SHELF_POTENTIAL_THRESHOLD,
    evaluate_simulation_collisions,
)
from simulation.scenarios import SCENARIOS, build_scenario

logging.getLogger("flwr").setLevel(logging.ERROR)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "reports")
SEEDS = [1, 2, 3, 4, 5]
FL_SEEDS = [1, 2, 3]


def _ms(vals: List[float]) -> Dict[str, float]:
    return {"mean": round(float(np.mean(vals)), 4), "std": round(float(np.std(vals)), 4)}


def label_circularity() -> Dict[str, Any]:
    df = load_or_generate_dataset()

    def rule(r: pd.Series) -> int:
        if r.shelf_occupancy > 0 or r.min_shelf_dist < SHELF_POTENTIAL_THRESHOLD:
            return 4
        act = r.current_distance < ACTUAL_DIST_THRESHOLD
        pot = (not act) and (r.min_future_distance < POTENTIAL_DIST_THRESHOLD or (r.route_overlap > 0 and r.time_overlap >= 0.35 and r.min_future_distance < 1.55))
        if not (act or pot):
            return 0
        a = r.direction_angle_deg
        return 1 if a >= 135 else (2 if a >= 45 else 3)

    agreement = float((df.apply(rule, axis=1) == df[TARGET_COLUMN]).mean())
    Xtr, Xte, ytr, yte = load_split("engineered")
    trees = {}
    for d in (2, 3, 4, 5):
        dt = DecisionTreeClassifier(max_depth=d, random_state=0).fit(Xtr, ytr)
        trees[f"depth_{d}"] = round(float(accuracy_score(yte, dt.predict(Xte))), 4)
    return {
        "rule_reimplemented_on_features_agreement": round(agreement, 4),
        "decision_tree_test_accuracy": trees,
        "interpretation": "If agreement is ~1.0 and a shallow tree is near-perfect, the engineered features contain the labelling rule's inputs.",
    }


def centralised_multiseed() -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for fs in FEATURE_SETS:
        acc = {"random_forest": [], "centralized_mlp": []}
        f1 = {"random_forest": [], "centralized_mlp": []}
        miss = {"random_forest": [], "centralized_mlp": []}
        for s in SEEDS:
            r = train_centralized_models(seed=s, feature_set=fs, save=False)
            for m in acc:
                acc[m].append(r[m]["accuracy"]); f1[m].append(r[m]["f1_score"]); miss[m].append(r[m]["hazard_miss_rate"])
        out[fs] = {m: {"accuracy": _ms(acc[m]), "macro_f1": _ms(f1[m]), "hazard_miss_rate": _ms(miss[m])} for m in acc}
    return out


def federated_multiseed() -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for fs in FEATURE_SETS:
        out[fs] = {}
        for dist in ("iid", "non-iid"):
            acc, f1, miss = [], [], []
            for s in FL_SEEDS:
                r = run_federated_training(rounds=8, local_epochs=4, distribution=dist, seed=s, feature_set=fs, save=False)
                acc.append(r["federated_global"]["accuracy"]); f1.append(r["federated_global"]["f1_score"]); miss.append(r["federated_global"]["hazard_miss_rate"])
            out[fs][dist] = {"accuracy": _ms(acc), "macro_f1": _ms(f1), "hazard_miss_rate": _ms(miss)}
    return out


def scenario_rollout_set(steps: int = 120, dt: float = 0.1) -> pd.DataFrame:
    """Pairs from the hand-designed scenarios in simulation/scenarios.py (never used by the generator)."""
    rows = []
    for sid in SCENARIOS:
        for n in (2, 3, 4, 5):
            agvs, shelves = build_scenario(sid, n)
            for _ in range(steps):
                res = evaluate_simulation_collisions(agvs, shelves)
                for pf in res["pair_features"]:
                    r = dict(pf); r["y"] = pf["predicted_rule_class"]; r["scenario"] = sid
                    rows.append(r)
                for a in agvs:
                    a.update(dt)
    df = pd.DataFrame(rows)
    return df.drop_duplicates(subset=FEATURE_COLUMNS).reset_index(drop=True)


def scenario_generalisation() -> Dict[str, Any]:
    ood = scenario_rollout_set()
    out: Dict[str, Any] = {"rows": int(len(ood)), "class_counts": {int(k): int(v) for k, v in ood.y.value_counts().sort_index().items()}}
    for fs in FEATURE_SETS:
        train_centralized_models(seed=42, feature_set=fs)  # saved defaults
        run_federated_training(rounds=8, local_epochs=4, distribution="iid", seed=42, feature_set=fs)
        out[fs] = {}
        for mt in ("random_forest", "centralized_mlp", "federated_mlp"):
            preds = np.array([predict_from_features(r, model_type=mt, feature_set=fs)["predicted_class"] for r in ood.to_dict("records")])
            m = compute_classification_metrics(ood.y.values, preds)
            out[fs][mt] = {k: m[k] for k in ("accuracy", "f1_score", "hazard_miss_rate", "false_alarm_rate", "confusion_matrix")}
    return out


def to_markdown(res: Dict[str, Any]) -> str:
    L = ["# FedXCollision experiment results", "",
         f"Generated by `python -m experiments.run_experiments` in {res['runtime_sec']} s. Dataset sha256 `{res['dataset_sha256'][:16]}...`.",
         f"Environment: Python {res['environment']['python']}, torch {res['environment']['torch']} (CPU), flwr {res['environment']['flwr']}, scikit-learn {res['environment']['scikit_learn']}, shap {res['environment']['shap']}.", "",
         "All numbers are from synthetic simulation data labelled by the rule-based labeller. They measure agreement with that labeller, not real-world collision prediction.", "",
         "## 1. Label circularity check (engineered features)", ""]
    lc = res["label_circularity"]
    L.append(f"- Rule re-implemented on the dataset's own features reproduces **{lc['rule_reimplemented_on_features_agreement']*100:.2f}%** of labels.")
    L.append("- Single decision tree test accuracy by depth: " + ", ".join(f"{k.replace('depth_', 'depth ')}: {v}" for k, v in lc["decision_tree_test_accuracy"].items()))
    L += ["", "## 2. Centralised models, 5 seeds (fixed split, 350 test rows)", "",
          "| Feature set | Model | Accuracy | Macro-F1 | Hazard miss rate |", "|---|---|---|---|---|"]
    for fs, d in res["centralised"].items():
        for m, v in d.items():
            L.append(f"| {fs} | {m} | {v['accuracy']['mean']:.4f} ± {v['accuracy']['std']:.4f} | {v['macro_f1']['mean']:.4f} ± {v['macro_f1']['std']:.4f} | {v['hazard_miss_rate']['mean']:.4f} ± {v['hazard_miss_rate']['std']:.4f} |")
    L += ["", "## 3. Federated MLP (3 clients, 8 rounds x 4 local epochs), 3 seeds", "",
          "| Feature set | Partition | Accuracy | Macro-F1 | Hazard miss rate |", "|---|---|---|---|---|"]
    for fs, d in res["federated"].items():
        for dist, v in d.items():
            L.append(f"| {fs} | {dist} | {v['accuracy']['mean']:.4f} ± {v['accuracy']['std']:.4f} | {v['macro_f1']['mean']:.4f} ± {v['macro_f1']['std']:.4f} | {v['hazard_miss_rate']['mean']:.4f} ± {v['hazard_miss_rate']['std']:.4f} |")
    sg = res["scenario_generalisation"]
    L += ["", f"## 4. Unseen hand-designed scenarios ({sg['rows']} AGV pairs from simulation/scenarios.py, class counts {sg['class_counts']})", "",
          "Models trained on the generated dataset (seed 42), tested on pairs from the six scenario presets with 2 to 5 AGVs. The class mix differs from the balanced training set (mostly No Collision).", "",
          "| Feature set | Model | Accuracy | Macro-F1 | Hazard miss rate | False alarm rate |", "|---|---|---|---|---|---|"]
    for fs in FEATURE_SETS:
        for m, v in sg[fs].items():
            L.append(f"| {fs} | {m} | {v['accuracy']:.4f} | {v['f1_score']:.4f} | {v['hazard_miss_rate']:.4f} | {v['false_alarm_rate']:.4f} |")
    L.append("")
    return "\n".join(L)


def main() -> None:
    from data.dataset_generator import DATASET_PATH, file_sha256
    t0 = time.time()
    res: Dict[str, Any] = {"environment": environment_info(), "dataset_sha256": file_sha256(DATASET_PATH)}
    print("1/4 label circularity"); res["label_circularity"] = label_circularity()
    print("2/4 centralised, 5 seeds x 2 feature sets"); res["centralised"] = centralised_multiseed()
    print("3/4 federated, 3 seeds x 2 partitions x 2 feature sets"); res["federated"] = federated_multiseed()
    print("4/4 unseen scenario generalisation"); res["scenario_generalisation"] = scenario_generalisation()
    res["runtime_sec"] = round(time.time() - t0, 1)
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "experiment_results.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, indent=2)
    md = to_markdown(res)
    with open(os.path.join(OUT_DIR, "EXPERIMENT_RESULTS.md"), "w", encoding="utf-8") as f:
        f.write(md)
    print(md)


if __name__ == "__main__":
    main()

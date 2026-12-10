"""Reproducible synthetic dataset generator grounded in the simulation engine.

Every sample is computed by running actual AGV kinematics and the time-aware
collision engine across diverse seeded warehouse geometries and speeds.
"""

from __future__ import annotations

import hashlib
import json
import os
from typing import Dict, List, Any, Tuple
import numpy as np
import pandas as pd

from simulation.core import AGV, DEFAULT_SHELVES, DEFAULT_ROUTES, COLS, ROWS
from simulation.collision import (
    COLLISION_LABELS,
    extract_pair_features,
    classify_pair_conflict,
)

DATASET_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "collision_dataset.csv")

FEATURE_COLUMNS: List[str] = [
    "agv1_x",
    "agv1_y",
    "agv2_x",
    "agv2_y",
    "agv1_speed",
    "agv2_speed",
    "relative_speed",
    "current_distance",
    "min_future_distance",
    "time_to_cpa",
    "direction_cos",
    "direction_angle_deg",
    "route_overlap",
    "arrival_time_1",
    "arrival_time_2",
    "arrival_diff",
    "time_overlap",
    "node_occupancy",
    "shelf_occupancy",
    "min_shelf_dist",
]

TARGET_COLUMN = "collision_type"

# Raw-state variant (v2): instantaneous AGV state only, no look-ahead features.
# The rule labeller reads look-ahead quantities (future distance, arrival
# overlap, shelf look-ahead) that are NOT in this set, so a model trained on it
# must learn the look-ahead itself rather than re-reading the rule's inputs.
RAW_STATE_COLUMNS: List[str] = [
    "agv1_x", "agv1_y", "agv1_vx", "agv1_vy",
    "agv1_next_x", "agv1_next_y", "agv1_next2_x", "agv1_next2_y",
    "agv2_x", "agv2_y", "agv2_vx", "agv2_vy",
    "agv2_next_x", "agv2_next_y", "agv2_next2_x", "agv2_next2_y",
]

FEATURE_SETS: Dict[str, List[str]] = {
    "engineered": FEATURE_COLUMNS,
    "raw_state": RAW_STATE_COLUMNS,
}

GENERATOR_VERSION = "2.0 (constant-speed kinematics, raw-state columns)"
METADATA_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "collision_dataset.meta.json")


def file_sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def _build_pair_for_class(target_cls: int, rng: np.random.Generator) -> Tuple[AGV, AGV, float, str]:
    """Create a realistic pair of AGVs and evaluation time t targeting a specific scenario archetype."""
    shelves_set = set(DEFAULT_SHELVES)

    if target_cls == 0:
        # Non-conflicting warehouse corridors with separated rows/cols or large temporal separation
        r1 = DEFAULT_ROUTES[int(rng.integers(0, len(DEFAULT_ROUTES)))]
        r2 = DEFAULT_ROUTES[int(rng.integers(0, len(DEFAULT_ROUTES)))]
        if r1 == r2:
            # Far apart segments
            seg1 = 0
            seg2 = len(r2) // 2
        else:
            seg1 = int(rng.integers(0, len(r1)))
            seg2 = int(rng.integers(0, len(r2)))
        sp1 = float(rng.uniform(0.9, 2.2))
        sp2 = float(rng.uniform(0.9, 2.2))
        a1 = AGV("A1", r1, (60, 160, 255), sp1, segment=seg1, progress=float(rng.uniform(0.0, 0.9)))
        a2 = AGV("A2", r2, (60, 210, 130), sp2, segment=seg2, progress=float(rng.uniform(0.0, 0.9)))
        return a1, a2, float(rng.uniform(0.0, 1.5)), "normal_corridor"

    if target_cls == 1:
        # Head-on collision along horizontal or vertical aisle
        horizontal = bool(rng.integers(0, 2))
        sp1 = float(rng.uniform(1.0, 2.2))
        sp2 = float(rng.uniform(1.0, 2.2))
        if horizontal:
            y = int(rng.choice([2, 5, 6, 7, 8, 10, 11]))
            x_start = int(rng.integers(1, 5))
            x_end = int(rng.integers(13, 18))
            pts = [(x, y) for x in range(x_start, x_end + 1, 2)]
            if len(pts) < 3:
                pts = [(2, y), (6, y), (10, y), (14, y), (17, y)]
            r1 = pts
            r2 = list(reversed(pts))
        else:
            x = int(rng.choice([2, 3, 7, 8, 10, 11, 16, 17]))
            pts = [(x, y) for y in range(1, 13, 2)]
            r1 = pts
            r2 = list(reversed(pts))
        a1 = AGV("A1", r1, (60, 160, 255), sp1, segment=0, progress=float(rng.uniform(0.0, 0.6)))
        a2 = AGV("A2", r2, (60, 210, 130), sp2, segment=0, progress=float(rng.uniform(0.0, 0.6)))
        # Advance close to meeting point
        t_eval = float(rng.uniform(0.6, 2.2))
        return a1, a2, t_eval, "head_on_aisle"

    if target_cls == 2:
        # Cross collision at an interior open junction (not on shelves)
        jx = int(rng.choice([3, 7, 8, 9, 10, 11, 16]))
        jy = int(rng.choice([5, 6, 7, 8, 10]))
        while (jx, jy) in shelves_set:
            jx = int(rng.choice([3, 8, 9, 10, 16]))
            jy = 6
        span = int(rng.integers(3, 6))
        r1 = [(max(0, jx - span + i), jy) for i in range(span * 2 + 1)]
        r2 = [(jx, max(0, jy - span + i)) for i in range(span * 2 + 1)]
        if bool(rng.integers(0, 2)):
            r1 = list(reversed(r1))
        if bool(rng.integers(0, 2)):
            r2 = list(reversed(r2))
        sp1 = float(rng.uniform(1.1, 2.1))
        sp2 = float(rng.uniform(1.1, 2.1))
        a1 = AGV("A1", r1, (60, 160, 255), sp1, segment=int(rng.integers(0, 2)), progress=float(rng.uniform(0.0, 0.7)))
        a2 = AGV("A2", r2, (60, 210, 130), sp2, segment=int(rng.integers(0, 2)), progress=float(rng.uniform(0.0, 0.7)))
        t_eval = float(rng.uniform(0.5, 2.0))
        return a1, a2, t_eval, "cross_junction"

    if target_cls == 3:
        # Node occupancy: two AGVs queuing / merging onto the same corridor node in same direction
        y = int(rng.choice([2, 6, 7, 10, 11]))
        x0 = int(rng.integers(1, 7))
        r1 = [(x0 + i, y) for i in range(7)]
        r2 = [(max(0, x0 - 1 + i), y) for i in range(7)]
        if bool(rng.integers(0, 2)):
            # Merge from adjacent parallel lane onto shared node (x0+2, y)
            r2 = [(x0 + 1, max(0, y - 1)), (x0 + 2, y), (x0 + 3, y), (x0 + 4, y), (x0 + 5, y)]
        sp1 = float(rng.uniform(0.9, 1.7))
        sp2 = float(rng.uniform(1.2, 2.2))
        a1 = AGV("A1", r1, (60, 160, 255), sp1, segment=1, progress=float(rng.uniform(0.0, 0.7)))
        a2 = AGV("A2", r2, (60, 210, 130), sp2, segment=0, progress=float(rng.uniform(0.1, 0.8)))
        t_eval = float(rng.uniform(0.1, 1.3))
        return a1, a2, t_eval, "node_merge"

    # target_cls == 4: Shelf Occupancy
    sx, sy = DEFAULT_SHELVES[int(rng.integers(0, len(DEFAULT_SHELVES)))]
    if bool(rng.integers(0, 2)):
        r1 = [(max(0, sx - 2), sy), (max(0, sx - 1), sy), (sx, sy), (min(COLS - 1, sx + 1), sy), (min(COLS - 1, sx + 2), sy)]
    else:
        r1 = [(sx, max(0, sy - 2)), (sx, max(0, sy - 1)), (sx, sy), (sx, min(ROWS - 1, sy + 1))]
    r2 = DEFAULT_ROUTES[int(rng.integers(0, len(DEFAULT_ROUTES)))]
    sp1 = float(rng.uniform(0.9, 1.9))
    sp2 = float(rng.uniform(1.1, 2.0))
    a1 = AGV("A1", r1, (60, 160, 255), sp1, segment=int(rng.integers(0, 2)), progress=float(rng.uniform(0.1, 0.9)))
    a2 = AGV("A2", r2, (60, 210, 130), sp2, segment=int(rng.integers(0, len(r2))), progress=float(rng.uniform(0.0, 0.9)))
    t_eval = float(rng.uniform(0.0, 1.1))
    return a1, a2, t_eval, "shelf_encroachment"


def generate_dataset(
    samples_per_class: int = 350,
    seed: int = 42,
    save_path: str = DATASET_PATH,
) -> pd.DataFrame:
    """Generate a balanced, reproducible CSV dataset from simulation scenarios."""
    rng = np.random.default_rng(seed)
    rows: List[Dict[str, Any]] = []
    counts = {c: 0 for c in range(5)}
    attempts = 0
    max_attempts = samples_per_class * 40

    while any(counts[c] < samples_per_class for c in range(5)) and attempts < max_attempts:
        # Prioritize whichever class still needs samples
        needed = [c for c in range(5) if counts[c] < samples_per_class]
        target_cls = needed[attempts % len(needed)]
        attempts += 1

        a1, a2, t_eval, src = _build_pair_for_class(target_cls, rng)
        # Step kinematics cleanly
        dt_step = 0.1
        steps = max(1, int(round(t_eval / dt_step)))
        for _ in range(steps):
            a1.update(dt_step)
            a2.update(dt_step)

        feats = extract_pair_features(a1, a2, DEFAULT_SHELVES)
        cls_id, severity, _ = classify_pair_conflict(feats)

        # Keep sample only if its verified rule label still needs quota (guarantees true simulation labels!)
        if counts[cls_id] < samples_per_class:
            row = {k: v for k, v in feats.items() if not k.startswith("_") and k not in ("conflict_x", "conflict_y")}
            row["scenario_source"] = src
            row["severity"] = severity
            row[TARGET_COLUMN] = int(cls_id)
            row["collision_label"] = COLLISION_LABELS[cls_id]
            rows.append(row)
            counts[cls_id] += 1

    if any(counts[c] < samples_per_class for c in range(5)):
        raise RuntimeError(f"Generator hit max_attempts={max_attempts} before filling all classes: {counts}")

    df = pd.DataFrame(rows)
    # Shuffle deterministically
    df = df.sample(frac=1.0, random_state=seed).reset_index(drop=True)
    os.makedirs(os.path.dirname(save_path), exist_ok=True)
    tmp = save_path + ".tmp"
    df.to_csv(tmp, index=False, lineterminator="\n")  # identical bytes on Windows and Linux
    os.replace(tmp, save_path)

    meta = {
        "generator_version": GENERATOR_VERSION,
        "seed": seed,
        "samples_per_class": samples_per_class,
        "rows": int(len(df)),
        "attempts": attempts,
        "class_counts": {COLLISION_LABELS[c]: counts[c] for c in range(5)},
        "label_source": "rule-based simulation labeller simulation.collision.classify_pair_conflict",
        "provenance": "Synthetic: generated by AGV kinematic simulation (no real-world data)",
        "sha256": file_sha256(save_path),
    }
    meta_path = os.path.splitext(save_path)[0] + ".meta.json"
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    return df


def load_or_generate_dataset(seed: int = 42, samples_per_class: int = 350) -> pd.DataFrame:
    if os.path.exists(DATASET_PATH):
        df = pd.read_csv(DATASET_PATH)
        if len(df) >= 200 and all(col in df.columns for col in FEATURE_COLUMNS + RAW_STATE_COLUMNS + [TARGET_COLUMN]):
            return df
    return generate_dataset(samples_per_class=samples_per_class, seed=seed)


if __name__ == "__main__":
    dataframe = generate_dataset(samples_per_class=350, seed=42)
    print(f"Saved dataset to {DATASET_PATH} ({len(dataframe)} rows)")
    print(dataframe["collision_label"].value_counts())

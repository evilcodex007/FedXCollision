"""Time-aware 5-class collision detection and ML feature extraction.

Classes:
0 - No Collision
1 - Head-on Collision
2 - Cross Collision
3 - Node Occupancy
4 - Shelf Occupancy
"""

from __future__ import annotations

import math
from typing import List, Tuple, Dict, Any, Optional

from simulation.core import AGV

COLLISION_LABELS: Dict[int, str] = {
    0: "No Collision",
    1: "Head-on Collision",
    2: "Cross Collision",
    3: "Node Occupancy",
    4: "Shelf Occupancy",
}

LOOKAHEAD_HORIZON_SEC = 2.8
LOOKAHEAD_DT = 0.1
ACTUAL_DIST_THRESHOLD = 0.85
POTENTIAL_DIST_THRESHOLD = 1.10
SHELF_ACTUAL_THRESHOLD = 0.68
SHELF_POTENTIAL_THRESHOLD = 0.92
TIME_OVERLAP_THRESHOLD = 1.10


def _segment_cells(p1: Tuple[int, int], p2: Tuple[int, int]) -> List[Tuple[int, int]]:
    """Interpolate integer grid cells along an axis-aligned or general segment."""
    x1, y1 = p1
    x2, y2 = p2
    steps = max(abs(x2 - x1), abs(y2 - y1), 1)
    cells = []
    for s in range(steps + 1):
        cx = int(round(x1 + (x2 - x1) * (s / steps)))
        cy = int(round(y1 + (y2 - y1) * (s / steps)))
        if (cx, cy) not in cells:
            cells.append((cx, cy))
    return cells


def _route_cells_ahead(agv: AGV, horizon_sec: float = LOOKAHEAD_HORIZON_SEC) -> List[Tuple[Tuple[int, int], float]]:
    """Return dense grid cells along the AGV's path over horizon_sec with arrival times."""
    n = len(agv.route)
    result: List[Tuple[Tuple[int, int], float]] = []
    seen_time_samples = int(horizon_sec / LOOKAHEAD_DT) + 1
    for step in range(seen_time_samples):
        t = step * LOOKAHEAD_DT
        x, y, _, _ = agv.position_at(t)
        cell = (int(round(x)), int(round(y)))
        if not result or result[-1][0] != cell:
            result.append((cell, t))
    # Also include exact waypoints
    for node, t_arr in agv.upcoming_nodes(horizon_sec):
        result.append((node, t_arr))
    return result


def check_shelf_occupancy(
    agv: AGV,
    shelves: List[Tuple[int, int]],
    horizon_sec: float = LOOKAHEAD_HORIZON_SEC,
) -> Dict[str, Any]:
    """Detect whether an AGV currently occupies or is routed through a shelf cell."""
    shelf_set = set(shelves)
    gx, gy = agv.grid_position()

    min_current_dist = 999.0
    nearest_shelf: Optional[Tuple[int, int]] = None
    for sx, sy in shelves:
        d = math.hypot(gx - sx, gy - sy)
        if d < min_current_dist:
            min_current_dist = d
            nearest_shelf = (sx, sy)

    min_future_dist = min_current_dist
    min_future_time = 0.0
    future_shelf = nearest_shelf

    steps = int(horizon_sec / LOOKAHEAD_DT) + 1
    for step in range(1, steps):
        t = step * LOOKAHEAD_DT
        fx, fy, _, _ = agv.position_at(t)
        for sx, sy in shelves:
            d = math.hypot(fx - sx, fy - sy)
            if d < min_future_dist:
                min_future_dist = d
                min_future_time = t
                future_shelf = (sx, sy)

    # Check if current segment passes directly over a shelf cell
    cur_cells = _segment_cells(agv.current_node(), agv.next_node())
    direct_shelf_hit = any(c in shelf_set for c in cur_cells)

    if min_current_dist < SHELF_ACTUAL_THRESHOLD:
        return {
            "detected": True,
            "severity": "collision",
            "shelf": nearest_shelf,
            "min_dist": min_current_dist,
            "time_to_conflict": 0.0,
            "occupancy": 1.0,
        }

    if min_future_dist < SHELF_POTENTIAL_THRESHOLD or direct_shelf_hit:
        return {
            "detected": True,
            "severity": "potential",
            "shelf": future_shelf,
            "min_dist": min_future_dist,
            "time_to_conflict": min_future_time,
            "occupancy": 1.0 if direct_shelf_hit else round(max(0.0, 1.0 - min_future_dist), 4),
        }

    return {
        "detected": False,
        "severity": "normal",
        "shelf": nearest_shelf,
        "min_dist": min_current_dist,
        "time_to_conflict": horizon_sec,
        "occupancy": 0.0,
    }


def extract_pair_features(
    agv1: AGV,
    agv2: AGV,
    shelves: List[Tuple[int, int]],
    horizon_sec: float = LOOKAHEAD_HORIZON_SEC,
) -> Dict[str, Any]:
    """Compute physical, kinematic, and time-aware conflict features for an AGV pair."""
    x1, y1 = agv1.grid_position()
    x2, y2 = agv2.grid_position()
    vx1, vy1 = agv1.velocity_at(0.0)
    vx2, vy2 = agv2.velocity_at(0.0)

    current_dist = math.hypot(x1 - x2, y1 - y2)
    speed1 = math.hypot(vx1, vy1)
    speed2 = math.hypot(vx2, vy2)
    rel_speed = math.hypot(vx1 - vx2, vy1 - vy2)

    # Future closest point of approach (CPA) over horizon_sec
    min_future_dist = current_dist
    t_cpa = 0.0
    cpa_x = (x1 + x2) / 2.0
    cpa_y = (y1 + y2) / 2.0
    cpa_cos_theta = 1.0

    steps = int(horizon_sec / LOOKAHEAD_DT) + 1
    for step in range(steps):
        t = step * LOOKAHEAD_DT
        fx1, fy1, _, _ = agv1.position_at(t)
        fx2, fy2, _, _ = agv2.position_at(t)
        d = math.hypot(fx1 - fx2, fy1 - fy2)
        if d < min_future_dist:
            min_future_dist = d
            t_cpa = t
            cpa_x = (fx1 + fx2) / 2.0
            cpa_y = (fy1 + fy2) / 2.0
            fvx1, fvy1 = agv1.velocity_at(t)
            fvx2, fvy2 = agv2.velocity_at(t)
            s1 = math.hypot(fvx1, fvy1)
            s2 = math.hypot(fvx2, fvy2)
            if s1 > 1e-6 and s2 > 1e-6:
                cpa_cos_theta = (fvx1 * fvx2 + fvy1 * fvy2) / (s1 * s2)

    # Current heading cosine similarity
    if speed1 > 1e-6 and speed2 > 1e-6:
        cos_theta = (vx1 * vx2 + vy1 * vy2) / (speed1 * speed2)
    else:
        cos_theta = cpa_cos_theta

    # Shared nodes and arrival-time overlap
    cells1 = _route_cells_ahead(agv1, horizon_sec)
    cells2 = _route_cells_ahead(agv2, horizon_sec)

    map1: Dict[Tuple[int, int], float] = {}
    for cell, t_arr in cells1:
        if cell not in map1 or t_arr < map1[cell]:
            map1[cell] = t_arr

    map2: Dict[Tuple[int, int], float] = {}
    for cell, t_arr in cells2:
        if cell not in map2 or t_arr < map2[cell]:
            map2[cell] = t_arr

    shared_cells = set(map1.keys()) & set(map2.keys())
    route_overlap = len(shared_cells)

    min_arrival_diff = horizon_sec
    best_shared_node: Optional[Tuple[int, int]] = None
    arrival_t1 = horizon_sec
    arrival_t2 = horizon_sec

    for cell in shared_cells:
        dt_arr = abs(map1[cell] - map2[cell])
        if dt_arr < min_arrival_diff:
            min_arrival_diff = dt_arr
            best_shared_node = cell
            arrival_t1 = map1[cell]
            arrival_t2 = map2[cell]

    # Time overlap score in [0, 1]: 1 when simultaneous arrival, 0 when >= TIME_OVERLAP_THRESHOLD
    time_overlap = max(0.0, 1.0 - (min_arrival_diff / TIME_OVERLAP_THRESHOLD)) if route_overlap > 0 else 0.0

    # Node occupancy: both currently or imminently sharing the same discrete node
    same_current_node = 1 if agv1.current_node() == agv2.current_node() else 0
    same_next_node = 1 if agv1.next_node() == agv2.next_node() else 0
    node_occupancy = 1.0 if (same_current_node or same_next_node or (route_overlap > 0 and min_arrival_diff < 0.75)) else 0.0

    # Shelf occupancy check for either AGV
    sh1 = check_shelf_occupancy(agv1, shelves, horizon_sec)
    sh2 = check_shelf_occupancy(agv2, shelves, horizon_sec)
    shelf_occupancy = max(sh1["occupancy"], sh2["occupancy"])
    min_shelf_dist = min(sh1["min_dist"], sh2["min_dist"])

    # Determine heading angle in degrees [0, 180]
    angle_deg = math.degrees(math.acos(max(-1.0, min(1.0, cpa_cos_theta if min_future_dist < current_dist else cos_theta))))

    return {
        "agv1_id": agv1.name,
        "agv2_id": agv2.name,
        "agv1_x": round(x1, 4),
        "agv1_y": round(y1, 4),
        "agv2_x": round(x2, 4),
        "agv2_y": round(y2, 4),
        # Raw instantaneous state (no lookahead) used by the raw-state model variant
        "agv1_vx": round(vx1, 4),
        "agv1_vy": round(vy1, 4),
        "agv2_vx": round(vx2, 4),
        "agv2_vy": round(vy2, 4),
        "agv1_next_x": int(agv1.next_node()[0]),
        "agv1_next_y": int(agv1.next_node()[1]),
        "agv1_next2_x": int(agv1.route[(agv1.segment + 2) % len(agv1.route)][0]),
        "agv1_next2_y": int(agv1.route[(agv1.segment + 2) % len(agv1.route)][1]),
        "agv2_next_x": int(agv2.next_node()[0]),
        "agv2_next_y": int(agv2.next_node()[1]),
        "agv2_next2_x": int(agv2.route[(agv2.segment + 2) % len(agv2.route)][0]),
        "agv2_next2_y": int(agv2.route[(agv2.segment + 2) % len(agv2.route)][1]),
        "agv1_speed": round(speed1, 4),
        "agv2_speed": round(speed2, 4),
        "relative_speed": round(rel_speed, 4),
        "current_distance": round(current_dist, 4),
        "min_future_distance": round(min_future_dist, 4),
        "time_to_cpa": round(t_cpa, 4),
        "direction_cos": round(cos_theta, 4),
        "direction_angle_deg": round(angle_deg, 2),
        "route_overlap": int(route_overlap),
        "arrival_time_1": round(arrival_t1, 4),
        "arrival_time_2": round(arrival_t2, 4),
        "arrival_diff": round(min_arrival_diff, 4),
        "time_overlap": round(time_overlap, 4),
        "node_occupancy": round(node_occupancy, 4),
        "shelf_occupancy": round(shelf_occupancy, 4),
        "min_shelf_dist": round(min_shelf_dist, 4),
        "conflict_x": round(best_shared_node[0] if best_shared_node and min_future_dist >= ACTUAL_DIST_THRESHOLD else cpa_x, 4),
        "conflict_y": round(best_shared_node[1] if best_shared_node and min_future_dist >= ACTUAL_DIST_THRESHOLD else cpa_y, 4),
        "_sh1": sh1,
        "_sh2": sh2,
        "_cpa_cos": cpa_cos_theta,
    }


def classify_pair_conflict(features: Dict[str, Any]) -> Tuple[int, str, Tuple[float, float]]:
    """Classify a pair + shelf feature dict into (class_id, severity, location)."""
    sh1 = features["_sh1"]
    sh2 = features["_sh2"]

    # 4: Shelf Occupancy takes precedence when an AGV hits/enters a shelf rack
    if sh1["detected"] or sh2["detected"]:
        worst = sh1 if (sh1["detected"] and (not sh2["detected"] or sh1["min_dist"] <= sh2["min_dist"])) else sh2
        loc = worst["shelf"] if worst["shelf"] is not None else (features["agv1_x"], features["agv1_y"])
        return (4, worst["severity"], (float(loc[0]), float(loc[1])))

    cur_d = features["current_distance"]
    fut_d = features["min_future_distance"]
    time_ov = features["time_overlap"]
    node_occ = features["node_occupancy"]
    route_ov = features["route_overlap"]
    angle_deg = features["direction_angle_deg"]

    is_actual = cur_d < ACTUAL_DIST_THRESHOLD
    is_potential = (not is_actual) and (
        fut_d < POTENTIAL_DIST_THRESHOLD
        or (route_ov > 0 and time_ov >= 0.35 and fut_d < 1.55)
    )

    if not is_actual and not is_potential:
        return (0, "normal", (features["conflict_x"], features["conflict_y"]))

    severity = "collision" if is_actual else "potential"
    loc = (features["conflict_x"], features["conflict_y"])

    # 1: Head-on Collision (opposing directions >= 135 deg)
    if angle_deg >= 135.0:
        return (1, severity, loc)

    # 2: Cross Collision (intersecting paths ~45-135 deg)
    if 45.0 <= angle_deg < 135.0:
        return (2, severity, loc)

    # 3: Node Occupancy (same corridor / merging / queuing at shared node, angle < 45 deg or stationary)
    if node_occ > 0.0 or route_ov > 0 or fut_d < POTENTIAL_DIST_THRESHOLD:
        return (3, severity, loc)

    return (0, "normal", loc)


def evaluate_simulation_collisions(
    agvs: List[AGV],
    shelves: List[Tuple[int, int]],
    horizon_sec: float = LOOKAHEAD_HORIZON_SEC,
) -> Dict[str, Any]:
    """Evaluate all active AGVs for shelf and pairwise collisions."""
    for agv in agvs:
        agv.status = "normal"
        agv.collision_class = 0

    alerts: List[Dict[str, Any]] = []
    pair_features_list: List[Dict[str, Any]] = []

    # 1. Check individual shelf occupancy first
    for agv in agvs:
        sh = check_shelf_occupancy(agv, shelves, horizon_sec)
        if sh["detected"]:
            agv.status = sh["severity"]
            agv.collision_class = 4
            loc = sh["shelf"] if sh["shelf"] else agv.grid_position()
            alerts.append({
                "class_id": 4,
                "class_name": COLLISION_LABELS[4],
                "severity": sh["severity"],
                "agvs": [agv.name],
                "location": [round(float(loc[0]), 3), round(float(loc[1]), 3)],
                "time_to_conflict": round(sh["time_to_conflict"], 2),
                "distance": round(sh["min_dist"], 3),
                "message": f"{agv.name} {'encroaching on' if sh['severity']=='collision' else 'approaching'} shelf rack at ({loc[0]}, {loc[1]})",
            })

    # 2. Check all AGV pairs
    for i in range(len(agvs)):
        for j in range(i + 1, len(agvs)):
            feats = extract_pair_features(agvs[i], agvs[j], shelves, horizon_sec)
            cls_id, severity, loc = classify_pair_conflict(feats)

            # Build clean public feature dict (no private _ keys)
            public_feats = {k: v for k, v in feats.items() if not k.startswith("_")}
            public_feats["predicted_rule_class"] = cls_id
            public_feats["severity"] = severity
            pair_features_list.append(public_feats)

            if cls_id in (1, 2, 3):
                for a in (agvs[i], agvs[j]):
                    if severity == "collision" or a.status == "normal":
                        a.status = severity
                        a.collision_class = cls_id
                alerts.append({
                    "class_id": cls_id,
                    "class_name": COLLISION_LABELS[cls_id],
                    "severity": severity,
                    "agvs": [agvs[i].name, agvs[j].name],
                    "location": [round(loc[0], 3), round(loc[1], 3)],
                    "time_to_conflict": round(feats["time_to_cpa"], 2),
                    "distance": round(feats["current_distance"], 3),
                    "min_future_distance": round(feats["min_future_distance"], 3),
                    "time_overlap": round(feats["time_overlap"], 3),
                    "message": (
                        f"{COLLISION_LABELS[cls_id]} ({severity}) between "
                        f"{agvs[i].name} & {agvs[j].name} near ({loc[0]:.1f}, {loc[1]:.1f})"
                    ),
                })

    actual_count = sum(1 for a in alerts if a["severity"] == "collision")
    potential_count = sum(1 for a in alerts if a["severity"] == "potential")

    # Overall dominant class for live status
    dominant_class = 0
    if alerts:
        # Prioritize actual collisions over potential warnings
        sorted_alerts = sorted(
            alerts,
            key=lambda a: (0 if a["severity"] == "collision" else 1, a["time_to_conflict"]),
        )
        dominant_class = sorted_alerts[0]["class_id"]

    return {
        "alerts": alerts,
        "actual_collisions": actual_count,
        "potential_warnings": potential_count,
        "dominant_class": dominant_class,
        "dominant_class_name": COLLISION_LABELS[dominant_class],
        "pair_features": pair_features_list,
    }

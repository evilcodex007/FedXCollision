"""Predefined warehouse simulation scenarios (normal & collision-test modes)."""

from __future__ import annotations

from typing import Dict, List, Any, Tuple

from simulation.core import AGV, AGV_COLORS, DEFAULT_ROUTES, DEFAULT_SHELVES

SCENARIOS: Dict[str, Dict[str, Any]] = {
    "normal": {
        "id": "normal",
        "name": "Normal Warehouse Operations",
        "mode": "normal",
        "description": "Standard multi-AGV warehouse circulation along non-conflicting aisles.",
        "expected_class": 0,
    },
    "head_on": {
        "id": "head_on",
        "name": "Head-On Aisle Conflict",
        "mode": "collision_test",
        "description": "Two AGVs travel in opposite directions along the central corridor (y=6).",
        "expected_class": 1,
    },
    "cross": {
        "id": "cross",
        "name": "Cross Junction Intersection",
        "mode": "collision_test",
        "description": "Perpendicular AGV paths converge simultaneously at junction (8, 6).",
        "expected_class": 2,
    },
    "node_occupancy": {
        "id": "node_occupancy",
        "name": "Node Occupancy Bottleneck",
        "mode": "collision_test",
        "description": "Multiple AGVs queue and merge onto shared corridor node (10, 6).",
        "expected_class": 3,
    },
    "shelf_occupancy": {
        "id": "shelf_occupancy",
        "name": "Shelf Rack Encroachment",
        "mode": "collision_test",
        "description": "Misrouted AGV enters occupied storage rack bay at (5, 4).",
        "expected_class": 4,
    },
    "mixed_stress": {
        "id": "mixed_stress",
        "name": "Multi-AGV Stress Test",
        "mode": "collision_test",
        "description": "Dense 5-AGV traffic creating multiple simultaneous conflict modes.",
        "expected_class": 2,
    },
}


def _make_agv(idx: int, route: List[Tuple[int, int]], speed: float, segment: int = 0, progress: float = 0.0) -> AGV:
    palette = AGV_COLORS[idx % len(AGV_COLORS)]
    return AGV(
        name=f"A{idx + 1}",
        route=route,
        color=palette["rgb"],
        hex_color=palette["hex"],
        speed=speed,
        segment=segment,
        progress=progress,
    )


def build_scenario(scenario_id: str = "normal", agv_count: int = 3) -> Tuple[List[AGV], List[Tuple[int, int]]]:
    """Instantiate AGVs and shelves for the requested scenario and AGV count (1-5)."""
    agv_count = max(1, min(5, int(agv_count)))
    shelves = list(DEFAULT_SHELVES)

    if scenario_id == "head_on":
        agvs = [
            _make_agv(0, [(2, 6), (5, 6), (8, 6), (11, 6), (14, 6), (17, 6)], speed=1.4, segment=0, progress=0.1),
            _make_agv(1, [(17, 6), (14, 6), (11, 6), (8, 6), (5, 6), (2, 6)], speed=1.4, segment=0, progress=0.1),
        ]
        # Add extra background AGVs if count > 2
        for k in range(2, agv_count):
            agvs.append(_make_agv(k, DEFAULT_ROUTES[k % len(DEFAULT_ROUTES)], speed=1.5 + 0.15 * k))
        return agvs[:agv_count], shelves

    if scenario_id == "cross":
        agvs = [
            _make_agv(0, [(2, 6), (4, 6), (6, 6), (8, 6), (10, 6), (12, 6), (14, 6)], speed=1.5, segment=0, progress=0.2),
            _make_agv(1, [(8, 0), (8, 2), (8, 4), (8, 6), (8, 8), (8, 10), (8, 12)], speed=1.5, segment=0, progress=0.2),
        ]
        for k in range(2, agv_count):
            agvs.append(_make_agv(k, DEFAULT_ROUTES[k % len(DEFAULT_ROUTES)], speed=1.6 + 0.1 * k))
        return agvs[:agv_count], shelves

    if scenario_id == "node_occupancy":
        agvs = [
            _make_agv(0, [(7, 6), (9, 6), (10, 6), (11, 6), (13, 6), (15, 6)], speed=1.2, segment=1, progress=0.2),
            _make_agv(1, [(8, 6), (9, 6), (10, 6), (11, 6), (13, 6), (15, 6)], speed=1.6, segment=0, progress=0.5),
            _make_agv(2, [(10, 4), (10, 5), (10, 6), (11, 6), (12, 6), (13, 6)], speed=1.3, segment=0, progress=0.4),
        ]
        for k in range(3, agv_count):
            agvs.append(_make_agv(k, DEFAULT_ROUTES[k % len(DEFAULT_ROUTES)], speed=1.5))
        return agvs[:agv_count], shelves

    if scenario_id == "shelf_occupancy":
        agvs = [
            _make_agv(0, [(2, 4), (3, 4), (4, 4), (5, 4), (6, 4), (7, 4), (7, 6), (3, 6)], speed=1.1, segment=1, progress=0.1),
            _make_agv(1, DEFAULT_ROUTES[1], speed=1.5),
            _make_agv(2, DEFAULT_ROUTES[2], speed=1.7),
        ]
        for k in range(3, agv_count):
            agvs.append(_make_agv(k, DEFAULT_ROUTES[k % len(DEFAULT_ROUTES)], speed=1.6))
        return agvs[:agv_count], shelves

    if scenario_id == "mixed_stress":
        speeds = [2.0, 1.7, 1.9, 1.6, 2.1]
        agvs = [
            _make_agv(k, DEFAULT_ROUTES[k % len(DEFAULT_ROUTES)], speed=speeds[k], segment=k % 3, progress=0.2)
            for k in range(agv_count)
        ]
        # Force A3 & A4 close timing at (8, 6)
        if agv_count >= 4:
            agvs[2].segment = 3
            agvs[3].segment = 1
        return agvs, shelves

    # Default: normal warehouse operations (preserves original A1, A2, A3 speeds 2.0, 1.5, 1.8)
    base_speeds = [2.0, 1.5, 1.8, 1.4, 1.6]
    agvs = [
        _make_agv(k, DEFAULT_ROUTES[k % len(DEFAULT_ROUTES)], speed=base_speeds[k])
        for k in range(agv_count)
    ]
    return agvs, shelves

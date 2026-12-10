import math

from simulation.core import AGV, DEFAULT_ROUTES
from simulation.scenarios import build_scenario
from simulation.collision import evaluate_simulation_collisions


def test_constant_physical_speed_on_all_segments():
    for route in DEFAULT_ROUTES:
        a = AGV("A", route, (0, 0, 0), 2.0)
        for _ in range(400):
            p = a.grid_position()
            a.update(0.05)
            step = math.dist(p, a.grid_position())
            # chord can be shorter than arc at corners, never longer than speed*dt
            assert step <= 0.1 + 1e-9


def test_position_at_matches_stepping():
    a = AGV("A", DEFAULT_ROUTES[4], (0, 0, 0), 1.7, segment=3, progress=0.4)
    pred = a.position_at(3.3)[:2]
    for _ in range(33):
        a.update(0.1)
    assert math.dist(pred, a.grid_position()) < 1e-6


def test_upcoming_nodes_times_consistent():
    a = AGV("A", DEFAULT_ROUTES[2], (0, 0, 0), 1.5, segment=1, progress=0.25)
    for node, t in a.upcoming_nodes(5.0):
        x, y, _, _ = a.position_at(t)
        assert math.dist((x, y), node) < 1e-6


def test_each_scenario_produces_its_expected_class():
    expected = {"normal": 0, "head_on": 1, "cross": 2, "node_occupancy": 3, "shelf_occupancy": 4}
    for sc_id, exp_cls in expected.items():
        agvs, shelves = build_scenario(sc_id, agv_count=3)
        seen = set()
        for _ in range(60):
            seen.add(evaluate_simulation_collisions(agvs, shelves)["dominant_class"])
            for agv in agvs:
                agv.update(0.15)
        assert exp_cls in seen, (sc_id, seen)

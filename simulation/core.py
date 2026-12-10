"""Pure warehouse simulation geometry, AGV kinematics, and shared definitions.

Coordinate system:
- Grid space: x in [0, COLS), y in [0, ROWS), where cell (gx, gy) has center (gx + 0.5, gy + 0.5).
- Pygame maps cell center to (int(x * CELL + CELL / 2), int(y * CELL + CELL / 2)).
- 3D frontend maps grid (x, y) to Three.js (X = x - COLS/2 + 0.5, Y = height, Z = y - ROWS/2 + 0.5).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import List, Tuple, Dict, Any

COLS = 20
ROWS = 14

# Existing warehouse shelves preserved from simulation/main.py
DEFAULT_SHELVES: List[Tuple[int, int]] = [
    (4, 3), (5, 3), (6, 3),
    (4, 4), (5, 4), (6, 4),
    (12, 3), (13, 3), (14, 3),
    (12, 4), (13, 4), (14, 4),
    (4, 9), (5, 9), (6, 9),
    (12, 9), (13, 9), (14, 9),
]

# Non-blocking industrial zones for 3D digital twin context
WORKSTATIONS: List[Dict[str, Any]] = [
    {"id": "WS-1", "name": "Packing Bay North", "x": 9, "y": 1, "w": 2, "h": 1},
    {"id": "WS-2", "name": "QC Inspection", "x": 9, "y": 12, "w": 2, "h": 1},
]

LOADING_ZONES: List[Dict[str, Any]] = [
    {"id": "LZ-A", "name": "Inbound Dock West", "x": 0, "y": 1, "w": 2, "h": 2},
    {"id": "LZ-B", "name": "Outbound Dock East", "x": 18, "y": 1, "w": 2, "h": 2},
    {"id": "LZ-C", "name": "Dispatch West", "x": 0, "y": 11, "w": 2, "h": 2},
    {"id": "LZ-D", "name": "Dispatch East", "x": 18, "y": 11, "w": 2, "h": 2},
]

RESTRICTED_ZONES: List[Dict[str, Any]] = [
    {"id": "RZ-1", "name": "West Cross Junction", "x": 3, "y": 6},
    {"id": "RZ-2", "name": "Central Corridor", "x": 9, "y": 6},
    {"id": "RZ-3", "name": "Central Merge", "x": 10, "y": 6},
    {"id": "RZ-4", "name": "East Cross Junction", "x": 16, "y": 6},
]

# Existing 3 AGV routes preserved from simulation/main.py + 2 routes for 4-5 AGV mode
DEFAULT_ROUTES: List[List[Tuple[int, int]]] = [
    [(1, 1), (2, 1), (3, 1), (3, 2), (3, 5),
     (3, 6), (3, 7), (3, 8), (3, 10), (3, 11),
     (2, 11), (1, 11)],

    [(18, 11), (17, 11), (16, 11), (16, 10),
     (16, 8), (16, 7), (16, 6), (16, 5),
     (16, 2), (17, 2), (18, 2)],

    [(1, 6), (2, 6), (3, 6), (7, 6), (8, 6),
     (9, 6), (10, 6), (11, 6), (15, 6),
     (17, 6), (18, 6)],

    [(8, 1), (8, 3), (8, 6), (8, 8), (8, 11),
     (11, 11), (11, 8), (11, 6), (11, 3), (11, 1)],

    [(1, 12), (3, 12), (7, 12), (10, 12), (15, 12),
     (16, 12), (16, 8), (15, 6), (10, 6), (7, 6),
     (3, 6), (3, 10)],
]

AGV_COLORS: List[Dict[str, Any]] = [
    {"rgb": (60, 160, 255), "hex": "#00e5ff", "name": "Cyan Blue"},     # A1
    {"rgb": (60, 210, 130), "hex": "#3b82f6", "name": "Electric Blue"}, # A2
    {"rgb": (255, 165, 60), "hex": "#f97316", "name": "Amber Orange"},  # A3
    {"rgb": (168, 85, 247), "hex": "#a855f7", "name": "Neon Purple"},   # A4
    {"rgb": (20, 184, 166), "hex": "#14b8a6", "name": "Teal Mint"},     # A5
]


def _shortest_angle_delta(current: float, target: float) -> float:
    delta = (target - current + math.pi) % (2.0 * math.pi) - math.pi
    return delta


@dataclass
class AGV:
    """Autonomous Guided Vehicle kinematic state on a cyclic waypoint route.

    `speed` is the physical speed in grid cells per second (constant along all
    segments, including the closing segment back to route[0]).
    """

    name: str
    route: List[Tuple[int, int]]
    color: Tuple[int, int, int]
    speed: float
    hex_color: str = "#00e5ff"
    segment: int = 0
    progress: float = 0.0
    paused: bool = False
    heading: float = 0.0
    status: str = "normal"  # normal | potential | collision
    collision_class: int = 0
    destination: Tuple[int, int] = field(init=False)

    def __post_init__(self) -> None:
        if not self.route:
            raise ValueError(f"AGV {self.name} route must not be empty")
        self.segment = self.segment % len(self.route)
        self.destination = self.route[-1]
        self.heading = self.target_heading()

    def segment_length(self, seg: int) -> float:
        """Euclidean length of route segment `seg` (min 1e-6 to avoid division by zero)."""
        a = self.route[seg % len(self.route)]
        b = self.route[(seg + 1) % len(self.route)]
        return max(1e-6, math.hypot(b[0] - a[0], b[1] - a[1]))

    def target_heading(self) -> float:
        start = self.route[self.segment]
        end = self.route[(self.segment + 1) % len(self.route)]
        dx = end[0] - start[0]
        dy = end[1] - start[1]
        if dx == 0 and dy == 0:
            return self.heading
        return math.atan2(dy, dx)

    def update(self, dt: float) -> None:
        if self.paused or dt <= 0:
            return

        # Constant physical speed (grid cells / second): progress along a segment
        # advances at speed / segment_length. (v1 advanced progress at `speed`
        # per second regardless of segment length, so AGVs moved up to 17x
        # faster on long segments, e.g. the route wrap-around segment.)
        remaining = self.speed * dt
        n = len(self.route)
        guard = 0
        while remaining > 0 and guard < 4 * n:
            guard += 1
            seg_len = self.segment_length(self.segment)
            dist_left = (1.0 - self.progress) * seg_len
            if remaining < dist_left:
                self.progress += remaining / seg_len
                remaining = 0.0
            else:
                remaining -= dist_left
                self.progress = 0.0
                self.segment = (self.segment + 1) % n

        # Smooth heading interpolation for realistic turning in 3D
        target = self.target_heading()
        delta = _shortest_angle_delta(self.heading, target)
        turn_rate = min(1.0, dt * 10.0)
        self.heading += delta * turn_rate

    def grid_position(self) -> Tuple[float, float]:
        """Continuous position in grid coordinates (x in [0..COLS), y in [0..ROWS))."""
        start = self.route[self.segment]
        end = self.route[(self.segment + 1) % len(self.route)]
        x = start[0] + (end[0] - start[0]) * self.progress
        y = start[1] + (end[1] - start[1]) * self.progress
        return (x, y)

    def position_at(self, t_ahead: float) -> Tuple[float, float, int, float]:
        """Predict exact (x, y, segment, progress) at t_ahead seconds in the future."""
        if self.paused or t_ahead <= 0:
            x, y = self.grid_position()
            return (x, y, self.segment, self.progress)

        n = len(self.route)
        seg = self.segment
        prog = self.progress
        remaining = self.speed * t_ahead
        guard = 0
        while remaining > 0 and guard < 4 * n + int(remaining) + 4:
            guard += 1
            seg_len = self.segment_length(seg)
            dist_left = (1.0 - prog) * seg_len
            if remaining < dist_left:
                prog += remaining / seg_len
                remaining = 0.0
            else:
                remaining -= dist_left
                prog = 0.0
                seg = (seg + 1) % n
        start = self.route[seg]
        end = self.route[(seg + 1) % n]
        x = start[0] + (end[0] - start[0]) * prog
        y = start[1] + (end[1] - start[1]) * prog
        return (x, y, seg, prog)

    def velocity_at(self, t_ahead: float = 0.0) -> Tuple[float, float]:
        """Instantaneous velocity in grid units/sec at t_ahead seconds."""
        if self.paused:
            return (0.0, 0.0)
        _, _, seg, _ = self.position_at(t_ahead)
        start = self.route[seg]
        end = self.route[(seg + 1) % len(self.route)]
        seg_len = self.segment_length(seg)
        return (
            (end[0] - start[0]) / seg_len * self.speed,
            (end[1] - start[1]) / seg_len * self.speed,
        )

    def physical_speed(self) -> float:
        """Euclidean speed in grid cells/sec along the current segment."""
        vx, vy = self.velocity_at(0.0)
        return math.hypot(vx, vy)

    def current_node(self) -> Tuple[int, int]:
        return self.route[self.segment]

    def next_node(self) -> Tuple[int, int]:
        return self.route[(self.segment + 1) % len(self.route)]

    def upcoming_nodes(self, horizon_sec: float = 3.5) -> List[Tuple[Tuple[int, int], float]]:
        """Return [(node, arrival_time_sec), ...] reachable within horizon_sec."""
        if self.paused or self.speed <= 0:
            return [(self.current_node(), 0.0)]

        results: List[Tuple[Tuple[int, int], float]] = []
        n = len(self.route)
        # Time to finish current segment
        t = (1.0 - self.progress) * self.segment_length(self.segment) / self.speed
        seg_idx = (self.segment + 1) % n
        while t <= horizon_sec and len(results) < n + 1:
            results.append((self.route[seg_idx], t))
            t += self.segment_length(seg_idx) / self.speed
            seg_idx = (seg_idx + 1) % n
        return results

    def position(self, cell_size: int = 40) -> Tuple[int, int]:
        """Pygame pixel coordinates matching original simulation/main.py."""
        x, y = self.grid_position()
        return (
            int(x * cell_size + cell_size / 2),
            int(y * cell_size + cell_size / 2),
        )

    def to_dict(self) -> Dict[str, Any]:
        gx, gy = self.grid_position()
        vx, vy = self.velocity_at(0.0)
        return {
            "id": self.name,
            "name": self.name,
            "x": round(gx, 4),
            "y": round(gy, 4),
            "vx": round(vx, 4),
            "vy": round(vy, 4),
            "speed": round(self.speed, 3),
            "physical_speed": round(self.physical_speed(), 3),
            "heading": round(self.heading, 4),
            "segment": self.segment,
            "progress": round(self.progress, 4),
            "paused": self.paused,
            "status": self.status,
            "collision_class": self.collision_class,
            "color": self.hex_color,
            "route": [[pt[0], pt[1]] for pt in self.route],
            "current_node": list(self.current_node()),
            "next_node": list(self.next_node()),
            "start_node": list(self.route[0]),
            "destination": list(self.destination),
        }

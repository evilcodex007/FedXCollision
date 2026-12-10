"""End-to-end without hardware: the real sketch logic (compiled for the PC)
runs on a pseudo-terminal, the real serial service opens it with pyserial,
and the real Flask API is queried. Simulated sensor distances.
Skipped on Windows (no pty) or without a C++ compiler."""
import os

import pytest

from tests.fake_arduino import PtyArduino, wait_for
from tests.firmware_host.build import build_harness

BIN = build_harness()
pytestmark = pytest.mark.skipif(BIN is None or os.name == "nt", reason="needs a pty and g++/clang++")


@pytest.fixture
def board():
    b = PtyArduino(BIN)
    yield b
    b.close()


@pytest.fixture
def client():
    from backend.app import app, arduino_bridge
    yield app.test_client()
    arduino_bridge.disconnect()
    arduino_bridge.set_mode("sensor")


def live(client, pred, timeout=8):
    def check():
        st = client.get("/api/hardware/status").get_json()
        return st if st["link"] == "live" and st["reading"] and pred(st) else None
    return wait_for(check, timeout=timeout)


def test_full_round_trip(board, client):
    r = client.post("/api/hardware/connect", json={"port": board.port})
    assert r.status_code == 200 and r.get_json()["connected"]
    # harness boots in ~2 s like the Uno
    st = live(client, lambda s: s["reading"]["distance_cm"] and abs(s["reading"]["distance_cm"] - 50) < 1 and s["last_ack"] == "AUTO")
    assert st, client.get("/api/hardware/status").get_json()
    assert st["firmware"] == "fedx" and st["reading"]["output_status"] == "SAFE" and st["last_ack"] == "AUTO"

    board.set_distance_cm(20)
    st = live(client, lambda s: s["reading"]["output_status"] == "WARNING")
    assert st and st["reading"]["buzzer"] == "INTERMITTENT" and st["reading"]["leds"]["yellow"]

    board.set_distance_cm(10)
    assert live(client, lambda s: s["reading"]["output_status"] == "DANGER" and s["reading"]["buzzer"] == "CONTINUOUS")

    # backend command overrides a SAFE sensor (worst-of)
    board.set_distance_cm(60)
    assert client.post("/api/hardware/mode", json={"mode": "manual", "level": "DANGER"}).status_code == 200
    st = live(client, lambda s: s["reading"]["sensor_status"] == "SAFE" and s["reading"]["output_status"] == "DANGER")
    assert st and st["reading"]["host_level"] == "DANGER" and st["last_ack"] == "DANGER"

    # back to sensor only
    client.post("/api/hardware/test", json={"state": "AUTO"})
    assert live(client, lambda s: s["reading"]["output_status"] == "SAFE" and s["reading"]["host_level"] == "NONE")

    # sensor timeout
    board.set_distance_cm(None)
    st = live(client, lambda s: s["sensor_error"])
    assert st["reading"]["output_status"] == "ERROR" and not st["reading"]["leds"]["red"]
    assert st["last_arduino_error"] == "SENSOR_TIMEOUT"

    rd = client.get("/api/hardware/readings?limit=50").get_json()
    assert rd["source"] == "arduino_ultrasonic" and len(rd["readings"]) > 5

    st = client.post("/api/hardware/disconnect").get_json()
    assert st["connected"] is False and st["reading"] is None and st["link"] == "offline"


def test_simulation_mode_mirrors_rule_level(board, client):
    client.post("/api/hardware/connect", json={"port": board.port})
    assert live(client, lambda s: True)
    client.post("/api/simulation/control", json={"scenario_id": "cross", "agv_count": 2})
    client.post("/api/hardware/mode", json={"mode": "simulation"})
    sim = client.get("/api/simulation/state").get_json()["hardware_warning_level"]
    st = client.get("/api/hardware/status").get_json()
    assert st["control_mode"] == "simulation" and st["command"] == st["simulation_level"]
    assert live(client, lambda s: s["last_ack"] == s["simulation_level"]) is not None
    client.post("/api/simulation/control", json={"scenario_id": "normal", "agv_count": 3})
    assert sim in ("SAFE", "WARNING", "DANGER")


def test_api_validation(client):
    assert client.post("/api/hardware/connect", json={}).status_code == 400
    assert client.post("/api/hardware/mode", json={"mode": "turbo"}).status_code == 400
    assert client.post("/api/hardware/mode", json={"mode": "manual", "level": "LOUD"}).status_code == 400
    assert client.post("/api/hardware/command", json={"command": "PING"}).status_code == 409  # not connected
    assert client.post("/api/hardware/command", json={"command": "REBOOT"}).status_code == 400
    st = client.get("/api/hardware/status").get_json()
    assert st["link"] == "offline" and st["reading"] is None and isinstance(st["available_ports"], list)
    assert "ports" in client.get("/api/hardware/ports").get_json()
    assert client.get("/api/hardware/readings").get_json()["readings"] == []

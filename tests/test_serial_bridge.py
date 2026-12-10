"""Serial service tests. All use a FAKE serial port or a pseudo-terminal; none
of them touch a real Arduino."""
import time

import pytest

from hardware import serial_bridge as sb
from hardware.serial_bridge import ArduinoBridge, map_collision_state, parse_line
from tests.fake_arduino import FakeSerial, wait_for


def test_mapping():
    assert map_collision_state({"alerts": []}) == "SAFE"
    assert map_collision_state({"alerts": [{"severity": "potential"}]}) == "WARNING"
    assert map_collision_state({"alerts": [{"severity": "potential"}, {"severity": "collision"}]}) == "DANGER"


# ---------------- parser ----------------
def test_parse_valid_data():
    m = parse_line("DATA,12,23.4,WARNING,DANGER,DANGER,0011,CONTINUOUS\r")
    assert m["kind"] == "data" and m["seq"] == 12 and m["distance_cm"] == 23.4
    assert m["sensor_status"] == "WARNING" and m["output_status"] == "DANGER" and m["host_level"] == "DANGER"
    assert m["leds"] == {"green": False, "yellow": False, "red": True, "blue": True}
    assert m["buzzer"] == "CONTINUOUS" and m["sensor_error"] is False


def test_parse_timeout():
    m = parse_line("DATA,3,NA,TIMEOUT,ERROR,NONE,0001,OFF")
    assert m["kind"] == "data" and m["distance_cm"] is None and m["sensor_error"] is True


@pytest.mark.parametrize("line", [
    "", "DATA,1,20", "DATA,x,20.0,SAFE,SAFE,NONE,1001,OFF", "DATA,1,abc,SAFE,SAFE,NONE,1001,OFF",
    "DATA,1,-4,SAFE,SAFE,NONE,1001,OFF", "DATA,1,9999,SAFE,SAFE,NONE,1001,OFF",
    "DATA,1,20.0,MAYBE,SAFE,NONE,1001,OFF", "DATA,1,20.0,SAFE,SAFE,NONE,10x1,OFF",
    "DATA,1,20.0,SAFE,SAFE,NONE,1001,LOUD", "DATA,1,NA,SAFE,SAFE,NONE,1001,OFF",
    "DATA,1,20.0,TIMEOUT,ERROR,NONE,0001,OFF", "\x00\xff garbage", "x" * 500, "hello",
])
def test_parse_rejects_invalid(line):
    assert parse_line(line)["kind"] == "invalid"


def test_parse_other_kinds_and_legacy():
    assert parse_line("ACK,DANGER") == {"kind": "ack", "command": "DANGER"}
    assert parse_line("ERR,SENSOR_TIMEOUT")["code"] == "SENSOR_TIMEOUT"
    assert parse_line("ERR,BAD_CMD,EXPLODE")["detail"] == "EXPLODE"
    assert parse_line("INFO,HOST_TIMEOUT")["kind"] == "info"
    assert parse_line("BOOT,FEDX,1")["kind"] == "boot"
    assert parse_line("Distance: 23.45 cm") == {"kind": "legacy_distance", "distance_cm": 23.45}
    assert parse_line("DANGER")["kind"] == "legacy_status"
    assert parse_line("Sensor timeout")["kind"] == "legacy_timeout"
    assert parse_line("FedXCollision System Started")["kind"] == "banner"


# ---------------- bridge with a fake port ----------------
@pytest.fixture
def fake():
    holder = {}

    def factory(port, baud):
        holder["ser"] = FakeSerial(port, baud)
        return holder["ser"]

    b = ArduinoBridge(serial_factory=factory)
    yield b, holder
    b.shutdown()


def test_waiting_then_live_reading(fake):
    b, h = fake
    st = b.connect("COM7")
    assert st["connected"] and st["link"] == "waiting" and st["reading"] is None
    h["ser"].feed("FedXCollision System Started\r\nBOOT,FEDX,1\r\nDATA,1,23.4,WARNING,WARNING,NONE,0101,INTERMITTENT\r\n")
    st = wait_for(lambda: (s := b.status())["link"] == "live" and s)
    r = st["reading"]
    assert r["distance_cm"] == 23.4 and r["output_status"] == "WARNING" and r["source"] == "arduino_ultrasonic"
    assert r["lcd_expected"]["line1"].startswith("STATUS: WARNING") and r["lcd_expected"]["line2"].startswith("DIST: 23.4 cm")
    assert st["firmware"] == "fedx" and st["last_rx_line"].startswith("DATA,1") and st["last_rx_at"]
    assert b.readings()[-1]["distance_cm"] == 23.4


def test_commands_follow_mode_and_heartbeat(fake):
    b, h = fake
    b.connect("COM7")
    assert wait_for(lambda: "AUTO" in h["ser"].written)  # default: sensor only
    b.set_state("DANGER")
    assert wait_for(lambda: h["ser"].written[-1] == "DANGER")
    n = len(h["ser"].written)
    time.sleep(1.3)
    assert len(h["ser"].written) > n  # heartbeat re-send
    b.set_simulation_level("WARNING")
    b.set_mode("simulation")
    assert wait_for(lambda: h["ser"].written[-1] == "WARNING")
    b.set_state("AUTO")
    assert wait_for(lambda: h["ser"].written[-1] == "AUTO") and b.status()["control_mode"] == "sensor"
    with pytest.raises(ValueError):
        b.set_state("EXPLODE")
    with pytest.raises(ValueError):
        b.set_mode("manual", "LOUD")
    with pytest.raises(ValueError):
        b._write_locked("REBOOT")


def test_invalid_lines_counted_not_stored(fake):
    b, h = fake
    b.connect("COM7")
    h["ser"].feed("DATA,1,50.0,SAFE,SAFE,NONE,1001,OFF\nDATA,2,abc,SAFE,SAFE,NONE,1001,OFF\nnoise\n")
    st = wait_for(lambda: (s := b.status())["parse_errors"] == 2 and s)
    assert st["reading"]["seq"] == 1 and "unrecognised" in st["last_parse_error"]


def test_sensor_timeout_reported(fake):
    b, h = fake
    b.connect("COM7")
    h["ser"].feed("ERR,SENSOR_TIMEOUT\nDATA,9,NA,TIMEOUT,ERROR,NONE,0001,OFF\n")
    st = wait_for(lambda: (s := b.status())["reading"] and s)
    assert st["sensor_error"] is True and st["reading"]["distance_cm"] is None
    assert st["last_arduino_error"] == "SENSOR_TIMEOUT"
    assert st["reading"]["lcd_expected"]["line1"].startswith("SENSOR TIMEOUT")


def test_stale_reading_not_shown_as_live(fake, monkeypatch):
    monkeypatch.setattr(sb, "STALE_SEC", 0.3)
    b, h = fake
    b.connect("COM7")
    h["ser"].feed("DATA,1,40.0,SAFE,SAFE,NONE,1001,OFF\n")
    assert wait_for(lambda: b.status()["link"] == "live")
    time.sleep(0.5)
    st = b.status()
    assert st["link"] == "stale" and st["reading"] is None


def test_disconnect_clears_reading_and_sends_auto(fake):
    b, h = fake
    b.connect("COM7")
    h["ser"].feed("DATA,1,40.0,SAFE,SAFE,NONE,1001,OFF\n")
    assert wait_for(lambda: b.status()["reading"])
    b.set_state("DANGER")
    ser = h["ser"]
    st = b.disconnect()
    assert ser.written[-1] == "AUTO" and ser.closed
    assert st["connected"] is False and st["link"] == "offline" and st["reading"] is None
    assert b.readings() == []


def test_unplug_then_reconnect(fake, monkeypatch):
    monkeypatch.setattr(sb, "RECONNECT_SEC", 0.3)
    b, h = fake
    b.connect("COM7")
    first = h["ser"]
    first.feed("DATA,1,40.0,SAFE,SAFE,NONE,1001,OFF\n")
    assert wait_for(lambda: b.status()["reading"])
    first.fail_next_io = True
    st = wait_for(lambda: (s := b.status())["connected"] is False and s, timeout=3)
    assert "I/O failed" in st["last_error"] and st["reading"] is None
    assert wait_for(lambda: b.status()["connected"] and h["ser"] is not first, timeout=3)


def test_legacy_sketch_is_read_only(fake):
    b, h = fake
    b.connect("COM7")
    time.sleep(0.2)
    h["ser"].written.clear()
    h["ser"].feed("Distance: 12.30 cm\r\nDANGER\r\n")
    st = wait_for(lambda: (s := b.status())["reading"] and s)
    assert st["firmware"] == "legacy" and not st["firmware_supports_commands"]
    assert st["reading"]["distance_cm"] == 12.3 and st["reading"]["output_status"] == "DANGER"
    n = len(h["ser"].written)
    time.sleep(1.2)
    assert len(h["ser"].written) == n  # nothing sent to a sketch that cannot receive


def test_bad_port_reports_error_not_connected():
    b = ArduinoBridge()
    st = b.connect("COM_DOES_NOT_EXIST_99")
    assert st["connected"] is False and st["last_error"] and st["link"] == "offline"
    b.shutdown()


def test_loopback_port_opens():  # real pyserial, no hardware
    b = ArduinoBridge()
    st = b.connect("loop://")
    assert st["connected"]
    b.shutdown()
    assert not b.status()["connected"]

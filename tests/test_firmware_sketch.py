"""Runs the REAL FedXCollision_Arduino.ino logic, compiled for the PC against a
mocked Arduino core (tests/firmware_host). Simulated clock and echo pulses.
This checks the sketch's logic, not the physical board, wiring or LCD."""
import subprocess

import pytest

from tests.firmware_host.build import build_harness

US_PER_CM = 58.3  # duration = cm * 2 / 0.0343

BIN = build_harness()
pytestmark = pytest.mark.skipif(BIN is None, reason="needs g++/clang++ on Linux/macOS")


def run(script):
    out = subprocess.run([BIN], input=script, capture_output=True, text=True, timeout=30, check=True).stdout
    tx = [l[3:] for l in out.splitlines() if l.startswith("TX:")]
    states = [l for l in out.splitlines() if l.startswith("STATE")]
    return tx, states


def echo(cm):
    return f"echo {int(cm * US_PER_CM)}\n"


def test_boot_and_blue_led():
    tx, st = run("run 10\nstate\n")
    assert tx[0] == "FedXCollision System Started" and tx[1] == "BOOT,FEDX,1"
    assert st[0].split("leds=")[1][3] == "1"  # blue on


@pytest.mark.parametrize("cm,level,leds,buzzer", [
    (50, "SAFE", "1001", "OFF"),
    (31, "SAFE", "1001", "OFF"),
    (30, "WARNING", "0101", "INTERMITTENT"),
    (20, "WARNING", "0101", "INTERMITTENT"),
    (15.2, "WARNING", "0101", "INTERMITTENT"),
    (14.5, "DANGER", "0011", "CONTINUOUS"),
    (5, "DANGER", "0011", "CONTINUOUS"),
])
def test_thresholds_unchanged(cm, level, leds, buzzer):
    tx, st = run(echo(cm) + "run 450\nstate\n")
    data = [l for l in tx if l.startswith("DATA,")][-1].split(",")
    assert data[3] == level and data[4] == level and data[5] == "NONE" and data[6] == leds and data[7] == buzzer
    assert f"leds={leds}" in st[0] and f"STATUS: {level}" in st[0]


def test_warning_buzzer_is_intermittent_and_danger_continuous():
    script = echo(20) + "run 400\n" + "".join("run 50\nstate\n" for _ in range(20))
    _, st = run(script)
    tones = {s.split("tone=")[1].split()[0] for s in st}
    assert tones == {"0", "1000"}  # toggles on and off
    script = echo(8) + "run 400\n" + "".join("run 50\nstate\n" for _ in range(20))
    _, st = run(script)
    assert {s.split("tone=")[1].split()[0] for s in st} == {"2000"}


def test_sensor_timeout_turns_outputs_off_and_reports_error():
    tx, st = run(echo(8) + "run 400\necho 0\nrun 400\nstate\n")
    assert "ERR,SENSOR_TIMEOUT" in tx
    last = [l for l in tx if l.startswith("DATA,")][-1]
    assert last.split(",")[2:] == ["NA", "TIMEOUT", "ERROR", "NONE", "0001", "OFF"]
    assert "tone=0" in st[0] and "SENSOR TIMEOUT" in st[0] and "CHECK SENSOR" in st[0]
    tx, _ = run(echo(8) + "run 400\necho 0\nrun 400\n" + echo(50) + "run 400\n")
    assert "INFO,SENSOR_OK" in tx


def test_host_commands_worst_of_and_ack():
    tx, st = run(echo(50) + "run 400\nsend DANGER\nrun 20\nstate\n")
    assert "ACK,DANGER" in tx and "leds=0011" in st[0] and "tone=2000" in st[0] and "*|" in st[0]
    # host SAFE cannot hide a real obstacle
    tx, st = run(echo(8) + "run 400\nsend SAFE\nrun 300\nstate\n")
    assert "ACK,SAFE" in tx and "leds=0011" in st[0]
    # lower-case and CRLF are accepted
    tx, _ = run(echo(50) + "run 400\nsend warning\r\nrun 300\n")
    assert "ACK,WARNING" in tx
    assert [l for l in tx if l.startswith("DATA,")][-1].split(",")[4:6] == ["WARNING", "WARNING"]


def test_auto_returns_to_sensor():
    tx, st = run(echo(50) + "run 400\nsend DANGER\nrun 300\nsend AUTO\nrun 300\nstate\n")
    assert "ACK,AUTO" in tx and "leds=1001" in st[0]


def test_invalid_commands_change_nothing():
    tx, st = run(echo(50) + "run 400\nsend EXPLODE\nsend " + "X" * 60 + "\nsend \nrun 300\nstate\n")
    assert "ERR,BAD_CMD,EXPLODE" in tx and "ERR,LINE_TOO_LONG" in tx
    assert "leds=1001" in st[0] and not any(l.startswith("ACK") for l in tx)
    assert "*|" not in st[0]  # invalid input is not a heartbeat


def test_backend_silence_fails_safe_after_3s():
    tx, st = run(echo(50) + "run 400\nsend DANGER\nrun 2500\nstate\nrun 800\nstate\n")
    assert "leds=0011" in st[0]
    assert "INFO,HOST_TIMEOUT" in tx and "leds=1001" in st[1] and "*|" not in st[1]


def test_heartbeat_keeps_level():
    script = echo(50) + "run 400\n" + "send DANGER\nrun 1000\n" * 6 + "state\n"
    tx, st = run(script)
    assert "INFO,HOST_TIMEOUT" not in tx and "leds=0011" in st[0]


def test_timeout_with_backend_danger_still_warns():
    tx, st = run(echo(0) + "run 400\nsend DANGER\nrun 300\nstate\n")
    assert "leds=0011" in st[0] and "tone=2000" in st[0] and "SENSOR TIMEOUT" in st[0]
    last = [l for l in tx if l.startswith("DATA,")][-1].split(",")
    assert last[2:6] == ["NA", "TIMEOUT", "DANGER", "DANGER"]


def test_status_command_sends_data_immediately():
    tx, _ = run(echo(50) + "run 250\nsend STATUS\nrun 5\n")
    i = tx.index("ACK,STATUS")
    assert tx[i + 1].startswith("DATA,")


def test_lcd_matches_original_format():
    _, st = run(echo(23.4) + "run 400\nstate\n")
    assert "lcd0=|STATUS: WARNING |" in st[0] and "lcd1=|DIST: 23.4 cm   |" in st[0]

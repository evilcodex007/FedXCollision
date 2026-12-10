"""Two-way serial service for the FedXCollision Arduino Uno warning box.

Arduino -> PC (9600 baud, ASCII lines, see docs/HARDWARE_INTEGRATION.md):
    BOOT,FEDX,<protocol>
    DATA,<seq>,<dist_cm|NA>,<sensor>,<output>,<host>,<GYRB>,<buzzer>
    ACK,<cmd> | ERR,<code>[,<detail>] | INFO,<code>
  Lines from the older sketch (sketch_fedx007: "Distance: 23.45 cm", "SAFE",
  "Sensor timeout") are also understood, read-only, and flagged as legacy.

PC -> Arduino:
    SAFE | WARNING | DANGER | AUTO | PING | STATUS

Design
  * Off by default. A port is opened only by POST /api/hardware/connect or the
    FEDX_SERIAL_PORT setting. Ports can be listed (Windows: COM3, COM4, ...).
  * One background thread owns the port: it reads lines without blocking
    Flask, validates them, and keeps the latest state behind a lock.
  * "connected" means the port is open. "link" says whether the Arduino is
    actually talking: waiting (opened, no valid line yet; the Uno resets when
    the port opens), live (valid DATA within STALE_SEC), stale, or offline.
    The latest reading is only reported while the link is live, so the
    dashboard never shows an old distance as a live value.
  * Control modes decide what the PC sends (re-sent every HEARTBEAT_SEC):
      sensor     -> AUTO: the box uses only its own ultrasonic sensor (default)
      manual     -> the SAFE/WARNING/DANGER level chosen on the dashboard
      simulation -> the rule-based level of the simulated warehouse
    The Arduino always shows the worse of its sensor level and the PC level,
    and drops the PC level after 3 s of silence (fail-safe).
  * The ML models do not run on the Arduino and the ultrasonic distance is not
    an ML prediction. Readings are labelled source="arduino_ultrasonic".
"""

from __future__ import annotations

import logging
import re
import threading
import time
from collections import deque
from datetime import datetime, timezone
from typing import Any, Callable, Deque, Dict, List, Optional

log = logging.getLogger("fedx.hardware")

try:
    import serial  # pyserial
    import serial.tools.list_ports
    _PYSERIAL_OK = True
except ImportError:  # pragma: no cover - environment dependent
    serial = None  # type: ignore
    _PYSERIAL_OK = False

PROTOCOL_VERSION = 1
LEVELS = ("SAFE", "WARNING", "DANGER")
HOST_COMMANDS = ("SAFE", "WARNING", "DANGER", "AUTO", "PING", "STATUS")
CONTROL_MODES = ("sensor", "manual", "simulation")
SENSOR_STATES = ("SAFE", "WARNING", "DANGER", "TIMEOUT")
OUTPUT_STATES = ("SAFE", "WARNING", "DANGER", "ERROR")
HOST_STATES = ("NONE", "SAFE", "WARNING", "DANGER")
BUZZER_STATES = ("OFF", "INTERMITTENT", "CONTINUOUS")

HEARTBEAT_SEC = 1.0     # PC re-sends its command this often (Arduino times out after 3 s)
RECONNECT_SEC = 3.0     # retry interval after the port drops (cable unplugged)
STALE_SEC = 2.5         # no valid DATA line for this long -> reading is not live
MAX_LINE = 160          # longer lines are discarded as noise
MAX_DISTANCE_CM = 600.0 # 30 ms echo timeout is ~515 cm; anything larger is corrupt

# Same thresholds as the sketch (used only to label legacy-sketch readings).
SAFE_ABOVE_CM = 30.0
DANGER_BELOW_CM = 15.0

_SAFE_TEXT = re.compile(r"[^\x20-\x7e]")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _clean(text: str, limit: int = MAX_LINE) -> str:
    return _SAFE_TEXT.sub("?", text)[:limit]


def level_from_distance(cm: float) -> str:
    if cm > SAFE_ABOVE_CM:
        return "SAFE"
    if cm >= DANGER_BELOW_CM:
        return "WARNING"
    return "DANGER"


def map_collision_state(collision_state: Dict[str, Any]) -> str:
    """Rule-based simulated-warehouse state -> SAFE / WARNING / DANGER.

    Uses the simulation's rule-based detector, not the ML prediction, so a model
    error cannot silence the physical warning when simulation mode is chosen.
    """
    alerts = collision_state.get("alerts", []) if collision_state else []
    if any(a.get("severity") == "collision" for a in alerts):
        return "DANGER"
    if any(a.get("severity") == "potential" for a in alerts):
        return "WARNING"
    return "SAFE"


def parse_line(raw: str) -> Dict[str, Any]:
    """Parse and validate one line from the Arduino. Never raises.

    Returns a dict with "kind" in: data, ack, error, info, boot,
    legacy_distance, legacy_status, legacy_timeout, banner, invalid.
    """
    line = raw.strip()
    if not line:
        return {"kind": "invalid", "reason": "empty line"}
    if len(line) > MAX_LINE:
        return {"kind": "invalid", "reason": "line too long"}
    if _SAFE_TEXT.search(line):
        return {"kind": "invalid", "reason": "non-ASCII or control characters (wrong baud rate?)"}

    parts = line.split(",")
    head = parts[0]
    if head == "DATA":
        if len(parts) != 8:
            return {"kind": "invalid", "reason": f"DATA needs 8 fields, got {len(parts)}"}
        _, seq_s, dist_s, sensor, output, host, leds, buzzer = parts
        if not seq_s.isdigit():
            return {"kind": "invalid", "reason": "bad sequence number"}
        if sensor not in SENSOR_STATES or output not in OUTPUT_STATES or host not in HOST_STATES:
            return {"kind": "invalid", "reason": "unknown status word"}
        if not re.fullmatch(r"[01]{4}", leds) or buzzer not in BUZZER_STATES:
            return {"kind": "invalid", "reason": "bad LED or buzzer field"}
        if dist_s == "NA":
            if sensor != "TIMEOUT":
                return {"kind": "invalid", "reason": "distance NA without TIMEOUT"}
            distance = None
        else:
            try:
                distance = float(dist_s)
            except ValueError:
                return {"kind": "invalid", "reason": "distance is not a number"}
            if not (0.0 <= distance <= MAX_DISTANCE_CM) or sensor == "TIMEOUT":
                return {"kind": "invalid", "reason": "distance out of range"}
        return {
            "kind": "data",
            "seq": int(seq_s),
            "distance_cm": distance,
            "sensor_status": sensor,
            "output_status": output,
            "host_level": host,
            "leds": {"green": leds[0] == "1", "yellow": leds[1] == "1", "red": leds[2] == "1", "blue": leds[3] == "1"},
            "buzzer": buzzer,
            "sensor_error": sensor == "TIMEOUT",
        }
    if head == "ACK" and len(parts) == 2 and parts[1] in HOST_COMMANDS:
        return {"kind": "ack", "command": parts[1]}
    if head == "ERR" and len(parts) >= 2:
        return {"kind": "error", "code": parts[1], "detail": ",".join(parts[2:])}
    if head == "INFO" and len(parts) >= 2:
        return {"kind": "info", "code": parts[1]}
    if head == "BOOT" and len(parts) == 3 and parts[1] == "FEDX":
        return {"kind": "boot", "protocol": parts[2]}

    # ---- older sketch (sketch_fedx007.ino) ----
    m = re.fullmatch(r"Distance:\s*(-?\d+(?:\.\d+)?)\s*cm", line)
    if m:
        d = float(m.group(1))
        if 0.0 <= d <= MAX_DISTANCE_CM:
            return {"kind": "legacy_distance", "distance_cm": d}
        return {"kind": "invalid", "reason": "distance out of range"}
    if line in LEVELS:
        return {"kind": "legacy_status", "status": line}
    if line == "Sensor timeout":
        return {"kind": "legacy_timeout"}
    if line == "FedXCollision System Started":
        return {"kind": "banner"}
    return {"kind": "invalid", "reason": "unrecognised line"}


def expected_lcd(reading: Dict[str, Any], host_link: bool) -> Dict[str, str]:
    """LCD text the sketch writes for this reading (derived, the LCD cannot be read back)."""
    out = reading.get("output_status")
    if reading.get("sensor_error") and out == "ERROR":
        l0, l1 = "SENSOR TIMEOUT", "CHECK SENSOR"
    else:
        l0 = f"STATUS: {out}"
        l1 = "SENSOR TIMEOUT" if reading.get("sensor_error") else f"DIST: {reading.get('distance_cm'):.1f} cm"
    l0 = l0.ljust(16)[:16]
    l0 = l0[:15] + ("*" if host_link else " ")
    return {"line1": l0, "line2": l1.ljust(16)[:16]}


class ArduinoBridge:
    def __init__(self, baud: int = 9600, serial_factory: Optional[Callable[..., Any]] = None, **_: Any) -> None:
        self.baud = baud
        self._factory = serial_factory
        self._ser = None
        self._port: Optional[str] = None
        self._lock = threading.RLock()
        self._want_connected = False
        self._last_open_try = 0.0
        self._opened_at: Optional[float] = None
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._rxbuf = b""
        # control
        self._mode = "sensor"
        self._manual_level = "SAFE"
        self._sim_level = "SAFE"
        self._last_sent: Optional[str] = None
        self._last_sent_at = 0.0
        self._last_sent_iso: Optional[str] = None
        self._sent_count = 0
        self._last_error: Optional[str] = None
        self._reset_rx_state()

    # ---------------- public API ----------------
    @staticmethod
    def list_ports() -> List[Dict[str, str]]:
        if not _PYSERIAL_OK:
            return []
        out = []
        for p in serial.tools.list_ports.comports():
            desc = p.description or ""
            out.append({
                "device": p.device,
                "description": desc,
                "hwid": p.hwid or "",
                "likely_arduino": bool(re.search(r"arduino|ch340|usb-serial|usb serial|wch", f"{desc} {p.hwid or ''}", re.I)
                                       or getattr(p, "vid", None) in (0x2341, 0x2A03, 0x1A86)),
            })
        return out

    def connect(self, port: str, baud: Optional[int] = None) -> Dict[str, Any]:
        if self._factory is None and not _PYSERIAL_OK:
            raise RuntimeError("pyserial is not installed (pip install pyserial)")
        if not port or not isinstance(port, str) or len(port) > 200:
            raise ValueError("port is required, e.g. COM3")
        with self._lock:
            self._close_locked()
            if baud:
                self.baud = int(baud)
            self._port = port.strip()
            self._want_connected = True
            self._reset_rx_state()
            self._open_locked()
            self._ensure_thread()
        return self.status()

    def disconnect(self) -> Dict[str, Any]:
        with self._lock:
            self._want_connected = False
            if self._ser is not None:
                try:
                    self._write_locked("AUTO")  # hand control back to the sensor immediately
                except Exception:
                    pass
            self._close_locked()
            self._reset_rx_state()
            self._mode = "sensor"  # a later connect starts in the safe default
        return self.status()

    def set_mode(self, mode: str, level: Optional[str] = None) -> Dict[str, Any]:
        mode = str(mode).lower().strip()
        if mode not in CONTROL_MODES:
            raise ValueError(f"Invalid mode '{mode}'. Use one of {', '.join(CONTROL_MODES)}")
        if mode == "manual":
            lvl = str(level or "").upper().strip()
            if lvl not in LEVELS:
                raise ValueError("manual mode needs level SAFE, WARNING or DANGER")
            with self._lock:
                self._manual_level = lvl
        with self._lock:
            self._mode = mode
        return self.status()

    def set_state(self, state: str) -> Dict[str, Any]:
        """Dashboard test buttons: SAFE/WARNING/DANGER -> manual mode, AUTO -> sensor mode."""
        state = str(state).upper().strip()
        if state == "AUTO":
            return self.set_mode("sensor")
        if state not in LEVELS:
            raise ValueError(f"Invalid state '{state}'. Use SAFE, WARNING, DANGER or AUTO")
        return self.set_mode("manual", state)

    def set_simulation_level(self, level: str) -> None:
        if level in LEVELS:
            with self._lock:
                self._sim_level = level

    def send_command(self, command: str) -> Dict[str, Any]:
        """One-off PING or STATUS request (levels go through set_mode)."""
        command = str(command).upper().strip()
        if command not in ("PING", "STATUS"):
            raise ValueError("command must be PING or STATUS")
        with self._lock:
            if self._ser is None:
                raise RuntimeError("Arduino is not connected")
            self._write_locked(command)
        return self.status()

    def readings(self, limit: int = 120) -> List[Dict[str, Any]]:
        with self._lock:
            if self._link_state_locked() not in ("live", "stale"):
                return []
            return list(self._history)[-limit:]

    def status(self) -> Dict[str, Any]:
        with self._lock:
            link = self._link_state_locked()
            now = time.monotonic()
            reading = None
            if link == "live" and self._reading is not None:
                reading = dict(self._reading)
                reading["age_s"] = round(now - self._last_data_mono, 2)
                if self._firmware == "fedx":
                    reading["lcd_expected"] = expected_lcd(reading, reading.get("host_level") != "NONE" or self._host_link_active_locked())
            return {
                "pyserial_available": _PYSERIAL_OK or self._factory is not None,
                "protocol_version": PROTOCOL_VERSION,
                "connected": self._ser is not None,
                "port": self._port,
                "baud": self.baud,
                "link": link,
                "firmware": self._firmware,
                "firmware_supports_commands": self._firmware == "fedx",
                "reading": reading,
                "sensor_error": (reading or {}).get("sensor_error") if reading else None,
                "control_mode": self._mode,
                "manual_level": self._manual_level,
                "simulation_level": self._sim_level,
                "command": self._command_locked(),
                "desired_state": self._command_locked(),  # kept for older frontends
                "last_sent": self._last_sent,
                "last_sent_at": self._last_sent_iso,
                "sent_count": self._sent_count,
                "last_ack": self._last_ack,
                "last_rx_line": self._last_rx_line,
                "last_rx_at": self._last_rx_iso,
                "seconds_since_rx": None if self._last_rx_mono is None else round(now - self._last_rx_mono, 2),
                "rx_lines": self._rx_lines,
                "parse_errors": self._parse_errors,
                "last_parse_error": self._last_parse_error,
                "arduino_errors": self._arduino_errors,
                "last_arduino_error": self._last_arduino_error,
                "last_error": self._last_error,
                "recent_lines": list(self._recent),
                "note": "Live values come from the Arduino ultrasonic sensor. They are not ML predictions; the ML models do not run on the Arduino.",
            }

    def shutdown(self) -> None:
        self.disconnect()
        self._stop.set()
        t = self._thread
        if t is not None and t.is_alive() and t is not threading.current_thread():
            t.join(timeout=2)

    # ---------------- internals ----------------
    def _reset_rx_state(self) -> None:
        self._rxbuf = b""
        self._firmware: Optional[str] = None
        self._reading: Optional[Dict[str, Any]] = None
        self._legacy_distance: Optional[float] = None
        self._last_data_mono = 0.0
        self._last_rx_mono: Optional[float] = None
        self._last_rx_iso: Optional[str] = None
        self._last_rx_line: Optional[str] = None
        self._last_ack: Optional[str] = None
        self._last_ack_mono = 0.0
        self._rx_lines = 0
        self._parse_errors = 0
        self._last_parse_error: Optional[str] = None
        self._arduino_errors = 0
        self._last_arduino_error: Optional[str] = None
        self._recent: Deque[Dict[str, str]] = deque(maxlen=20)
        self._history: Deque[Dict[str, Any]] = deque(maxlen=300)

    def _command_locked(self) -> str:
        if self._mode == "manual":
            return self._manual_level
        if self._mode == "simulation":
            return self._sim_level
        return "AUTO"

    def _host_link_active_locked(self) -> bool:
        return self._last_ack is not None and time.monotonic() - self._last_ack_mono < 3.0

    def _link_state_locked(self) -> str:
        if self._ser is None:
            return "offline"
        if self._last_data_mono == 0.0:
            return "waiting"
        return "live" if time.monotonic() - self._last_data_mono <= STALE_SEC else "stale"

    def _ensure_thread(self) -> None:
        if self._thread is None or not self._thread.is_alive():
            self._stop.clear()
            self._thread = threading.Thread(target=self._loop, name="arduino-serial", daemon=True)
            self._thread.start()

    def _open_locked(self) -> None:
        self._last_open_try = time.monotonic()
        try:
            if self._factory is not None:
                self._ser = self._factory(self._port, self.baud)
            else:
                self._ser = serial.serial_for_url(self._port, baudrate=self.baud, timeout=0, write_timeout=0.5)
            self._opened_at = time.monotonic()
            self._last_error = None
            self._last_sent = None  # send the current command as soon as possible
            log.info("Arduino serial opened on %s @ %d", self._port, self.baud)
        except Exception as exc:  # SerialException, PermissionError (port busy: Serial Monitor open)
            self._ser = None
            msg = str(exc)
            if "denied" in msg.lower() or "busy" in msg.lower():
                msg += " (is the Arduino IDE Serial Monitor or another program using this port?)"
            self._last_error = f"open failed: {msg}"
            log.warning("Arduino serial: %s", self._last_error)

    def _close_locked(self) -> None:
        if self._ser is not None:
            try:
                self._ser.close()
            except Exception:
                pass
        self._ser = None
        self._opened_at = None

    def _write_locked(self, cmd: str) -> None:
        if cmd not in HOST_COMMANDS:
            raise ValueError(f"refusing to send invalid command {cmd!r}")
        self._ser.write((cmd + "\n").encode("ascii"))
        self._ser.flush()
        self._last_sent = cmd
        self._last_sent_at = time.monotonic()
        self._last_sent_iso = _now_iso()
        self._sent_count += 1
        self._recent.append({"dir": "tx", "line": cmd, "at": self._last_sent_iso})

    def _read_locked(self) -> None:
        waiting = self._ser.in_waiting
        if not waiting:
            return
        self._rxbuf += self._ser.read(waiting)
        while b"\n" in self._rxbuf:
            raw, self._rxbuf = self._rxbuf.split(b"\n", 1)
            self._handle_line_locked(raw.decode("ascii", errors="replace"))
        if len(self._rxbuf) > 4 * MAX_LINE:  # no newline at all: wrong baud rate or noise
            self._rxbuf = b""
            self._parse_errors += 1
            self._last_parse_error = "discarded data without line endings (check baud rate)"

    def _handle_line_locked(self, text: str) -> None:
        text = text.strip("\r\n")
        if not text.strip():
            return
        now_iso = _now_iso()
        self._rx_lines += 1
        self._last_rx_mono = time.monotonic()
        self._last_rx_iso = now_iso
        self._last_rx_line = _clean(text)
        self._recent.append({"dir": "rx", "line": self._last_rx_line, "at": now_iso})
        msg = parse_line(text)
        kind = msg["kind"]
        if kind == "invalid":
            self._parse_errors += 1
            self._last_parse_error = f"{msg['reason']}: {self._last_rx_line[:60]}"
            return
        if kind == "data":
            self._firmware = "fedx"
            msg.pop("kind")
            self._store_reading_locked({**msg, "received_at": now_iso, "source": "arduino_ultrasonic", "firmware": "fedx"})
        elif kind == "ack":
            self._firmware = "fedx"
            self._last_ack = msg["command"]
            self._last_ack_mono = time.monotonic()
        elif kind == "error":
            self._arduino_errors += 1
            self._last_arduino_error = _clean(f"{msg['code']} {msg['detail']}".strip(), 80)
        elif kind == "boot":
            self._firmware = "fedx"
            self._last_sent = None  # board just reset: re-send the command now
        elif kind == "legacy_distance":
            self._firmware = self._firmware or "legacy"
            self._legacy_distance = msg["distance_cm"]
        elif kind == "legacy_status" and self._firmware == "legacy" and self._legacy_distance is not None:
            st = msg["status"]
            self._store_reading_locked({
                "seq": None, "distance_cm": self._legacy_distance, "sensor_status": st, "output_status": st,
                "host_level": "NONE", "leds": None, "buzzer": None, "sensor_error": False,
                "received_at": now_iso, "source": "arduino_ultrasonic", "firmware": "legacy",
            })
            self._legacy_distance = None
        elif kind == "legacy_timeout":
            self._firmware = self._firmware or "legacy"
            self._store_reading_locked({
                "seq": None, "distance_cm": None, "sensor_status": "TIMEOUT", "output_status": "ERROR",
                "host_level": "NONE", "leds": None, "buzzer": None, "sensor_error": True,
                "received_at": now_iso, "source": "arduino_ultrasonic", "firmware": "legacy",
            })

    def _store_reading_locked(self, reading: Dict[str, Any]) -> None:
        self._reading = reading
        self._last_data_mono = time.monotonic()
        self._history.append({
            "at": reading["received_at"],
            "distance_cm": reading["distance_cm"],
            "output_status": reading["output_status"],
            "sensor_error": reading["sensor_error"],
        })

    def _loop(self) -> None:
        while not self._stop.is_set():
            time.sleep(0.05)
            with self._lock:
                if not self._want_connected:
                    continue
                if self._ser is None:
                    if time.monotonic() - self._last_open_try >= RECONNECT_SEC:
                        self._reset_rx_state()
                        self._open_locked()
                    continue
                try:
                    self._read_locked()
                    if self._firmware != "legacy":  # the old sketch cannot receive commands
                        cmd = self._command_locked()
                        if cmd != self._last_sent or time.monotonic() - self._last_sent_at >= HEARTBEAT_SEC:
                            self._write_locked(cmd)
                except Exception as exc:  # unplugged cable, write timeout, driver error
                    self._last_error = f"serial I/O failed: {exc}"
                    log.warning("Arduino serial: %s (will retry every %.0f s)", self._last_error, RECONNECT_SEC)
                    self._close_locked()
                    self._reading = None
                    self._last_data_mono = 0.0


bridge = ArduinoBridge()

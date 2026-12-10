# FedXCollision: Arduino hardware integration

This document explains how the physical Arduino Uno prototype is connected to the FedXCollision backend and dashboard: wiring, sketch, serial protocol, data flow, safety behaviour, and the checks you still have to do on the real board.

> **Verification status.** The sketch logic, the Python serial service and the dashboard were tested in software only: the sketch was compiled for a PC against a mocked Arduino core and driven through a pseudo serial port (see `docs/TEST_REPORT.md`). The sketch has **not** been compiled with the Arduino toolchain or run on your Uno yet. Use the checklist in section 9.

## 1. Hardware

| Component | Arduino Uno pin | Notes |
|---|---|---|
| HC-SR04 TRIG | D9 | |
| HC-SR04 ECHO | D10 | |
| HC-SR04 VCC / GND | 5V / GND | |
| Green LED | D2 | through its own resistor (220–330 Ω) to the LED anode, cathode to GND |
| Yellow LED | D3 | same |
| Red LED | D4 | same |
| Blue LED | D5 | same; ON while the system runs |
| Buzzer + | D8 | driven with `tone()` (works best with a passive buzzer) |
| Buzzer − | GND | |
| LCD SDA | A4 | 16x2 I2C LCD, address `0x27` |
| LCD SCL | A5 | |
| LCD VCC / GND | 5V / GND | |

No servo is used. Power is USB from the laptop only. Rough current budget: Uno ~50 mA, HC-SR04 ~15 mA, LCD with backlight ~25 mA, at most two LEDs on at a time (~10–15 mA each), buzzer ~30 mA: about 150 mA, well inside the 500 mA a USB port supplies.

```
                    +-----------------------------+
   HC-SR04  TRIG ---| D9                      5V  |--- HC-SR04 VCC, LCD VCC
            ECHO ---| D10                     GND |--- HC-SR04 GND, LCD GND, LED cathodes, buzzer -
 Green LED (+R) ----| D2                      A4  |--- LCD SDA
 Yellow LED (+R) ---| D3        ARDUINO UNO   A5  |--- LCD SCL
 Red LED (+R) ------| D4                          |
 Blue LED (+R) -----| D5                          |
 Buzzer + ----------| D8                     USB  |=== laptop (power + serial COMx, 9600 baud)
                    +-----------------------------+
```

## 2. Files

| File | What it is |
|---|---|
| `hardware/arduino/FedXCollision_Arduino/FedXCollision_Arduino.ino` | **Upload this.** Your sketch extended with two-way serial. |
| `hardware/arduino/original_sketch/sketch_fedx007.ino` | Your original sketch, unchanged, for reference. |
| `hardware/serial_bridge.py` | Python serial service (pyserial): port discovery, background reader, parser, command sender. |
| `backend/app.py` | Flask routes `/api/hardware/*`, startup/shutdown handling. |
| `frontend/src/components/pages/HardwarePage.jsx` | ARDUINO HARDWARE MONITOR page. |
| `tests/test_firmware_sketch.py`, `tests/test_serial_bridge.py`, `tests/test_hardware_end_to_end.py` | Software tests (no hardware needed). |
| `tests/firmware_host/` | Test-only mock of the Arduino core used to compile the sketch on a PC. Never uploaded. |

## 3. What changed in the sketch

Kept exactly: pins, `LiquidCrystal_I2C lcd(0x27, 16, 2)`, 9600 baud, start-up screen ("FEDXCOLLISION / SYSTEM STARTING", 2 s), blue LED on, distance formula `duration * 0.0343 / 2`, 30 ms echo timeout, thresholds (`> 30` SAFE, `15–30` WARNING, `< 15` DANGER), LCD text format (`STATUS: ...` / `DIST: xx.x cm`), timeout screen (`SENSOR TIMEOUT` / `CHECK SENSOR`), tone frequencies (1000 Hz WARNING, 2000 Hz DANGER).

Changed:
1. **WARNING buzzer is now intermittent** (1000 Hz, 250 ms on, 250 ms off) as your hardware table asks. Your original sketch played a *continuous* 1000 Hz tone. DANGER stays continuous at 2000 Hz.
2. **Non-blocking loop.** `delay(300)` is replaced by `millis()` timing: the sensor is read every 200 ms, while serial input and the buzzer pattern are handled on every pass of `loop()`. The only blocking call left is `pulseIn` (at most 30 ms, as before).
3. **Structured telemetry** (section 4) instead of free text. The old `"FedXCollision System Started"` line is still printed at boot.
4. **Receives commands** from the backend and shows the **worse** of its own sensor level and the backend level.
5. **Fail-safe:** if no valid command arrives for 3 s, the backend level is dropped and the box behaves exactly like your original standalone sketch.
6. **LCD** is only rewritten when its text changes (no flicker). Column 16 of line 1 shows `*` while the backend link is active.

## 4. Serial protocol (9600 baud, 8N1, ASCII lines ending in newline)

### Arduino → PC

| Line | When | Meaning |
|---|---|---|
| `FedXCollision System Started` | boot | Kept from the original sketch |
| `BOOT,FEDX,1` | boot | Sketch identity and protocol version 1 |
| `DATA,<seq>,<dist>,<sensor>,<output>,<host>,<GYRB>,<buzzer>` | every 200 ms, and on `STATUS` | One measurement (below) |
| `ACK,<cmd>` | after each valid command | Command accepted |
| `ERR,BAD_CMD,<text>` | invalid command | Ignored, nothing changed |
| `ERR,LINE_TOO_LONG` | line over 23 characters | Ignored |
| `ERR,SENSOR_TIMEOUT` | sensor stops answering | Sent once per fault |
| `INFO,SENSOR_OK` | sensor answers again | |
| `INFO,HOST_TIMEOUT` | no command for 3 s | Box is back in sensor-only mode |

`DATA` fields:

| Field | Values |
|---|---|
| `seq` | measurement counter |
| `dist` | distance in cm with one decimal, or `NA` on timeout |
| `sensor` | level from the distance alone: `SAFE`, `WARNING`, `DANGER`, or `TIMEOUT` |
| `output` | level actually shown on the LEDs/buzzer: `SAFE`, `WARNING`, `DANGER`, or `ERROR` (timeout, all status LEDs off) |
| `host` | backend level currently applied: `NONE`, `SAFE`, `WARNING`, `DANGER` |
| `GYRB` | LED states green, yellow, red, blue as `0`/`1`, e.g. `0101` |
| `buzzer` | `OFF`, `INTERMITTENT`, `CONTINUOUS` |

Example: `DATA,412,22.0,WARNING,WARNING,NONE,0101,INTERMITTENT`

### PC → Arduino

| Line | Effect |
|---|---|
| `SAFE`, `WARNING`, `DANGER` | Backend level; the box shows the worse of this and its sensor |
| `AUTO` | Clear the backend level (sensor only) |
| `PING` | Heartbeat only |
| `STATUS` | Reply with a `DATA` line immediately |

Commands are case-insensitive; `\r` is ignored. The backend re-sends its current command every 1 s, so the 3 s fail-safe never triggers while the backend is running.

### Older sketch

If the board still runs `sketch_fedx007.ino`, the backend understands its `Distance: 23.45 cm` / `SAFE` / `Sensor timeout` lines, shows distance and status, marks the firmware as "older sketch (read-only)", and sends nothing (that sketch cannot receive commands).

## 5. Behaviour table

| Situation | Green | Yellow | Red | Blue | Buzzer | LCD line 1 / line 2 |
|---|---|---|---|---|---|---|
| distance > 30 cm | ON | off | off | ON | off | `STATUS: SAFE` / `DIST: xx.x cm` |
| 15–30 cm | off | ON | off | ON | 1000 Hz, 250/250 ms | `STATUS: WARNING` / `DIST: ...` |
| < 15 cm | off | off | ON | ON | 2000 Hz continuous | `STATUS: DANGER` / `DIST: ...` |
| sensor timeout, no backend level | off | off | off | ON | off | `SENSOR TIMEOUT` / `CHECK SENSOR` |
| sensor timeout, backend sends DANGER | off | off | ON | ON | 2000 Hz | `STATUS: DANGER` / `SENSOR TIMEOUT` |
| sensor SAFE, backend sends DANGER | off | off | ON | ON | 2000 Hz | `STATUS: DANGER *` / `DIST: ...` |
| sensor DANGER, backend sends SAFE | off | off | ON | ON | 2000 Hz | backend cannot hide a real obstacle |
| backend stopped / cable pulled | back to sensor-only within 3 s | | | | | `*` disappears |

Design choice to note: when the sensor times out **and** the backend is actively sending a level, the sketch still shows that level so a sensor fault cannot silence a backend warning. With no backend level it does exactly what your original sketch did.

## 6. Data flow: Arduino → Python → dashboard

```
 HC-SR04 ──► Arduino Uno ── USB serial COMx, 9600 baud ──► hardware/serial_bridge.py (thread "arduino-serial")
   (physical distance)   DATA/ACK/ERR lines every 200 ms        │ reads bytes without blocking Flask
                                                                │ splits lines, validates every field (parse_line)
                                                                │ stores latest reading + last 300 readings behind a lock
                                                                │ sends AUTO / SAFE / WARNING / DANGER every 1 s
                                                                ▼
                                        backend/app.py  GET /api/hardware/status, /readings, /ports
                                                        POST /api/hardware/connect, /disconnect, /mode, /command, /test
                                                                ▼
                    frontend (Vite proxy /api → :5000)  ARDUINO HARDWARE MONITOR page, polls every 0.5 s while connected
```

* The browser never touches the COM port. Only the Python backend opens it.
* `connected` means the port is open. `link` is `waiting` (opened, Uno still rebooting), `live` (valid `DATA` within 2.5 s), `stale` (port open but silent) or `offline`.
* `reading` is `null` unless the link is `live`, and readings are cleared on disconnect, so the dashboard never shows an old distance as live.
* Invalid lines (wrong field count, unknown words, out-of-range distance, garbage from a wrong baud rate) are counted in `parse_errors` and never stored.
* If the cable is pulled, the read/write error closes the port, the reading is cleared, and the service retries every 3 s.
* On backend shutdown (`Ctrl+C`), `atexit` sends `AUTO` and releases the port.

### How hardware and ML relate (kept separate on purpose)

| Source | Where it comes from | Shown as |
|---|---|---|
| Sensor reading | HC-SR04 on the Arduino; SAFE/WARNING/DANGER from fixed thresholds | "Physical sensor (Arduino)" |
| ML prediction | Random Forest / MLP / FedAvg MLP on a **simulated** AGV pair (20 kinematic features) | "ML prediction (simulated warehouse)" |
| Federated learning | Flower FedAvg over 3 simulated warehouses | Federated Learning page |
| Simulation rule level | rule-based detector on the simulated warehouse | "Simulation rule level" |

The ultrasonic distance is **not** an ML input or an ML prediction. The trained models need two AGVs' positions, speeds, headings and routes; one distance value cannot supply that, so connecting them would be a false claim. Integration is at the warning level: in **Mirror simulation** mode the backend sends the simulation's rule-based SAFE/WARNING/DANGER level to the box, and the box shows the worse of that and its own sensor. The ML prediction is never sent to the box, so a model error cannot silence the physical warning.

### Control modes

| Mode | Backend sends | Use |
|---|---|---|
| Sensor only (default) | `AUTO` | Box behaves like a standalone obstacle sensor; dashboard shows live readings |
| Manual test | the level you click | Demonstrate LEDs/buzzer/LCD from the dashboard |
| Mirror simulation | rule-based level of the simulated warehouse | Box reacts to simulated AGV conflicts as well as real obstacles |

Disconnecting returns the mode to Sensor only.

## 7. API

| Method | Route | Body / query | Returns |
|---|---|---|---|
| GET | `/api/hardware/status` | | full status (link, reading, LEDs, buzzer, expected LCD text, traffic, errors) + `available_ports` |
| GET | `/api/hardware/ports` | | `{ports:[{device, description, hwid, likely_arduino}]}` |
| GET | `/api/hardware/readings` | `?limit=1..300` | recent readings (empty when offline) |
| POST | `/api/hardware/connect` | `{"port":"COM3","baud":9600}` | status; HTTP 502 if the port could not be opened |
| POST | `/api/hardware/disconnect` | | status |
| POST | `/api/hardware/mode` | `{"mode":"sensor"}`, `{"mode":"manual","level":"DANGER"}`, `{"mode":"simulation"}` | status |
| POST | `/api/hardware/test` | `{"state":"SAFE"/"WARNING"/"DANGER"/"AUTO"}` | status (manual mode, or sensor for AUTO) |
| POST | `/api/hardware/command` | `{"command":"PING"/"STATUS"}` | status; 409 if not connected |

Bad input returns HTTP 400 with `{"error": ...}`.

## 8. Setup on Windows 11

### 8.1 Arduino IDE and library
1. Install Arduino IDE 2.x from arduino.cc.
2. **Tools → Board → Arduino AVR Boards → Arduino Uno**.
3. **Sketch → Include Library → Manage Libraries…**, search `LiquidCrystal I2C`, install **"LiquidCrystal I2C" by Frank de Brabander**. `Wire.h` is built in.

### 8.2 Upload
1. Open `hardware\arduino\FedXCollision_Arduino\FedXCollision_Arduino.ino` (the folder name must match the file name, which it does).
2. **Tools → Port →** your Arduino's COM port.
3. Click **Verify** (✓), then **Upload** (→).
4. Optional check: open **Serial Monitor** at **9600 baud**, line ending **Newline**. You should see `BOOT,FEDX,1` and then `DATA,...` lines five times a second. Type `DANGER` and press Enter: red LED and continuous tone, reply `ACK,DANGER`; after 3 s with no more commands you get `INFO,HOST_TIMEOUT` and the box goes back to the sensor. **Close the Serial Monitor afterwards** (only one program can open the port).

### 8.3 Find the COM port
* **Device Manager** (Win+X → Device Manager) → **Ports (COM & LPT)** → "Arduino Uno (COM3)" or, for clone boards, "USB-SERIAL CH340 (COM5)". Unplug and replug to see which entry appears.
* PowerShell: `[System.IO.Ports.SerialPort]::GetPortNames()`
* Or Arduino IDE → Tools → Port.
* Or the dashboard's port list (entries marked "(Arduino?)" match Arduino/CH340 USB IDs).
* No port at all with a clone board: install the CH340 driver from the board seller or WCH.

### 8.4 Connect it to FedXCollision
Either in the dashboard: **Arduino Hardware** page → pick the port → **Connect**. Or at startup: put `FEDX_SERIAL_PORT=COM3` in `.env`. Or from PowerShell while the backend runs:
```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:5000/api/hardware/connect -ContentType "application/json" -Body '{"port":"COM3"}'
Invoke-RestMethod http://127.0.0.1:5000/api/hardware/status | Select-Object link, firmware, reading
```
The Uno restarts when the port opens, so the page shows **WAITING FOR ARDUINO** for about 2–3 s, then **ONLINE**.

## 9. Checks to do on the real hardware

Nothing below has been done yet. Tick each one on your laptop:

- [ ] Arduino IDE **Verify** compiles the sketch with no errors (it was only compiled for a PC here).
- [ ] Upload works; LCD shows `FEDXCOLLISION / SYSTEM STARTING`, blue LED on.
- [ ] Hand > 30 cm: green, no sound, LCD `STATUS: SAFE`, `DIST:` updates.
- [ ] Hand at ~20 cm: yellow, **beeping** (on/off about twice a second).
- [ ] Hand at ~10 cm: red, continuous higher tone.
- [ ] Unplug the sensor's ECHO wire: all three status LEDs off, silent, `SENSOR TIMEOUT / CHECK SENSOR`; dashboard shows SENSOR TIMEOUT. Reconnect: back to normal.
- [ ] Dashboard Connect: ONLINE within ~3 s, distance matches the LCD, LED and buzzer indicators match the box.
- [ ] Manual test DANGER with nothing near: red + continuous tone, LCD `STATUS: DANGER *`. Manual SAFE with hand at 10 cm: still DANGER.
- [ ] Mirror simulation with the simulation running a collision scenario: box follows the simulated level.
- [ ] Stop the backend (Ctrl+C) while in Manual DANGER: box returns to sensor-only within ~3 s.
- [ ] Pull the USB cable while connected: dashboard shows the error and OFFLINE/stale; replug: reconnects within a few seconds (COM number must stay the same).
- [ ] Serial Monitor open while connecting: dashboard shows "Access is denied … Serial Monitor" error.

If anything differs, note the dashboard's **Serial traffic → Recent lines** and **Last error**.

## 10. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `open failed: ... Access is denied` | Serial Monitor, Arduino IDE upload, or another backend has the port. Close it. |
| Port list empty | Cable is charge-only, or CH340 driver missing. Try another cable/port; check Device Manager. |
| Stays WAITING | Wrong sketch, wrong baud (must be 9600), or a sketch upload failed. Check Serial Monitor shows `DATA,` lines. |
| `Invalid lines` rising, garbage text | Baud mismatch or loose USB cable. |
| Firmware "older sketch (read-only)" | Upload `FedXCollision_Arduino.ino`. |
| LCD blank or blocks | Adjust the contrast potentiometer on the I2C backpack; some modules use address `0x3F` instead of `0x27` (an I2C scanner sketch tells you). |
| Buzzer silent in WARNING but works in DANGER | Very short beeps on an active buzzer; it is still toggling, or change `WARN_BEEP_ON_MS`. |
| Constant SENSOR TIMEOUT | TRIG/ECHO swapped or loose; HC-SR04 needs 5V; nothing within ~4 m in front of it. |
| Box stuck on a level | It cannot stay stuck: after 3 s without commands it returns to sensor-only. If it does not, the old sketch is running. |

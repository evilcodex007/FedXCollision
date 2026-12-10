# FedXCollision final integration: test report

Date: 2026-12-09. Environment: Linux cloud container, Python 3.13.18, Node 22, headless Google Chrome. **Not** your Windows laptop and **not** your Arduino.

Three kinds of results are kept apart below:
* **A. Passed for real** (the actual code ran here and the check passed).
* **B. Passed against a simulation or mock** (real code, but the Arduino, sensor or port was simulated).
* **C. Not tested: needs your laptop and Arduino.**

No test failed in the final run. One end-to-end test failed once during development because it checked for the first `ACK` before it had arrived (a timing assumption in the test, not a code fault); the test now waits for it and passed 3 runs in a row plus the final full run.

## A. Passed for real

| Check | Command | Result |
|---|---|---|
| Python dependency install | `pip install -r requirements-lock.txt` (fresh venv) | installed, exit 0 (Linux wheels) |
| Existing backend / ML / FL / SHAP / simulation tests | `pytest tests/test_api.py test_dataset.py test_federated.py test_ml.py test_shap.py test_simulation.py` | **29 passed** |
| Original end-to-end script | `python tests/verify_all.py` | 5 collision classes verified; all REST endpoints (simulation, dataset, ML, FL, SHAP) passed |
| Backend startup | `backend/app.py` served `/api/health` = ok, models + FL results loaded | ok |
| Serial message parser | `tests/test_serial_bridge.py` parser tests (valid DATA, timeout, 14 malformed lines, ACK/ERR/INFO/BOOT, legacy lines) | passed (part of the 28 below) |
| Hardware API validation | bad port / mode / level / command return 400 or 409; offline status has `reading: null` | passed |
| pyserial real port open | `loop://` port opened and closed by pyserial | passed |
| Dataset unchanged | `data/collision_dataset.csv` byte-identical to the audited v2 dataset (SHA-256 `6106a63e...`) | yes |
| Frontend install + build | `npm ci && npm run build` (Vite 6) | built, no errors (only the existing >500 kB chunk-size warning for three.js) |
| Dashboard pages in a browser | headless Chrome against the running backend: Control Centre, 3D Simulation, Collision Analytics, Fleet, Federated, Model Performance, Explainable AI, Dataset, Arduino Hardware, Settings | all loaded, **0 page errors, 0 failed requests** |

Final full run: `python -m pytest tests` → **78 passed** (29 existing + 49 new hardware tests).

## B. Passed against a simulation / mock (no physical hardware)

| What | How it was simulated | Result |
|---|---|---|
| Sketch logic (`FedXCollision_Arduino.ino`) | The **real sketch file** compiled with g++ against a mocked Arduino core (`tests/firmware_host/`: fake `millis`, `pulseIn`, `tone`, pins, Serial, LCD buffer). Simulated echo times. | **18 passed**: boot + blue LED, all thresholds incl. 30 / 15 cm edges, intermittent WARNING (1000 Hz on/off) and continuous DANGER (2000 Hz), sensor timeout (LEDs off, silent, LCD text, `ERR,SENSOR_TIMEOUT`, recovery), commands + ACK, worst-of rule, lower-case/CRLF, AUTO, invalid and over-long commands ignored, 3 s fail-safe, heartbeat keeps level, timeout + backend DANGER, STATUS, LCD text format |
| Serial service | `FakeSerial` object in place of the COM port | passed: waiting→live, commands per mode, 1 s heartbeat, invalid lines counted not stored, timeout reporting, stale data hidden, disconnect clears readings + sends AUTO, unplug → error → automatic reconnect, older sketch read-only |
| Full chain | Compiled sketch running in real time on a Linux **pseudo-terminal**; real pyserial opens it like a COM port; real Flask API | **3 passed**: connect, live 50 cm SAFE, 20 cm WARNING (intermittent), 10 cm DANGER, backend DANGER over a SAFE sensor, AUTO, sensor timeout, readings history, disconnect → OFFLINE; simulation-mirror mode; API validation |
| Arduino Hardware Monitor UI | Same pseudo-terminal board, backend and built frontend in headless Chrome | ONLINE with live distance, LEDs, buzzer, LCD preview, trace; Manual DANGER click → box DANGER with sensor SAFE; Disconnect → OFFLINE with no values. Screenshots: `frontend/screenshots/07*-SIMULATED-BOARD.png` (labelled because the board was simulated) |

On Windows the 21 tests that need g++ and a pseudo-terminal (18 sketch + 3 end-to-end) are skipped automatically; the other 57 run.

## C. Not tested here: needs your laptop and Arduino

| Item | Why not here | What to do |
|---|---|---|
| Arduino IDE compile for the Uno (AVR) | Downloading the Arduino toolchain was blocked in this environment | Arduino IDE → Verify. The sketch only uses standard Uno APIs (`tone`, `pulseIn`, `dtostrf`, `F()`), but this has not been proven by an AVR compile |
| Upload and real behaviour of LEDs, buzzer, LCD, HC-SR04 | No hardware | Checklist in `hardware/documentation/HARDWARE_INTEGRATION.md` §9 |
| Real COM port on Windows, Uno auto-reset timing, CH340 driver | Linux only | Connect from the dashboard; expect WAITING for 2–3 s, then ONLINE |
| USB unplug / replug on Windows | Simulated with an I/O error only | Pull the cable while connected; expect OFFLINE then reconnect |
| Windows install (`pip`, `npm install`), PowerShell scripts in `scripts/` | Not run on Windows | Follow README §4–5 or `scripts\setup_windows.ps1` |
| 3D performance on your GPU | Software WebGL here | Settings → Reduced effects if slow |
| Pygame 2D view | Needs a display | `python simulation\main.py` |

Please send back the result of the §9 checklist (or the dashboard's Recent lines / Last error for anything that fails).

# FedXCollision

**FedXCollision: An Explainable Federated Learning Framework for Industrial Collision Classification in Industry 4.0**

B.Tech CSE (AI) project. A simulated Industry 4.0 warehouse with AGVs, a time-aware collision engine, a 5-class collision dataset, centralised and federated machine learning (Random Forest, PyTorch MLP, Flower FedAvg across 3 simulated warehouses), SHAP explanations, a 3D React dashboard, and a physical Arduino Uno obstacle-warning prototype connected to the backend over USB serial.

Contents: [1 Overview](#1-project-overview) · [2 Architecture](#2-system-architecture) · [3 Technologies](#3-technologies) · [4–6 Install](#4-backend-installation-and-python-dependencies) · [7–12 Arduino](#7-arduino-ide-setup-and-libraries) · [13 Connect](#13-connect-the-arduino-to-fedxcollision) · [14 Test levels](#14-test-safe-warning-and-danger) · [15 Troubleshooting](#15-troubleshooting) · [16 Run everything](#16-run-the-whole-project) · [Tests](#automated-tests) · [Folder map](#folder-map)

---

## 1. Project overview

| Part | What it does | Data |
|---|---|---|
| Warehouse simulation | 20×14 grid, shelves, AGV routes, constant-speed kinematics, 20 Hz loop in the backend | simulated |
| Collision engine | Rule-based, time-aware detector: 0 No collision, 1 Head-on, 2 Cross, 3 Node occupancy, 4 Shelf occupancy | simulated |
| Dataset | `data/collision_dataset.csv`, 1,750 rows generated from the simulation (seeded) | synthetic, labelled by the rule engine |
| ML | Random Forest + PyTorch MLP, engineered (20 features) and raw-state feature sets | trained on the synthetic dataset |
| Federated learning | Flower FedAvg, 3 simulated warehouse clients, IID and non-IID | simulated clients in one process |
| Explainable AI | TreeSHAP (RF), KernelSHAP (MLPs), local + global | |
| Dashboard | React 19 + Three.js 3D control centre, analytics, FL, SHAP, dataset, Arduino pages | shows each source labelled |
| Hardware | Arduino Uno + HC-SR04 + 4 LEDs + buzzer + 16x2 I2C LCD, two-way serial with the backend | **real sensor readings** |

Important honesty notes (also in `reports/ENGINEERING_REPORT.md`):
* Labels come from the rule-based detector over the same features, so accuracy measures agreement with that rule, not real-world prediction.
* Federated learning runs 3 simulated clients in one process; there are no privacy guarantees claimed.
* The Arduino's ultrasonic distance is a physical measurement with fixed thresholds. It is **not** an ML input or an ML prediction. See [hardware/documentation/HARDWARE_INTEGRATION.md](hardware/documentation/HARDWARE_INTEGRATION.md).

## 2. System architecture

```
 ┌──────────────────────── Browser: http://localhost:5173 ────────────────────────┐
 │ React dashboard (frontend/)  Control Centre · 3D Simulation · Analytics · FL ·  │
 │ Model Performance · Explainable AI · Dataset · ARDUINO HARDWARE MONITOR         │
 └───────────────▲─────────────────────────────────────────────────────────────────┘
                 │ /api (Vite proxy)
 ┌───────────────┴──────────────── Flask backend :5000 (backend/app.py) ───────────┐
 │ SimulationController (20 Hz thread) ─► collision engine ─► live ML prediction    │
 │ models/ml_pipeline.py   federated/fl_runner.py   explainability/shap_explainer.py│
 │ hardware/serial_bridge.py (thread) ◄──── USB serial COMx 9600 ────► Arduino Uno  │
 └──────────────────────────────────────────────────────────────────────────────────┘
                                                          HC-SR04, LEDs, buzzer, LCD
```

Hardware data flow, protocol, and safety rules: [HARDWARE_INTEGRATION.md](hardware/documentation/HARDWARE_INTEGRATION.md).

## 3. Technologies

* **Backend:** Python 3.13, Flask 3, flask-cors, pyserial, NumPy, pandas, scikit-learn, PyTorch (CPU), Flower (flwr), SHAP, joblib, pygame (optional 2D view), pytest.
* **Frontend:** React 19, Vite 6, Tailwind CSS 4, three.js with @react-three/fiber and drei, lucide-react. Charts are plain SVG.
* **Hardware:** Arduino Uno, HC-SR04, LEDs with resistors, buzzer, 16x2 I2C LCD (0x27), Arduino IDE 2, `LiquidCrystal_I2C`, `Wire`.
* **Storage:** files only (CSV dataset, JSON metrics, joblib / PyTorch model files). There is no database.

Exact Python versions that passed the tests: `requirements-lock.txt`.

## Prerequisites (Windows 11)

* Python **3.13** (python.org installer, tick "Add to PATH"; `py -3.13 --version` must work)
* Node.js **20 or 22 LTS** (`node --version`)
* Arduino IDE 2.x
* The paths below assume you extract the ZIP to `C:\Users\HP\OneDrive\Desktop\FedXCollision_Final_Project`. Change them if yours differ. Keeping it outside OneDrive (e.g. `C:\FedXCollision_Final_Project`) makes `npm install` faster.

Quick setup with the included scripts (PowerShell, in the project folder):
```powershell
cd C:\Users\HP\OneDrive\Desktop\FedXCollision_Final_Project
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\scripts\setup_windows.ps1
```
Or do sections 4–5 by hand.

## 4. Backend installation and Python dependencies

```powershell
cd C:\Users\HP\OneDrive\Desktop\FedXCollision_Final_Project
py -3.13 -m venv venv
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass   # lets Activate.ps1 run in this window
.\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt          # or: pip install -r requirements-lock.txt (exact tested versions)
Copy-Item .env.example .env              # optional settings, see below
```
`requirements.txt`: Flask, flask-cors, numpy, pandas, scikit-learn, torch, flwr, shap, pygame, joblib, **pyserial**, pytest. The Windows `torch` wheel from PyPI is CPU-only, which is intended (the MLP is tiny).

Trained models are included in `models/artifacts/`. If you delete that folder they are retrained automatically at first start (about 30 s), or rebuild everything:
```powershell
python -m data.dataset_generator   # dataset (SHA-256 6106a63e... recorded in data\collision_dataset.meta.json)
python -m models.ml_pipeline       # RF + MLP
python -m federated.fl_runner      # FedAvg
```

Start the backend:
```powershell
python backend\app.py              # http://127.0.0.1:5000 ; check: Invoke-RestMethod http://127.0.0.1:5000/api/health
```

### Settings (`.env` or environment variables)
| Variable | Default | Purpose |
|---|---|---|
| `FEDX_SERIAL_PORT` | empty (connect from dashboard) | e.g. `COM3` to connect the Arduino at startup |
| `FEDX_SERIAL_BAUD` | `9600` | must match the sketch |
| `FEDX_HARDWARE_MODE` | `sensor` | `sensor` or `simulation` at startup |
| `FEDX_API_PORT` | `5000` | the frontend proxy expects 5000 |
| `FEDX_CORS_ORIGINS` | `*` | allowed origins |
| `FEDX_LOG_LEVEL` | `INFO` | `DEBUG` shows more serial detail |

## 5. Frontend installation and startup

```powershell
cd C:\Users\HP\OneDrive\Desktop\FedXCollision_Final_Project\frontend
npm install        # reads package-lock.json
npm run dev        # http://localhost:5173 (backend must be running)
```
Production build: `npm run build` then `npm run preview`. `package.json` overrides `rollup` with `@rollup/wasm-node` so the build also works where Windows Application Control blocks native `.node` files. If the 3D view stutters on your laptop, turn on **Settings → Reduced effects**.

## 6. Python dependencies summary
See section 4 and `requirements.txt` / `requirements-lock.txt`. Node dependencies are in `frontend/package.json` and `frontend/package-lock.json`.

## 7. Arduino IDE setup and libraries
1. Install Arduino IDE 2.x.
2. **Tools → Board → Arduino AVR Boards → Arduino Uno**.
3. **Library Manager:** install **LiquidCrystal I2C** by Frank de Brabander. `Wire.h` is built in.

## 8. Required Arduino libraries
`Wire.h` (built in), `LiquidCrystal_I2C.h` (Library Manager, above). Nothing else.

## 9. Wiring

| Component | Pin |
|---|---|
| Ultrasonic TRIG / ECHO | D9 / D10 |
| Green / Yellow / Red / Blue LED (each with its own resistor) | D2 / D3 / D4 / D5 |
| Buzzer + / − | D8 / GND |
| LCD SDA / SCL / VCC / GND | A4 / A5 / 5V / GND |
| HC-SR04 VCC / GND | 5V / GND |

USB power only (about 150 mA total). No servo. Diagram and current budget: [HARDWARE_INTEGRATION.md §1](hardware/documentation/HARDWARE_INTEGRATION.md#1-hardware).

## 10. Upload the sketch
1. Open `hardware\arduino\FedXCollision_Arduino\FedXCollision_Arduino.ino`.
2. Tools → Port → your COM port. Verify (✓), Upload (→).
3. Optional: Serial Monitor at 9600, line ending "Newline": you should see `BOOT,FEDX,1` then `DATA,...` lines. **Close the Serial Monitor before starting the backend.**

Your original sketch is kept at `hardware\arduino\original_sketch\sketch_fedx007.ino`. Changes: WARNING buzzer is now **intermittent** (your original played a continuous tone), non-blocking timing, structured serial messages, command receiving, 3 s fail-safe. Pins, thresholds, 9600 baud and LCD text are unchanged.

## 11. COM port identification
Device Manager → **Ports (COM & LPT)** → "Arduino Uno (COMx)" or "USB-SERIAL CH340 (COMx)" (clone boards; install the CH340 driver if it is missing). PowerShell: `[System.IO.Ports.SerialPort]::GetPortNames()`. The dashboard's port list marks likely Arduinos with "(Arduino?)".

## 12. Serial communication configuration
9600 baud, 8N1, ASCII lines. Arduino sends `DATA,<seq>,<dist|NA>,<sensor>,<output>,<host>,<GYRB>,<buzzer>` every 200 ms plus `ACK` / `ERR` / `INFO` lines; the backend sends `AUTO`, `SAFE`, `WARNING` or `DANGER` every 1 s (`PING`, `STATUS` on request). Full table: [HARDWARE_INTEGRATION.md §4](hardware/documentation/HARDWARE_INTEGRATION.md#4-serial-protocol-9600-baud-8n1-ascii-lines-ending-in-newline).

## 13. Connect the Arduino to FedXCollision
1. Plug in the Uno (sketch uploaded, Serial Monitor closed).
2. Start backend and frontend (section 16).
3. Dashboard → **Arduino Hardware** → pick the port → **Connect**. Status goes WAITING (Uno reboots, ~2–3 s) → **ONLINE**.
4. The page shows live distance, SAFE/WARNING/DANGER, LED and buzzer states, expected LCD text, sensor errors, last message and timestamp, and the serial log. When disconnected it shows **OFFLINE** and no values.

Alternative: set `FEDX_SERIAL_PORT=COM3` in `.env`, or
```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:5000/api/hardware/connect -ContentType "application/json" -Body '{"port":"COM3"}'
```

Control modes on the page: **Sensor only** (default, box uses its sensor), **Manual test** (send SAFE/WARNING/DANGER), **Mirror simulation** (send the simulated warehouse's rule-based level). The box always shows the worse of its own sensor and the backend level.

## 14. Test SAFE, WARNING and DANGER
* **With your hand:** > 30 cm green / silent; 15–30 cm yellow / beeping; < 15 cm red / continuous tone. Dashboard and LCD must agree.
* **From the dashboard:** Manual test → DANGER (nothing in front): red + tone + `STATUS: DANGER *`. Manual SAFE with hand at 10 cm still shows DANGER.
* **From PowerShell:**
  ```powershell
  Invoke-RestMethod -Method Post -Uri http://127.0.0.1:5000/api/hardware/test -ContentType "application/json" -Body '{"state":"WARNING"}'
  Invoke-RestMethod -Method Post -Uri http://127.0.0.1:5000/api/hardware/test -ContentType "application/json" -Body '{"state":"AUTO"}'
  ```
* **Fail-safe:** in Manual DANGER, stop the backend (Ctrl+C); within ~3 s the box returns to its sensor.
* **Sensor fault:** disconnect the ECHO wire: LEDs off, silent, `SENSOR TIMEOUT`.

Full checklist: [HARDWARE_INTEGRATION.md §9](hardware/documentation/HARDWARE_INTEGRATION.md#9-checks-to-do-on-the-real-hardware).

## 15. Troubleshooting

| Problem | Fix |
|---|---|
| `Activate.ps1 cannot be loaded` | `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` in that window |
| `py -3.13` not found | Install Python 3.13 from python.org |
| Dashboard says "Backend not reachable" | Start `python backend\app.py`; port 5000 must be free |
| Port 5000 busy | `Get-NetTCPConnection -LocalPort 5000` to find the process, or set `FEDX_API_PORT` and change `frontend\vite.config.js` to match |
| `npm install` fails on rollup native module | Already handled by the `@rollup/wasm-node` override; delete `node_modules` and retry |
| Serial "Access is denied" | Close Serial Monitor / other programs using the COM port |
| Arduino stays WAITING | Wrong sketch or baud; check Serial Monitor shows `DATA,` lines |
| "older sketch (read-only)" | Upload `FedXCollision_Arduino.ino` |
| LCD blank | Contrast potentiometer; address may be `0x3F` on some modules |
| 3D view slow | Settings → Reduced effects; in Windows Graphics settings set the browser to the RTX 3050 |

More hardware cases: [HARDWARE_INTEGRATION.md §10](hardware/documentation/HARDWARE_INTEGRATION.md#10-troubleshooting).

## 16. Run the whole project

Window 1 (backend):
```powershell
cd C:\Users\HP\OneDrive\Desktop\FedXCollision_Final_Project
.\venv\Scripts\Activate.ps1
python backend\app.py
```
Window 2 (frontend):
```powershell
cd C:\Users\HP\OneDrive\Desktop\FedXCollision_Final_Project\frontend
npm run dev
```
Open **http://localhost:5173** → ENTER THE SYSTEM. Start the simulation with ▶, choose scenarios in the Control Centre, then open Arduino Hardware and connect the board. (Or use `.\scripts\run_backend.ps1` and `.\scripts\run_frontend.ps1`.)

Optional 2D Pygame view: `python simulation\main.py`.

## Automated tests

```powershell
python -m pytest -q tests        # automated tests
python tests\verify_all.py       # end-to-end API check
python -m experiments.run_experiments   # ~2 min, rewrites reports\EXPERIMENT_RESULTS.md
```
On Windows, the 21 tests that compile the sketch for the PC and use a Linux pseudo-terminal are **skipped** (they need g++ and a pty); the rest run. What passed, what was simulated, and what still needs your Arduino: [docs/TEST_REPORT.md](docs/TEST_REPORT.md).

## Key API endpoints
* `GET /api/health`, `GET /api/system/info`
* `GET /api/simulation/state`, `POST /api/simulation/control`, `GET /api/simulation/scenarios`
* `GET /api/dataset/summary`, `POST /api/dataset/generate`, `GET /api/dataset/download`
* `GET /api/ml/metrics`, `POST /api/ml/train`, `POST /api/ml/predict`
* `GET /api/federated/results`, `POST /api/federated/run`
* `GET|POST /api/explain/live`, `GET /api/explain/global`
* `GET /api/hardware/status|ports|readings`, `POST /api/hardware/connect|disconnect|mode|command|test`

## Folder map

The suggested `machine_learning/`, `federated_learning/` … names are mapped to the existing Python packages, because renaming them would break every import.

| Suggested | Actual folder | Contents |
|---|---|---|
| frontend/ | `frontend/` | React dashboard (`src/`, `public/`, `package.json`, screenshots, design notes) |
| backend/ | `backend/` | `app.py` Flask API |
| machine_learning/ | `models/` | `ml_pipeline.py`, `artifacts/` (trained models + metrics) |
| federated_learning/ | `federated/` | `fl_runner.py` (Flower FedAvg) |
| explainable_ai/ | `explainability/` | `shap_explainer.py` |
| (simulation) | `simulation/` | grid, AGV kinematics, collision engine, scenarios, Pygame view |
| datasets/ | `data/` | `collision_dataset.csv`, metadata, generator |
| hardware/arduino/ | `hardware/arduino/` | `FedXCollision_Arduino/FedXCollision_Arduino.ino`, `original_sketch/` |
| hardware/documentation/ | `hardware/documentation/` | `HARDWARE_INTEGRATION.md` |
| (serial service) | `hardware/serial_bridge.py` | pyserial service |
| database/ | none | the project uses files, no database |
| tests/ | `tests/` | pytest suite, `verify_all.py`, sketch test harness |
| docs/ | `docs/`, `reports/` | `TEST_REPORT.md`; engineering report, experiment results, v1→v2 diff |
| scripts | `scripts/` | Windows PowerShell helpers |
| | `experiments/` | reproducible experiment suite |
| | `.env.example`, `requirements.txt`, `requirements-lock.txt` | configuration and dependencies |

# FedXCollision frontend redesign: change report

This folder is a drop-in replacement for your frontend root (the folder holding `package.json`, `vite.config.js`, `index.html`, `src/`). It extends your existing `src`; nothing was rebuilt from scratch, and no backend file was changed.

## How to merge

1. Back up your current frontend folder (or commit it).
2. Copy `src/`, `public/fonts/` and `index.html` over your frontend root. `package.json`, `package-lock.json` and `vite.config.js` are unchanged from yours (included only so the folder builds on its own).
3. No new npm packages. Run `npm install` only if you haven't, then `npm run dev` with the Flask backend on port 5000.

## What changed

### Existing files modified
| File | Change |
|---|---|
| `index.html` | Adds the Orbitron font (landing headings only). |
| `src/App.jsx` | Same state, polling and control handlers as before. New: left sidebar like the reference, top bar with full title and run/pause/stop, hash URLs (`#/app/<page>`, so refresh and Back work), code-split pages, settings provider, polling pauses when the tab is hidden. New default page is the Control Centre. |
| `src/api/client.js` | All existing calls untouched. Errors now carry `status`; adds v2 calls (hardware status/connect/disconnect/test, global SHAP, system info). |
| `src/index.css` | Adds `.font-orbitron`. |
| `src/components/LandingScreen.jsx` | Rewritten hero per the brief: WELCOME TO / FEDXCOLLISION, full title, intro text, ML / Federated Learning / Explainable AI cards, ENTER THE SYSTEM. Backdrop upgraded (blue racks with amber cartons, painted lanes, neon AGV trails) and labelled "illustrative scene, not live data". Keeps the How-to and Project-info modals. Stops rendering when hidden; honours reduced effects. |
| `src/components/Warehouse3D.jsx` | Back and side walls with dock doors named from `loading_zones`; dashed lane markings under every route; glowing route trails; blue racks with amber cargo; AGV ID chips with SAFE/WARNING/DANGER word; hazard triangle at each conflict; reduced-effects mode (no shadows, dpr 1). |
| `src/components/MonitoringView.jsx` | "Simulation, rule-based kinematics" label; legend uses SAFE / WARNING / DANGER with icons; ML line shows which AGV pair it classified; class colours unified. |
| `src/components/pages/CollisionAnalysisPage.jsx` | Adds fleet safety-state donut, events-by-class bars, and training-dataset class balance (from `/api/dataset/summary`). |
| `src/components/pages/FederatedMonitorPage.jsx` | Adds a topology view (server + clients) drawn from the real results; packets animate only while the backend reports a running job. Adds accuracy / F1 per-round chart, shows failed-run errors. |
| `src/components/pages/MLPerformancePage.jsx` | Adds the MLP validation-accuracy chart; error state instead of endless "Loading". |
| `src/components/pages/DatasetExplorerPage.jsx` | Error state instead of endless "Loading". |

### New files
- `src/components/pages/ControlCentrePage.jsx`: the dashboard from the screenshot (3D panel with scenario and AGV selectors, Collision Monitor, 5-class probabilities, 4 KPI cards, recent events, model scoreboard).
- `src/components/pages/HardwarePage.jsx`: serial-link control for the v2 backend; on a v1 backend (404) it says the routes are missing. Nothing simulated.
- `src/components/pages/SettingsPage.jsx`: reduced-effects mode, update rate, route/label toggles, Windows GPU tip.
- `src/components/FederatedNetwork.jsx`, `src/components/ui/Primitives.jsx`, `src/components/ui/Charts.jsx` (SVG charts, no new dependency), `src/lib/severity.js` (single SAFE/WARNING/DANGER + 5-class palette), `src/context/Settings.jsx`.
- `public/fonts/Inter-SemiBold.otf` (38 KB Latin subset, SIL OFL) so 3D labels never need the internet.

## Bugs fixed in the existing code
1. **Only the last collision marker animated.** `CollisionEffects` shared one ref across all alerts. Each alert now has its own component.
2. **Clicked rack / dock inspector showed a blank name.** `MonitoringView` read `name` and `status`, but `Warehouse3D` sends `title`, `type` and `details`.
3. **Pages stuck on "Loading…" forever when the backend was down** (ML, Federated, Dataset). They now show an error with Retry.
4. **3D labels depended on a CDN.** drei `Text` fetched its font from jsDelivr, so the scene could hang offline (e.g. at a demo venue). Labels now use the bundled font and never block the scene.
5. **Feature-importance bars used an arbitrary ×350 scale.** Now scaled to the top feature.
6. Collision status dots used `animate-ping` (strobing); changed to a soft pulse.

## Verified
- `npm run build` passes (Vite 6, no errors).
- Ran your real backend here (your `app.py` and modules, unmodified) with `vite preview`, and opened every page in headless Chromium at 1600×900 and 1280×720: landing, ENTER THE SYSTEM navigation, Control Centre, Live Simulation 3D, Collision Analytics, Fleet & Scenarios, Federated Learning, Model Performance, Explainable AI, Dataset, Hardware, Settings. No page errors and no horizontal overflow. The only console error is the expected 404 from the hardware probe.

## v2 backend support (fedxcollision_v2)
Works with both backends. Every v2 field is optional in the UI, so the v1 backend still runs (v2-only panels show "needs the v2 backend" instead of breaking).
- **Hardware page** now drives `/api/hardware/*`: link status, COM-port picker from `available_ports`, Connect / Disconnect, SAFE / WARNING / DANGER / AUTO test buttons, last sent / last reply / error, and the simulation's `hardware_warning_level` next to the level being sent. No distance readings are shown because the Arduino does not send them back.
- **Control Centre and Live Simulation** show whether the ML prediction agrees with the rule-based detector (`agrees_with_rule`, `rule_class`). The model scoreboard adds a Hazard miss column.
- **Model Performance** adds Hazard Miss Rate, False Alarm Rate, ROC-AUC and weighted F1 cards.
- **Federated Learning** chart adds the clients' Flower-aggregated local validation accuracy (`federated_eval_accuracy`).
- **Explainable AI** adds global feature importance (mean |SHAP| on the held-out split) from `/api/explain/global`; TreeSHAP loads automatically, KernelSHAP on the MLPs waits for a click.
- Verified against the v2 backend here, with a pyserial `loop://` port standing in for the Arduino (connect, live DANGER level, ACK replies, disconnect).
- Not wired yet: the `feature_set` (engineered / raw_state) switch and `/api/system/info`. The client has `getSystemInfo()` ready.

## Limitations / next steps
- Not tested on your laptop's GPU; the headless browser used software WebGL. If it stutters, turn on Settings → Reduced effects.
- The SHAP page's sample-index input still caps at 1749 (default dataset size); the backend clamps anyway.
- Main JS chunk is ~1.1 MB (three.js on the landing page); pages are split out.


## Final integration update (2026-12-09): Arduino Hardware Monitor
- `src/components/pages/HardwarePage.jsx` rewritten as **ARDUINO HARDWARE MONITOR** (nav label "Arduino Hardware"): link state ONLINE / WAITING / STALE / OFFLINE, COM port picker (likely Arduino ports marked), connect/disconnect, live distance with threshold gauge and recent-readings trace, box status, sensor error, LED and buzzer indicators, expected LCD text, control modes (Sensor only / Manual test / Mirror simulation), last received message and timestamp, serial log, and a "data sources" panel keeping sensor reading, ML prediction and simulation level apart.
- Values are shown only while the backend reports `link: "live"`; offline shows no values.
- `src/api/client.js`: adds `hardwareMode`, `hardwareCommand`, `getHardwareReadings`.
- `src/App.jsx`: nav label only. `LandingScreen.jsx`: project-info text now says the Arduino is linked over USB serial.
- Screenshots `screenshots/07*-SIMULATED-BOARD.png` were taken with a simulated board (the real sketch compiled for a PC on a pseudo serial port), not your Arduino.

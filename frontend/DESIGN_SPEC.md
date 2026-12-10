# FedXCollision — Neon Control Centre Design Spec

Derived from the reference screenshot `FedXCollision Warehouse Monitor.png`.

## 1. What the reference does

| Aspect | Observation | How we apply it |
|---|---|---|
| Background | Near-black navy (#040711 → #0b1222), soft radial glow | Existing `--bg-primary` / `--bg-panel` tokens in `index.css` kept |
| Panels | Rounded 12–16px, 1px cool-blue border at ~20% opacity, slight inner gradient | Existing `.hud-panel` class reused everywhere (via `ui/Primitives.jsx` `Panel`) |
| Header | Hex-cube logo, product name bold, "INDUSTRY 4.0" divider, full title underneath | Same top bar; status pill + run/pause/stop on the right |
| Navigation | Left sidebar, icon + label, active item filled blue with glow | Same, with animated left-edge indicator and keyboard focus ring |
| 3D scene | 3/4 overhead perspective, dark concrete floor, blue racks with amber crates, dashed lane markings, neon route trails per AGV, floating ID tags, red triangle at conflict | `WarehouseScene` (R3F) renders exactly these from live `/api/simulation/state` |
| Right rail | Collision Monitor: alert card (red), time-to-conflict, location; 5-class probability list with the top class highlighted | `ControlCentrePage` right rail, fed by `ml_prediction` + `collisions.alerts` |
| KPI row | 4 cards: icon tile, label, big value, small caption | `StatCard`, values only from API |

## 2. Tokens

| Token | Hex | Role |
|---|---|---|
| void | #060913 | Page background |
| deep | #0b1222 | Panel surface |
| steel | #16213a | Raised surface / inputs |
| cyan | #22d3ee | Primary accent, focus |
| neon-blue | #3b82f6 | AI / technology |
| violet | #a855f7 | Federated learning |
| magenta | #ec4899 | Sparse accent (SHAP negative) |
| safe | #22c55e | SAFE |
| warn | #f59e0b | WARNING |
| danger | #ef4444 | DANGER |
| muted | #64748b | Neutral / inactive |

Severity mapping (single source: `src/lib/severity.js`):
`normal → SAFE`, `potential → WARNING`, `collision → DANGER`. Each state is shown with **colour + icon + word**, never colour alone.

Class colours (5-class): No Collision grey, Head-on amber, Cross cyan, Node Occupancy violet, Shelf Occupancy red — as in the reference list.

## 3. Type

- Display (landing hero and landing cards only): **Orbitron** 600–800, wide tracking (`.font-orbitron`, falls back to sans).
- UI headings: **Space Grotesk** 600.
- Body: **Inter** 400–500.
- Numbers / IDs / features: **JetBrains Mono** (tabular).

## 4. Motion

- Page enter: 250ms fade + 8px rise. Panels never bounce.
- AGVs: interpolated between 20 Hz backend ticks (lerp in `useFrame`), so motion is smooth at any poll rate.
- Alerts: soft pulse (1.6s) on the conflict marker only; no full-screen flashing.
- `prefers-reduced-motion` and the **Reduced effects** setting disable particles, pulses, auto-orbit and shadows.

## 5. Performance budget (i5-13420H / RTX 3050 / may fall back to Intel UHD)

- No post-processing pass; "glow" is emissive materials + additive sprites.
- `dpr` clamped to [1, 1.5]; 1 in reduced mode.
- Landing rack crates drawn with one `InstancedMesh`; warehouse labels are WebGL text with a bundled 38 KB font subset (no CDN fetch, works offline).
- One directional shadow light with a 1024 map (was 2048), off in reduced mode. The landing scene stops rendering when the tab is hidden; state polling pauses too.

## 6. Honesty rules baked into the UI

- Every number comes from the Flask API. When the backend is offline, panels show an error state, not placeholders.
- The 3D warehouse is labelled **"Simulation"**: AGV motion is the backend's rule-based kinematic simulation; the ML prediction panel says which model produced it.
- The landing backdrop is labelled **"Illustrative scene"** (it animates client-side, no data).
- Federated page shows only rounds/clients returned by `/api/federated/*`, and says the clients are in-process Flower clients on one machine.
- Hardware page: superseded by the ARDUINO HARDWARE MONITOR (see FRONTEND_NOTES.md, final integration update).

"""FedXCollision Backend API (Flask + Simulation Engine + ML + Flower FL + SHAP).

v2 changes (see reports/ENGINEERING_REPORT.md): JSON error handling and input
validation (400 instead of 500 on bad input), cached model loading (v1 re-read
model files from disk ~4 times per second during simulation), federated model
uses its own scaler, feature_set parameter (engineered / raw_state), global
SHAP endpoint, system info endpoint, optional Arduino serial bridge, training
lock so centralised and federated training cannot run concurrently.
"""

from __future__ import annotations

import logging
import os
import sys
import threading
import time
from collections import deque
from typing import Any, Deque, Dict, List, Optional

from flask import Flask, jsonify, request, send_file
from flask_cors import CORS
from werkzeug.exceptions import HTTPException

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)


def _load_env_file(path: str) -> None:
    """Minimal .env reader (KEY=VALUE lines). Real environment variables win."""
    if not os.path.exists(path):
        return
    with open(path, "r", encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_env_file(os.path.join(_ROOT, ".env"))

import atexit

import pandas as pd

from data.dataset_generator import (
    DATASET_PATH,
    FEATURE_COLUMNS,
    FEATURE_SETS,
    METADATA_PATH,
    file_sha256,
    generate_dataset,
    load_or_generate_dataset,
)
from explainability.shap_explainer import explain_global, explain_prediction, invalidate_shap_cache
from federated.fl_runner import (
    invalidate_federated_cache,
    load_or_run_federated_results,
    run_federated_training,
)
from hardware.serial_bridge import bridge as arduino_bridge, map_collision_state
from models.ml_pipeline import (
    MODEL_TYPES,
    environment_info,
    invalidate_ml_cache,
    load_ml_artifacts,
    predict_from_features,
    train_centralized_models,
)
from simulation.collision import COLLISION_LABELS, evaluate_simulation_collisions
from simulation.core import (
    COLS,
    LOADING_ZONES,
    RESTRICTED_ZONES,
    ROWS,
    WORKSTATIONS,
)
from simulation.scenarios import SCENARIOS, build_scenario

logging.basicConfig(level=os.environ.get("FEDX_LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("fedx.api")
logging.getLogger("shap").setLevel(logging.WARNING)  # KernelExplainer is very chatty at INFO

app = Flask(__name__)
atexit.register(arduino_bridge.shutdown)  # release the COM port and hand the box back to its sensor
# Local demo: the Vite dev server proxies /api, CORS is only needed for direct calls.
CORS(app, resources={r"/api/*": {"origins": os.environ.get("FEDX_CORS_ORIGINS", "*").split(",")}})


class BadRequest(ValueError):
    """Client input error -> HTTP 400."""


@app.errorhandler(ValueError)
def _handle_value_error(exc: ValueError) -> Any:
    return jsonify({"error": str(exc)}), 400


@app.errorhandler(HTTPException)
def _handle_http(exc: HTTPException) -> Any:
    return jsonify({"error": exc.description, "status": exc.code}), exc.code


@app.errorhandler(Exception)
def _handle_unexpected(exc: Exception) -> Any:
    log.exception("Unhandled error on %s", request.path)
    return jsonify({"error": f"Internal error: {type(exc).__name__}: {exc}"}), 500


def _num(src: Dict[str, Any], key: str, default: Any, lo: float, hi: float, cast=int) -> Any:
    """Read a numeric parameter, clamp it to [lo, hi]; raise ValueError (-> 400) if not numeric."""
    raw = src.get(key, default)
    if raw is None or raw == "":
        raw = default
    try:
        val = cast(raw)
    except (TypeError, ValueError):
        raise BadRequest(f"'{key}' must be a number, got {raw!r}") from None
    return max(cast(lo), min(cast(hi), val))


def _feature_set(src: Dict[str, Any]) -> str:
    fs = str(src.get("feature_set") or "engineered")
    if fs not in FEATURE_SETS:
        raise BadRequest(f"feature_set must be one of {list(FEATURE_SETS)}")
    return fs


def _model_type(src: Dict[str, Any], default: str = "random_forest") -> str:
    mt = str(src.get("model_type") or default)
    if mt not in MODEL_TYPES:
        raise BadRequest(f"model_type must be one of {list(MODEL_TYPES)}")
    return mt


def _json_body() -> Dict[str, Any]:
    body = request.get_json(silent=True)
    if body is None:
        return {}
    if not isinstance(body, dict):
        raise BadRequest("Request body must be a JSON object")
    return body


# Only one training job (centralised or federated) at a time.
_training_lock = threading.Lock()


class SimulationController:
    """Thread-safe real-time simulation loop and state manager."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.scenario_id: str = "normal"
        self.mode: str = "normal"  # normal | collision_test
        self.agv_count: int = 3
        self.speed_multiplier: float = 1.0
        self.running: bool = False
        self.sim_time: float = 0.0
        self.tick_count: int = 0
        self.active_model: str = "random_forest"  # random_forest | centralized_mlp | federated_mlp

        self.agvs, self.shelves = build_scenario(self.scenario_id, self.agv_count)
        self.collision_state = evaluate_simulation_collisions(self.agvs, self.shelves)
        self.event_log: Deque[Dict[str, Any]] = deque(maxlen=80)
        self._last_alert_keys: set[str] = set()
        self.ml_prediction: Optional[Dict[str, Any]] = None
        self._last_ml_tick: int = -100

        # Background thread for real-time progression
        self._stop_event = threading.Event()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def _loop(self) -> None:
        dt = 0.05  # 20 Hz simulation tick
        while not self._stop_event.is_set():
            time.sleep(dt)
            with self._lock:
                if self.running:
                    self._step_locked(dt * self.speed_multiplier)

    def _step_locked(self, dt: float) -> None:
        self.sim_time += dt
        self.tick_count += 1
        for agv in self.agvs:
            agv.update(dt)
        self.collision_state = evaluate_simulation_collisions(self.agvs, self.shelves)
        # Only used by the serial service when its control mode is 'simulation'.
        arduino_bridge.set_simulation_level(map_collision_state(self.collision_state))

        # Log newly appearing collision/potential events
        current_keys = set()
        for alert in self.collision_state["alerts"]:
            key = f"{alert['class_id']}:{alert['severity']}:{'-'.join(alert['agvs'])}"
            current_keys.add(key)
            if key not in self._last_alert_keys:
                self.event_log.appendleft({
                    "id": f"{self.tick_count}-{key}",
                    "sim_time": round(self.sim_time, 2),
                    "class_id": alert["class_id"],
                    "class_name": alert["class_name"],
                    "severity": alert["severity"],
                    "agvs": alert["agvs"],
                    "location": alert["location"],
                    "message": alert["message"],
                })
        self._last_alert_keys = current_keys

        # Update ML prediction every 5 ticks (~0.25s) when pair features exist
        if self.tick_count - self._last_ml_tick >= 5:
            self._update_ml_prediction_locked()
            self._last_ml_tick = self.tick_count

    def _select_primary_pair(self) -> Optional[Dict[str, Any]]:
        pairs = self.collision_state.get("pair_features", [])
        if not pairs:
            return None
        # Prioritize pair with highest severity/conflict or smallest min_future_distance
        return sorted(
            pairs,
            key=lambda p: (
                0 if p.get("severity") == "collision" else (1 if p.get("severity") == "potential" else 2),
                p.get("min_future_distance", 99.0),
            ),
        )[0]

    def _update_ml_prediction_locked(self) -> None:
        pair = self._select_primary_pair()
        if pair is None:
            self.ml_prediction = None
            return
        try:
            pred = predict_from_features(pair, model_type=self.active_model)
            pred["agv_pair"] = [pair["agv1_id"], pair["agv2_id"]]
            # Rule-based simulation label for the same pair, so the UI can show agreement honestly.
            pred["rule_class"] = pair.get("predicted_rule_class")
            pred["agrees_with_rule"] = pred["predicted_class"] == pair.get("predicted_rule_class")
            self.ml_prediction = pred
        except Exception:
            log.exception("Live ML prediction failed")
            self.ml_prediction = None

    def get_state(self) -> Dict[str, Any]:
        with self._lock:
            if self.ml_prediction is None and self.collision_state.get("pair_features"):
                self._update_ml_prediction_locked()

            return {
                "warehouse": {
                    "cols": COLS,
                    "rows": ROWS,
                    "shelves": [[sx, sy] for sx, sy in self.shelves],
                    "workstations": WORKSTATIONS,
                    "loading_zones": LOADING_ZONES,
                    "restricted_zones": RESTRICTED_ZONES,
                },
                "simulation": {
                    "running": self.running,
                    "sim_time": round(self.sim_time, 2),
                    "tick": self.tick_count,
                    "speed_multiplier": self.speed_multiplier,
                    "agv_count": len(self.agvs),
                    "scenario_id": self.scenario_id,
                    "mode": self.mode,
                    "active_model": self.active_model,
                },
                "agvs": [agv.to_dict() for agv in self.agvs],
                "collisions": self.collision_state,
                "ml_prediction": self.ml_prediction,
                "hardware_warning_level": map_collision_state(self.collision_state),
                "event_log": list(self.event_log)[:30],
            }

    def start(self) -> Dict[str, Any]:
        with self._lock:
            self.running = True
        return self.get_state()

    def pause(self) -> Dict[str, Any]:
        with self._lock:
            self.running = False
        return self.get_state()

    def resume(self) -> Dict[str, Any]:
        with self._lock:
            self.running = True
        return self.get_state()

    def reset(self) -> Dict[str, Any]:
        with self._lock:
            self.running = False
            self.sim_time = 0.0
            self.tick_count = 0
            self.agvs, self.shelves = build_scenario(self.scenario_id, self.agv_count)
            self.collision_state = evaluate_simulation_collisions(self.agvs, self.shelves)
            self.event_log.clear()
            self._last_alert_keys.clear()
            self._last_ml_tick = -100
            self._update_ml_prediction_locked()
        return self.get_state()

    def step_once(self, dt: float = 0.2) -> Dict[str, Any]:
        with self._lock:
            self._step_locked(dt * self.speed_multiplier)
        return self.get_state()

    def configure(
        self,
        scenario_id: Optional[str] = None,
        agv_count: Optional[int] = None,
        speed_multiplier: Optional[float] = None,
        mode: Optional[str] = None,
        active_model: Optional[str] = None,
        auto_start: bool = False,
    ) -> Dict[str, Any]:
        with self._lock:
            rebuild = False
            if scenario_id is not None and scenario_id in SCENARIOS:
                self.scenario_id = scenario_id
                self.mode = SCENARIOS[scenario_id]["mode"]
                rebuild = True
            elif mode is not None and mode in ("normal", "collision_test"):
                self.mode = mode
                if mode == "normal" and self.scenario_id != "normal":
                    self.scenario_id = "normal"
                    rebuild = True
                elif mode == "collision_test" and self.scenario_id == "normal":
                    self.scenario_id = "cross"
                    rebuild = True

            if agv_count is not None:
                new_count = max(1, min(5, int(agv_count)))
                if new_count != self.agv_count:
                    self.agv_count = new_count
                    rebuild = True

            if speed_multiplier is not None:
                self.speed_multiplier = max(0.2, min(4.0, float(speed_multiplier)))

            if active_model is not None and active_model in ("random_forest", "centralized_mlp", "federated_mlp"):
                self.active_model = active_model
                self._update_ml_prediction_locked()

            if rebuild:
                self.sim_time = 0.0
                self.tick_count = 0
                self.agvs, self.shelves = build_scenario(self.scenario_id, self.agv_count)
                self.collision_state = evaluate_simulation_collisions(self.agvs, self.shelves)
                self.event_log.clear()
                self._last_alert_keys.clear()
                self._last_ml_tick = -100
                self._update_ml_prediction_locked()

            if auto_start:
                self.running = True

        return self.get_state()

    def toggle_agv_pause(self, agv_id: str) -> Dict[str, Any]:
        with self._lock:
            for agv in self.agvs:
                if agv.name == agv_id:
                    agv.paused = not agv.paused
                    break
        return self.get_state()


sim_controller = SimulationController()

# Federated learning async job tracker
_fl_lock = threading.Lock()
_fl_status: Dict[str, Any] = {
    "status": "idle",  # idle | running | completed | error
    "current_round": 0,
    "total_rounds": 0,
    "distribution": "iid",
    "live_rounds": [],
    "error": None,
}


@app.route("/api/health", methods=["GET"])
def health() -> Any:
    return jsonify({"status": "ok", "service": "FedXCollision API"})


@app.route("/api/simulation/state", methods=["GET"])
def get_simulation_state() -> Any:
    return jsonify(sim_controller.get_state())


@app.route("/api/simulation/scenarios", methods=["GET"])
def list_scenarios() -> Any:
    return jsonify({"scenarios": list(SCENARIOS.values()), "collision_labels": COLLISION_LABELS})


@app.route("/api/simulation/control", methods=["POST"])
def control_simulation() -> Any:
    body = _json_body()
    action = body.get("action")
    if action is not None and action not in ("start", "pause", "resume", "reset", "step", "toggle_agv"):
        raise BadRequest(f"Unknown action '{action}'")
    if body.get("scenario_id") is not None and body["scenario_id"] not in SCENARIOS:
        raise BadRequest(f"Unknown scenario_id '{body['scenario_id']}'. Expected one of {list(SCENARIOS)}")
    if body.get("active_model") is not None and body["active_model"] not in MODEL_TYPES:
        raise BadRequest(f"active_model must be one of {list(MODEL_TYPES)}")

    if action == "start":
        return jsonify(sim_controller.start())
    if action == "pause":
        return jsonify(sim_controller.pause())
    if action == "resume":
        return jsonify(sim_controller.resume())
    if action == "reset":
        return jsonify(sim_controller.reset())
    if action == "step":
        return jsonify(sim_controller.step_once(_num(body, "dt", 0.2, 0.01, 2.0, float)))
    if action == "toggle_agv":
        return jsonify(sim_controller.toggle_agv_pause(str(body.get("agv_id", ""))))

    return jsonify(
        sim_controller.configure(
            scenario_id=body.get("scenario_id"),
            agv_count=_num(body, "agv_count", None, 1, 5) if body.get("agv_count") is not None else None,
            speed_multiplier=_num(body, "speed_multiplier", None, 0.2, 4.0, float) if body.get("speed_multiplier") is not None else None,
            mode=body.get("mode"),
            active_model=body.get("active_model"),
            auto_start=bool(body.get("auto_start", False)),
        )
    )


@app.route("/api/dataset/summary", methods=["GET"])
def dataset_summary() -> Any:
    df = load_or_generate_dataset()
    limit = _num(request.args, "limit", 50, 10, 200)
    class_filter = request.args.get("class_id")
    filtered = df
    if class_filter is not None and class_filter != "" and class_filter != "all":
        filtered = df[df["collision_type"] == _num(request.args, "class_id", 0, 0, 4)]

    class_dist = [
        {
            "class_id": c,
            "class_name": COLLISION_LABELS[c],
            "count": int((df["collision_type"] == c).sum()),
        }
        for c in range(5)
    ]

    return jsonify({
        "total_rows": int(len(df)),
        "filtered_rows": int(len(filtered)),
        "columns": list(df.columns),
        "feature_columns": FEATURE_COLUMNS,
        "feature_sets": FEATURE_SETS,
        "class_distribution": class_dist,
        "provenance": "Synthetic, generated by the AGV kinematic simulation; labels from the rule-based labeller",
        "preview": filtered.head(limit).to_dict(orient="records"),
    })


@app.route("/api/dataset/generate", methods=["POST"])
def regenerate_dataset() -> Any:
    body = _json_body()
    samples_per_class = _num(body, "samples_per_class", 350, 50, 1000)
    seed = _num(body, "seed", 42, 0, 2**31 - 1)
    if not _training_lock.acquire(blocking=False):
        return jsonify({"error": "A training job is running; try again when it finishes"}), 409
    try:
        df = generate_dataset(samples_per_class=samples_per_class, seed=seed)
    finally:
        _training_lock.release()
    invalidate_ml_cache()
    invalidate_federated_cache()
    invalidate_shap_cache()
    return jsonify({
        "status": "generated",
        "models_stale": True,
        "note": "Saved models were trained on the previous dataset. Retrain (POST /api/ml/train, /api/federated/run) before reporting results.",
        "total_rows": int(len(df)),
        "samples_per_class": samples_per_class,
        "seed": seed,
        "path": DATASET_PATH,
    })


@app.route("/api/dataset/download", methods=["GET"])
def download_dataset() -> Any:
    load_or_generate_dataset()
    return send_file(DATASET_PATH, as_attachment=True, download_name="collision_dataset.csv")


@app.route("/api/ml/metrics", methods=["GET"])
def ml_metrics() -> Any:
    artifacts = load_ml_artifacts(_feature_set(request.args))
    return jsonify(artifacts["metrics"])


@app.route("/api/ml/train", methods=["POST"])
def ml_train() -> Any:
    body = _json_body()
    epochs = _num(body, "epochs", 35, 5, 80)
    seed = _num(body, "seed", 42, 0, 2**31 - 1)
    feature_set = _feature_set(body)
    if not _training_lock.acquire(blocking=False):
        return jsonify({"error": "A training job is already running"}), 409
    try:
        metrics = train_centralized_models(epochs=epochs, seed=seed, feature_set=feature_set)
    finally:
        _training_lock.release()
    invalidate_shap_cache()
    return jsonify(metrics)


@app.route("/api/ml/predict", methods=["POST"])
def ml_predict() -> Any:
    body = _json_body()
    model_type = _model_type(body)
    feature_set = _feature_set(body)
    features = body.get("features")
    if features is None:
        state = sim_controller.get_state()
        pairs = state["collisions"].get("pair_features", [])
        if not pairs:
            return jsonify({"error": "No active AGV pairs in current simulation"}), 400
        features = pairs[0]
    return jsonify(predict_from_features(features, model_type=model_type, feature_set=feature_set))


@app.route("/api/federated/results", methods=["GET"])
def federated_results() -> Any:
    with _fl_lock:
        status_copy = dict(_fl_status)
    results = load_or_run_federated_results(_feature_set(request.args))
    return jsonify({"job": status_copy, "results": results})


@app.route("/api/federated/run", methods=["POST"])
def federated_run() -> Any:
    body = _json_body()
    rounds = _num(body, "rounds", 8, 1, 25)
    local_epochs = _num(body, "local_epochs", 4, 1, 15)
    distribution = str(body.get("distribution", "iid")).lower()
    if distribution not in ("iid", "non-iid", "non_iid", "noniid"):
        raise BadRequest("distribution must be 'iid' or 'non-iid'")
    seed = _num(body, "seed", 42, 0, 2**31 - 1)
    feature_set = _feature_set(body)

    with _fl_lock:
        if _fl_status["status"] == "running":
            return jsonify({"error": "Federated training is already running", "job": _fl_status}), 409
        if not _training_lock.acquire(blocking=False):
            return jsonify({"error": "Centralised training is running; try again when it finishes"}), 409
        _fl_status.update({
            "status": "running",
            "current_round": 0,
            "total_rounds": rounds,
            "distribution": distribution,
            "feature_set": feature_set,
            "live_rounds": [],
            "error": None,
        })

    def _worker() -> None:
        try:
            def _on_round(entry: Dict[str, Any]) -> None:
                with _fl_lock:
                    _fl_status["current_round"] = entry["round"]
                    _fl_status["live_rounds"].append(entry)

            run_federated_training(
                rounds=rounds,
                local_epochs=local_epochs,
                distribution=distribution,
                seed=seed,
                progress_callback=_on_round,
                feature_set=feature_set,
            )
            invalidate_shap_cache()
            with _fl_lock:
                _fl_status["status"] = "completed"
        except Exception as exc:
            log.exception("Federated training failed")
            with _fl_lock:
                _fl_status["status"] = "error"
                _fl_status["error"] = str(exc)
        finally:
            _training_lock.release()

    threading.Thread(target=_worker, daemon=True).start()
    return jsonify({"status": "started", "rounds": rounds, "distribution": distribution, "feature_set": feature_set})


@app.route("/api/explain/live", methods=["GET", "POST"])
def explain_live() -> Any:
    body = _json_body()
    params = {**body, **request.args.to_dict()}
    model_type = _model_type(params)
    feature_set = _feature_set(params)
    sample_index = request.args.get("sample_index")

    if sample_index is not None and sample_index != "":
        df = load_or_generate_dataset()
        idx = _num(request.args, "sample_index", 0, 0, len(df) - 1)
        row = df.iloc[idx].to_dict()
        explanation = explain_prediction(row, model_type=model_type, feature_set=feature_set)
        explanation["source"] = f"dataset_row_{idx}"
        explanation["ground_truth_class"] = int(row["collision_type"])
        explanation["ground_truth_label"] = str(row["collision_label"])
        return jsonify(explanation)

    features = body.get("features")
    if features is None:
        state = sim_controller.get_state()
        pairs = state["collisions"].get("pair_features", [])
        if not pairs:
            return jsonify({"error": "No active AGV pair available to explain"}), 400
        # Pick highest-risk pair
        features = sorted(
            pairs,
            key=lambda p: (
                0 if p.get("severity") == "collision" else (1 if p.get("severity") == "potential" else 2),
                p.get("min_future_distance", 99.0),
            ),
        )[0]
        source = f"live_sim ({features['agv1_id']} vs {features['agv2_id']})"
    else:
        source = "custom_input"

    explanation = explain_prediction(features, model_type=model_type, feature_set=feature_set)
    explanation["source"] = source
    return jsonify(explanation)


@app.route("/api/explain/global", methods=["GET"])
def explain_global_route() -> Any:
    """Mean |SHAP| per feature on held-out test rows (cached after first call)."""
    model_type = _model_type(request.args)
    feature_set = _feature_set(request.args)
    n_rows = _num(request.args, "n_rows", 100, 10, 350)
    return jsonify(explain_global(model_type=model_type, feature_set=feature_set, n_rows=n_rows))


@app.route("/api/system/info", methods=["GET"])
def system_info() -> Any:
    """Versions, dataset provenance and whether saved models match the current dataset."""
    load_or_generate_dataset()
    dataset_sha = file_sha256(DATASET_PATH)
    meta = None
    if os.path.exists(METADATA_PATH):
        import json as _json
        with open(METADATA_PATH, "r", encoding="utf-8") as f:
            meta = _json.load(f)
    models = {}
    for fs in FEATURE_SETS:
        try:
            m = load_ml_artifacts(fs)["metrics"]
            trained_on = m.get("run_config", {}).get("dataset_sha256")
            models[fs] = {"trained_at_utc": m.get("run_config", {}).get("trained_at_utc"), "matches_current_dataset": trained_on == dataset_sha}
        except Exception as exc:  # pragma: no cover
            models[fs] = {"error": str(exc)}
    return jsonify({
        "project": "FedXCollision: An Explainable Federated Learning Framework for Industrial Collision Classification in Industry 4.0",
        "environment": environment_info(),
        "dataset": {"path": os.path.basename(DATASET_PATH), "sha256": dataset_sha, "metadata": meta},
        "models": models,
        "hardware": arduino_bridge.status(),
    })


@app.route("/api/hardware/status", methods=["GET"])
def hardware_status() -> Any:
    """Arduino link + latest validated sensor reading (null unless the link is live)."""
    return jsonify({**arduino_bridge.status(), "available_ports": arduino_bridge.list_ports()})


@app.route("/api/hardware/ports", methods=["GET"])
def hardware_ports() -> Any:
    return jsonify({"ports": arduino_bridge.list_ports()})


@app.route("/api/hardware/readings", methods=["GET"])
def hardware_readings() -> Any:
    """Recent distance readings from the connected Arduino (empty when offline)."""
    limit = _num(request.args, "limit", 120, 1, 300)
    return jsonify({"readings": arduino_bridge.readings(limit), "source": "arduino_ultrasonic"})


@app.route("/api/hardware/connect", methods=["POST"])
def hardware_connect() -> Any:
    body = _json_body()
    port = body.get("port")
    if not port or not isinstance(port, str):
        raise BadRequest("'port' is required, e.g. {\"port\": \"COM3\"}")
    baud = _num(body, "baud", 9600, 1200, 115200)
    status = arduino_bridge.connect(port, baud)
    return jsonify(status), (200 if status["connected"] else 502)


@app.route("/api/hardware/disconnect", methods=["POST"])
def hardware_disconnect() -> Any:
    return jsonify(arduino_bridge.disconnect())


@app.route("/api/hardware/mode", methods=["POST"])
def hardware_mode() -> Any:
    """{"mode": "sensor"} | {"mode": "manual", "level": "DANGER"} | {"mode": "simulation"}"""
    body = _json_body()
    return jsonify(arduino_bridge.set_mode(str(body.get("mode", "")), body.get("level")))


@app.route("/api/hardware/command", methods=["POST"])
def hardware_command() -> Any:
    """One-off PING or STATUS request to the Arduino."""
    body = _json_body()
    try:
        return jsonify(arduino_bridge.send_command(str(body.get("command", ""))))
    except RuntimeError as exc:
        return jsonify({"error": str(exc)}), 409


@app.route("/api/hardware/test", methods=["POST"])
def hardware_test() -> Any:
    """Test buttons: SAFE / WARNING / DANGER (manual mode) or AUTO (sensor only)."""
    body = _json_body()
    return jsonify(arduino_bridge.set_state(str(body.get("state", ""))))


if __name__ == "__main__":
    # Warm up ML & FL artifacts on startup
    load_ml_artifacts()
    load_or_run_federated_results()
    _port = os.environ.get("FEDX_SERIAL_PORT", "").strip()
    if _port:
        log.info("FEDX_SERIAL_PORT=%s: connecting Arduino", _port)
        arduino_bridge.connect(_port, int(os.environ.get("FEDX_SERIAL_BAUD", "9600")))
        _mode = os.environ.get("FEDX_HARDWARE_MODE", "sensor").strip().lower()
        if _mode in ("sensor", "simulation"):
            arduino_bridge.set_mode(_mode)
    app.run(host="127.0.0.1", port=int(os.environ.get("FEDX_API_PORT", "5000")), debug=False, threaded=True)

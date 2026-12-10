import React, { useEffect, useRef, useState } from 'react'
import {
  Play,
  Pause,
  RotateCcw,
  StepForward,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  Compass,
  Camera,
  Zap,
  Activity,
  Cpu,
  Eye,
  EyeOff,
  Box,
  Crosshair,
  Sparkles,
  CheckCircle2,
  X,
} from 'lucide-react'
import Warehouse3D from './Warehouse3D'

// Same 5-class palette as the rest of the platform (lib/severity CLASS_META)
const CLASS_BADGE = {
  0: 'bg-slate-500/15 text-slate-300 border-slate-500/40',
  1: 'bg-amber-500/20 text-amber-300 border-amber-500/45',
  2: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/45',
  3: 'bg-purple-500/20 text-purple-300 border-purple-500/45',
  4: 'bg-red-500/20 text-red-300 border-red-500/45',
}

const STATUS_DOT = {
  normal: 'bg-emerald-400 shadow-[0_0_8px_#22c55e]',
  potential: 'bg-yellow-400 shadow-[0_0_8px_#facc15] animate-pulse',
  collision: 'bg-red-500 shadow-[0_0_10px_#ef4444] animate-pulse',
}

export default function MonitoringView({
  simState,
  scenarios,
  selectedAgvId,
  onSelectAgv,
  cameraPreset,
  onCameraPreset,
  resetSignal,
  onResetCamera,
  onControl,
  onGenerateCollision,
  onNavigate,
  loadingAction,
}) {
  const [selectedObject, setSelectedObject] = useState(null)
  const [hudVisible, setHudVisible] = useState(true)
  const [completionBanner, setCompletionBanner] = useState(null)
  const completedScenarioKeyRef = useRef('')

  const sim = simState?.simulation || {}
  const wh = simState?.warehouse || {}
  const agvs = simState?.agvs || []
  const collisions = simState?.collisions || {}
  const alerts = collisions.alerts || []
  const mlPred = simState?.ml_prediction || null
  const eventLog = simState?.event_log || []

  const selectedAgv = agvs.find((a) => a.id === selectedAgvId) || agvs[0] || null
  const actualCount = collisions.actual_collisions || 0
  const potentialCount = collisions.potential_warnings || 0

  // Trigger Scenario Completion Notification when an actual collision is verified in collision_test mode
  useEffect(() => {
    const scKey = `${sim.scenario_id}-${sim.agv_count}`
    if (sim.sim_time === 0) {
      completedScenarioKeyRef.current = ''
      setCompletionBanner(null)
      return
    }
    if (
      sim.mode === 'collision_test' &&
      actualCount > 0 &&
      completedScenarioKeyRef.current !== scKey
    ) {
      const actualAlert = alerts.find((a) => a.severity === 'collision') || alerts[0]
      if (actualAlert) {
        completedScenarioKeyRef.current = scKey
        setCompletionBanner({
          className: actualAlert.class_name,
          agvs: actualAlert.agvs?.join(' & ') || '',
          location: actualAlert.location?.map((n) => Number(n).toFixed(1)).join(', ') || '',
          simTime: Number(sim.sim_time || 0).toFixed(1),
        })
      }
    }
  }, [sim.mode, sim.scenario_id, sim.agv_count, sim.sim_time, actualCount, alerts])

  return (
    <div className="flex-1 flex flex-col gap-2.5 min-h-0">
      {/* MAIN IMMERSIVE 3D VIEWPORT WITH FLOATING GAME HUD */}
      <div className="flex-1 relative rounded-2xl overflow-hidden border border-cyan-500/25 bg-[#040711] shadow-[0_0_40px_rgba(0,0,0,0.65)] min-h-[470px]">
        {/* 3D Canvas */}
        <div className="absolute inset-0">
          <Warehouse3D
            simState={simState}
            selectedAgvId={selectedAgvId}
            onSelectAgv={onSelectAgv}
            selectedObject={selectedObject}
            onSelectObject={setSelectedObject}
            cameraPreset={cameraPreset}
            resetSignal={resetSignal}
          />
        </div>

        {/* TOP-LEFT FLOATING TELEMETRY & TIMER */}
        <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2 pointer-events-none">
          <span className="px-3 py-1.5 rounded-lg hud-panel text-xs font-mono-tech text-cyan-300 flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${sim.running ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
            {sim.running ? 'ACTIVE' : 'PAUSED'}
          </span>

          <span className="px-3 py-1.5 rounded-lg hud-panel text-xs font-mono-tech text-slate-100">
            TIMER <strong className="text-cyan-300 ml-1">{Number(sim.sim_time || 0).toFixed(1)}s</strong>
          </span>

          <span className={`px-3 py-1.5 rounded-lg border text-xs font-semibold backdrop-blur-md ${CLASS_BADGE[collisions.dominant_class ?? 0]}`}>
            {collisions.dominant_class ?? 0} — {collisions.dominant_class_name || 'No Collision'}
          </span>

          <span
            title="AGV motion and collision classes come from the backend's rule-based kinematic simulation. The ML panel shows the selected model's prediction on the riskiest AGV pair."
            className="px-2.5 py-1.5 rounded-lg border border-violet-400/40 bg-violet-500/10 text-[10px] font-semibold tracking-wider text-violet-200"
          >
            SIMULATION · RULE-BASED KINEMATICS
          </span>

          <span className="hidden md:inline-flex px-2.5 py-1.5 rounded-lg hud-panel text-[11px] font-mono-tech text-slate-300">
            {wh.cols || 20}×{wh.rows || 14} · {(wh.shelves || []).length} Racks · {agvs.length} AGVs
          </span>
        </div>

        {/* TOP-RIGHT CAMERA MODES + HUD TOGGLE */}
        <div className="absolute top-3 right-3 z-10 flex flex-wrap items-center gap-1.5">
          <div className="flex flex-wrap items-center gap-1 hud-panel rounded-xl p-1">
            <Camera className="w-3.5 h-3.5 text-cyan-400 ml-1.5 mr-0.5" />
            {[
              { id: 'perspective', label: 'Orbit' },
              { id: 'top', label: 'Top' },
              { id: 'iso', label: 'Isometric' },
              { id: 'side', label: 'Side' },
              { id: 'follow', label: 'Follow AGV' },
            ].map((cam) => (
              <button
                key={cam.id}
                onClick={() => onCameraPreset(cam.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  cameraPreset === cam.id
                    ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/50 shadow-[0_0_10px_rgba(0,229,255,0.2)]'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                }`}
              >
                {cam.label}
              </button>
            ))}
            <button
              onClick={onResetCamera}
              title="Reset Camera"
              className="px-2 py-1 rounded-lg text-[11px] font-medium text-slate-300 hover:text-cyan-300 hover:bg-slate-800/70 flex items-center gap-1 cursor-pointer"
            >
              <Compass className="w-3 h-3" />
              Reset
            </button>
          </div>

          <button
            onClick={() => setHudVisible((v) => !v)}
            title={hudVisible ? 'Hide Floating Panels' : 'Show Floating Panels'}
            className="p-2 rounded-xl hud-panel text-slate-300 hover:text-cyan-300 cursor-pointer"
          >
            {hudVisible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        {/* SCENARIO COMPLETION NOTIFICATION (Top-Center) */}
        {completionBanner && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-20 w-[92%] max-w-lg hud-panel hud-panel-glow rounded-xl p-3 border-emerald-400/50 animate-fade-up">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5">
                  <div className="font-bold text-emerald-300 uppercase tracking-wider text-[11px]">
                    Collision Scenario Test Verified
                  </div>
                  <div className="text-slate-100">
                    Detected <strong>{completionBanner.className}</strong> ({completionBanner.agvs}) at ({completionBanner.location}) at T={completionBanner.simTime}s.
                  </div>
                </div>
              </div>
              <button
                onClick={() => setCompletionBanner(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-2.5 pl-7">
              <button
                onClick={onGenerateCollision}
                className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-orange-500 to-red-500 text-white text-[11px] font-semibold cursor-pointer"
              >
                Next Challenge
              </button>
              <button
                onClick={() => onNavigate?.('shap')}
                className="px-2.5 py-1 rounded-lg bg-purple-500/20 border border-purple-400/40 text-purple-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
              >
                <Sparkles className="w-3 h-3" /> Explain with SHAP
              </button>
              <button
                onClick={() => onControl({ action: 'reset' })}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] cursor-pointer"
              >
                Reset
              </button>
            </div>
          </div>
        )}

        {/* LEFT FLOATING HUD: WAREHOUSE OVERVIEW & SCENARIO SELECTOR */}
        {hudVisible && (
          <div className="hidden lg:flex flex-col gap-2.5 absolute top-14 left-3 z-10 w-60 max-h-[calc(100%-108px)] overflow-y-auto pr-0.5">
            {/* Mode Switch + Warehouse Overview */}
            <div className="hud-panel rounded-xl p-3 space-y-2.5">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <span>Operation Mode</span>
                <span className={sim.mode === 'collision_test' ? 'text-orange-400' : 'text-emerald-400'}>
                  {sim.mode === 'collision_test' ? 'CHALLENGE' : 'STANDARD'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1 bg-slate-950/90 p-1 rounded-lg border border-slate-800 text-[11px]">
                <button
                  onClick={() => onControl({ mode: 'normal', auto_start: false })}
                  className={`py-1 rounded font-medium cursor-pointer transition ${
                    sim.mode !== 'collision_test'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Normal
                </button>
                <button
                  onClick={() => onControl({ mode: 'collision_test', auto_start: false })}
                  className={`py-1 rounded font-medium cursor-pointer transition ${
                    sim.mode === 'collision_test'
                      ? 'bg-orange-500/25 text-orange-300 border border-orange-500/35'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Challenge
                </button>
              </div>
            </div>

            {/* Interactive Scenario Selector */}
            <div className="hud-panel rounded-xl p-3 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Interactive Scenarios
              </div>
              <div className="space-y-1">
                {scenarios.map((sc) => {
                  const active = sim.scenario_id === sc.id
                  return (
                    <button
                      key={sc.id}
                      onClick={() => onControl({ scenario_id: sc.id, auto_start: true })}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] border transition cursor-pointer flex items-center justify-between ${
                        active
                          ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-100 font-semibold shadow-[0_0_12px_rgba(0,229,255,0.16)]'
                          : 'bg-slate-950/60 border-slate-800/80 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                      }`}
                    >
                      <span className="truncate pr-2">{sc.name}</span>
                      <span className="text-[9px] font-mono-tech px-1.5 py-0.5 rounded bg-black/40 text-cyan-300">
                        C{sc.expected_class}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* RIGHT FLOATING HUD: AGV STATUS CARDS, COLLISION ALERTS, ML & OBJECT INSPECTOR */}
        {hudVisible && (
          <div className="hidden md:flex flex-col gap-2.5 absolute top-14 right-3 z-10 w-72 max-h-[calc(100%-70px)] overflow-y-auto pr-0.5">
            {/* Conflict Counters & Live ML Classifier */}
            <div className="hud-panel rounded-xl p-3 space-y-2.5">
              <div className="grid grid-cols-3 gap-1.5 text-center">
                <div className="rounded-lg bg-slate-950/80 border border-slate-800 py-1.5 px-1">
                  <div className="text-[10px] text-slate-400">AGVs</div>
                  <div className="text-base font-bold font-display text-cyan-300">{agvs.length}</div>
                </div>
                <div className="rounded-lg bg-slate-950/80 border border-yellow-500/25 py-1.5 px-1">
                  <div className="text-[10px] text-slate-400">Warnings</div>
                  <div className="text-base font-bold font-display text-yellow-400">{potentialCount}</div>
                </div>
                <div className="rounded-lg bg-slate-950/80 border border-red-500/30 py-1.5 px-1">
                  <div className="text-[10px] text-slate-400">Collisions</div>
                  <div className="text-base font-bold font-display text-red-400">{actualCount}</div>
                </div>
              </div>

              <div className="rounded-lg bg-slate-950/80 border border-blue-500/30 p-2 space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-blue-300 font-semibold flex items-center gap-1">
                    <Cpu className="w-3 h-3" /> LIVE ML CLASSIFIER
                  </span>
                  <select
                    value={sim.active_model || 'random_forest'}
                    onChange={(e) => onControl({ active_model: e.target.value })}
                    className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-[10px] text-slate-200 focus:outline-none"
                  >
                    <option value="random_forest">Random Forest</option>
                    <option value="centralized_mlp">Centralized MLP</option>
                    <option value="federated_mlp">Federated FedAvg</option>
                  </select>
                </div>
                {mlPred ? (
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-100 truncate pr-2" title={mlPred.agv_pair ? `Pair ${mlPred.agv_pair.join(' ↔ ')}` : undefined}>
                      {mlPred.predicted_class} — {mlPred.predicted_label}
                      {mlPred.agv_pair && <span className="text-slate-400 font-normal"> · {mlPred.agv_pair.join('↔')}</span>}
                      {typeof mlPred.agrees_with_rule === 'boolean' && (
                        <span className={`block text-[10px] font-normal ${mlPred.agrees_with_rule ? 'text-emerald-300' : 'text-amber-300'}`}>
                          {mlPred.agrees_with_rule ? '✓ agrees with rule detector' : `≠ rule detector says class ${mlPred.rule_class}`}
                        </span>
                      )}
                    </span>
                    <span className="font-mono-tech text-cyan-300 font-bold">
                      {(mlPred.confidence * 100).toFixed(1)}%
                    </span>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-500">Awaiting multi-AGV pair</div>
                )}
              </div>
            </div>

            {/* Collision Alert Panel */}
            <div className="hud-panel rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <span>Collision Alert Feed</span>
                {alerts.length === 0 ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-red-400 animate-pulse" />
                )}
              </div>
              {alerts.length === 0 ? (
                <div className="text-[11px] text-emerald-300/90 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-2">
                  All lanes clear. No predicted or active conflicts.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-36 overflow-y-auto pr-0.5">
                  {alerts.map((al, idx) => (
                    <div
                      key={idx}
                      className={`rounded-lg p-2 border text-[11px] ${
                        al.severity === 'collision'
                          ? 'bg-red-500/20 border-red-500/50 text-red-100'
                          : 'bg-yellow-500/15 border-yellow-500/40 text-yellow-100'
                      }`}
                    >
                      <div className="flex items-center justify-between font-semibold">
                        <span className="flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {al.class_name}
                        </span>
                        <span className="text-[9px] uppercase font-mono-tech px-1.5 py-0.5 rounded bg-black/40">
                          {al.severity}
                        </span>
                      </div>
                      <div className="text-[10px] opacity-90 mt-0.5">{al.message}</div>
                      <div className="text-[10px] font-mono-tech opacity-80 mt-0.5">
                        AGVs: {al.agvs.join(', ')} · TTC: {al.time_to_conflict}s
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* AGV Status Cards */}
            <div className="hud-panel rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <span>AGV Fleet Cards</span>
                <span className="text-cyan-400">Click to Select</span>
              </div>
              <div className="space-y-1.5">
                {agvs.map((agv) => {
                  const isSel = selectedAgv?.id === agv.id
                  return (
                    <div
                      key={agv.id}
                      onClick={() => onSelectAgv(agv.id)}
                      className={`rounded-lg p-2 border transition cursor-pointer flex items-center justify-between ${
                        isSel
                          ? 'bg-cyan-500/15 border-cyan-400/55'
                          : 'bg-slate-950/70 border-slate-800/90 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: agv.color }} />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                            {agv.name}
                            <span className={`w-1.5 h-1.5 rounded-full ${STATUS_DOT[agv.status] || STATUS_DOT.normal}`} />
                          </div>
                          <div className="text-[10px] font-mono-tech text-slate-400 truncate">
                            ({agv.x.toFixed(1)}, {agv.y.toFixed(1)}) · {agv.physical_speed.toFixed(1)} c/s
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            onSelectAgv(agv.id)
                            onCameraPreset('follow')
                          }}
                          title="Follow AGV"
                          className="p-1 rounded bg-slate-900 hover:bg-cyan-500/20 text-slate-400 hover:text-cyan-300 cursor-pointer"
                        >
                          <Crosshair className="w-3 h-3" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            onControl({ action: 'toggle_agv', agv_id: agv.id })
                          }}
                          className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-[10px] text-slate-300 cursor-pointer"
                        >
                          {agv.paused ? 'Go' : 'Hold'}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Clicked Warehouse Object Card */}
            {selectedObject && (
              <div className="hud-panel hud-panel-glow rounded-xl p-3 space-y-1.5 animate-fade-up">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-purple-300 flex items-center gap-1">
                    <Box className="w-3 h-3" /> Warehouse Object
                  </span>
                  <button
                    onClick={() => setSelectedObject(null)}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="text-xs font-bold text-white">{selectedObject.title}</div>
                <div className="text-[10px] font-mono-tech text-cyan-300 uppercase">
                  {selectedObject.type} · grid ({selectedObject.x}, {selectedObject.y})
                </div>
                <p className="text-[11px] text-slate-300 leading-snug">{selectedObject.details}</p>
              </div>
            )}
          </div>
        )}

        {/* BOTTOM-LEFT LEGEND */}
        <div className="absolute bottom-3 left-3 z-10 flex items-center gap-3 px-3 py-1.5 rounded-xl hud-panel text-[11px] text-slate-300 pointer-events-none">
          <span className="flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />SAFE</span>
          <span className="flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5 text-amber-400" />WARNING (potential)</span>
          <span className="flex items-center gap-1.5"><ShieldAlert className="w-3.5 h-3.5 text-red-500" />DANGER (collision)</span>
          <span className="text-slate-400 hidden sm:inline">| Click AGVs, Racks, Docks or Stations</span>
        </div>
      </div>

      {/* BOTTOM GAME CONTROL BAR */}
      <div className="hud-panel rounded-2xl p-3 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center shrink-0">
        {/* Playback & Challenge Controls */}
        <div className="lg:col-span-5 flex flex-wrap items-center gap-2">
          {!sim.running ? (
            <button
              onClick={() => onControl({ action: sim.sim_time > 0 ? 'resume' : 'start' })}
              disabled={loadingAction}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shadow-[0_0_20px_rgba(0,229,255,0.35)]"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {sim.sim_time > 0 ? 'Resume' : 'Start Simulation'}
            </button>
          ) : (
            <button
              onClick={() => onControl({ action: 'pause' })}
              disabled={loadingAction}
              className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5 fill-current" />
              Pause
            </button>
          )}

          <button
            onClick={() => onControl({ action: 'step', dt: 0.25 })}
            className="px-2.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
          >
            <StepForward className="w-3.5 h-3.5" />
            Step
          </button>

          <button
            onClick={() => {
              completedScenarioKeyRef.current = ''
              setCompletionBanner(null)
              onControl({ action: 'reset' })
            }}
            className="px-2.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Warehouse
          </button>

          <button
            onClick={onGenerateCollision}
            className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-orange-500 to-red-600 hover:from-orange-400 hover:to-red-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-[0_0_18px_rgba(239,68,68,0.35)]"
          >
            <Zap className="w-3.5 h-3.5" />
            Collision Challenge
          </button>
        </div>

        {/* Speed, AGV Count, Mobile Scenario Dropdown */}
        <div className="lg:col-span-3 flex flex-wrap items-center gap-4 text-xs">
          <div className="flex flex-col gap-1 min-w-[115px]">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>Speed</span>
              <span className="font-mono-tech text-cyan-300">{Number(sim.speed_multiplier || 1).toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min="0.25"
              max="3.0"
              step="0.25"
              value={sim.speed_multiplier || 1}
              onChange={(e) => onControl({ speed_multiplier: parseFloat(e.target.value) })}
              className="accent-cyan-400 cursor-pointer"
            />
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">AGVs</span>
            <div className="flex gap-1">
              {[2, 3, 4, 5].map((cnt) => (
                <button
                  key={cnt}
                  onClick={() => onControl({ agv_count: cnt })}
                  className={`w-6 h-6 rounded-lg text-xs font-mono-tech cursor-pointer border transition ${
                    sim.agv_count === cnt
                      ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200 font-bold'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cnt}
                </button>
              ))}
            </div>
          </div>

          <select
            value={sim.scenario_id || 'normal'}
            onChange={(e) => onControl({ scenario_id: e.target.value, auto_start: true })}
            className="lg:hidden bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-200"
          >
            {scenarios.map((sc) => (
              <option key={sc.id} value={sc.id}>{sc.name}</option>
            ))}
          </select>
        </div>

        {/* Collision Event Log */}
        <div className="lg:col-span-4 bg-slate-950/85 border border-slate-800 rounded-xl p-2 h-16 overflow-y-auto">
          <div className="flex items-center justify-between text-[10px] text-slate-400 mb-0.5">
            <span className="flex items-center gap-1 uppercase tracking-wider font-semibold">
              <Activity className="w-3 h-3 text-cyan-400" /> Collision Event Log
            </span>
            <span className="font-mono-tech">Tick #{sim.tick || 0}</span>
          </div>
          {eventLog.length === 0 ? (
            <div className="text-[11px] text-slate-500">No conflict transitions recorded yet.</div>
          ) : (
            <div className="space-y-0.5">
              {eventLog.slice(0, 6).map((ev) => (
                <div key={ev.id} className="text-[11px] font-mono-tech flex items-center gap-2 truncate">
                  <span className="text-slate-500">[{ev.sim_time.toFixed(1)}s]</span>
                  <span className={ev.severity === 'collision' ? 'text-red-400 font-semibold' : 'text-yellow-300'}>
                    {ev.class_name}
                  </span>
                  <span className="text-slate-400 truncate">{ev.agvs.join(' & ')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

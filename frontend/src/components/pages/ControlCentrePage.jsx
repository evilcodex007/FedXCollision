import React, { useEffect, useState } from 'react'
import {
  Box,
  AlertTriangle,
  Clock,
  MapPin,
  Bot,
  Cpu,
  Layers,
  ShieldCheck,
  ArrowLeftRight,
  Activity,
  Trophy,
  Maximize2,
} from 'lucide-react'
import Warehouse3D from '../Warehouse3D'
import { api } from '../../api/client'
import { Panel, SafetyBadge, StatCard, EmptyState } from '../ui/Primitives'
import { CLASS_META, MODEL_LABELS, overallSeverity, primaryAlert, severityOf } from '../../lib/severity'

// Nearest named zone to a grid location, from the backend's warehouse layout (no invented names).
function describeLocation(loc, warehouse) {
  if (!loc) return '—'
  const [x, y] = loc
  const zones = [
    ...(warehouse?.restricted_zones || []).map((z) => ({ name: z.name, cx: z.x, cy: z.y })),
    ...(warehouse?.loading_zones || []).map((z) => ({ name: z.name, cx: z.x + z.w / 2 - 0.5, cy: z.y + z.h / 2 - 0.5 })),
    ...(warehouse?.workstations || []).map((z) => ({ name: z.name, cx: z.x + z.w / 2 - 0.5, cy: z.y + z.h / 2 - 0.5 })),
  ]
  let best = null
  for (const z of zones) {
    const d = Math.hypot(z.cx - x, z.cy - y)
    if (d <= 1.6 && (!best || d < best.d)) best = { ...z, d }
  }
  const coords = `(x:${Number(x).toFixed(1)}, y:${Number(y).toFixed(1)})`
  return best ? `${best.name} ${coords}` : coords
}

export default function ControlCentrePage({
  simState,
  scenarios,
  selectedAgvId,
  onSelectAgv,
  cameraPreset,
  resetSignal,
  onControl,
  onNavigate,
}) {
  const [selectedObject, setSelectedObject] = useState(null)
  const [fl, setFl] = useState(null)
  const [flError, setFlError] = useState('')

  useEffect(() => {
    api.getFederatedResults().then(setFl).catch((e) => setFlError(e.message))
  }, [])

  const sim = simState?.simulation || {}
  const agvs = simState?.agvs || []
  const collisions = simState?.collisions || {}
  const alerts = collisions.alerts || []
  const pred = simState?.ml_prediction
  const events = simState?.event_log || []
  const top = primaryAlert(alerts)
  const floor = overallSeverity(collisions)
  const sev = severityOf(top?.severity || 'normal')
  const flClients = fl?.results?.clients || []
  const comparison = fl?.results?.centralized_comparison || {}
  const hasHazard = Object.values(comparison).some((m) => m && m.hazard_miss_rate != null)

  return (
    <div className="flex flex-col gap-3 min-h-0">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* 3D WAREHOUSE PANEL */}
        <section className="xl:col-span-8 2xl:col-span-9 hud-panel rounded-2xl p-3 flex flex-col min-h-[440px]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2.5">
            <h2 className="text-lg font-semibold font-display flex items-center gap-2 text-white">
              <Box className="w-5 h-5 text-slate-200" aria-hidden /> Warehouse Simulation (3D)
              <span className="text-[10px] font-semibold tracking-wider px-2 py-0.5 rounded border border-violet-400/40 bg-violet-500/10 text-violet-200">
                SIMULATION
              </span>
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-2 bg-slate-950/70 border border-slate-700/80 rounded-xl px-3 py-1.5">
                <span className="text-slate-400">Scenario:</span>
                <select
                  value={sim.scenario_id || 'normal'}
                  onChange={(e) => onControl({ scenario_id: e.target.value, auto_start: true })}
                  className="bg-transparent text-slate-100 focus:outline-none cursor-pointer"
                >
                  {scenarios.map((sc) => (
                    <option key={sc.id} value={sc.id} className="bg-slate-900">{sc.name}</option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2 bg-slate-950/70 border border-slate-700/80 rounded-xl px-3 py-1.5">
                <span className="text-slate-400">AGVs:</span>
                <select
                  value={sim.agv_count || agvs.length || 3}
                  onChange={(e) => onControl({ agv_count: Number(e.target.value) })}
                  className="bg-transparent text-slate-100 focus:outline-none cursor-pointer"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n} className="bg-slate-900">{n}</option>
                  ))}
                </select>
              </label>
              <button
                onClick={() => onNavigate('monitor')}
                title="Open the full simulation with camera modes and fleet controls"
                className="p-2 rounded-xl bg-slate-950/70 border border-slate-700/80 hover:border-cyan-400/60 text-slate-300 hover:text-cyan-200 cursor-pointer"
              >
                <Maximize2 className="w-4 h-4" aria-hidden />
                <span className="sr-only">Open full simulation</span>
              </button>
            </div>
          </div>
          <div className="relative flex-1 rounded-xl overflow-hidden border border-cyan-500/20 min-h-[380px]">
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
            <div className="absolute bottom-2 left-2 pointer-events-none">
              <SafetyBadge severity={floor} size="lg" />
            </div>
            {selectedObject && (
              <div className="absolute top-2 left-2 hud-panel rounded-lg px-3 py-2 text-xs max-w-xs">
                <div className="font-semibold text-white">{selectedObject.title}</div>
                <div className="text-slate-400">{selectedObject.details}</div>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT RAIL: COLLISION MONITOR + 5-CLASS CLASSIFICATION */}
        <div className="xl:col-span-4 2xl:col-span-3 flex flex-col gap-3">
          <Panel title="Collision Monitor" icon={AlertTriangle} iconClass="text-slate-200">
            {top ? (
              <>
                <div className={`rounded-xl border px-4 py-3 text-center ${sev.bg} ${sev.border}`}>
                  <div className={`font-semibold font-display flex items-center justify-center gap-2 ${sev.text}`}>
                    <sev.icon className="w-5 h-5" aria-hidden />
                    {top.severity === 'collision' ? 'Collision Detected' : 'Potential Conflict Detected'}
                  </div>
                  <div className="mt-1 text-white font-semibold flex items-center justify-center gap-2">
                    {(top.agvs || []).length === 2 ? (
                      <>
                        {top.agvs[0]} <ArrowLeftRight className="w-4 h-4" aria-hidden /> {top.agvs[1]}
                      </>
                    ) : (
                      <>{top.agvs?.[0]} ↔ shelf rack</>
                    )}
                  </div>
                  <div className="text-xs text-slate-300 mt-0.5">{top.class_name} · {sev.label}</div>
                </div>
                <dl className="mt-3 divide-y divide-slate-800/80 text-sm">
                  <div className="flex items-center justify-between py-2.5">
                    <dt className="flex items-center gap-2 text-slate-300"><Clock className="w-4 h-4" aria-hidden /> Time to Conflict</dt>
                    <dd className={`text-xl font-bold font-display ${sev.text}`}>
                      {Number(top.time_to_conflict ?? 0).toFixed(2)} <span className="text-sm">s</span>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <dt className="flex items-center gap-2 text-slate-300 shrink-0"><MapPin className="w-4 h-4" aria-hidden /> Location</dt>
                    <dd className="text-right text-slate-100 font-medium text-xs">{describeLocation(top.location, simState?.warehouse)}</dd>
                  </div>
                </dl>
                {alerts.length > 1 && (
                  <button onClick={() => onNavigate('collisions')} className="text-xs text-cyan-300 hover:underline cursor-pointer">
                    +{alerts.length - 1} more alert{alerts.length > 2 ? 's' : ''} in Collision Analytics
                  </button>
                )}
              </>
            ) : (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-4 text-center">
                <div className="font-semibold text-emerald-300 flex items-center justify-center gap-2">
                  <ShieldCheck className="w-5 h-5" aria-hidden /> SAFE · All lanes clear
                </div>
                <div className="text-xs text-slate-400 mt-1">No actual or predicted conflicts in the current tick.</div>
              </div>
            )}
          </Panel>

          <Panel
            title="Collision Classification (5-Class)"
            right={pred && <span className="text-[10px] text-slate-400 font-mono-tech">{MODEL_LABELS[pred.model_type] || pred.model_type}</span>}
          >
            {pred ? (
              <>
                <ul className="space-y-1">
                  {CLASS_META.map((c) => {
                    const p = pred.probabilities?.[c.name] ?? 0
                    const isTop = pred.predicted_class === c.id
                    return (
                      <li
                        key={c.id}
                        className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition ${
                          isTop ? 'bg-gradient-to-r from-blue-600/55 to-cyan-500/25 text-white shadow-[0_0_14px_rgba(59,130,246,0.25)]' : 'text-slate-300'
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: c.hex }} />
                        <span className="flex-1">{c.id === 0 ? c.name : c.name.replace(' Collision', '')}</span>
                        <span className="font-mono-tech">{p.toFixed(2)}</span>
                      </li>
                    )
                  })}
                </ul>
                {typeof pred.agrees_with_rule === 'boolean' && (
                  <div
                    className={`mt-2 text-[11px] rounded-lg px-2.5 py-1.5 border ${
                      pred.agrees_with_rule ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                    }`}
                  >
                    {pred.agrees_with_rule
                      ? 'Model agrees with the rule-based detector.'
                      : `Model disagrees with the rule-based detector (rule says ${CLASS_META[pred.rule_class]?.name ?? pred.rule_class}).`}
                  </div>
                )}
                <p className="text-[11px] text-slate-500 mt-2">
                  Model probabilities for the riskiest pair {pred.agv_pair ? `(${pred.agv_pair.join(' ↔ ')})` : ''}. Change the model in Live Simulation.
                </p>
              </>
            ) : (
              <EmptyState icon={Cpu}>No prediction yet: the model classifies AGV pairs, so it needs at least 2 AGVs.</EmptyState>
            )}
          </Panel>
        </div>
      </div>

      {/* KPI ROW */}
      <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-4 gap-3">
        <StatCard
          icon={Bot}
          tone="blue"
          label="Active AGVs"
          value={agvs.filter((a) => !a.paused).length}
          caption={`${agvs.length} on floor${agvs.some((a) => a.paused) ? ` · ${agvs.filter((a) => a.paused).length} on hold` : ''}`}
        />
        <StatCard
          icon={AlertTriangle}
          tone={alerts.length ? (collisions.actual_collisions ? 'red' : 'amber') : 'green'}
          label="Collision Alerts"
          value={alerts.length}
          valueClass={alerts.length ? severityOf(floor).text : 'text-emerald-300'}
          caption={`(${collisions.actual_collisions || 0} Actual | ${collisions.potential_warnings || 0} Potential)`}
        />
        <StatCard
          icon={Cpu}
          tone="cyan"
          label="Model Prediction"
          value={pred ? pred.predicted_label.replace(' Collision', '') : '—'}
          valueClass="text-cyan-300"
          caption={pred ? `(${(pred.confidence * 100).toFixed(1)}% Confidence)` : 'Awaiting an AGV pair'}
        />
        <StatCard
          icon={Layers}
          tone="violet"
          label="Warehouse Clients (FL)"
          value={fl ? flClients.length : '—'}
          caption={
            fl
              ? `(${flClients.map((c) => c.name.replace('Warehouse ', '')).join(', ')}) · ${fl.results?.rounds ?? '?'} rounds, ${(fl.results?.distribution || '').toUpperCase()}`
              : flError
                ? 'Federated results unavailable'
                : 'Loading…'
          }
        />
      </div>

      {/* SECONDARY ROW: events + model scoreboard */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Panel title="Recent Collision Events" icon={Activity} right={<span className="text-[11px] font-mono-tech text-slate-500">T = {Number(sim.sim_time || 0).toFixed(1)}s</span>}>
          {events.length === 0 ? (
            <EmptyState icon={ShieldCheck}>No conflict transitions recorded since the last reset.</EmptyState>
          ) : (
            <ul className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {events.slice(0, 10).map((ev) => (
                <li key={ev.id} className="flex items-center gap-2 text-xs">
                  <span className="font-mono-tech text-slate-500 w-14 shrink-0">{ev.sim_time.toFixed(1)}s</span>
                  <SafetyBadge severity={ev.severity} />
                  <span className="text-slate-200 truncate">{ev.class_name}</span>
                  <span className="text-slate-500 truncate ml-auto">{ev.agvs.join(' & ')}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Model Scoreboard (held-out test set)" icon={Trophy} iconClass="text-amber-300">
          {Object.keys(comparison).length ? (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-400 text-left border-b border-slate-800">
                  <th className="py-1.5 font-medium">Model</th>
                  <th className="py-1.5 font-medium text-right">Accuracy</th>
                  <th className="py-1.5 font-medium text-right">Macro F1</th>
                  {hasHazard && <th className="py-1.5 font-medium text-right" title="Share of hazard samples (classes 1-4) predicted as No Collision">Hazard miss</th>}
                </tr>
              </thead>
              <tbody className="font-mono-tech">
                {['random_forest', 'centralized_mlp', 'federated_mlp'].map((k) =>
                  comparison[k] ? (
                    <tr key={k} className="border-b border-slate-800/50">
                      <td className="py-2 font-sans text-slate-200">{MODEL_LABELS[k]}</td>
                      <td className="py-2 text-right text-cyan-300">{(comparison[k].accuracy * 100).toFixed(2)}%</td>
                      <td className="py-2 text-right text-violet-300">{(comparison[k].f1_score * 100).toFixed(2)}%</td>
                      {hasHazard && (
                        <td className="py-2 text-right text-amber-300">
                          {comparison[k].hazard_miss_rate == null ? '—' : `${(comparison[k].hazard_miss_rate * 100).toFixed(2)}%`}
                        </td>
                      )}
                    </tr>
                  ) : null,
                )}
              </tbody>
            </table>
          ) : (
            <EmptyState icon={Trophy}>{flError ? 'Model results unavailable while the backend is offline.' : 'Loading model results…'}</EmptyState>
          )}
          <p className="text-[11px] text-slate-500 mt-2">Metrics come from the last training runs saved by the backend; see Model Performance and Federated Learning for detail.</p>
        </Panel>
      </div>
    </div>
  )
}

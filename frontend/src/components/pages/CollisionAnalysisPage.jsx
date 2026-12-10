import React, { useEffect, useState } from 'react'
import { AlertTriangle, ShieldCheck, Clock, Crosshair, PieChart, BarChart3, Database } from 'lucide-react'
import { api } from '../../api/client'
import { BarList, Donut } from '../ui/Charts'
import { EmptyState, Panel } from '../ui/Primitives'
import { CLASS_META, SEVERITY } from '../../lib/severity'

// Colours come from lib/severity CLASS_META so every page uses the same 5-class palette.
const CATEGORIES = [
  { id: 0, name: 'No Collision', desc: 'Clear paths with sufficient spatial and temporal separation.' },
  { id: 1, name: 'Head-on Collision', desc: 'Opposing heading vectors (≥135°) on collinear/overlapping aisle.' },
  { id: 2, name: 'Cross Collision', desc: 'Intersecting trajectories (45°–135°) with overlapping arrival window.' },
  { id: 3, name: 'Node Occupancy', desc: 'Concurrent demand for shared waypoint or same-direction merge bottleneck.' },
  { id: 4, name: 'Shelf Occupancy', desc: 'AGV trajectory encroaching on occupied storage rack cell.' },
]

export default function CollisionAnalysisPage({ simState }) {
  const collisions = simState?.collisions || {}
  const pairs = collisions.pair_features || []
  const alerts = collisions.alerts || []
  const agvs = simState?.agvs || []
  const events = simState?.event_log || []
  const [dataset, setDataset] = useState(null)
  const [datasetError, setDatasetError] = useState('')

  useEffect(() => {
    api.getDatasetSummary('all', 10).then(setDataset).catch((e) => setDatasetError(e.message))
  }, [])

  const fleetStates = ['normal', 'potential', 'collision'].map((k) => ({
    label: SEVERITY[k].label,
    value: agvs.filter((a) => a.status === k).length,
    color: SEVERITY[k].hex,
  }))
  const eventsByClass = CLASS_META.filter((c) => c.id !== 0).map((c) => ({
    label: c.name,
    color: c.hex,
    value: events.filter((e) => e.class_id === c.id).length,
    hint: `${events.filter((e) => e.class_id === c.id && e.severity === 'collision').length} actual, ${events.filter((e) => e.class_id === c.id && e.severity === 'potential').length} potential`,
  }))

  return (
    <div className="space-y-4 overflow-y-auto pr-1">
      <div>
        <h2 className="text-xl font-bold font-display text-slate-100">Collision Analytics</h2>
        <p className="text-xs text-slate-400">
          5-class industrial conflict taxonomy combining trajectory lookahead, closest point of approach (CPA), arrival time overlap, and shelf occupancy.
        </p>
      </div>

      {/* 5 Taxonomy Cards */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
        {CATEGORIES.map((cat) => {
          const isDom = collisions.dominant_class === cat.id
          return (
            <div
              key={cat.id}
              className={`rounded-xl p-3 border transition ${isDom ? 'ring-2 ring-white/40' : 'opacity-85'}`}
              style={{ borderColor: `${CLASS_META[cat.id].hex}66`, background: `${CLASS_META[cat.id].hex}14` }}
            >
              <div className="flex items-center justify-between text-xs font-bold" style={{ color: CLASS_META[cat.id].hex }}>
                <span>Class {cat.id}</span>
                {isDom && <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/40 uppercase">Active</span>}
              </div>
              <div className="text-sm font-semibold text-slate-100 mt-1">{cat.name}</div>
              <p className="text-[11px] text-slate-300/80 mt-1 leading-relaxed">{cat.desc}</p>
            </div>
          )
        })}
      </div>

      {/* Analytics row: all values from the live simulation state or the dataset endpoint */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Panel title="Fleet Safety State (now)" icon={PieChart}>
          {agvs.length ? <Donut rows={fleetStates} centerLabel="AGVs" /> : <EmptyState>No AGVs reported by the simulation.</EmptyState>}
        </Panel>
        <Panel title="Events by Class (this session)" icon={BarChart3} right={<span className="text-[10px] text-slate-500">last {events.length} events since reset</span>}>
          {events.length ? <BarList rows={eventsByClass} /> : <EmptyState icon={ShieldCheck}>No conflict events since the last reset. Run a collision scenario to populate this.</EmptyState>}
        </Panel>
        <Panel title="Training Dataset Class Balance" icon={Database}>
          {dataset ? (
            <Donut
              rows={(dataset.class_distribution || []).map((d) => ({ label: d.class_name, value: d.count, color: CLASS_META[d.class_id]?.hex }))}
              centerLabel="samples"
            />
          ) : (
            <EmptyState>{datasetError ? `Dataset unavailable: ${datasetError}` : 'Loading dataset summary…'}</EmptyState>
          )}
        </Panel>
      </div>

      {/* Live Alerts Summary */}
      <div className="hud-panel rounded-xl p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-200 flex items-center gap-2">
            <Crosshair className="w-4 h-4 text-cyan-400" />
            Live Conflict Detections ({alerts.length})
          </span>
          <span className="text-xs font-mono-tech text-slate-400">
            Actual: <strong className="text-red-400">{collisions.actual_collisions || 0}</strong> · Potential:{' '}
            <strong className="text-yellow-400">{collisions.potential_warnings || 0}</strong>
          </span>
        </div>

        {alerts.length === 0 ? (
          <div className="flex items-center gap-2 text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg p-3">
            <ShieldCheck className="w-4 h-4" />
            No active or predicted conflicts in current simulation tick.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {alerts.map((al, i) => (
              <div
                key={i}
                className={`rounded-lg p-3 border text-xs ${
                  al.severity === 'collision'
                    ? 'bg-red-500/15 border-red-500/40'
                    : 'bg-yellow-500/15 border-yellow-500/35'
                }`}
              >
                <div className="flex items-center justify-between font-semibold text-slate-100">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    {al.class_id} — {al.class_name}
                  </span>
                  <span className="uppercase font-mono-tech text-[10px] px-2 py-0.5 rounded bg-black/40">
                    {al.severity}
                  </span>
                </div>
                <p className="text-slate-200/90 mt-1">{al.message}</p>
                <div className="flex items-center gap-4 text-[11px] font-mono-tech text-slate-300 mt-1.5">
                  <span>Location: ({al.location?.join(', ')})</span>
                  <span className="flex items-center gap-1">
                    <Clock className="w-3 h-3" /> TTC: {al.time_to_conflict}s
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Pairwise Time-Aware Feature Table */}
      <div className="hud-panel rounded-xl p-4 space-y-3">
        <div className="text-sm font-semibold text-slate-200">
          Pairwise Spatio-Temporal Feature Matrix (Live Simulation State)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 px-2.5">Pair</th>
                <th className="py-2 px-2.5">Dist Now</th>
                <th className="py-2 px-2.5">Min Future Dist</th>
                <th className="py-2 px-2.5">Time to CPA</th>
                <th className="py-2 px-2.5">Heading Angle</th>
                <th className="py-2 px-2.5">Route Overlap</th>
                <th className="py-2 px-2.5">Time Overlap</th>
                <th className="py-2 px-2.5">Node Occ.</th>
                <th className="py-2 px-2.5">Shelf Occ.</th>
                <th className="py-2 px-2.5">Class</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono-tech">
              {pairs.map((p, idx) => (
                <tr key={idx} className="hover:bg-slate-900/50">
                  <td className="py-2 px-2.5 font-semibold text-cyan-300">
                    {p.agv1_id} ↔ {p.agv2_id}
                  </td>
                  <td className="py-2 px-2.5">{p.current_distance.toFixed(2)}</td>
                  <td className="py-2 px-2.5 text-amber-300">{p.min_future_distance.toFixed(2)}</td>
                  <td className="py-2 px-2.5">{p.time_to_cpa.toFixed(2)}s</td>
                  <td className="py-2 px-2.5">{p.direction_angle_deg.toFixed(1)}°</td>
                  <td className="py-2 px-2.5">{p.route_overlap}</td>
                  <td className="py-2 px-2.5">{p.time_overlap.toFixed(2)}</td>
                  <td className="py-2 px-2.5">{p.node_occupancy.toFixed(1)}</td>
                  <td className="py-2 px-2.5">{p.shelf_occupancy.toFixed(2)}</td>
                  <td className="py-2 px-2.5">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] ${
                        p.severity === 'collision'
                          ? 'bg-red-500/25 text-red-300'
                          : p.severity === 'potential'
                            ? 'bg-yellow-500/25 text-yellow-300'
                            : 'bg-cyan-500/15 text-cyan-300'
                      }`}
                    >
                      {p.predicted_rule_class} ({p.severity})
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

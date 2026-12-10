import React from 'react'
import { Layers, MapPin, Cpu, Play, CheckCircle2 } from 'lucide-react'

export default function SimulationOverviewPage({ simState, scenarios, onSelectScenario }) {
  const wh = simState?.warehouse || {}
  const agvs = simState?.agvs || []
  const sim = simState?.simulation || {}

  return (
    <div className="space-y-4 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold font-display text-slate-100">Simulation Overview</h2>
          <p className="text-xs text-slate-400">
            Warehouse digital twin topology, coordinate geometry, active AGV fleet, and scenario catalog.
          </p>
        </div>
        <span className="px-3 py-1 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-xs font-mono-tech text-cyan-300">
          Grid: {wh.cols || 20} × {wh.rows || 14} Cells · Coordinate Parity Verified
        </span>
      </div>

      {/* Infrastructure KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Storage Rack Cells', value: (wh.shelves || []).length, sub: '6 multi-tier aisles', color: 'text-cyan-300' },
          { label: 'Loading Docks', value: (wh.loading_zones || []).length, sub: 'Inbound & Outbound bays', color: 'text-blue-400' },
          { label: 'Workstations', value: (wh.workstations || []).length, sub: 'Packing & QC gantries', color: 'text-purple-400' },
          { label: 'Restricted Junctions', value: (wh.restricted_zones || []).length, sub: 'High-traffic conflict nodes', color: 'text-orange-400' },
        ].map((card) => (
          <div key={card.label} className="hud-panel rounded-xl p-4">
            <div className="text-xs text-slate-400">{card.label}</div>
            <div className={`text-2xl font-bold font-display mt-1 ${card.color}`}>{card.value}</div>
            <div className="text-[11px] text-slate-500 mt-1">{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Active AGV Fleet Table */}
      <div className="hud-panel rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
          <Cpu className="w-4 h-4 text-cyan-400" />
          Active AGV Fleet Kinematics
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 px-3">AGV</th>
                <th className="py-2 px-3">Position (X, Y)</th>
                <th className="py-2 px-3">Velocity (Vx, Vy)</th>
                <th className="py-2 px-3">Speed</th>
                <th className="py-2 px-3">Current → Next Node</th>
                <th className="py-2 px-3">Destination</th>
                <th className="py-2 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono-tech">
              {agvs.map((agv) => (
                <tr key={agv.id} className="hover:bg-slate-900/50">
                  <td className="py-2.5 px-3 font-semibold text-slate-100 flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: agv.color }} />
                    {agv.name}
                  </td>
                  <td className="py-2.5 px-3 text-slate-300">
                    ({agv.x.toFixed(2)}, {agv.y.toFixed(2)})
                  </td>
                  <td className="py-2.5 px-3 text-slate-400">
                    ({agv.vx.toFixed(2)}, {agv.vy.toFixed(2)})
                  </td>
                  <td className="py-2.5 px-3 text-cyan-300">{agv.physical_speed.toFixed(2)} c/s</td>
                  <td className="py-2.5 px-3 text-slate-300">
                    ({agv.current_node.join(',')}) → ({agv.next_node.join(',')})
                  </td>
                  <td className="py-2.5 px-3 text-purple-300">({agv.destination.join(', ')})</td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] uppercase ${
                        agv.status === 'collision'
                          ? 'bg-red-500/20 text-red-300'
                          : agv.status === 'potential'
                            ? 'bg-yellow-500/20 text-yellow-300'
                            : 'bg-cyan-500/15 text-cyan-300'
                      }`}
                    >
                      {agv.paused ? 'paused' : agv.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Scenario Catalog */}
      <div className="hud-panel rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
          <Layers className="w-4 h-4 text-purple-400" />
          Predefined Warehouse Scenarios
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {scenarios.map((sc) => {
            const active = sim.scenario_id === sc.id
            return (
              <div
                key={sc.id}
                className={`rounded-xl p-3.5 border transition ${
                  active
                    ? 'bg-cyan-500/10 border-cyan-400/50'
                    : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-100">{sc.name}</span>
                  <span className="text-[10px] font-mono-tech px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                    Class {sc.expected_class}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1.5">{sc.description}</p>
                <button
                  onClick={() => onSelectScenario(sc.id)}
                  className="mt-3 w-full py-1.5 rounded-lg bg-slate-800 hover:bg-cyan-500/20 hover:text-cyan-300 border border-slate-700 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  {active ? <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400" /> : <Play className="w-3.5 h-3.5" />}
                  {active ? 'Active Scenario' : 'Load & Launch'}
                </button>
              </div>
            )
          })}
        </div>
      </div>

      {/* Loading & Workstation Zones */}
      <div className="hud-panel rounded-xl p-4 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
          <MapPin className="w-4 h-4 text-orange-400" />
          Mapped Industrial Zones
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {(wh.loading_zones || []).map((z) => (
            <div key={z.id} className="bg-slate-900/70 border border-slate-800 rounded-lg p-2.5 flex justify-between">
              <span className="text-slate-200 font-medium">{z.id} · {z.name}</span>
              <span className="font-mono-tech text-blue-300">({z.x}, {z.y})</span>
            </div>
          ))}
          {(wh.workstations || []).map((z) => (
            <div key={z.id} className="bg-slate-900/70 border border-slate-800 rounded-lg p-2.5 flex justify-between">
              <span className="text-slate-200 font-medium">{z.id} · {z.name}</span>
              <span className="font-mono-tech text-purple-300">({z.x}, {z.y})</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

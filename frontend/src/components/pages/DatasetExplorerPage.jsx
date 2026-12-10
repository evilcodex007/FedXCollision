import React, { useEffect, useState } from 'react'
import { Database, Download, RefreshCw } from 'lucide-react'
import { api } from '../../api/client'
import { ErrorState, LoadingState } from '../ui/Primitives'

export default function DatasetExplorerPage() {
  const [summary, setSummary] = useState(null)
  const [classFilter, setClassFilter] = useState('all')
  const [samplesPerClass, setSamplesPerClass] = useState(350)
  const [seed, setSeed] = useState(42)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')

  const loadSummary = async (cls = classFilter) => {
    try {
      const res = await api.getDatasetSummary(cls, 60)
      setSummary(res)
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }

  useEffect(() => {
    loadSummary()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleGenerate = async () => {
    setGenerating(true)
    setError('')
    try {
      await api.generateDataset(samplesPerClass, seed)
      await loadSummary(classFilter)
    } catch (e) {
      setError(e.message)
    } finally {
      setGenerating(false)
    }
  }

  if (!summary) {
    return error ? <ErrorState message={error} onRetry={() => loadSummary()} /> : <LoadingState label="Loading simulation dataset…" />
  }

  const dist = summary.class_distribution || []
  const maxDist = Math.max(1, ...dist.map((d) => d.count))
  const previewCols = [
    'agv1_id',
    'agv2_id',
    'current_distance',
    'min_future_distance',
    'direction_angle_deg',
    'route_overlap',
    'time_overlap',
    'node_occupancy',
    'shelf_occupancy',
    'collision_type',
    'collision_label',
  ]

  return (
    <div className="space-y-4 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold font-display text-slate-100">Dataset Explorer</h2>
          <p className="text-xs text-slate-400">
            Reproducible synthetic CSV dataset generated directly from simulation trajectories and time-aware conflict rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5">
            <span className="text-slate-400">Per Class</span>
            <input
              type="number"
              min="50"
              max="1000"
              step="50"
              value={samplesPerClass}
              onChange={(e) => setSamplesPerClass(Number(e.target.value))}
              className="w-14 bg-transparent text-cyan-300 font-mono-tech focus:outline-none"
            />
          </label>
          <label className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5">
            <span className="text-slate-400">Seed</span>
            <input
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
              className="w-12 bg-transparent text-cyan-300 font-mono-tech focus:outline-none"
            />
          </label>
          <button
            onClick={handleGenerate}
            disabled={generating}
            className="px-3 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
            Regenerate CSV
          </button>
          <a
            href="/api/dataset/download"
            className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-cyan-400" />
            Export CSV
          </a>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-300">{error}</div>
      )}

      {/* Class Distribution */}
      <div className="hud-panel rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-200 flex items-center gap-2">
            <Database className="w-4 h-4 text-cyan-400" />
            Class Distribution (Total Rows: {summary.total_rows})
          </span>
          <select
            value={classFilter}
            onChange={(e) => {
              setClassFilter(e.target.value)
              loadSummary(e.target.value)
            }}
            className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-200"
          >
            <option value="all">All 5 Classes</option>
            {dist.map((d) => (
              <option key={d.class_id} value={d.class_id}>
                Class {d.class_id} — {d.class_name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
          {dist.map((d) => (
            <div key={d.class_id} className="bg-slate-900/80 border border-slate-800 rounded-lg p-3 space-y-1.5">
              <div className="text-[11px] text-slate-400">Class {d.class_id}</div>
              <div className="text-xs font-semibold text-slate-100 truncate">{d.class_name}</div>
              <div className="text-lg font-bold font-mono-tech text-cyan-300">{d.count}</div>
              <div className="h-1.5 bg-slate-950 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-500 to-blue-500"
                  style={{ width: `${(d.count / maxDist) * 100}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* CSV Preview Table */}
      <div className="hud-panel rounded-xl p-4 space-y-2">
        <div className="text-sm font-semibold text-slate-200">
          Dataset Preview ({summary.preview?.length || 0} of {summary.filtered_rows} matching rows)
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-950">
              <tr className="border-b border-slate-800 text-slate-400">
                {previewCols.map((col) => (
                  <th key={col} className="py-2 px-2.5 font-mono-tech text-[11px]">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono-tech text-[11px]">
              {(summary.preview || []).map((row, idx) => (
                <tr key={idx} className="hover:bg-slate-900/50">
                  {previewCols.map((col) => (
                    <td key={col} className="py-1.5 px-2.5 text-slate-300 whitespace-nowrap">
                      {typeof row[col] === 'number' && !Number.isInteger(row[col])
                        ? row[col].toFixed(3)
                        : String(row[col])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

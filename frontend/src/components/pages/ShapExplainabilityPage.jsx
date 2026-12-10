import React, { useEffect, useState } from 'react'
import { Sparkles, RefreshCw, Globe2 } from 'lucide-react'
import { api } from '../../api/client'
import { BarList } from '../ui/Charts'
import { Panel, EmptyState } from '../ui/Primitives'
import { CLASS_META } from '../../lib/severity'

// Global importance: mean |SHAP| over held-out test rows (v2 backend: GET /api/explain/global).
function GlobalShapPanel({ modelType }) {
  const [state, setState] = useState({ phase: 'idle' })
  const load = async () => {
    setState({ phase: 'loading' })
    try {
      const data = await api.getGlobalShap(modelType, 100)
      setState({ phase: 'ok', data })
    } catch (e) {
      setState({ phase: e.status === 404 ? 'unsupported' : 'error', message: e.message })
    }
  }
  useEffect(() => {
    // TreeSHAP is fast, so load it straight away; KernelSHAP on the MLPs waits for a click.
    if (modelType === 'random_forest') load()
    else setState({ phase: 'idle' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelType])

  const rows = (state.data?.global_importance || []).slice(0, 12).map((f) => {
    const byClass = Object.entries(f.by_class || {}).sort((a, b) => b[1] - a[1])
    return {
      label: f.feature,
      value: f.mean_abs_shap,
      hint: byClass.length ? `Strongest for ${byClass[0][0]} (${byClass[0][1]})` : undefined,
      color: byClass.length ? CLASS_META.find((c) => c.name === byClass[0][0])?.hex : undefined,
    }
  })

  return (
    <Panel
      title="Global Feature Importance (mean |SHAP|)"
      icon={Globe2}
      iconClass="text-violet-400"
      right={
        state.phase !== 'unsupported' && (
          <button onClick={load} disabled={state.phase === 'loading'} className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-cyan-400/60 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
            <RefreshCw className={`w-3.5 h-3.5 ${state.phase === 'loading' ? 'animate-spin' : ''}`} />
            {state.phase === 'ok' ? 'Recompute' : 'Compute'}
          </button>
        )
      }
    >
      {state.phase === 'idle' && <EmptyState>KernelSHAP over 100 test rows can take a while for the MLP models. Press Compute.</EmptyState>}
      {state.phase === 'loading' && <EmptyState>Computing SHAP values on the held-out test split…</EmptyState>}
      {state.phase === 'unsupported' && <EmptyState>Needs the v2 backend (GET /api/explain/global). Per-prediction explanations below still work.</EmptyState>}
      {state.phase === 'error' && <EmptyState>Could not compute: {state.message}</EmptyState>}
      {state.phase === 'ok' && (
        <>
          <BarList rows={rows} format={(v) => v.toFixed(4)} />
          <p className="text-[11px] text-slate-500 mt-3">
            {state.data.explainer_method} · {state.data.rows_explained} rows from the {state.data.source}. Bar colour marks the class each feature matters most for; hover a bar for the value.
          </p>
        </>
      )}
    </Panel>
  )
}

export default function ShapExplainabilityPage() {
  const [modelType, setModelType] = useState('random_forest')
  const [sourceMode, setSourceMode] = useState('live') // live | sample
  const [sampleIndex, setSampleIndex] = useState(0)
  const [explanation, setExplanation] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const fetchExplanation = async (mType = modelType, sMode = sourceMode, sIdx = sampleIndex) => {
    setLoading(true)
    setError('')
    try {
      const res = await api.getShapExplanation(mType, sMode === 'sample' ? sIdx : '')
      setExplanation(res)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchExplanation()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const topFeatures = explanation?.top_features || []
  const maxAbs = Math.max(0.001, ...topFeatures.map((f) => f.abs_shap))

  return (
    <div className="space-y-4 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold font-display text-slate-100">SHAP Explainable AI</h2>
          <p className="text-xs text-slate-400">
            Real feature-level Shapley attribution explaining live warehouse predictions and dataset samples.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={modelType}
            onChange={(e) => {
              setModelType(e.target.value)
              fetchExplanation(e.target.value, sourceMode, sampleIndex)
            }}
            className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-200"
          >
            <option value="random_forest">Random Forest (TreeSHAP)</option>
            <option value="centralized_mlp">Centralized PyTorch MLP (KernelSHAP)</option>
            <option value="federated_mlp">Federated Global MLP (KernelSHAP)</option>
          </select>

          <select
            value={sourceMode}
            onChange={(e) => {
              setSourceMode(e.target.value)
              fetchExplanation(modelType, e.target.value, sampleIndex)
            }}
            className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-200"
          >
            <option value="live">Live Simulation Pair</option>
            <option value="sample">Dataset Sample Row</option>
          </select>

          {sourceMode === 'sample' && (
            <input
              type="number"
              min="0"
              max="1749"
              value={sampleIndex}
              onChange={(e) => setSampleIndex(Number(e.target.value))}
              className="w-20 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 font-mono-tech text-cyan-300"
            />
          )}

          <button
            onClick={() => fetchExplanation()}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Explain Prediction
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-300">{error}</div>
      )}

      {explanation && (
        <>
          {/* Prediction Summary */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="hud-panel rounded-xl p-4 md:col-span-2">
              <div className="text-xs text-slate-400">Predicted Collision Class ({explanation.source})</div>
              <div className="text-2xl font-bold font-display text-cyan-300 mt-1">
                {explanation.predicted_class} — {explanation.predicted_label}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">{explanation.explainer_method}</div>
              {explanation.ground_truth_label && (
                <div className="text-[11px] font-mono-tech text-emerald-300 mt-1">
                  Ground Truth: {explanation.ground_truth_class} — {explanation.ground_truth_label}
                </div>
              )}
            </div>

            <div className="hud-panel rounded-xl p-4">
              <div className="text-xs text-slate-400">Model Confidence</div>
              <div className="text-2xl font-bold font-display text-emerald-400 mt-1">
                {(explanation.confidence * 100).toFixed(2)}%
              </div>
              <div className="text-[11px] font-mono-tech text-slate-400 mt-1">
                Base Value: {explanation.base_value}
              </div>
            </div>

            <div className="hud-panel rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-400 mb-1">Class Probabilities</div>
              {Object.entries(explanation.probabilities || {}).map(([label, prob]) => (
                <div key={label} className="flex items-center justify-between text-[11px] font-mono-tech">
                  <span className="text-slate-300 truncate pr-2">{label}</span>
                  <span className="text-cyan-300">{(prob * 100).toFixed(1)}%</span>
                </div>
              ))}
            </div>
          </div>

          {/* Diverging SHAP Feature Contribution Chart */}
          <div className="hud-panel rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-cyan-400" />
                Top Contributing Features (SHAP Impact on Predicted Class)
              </span>
              <div className="flex items-center gap-4 text-[11px]">
                <span className="flex items-center gap-1.5 text-cyan-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-cyan-400" /> Pushes Toward Class (+)
                </span>
                <span className="flex items-center gap-1.5 text-orange-300">
                  <span className="w-2.5 h-2.5 rounded-sm bg-orange-500" /> Pushes Away (-)
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              {topFeatures.map((feat) => {
                const pct = Math.min(100, (feat.abs_shap / maxAbs) * 100)
                const pos = feat.shap_value >= 0
                return (
                  <div key={feat.feature} className="grid grid-cols-12 items-center gap-3 text-xs">
                    <div className="col-span-4 sm:col-span-3 font-mono-tech text-slate-200 truncate">
                      {feat.feature}
                      <span className="text-slate-500 ml-1.5">={feat.value}</span>
                    </div>

                    {/* Diverging Bar */}
                    <div className="col-span-6 sm:col-span-7 grid grid-cols-2 items-center h-5 bg-slate-950/80 rounded border border-slate-800/80 px-1">
                      <div className="flex justify-end pr-0.5 border-r border-slate-700 h-full items-center">
                        {!pos && (
                          <div
                            className="h-3 rounded-l bg-gradient-to-l from-orange-500 to-red-500"
                            style={{ width: `${pct}%` }}
                          />
                        )}
                      </div>
                      <div className="flex justify-start pl-0.5 h-full items-center">
                        {pos && (
                          <div
                            className="h-3 rounded-r bg-gradient-to-r from-blue-500 to-cyan-400"
                            style={{ width: `${pct}%` }}
                          />
                        )}
                      </div>
                    </div>

                    <div
                      className={`col-span-2 text-right font-mono-tech ${
                        pos ? 'text-cyan-300' : 'text-orange-300'
                      }`}
                    >
                      {pos ? '+' : ''}
                      {feat.shap_value.toFixed(4)}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </>
      )}

      <GlobalShapPanel modelType={modelType} />
    </div>
  )
}

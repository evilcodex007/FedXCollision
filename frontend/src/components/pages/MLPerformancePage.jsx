import React, { useEffect, useState } from 'react'
import { Cpu, RefreshCw, BarChart3 } from 'lucide-react'
import { api } from '../../api/client'
import { LineChart } from '../ui/Charts'
import { ErrorState, LoadingState } from '../ui/Primitives'

export default function MLPerformancePage() {
  const [metrics, setMetrics] = useState(null)
  const [selectedModel, setSelectedModel] = useState('random_forest')
  const [training, setTraining] = useState(false)
  const [error, setError] = useState('')

  const loadMetrics = async () => {
    try {
      const data = await api.getMLMetrics()
      setMetrics(data)
    } catch (e) {
      setError(e.message)
    }
  }

  useEffect(() => {
    loadMetrics()
  }, [])

  const handleRetrain = async () => {
    setTraining(true)
    setError('')
    try {
      const updated = await api.trainML(35, 42)
      setMetrics(updated)
    } catch (e) {
      setError(e.message)
    } finally {
      setTraining(false)
    }
  }

  if (!metrics) {
    return error ? <ErrorState message={error} onRetry={() => { setError(''); loadMetrics() }} /> : <LoadingState label="Loading ML evaluation metrics…" />
  }

  const activeData = metrics[selectedModel] || metrics.random_forest
  const cm = activeData.confusion_matrix || []
  const maxCm = Math.max(1, ...cm.flat())
  const classLabels = metrics.class_labels || {}
  const importances = metrics.random_forest?.feature_importances || []
  const maxImportance = Math.max(1e-9, ...importances.map((i) => i.importance))

  return (
    <div className="space-y-4 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold font-display text-slate-100">Model Performance</h2>
          <p className="text-xs text-slate-400">
            Centralized Random Forest baseline & PyTorch MLP classifier trained on {metrics.train_rows} samples and evaluated on {metrics.test_rows} held-out test samples.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex bg-slate-900 border border-slate-700 rounded-lg p-0.5 text-xs">
            <button
              onClick={() => setSelectedModel('random_forest')}
              className={`px-3 py-1.5 rounded-md cursor-pointer transition ${
                selectedModel === 'random_forest' ? 'bg-cyan-500/25 text-cyan-200 font-semibold' : 'text-slate-400'
              }`}
            >
              Random Forest
            </button>
            <button
              onClick={() => setSelectedModel('centralized_mlp')}
              className={`px-3 py-1.5 rounded-md cursor-pointer transition ${
                selectedModel === 'centralized_mlp' ? 'bg-blue-500/25 text-blue-200 font-semibold' : 'text-slate-400'
              }`}
            >
              PyTorch MLP
            </button>
          </div>

          <button
            onClick={handleRetrain}
            disabled={training}
            className="px-3 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${training ? 'animate-spin' : ''}`} />
            {training ? 'Training...' : 'Retrain Models'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-300">{error}</div>
      )}

      {/* Top Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Test Accuracy', val: activeData.accuracy, color: 'text-cyan-300' },
          { label: 'Macro Precision', val: activeData.precision, color: 'text-blue-400' },
          { label: 'Macro Recall', val: activeData.recall, color: 'text-purple-400' },
          { label: 'Macro F1-Score', val: activeData.f1_score, color: 'text-emerald-400' },
        ].map((m) => (
          <div key={m.label} className="hud-panel rounded-xl p-4">
            <div className="text-xs text-slate-400">{m.label}</div>
            <div className={`text-2xl font-bold font-display mt-1 ${m.color}`}>
              {(m.val * 100).toFixed(2)}%
            </div>
            <div className="text-[11px] font-mono-tech text-slate-500 mt-1">raw: {m.val}</div>
          </div>
        ))}
      </div>

      {/* Safety view (v2 backend metrics): only shown when the backend reports them */}
      {(activeData.hazard_miss_rate != null || activeData.false_alarm_rate != null) && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {activeData.hazard_miss_rate != null && (
            <div className="hud-panel rounded-xl p-4 border-amber-500/30">
              <div className="text-xs text-slate-400">Hazard Miss Rate</div>
              <div className="text-2xl font-bold font-display mt-1 text-amber-300">{(activeData.hazard_miss_rate * 100).toFixed(2)}%</div>
              <div className="text-[11px] text-slate-500 mt-1">
                Hazards (classes 1–4) predicted as No Collision
                {activeData.hazard_total != null && ` · ${activeData.hazard_missed}/${activeData.hazard_total}`}
              </div>
            </div>
          )}
          {activeData.false_alarm_rate != null && (
            <div className="hud-panel rounded-xl p-4">
              <div className="text-xs text-slate-400">False Alarm Rate</div>
              <div className="text-2xl font-bold font-display mt-1 text-slate-100">{(activeData.false_alarm_rate * 100).toFixed(2)}%</div>
              <div className="text-[11px] text-slate-500 mt-1">No Collision samples flagged as a hazard</div>
            </div>
          )}
          {activeData.roc_auc_ovr_macro != null && (
            <div className="hud-panel rounded-xl p-4">
              <div className="text-xs text-slate-400">ROC-AUC (one-vs-rest, macro)</div>
              <div className="text-2xl font-bold font-display mt-1 text-cyan-300">{Number(activeData.roc_auc_ovr_macro).toFixed(4)}</div>
              <div className="text-[11px] text-slate-500 mt-1">Weighted F1: {activeData.f1_weighted != null ? `${(activeData.f1_weighted * 100).toFixed(2)}%` : '—'}</div>
            </div>
          )}
        </div>
      )}

      {/* Confusion Matrix + Per-Class Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 hud-panel rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Cpu className="w-4 h-4 text-cyan-400" />
            5-Class Confusion Matrix ({selectedModel === 'random_forest' ? 'Random Forest' : 'PyTorch MLP'})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-center text-xs font-mono-tech">
              <thead>
                <tr className="text-slate-400">
                  <th className="p-1.5 text-left">True \ Pred</th>
                  {[0, 1, 2, 3, 4].map((c) => (
                    <th key={c} className="p-1.5">C{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cm.map((row, rIdx) => (
                  <tr key={rIdx}>
                    <td className="p-1.5 text-left text-slate-300 font-sans">
                      C{rIdx}: {classLabels[String(rIdx)]}
                    </td>
                    {row.map((val, cIdx) => {
                      const intensity = val / maxCm
                      const isDiag = rIdx === cIdx
                      return (
                        <td
                          key={cIdx}
                          className="p-2 border border-slate-800 rounded"
                          style={{
                            backgroundColor: isDiag
                              ? `rgba(0, 229, 255, ${0.12 + intensity * 0.5})`
                              : val > 0
                                ? `rgba(239, 68, 68, ${0.15 + intensity * 0.45})`
                                : 'rgba(15, 23, 42, 0.5)',
                          }}
                        >
                          {val}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-6 hud-panel rounded-xl p-4 space-y-3">
          <div className="text-sm font-semibold text-slate-200">Per-Class Evaluation Metrics</div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2">Class</th>
                <th className="py-2">Precision</th>
                <th className="py-2">Recall</th>
                <th className="py-2">F1-Score</th>
                <th className="py-2">Support</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono-tech">
              {(activeData.per_class || []).map((row) => (
                <tr key={row.class_id}>
                  <td className="py-2 font-sans text-slate-200">
                    {row.class_id} — {row.class_name}
                  </td>
                  <td className="py-2 text-cyan-300">{(row.precision * 100).toFixed(1)}%</td>
                  <td className="py-2 text-blue-300">{(row.recall * 100).toFixed(1)}%</td>
                  <td className="py-2 text-emerald-300">{(row.f1 * 100).toFixed(1)}%</td>
                  <td className="py-2 text-slate-400">{row.support}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Feature Importance + MLP Training Curve */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 hud-panel rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <BarChart3 className="w-4 h-4 text-purple-400" />
            Random Forest Top Feature Importances
          </div>
          <div className="space-y-2">
            {importances.slice(0, 10).map((item) => (
              <div key={item.feature} className="space-y-1">
                <div className="flex justify-between text-xs font-mono-tech">
                  <span className="text-slate-300">{item.feature}</span>
                  <span className="text-cyan-300">{(item.importance * 100).toFixed(2)}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-blue-500"
                    style={{ width: `${(item.importance / maxImportance) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 hud-panel rounded-xl p-4 space-y-3">
          <div className="text-sm font-semibold text-slate-200">Centralized PyTorch MLP Training Curve</div>
          {(metrics.centralized_mlp?.history || []).length > 1 && (
            <LineChart
              xLabel="Epoch"
              yDomain={[0, 1]}
              formatY={(v) => `${(v * 100).toFixed(0)}%`}
              series={[{ name: 'Validation accuracy', color: '#22d3ee', points: metrics.centralized_mlp.history.map((p) => ({ x: p.epoch, y: p.val_accuracy })) }]}
            />
          )}
          <div className="space-y-2 text-xs font-mono-tech max-h-48 overflow-y-auto pr-1">
            {(metrics.centralized_mlp?.history || []).map((pt) => (
              <div key={pt.epoch} className="flex items-center gap-3">
                <span className="w-16 text-slate-400">Epoch {pt.epoch}</span>
                <div className="flex-1 h-2 bg-slate-900 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-purple-500 to-cyan-400"
                    style={{ width: `${pt.val_accuracy * 100}%` }}
                  />
                </div>
                <span className="w-16 text-right text-cyan-300">{(pt.val_accuracy * 100).toFixed(1)}%</span>
                <span className="w-16 text-right text-orange-300">L:{pt.loss.toFixed(3)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

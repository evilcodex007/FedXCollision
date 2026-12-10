import React, { useEffect, useState } from 'react'
import { Network, Play, Server, Warehouse, RefreshCw } from 'lucide-react'
import { api } from '../../api/client'
import FederatedNetwork from '../FederatedNetwork'
import { LineChart } from '../ui/Charts'
import { ErrorState, LoadingState, Panel } from '../ui/Primitives'
import { useSettings } from '../../context/Settings'

export default function FederatedMonitorPage() {
  const [data, setData] = useState(null)
  const [distribution, setDistribution] = useState('iid')
  const [rounds, setRounds] = useState(8)
  const [localEpochs, setLocalEpochs] = useState(4)
  const [error, setError] = useState('')
  const { settings } = useSettings()

  const loadData = async () => {
    try {
      const res = await api.getFederatedResults()
      setData(res)
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  const isRunning = data?.job?.status === 'running'

  useEffect(() => {
    if (!isRunning) return
    const timer = setInterval(loadData, 1000)
    return () => clearInterval(timer)
  }, [isRunning])

  const handleRun = async () => {
    setError('')
    try {
      await api.runFederated(rounds, localEpochs, distribution, 42)
      await loadData()
    } catch (e) {
      setError(e.message)
    }
  }

  if (!data) {
    return error ? <ErrorState message={error} onRetry={loadData} /> : <LoadingState label="Loading federated learning results…" />
  }

  const results = data.results || {}
  const job = data.job || {}
  const clients = results.clients || []
  const roundHistory = isRunning && job.live_rounds?.length ? job.live_rounds : results.round_history || []
  const comparison = results.centralized_comparison || {}

  return (
    <div className="space-y-4 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold font-display text-slate-100">Federated Learning Monitor</h2>
          <p className="text-xs text-slate-400">
            Flower (flwr) FedAvg across 3 isolated industrial warehouse nodes (Warehouse A, B, C) using PyTorch MLP.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={distribution}
            onChange={(e) => setDistribution(e.target.value)}
            disabled={isRunning}
            className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-200"
          >
            <option value="iid">IID Partition</option>
            <option value="non-iid">Non-IID (Skewed)</option>
          </select>

          <label className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5">
            <span className="text-slate-400">Rounds</span>
            <input
              type="number"
              min="2"
              max="20"
              value={rounds}
              onChange={(e) => setRounds(Number(e.target.value))}
              className="w-12 bg-transparent text-cyan-300 font-mono-tech focus:outline-none"
            />
          </label>

          <label className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5">
            <span className="text-slate-400">Local Epochs</span>
            <input
              type="number"
              min="1"
              max="10"
              value={localEpochs}
              onChange={(e) => setLocalEpochs(Number(e.target.value))}
              className="w-10 bg-transparent text-cyan-300 font-mono-tech focus:outline-none"
            />
          </label>

          <button
            onClick={handleRun}
            disabled={isRunning}
            className="px-3.5 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {isRunning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            {isRunning ? `Round ${job.current_round}/${job.total_rounds}` : 'Run Flower FedAvg'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-300">{error}</div>
      )}

      {job.status === 'error' && (
        <div role="alert" className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-300">
          Last federated run failed: {job.error}
        </div>
      )}

      {/* Live topology from the real job/results */}
      <Panel
        title="Federated Topology"
        icon={Network}
        iconClass="text-violet-400"
        right={
          <span className="text-[11px] text-slate-400">
            {isRunning ? 'Training in progress: clients send weight updates to the server each round' : `${results.framework || ''} · ${(results.distribution || '').toUpperCase()} split`}
          </span>
        }
      >
        <FederatedNetwork clients={clients} latestRound={roundHistory[roundHistory.length - 1]} job={job} reduced={settings.reducedEffects} />
        <p className="text-[11px] text-slate-500 mt-1">
          The three warehouse clients are Flower clients run in-process on this machine, each holding a separate partition of the training data.
          Weights are aggregated with FedAvg; raw samples never leave a client partition.
        </p>
      </Panel>

      {/* Progress banner when running */}
      {isRunning && (
        <div className="hud-panel rounded-xl p-3 border-cyan-500/40 space-y-2">
          <div className="flex justify-between text-xs">
            <span className="text-cyan-300 font-semibold">
              Federated Training Active ({job.distribution.toUpperCase()})
            </span>
            <span className="font-mono-tech text-slate-300">
              Round {job.current_round} / {job.total_rounds}
            </span>
          </div>
          <div className="h-2 bg-slate-900 rounded-full overflow-hidden">
            <div
              className="h-full bg-cyan-400 transition-all"
              style={{ width: `${(job.current_round / Math.max(1, job.total_rounds)) * 100}%` }}
            />
          </div>
        </div>
      )}

      {/* 3 Warehouse Client Nodes */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {clients.map((cl, idx) => {
          const latestClientMetric = roundHistory.length
            ? roundHistory[roundHistory.length - 1].clients?.find((c) => c.name === cl.name)
            : null
          const accent = idx === 0 ? 'border-cyan-500/35' : idx === 1 ? 'border-blue-500/35' : 'border-purple-500/35'
          return (
            <div key={cl.client_id} className={`hud-panel rounded-xl p-4 border ${accent} space-y-3`}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Warehouse className="w-4 h-4 text-cyan-400" />
                  <span className="font-semibold text-sm text-slate-100">{cl.name}</span>
                </div>
                <span className="text-[10px] font-mono-tech px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  {cl.samples} samples
                </span>
              </div>

              {latestClientMetric && (
                <div className="grid grid-cols-2 gap-2 text-xs font-mono-tech">
                  <div className="bg-slate-900/80 rounded p-2 border border-slate-800">
                    <div className="text-[10px] text-slate-400">Local Acc</div>
                    <div className="text-cyan-300">{(latestClientMetric.local_accuracy * 100).toFixed(1)}%</div>
                  </div>
                  <div className="bg-slate-900/80 rounded p-2 border border-slate-800">
                    <div className="text-[10px] text-slate-400">Train Loss</div>
                    <div className="text-orange-300">{latestClientMetric.train_loss.toFixed(4)}</div>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Local Class Distribution</div>
                {Object.entries(cl.class_distribution || {}).map(([clsName, cnt]) => (
                  <div key={clsName} className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400 truncate pr-2">{clsName}</span>
                    <span className="font-mono-tech text-slate-200">{cnt}</span>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>

      {/* Round-by-round FedAvg Convergence & Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 hud-panel rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-200 flex items-center gap-2">
              <Network className="w-4 h-4 text-cyan-400" />
              FedAvg Global Round Progression ({(results.distribution || 'iid').toUpperCase()})
            </span>
            <span className="text-[11px] font-mono-tech text-slate-400">{results.framework}</span>
          </div>
          {roundHistory.length > 1 && (
            <LineChart
              xLabel="Round"
              yDomain={[0, 1]}
              formatY={(v) => `${(v * 100).toFixed(0)}%`}
              series={[
                { name: 'Global accuracy', color: '#22d3ee', points: roundHistory.map((r) => ({ x: r.round, y: r.global_accuracy })) },
                { name: 'Global macro F1', color: '#a855f7', points: roundHistory.map((r) => ({ x: r.round, y: r.global_f1 })) },
                ...(roundHistory.some((r) => r.federated_eval_accuracy != null)
                  ? [{
                      name: 'Clients\' local validation (Flower-aggregated)',
                      color: '#22c55e',
                      points: roundHistory.filter((r) => r.federated_eval_accuracy != null).map((r) => ({ x: r.round, y: r.federated_eval_accuracy })),
                    }]
                  : []),
              ]}
            />
          )}
          <div className="space-y-2 text-xs font-mono-tech">
            {roundHistory.map((r) => (
              <div key={r.round} className="flex items-center gap-3">
                <span className="w-16 text-slate-400">Round {r.round}</span>
                <div className="flex-1 h-2.5 bg-slate-900 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-blue-500 to-cyan-400"
                    style={{ width: `${r.global_accuracy * 100}%` }}
                  />
                </div>
                <span className="w-16 text-right text-cyan-300">{(r.global_accuracy * 100).toFixed(2)}%</span>
                <span className="w-16 text-right text-purple-300">F1:{(r.global_f1 * 100).toFixed(1)}%</span>
                <span className="w-16 text-right text-orange-300">L:{r.global_loss.toFixed(3)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 hud-panel rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Server className="w-4 h-4 text-purple-400" />
            Centralized vs Federated Comparison
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2">Model</th>
                <th className="py-2">Accuracy</th>
                <th className="py-2">Precision</th>
                <th className="py-2">Recall</th>
                <th className="py-2">F1</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono-tech">
              {[
                { key: 'random_forest', label: 'Random Forest (Cent.)' },
                { key: 'centralized_mlp', label: 'PyTorch MLP (Cent.)' },
                { key: 'federated_mlp', label: 'Flower FedAvg MLP' },
              ].map((row) => {
                const m = comparison[row.key]
                if (!m) return null
                return (
                  <tr key={row.key}>
                    <td className="py-2.5 font-sans text-slate-200 font-medium">{row.label}</td>
                    <td className="py-2.5 text-cyan-300">{(m.accuracy * 100).toFixed(2)}%</td>
                    <td className="py-2.5 text-blue-300">{(m.precision * 100).toFixed(2)}%</td>
                    <td className="py-2.5 text-purple-300">{(m.recall * 100).toFixed(2)}%</td>
                    <td className="py-2.5 text-emerald-300">{(m.f1_score * 100).toFixed(2)}%</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            Note: Random Forest trees are trained as a centralized baseline only; FedAvg aggregates neural network weights across the three warehouse PyTorch MLP clients.
          </p>
        </div>
      </div>
    </div>
  )
}

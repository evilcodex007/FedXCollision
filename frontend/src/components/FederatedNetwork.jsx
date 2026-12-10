import React from 'react'

// Server <-> client topology drawn from real /api/federated results.
// Packets animate only while the backend reports a running job.
export default function FederatedNetwork({ clients, latestRound, job, reduced }) {
  const running = job?.status === 'running'
  const W = 720
  const H = 300
  const server = { x: W / 2, y: 70 }
  const n = Math.max(clients.length, 1)
  const nodes = clients.map((c, i) => ({
    ...c,
    x: (W / (n + 1)) * (i + 1),
    y: 235,
    color: ['#22d3ee', '#3b82f6', '#a855f7', '#22c55e', '#f59e0b'][i % 5],
    metric: latestRound?.clients?.find((m) => m.name === c.name || m.client_id === c.client_id),
  }))

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto max-h-[300px]" role="img" aria-label="Federated learning topology: aggregation server and warehouse clients">
      <defs>
        <radialGradient id="fx-srv" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#a855f7" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#a855f7" stopOpacity="0" />
        </radialGradient>
      </defs>

      {nodes.map((c) => {
        const id = `edge-${c.client_id}`
        return (
          <g key={id}>
            <path id={id} d={`M${c.x},${c.y - 34} C${c.x},${(c.y + server.y) / 2} ${server.x},${(c.y + server.y) / 2} ${server.x},${server.y + 34}`} fill="none" stroke={c.color} strokeOpacity={running ? 0.7 : 0.3} strokeWidth="2" strokeDasharray={running ? '0' : '5 6'} />
            {running && !reduced && (
              <>
                <circle r="4" fill={c.color}>
                  <animateMotion dur="1.6s" repeatCount="indefinite" keyPoints="0;1" keyTimes="0;1" calcMode="linear">
                    <mpath href={`#${id}`} />
                  </animateMotion>
                </circle>
                <circle r="3" fill="#e9d5ff">
                  <animateMotion dur="1.6s" begin="0.8s" repeatCount="indefinite" keyPoints="1;0" keyTimes="0;1" calcMode="linear">
                    <mpath href={`#${id}`} />
                  </animateMotion>
                </circle>
              </>
            )}
          </g>
        )
      })}

      {/* Aggregation server */}
      <circle cx={server.x} cy={server.y} r="62" fill="url(#fx-srv)" />
      <circle cx={server.x} cy={server.y} r="34" fill="#120a24" stroke="#a855f7" strokeWidth="2" />
      <text x={server.x} y={server.y - 4} textAnchor="middle" fontSize="11" fill="#e9d5ff" fontFamily="Space Grotesk" fontWeight="600">FedAvg</text>
      <text x={server.x} y={server.y + 11} textAnchor="middle" fontSize="9" fill="#c4b5fd" fontFamily="JetBrains Mono">
        {latestRound ? `${(latestRound.global_accuracy * 100).toFixed(1)}%` : '—'}
      </text>
      <text x={server.x} y={server.y - 46} textAnchor="middle" fontSize="11" fill="#94a3b8" fontFamily="Space Grotesk">
        Global model · {running ? `round ${job.current_round}/${job.total_rounds}` : latestRound ? `after round ${latestRound.round}` : 'no rounds yet'}
      </text>

      {/* Clients */}
      {nodes.map((c) => (
        <g key={c.client_id}>
          <rect x={c.x - 70} y={c.y - 34} width="140" height="64" rx="12" fill="#0b1222" stroke={c.color} strokeWidth="1.5" />
          <text x={c.x} y={c.y - 14} textAnchor="middle" fontSize="12" fill="#f1f5f9" fontFamily="Space Grotesk" fontWeight="600">{c.name}</text>
          <text x={c.x} y={c.y + 3} textAnchor="middle" fontSize="10" fill="#94a3b8" fontFamily="JetBrains Mono">{c.samples} local samples</text>
          <text x={c.x} y={c.y + 19} textAnchor="middle" fontSize="10" fill={c.color} fontFamily="JetBrains Mono">
            {c.metric ? `local acc ${(c.metric.local_accuracy * 100).toFixed(1)}%` : running ? 'training…' : '—'}
          </text>
        </g>
      ))}
    </svg>
  )
}

import React, { useMemo, useState } from 'react'

// Lightweight SVG charts in the neon design language (no extra chart dependency).

export function LineChart({ series, xLabel = '', yLabel = '', height = 200, yDomain, formatY = (v) => v.toFixed(2), formatX = (v) => v }) {
  const [hover, setHover] = useState(null)
  const W = 560
  const H = height
  const pad = { l: 44, r: 12, t: 12, b: 30 }
  const allPts = series.flatMap((s) => s.points)
  const xs = allPts.map((p) => p.x)
  const ys = allPts.map((p) => p.y)
  const xMin = Math.min(...xs)
  const xMax = Math.max(...xs)
  const [yMin, yMax] = yDomain || [Math.min(...ys), Math.max(...ys)]
  const sx = (x) => pad.l + ((x - xMin) / Math.max(1e-9, xMax - xMin)) * (W - pad.l - pad.r)
  const sy = (y) => H - pad.b - ((y - yMin) / Math.max(1e-9, yMax - yMin)) * (H - pad.t - pad.b)
  const ticks = 4
  const xVals = [...new Set(xs)].sort((a, b) => a - b)

  if (!allPts.length) return null

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={`${yLabel} by ${xLabel}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const px = ((e.clientX - r.left) / r.width) * W
          let best = xVals[0]
          for (const v of xVals) if (Math.abs(sx(v) - px) < Math.abs(sx(best) - px)) best = v
          setHover(best)
        }}
      >
        {Array.from({ length: ticks + 1 }, (_, i) => {
          const v = yMin + ((yMax - yMin) * i) / ticks
          return (
            <g key={i}>
              <line x1={pad.l} x2={W - pad.r} y1={sy(v)} y2={sy(v)} stroke="#1e2d4a" strokeDasharray="3 4" />
              <text x={pad.l - 6} y={sy(v) + 3} textAnchor="end" fontSize="10" fill="#7c8db5" fontFamily="JetBrains Mono">{formatY(v)}</text>
            </g>
          )
        })}
        {xVals.map((v, i) =>
          xVals.length <= 12 || i % Math.ceil(xVals.length / 12) === 0 ? (
            <text key={v} x={sx(v)} y={H - pad.b + 14} textAnchor="middle" fontSize="10" fill="#7c8db5" fontFamily="JetBrains Mono">{formatX(v)}</text>
          ) : null,
        )}
        {xLabel && <text x={(W + pad.l) / 2} y={H - 3} textAnchor="middle" fontSize="10" fill="#64748b">{xLabel}</text>}
        {series.map((s) => {
          const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x)},${sy(p.y)}`).join(' ')
          return (
            <g key={s.name}>
              <path d={d} fill="none" stroke={s.color} strokeWidth="5" opacity="0.15" />
              <path d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" />
              {s.points.map((p) => (
                <circle key={p.x} cx={sx(p.x)} cy={sy(p.y)} r={hover === p.x ? 4 : 2.2} fill={s.color} />
              ))}
            </g>
          )
        })}
        {hover !== null && <line x1={sx(hover)} x2={sx(hover)} y1={pad.t} y2={H - pad.b} stroke="#22d3ee" strokeOpacity="0.35" />}
      </svg>
      <div className="flex flex-wrap gap-3 mt-1 text-[11px]">
        {series.map((s) => (
          <span key={s.name} className="flex items-center gap-1.5 text-slate-300">
            <span className="w-3 h-0.5 rounded" style={{ background: s.color }} /> {s.name}
          </span>
        ))}
      </div>
      {hover !== null && (
        <div className="absolute top-1 right-1 hud-panel rounded-lg px-2.5 py-1.5 text-[11px] font-mono-tech pointer-events-none">
          <div className="text-slate-400">{xLabel} {formatX(hover)}</div>
          {series.map((s) => {
            const p = s.points.find((q) => q.x === hover)
            return p ? <div key={s.name} style={{ color: s.color }}>{s.name}: {formatY(p.y)}</div> : null
          })}
        </div>
      )}
    </div>
  )
}

// Horizontal bars; value domain [0, max]. Each row: {label, value, color, hint}
export function BarList({ rows, format = (v) => v, max }) {
  const m = max ?? Math.max(1e-9, ...rows.map((r) => r.value))
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.label} className="text-xs" title={r.hint || `${r.label}: ${format(r.value)}`}>
          <div className="flex justify-between gap-3 mb-1">
            <span className="text-slate-300 truncate flex items-center gap-1.5">
              {r.color && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: r.color }} />}
              {r.label}
            </span>
            <span className="font-mono-tech text-slate-100 shrink-0">{format(r.value)}</span>
          </div>
          <div className="h-2 rounded-full bg-slate-900/90 overflow-hidden">
            <div
              className="h-full rounded-full transition-[width] duration-500"
              style={{ width: `${Math.min(100, (r.value / m) * 100)}%`, background: r.color || 'linear-gradient(90deg,#06b6d4,#3b82f6)', boxShadow: `0 0 10px ${r.color || '#22d3ee'}55` }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}

// Donut of class / state counts. rows: {label, value, color}
export function Donut({ rows, size = 150, centerLabel, centerValue }) {
  const total = rows.reduce((a, r) => a + r.value, 0)
  const R = 54
  const C = 2 * Math.PI * R
  const arcs = useMemo(() => {
    let acc = 0
    return rows.map((r) => {
      const frac = total ? r.value / total : 0
      const a = { ...r, dash: frac * C, offset: -acc * C }
      acc += frac
      return a
    })
  }, [rows, total, C])
  return (
    <div className="flex items-center gap-4">
      <svg width={size} height={size} viewBox="0 0 140 140" role="img" aria-label={centerLabel}>
        <circle cx="70" cy="70" r={R} fill="none" stroke="#111a2e" strokeWidth="16" />
        {arcs.map((a) => (
          <circle key={a.label} cx="70" cy="70" r={R} fill="none" stroke={a.color} strokeWidth="16"
            strokeDasharray={`${a.dash} ${C - a.dash}`} strokeDashoffset={a.offset} transform="rotate(-90 70 70)">
            <title>{`${a.label}: ${a.value}`}</title>
          </circle>
        ))}
        <text x="70" y="68" textAnchor="middle" fontSize="20" fontWeight="700" fill="#f1f5f9" fontFamily="Space Grotesk">{centerValue ?? total}</text>
        <text x="70" y="86" textAnchor="middle" fontSize="9" fill="#7c8db5">{centerLabel}</text>
      </svg>
      <ul className="space-y-1 text-xs">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: r.color }} />
            <span className="text-slate-300">{r.label}</span>
            <span className="font-mono-tech text-slate-100 ml-auto pl-3">{r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

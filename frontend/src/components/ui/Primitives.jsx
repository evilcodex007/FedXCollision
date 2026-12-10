import React from 'react'
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { severityOf } from '../../lib/severity'

export function PageHeader({ icon: Icon, title, subtitle, accent = 'text-cyan-400', children }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-xl font-bold font-display text-slate-100 flex items-center gap-2.5">
          {Icon && <Icon className={`w-5 h-5 ${accent}`} aria-hidden />}
          {title}
        </h2>
        {subtitle && <p className="text-xs text-slate-400 mt-1 max-w-3xl">{subtitle}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2 text-xs">{children}</div>}
    </div>
  )
}

export function Panel({ title, icon: Icon, iconClass = 'text-cyan-400', right, className = '', children }) {
  return (
    <section className={`hud-panel rounded-2xl p-4 ${className}`}>
      {(title || right) && (
        <div className="flex items-center justify-between gap-2 mb-3">
          {title && (
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              {Icon && <Icon className={`w-4 h-4 ${iconClass}`} aria-hidden />}
              {title}
            </h3>
          )}
          {right}
        </div>
      )}
      {children}
    </section>
  )
}

export function LoadingState({ label = 'Loading…' }) {
  return (
    <div className="flex items-center gap-2 p-6 text-xs text-cyan-300 font-mono-tech" role="status">
      <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> {label}
    </div>
  )
}

export function ErrorState({ message, onRetry }) {
  return (
    <div role="alert" className="hud-panel rounded-2xl p-5 border-red-500/40 flex flex-wrap items-center gap-3 text-xs">
      <AlertCircle className="w-5 h-5 text-red-400 shrink-0" aria-hidden />
      <div className="flex-1 min-w-[200px]">
        <div className="font-semibold text-red-200">Could not reach the FedXCollision API</div>
        <div className="text-red-200/80 mt-0.5">{message} · Start the Flask backend on port 5000, then retry.</div>
      </div>
      {onRetry && (
        <button onClick={onRetry} className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-cyan-400/60 text-slate-200 flex items-center gap-1.5 cursor-pointer">
          <RefreshCw className="w-3.5 h-3.5" /> Retry
        </button>
      )}
    </div>
  )
}

export function EmptyState({ icon: Icon, children }) {
  return (
    <div className="flex items-center gap-2 text-xs text-slate-400 bg-slate-950/60 border border-slate-800 rounded-xl p-3">
      {Icon && <Icon className="w-4 h-4 text-slate-500" aria-hidden />}
      <span>{children}</span>
    </div>
  )
}

// Safety state: colour + icon + word, never colour alone.
export function SafetyBadge({ severity, size = 'sm', className = '' }) {
  const s = severityOf(severity)
  const Icon = s.icon
  const pad = size === 'lg' ? 'px-3 py-1.5 text-sm' : 'px-2 py-0.5 text-[10px]'
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border font-semibold tracking-wider ${pad} ${s.bg} ${s.border} ${s.text} ${className}`}>
      <Icon className={size === 'lg' ? 'w-4 h-4' : 'w-3 h-3'} aria-hidden />
      {s.label}
    </span>
  )
}

export function StatCard({ icon: Icon, label, value, caption, tone = 'cyan', valueClass = '' }) {
  const tones = {
    cyan: 'from-cyan-500/25 to-blue-600/10 text-cyan-300 border-cyan-400/30',
    red: 'from-red-500/25 to-red-900/10 text-red-300 border-red-400/30',
    amber: 'from-amber-500/25 to-amber-900/10 text-amber-300 border-amber-400/30',
    green: 'from-emerald-500/25 to-emerald-900/10 text-emerald-300 border-emerald-400/30',
    blue: 'from-blue-500/25 to-indigo-900/10 text-blue-300 border-blue-400/30',
    violet: 'from-violet-500/25 to-purple-900/10 text-violet-300 border-violet-400/30',
  }
  return (
    <div className="hud-panel rounded-2xl p-4 flex items-center gap-4 min-w-0">
      <div className={`w-14 h-14 shrink-0 rounded-full bg-gradient-to-br border flex items-center justify-center ${tones[tone]}`}>
        {Icon && <Icon className="w-6 h-6" aria-hidden />}
      </div>
      <div className="min-w-0">
        <div className="text-sm font-semibold text-slate-200 font-display">{label}</div>
        <div className={`text-2xl font-bold font-display leading-tight truncate ${valueClass || 'text-white'}`}>{value}</div>
        {caption && <div className="text-xs text-slate-400 truncate">{caption}</div>}
      </div>
    </div>
  )
}

export function Segmented({ options, value, onChange, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex bg-slate-950/80 border border-slate-700 rounded-lg p-0.5 text-xs">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`px-3 py-1.5 rounded-md cursor-pointer transition ${
            value === o.value ? 'bg-cyan-500/25 text-cyan-100 font-semibold' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

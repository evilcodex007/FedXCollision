import React from 'react'
import { Settings as SettingsIcon, Gauge, Eye, RotateCcw, MonitorSmartphone } from 'lucide-react'
import { PageHeader, Panel } from '../ui/Primitives'
import { useSettings } from '../../context/Settings'

function Toggle({ label, hint, checked, onChange }) {
  return (
    <label className="flex items-start justify-between gap-4 py-3 border-b border-slate-800/70 last:border-0 cursor-pointer">
      <span>
        <span className="block text-sm text-slate-100">{label}</span>
        {hint && <span className="block text-xs text-slate-400 mt-0.5">{hint}</span>}
      </span>
      <span className="relative shrink-0 mt-0.5">
        <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="block w-11 h-6 rounded-full bg-slate-700 peer-checked:bg-cyan-500/70 transition peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-400" />
        <span className="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition peer-checked:translate-x-5" />
      </span>
    </label>
  )
}

export default function SettingsPage() {
  const { settings, update, reset } = useSettings()
  return (
    <div className="space-y-4 max-w-3xl">
      <PageHeader icon={SettingsIcon} title="Settings" subtitle="Display and performance preferences. Saved in this browser only; nothing here changes the backend." />

      <Panel title="Performance" icon={Gauge}>
        <Toggle
          label="Reduced effects mode"
          hint="Turns off shadows, particles, pulsing markers and camera drift, and renders at 1× pixel ratio. Use it on integrated graphics or during long demos."
          checked={settings.reducedEffects}
          onChange={(v) => update({ reducedEffects: v })}
        />
        <label className="flex items-center justify-between gap-4 py-3">
          <span>
            <span className="block text-sm text-slate-100">Live update rate while running</span>
            <span className="block text-xs text-slate-400 mt-0.5">How often the dashboard asks the backend for simulation state. The backend ticks at 20 Hz.</span>
          </span>
          <select className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-slate-200" value={settings.runningPollMs} onChange={(e) => update({ runningPollMs: Number(e.target.value) })}>
            <option value={110}>~9 Hz (smooth)</option>
            <option value={200}>5 Hz</option>
            <option value={500}>2 Hz (light)</option>
          </select>
        </label>
      </Panel>

      <Panel title="3D warehouse" icon={Eye}>
        <Toggle label="Show AGV route trails" checked={settings.showRoutes} onChange={(v) => update({ showRoutes: v })} />
        <Toggle label="Show AGV ID tags" checked={settings.showLabels} onChange={(v) => update({ showLabels: v })} />
      </Panel>

      <Panel title="Using the NVIDIA GPU on Windows" icon={MonitorSmartphone}>
        <p className="text-xs text-slate-300 leading-relaxed">
          Browsers on laptops often run on the integrated GPU. To use the RTX 3050: Windows Settings → System → Display → Graphics → add your browser →
          Options → <em>High performance</em>, then restart the browser. Check <code className="text-cyan-300">chrome://gpu</code> (or <code className="text-cyan-300">edge://gpu</code>) to confirm.
        </p>
      </Panel>

      <button onClick={reset} className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 hover:border-cyan-400/60 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer">
        <RotateCcw className="w-3.5 h-3.5" /> Restore defaults
      </button>
    </div>
  )
}

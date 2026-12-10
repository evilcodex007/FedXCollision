// Single source of truth for safety-state and collision-class presentation.
// Backend severities: normal | potential | collision  ->  SAFE | WARNING | DANGER
import { ShieldCheck, AlertTriangle, OctagonAlert } from 'lucide-react'

export const SEVERITY = {
  normal: { label: 'SAFE', hex: '#22c55e', text: 'text-emerald-300', bg: 'bg-emerald-500/12', border: 'border-emerald-500/40', icon: ShieldCheck },
  potential: { label: 'WARNING', hex: '#f59e0b', text: 'text-amber-300', bg: 'bg-amber-500/12', border: 'border-amber-500/45', icon: AlertTriangle },
  collision: { label: 'DANGER', hex: '#ef4444', text: 'text-red-300', bg: 'bg-red-500/15', border: 'border-red-500/50', icon: OctagonAlert },
}

export const severityOf = (s) => SEVERITY[s] || SEVERITY.normal

// 5-class palette, matching the reference screenshot's classification list.
export const CLASS_META = [
  { id: 0, name: 'No Collision', hex: '#94a3b8' },
  { id: 1, name: 'Head-on Collision', hex: '#f59e0b' },
  { id: 2, name: 'Cross Collision', hex: '#22d3ee' },
  { id: 3, name: 'Node Occupancy', hex: '#a855f7' },
  { id: 4, name: 'Shelf Occupancy', hex: '#ef4444' },
]

export const classHex = (id) => CLASS_META[id]?.hex || '#94a3b8'

export const MODEL_LABELS = {
  random_forest: 'Random Forest',
  centralized_mlp: 'Centralized MLP',
  federated_mlp: 'Federated MLP (FedAvg)',
}

// Overall state of the floor from the collision engine output.
export function overallSeverity(collisions) {
  if (!collisions) return 'normal'
  if ((collisions.actual_collisions || 0) > 0) return 'collision'
  if ((collisions.potential_warnings || 0) > 0) return 'potential'
  return 'normal'
}

// Most urgent alert: actual before potential, then soonest.
export function primaryAlert(alerts = []) {
  if (!alerts.length) return null
  return [...alerts].sort(
    (a, b) =>
      (a.severity === 'collision' ? 0 : 1) - (b.severity === 'collision' ? 0 : 1) ||
      (a.time_to_conflict ?? 99) - (b.time_to_conflict ?? 99),
  )[0]
}

import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import {
  Box,
  LayoutDashboard,
  ShieldAlert,
  Cpu,
  Network,
  Sparkles,
  Database,
  Layers,
  CircuitBoard,
  Settings as SettingsIcon,
  AlertCircle,
  Play,
  Pause,
  Square,
  LogOut,
} from 'lucide-react'
import { api } from './api/client'
import { SettingsProvider, useSettings } from './context/Settings'
import LandingScreen from './components/LandingScreen'
import { LoadingState } from './components/ui/Primitives'

// Pages are code-split so the landing page loads fast.
const ControlCentrePage = lazy(() => import('./components/pages/ControlCentrePage'))
const MonitoringView = lazy(() => import('./components/MonitoringView'))
const SimulationOverviewPage = lazy(() => import('./components/pages/SimulationOverviewPage'))
const CollisionAnalysisPage = lazy(() => import('./components/pages/CollisionAnalysisPage'))
const MLPerformancePage = lazy(() => import('./components/pages/MLPerformancePage'))
const FederatedMonitorPage = lazy(() => import('./components/pages/FederatedMonitorPage'))
const ShapExplainabilityPage = lazy(() => import('./components/pages/ShapExplainabilityPage'))
const DatasetExplorerPage = lazy(() => import('./components/pages/DatasetExplorerPage'))
const HardwarePage = lazy(() => import('./components/pages/HardwarePage'))
const SettingsPage = lazy(() => import('./components/pages/SettingsPage'))

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Control Centre', icon: LayoutDashboard },
  { id: 'monitor', label: 'Live Simulation 3D', icon: Box },
  { id: 'collisions', label: 'Collision Analytics', icon: ShieldAlert },
  { id: 'overview', label: 'Fleet & Scenarios', icon: Layers },
  { id: 'federated', label: 'Federated Learning', icon: Network },
  { id: 'ml', label: 'Model Performance', icon: Cpu },
  { id: 'shap', label: 'Explainable AI', icon: Sparkles },
  { id: 'dataset', label: 'Dataset', icon: Database },
  { id: 'hardware', label: 'Arduino Hardware', icon: CircuitBoard },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
]
const PAGE_IDS = new Set(NAV_ITEMS.map((n) => n.id))

const COLLISION_SCENARIOS = ['head_on', 'cross', 'node_occupancy', 'shelf_occupancy', 'mixed_stress']

// Hash routes: "#/" landing, "#/app/<page>" control centre. Back/refresh keep the page.
function parseHash() {
  const m = window.location.hash.match(/^#\/app(?:\/([\w-]+))?/)
  if (!m) return { entered: false, page: 'dashboard' }
  return { entered: true, page: PAGE_IDS.has(m[1]) ? m[1] : 'dashboard' }
}

function useHashRoute() {
  const [route, setRoute] = useState(parseHash)
  useEffect(() => {
    const onHash = () => setRoute(parseHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const go = useCallback((page) => {
    window.location.hash = page === null ? '#/' : `#/app/${page}`
  }, [])
  return [route, go]
}

function Shell() {
  const { settings } = useSettings()
  const [{ entered, page: activePage }, go] = useHashRoute()
  const [simState, setSimState] = useState(null)
  const [scenarios, setScenarios] = useState([])
  const [selectedAgvId, setSelectedAgvId] = useState('A1')
  const [cameraPreset, setCameraPreset] = useState('perspective')
  const [resetSignal, setResetSignal] = useState(0)
  const [loadingAction, setLoadingAction] = useState(false)
  const [backendError, setBackendError] = useState('')
  const collisionIdxRef = useRef(0)

  const refreshState = useCallback(async () => {
    try {
      const state = await api.getState()
      setSimState(state)
      setBackendError('')
    } catch (e) {
      setBackendError(`Backend API unreachable (${e.message}). Start Python server on port 5000.`)
    }
  }, [])

  useEffect(() => {
    refreshState()
    api.getScenarios()
      .then((res) => setScenarios(res.scenarios || []))
      .catch(() => {})
  }, [refreshState])

  const isRunning = Boolean(simState?.simulation?.running)
  useEffect(() => {
    const intervalMs = entered ? (isRunning ? settings.runningPollMs : settings.idlePollMs) : 1500
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refreshState()
    }, intervalMs)
    return () => clearInterval(timer)
  }, [entered, isRunning, refreshState, settings.runningPollMs, settings.idlePollMs])

  const handleControl = async (payload) => {
    setLoadingAction(true)
    try {
      const updated = await api.controlSim(payload)
      setSimState(updated)
      setBackendError('')
      if (updated.agvs?.length && !updated.agvs.some((a) => a.id === selectedAgvId)) {
        setSelectedAgvId(updated.agvs[0].id)
      }
    } catch (e) {
      setBackendError(e.message)
    } finally {
      setLoadingAction(false)
    }
  }

  const handleSelectScenario = async (scenarioId, autoStart = true) => {
    await handleControl({ scenario_id: scenarioId, auto_start: autoStart })
  }

  const handleGenerateCollision = async () => {
    const nextScenario = COLLISION_SCENARIOS[collisionIdxRef.current % COLLISION_SCENARIOS.length]
    collisionIdxRef.current += 1
    await handleSelectScenario(nextScenario, true)
  }

  if (!entered) {
    return <LandingScreen onEnter={() => go('dashboard')} backendOnline={!backendError && Boolean(simState)} />
  }

  const sim = simState?.simulation || {}
  const scenarioName = scenarios.find((s) => s.id === sim.scenario_id)?.name
  const statusText = backendError ? 'Backend Offline' : isRunning ? 'Simulation Running' : 'Simulation Paused'
  const statusClass = backendError
    ? 'bg-red-500/10 border-red-500/40 text-red-300'
    : isRunning
      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
      : 'bg-amber-500/10 border-amber-500/40 text-amber-300'

  const viewport3dProps = {
    simState,
    scenarios,
    selectedAgvId,
    onSelectAgv: (id) => setSelectedAgvId(id),
    cameraPreset,
    onCameraPreset: (p) => setCameraPreset(p),
    resetSignal,
    onResetCamera: () => {
      setCameraPreset('perspective')
      setResetSignal((s) => s + 1)
    },
    onControl: handleControl,
    onGenerateCollision: handleGenerateCollision,
    onNavigate: (p) => go(p),
    loadingAction,
  }

  return (
    <div className="min-h-screen lg:h-screen bg-[#040711] text-slate-100 flex flex-col overflow-hidden">
      {/* TOP BAR — mirrors the reference: logo, product + INDUSTRY 4.0, full title, run state */}
      <header className="shrink-0 bg-[#060b18]/95 border-b border-cyan-500/15 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 backdrop-blur-md">
        <button onClick={() => go(null)} title="Back to the welcome screen" className="flex items-center gap-3 group cursor-pointer text-left min-w-0">
          <div className="w-10 h-10 shrink-0 rounded-xl border border-cyan-400/50 bg-cyan-500/10 flex items-center justify-center shadow-[0_0_18px_rgba(34,211,238,0.25)] group-hover:shadow-[0_0_26px_rgba(34,211,238,0.5)] transition">
            <Box className="w-5 h-5 text-cyan-300" aria-hidden />
          </div>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-bold font-display text-white leading-none">FedXCollision</span>
              <span className="hidden sm:inline text-slate-600">|</span>
              <span className="hidden sm:inline text-sm font-display tracking-[0.18em] text-slate-300">INDUSTRY 4.0</span>
            </div>
            <p className="hidden md:block text-[11px] text-slate-400 truncate max-w-[34rem]">
              An Explainable Federated Learning Framework for Industrial Collision Classification in Industry 4.0
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2">
          <span role="status" className={`hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold ${statusClass}`}>
            <span className={`w-2 h-2 rounded-full bg-current ${isRunning && !backendError ? 'animate-pulse' : ''}`} />
            {statusText}
            {scenarioName && !backendError && <span className="font-normal text-slate-400">· {scenarioName}</span>}
          </span>
          <button
            onClick={() => handleControl({ action: isRunning ? 'pause' : sim.sim_time > 0 ? 'resume' : 'start' })}
            disabled={loadingAction || Boolean(backendError)}
            aria-label={isRunning ? 'Pause simulation' : 'Start simulation'}
            title={isRunning ? 'Pause simulation' : 'Start simulation'}
            className="w-9 h-9 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400/60 flex items-center justify-center text-cyan-200 disabled:opacity-40 cursor-pointer"
          >
            {isRunning ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
          </button>
          <button
            onClick={() => handleControl({ action: 'reset' })}
            disabled={loadingAction || Boolean(backendError)}
            aria-label="Stop and reset simulation"
            title="Stop and reset simulation"
            className="w-9 h-9 rounded-xl bg-slate-900 border border-slate-700 hover:border-red-400/60 flex items-center justify-center text-red-400 disabled:opacity-40 cursor-pointer"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
        </div>
      </header>

      <div className="flex-1 flex min-h-0">
        {/* SIDEBAR — full labels on xl, icon rail below */}
        <nav aria-label="Main" className="shrink-0 w-16 xl:w-60 bg-[#060b18]/80 border-r border-cyan-500/10 py-3 flex flex-col gap-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const active = activePage === item.id
            return (
              <button
                key={item.id}
                onClick={() => go(item.id)}
                aria-current={active ? 'page' : undefined}
                title={item.label}
                className={`relative mx-2 flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer justify-center xl:justify-start ${
                  active
                    ? 'bg-gradient-to-r from-blue-600/45 to-cyan-500/15 text-white shadow-[0_0_18px_rgba(59,130,246,0.25)]'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                }`}
              >
                {active && <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r bg-cyan-400 shadow-[0_0_10px_#22d3ee]" />}
                <Icon className={`w-5 h-5 shrink-0 ${active ? 'text-cyan-300' : ''}`} aria-hidden />
                <span className="hidden xl:inline truncate">{item.label}</span>
              </button>
            )
          })}
          <div className="mt-auto pt-3 mx-2 border-t border-slate-800/80">
            <button onClick={() => go(null)} title="Welcome screen" className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs text-slate-500 hover:text-cyan-300 justify-center xl:justify-start cursor-pointer">
              <LogOut className="w-4 h-4" aria-hidden />
              <span className="hidden xl:inline">Welcome screen</span>
            </button>
          </div>
        </nav>

        {/* MAIN WORKSPACE */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 p-3 gap-2.5 overflow-y-auto">
          {backendError && (
            <div role="alert" className="rounded-xl bg-red-500/15 border border-red-500/40 px-3.5 py-2 text-xs text-red-200 flex items-center gap-2 shrink-0">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{backendError}</span>
            </div>
          )}

          <Suspense fallback={<LoadingState label="Loading module…" />}>
            <div key={activePage} className="flex-1 flex flex-col min-h-0 animate-fade-up">
              {activePage === 'dashboard' && (
                <ControlCentrePage {...viewport3dProps} onSelectScenario={(id) => handleSelectScenario(id, true)} />
              )}
              {activePage === 'monitor' && <MonitoringView {...viewport3dProps} />}
              {activePage === 'overview' && (
                <SimulationOverviewPage
                  simState={simState}
                  scenarios={scenarios}
                  onSelectScenario={(id) => {
                    handleSelectScenario(id, true)
                    go('monitor')
                  }}
                />
              )}
              {activePage === 'collisions' && <CollisionAnalysisPage simState={simState} />}
              {activePage === 'ml' && <MLPerformancePage />}
              {activePage === 'federated' && <FederatedMonitorPage />}
              {activePage === 'shap' && <ShapExplainabilityPage />}
              {activePage === 'dataset' && <DatasetExplorerPage />}
              {activePage === 'hardware' && <HardwarePage simState={simState} />}
              {activePage === 'settings' && <SettingsPage />}
            </div>
          </Suspense>
        </main>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <SettingsProvider>
      <Shell />
    </SettingsProvider>
  )
}

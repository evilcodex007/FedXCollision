import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useSettings } from '../context/Settings'
import { Canvas, useFrame } from '@react-three/fiber'
import { Line, RoundedBox } from '@react-three/drei'
import * as THREE from 'three'
import {
  Play,
  HelpCircle,
  Info,
  X,
  ShieldAlert,
  Cpu,
  Network,
  Sparkles,
  Camera,
  MousePointerClick,
  Zap,
  ChevronRight,
} from 'lucide-react'

function AtmosphericParticles({ count = 160 }) {
  const pointsRef = useRef()
  const positions = useMemo(() => {
    const arr = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      // Deterministic pseudo-random spread for clean initial render
      const s1 = Math.sin(i * 12.9898) * 43758.5453
      const s2 = Math.sin(i * 78.233) * 43758.5453
      const s3 = Math.sin(i * 45.164) * 43758.5453
      arr[i * 3] = ((s1 - Math.floor(s1)) - 0.5) * 32
      arr[i * 3 + 1] = (s2 - Math.floor(s2)) * 9 + 0.5
      arr[i * 3 + 2] = ((s3 - Math.floor(s3)) - 0.5) * 26
    }
    return arr
  }, [count])

  useFrame((state) => {
    if (pointsRef.current) {
      pointsRef.current.rotation.y = state.clock.elapsedTime * 0.025
    }
  })

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute
          attach="attributes-position"
          args={[positions, 3]}
        />
      </bufferGeometry>
      <pointsMaterial color="#00e5ff" size={0.09} transparent opacity={0.55} sizeAttenuation />
    </points>
  )
}

// Closed loops (world units) the decorative AGVs drive along.
const LOOPS = [
  { pts: [[-9, -1], [9, -1], [9, 1], [-9, 1]], color: '#22d3ee', speed: 2.1, phase: 0 },
  { pts: [[-3, -6], [-3, 6], [3, 6], [3, -6]], color: '#a855f7', speed: 1.8, phase: 7 },
  { pts: [[-9, -6.5], [9, -6.5], [9, 6.5], [-9, 6.5]], color: '#3b82f6', speed: 2.4, phase: 20 },
  { pts: [[5, -6], [5, 6], [8, 6], [8, -6]], color: '#22c55e', speed: 1.6, phase: 3 },
]

function loopGeometry(pts) {
  const segs = pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length]
    return { a: p, b: q, len: Math.hypot(q[0] - p[0], q[1] - p[1]) }
  })
  return { segs, total: segs.reduce((s, g) => s + g.len, 0) }
}

function sampleLoop(geo, d) {
  let r = ((d % geo.total) + geo.total) % geo.total
  for (const g of geo.segs) {
    if (r <= g.len) {
      const t = r / g.len
      return { x: g.a[0] + (g.b[0] - g.a[0]) * t, z: g.a[1] + (g.b[1] - g.a[1]) * t, dx: g.b[0] - g.a[0], dz: g.b[1] - g.a[1] }
    }
    r -= g.len
  }
  return { x: 0, z: 0, dx: 1, dz: 0 }
}

function DemoAGV({ loop }) {
  const ref = useRef()
  const geo = useMemo(() => loopGeometry(loop.pts), [loop])
  useFrame((state) => {
    if (!ref.current) return
    const p = sampleLoop(geo, state.clock.elapsedTime * loop.speed + loop.phase)
    ref.current.position.set(p.x, 0, p.z)
    ref.current.rotation.y = -Math.atan2(p.dz, p.dx)
  })
  const color = loop.color
  return (
    <group ref={ref}>
      <mesh position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.55, 0.68, 28]} />
        <meshBasicMaterial color={color} transparent opacity={0.75} side={THREE.DoubleSide} />
      </mesh>
      <RoundedBox args={[0.92, 0.28, 0.64]} radius={0.06} position={[0, 0.22, 0]}>
        <meshStandardMaterial color="#d4a017" metalness={0.4} roughness={0.35} />
      </RoundedBox>
      <RoundedBox args={[0.78, 0.08, 0.52]} radius={0.03} position={[0, 0.38, 0]}>
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.65} />
      </RoundedBox>
      <mesh position={[0.16, 0.48, 0]}>
        <cylinderGeometry args={[0.11, 0.13, 0.12, 16]} />
        <meshStandardMaterial color="#1e293b" emissive={color} emissiveIntensity={0.9} />
      </mesh>
      <mesh position={[0.47, 0.22, 0.18]}>
        <boxGeometry args={[0.04, 0.08, 0.12]} />
        <meshBasicMaterial color="#e0f2fe" />
      </mesh>
      <mesh position={[0.47, 0.22, -0.18]}>
        <boxGeometry args={[0.04, 0.08, 0.12]} />
        <meshBasicMaterial color="#e0f2fe" />
      </mesh>
    </group>
  )
}

// One rack bay: blue uprights, two decks, amber cartons (instanced per scene below).
const RACKS = (() => {
  const out = []
  for (const x of [-7.5, -6.5, -5.5, -1.5, 1.5, 5.5, 6.5]) {
    for (const z of [-4.5, -3.5, 3.5, 4.5]) out.push([x, z])
  }
  return out
})()

function Racks() {
  const crates = useRef()
  useEffect(() => {
    if (!crates.current) return
    const m = new THREE.Matrix4()
    let i = 0
    RACKS.forEach(([x, z]) => {
      for (const y of [0.45, 1.15, 1.85]) {
        m.makeTranslation(x, y, z)
        crates.current.setMatrixAt(i++, m)
      }
    })
    crates.current.instanceMatrix.needsUpdate = true
  }, [])
  return (
    <group>
      {RACKS.map(([x, z]) => (
        <group key={`${x}${z}`} position={[x, 0, z]}>
          {[[-0.42, -0.42], [0.42, -0.42], [-0.42, 0.42], [0.42, 0.42]].map(([px, pz], i) => (
            <mesh key={i} position={[px, 1.1, pz]}>
              <boxGeometry args={[0.07, 2.2, 0.07]} />
              <meshStandardMaterial color="#1d4ed8" emissive="#1e40af" emissiveIntensity={0.35} metalness={0.6} roughness={0.35} />
            </mesh>
          ))}
          {[0.75, 1.45, 2.15].map((y) => (
            <mesh key={y} position={[0, y, 0]}>
              <boxGeometry args={[0.92, 0.05, 0.92]} />
              <meshStandardMaterial color="#f59e0b" emissive="#b45309" emissiveIntensity={0.3} />
            </mesh>
          ))}
        </group>
      ))}
      <instancedMesh ref={crates} args={[null, null, RACKS.length * 3]}>
        <boxGeometry args={[0.7, 0.5, 0.7]} />
        <meshStandardMaterial color="#b7823f" roughness={0.6} />
      </instancedMesh>
    </group>
  )
}

function BackgroundWarehouseScene({ reduced }) {
  const lanes = useMemo(() => {
    const l = []
    for (const z of [-2.2, 2.2]) l.push([[-11, 0.012, z], [11, 0.012, z]])
    for (const x of [-4, 4]) l.push([[x, 0.012, -8], [x, 0.012, 8]])
    return l
  }, [])

  useFrame((state) => {
    const t = reduced ? 0.6 : state.clock.elapsedTime * 0.06 + 0.6
    state.camera.position.x = Math.cos(t) * 15
    state.camera.position.z = Math.sin(t) * 15
    state.camera.position.y = 9
    state.camera.lookAt(0, 0.4, 0)
  })

  return (
    <group>
      <color attach="background" args={['#040711']} />
      <fog attach="fog" args={['#040711', 16, 36]} />
      <ambientLight intensity={0.4} />
      <hemisphereLight args={['#38bdf8', '#060c1a', 0.45]} />
      <pointLight position={[-6, 6, -4]} intensity={2.2} color="#00e5ff" distance={24} />
      <pointLight position={[6, 6, 4]} intensity={1.8} color="#3b82f6" distance={24} />
      <pointLight position={[0, 5, 0]} intensity={1.4} color="#a855f7" distance={18} />

      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[30, 24]} />
        <meshStandardMaterial color="#0a1120" roughness={0.75} metalness={0.3} />
      </mesh>

      {/* Painted safety lanes */}
      {lanes.map((pts, i) => (
        <Line key={i} points={pts} color="#eab308" lineWidth={1.5} dashed dashSize={0.45} gapSize={0.3} transparent opacity={0.6} />
      ))}

      {/* Neon AGV route trails */}
      {LOOPS.map((loop, i) => {
        const pts = [...loop.pts, loop.pts[0]].map(([x, z]) => [x, 0.03, z])
        return (
          <group key={i}>
            <Line points={pts} color={loop.color} lineWidth={8} transparent opacity={0.12} />
            <Line points={pts} color={loop.color} lineWidth={2} transparent opacity={0.85} />
          </group>
        )
      })}

      <Racks />
      {LOOPS.map((loop, i) => (
        <DemoAGV key={i} loop={loop} />
      ))}
      {!reduced && <AtmosphericParticles count={160} />}
    </group>
  )
}

const PILLARS = [
  {
    key: 'ml',
    icon: Cpu,
    title: 'Machine Learning',
    text: 'Analyse industrial collision-related data and classify potentially unsafe operating conditions using machine learning.',
    tag: 'Random Forest · PyTorch MLP · 5 classes',
    accent: '#22d3ee',
    glyph: 'bars',
  },
  {
    key: 'fl',
    icon: Network,
    title: 'Federated Learning',
    text: 'Explore collaborative model training across distributed clients through federated learning.',
    tag: 'Flower FedAvg · 3 warehouse clients',
    accent: '#a855f7',
    glyph: 'nodes',
  },
  {
    key: 'xai',
    icon: Sparkles,
    title: 'Explainable AI',
    text: 'Understand model predictions through SHAP-based explanations and interpretable feature contributions.',
    tag: 'TreeSHAP · KernelSHAP',
    accent: '#3b82f6',
    glyph: 'shap',
  },
]

// Small decorative glyphs for the pillar cards (icons, not data).
function PillarGlyph({ kind, color }) {
  if (kind === 'nodes') {
    return (
      <svg viewBox="0 0 120 60" className="w-full h-14" aria-hidden>
        {[[20, 48], [60, 52], [100, 48]].map(([x, y], i) => (
          <g key={i}>
            <line x1="60" y1="12" x2={x} y2={y} stroke={color} strokeOpacity="0.5" strokeDasharray="3 3" />
            <circle cx={x} cy={y} r="6" fill="#0b1222" stroke={color} strokeWidth="1.5" />
          </g>
        ))}
        <circle cx="60" cy="12" r="8" fill={color} fillOpacity="0.25" stroke={color} strokeWidth="1.5" />
      </svg>
    )
  }
  if (kind === 'shap') {
    return (
      <svg viewBox="0 0 120 60" className="w-full h-14" aria-hidden>
        <line x1="60" y1="4" x2="60" y2="56" stroke="#334155" />
        {[[34, 8], [22, 20], [-16, 32], [12, 44]].map(([w, y], i) => (
          <rect key={i} x={w >= 0 ? 60 : 60 + w} y={y} width={Math.abs(w)} height="7" rx="2" fill={w >= 0 ? color : '#ec4899'} fillOpacity="0.8" />
        ))}
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 120 60" className="w-full h-14" aria-hidden>
      {[18, 30, 44, 26, 38].map((h, i) => (
        <rect key={i} x={10 + i * 22} y={56 - h} width="14" height={h} rx="2" fill={color} fillOpacity={0.35 + i * 0.12} />
      ))}
    </svg>
  )
}

export default function LandingScreen({ onEnter, backendOnline }) {
  const [modal, setModal] = useState(null) // null | 'howto' | 'info'
  const [entering, setEntering] = useState(false)
  const [visible, setVisible] = useState(true)
  const { settings } = useSettings()
  const reduced = settings.reducedEffects

  // Stop rendering the backdrop while the tab is hidden.
  useEffect(() => {
    const onVis = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  const handleLaunch = () => {
    setEntering(true)
    setTimeout(() => onEnter(), reduced ? 0 : 550)
  }

  return (
    <div className="relative w-screen min-h-screen lg:h-screen overflow-x-hidden overflow-y-auto lg:overflow-hidden bg-[#040711] text-slate-100">
      {/* 3D warehouse backdrop (illustrative, client-side animation) */}
      <div aria-hidden className={`fixed inset-0 transition-all duration-700 ${entering ? 'scale-110 opacity-40' : 'scale-100 opacity-100'}`}>
        <Canvas
          camera={{ position: [12, 9, 12], fov: 46 }}
          dpr={reduced ? 1 : [1, 1.5]}
          frameloop={visible && !entering ? 'always' : 'never'}
          gl={{ powerPreference: 'high-performance', antialias: !reduced }}
        >
          <BackgroundWarehouseScene reduced={reduced} />
        </Canvas>
      </div>

      {/* Readability vignette */}
      <div aria-hidden className="fixed inset-0 bg-[radial-gradient(ellipse_at_center,rgba(4,7,17,0.55)_0%,rgba(4,7,17,0.78)_55%,rgba(2,4,10,0.96)_100%)] pointer-events-none" />
      {!reduced && <div aria-hidden className="fixed inset-x-0 h-24 bg-gradient-to-b from-transparent via-cyan-400/5 to-transparent scanline-bar pointer-events-none" />}

      {/* Corner HUD brackets */}
      <div aria-hidden className="hidden sm:block fixed top-5 left-5 w-10 h-10 border-t-2 border-l-2 border-cyan-400/50 pointer-events-none" />
      <div aria-hidden className="hidden sm:block fixed top-5 right-5 w-10 h-10 border-t-2 border-r-2 border-cyan-400/50 pointer-events-none" />
      <div aria-hidden className="hidden sm:block fixed bottom-5 left-5 w-10 h-10 border-b-2 border-l-2 border-cyan-400/50 pointer-events-none" />
      <div aria-hidden className="hidden sm:block fixed bottom-5 right-5 w-10 h-10 border-b-2 border-r-2 border-cyan-400/50 pointer-events-none" />

      {/* Top strip */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 px-6 sm:px-10 pt-6 text-[11px] font-mono-tech">
        <div className="flex items-center gap-2.5 text-cyan-300/90 tracking-widest">
          <span className="w-2 h-2 rounded-full bg-cyan-400" />
          INDUSTRY 4.0 · INDUSTRIAL AI RESEARCH PLATFORM
        </div>
        <div role="status" className="flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950/75 border border-slate-800 backdrop-blur">
          <span className={`w-2 h-2 rounded-full ${backendOnline ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          <span className="text-slate-300">{backendOnline ? 'BACKEND ONLINE' : 'BACKEND NOT REACHABLE YET'}</span>
        </div>
      </div>

      {/* Hero */}
      <main className={`relative z-10 lg:h-[calc(100%-56px)] flex flex-col items-center justify-center px-6 py-10 lg:py-4 text-center transition-all duration-500 ${entering ? 'opacity-0 translate-y-4' : 'opacity-100'}`}>
        <div className="animate-fade-up w-full max-w-5xl flex flex-col items-center">
          <p className="font-orbitron text-sm sm:text-base tracking-[0.5em] text-cyan-300/90 mb-2">WELCOME TO</p>
          <h1 className="font-orbitron font-extrabold text-5xl sm:text-7xl lg:text-8xl tracking-wider text-white neon-text-cyan leading-none">
            FED<span className="text-cyan-400">X</span>COLLISION
          </h1>
          <div aria-hidden className="mt-5 h-px w-64 bg-gradient-to-r from-transparent via-cyan-400/80 to-transparent" />
          <h2 className="mt-4 text-lg sm:text-2xl font-display font-medium italic text-slate-100 max-w-3xl leading-snug">
            An Explainable Federated Learning Framework for Industrial Collision Classification in Industry 4.0
          </h2>
          <p className="mt-4 text-sm sm:text-base text-slate-300/90 max-w-2xl leading-relaxed">
            An intelligent industrial safety-monitoring framework combining machine learning, federated learning, and explainable
            artificial intelligence to analyse collision-related conditions in automated warehouse environments.
          </p>

          {/* Three core technologies */}
          <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4 w-full text-left">
            {PILLARS.map((p, i) => {
              const Icon = p.icon
              return (
                <article
                  key={p.key}
                  style={{ animationDelay: `${120 + i * 90}ms`, '--accent': p.accent }}
                  className="group animate-fade-up opacity-0 hud-panel rounded-2xl p-5 relative overflow-hidden transition duration-300 hover:-translate-y-1 hover:border-[color:var(--accent)]"
                >
                  <div aria-hidden className="absolute -top-16 -right-16 w-40 h-40 rounded-full blur-3xl opacity-20 group-hover:opacity-40 transition" style={{ background: p.accent }} />
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl flex items-center justify-center border" style={{ borderColor: `${p.accent}88`, background: `${p.accent}1f`, boxShadow: `0 0 18px ${p.accent}44` }}>
                      <Icon className="w-5 h-5" style={{ color: p.accent }} aria-hidden />
                    </div>
                    <h3 className="font-orbitron text-sm font-bold tracking-[0.14em] uppercase text-white">{p.title}</h3>
                  </div>
                  <div className="mt-3 opacity-80"><PillarGlyph kind={p.glyph} color={p.accent} /></div>
                  <p className="mt-2 text-[13px] text-slate-300 leading-relaxed">{p.text}</p>
                  <p className="mt-3 text-[10px] font-mono-tech tracking-wider uppercase" style={{ color: p.accent }}>{p.tag}</p>
                </article>
              )
            })}
          </div>

          {/* Primary actions */}
          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              onClick={handleLaunch}
              disabled={entering}
              className="group relative px-9 py-4 rounded-xl bg-gradient-to-r from-cyan-400 via-cyan-500 to-blue-600 text-slate-950 font-orbitron font-bold text-sm tracking-[0.2em] flex items-center gap-3 shadow-[0_0_32px_rgba(0,229,255,0.45)] hover:shadow-[0_0_52px_rgba(0,229,255,0.8)] hover:scale-[1.02] active:scale-[0.99] transition-all cursor-pointer"
            >
              <span aria-hidden className="absolute inset-0 rounded-xl ring-1 ring-white/40" />
              <Play className="w-4 h-4 fill-current" aria-hidden />
              {entering ? 'INITIALISING…' : 'ENTER THE SYSTEM'}
              <ChevronRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" aria-hidden />
            </button>
            <button onClick={() => setModal('howto')} className="px-5 py-3.5 rounded-xl hud-panel hover:border-cyan-400/50 text-slate-100 font-semibold text-sm flex items-center gap-2 cursor-pointer">
              <HelpCircle className="w-4 h-4 text-cyan-400" aria-hidden /> How to operate
            </button>
            <button onClick={() => setModal('info')} className="px-5 py-3.5 rounded-xl hud-panel hover:border-purple-400/50 text-slate-100 font-semibold text-sm flex items-center gap-2 cursor-pointer">
              <Info className="w-4 h-4 text-purple-400" aria-hidden /> Project information
            </button>
          </div>
        </div>
      </main>

      <p className="fixed bottom-6 left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-10 z-10 text-[10px] font-mono-tech tracking-wider text-slate-500 pointer-events-none">
        BACKDROP: ILLUSTRATIVE SCENE · NOT LIVE DATA
      </p>

      {/* Loading transition overlay */}
      {entering && !reduced && (
        <div className="fixed inset-0 z-30 bg-[#040711]/85 backdrop-blur-md flex flex-col items-center justify-center gap-4">
          <div className="w-12 h-12 rounded-full border-2 border-cyan-500/30 border-t-cyan-400 animate-spin" />
          <div className="text-xs font-mono-tech tracking-widest text-cyan-300 uppercase">Launching control centre…</div>
        </div>
      )}

      {/* HOW TO PLAY / PROJECT INFO MODAL */}
      {modal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="hud-panel hud-panel-glow rounded-2xl max-w-2xl w-full p-6 space-y-4 animate-fade-up max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h2 className="text-lg font-bold font-display text-white flex items-center gap-2">
                {modal === 'howto' ? (
                  <>
                    <HelpCircle className="w-5 h-5 text-cyan-400" />
                    How to Operate the Control Centre
                  </>
                ) : (
                  <>
                    <Info className="w-5 h-5 text-purple-400" />
                    FedXCollision — Project Information
                  </>
                )}
              </h2>
              <button
                onClick={() => setModal(null)}
                className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modal === 'howto' ? (
              <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-3 space-y-1">
                    <div className="font-semibold text-cyan-300 flex items-center gap-1.5">
                      <Camera className="w-4 h-4" /> Camera Navigation
                    </div>
                    <p>Left-drag to Orbit, Right-drag to Pan, Scroll to Zoom. Use top-right camera buttons for Top, Isometric, Side, Follow AGV, or Reset.</p>
                  </div>
                  <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-3 space-y-1">
                    <div className="font-semibold text-blue-300 flex items-center gap-1.5">
                      <MousePointerClick className="w-4 h-4" /> Interactive Selection
                    </div>
                    <p>Click any AGV to inspect speed, coordinates, and pause/resume it individually. Click storage racks, docks, or workstations to inspect zone details.</p>
                  </div>
                  <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-3 space-y-1">
                    <div className="font-semibold text-orange-300 flex items-center gap-1.5">
                      <Zap className="w-4 h-4" /> Collision Challenge Mode
                    </div>
                    <p>Launch Head-on, Cross, Node Occupancy, Shelf Occupancy, or Multi-AGV Stress tests. Watch yellow potential zones escalate to red collision beacons.</p>
                  </div>
                  <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-3 space-y-1">
                    <div className="font-semibold text-purple-300 flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4" /> AI & Federated Modules
                    </div>
                    <p>Switch tabs to evaluate real Random Forest & PyTorch MLP metrics, run 3-client Flower FedAvg rounds, inspect SHAP explanations, and export CSV datasets.</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
                <p>
                  <strong className="text-white">FedXCollision</strong> is a research prototype that combines a rule-based warehouse AGV simulator, a 3D monitoring interface, supervised collision classification, federated learning and SHAP explanations. The simulator generates the training data. A physical Arduino Uno prototype (ultrasonic distance, LEDs, buzzer, LCD) is linked to the backend over USB serial; its readings are shown on the Arduino Hardware page and are kept separate from simulated data and ML predictions.
                </p>
                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 space-y-1.5">
                  <div className="font-semibold text-cyan-300">Implemented Pipeline</div>
                  <ul className="list-disc list-inside space-y-1 text-slate-300">
                    <li><strong>5 Collision Classes:</strong> No Collision (0), Head-on (1), Cross (2), Node Occupancy (3), Shelf Occupancy (4).</li>
                    <li><strong>Centralized ML:</strong> Random Forest baseline & PyTorch MLP trained on reproducible simulation CSV data.</li>
                    <li><strong>Federated Learning:</strong> 3 independent warehouse clients (Warehouse A, B, C) aggregated via Flower (<code className="text-cyan-300">flwr</code>) FedAvg on PyTorch MLP weights under IID and Non-IID splits.</li>
                    <li><strong>Explainable AI:</strong> Real per-prediction feature attributions via <code className="text-cyan-300">shap.TreeExplainer</code> and <code className="text-cyan-300">shap.KernelExplainer</code>.</li>
                  </ul>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                onClick={() => setModal(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Close
              </button>
              <button
                onClick={() => {
                  setModal(null)
                  handleLaunch()
                }}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-xs font-bold text-slate-950 cursor-pointer"
              >
                Enter the System
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

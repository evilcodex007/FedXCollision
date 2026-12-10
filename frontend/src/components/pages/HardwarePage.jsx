import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  CircuitBoard, Usb, Send, MessageSquare, AlertCircle, PlugZap, RefreshCw, Unplug, Radio, Ruler,
  Volume2, VolumeX, Monitor, Activity, Clock, Cpu, Boxes, Lightbulb, ScrollText, ShieldAlert,
} from 'lucide-react'
import { api } from '../../api/client'
import { PageHeader, Panel, SafetyBadge, Segmented } from '../ui/Primitives'

// ARDUINO HARDWARE MONITOR
// Everything here comes from GET /api/hardware/* (the Flask serial service reading the Arduino Uno).
// Live values are shown only while the backend reports link === 'live'; otherwise the page shows
// OFFLINE / WAITING / STALE and no distance, so an old reading is never presented as live.
// The ultrasonic distance is a physical sensor reading, NOT an ML prediction.

const LEVEL_TO_SEVERITY = { SAFE: 'normal', WARNING: 'potential', DANGER: 'collision' }
const SAFE_ABOVE = 30
const DANGER_BELOW = 15
const GAUGE_MAX = 100

const LINK_META = {
  live: { label: 'ONLINE', cls: 'border-emerald-500/50 text-emerald-300 bg-emerald-500/10', dot: 'bg-emerald-400' },
  waiting: { label: 'WAITING FOR ARDUINO', cls: 'border-cyan-500/50 text-cyan-300 bg-cyan-500/10', dot: 'bg-cyan-400' },
  stale: { label: 'NO DATA (STALE)', cls: 'border-amber-500/50 text-amber-300 bg-amber-500/10', dot: 'bg-amber-400' },
  offline: { label: 'OFFLINE', cls: 'border-slate-600 text-slate-300 bg-slate-800/50', dot: 'bg-slate-500' },
}

const fmtTime = (iso) => {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString([], { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0')
}

function Led({ label, on, color }) {
  const colors = {
    green: 'bg-emerald-400 shadow-[0_0_14px_rgba(52,211,153,0.9)]',
    yellow: 'bg-amber-300 shadow-[0_0_14px_rgba(252,211,77,0.9)]',
    red: 'bg-red-500 shadow-[0_0_14px_rgba(239,68,68,0.9)]',
    blue: 'bg-blue-500 shadow-[0_0_14px_rgba(59,130,246,0.9)]',
  }
  const known = on !== null && on !== undefined
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className={`w-7 h-7 rounded-full border border-slate-600 ${known && on ? colors[color] : 'bg-slate-800'}`} aria-hidden />
      <div className="text-[10px] text-slate-400 uppercase tracking-wider">{label}</div>
      <div className={`text-[10px] font-mono-tech ${known ? (on ? 'text-slate-100' : 'text-slate-500') : 'text-slate-600'}`}>{known ? (on ? 'ON' : 'OFF') : '?'}</div>
    </div>
  )
}

function DistanceGauge({ cm }) {
  const pos = (v) => `${(Math.min(v, GAUGE_MAX) / GAUGE_MAX) * 100}%`
  return (
    <div className="mt-3" aria-hidden>
      <div className="relative h-3 rounded-full overflow-hidden flex">
        <div className="bg-red-500/50" style={{ width: pos(DANGER_BELOW) }} />
        <div className="bg-amber-400/50" style={{ width: `${((SAFE_ABOVE - DANGER_BELOW) / GAUGE_MAX) * 100}%` }} />
        <div className="bg-emerald-500/40 flex-1" />
        {cm !== null && cm !== undefined && (
          <div className="absolute top-[-3px] w-1.5 h-[18px] rounded bg-white shadow-[0_0_10px_white]" style={{ left: `calc(${pos(cm)} - 3px)` }} />
        )}
      </div>
      <div className="relative h-4 text-[10px] text-slate-500 font-mono-tech">
        <span className="absolute left-0">0</span>
        <span className="absolute" style={{ left: pos(DANGER_BELOW), transform: 'translateX(-50%)' }}>15</span>
        <span className="absolute" style={{ left: pos(SAFE_ABOVE), transform: 'translateX(-50%)' }}>30</span>
        <span className="absolute right-0">{GAUGE_MAX}+ cm</span>
      </div>
    </div>
  )
}

function DistanceTrace({ readings }) {
  const W = 560
  const H = 120
  const pts = readings.filter((r) => r.distance_cm !== null && r.distance_cm !== undefined)
  if (readings.length < 2) return <div className="text-xs text-slate-500 py-6 text-center">Waiting for readings…</div>
  const n = readings.length
  const sx = (i) => (i / (n - 1)) * W
  const sy = (v) => H - (Math.min(v, GAUGE_MAX) / GAUGE_MAX) * H
  let d = ''
  readings.forEach((r, i) => {
    if (r.distance_cm === null || r.distance_cm === undefined) return
    const prev = readings[i - 1]
    d += `${!prev || prev.distance_cm === null ? 'M' : 'L'}${sx(i).toFixed(1)},${sy(r.distance_cm).toFixed(1)} `
  })
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-28" role="img" aria-label={`Last ${n} distance readings from the ultrasonic sensor`}>
      <rect x="0" y={sy(DANGER_BELOW)} width={W} height={H - sy(DANGER_BELOW)} fill="rgba(239,68,68,0.10)" />
      <rect x="0" y={sy(SAFE_ABOVE)} width={W} height={sy(DANGER_BELOW) - sy(SAFE_ABOVE)} fill="rgba(245,158,11,0.10)" />
      {[DANGER_BELOW, SAFE_ABOVE].map((v) => (
        <line key={v} x1="0" x2={W} y1={sy(v)} y2={sy(v)} stroke="rgba(148,163,184,0.35)" strokeDasharray="4 4" />
      ))}
      {readings.map((r, i) =>
        r.sensor_error ? <rect key={i} x={sx(i) - 1} y="0" width="2" height={H} fill="rgba(148,163,184,0.35)" /> : null,
      )}
      <path d={d} fill="none" stroke="#22d3ee" strokeWidth="2" />
      {pts.length > 0 && (
        <circle cx={sx(n - 1)} cy={sy(readings[n - 1].distance_cm ?? 0)} r="3.5" fill="#22d3ee" opacity={readings[n - 1].distance_cm === null ? 0 : 1} />
      )}
    </svg>
  )
}

function LcdPreview({ lcd }) {
  const l1 = lcd ? lcd.line1 : ' '.repeat(16)
  const l2 = lcd ? lcd.line2 : ' '.repeat(16)
  return (
    <div className="rounded-lg border-4 border-slate-700 bg-[#0d2a12] px-3 py-2 inline-block" aria-label={`LCD: ${l1.trim()} / ${l2.trim()}`}>
      {[l1, l2].map((l, i) => (
        <pre key={i} className="font-mono text-[15px] leading-5 text-lime-300 m-0 tracking-[0.12em]" style={{ textShadow: '0 0 6px rgba(163,230,53,0.6)' }}>{l}</pre>
      ))}
    </div>
  )
}

export default function HardwarePage({ simState }) {
  const [phase, setPhase] = useState('checking') // checking | ok | no-endpoint | offline
  const [status, setStatus] = useState(null)
  const [readings, setReadings] = useState([])
  const [message, setMessage] = useState('')
  const [port, setPort] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const inflight = useRef(false)

  const load = useCallback(async () => {
    if (inflight.current) return
    inflight.current = true
    try {
      const data = await api.getHardwareStatus()
      setStatus(data)
      setPhase('ok')
      setPort((p) => p || data.port || data.available_ports?.find((x) => x.likely_arduino)?.device || data.available_ports?.[0]?.device || '')
      if (data.link === 'live' || data.link === 'stale') {
        const r = await api.getHardwareReadings(120)
        setReadings(r.readings || [])
      } else {
        setReadings([])
      }
    } catch (e) {
      setPhase(e.status === 404 ? 'no-endpoint' : 'offline')
      setMessage(e.message)
      setStatus(null)
      setReadings([])
    } finally {
      inflight.current = false
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const connected = phase === 'ok' && status?.connected
  useEffect(() => {
    const period = connected ? 500 : 2000
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, period)
    return () => clearInterval(t)
  }, [connected, load])

  const act = async (fn) => {
    setBusy(true)
    setActionError('')
    try {
      const res = await fn()
      if (res && typeof res === 'object' && 'connected' in res) setStatus((s) => ({ ...s, ...res }))
    } catch (e) {
      setActionError(e.message)
    } finally {
      setBusy(false)
      load()
    }
  }

  const link = phase === 'ok' ? status?.link || (status?.connected ? 'waiting' : 'offline') : 'offline'
  const linkMeta = LINK_META[link] || LINK_META.offline
  const reading = link === 'live' ? status?.reading : null
  const outLevel = reading?.output_status
  const ports = (status?.available_ports || []).map((p) => (typeof p === 'string' ? { device: p, description: '' } : p))
  const legacy = status?.firmware === 'legacy'
  const canCommand = connected && !legacy
  const simLevel = simState?.simulation ? simState.hardware_warning_level : undefined
  const pred = simState?.ml_prediction

  const linkText = {
    live: `Arduino online on ${status?.port}. Readings are live from the ultrasonic sensor.`,
    waiting: `Port ${status?.port} is open. Waiting for the Arduino (the Uno restarts when the port opens, about 2–3 s).`,
    stale: `Port ${status?.port} is open but no valid reading for over 2.5 s. Check the USB cable, the sketch, or the baud rate.`,
    offline: 'Arduino not connected. No hardware values are shown.',
  }[link]

  return (
    <div className="space-y-4">
      <PageHeader
        icon={CircuitBoard}
        title="ARDUINO HARDWARE MONITOR"
        subtitle="Physical prototype: Arduino Uno + HC-SR04 ultrasonic sensor, LEDs, buzzer and 16x2 I2C LCD, connected to the FedXCollision backend over USB serial (9600 baud). Distance values are physical sensor readings, not ML predictions."
      >
        <span className="px-2.5 py-1 rounded-md border border-cyan-500/40 text-cyan-300 bg-cyan-500/10 font-semibold tracking-wider">SOURCE: ARDUINO SERIAL</span>
        <button onClick={load} className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-cyan-400/60 text-slate-200 flex items-center gap-1.5 cursor-pointer">
          <RefreshCw className={`w-3.5 h-3.5 ${phase === 'checking' ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </PageHeader>

      {/* Link status banner */}
      <Panel>
        <div className="flex flex-wrap items-center gap-4">
          <div className={`w-16 h-16 rounded-2xl border flex items-center justify-center ${link === 'live' ? 'border-emerald-400/50 bg-emerald-500/10' : 'border-slate-600 bg-slate-800/40'}`}>
            <PlugZap className={`w-7 h-7 ${link === 'live' ? 'text-emerald-300' : 'text-slate-500'}`} aria-hidden />
          </div>
          <div className="flex-1 min-w-[240px]">
            <div className="text-lg font-semibold font-display text-white" role="status">
              {phase === 'checking' && 'Checking the hardware link…'}
              {phase === 'no-endpoint' && 'Not available: this backend has no hardware routes'}
              {phase === 'offline' && 'Backend not reachable'}
              {phase === 'ok' && linkText}
            </div>
            <p className="text-xs text-slate-400 mt-1 max-w-3xl">
              {phase === 'no-endpoint' && 'Run the FedXCollision backend from this project (backend/app.py) to enable the Arduino link.'}
              {phase === 'offline' && `${message}. Start the Flask backend on port 5000.`}
              {phase === 'ok' && !connected && !status.pyserial_available && 'pyserial is not installed in the backend environment, so no port can be opened (pip install pyserial).'}
              {phase === 'ok' && !connected && status.pyserial_available && 'Pick the COM port below and connect. Close the Arduino IDE Serial Monitor first (only one program can use the port).'}
              {phase === 'ok' && legacy && 'The board is running the older sketch: distance and status are read, but it cannot receive SAFE/WARNING/DANGER commands. Upload FedXCollision_Arduino.ino.'}
              {phase === 'ok' && status?.last_error && <span className="text-red-300 block mt-1">Last error: {status.last_error}</span>}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <span className={`px-3 py-1.5 rounded-lg border text-xs font-semibold tracking-wider flex items-center gap-2 ${linkMeta.cls}`}>
              <span className={`w-2 h-2 rounded-full ${linkMeta.dot} ${link === 'live' ? 'animate-pulse' : ''}`} aria-hidden />
              {linkMeta.label}
            </span>
            <span className="text-[11px] text-slate-400 font-mono-tech flex items-center gap-1">
              <Clock className="w-3 h-3" aria-hidden /> Last message {fmtTime(status?.last_rx_at)}
              {status?.seconds_since_rx !== null && status?.seconds_since_rx !== undefined && connected ? ` (${status.seconds_since_rx.toFixed(1)} s ago)` : ''}
            </span>
          </div>
        </div>
      </Panel>

      {phase === 'ok' && (
        <>
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
            {/* Live distance */}
            <Panel title="Live ultrasonic distance" icon={Ruler} className="xl:col-span-2"
              right={<span className="text-[10px] text-slate-500 uppercase tracking-wider">HC-SR04 · TRIG D9 · ECHO D10</span>}>
              <div className="flex flex-wrap items-end gap-6">
                <div>
                  <div className="text-5xl font-bold font-display text-white tabular-nums" aria-live="polite">
                    {reading ? (reading.distance_cm !== null ? reading.distance_cm.toFixed(1) : '— —') : '—'}
                    <span className="text-xl text-slate-400 ml-1">cm</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {reading ? `Reading #${reading.seq ?? '—'} · ${fmtTime(reading.received_at)} · ${reading.age_s?.toFixed(1)} s old` : link === 'offline' ? 'OFFLINE: no live reading' : 'No live reading'}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-400">Box status (shown on LEDs)</div>
                  {reading && LEVEL_TO_SEVERITY[outLevel] ? (
                    <SafetyBadge severity={LEVEL_TO_SEVERITY[outLevel]} size="lg" />
                  ) : reading && outLevel === 'ERROR' ? (
                    <span className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold tracking-wider border-slate-500 text-slate-200 bg-slate-700/40"><ShieldAlert className="w-4 h-4" /> SENSOR ERROR</span>
                  ) : (
                    <span className="inline-flex px-3 py-1.5 rounded-md border border-slate-700 text-sm text-slate-500 tracking-wider">OFFLINE</span>
                  )}
                  {reading && (
                    <div className="text-[11px] text-slate-400">
                      Sensor alone: <span className="font-mono-tech text-slate-200">{reading.sensor_status}</span>
                      {' · '}Backend level on board: <span className="font-mono-tech text-slate-200">{reading.host_level ?? '—'}</span>
                    </div>
                  )}
                </div>
              </div>
              <DistanceGauge cm={reading?.distance_cm ?? null} />
              <div className="mt-2">
                <div className="text-[11px] text-slate-400 mb-1">Recent readings (last {readings.length}, grey bars = sensor timeout)</div>
                {connected ? <DistanceTrace readings={readings} /> : <div className="text-xs text-slate-500 py-6 text-center">OFFLINE: connect the Arduino to see readings.</div>}
              </div>
            </Panel>

            {/* Sensor error + outputs */}
            <Panel title="Outputs on the box" icon={Lightbulb}>
              <div className={`mb-3 rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${reading?.sensor_error ? 'border-red-500/50 bg-red-500/10 text-red-200' : 'border-slate-700 bg-slate-900/50 text-slate-400'}`} role={reading?.sensor_error ? 'alert' : undefined}>
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden />
                {!reading ? 'Sensor: unknown (offline)' : reading.sensor_error ? 'SENSOR TIMEOUT: no echo. Check the HC-SR04 wiring or point it at an object within ~4 m.' : 'Sensor: OK'}
              </div>
              <div className="flex justify-around">
                <Led label="Green" color="green" on={reading?.leds ? reading.leds.green : null} />
                <Led label="Yellow" color="yellow" on={reading?.leds ? reading.leds.yellow : null} />
                <Led label="Red" color="red" on={reading?.leds ? reading.leds.red : null} />
                <Led label="Blue" color="blue" on={reading?.leds ? reading.leds.blue : null} />
              </div>
              <div className="mt-4 flex items-center justify-between text-sm">
                <span className="text-slate-400 flex items-center gap-1.5">
                  {reading?.buzzer && reading.buzzer !== 'OFF' ? <Volume2 className="w-4 h-4 text-amber-300" /> : <VolumeX className="w-4 h-4" />} Buzzer (D8)
                </span>
                <span className="font-mono-tech text-slate-100">{reading?.buzzer ?? (reading ? 'unknown' : '—')}</span>
              </div>
              <div className="mt-4">
                <div className="text-[11px] text-slate-400 mb-1.5 flex items-center gap-1.5"><Monitor className="w-3.5 h-3.5" /> LCD 16x2 (I2C 0x27)</div>
                <LcdPreview lcd={reading?.lcd_expected} />
                <p className="text-[10px] text-slate-500 mt-1.5">
                  {reading?.lcd_expected ? 'Text the sketch writes for this reading (derived from the reported state; the LCD cannot be read back). * = backend link active.' : 'LCD text cannot be determined while offline or with the older sketch.'}
                </p>
              </div>
              {legacy && <p className="text-[10px] text-amber-300 mt-2">Older sketch: LED and buzzer states are not reported.</p>}
            </Panel>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
            {/* Connection */}
            <Panel title="Serial connection" icon={Usb}>
              <div className="flex flex-wrap items-center gap-2">
                {connected ? (
                  <span className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-emerald-500/40 text-sm text-emerald-200 font-mono-tech">{status.port}</span>
                ) : ports.length > 0 ? (
                  <select aria-label="Serial port" value={port} onChange={(e) => setPort(e.target.value)} className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-slate-200 max-w-[16rem]">
                    {ports.map((p) => (
                      <option key={p.device} value={p.device}>
                        {p.device}{p.description && p.description !== 'n/a' ? ` · ${p.description}` : ''}{p.likely_arduino ? ' (Arduino?)' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input aria-label="Serial port" value={port} onChange={(e) => setPort(e.target.value)} placeholder="COM3" className="w-28 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-slate-200 font-mono-tech" />
                )}
                {connected ? (
                  <button disabled={busy} onClick={() => act(api.hardwareDisconnect)} className="px-3 py-1.5 rounded-lg bg-slate-900 border border-red-500/40 hover:border-red-400 text-red-300 text-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                    <Unplug className="w-4 h-4" /> Disconnect
                  </button>
                ) : (
                  <button disabled={busy || !port || !status.pyserial_available} onClick={() => act(() => api.hardwareConnect(port))} className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 text-slate-950 font-semibold text-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                    <PlugZap className="w-4 h-4" /> {busy ? 'Connecting…' : 'Connect'}
                  </button>
                )}
              </div>
              <dl className="mt-3 space-y-1.5 text-xs">
                {[
                  ['Baud rate', status.baud],
                  ['Firmware', status.firmware === 'fedx' ? `FedXCollision sketch (protocol ${status.protocol_version})` : status.firmware === 'legacy' ? 'Older sketch (read-only)' : '—'],
                  ['Ports seen', ports.length ? ports.map((p) => p.device).join(', ') : 'none (plug in the Arduino, then Refresh)'],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3"><dt className="text-slate-400">{k}</dt><dd className="font-mono-tech text-slate-200 text-right truncate">{v ?? '—'}</dd></div>
                ))}
              </dl>
              <p className="text-[11px] text-slate-500 mt-2">Windows: Device Manager → Ports (COM &amp; LPT) → "Arduino Uno (COMx)" or "USB-SERIAL CH340 (COMx)".</p>
              {actionError && (
                <div role="alert" className="mt-2 text-xs text-red-300 flex items-center gap-1.5"><AlertCircle className="w-3.5 h-3.5" /> {actionError}</div>
              )}
            </Panel>

            {/* Control */}
            <Panel title="Backend control of the box" icon={Radio}>
              <Segmented
                label="What the backend sends"
                value={status.control_mode || 'sensor'}
                onChange={(m) => { if (canCommand) act(() => (m === 'manual' ? api.hardwareMode('manual', status.manual_level || 'SAFE') : api.hardwareMode(m))) }}
                options={[
                  { value: 'sensor', label: 'Sensor only' },
                  { value: 'manual', label: 'Manual test' },
                  { value: 'simulation', label: 'Mirror simulation' },
                ]}
              />
              <p className="text-[11px] text-slate-400 mt-2">
                {status.control_mode === 'sensor' && 'Sends AUTO: the box uses only its own distance sensor.'}
                {status.control_mode === 'manual' && 'Sends the level you pick below. The box still shows DANGER if something is closer than 15 cm.'}
                {status.control_mode === 'simulation' && 'Sends the rule-based level of the SIMULATED warehouse (not the ML prediction). The box shows the worse of that and its sensor.'}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {['SAFE', 'WARNING', 'DANGER'].map((lvl) => (
                  <button key={lvl} disabled={busy || !canCommand} onClick={() => act(() => api.hardwareTest(lvl))}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border bg-slate-900 disabled:opacity-40 cursor-pointer ${status.control_mode === 'manual' && status.manual_level === lvl ? 'border-cyan-400 text-cyan-200' : 'border-slate-700 text-slate-200 hover:border-cyan-400/60'}`}>
                    {lvl}
                  </button>
                ))}
                <button disabled={busy || !canCommand} onClick={() => act(() => api.hardwareTest('AUTO'))} className="px-2.5 py-1 rounded-lg text-xs font-semibold border border-slate-700 bg-slate-900 hover:border-cyan-400/60 text-slate-200 disabled:opacity-40 cursor-pointer">AUTO</button>
                <button disabled={busy || !canCommand} onClick={() => act(() => api.hardwareCommand('PING'))} className="px-2.5 py-1 rounded-lg text-xs border border-slate-700 bg-slate-900 hover:border-cyan-400/60 text-slate-300 disabled:opacity-40 cursor-pointer">PING</button>
              </div>
              <dl className="mt-3 space-y-1.5 text-xs">
                <div className="flex justify-between"><dt className="text-slate-400">Command being sent (every 1 s)</dt><dd className="font-mono-tech text-slate-100">{connected ? status.command : '—'}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-400">Last acknowledged by Arduino</dt><dd className="font-mono-tech text-slate-100">{connected && status.last_ack ? status.last_ack : '—'}</dd></div>
              </dl>
              <p className="text-[10px] text-slate-500 mt-2">Fail-safe: if the box hears nothing for 3 s (backend stopped, cable pulled) it drops the backend level and runs on its sensor.</p>
            </Panel>

            {/* Serial traffic */}
            <Panel title="Serial traffic" icon={MessageSquare}>
              <dl className="space-y-1.5 text-xs">
                {[
                  [MessageSquare, 'Last received', status.last_rx_line],
                  [Clock, 'Received at', fmtTime(status.last_rx_at)],
                  [Send, 'Last sent', status.last_sent ? `${status.last_sent} @ ${fmtTime(status.last_sent_at)}` : null],
                  [Activity, 'Lines in / out', `${status.rx_lines ?? 0} / ${status.sent_count ?? 0}`],
                  [AlertCircle, 'Invalid lines', status.parse_errors ? `${status.parse_errors} (${status.last_parse_error})` : 0],
                  [AlertCircle, 'Arduino errors', status.arduino_errors ? `${status.arduino_errors} (last: ${status.last_arduino_error})` : 0],
                ].map(([Icon, label, v]) => (
                  <div key={label} className="flex items-center justify-between gap-3">
                    <dt className="text-slate-400 flex items-center gap-1.5 shrink-0"><Icon className="w-3.5 h-3.5" aria-hidden /> {label}</dt>
                    <dd className="font-mono-tech truncate text-slate-100" title={v === null || v === undefined ? '' : String(v)}>{v === null || v === undefined || v === '' ? '—' : String(v)}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-2 text-[11px] text-slate-400 flex items-center gap-1.5"><ScrollText className="w-3.5 h-3.5" /> Recent lines</div>
              <div className="mt-1 h-28 overflow-y-auto rounded-lg bg-slate-950/80 border border-slate-800 p-2 font-mono text-[10px] leading-4">
                {(status.recent_lines || []).length === 0 && <div className="text-slate-600">No traffic.</div>}
                {(status.recent_lines || []).slice().reverse().map((l, i) => (
                  <div key={i} className={l.dir === 'tx' ? 'text-cyan-300' : 'text-slate-300'}>
                    <span className="text-slate-600">{fmtTime(l.at)}</span> {l.dir === 'tx' ? '→' : '←'} {l.line}
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          {/* Data sources, kept apart */}
          <Panel title="Data sources on this page (kept separate)" icon={Boxes}>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
                <div className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold mb-1">1 · Physical sensor (Arduino)</div>
                <div className="text-slate-200">{reading ? (reading.distance_cm !== null ? `${reading.distance_cm.toFixed(1)} cm → ${reading.sensor_status}` : 'Sensor timeout') : 'OFFLINE'}</div>
                <div className="text-slate-500 mt-1">Measured by the HC-SR04 and classified by fixed thresholds (&gt;30 SAFE, 15–30 WARNING, &lt;15 DANGER). Not machine learning.</div>
              </div>
              <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3">
                <div className="text-[10px] uppercase tracking-wider text-violet-300 font-semibold mb-1 flex items-center gap-1"><Cpu className="w-3 h-3" /> 2 · ML prediction (simulated warehouse)</div>
                <div className="text-slate-200">{pred ? `${pred.predicted_label} (${(pred.confidence * 100).toFixed(1)}%)${pred.agv_pair ? ` · ${pred.agv_pair.join(' vs ')}` : ''}` : 'No AGV pair to classify'}</div>
                <div className="text-slate-500 mt-1">Model input is a simulated AGV pair (20 kinematic features), never the ultrasonic distance. Federated results are on the Federated Learning page.</div>
              </div>
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3">
                <div className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold mb-1">3 · Simulation rule level</div>
                <div className="flex items-center gap-2">{simLevel ? <SafetyBadge severity={LEVEL_TO_SEVERITY[simLevel]} /> : <span className="text-slate-500">—</span>}<span className="text-slate-400">{simState?.simulation?.running ? 'simulation running' : 'simulation paused'}</span></div>
                <div className="text-slate-500 mt-1">Rule-based detector on the simulated warehouse. Sent to the box only in "Mirror simulation" mode.</div>
              </div>
            </div>
          </Panel>
        </>
      )}
    </div>
  )
}

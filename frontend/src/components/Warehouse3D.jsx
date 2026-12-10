import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Billboard, Line, OrbitControls, RoundedBox, Text as DreiText } from '@react-three/drei'
import * as THREE from 'three'
import { useSettings } from '../context/Settings'

// Shared with the rest of the UI via lib/severity.js (SAFE / WARNING / DANGER)
const STATUS_COLORS = {
  normal: '#22c55e',
  potential: '#f59e0b',
  collision: '#ef4444',
}
const STATUS_WORD = { normal: 'SAFE', potential: 'WARNING', collision: 'DANGER' }

// 3D labels use a bundled font (no CDN fetch, works offline) and never block the scene while loading.
const LABEL_FONT = '/fonts/Inter-SemiBold.otf'
function Text(props) {
  return (
    <Suspense fallback={null}>
      <DreiText font={LABEL_FONT} {...props} />
    </Suspense>
  )
}

function gridToWorld(gx, gy, cols, rows, y = 0) {
  return [gx - cols / 2 + 0.5, y, gy - rows / 2 + 0.5]
}

function CameraRig({ cameraPreset, resetSignal, selectedAgv, cols, rows, controlsRef }) {
  const { camera } = useThree()
  const goalPos = useRef(null)
  const goalTarget = useRef(null)

  useEffect(() => {
    if (cameraPreset === 'top') {
      goalPos.current = new THREE.Vector3(0, 19.5, 0.01)
      goalTarget.current = new THREE.Vector3(0, 0, 0)
    } else if (cameraPreset === 'iso') {
      goalPos.current = new THREE.Vector3(14.5, 13.5, 13.5)
      goalTarget.current = new THREE.Vector3(0, 0, 0)
    } else if (cameraPreset === 'side') {
      goalPos.current = new THREE.Vector3(0, 7.2, 16.5)
      goalTarget.current = new THREE.Vector3(0, 0.6, 0)
    } else if (cameraPreset !== 'follow') {
      goalPos.current = new THREE.Vector3(-12.0, 12.8, 14.0)
      goalTarget.current = new THREE.Vector3(0, 0, 0)
    }
  }, [cameraPreset, resetSignal])

  useFrame((_, delta) => {
    if (cameraPreset === 'follow' && selectedAgv && controlsRef.current) {
      const [wx, , wz] = gridToWorld(selectedAgv.x, selectedAgv.y, cols, rows, 0)
      const desiredTarget = new THREE.Vector3(wx, 0.55, wz)
      const desiredPos = new THREE.Vector3(wx - 4.8, 5.4, wz + 5.6)
      camera.position.lerp(desiredPos, Math.min(1, delta * 4.5))
      controlsRef.current.target.lerp(desiredTarget, Math.min(1, delta * 5.5))
      controlsRef.current.update()
      return
    }

    if (goalPos.current && goalTarget.current && controlsRef.current) {
      camera.position.lerp(goalPos.current, Math.min(1, delta * 6))
      controlsRef.current.target.lerp(goalTarget.current, Math.min(1, delta * 6))
      controlsRef.current.update()
      if (camera.position.distanceTo(goalPos.current) < 0.08) {
        goalPos.current = null
        goalTarget.current = null
      }
    }
  })

  return null
}

function WarehouseFloor({ cols, rows }) {
  const gridLines = useMemo(() => {
    const lines = []
    for (let x = 0; x <= cols; x++) {
      const wx = x - cols / 2
      lines.push([
        [wx, 0.012, -rows / 2],
        [wx, 0.012, rows / 2],
      ])
    }
    for (let z = 0; z <= rows; z++) {
      const wz = z - rows / 2
      lines.push([
        [-cols / 2, 0.012, wz],
        [cols / 2, 0.012, wz],
      ])
    }
    return lines
  }, [cols, rows])

  const mainCorridorZ = 6 - rows / 2 + 0.5

  return (
    <group>
      {/* Main industrial dark floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[cols + 2.5, rows + 2.5]} />
        <meshStandardMaterial color="#070d1b" roughness={0.82} metalness={0.22} />
      </mesh>

      {/* Main central transit corridor lane marking */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, mainCorridorZ]} receiveShadow>
        <planeGeometry args={[cols - 0.5, 1.05]} />
        <meshStandardMaterial color="#0b1a30" emissive="#0ea5e9" emissiveIntensity={0.08} />
      </mesh>

      {/* Neon perimeter safety rails */}
      <mesh position={[0, 0.02, -rows / 2 - 0.18]}>
        <boxGeometry args={[cols + 0.6, 0.1, 0.16]} />
        <meshStandardMaterial color="#0f172a" emissive="#00e5ff" emissiveIntensity={0.35} />
      </mesh>
      <mesh position={[0, 0.02, rows / 2 + 0.18]}>
        <boxGeometry args={[cols + 0.6, 0.1, 0.16]} />
        <meshStandardMaterial color="#0f172a" emissive="#00e5ff" emissiveIntensity={0.35} />
      </mesh>
      <mesh position={[-cols / 2 - 0.18, 0.02, 0]}>
        <boxGeometry args={[0.16, 0.1, rows + 0.6]} />
        <meshStandardMaterial color="#0f172a" emissive="#3b82f6" emissiveIntensity={0.35} />
      </mesh>
      <mesh position={[cols / 2 + 0.18, 0.02, 0]}>
        <boxGeometry args={[0.16, 0.1, rows + 0.6]} />
        <meshStandardMaterial color="#0f172a" emissive="#3b82f6" emissiveIntensity={0.35} />
      </mesh>

      {/* Crisp grid lines */}
      {gridLines.map((pts, idx) => (
        <Line
          key={idx}
          points={pts}
          color={idx % 2 === 0 ? '#183d62' : '#0f2740'}
          lineWidth={1}
          transparent
          opacity={0.78}
        />
      ))}

      {/* Subtle aisle labels */}
      <Text
        position={[0, 0.03, mainCorridorZ + 0.36]}
        rotation={[-Math.PI / 2, 0, 0]}
        fontSize={0.22}
        color="#38bdf8"
        fillOpacity={0.45}
        anchorX="center"
      >
        MAIN TRANSIT CORRIDOR
      </Text>
    </group>
  )
}

// Walls and dock doors: gives the floor depth like the reference image.
function FacilityShell({ cols, rows, loadingZones }) {
  const W = cols + 2.5
  const D = rows + 2.5
  const wallH = 3.2
  const northDocks = loadingZones.filter((z) => z.y < rows / 2)
  return (
    <group>
      {/* North wall */}
      <mesh position={[0, wallH / 2, -D / 2]} receiveShadow>
        <boxGeometry args={[W, wallH, 0.2]} />
        <meshStandardMaterial color="#0a1222" roughness={0.9} metalness={0.2} />
      </mesh>
      {/* East wall (far side from the default camera) */}
      <mesh position={[W / 2, wallH / 2, 0]} receiveShadow>
        <boxGeometry args={[0.2, wallH, D]} />
        <meshStandardMaterial color="#09101f" roughness={0.9} metalness={0.2} />
      </mesh>
      {/* Neon trim along wall tops and bases */}
      {[
        [0, wallH, -D / 2 + 0.12, W, 0.05, 0.05, '#22d3ee'],
        [0, 0.06, -D / 2 + 0.12, W, 0.05, 0.05, '#3b82f6'],
        [W / 2 - 0.12, wallH, 0, 0.05, 0.05, D, '#22d3ee'],
        [W / 2 - 0.12, 0.06, 0, 0.05, 0.05, D, '#3b82f6'],
      ].map(([x, y, z, w, h, d, c], i) => (
        <mesh key={i} position={[x, y, z]}>
          <boxGeometry args={[w, h, d]} />
          <meshBasicMaterial color={c} toneMapped={false} />
        </mesh>
      ))}
      {/* Dock doors with signage on the north wall, from the backend's loading zones */}
      {northDocks.map((lz) => {
        const [wx] = gridToWorld(lz.x + lz.w / 2 - 0.5, 0, cols, rows)
        return (
          <group key={lz.id} position={[wx, 0, -D / 2 + 0.12]}>
            <mesh position={[0, 1.1, 0]}>
              <boxGeometry args={[2.0, 2.2, 0.04]} />
              <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.45} />
            </mesh>
            {[0.3, 0.6, 0.9, 1.2, 1.5, 1.8].map((y) => (
              <mesh key={y} position={[0, y, 0.03]}>
                <boxGeometry args={[1.94, 0.02, 0.01]} />
                <meshStandardMaterial color="#334155" />
              </mesh>
            ))}
            <mesh position={[0, 2.45, 0.04]}>
              <boxGeometry args={[1.6, 0.04, 0.02]} />
              <meshBasicMaterial color="#e0f2fe" toneMapped={false} />
            </mesh>
            <Text position={[0, 2.78, 0.05]} fontSize={0.32} color="#cbd5e1" anchorX="center" letterSpacing={0.08}>
              {`DOCK ${lz.id.replace('LZ-', '')}`}
            </Text>
          </group>
        )
      })}
    </group>
  )
}

// Painted floor lanes: dashed markings under every unique route segment.
function LaneMarkings({ agvs, cols, rows }) {
  const segments = useMemo(() => {
    const seen = new Map()
    for (const agv of agvs) {
      const r = agv.route || []
      for (let i = 0; i < r.length; i++) {
        const a = r[i]
        const b = r[(i + 1) % r.length]
        const key = [a, b].map((p) => p.join(',')).sort().join('|')
        if (!seen.has(key)) seen.set(key, [gridToWorld(a[0], a[1], cols, rows, 0.014), gridToWorld(b[0], b[1], cols, rows, 0.014)])
      }
    }
    return [...seen.values()]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agvs.map((a) => a.id).join(','), cols, rows])

  return (
    <group>
      {segments.map((pts, i) => (
        <Line key={i} points={pts} color="#eab308" lineWidth={1.4} dashed dashSize={0.3} gapSize={0.22} transparent opacity={0.55} />
      ))}
    </group>
  )
}

function StorageRack({ gx, gy, cols, rows, isAlerted, isSelected, onSelect }) {
  const [hovered, setHovered] = useState(false)
  const [wx, , wz] = gridToWorld(gx, gy, cols, rows, 0)

  const beamColor = isAlerted ? '#ef4444' : isSelected || hovered ? '#00e5ff' : '#0ea5e9'
  const crateColorA = isAlerted ? '#f97316' : '#b7823f'
  const crateColorB = isAlerted ? '#dc2626' : '#9a6a32'

  return (
    <group
      position={[wx, 0, wz]}
      onPointerOver={(e) => {
        e.stopPropagation()
        setHovered(true)
        document.body.style.cursor = 'pointer'
      }}
      onPointerOut={() => {
        setHovered(false)
        document.body.style.cursor = 'auto'
      }}
      onClick={(e) => {
        e.stopPropagation()
        onSelect({
          type: 'rack',
          id: `RACK-${gx}-${gy}`,
          title: `Industrial Storage Rack (${gx}, ${gy})`,
          x: gx,
          y: gy,
          details: isAlerted
            ? 'ALERT: AGV shelf encroachment detected on this rack bay.'
            : '2-tier heavy pallet rack with active RFID inventory tracking.',
        })
      }}
    >
      {/* Highlighted safety base pad */}
      <mesh position={[0, 0.025, 0]} receiveShadow>
        <boxGeometry args={[0.92, 0.05, 0.92]} />
        <meshStandardMaterial
          color={isAlerted ? '#450a0a' : hovered || isSelected ? '#0e2c4a' : '#101d35'}
          emissive={beamColor}
          emissiveIntensity={isAlerted ? 0.75 : hovered || isSelected ? 0.45 : 0.16}
        />
      </mesh>

      {/* Corner steel uprights */}
      {[
        [-0.38, -0.38],
        [0.38, -0.38],
        [-0.38, 0.38],
        [0.38, 0.38],
      ].map(([px, pz], i) => (
        <mesh key={i} position={[px, 0.95, pz]} castShadow>
          <boxGeometry args={[0.07, 1.9, 0.07]} />
          <meshStandardMaterial color="#1d4ed8" metalness={0.6} roughness={0.35} emissive="#1e3a8a" emissiveIntensity={0.25} />
        </mesh>
      ))}

      {/* Three shelf decks with glowing top LED trim */}
      {[0.58, 1.28, 1.88].map((hy, i) => (
        <mesh key={i} position={[0, hy, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.86, 0.055, 0.86]} />
          <meshStandardMaterial
            color="#1e293b"
            metalness={0.55}
            roughness={0.4}
            emissive={i === 2 ? beamColor : '#000000'}
            emissiveIntensity={i === 2 ? (isAlerted ? 0.85 : 0.42) : 0}
          />
        </mesh>
      ))}

      {/* Pallet cargo crates */}
      <RoundedBox args={[0.58, 0.44, 0.58]} radius={0.04} position={[0, 0.83, 0]} castShadow>
        <meshStandardMaterial color={crateColorA} roughness={0.35} metalness={0.25} />
      </RoundedBox>
      <RoundedBox args={[0.5, 0.38, 0.5]} radius={0.04} position={[0.03, 1.5, -0.03]} castShadow>
        <meshStandardMaterial color={crateColorB} roughness={0.35} metalness={0.25} />
      </RoundedBox>
    </group>
  )
}

function WarehouseZones({ workstations, loadingZones, restrictedZones, cols, rows, onSelectObject, selectedObject }) {
  const [hoveredId, setHoveredId] = useState(null)

  return (
    <group>
      {/* Loading Zones */}
      {loadingZones.map((lz) => {
        const cx = lz.x + lz.w / 2 - 0.5
        const cy = lz.y + lz.h / 2 - 0.5
        const [wx, , wz] = gridToWorld(cx, cy, cols, rows, 0)
        const active = hoveredId === lz.id || selectedObject?.id === lz.id
        return (
          <group
            key={lz.id}
            position={[wx, 0, wz]}
            onPointerOver={(e) => {
              e.stopPropagation()
              setHoveredId(lz.id)
              document.body.style.cursor = 'pointer'
            }}
            onPointerOut={() => {
              setHoveredId(null)
              document.body.style.cursor = 'auto'
            }}
            onClick={(e) => {
              e.stopPropagation()
              onSelectObject({
                type: 'loading',
                id: lz.id,
                title: `${lz.id} · ${lz.name}`,
                x: lz.x,
                y: lz.y,
                details: 'Automated pallet transfer dock for inbound/outbound AGV dispatch.',
              })
            }}
          >
            <mesh position={[0, 0.022, 0]} receiveShadow>
              <boxGeometry args={[lz.w - 0.06, 0.03, lz.h - 0.06]} />
              <meshStandardMaterial
                color="#0c2240"
                emissive="#3b82f6"
                emissiveIntensity={active ? 0.65 : 0.28}
                transparent
                opacity={0.9}
              />
            </mesh>
            {/* Illuminated Dock Corner Posts */}
            {[-lz.w / 2 + 0.12, lz.w / 2 - 0.12].map((px, i) => (
              <mesh key={i} position={[px, 0.35, -lz.h / 2 + 0.12]}>
                <boxGeometry args={[0.09, 0.7, 0.09]} />
                <meshStandardMaterial color="#1e293b" emissive="#60a5fa" emissiveIntensity={0.6} />
              </mesh>
            ))}
            <Text
              position={[0, 0.06, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              fontSize={0.34}
              color="#93c5fd"
              anchorX="center"
              anchorY="middle"
            >
              {lz.id}
            </Text>
          </group>
        )
      })}

      {/* Workstations */}
      {workstations.map((ws) => {
        const cx = ws.x + ws.w / 2 - 0.5
        const cy = ws.y + ws.h / 2 - 0.5
        const [wx, , wz] = gridToWorld(cx, cy, cols, rows, 0)
        const active = hoveredId === ws.id || selectedObject?.id === ws.id
        return (
          <group
            key={ws.id}
            position={[wx, 0, wz]}
            onPointerOver={(e) => {
              e.stopPropagation()
              setHoveredId(ws.id)
              document.body.style.cursor = 'pointer'
            }}
            onPointerOut={() => {
              setHoveredId(null)
              document.body.style.cursor = 'auto'
            }}
            onClick={(e) => {
              e.stopPropagation()
              onSelectObject({
                type: 'workstation',
                id: ws.id,
                title: `${ws.id} · ${ws.name}`,
                x: ws.x,
                y: ws.y,
                details: 'Robotic packing & vision QC inspection gantry station.',
              })
            }}
          >
            <mesh position={[0, 0.03, 0]} receiveShadow>
              <boxGeometry args={[ws.w - 0.08, 0.04, ws.h - 0.08]} />
              <meshStandardMaterial color="#251a54" emissive="#a855f7" emissiveIntensity={active ? 0.75 : 0.35} />
            </mesh>
            <mesh position={[-ws.w / 2 + 0.14, 0.75, 0]} castShadow>
              <boxGeometry args={[0.1, 1.5, 0.12]} />
              <meshStandardMaterial color="#475569" metalness={0.75} />
            </mesh>
            <mesh position={[ws.w / 2 - 0.14, 0.75, 0]} castShadow>
              <boxGeometry args={[0.1, 1.5, 0.12]} />
              <meshStandardMaterial color="#475569" metalness={0.75} />
            </mesh>
            <mesh position={[0, 1.5, 0]} castShadow>
              <boxGeometry args={[ws.w - 0.1, 0.14, 0.18]} />
              <meshStandardMaterial color="#3b0764" emissive="#c084fc" emissiveIntensity={0.65} />
            </mesh>
            <Text position={[0, 1.78, 0]} fontSize={0.28} color="#e9d5ff" outlineWidth={0.02} outlineColor="#040711" anchorX="center">
              {ws.id} · {ws.name}
            </Text>
          </group>
        )
      })}

      {/* Restricted High-Traffic Junctions */}
      {restrictedZones.map((rz) => {
        const [wx, , wz] = gridToWorld(rz.x, rz.y, cols, rows, 0.022)
        return (
          <group key={rz.id} position={[wx, 0.022, wz]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.35, 0.48, 24]} />
              <meshStandardMaterial
                color="#f97316"
                emissive="#f97316"
                emissiveIntensity={0.55}
                transparent
                opacity={0.48}
                side={THREE.DoubleSide}
              />
            </mesh>
          </group>
        )
      })}
    </group>
  )
}

function GlowingRoute({ agv, cols, rows }) {
  const points = useMemo(() => {
    if (!agv.route || agv.route.length < 2) return []
    const pts = agv.route.map(([rx, ry]) => gridToWorld(rx, ry, cols, rows, 0.045))
    pts.push(gridToWorld(agv.route[0][0], agv.route[0][1], cols, rows, 0.045))
    return pts
  }, [agv.route, cols, rows])

  const startPos = useMemo(() => {
    if (!agv.start_node) return [0, 0.05, 0]
    return gridToWorld(agv.start_node[0], agv.start_node[1], cols, rows, 0.05)
  }, [agv.start_node, cols, rows])

  const destPos = useMemo(() => {
    if (!agv.destination) return [0, 0.05, 0]
    return gridToWorld(agv.destination[0], agv.destination[1], cols, rows, 0.05)
  }, [agv.destination, cols, rows])

  if (points.length < 2) return null

  return (
    <group>
      <Line points={points} color={agv.color || '#00e5ff'} lineWidth={9} transparent opacity={0.14} />
      <Line points={points} color={agv.color || '#00e5ff'} lineWidth={2.6} transparent opacity={0.9} />
      <mesh position={startPos} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.2, 0.3, 20]} />
        <meshBasicMaterial color={agv.color} transparent opacity={0.85} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={destPos} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.16, 20]} />
        <meshBasicMaterial color="#a855f7" transparent opacity={0.85} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}

function AgvChip({ agv, statusColor }) {
  const accent = agv.status === 'normal' ? agv.color || '#22d3ee' : statusColor
  const text = `${agv.name}${agv.status !== 'normal' ? ` · ${STATUS_WORD[agv.status]}` : ''}${agv.paused ? ' · HOLD' : ''}`
  const w = 0.22 + text.length * 0.125
  return (
    <Billboard position={[0, 1.05, 0]}>
      <mesh position={[0, 0, -0.01]}>
        <planeGeometry args={[w + 0.06, 0.4]} />
        <meshBasicMaterial color={accent} transparent opacity={0.9} toneMapped={false} />
      </mesh>
      <mesh>
        <planeGeometry args={[w, 0.34]} />
        <meshBasicMaterial color="#040a18" transparent opacity={0.92} />
      </mesh>
      <Text position={[0, 0, 0.01]} fontSize={0.22} color="#f1f5f9" anchorX="center" anchorY="middle">
        {text}
      </Text>
    </Billboard>
  )
}

function AGVModel({ agv, cols, rows, isSelected, onSelect, showLabel = true }) {
  const groupRef = useRef()
  const ringRef = useRef()
  const lidarRef = useRef()
  const [hovered, setHovered] = useState(false)

  const statusColor = STATUS_COLORS[agv.status] || STATUS_COLORS.normal
  const [targetX, , targetZ] = gridToWorld(agv.x, agv.y, cols, rows, 0)
  const targetRotY = -agv.heading

  useEffect(() => {
    if (groupRef.current) {
      groupRef.current.position.set(targetX, 0, targetZ)
      groupRef.current.rotation.y = targetRotY
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agv.id])

  useFrame((state, delta) => {
    if (!groupRef.current) return
    const lerpFactor = Math.min(1, delta * 14)
    groupRef.current.position.x = THREE.MathUtils.lerp(groupRef.current.position.x, targetX, lerpFactor)
    groupRef.current.position.z = THREE.MathUtils.lerp(groupRef.current.position.z, targetZ, lerpFactor)

    // Smooth shortest-angle yaw interpolation
    let diff = (targetRotY - groupRef.current.rotation.y + Math.PI) % (Math.PI * 2) - Math.PI
    if (diff < -Math.PI) diff += Math.PI * 2
    groupRef.current.rotation.y += diff * Math.min(1, delta * 12)

    if (ringRef.current) {
      const pulse = agv.status === 'collision'
        ? 1 + 0.24 * Math.sin(state.clock.elapsedTime * 11)
        : agv.status === 'potential'
          ? 1 + 0.14 * Math.sin(state.clock.elapsedTime * 6)
          : isSelected
            ? 1 + 0.06 * Math.sin(state.clock.elapsedTime * 4)
            : 1
      ringRef.current.scale.set(pulse, pulse, 1)
    }

    if (lidarRef.current && !agv.paused) {
      lidarRef.current.rotation.y += delta * 5
    }
  })

  return (
    <group
      ref={groupRef}
      onPointerOver={(e) => {
        e.stopPropagation()
        setHovered(true)
        document.body.style.cursor = 'pointer'
      }}
      onPointerOut={() => {
        setHovered(false)
        document.body.style.cursor = 'auto'
      }}
      onClick={(e) => {
        e.stopPropagation()
        onSelect(agv.id)
      }}
    >
      {/* Dynamic Status / Selection Halo Ring */}
      <mesh ref={ringRef} position={[0, 0.035, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.56, 0.72, 36]} />
        <meshBasicMaterial
          color={isSelected || hovered ? '#ffffff' : statusColor}
          transparent
          opacity={agv.status === 'normal' ? (isSelected || hovered ? 0.95 : 0.65) : 0.98}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Secondary Outer Alert Ring when Warning / Collision */}
      {agv.status !== 'normal' && (
        <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.78, 0.88, 36]} />
          <meshBasicMaterial color={statusColor} transparent opacity={0.45} side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* Heavy Armored Chassis Lower Body */}
      <RoundedBox args={[0.94, 0.24, 0.64]} radius={0.06} position={[0, 0.2, 0]} castShadow>
        <meshStandardMaterial color="#0d1526" metalness={0.72} roughness={0.28} />
      </RoundedBox>

      {/* Glowing Side Neon Safety Bumpers */}
      <mesh position={[0, 0.16, 0.325]}>
        <boxGeometry args={[0.72, 0.05, 0.025]} />
        <meshStandardMaterial color={statusColor} emissive={statusColor} emissiveIntensity={0.85} />
      </mesh>
      <mesh position={[0, 0.16, -0.325]}>
        <boxGeometry args={[0.72, 0.05, 0.025]} />
        <meshStandardMaterial color={statusColor} emissive={statusColor} emissiveIntensity={0.85} />
      </mesh>

      {/* Colored Identity Top Deck & Cargo Saddle */}
      <RoundedBox args={[0.8, 0.08, 0.52]} radius={0.03} position={[-0.03, 0.35, 0]} castShadow>
        <meshStandardMaterial
          color={agv.color || '#00e5ff'}
          emissive={agv.status === 'normal' ? agv.color : statusColor}
          emissiveIntensity={agv.status === 'normal' ? 0.45 : 0.95}
          metalness={0.35}
          roughness={0.3}
        />
      </RoundedBox>

      {/* Rear Cargo Payload Pod */}
      <RoundedBox args={[0.4, 0.18, 0.42]} radius={0.03} position={[-0.18, 0.47, 0]} castShadow>
        <meshStandardMaterial color="#1e293b" metalness={0.5} roughness={0.35} />
      </RoundedBox>

      {/* Rotating LiDAR Turret + Scanner Visor */}
      <group ref={lidarRef} position={[0.2, 0.45, 0]}>
        <mesh castShadow>
          <cylinderGeometry args={[0.11, 0.14, 0.13, 18]} />
          <meshStandardMaterial color="#0f172a" metalness={0.7} roughness={0.25} />
        </mesh>
        <mesh position={[0, 0.03, 0]}>
          <cylinderGeometry args={[0.115, 0.115, 0.05, 18]} />
          <meshStandardMaterial color={statusColor} emissive={statusColor} emissiveIntensity={1.1} />
        </mesh>
      </group>

      {/* Twin Front Headlights (+X direction) & Floor Light Cones */}
      <mesh position={[0.48, 0.21, 0.19]}>
        <boxGeometry args={[0.04, 0.07, 0.12]} />
        <meshBasicMaterial color="#f0f9ff" />
      </mesh>
      <mesh position={[0.48, 0.21, -0.19]}>
        <boxGeometry args={[0.04, 0.07, 0.12]} />
        <meshBasicMaterial color="#f0f9ff" />
      </mesh>
      <mesh position={[0.85, 0.04, 0]} rotation={[-Math.PI / 2, 0, -Math.PI / 2]}>
        <circleGeometry args={[0.42, 16, -0.45, 0.9]} />
        <meshBasicMaterial color="#bae6fd" transparent opacity={0.18} side={THREE.DoubleSide} />
      </mesh>

      {/* Four Chunky Industrial Wheels with Metallic Hubs */}
      {[
        [-0.27, 0.1, 0.34],
        [0.27, 0.1, 0.34],
        [-0.27, 0.1, -0.34],
        [0.27, 0.1, -0.34],
      ].map(([wx, wy, wz], idx) => (
        <group key={idx} position={[wx, wy, wz]} rotation={[Math.PI / 2, 0, 0]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.1, 0.1, 0.08, 16]} />
            <meshStandardMaterial color="#020617" roughness={0.9} />
          </mesh>
          <mesh>
            <cylinderGeometry args={[0.055, 0.055, 0.085, 12]} />
            <meshStandardMaterial color="#64748b" metalness={0.85} roughness={0.25} />
          </mesh>
        </group>
      ))}

      {/* Floating AGV identification chip, as in the reference (pure WebGL, always faces the camera) */}
      {showLabel && <AgvChip agv={agv} statusColor={statusColor} />}
    </group>
  )
}

function AlertMarker({ alert, agvMap, cols, rows, reduced }) {
  const pulseRef = useRef()
  const signRef = useRef()
  const [lx, ly] = alert.location || [cols / 2, rows / 2]
  const [wx, , wz] = gridToWorld(lx, ly, cols, rows, 0)
  const isActual = alert.severity === 'collision'
  const color = isActual ? STATUS_COLORS.collision : STATUS_COLORS.potential

  const triangle = useMemo(() => {
    const sh = new THREE.Shape()
    sh.moveTo(0, 0.36)
    sh.lineTo(0.34, -0.24)
    sh.lineTo(-0.34, -0.24)
    sh.closePath()
    const hole = new THREE.Path()
    hole.moveTo(0, 0.25)
    hole.lineTo(0.25, -0.18)
    hole.lineTo(-0.25, -0.18)
    hole.closePath()
    sh.holes.push(hole)
    return sh
  }, [])

  useFrame((state) => {
    if (reduced) return
    const t = state.clock.elapsedTime
    if (pulseRef.current) {
      const k = 1 + (isActual ? 0.2 : 0.12) * Math.sin(t * (isActual ? 6 : 3.5))
      pulseRef.current.scale.set(k, k, 1)
    }
    if (signRef.current) signRef.current.position.y = 1.15 + 0.06 * Math.sin(t * 2.4)
  })

  const lines = (alert.agvs || [])
    .map((id) => agvMap.get(id))
    .filter(Boolean)
    .map((a) => [gridToWorld(a.x, a.y, cols, rows, 0.25), [wx, 0.25, wz]])

  return (
    <group>
      {lines.map((pts, idx) => (
        <Line key={idx} points={pts} color={color} lineWidth={2.2} dashed dashSize={0.25} gapSize={0.15} />
      ))}
      <group position={[wx, 0, wz]}>
        <mesh ref={pulseRef} position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.55, isActual ? 0.92 : 0.78, 40]} />
          <meshBasicMaterial color={color} transparent opacity={0.85} side={THREE.DoubleSide} toneMapped={false} />
        </mesh>
        <mesh position={[0, 0.035, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.52, 32]} />
          <meshBasicMaterial color={color} transparent opacity={isActual ? 0.32 : 0.18} side={THREE.DoubleSide} />
        </mesh>
        {isActual && (
          <mesh position={[0, 0.9, 0]}>
            <cylinderGeometry args={[0.04, 0.14, 1.8, 16]} />
            <meshBasicMaterial color={color} transparent opacity={0.4} />
          </mesh>
        )}
        {/* Hazard triangle sign (always faces the camera), as in the reference */}
        <Billboard ref={signRef} position={[0, 1.15, 0]}>
          <mesh>
            <shapeGeometry args={[triangle]} />
            <meshBasicMaterial color={color} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
          <Text position={[0, -0.02, 0.01]} fontSize={0.26} color={color} anchorX="center" anchorY="middle">
            !
          </Text>
          <Text position={[0, 0.62, 0]} fontSize={0.22} color={color} outlineWidth={0.025} outlineColor="#020617" anchorX="center">
            {`${isActual ? 'DANGER' : 'WARNING'} · ${alert.class_name}`}
          </Text>
        </Billboard>
      </group>
    </group>
  )
}

function CollisionEffects({ alerts, agvs, cols, rows, reduced }) {
  if (!alerts || alerts.length === 0) return null
  const agvMap = new Map(agvs.map((a) => [a.id, a]))
  return (
    <group>
      {alerts.map((alert, i) => (
        <AlertMarker key={`${alert.class_id}-${(alert.agvs || []).join('-')}-${i}`} alert={alert} agvMap={agvMap} cols={cols} rows={rows} reduced={reduced} />
      ))}
    </group>
  )
}

export default function Warehouse3D({
  simState,
  selectedAgvId,
  onSelectAgv,
  selectedObject,
  onSelectObject,
  cameraPreset,
  resetSignal,
}) {
  const controlsRef = useRef()
  const { settings } = useSettings()
  const reduced = settings.reducedEffects

  if (!simState || !simState.warehouse) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#040711] text-cyan-400 text-sm font-mono-tech">
        Connecting to 3D Warehouse Digital Twin...
      </div>
    )
  }

  const { warehouse, agvs = [], collisions = {} } = simState
  const { cols, rows, shelves = [], workstations = [], loading_zones = [], restricted_zones = [] } = warehouse
  const alerts = collisions.alerts || []

  const alertedShelves = new Set(
    alerts
      .filter((a) => a.class_id === 4 && a.location)
      .map((a) => `${Math.round(a.location[0])},${Math.round(a.location[1])}`)
  )

  const selectedAgv = agvs.find((a) => a.id === selectedAgvId) || agvs[0] || null

  return (
    <Canvas
      shadows={!reduced}
      dpr={reduced ? 1 : [1, 1.5]}
      gl={{ powerPreference: 'high-performance', antialias: !reduced }}
      camera={{ position: [-12.0, 12.8, 14.0], fov: 45, near: 0.1, far: 120 }}
      className="w-full h-full"
      onPointerMissed={() => {
        onSelectAgv(null)
        if (onSelectObject) onSelectObject(null)
      }}
    >
      <color attach="background" args={['#040711']} />
      <fog attach="fog" args={['#040711', 26, 56]} />

      <hemisphereLight args={['#38bdf8', '#060c1a', 0.52]} />
      <ambientLight intensity={0.42} />
      <directionalLight
        position={[11, 19, 11]}
        intensity={1.35}
        color="#e0f2fe"
        castShadow={!reduced}
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-14}
        shadow-camera-right={14}
        shadow-camera-top={14}
        shadow-camera-bottom={-14}
      />
      <pointLight position={[-8, 6, -5]} intensity={1.4} color="#00e5ff" distance={24} />
      <pointLight position={[8, 6, 5]} intensity={1.15} color="#a855f7" distance={24} />

      <CameraRig
        cameraPreset={cameraPreset}
        resetSignal={resetSignal}
        selectedAgv={selectedAgv}
        cols={cols}
        rows={rows}
        controlsRef={controlsRef}
      />

      <OrbitControls
        ref={controlsRef}
        enableDamping
        dampingFactor={0.08}
        minDistance={4}
        maxDistance={36}
        maxPolarAngle={Math.PI / 2 - 0.05}
      />

      <WarehouseFloor cols={cols} rows={rows} />
      <FacilityShell cols={cols} rows={rows} loadingZones={loading_zones} />
      <LaneMarkings agvs={agvs} cols={cols} rows={rows} />

      <WarehouseZones
        workstations={workstations}
        loadingZones={loading_zones}
        restrictedZones={restricted_zones}
        cols={cols}
        rows={rows}
        selectedObject={selectedObject}
        onSelectObject={(obj) => onSelectObject && onSelectObject(obj)}
      />

      {shelves.map(([sx, sy]) => (
        <StorageRack
          key={`${sx}-${sy}`}
          gx={sx}
          gy={sy}
          cols={cols}
          rows={rows}
          isAlerted={alertedShelves.has(`${sx},${sy}`)}
          isSelected={selectedObject?.id === `RACK-${sx}-${sy}`}
          onSelect={(obj) => onSelectObject && onSelectObject(obj)}
        />
      ))}

      {settings.showRoutes && agvs.map((agv) => (
        <GlowingRoute key={`route-${agv.id}`} agv={agv} cols={cols} rows={rows} />
      ))}

      {agvs.map((agv) => (
        <AGVModel
          key={agv.id}
          agv={agv}
          cols={cols}
          rows={rows}
          isSelected={selectedAgvId === agv.id}
          onSelect={onSelectAgv}
          showLabel={settings.showLabels}
        />
      ))}

      <CollisionEffects alerts={alerts} agvs={agvs} cols={cols} rows={rows} reduced={reduced} />
    </Canvas>
  )
}

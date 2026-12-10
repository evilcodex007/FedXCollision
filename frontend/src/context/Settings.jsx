import React, { createContext, useContext, useEffect, useMemo, useState } from 'react'

const KEY = 'fedx.settings.v1'
const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const DEFAULTS = {
  reducedEffects: false, // no shadows, no particles, dpr 1, no auto-orbit
  showRoutes: true,
  showLabels: true,
  runningPollMs: 110,
  idlePollMs: 500,
}

const SettingsContext = createContext({ settings: DEFAULTS, update: () => {} })

export function SettingsProvider({ children }) {
  const [settings, setSettings] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
      return { ...DEFAULTS, reducedEffects: prefersReducedMotion(), ...(saved || {}) }
    } catch {
      return { ...DEFAULTS, reducedEffects: prefersReducedMotion() }
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings))
    } catch {
      // storage unavailable: settings stay in memory
    }
  }, [settings])

  const value = useMemo(
    () => ({ settings, update: (patch) => setSettings((s) => ({ ...s, ...patch })), reset: () => setSettings(DEFAULTS) }),
    [settings],
  )
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export const useSettings = () => useContext(SettingsContext)

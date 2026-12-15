import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { Agent, AppState, Space } from "../../src/shared/types.js"
import { fetchState } from "./api.js"
import { createRefetcher, EVENTS_URL, pollDelay, STREAM_RETRY_MS } from "./liveSync.js"

type Known = { spaces: Space[]; agents: Agent[] }

export interface ServerState {
  state: AppState | null
  reachable: boolean
  // The server refused this page's session; polling has stopped.
  signedOut: boolean
  engineUp: boolean
  spaces: Space[]
  agents: Agent[]
  refresh: () => Promise<void>
}

export function useServerState(): ServerState {
  const [state, setState] = useState<AppState | null>(null)
  const [reachable, setReachable] = useState(true)
  const [signedOut, setSignedOut] = useState(false)
  const signedOutRef = useRef(false)
  // An engine outage empties spaces and agents, so the last good list keeps the sidebar in place.
  const [known, setKnown] = useState<Known>({ spaces: [], agents: [] })

  const load = useCallback(async () => {
    if (signedOutRef.current) return
    const next = await fetchState()
    if (next === "signed_out") {
      signedOutRef.current = true
      setSignedOut(true)
      return
    }
    setReachable(next !== null)
    if (!next) return
    setState(next)
    if (next.engineUp) setKnown({ spaces: next.spaces, agents: next.agents })
  }, [])
  // One fetch at a time; stream events, polls and callers share it.
  const refresh = useMemo(() => createRefetcher(load), [load])

  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    let healthy = false
    let source: EventSource | null = null
    let reopen: number | undefined
    const schedule = (): void => {
      window.clearTimeout(timer)
      if (!stopped && !signedOutRef.current) timer = window.setTimeout(tick, pollDelay(healthy))
    }
    const tick = async (): Promise<void> => {
      await refresh()
      if (signedOutRef.current) source?.close()
      schedule()
    }
    const setHealthy = (value: boolean): void => {
      if (healthy === value) return
      healthy = value
      schedule()
    }
    const open = (): void => {
      if (stopped || signedOutRef.current || typeof EventSource === "undefined") return
      const stream = new EventSource(EVENTS_URL)
      source = stream
      stream.onopen = () => setHealthy(true)
      stream.addEventListener("changed", () => void refresh())
      stream.onerror = () => {
        setHealthy(false)
        // The browser retries a dropped stream itself; one it gave up on is opened again later.
        if (stream.readyState === EventSource.CLOSED) reopen = window.setTimeout(open, STREAM_RETRY_MS)
      }
    }
    void tick()
    open()
    return () => {
      stopped = true
      window.clearTimeout(timer)
      window.clearTimeout(reopen)
      source?.close()
    }
  }, [refresh])

  const spaces = state?.engineUp ? state.spaces : known.spaces
  const agents = state?.engineUp ? state.agents : known.agents.map((agent): Agent => ({ ...agent, status: "unknown" }))
  return { state, reachable, signedOut, engineUp: state?.engineUp ?? true, spaces, agents, refresh }
}

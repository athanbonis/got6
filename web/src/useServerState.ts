import { useCallback, useEffect, useRef, useState } from "react"
import type { Agent, AppState, Space } from "../../src/shared/types.js"
import { fetchState } from "./api.js"

const POLL_MS = 2000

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

  const refresh = useCallback(async () => {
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

  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    const tick = async (): Promise<void> => {
      await refresh()
      if (!stopped && !signedOutRef.current) timer = window.setTimeout(tick, POLL_MS)
    }
    void tick()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [refresh])

  const spaces = state?.engineUp ? state.spaces : known.spaces
  const agents = state?.engineUp ? state.agents : known.agents.map((agent): Agent => ({ ...agent, status: "unknown" }))
  return { state, reachable, signedOut, engineUp: state?.engineUp ?? true, spaces, agents, refresh }
}

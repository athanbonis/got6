import { useCallback, useEffect, useRef, useState } from "react"
import type { ShellRun } from "../../src/shared/shellRun.js"
import { fetchShellFolder, fetchShellRuns } from "./shellApi.js"

const RUNNING_POLL_MS = 1000
const IDLE_POLL_MS = 15_000

// The space's "!command" runs: asked every second while one runs, now and then otherwise.
export function useShellRuns(spaceId: string): { runs: ShellRun[]; added: (run: ShellRun) => void; refresh: () => Promise<void> } {
  const [state, setState] = useState<{ spaceId: string; runs: ShellRun[] }>({ spaceId, runs: [] })
  const running = useRef(false)
  const refresh = useCallback(async () => {
    const result = await fetchShellRuns(spaceId)
    if (!result.ok) return
    running.current = result.value.some((run) => run.running)
    setState({ spaceId, runs: result.value })
  }, [spaceId])

  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    const tick = async (): Promise<void> => {
      await refresh()
      if (!stopped) timer = window.setTimeout(tick, running.current ? RUNNING_POLL_MS : IDLE_POLL_MS)
    }
    void tick()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [refresh])

  const added = useCallback(
    (run: ShellRun) => {
      running.current = true
      setState((current) => (current.spaceId === spaceId ? { spaceId, runs: [...current.runs.filter((known) => known.id !== run.id), run] } : current))
      // The poll may be waiting its long wait; ask again soon.
      window.setTimeout(() => void refresh(), RUNNING_POLL_MS)
    },
    [spaceId, refresh],
  )
  return { runs: state.spaceId === spaceId ? state.runs : [], added, refresh }
}

// Where "!command" would run, asked once per space and agent while the box holds one; undefined while not known.
export function useShellFolder(spaceId: string, paneId: string | null, active: boolean): string | null | undefined {
  const key = `${spaceId}\n${paneId ?? ""}`
  const [known, setKnown] = useState<{ key: string; folder: string | null } | null>(null)
  useEffect(() => {
    if (!active) return
    let live = true
    void fetchShellFolder(spaceId, paneId).then((result) => {
      if (live && result.ok) setKnown({ key, folder: result.value.folder })
    })
    return () => {
      live = false
    }
  }, [active, key])
  return known?.key === key ? known.folder : undefined
}

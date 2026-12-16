import { useCallback, useEffect, useRef, useState } from "react"
import type { InstallTool, InstallView } from "../../src/shared/install.js"
import { useOnHost } from "./onHost.js"
import { cancelInstall, fetchInstall, startInstall } from "./installApi.js"
import { shouldRecheck, startErrorText } from "./installView.js"

const POLL_MS = 1500

// The server owns the install job; this only reads it. A reload or a closed dialog finds it again.
export function useInstall(onEnded: (tool: InstallTool) => void): { view: InstallView | null; problem: { tool: InstallTool; text: string } | null; start: (tool: InstallTool) => Promise<void>; cancel: () => Promise<void> } {
  const onHost = useOnHost()
  const [view, setView] = useState<InstallView | null>(null)
  const latest = useRef<InstallView | null>(null)
  const ended = useRef(onEnded)
  ended.current = onEnded
  const alive = useRef(true)
  // A click is answered once: a second one waits for the first.
  const starting = useRef(false)
  const [problem, setProblem] = useState<{ tool: InstallTool; text: string } | null>(null)

  const take = useCallback((next: InstallView | null): void => {
    if (next === null || !alive.current) return
    const tool = shouldRecheck(latest.current, next)
    latest.current = next
    setView(next)
    if (tool !== null) ended.current(tool)
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (!onHost) return
    void fetchInstall().then(take)
  }, [onHost, take])

  const running = view?.job.phase === "running"
  useEffect(() => {
    if (!onHost || !running) return
    const timer = setInterval(() => void fetchInstall().then(take), POLL_MS)
    return () => clearInterval(timer)
  }, [onHost, running, take])

  return {
    view: onHost ? view : null,
    problem,
    async start(tool) {
      if (starting.current) return
      starting.current = true
      setProblem(null)
      try {
        const answer = await startInstall(tool)
        if (answer.ok) return take(answer.view)
        // Already there, or one runs: look again.
        const text = startErrorText(answer.error)
        if (text !== null && alive.current) setProblem({ tool, text })
        take(await fetchInstall())
        if (answer.error === "already") ended.current(tool)
      } finally {
        starting.current = false
      }
    },
    async cancel() {
      take(await cancelInstall())
    },
  }
}

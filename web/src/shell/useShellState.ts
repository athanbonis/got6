import { useEffect, useRef, useState } from "react"
import { FINISHED_S, type ShellState } from "./shellGeometry.js"
import { settled, type Overall } from "./shellLayers.js"

// The shell's state: the overall one, and "finished" for a few seconds once working ends.
export function useShellState(overall: Overall): ShellState {
  const [finished, setFinished] = useState(false)
  const before = useRef(overall)
  useEffect(() => {
    const was = before.current
    before.current = overall
    if (!settled(was, overall)) {
      if (overall !== "idle") setFinished(false)
      return
    }
    setFinished(true)
    const timer = window.setTimeout(() => setFinished(false), FINISHED_S * 1000)
    return () => window.clearTimeout(timer)
  }, [overall])
  return finished && overall === "idle" ? "finished" : overall
}

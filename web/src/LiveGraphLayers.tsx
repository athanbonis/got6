import { useEffect, useRef, useState, type ReactNode } from "react"
import type { GraphVariant } from "./LiveGraph.js"
import { backgroundAllowed, backgroundMoving, BACK_AFTER_MS, landingGraphShown, pausedNote, TYPING_PAUSE_MS } from "./liveCalm.js"
import { useLiveBackground, useLiveOnBattery } from "./liveGraphPref.js"
import { useVisible } from "./useVisible.js"

// Where the graph sits on Lead: calm on the landing, and (if switched on) faint behind the chat.

export type RenderGraph = (variant: GraphVariant, moving: boolean) => ReactNode

// Typing, scrolling or a click: the owner is busy, so the calm graph steps aside.
const BUSY_EVENTS = ["keydown", "wheel", "touchmove", "pointerdown"] as const

export function LandingGraph({ render }: { render: RenderGraph }) {
  const [lastActive, setLastActive] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const visible = useVisible()
  useEffect(() => {
    const busy = (): void => {
      setLastActive(Date.now())
      setNow(Date.now())
    }
    for (const name of BUSY_EVENTS) window.addEventListener(name, busy, { passive: true, capture: true })
    return () => {
      for (const name of BUSY_EVENTS) window.removeEventListener(name, busy, { capture: true })
    }
  }, [])
  // Back after a few idle minutes.
  useEffect(() => {
    if (lastActive === null) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, lastActive + BACK_AFTER_MS - Date.now()) + 50)
    return () => window.clearTimeout(timer)
  }, [lastActive])
  const shown = landingGraphShown({ lastActive, now })
  return (
    <div className={`lg-land${shown ? "" : " gone"}`} aria-hidden={shown ? undefined : true} data-calm={shown ? "shown" : "gone"}>
      {render("mini", shown && visible)}
    </div>
  )
}

function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(() => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches)
  useEffect(() => {
    if (typeof matchMedia !== "function") return
    const query = matchMedia("(prefers-reduced-motion: reduce)")
    const onChange = (): void => setReduce(query.matches)
    query.addEventListener("change", onChange)
    return () => query.removeEventListener("change", onChange)
  }, [])
  return reduce
}

interface Battery extends EventTarget {
  charging: boolean
}

// True while the machine runs on battery; unknown (no Battery API) counts as plugged in.
function useOnBattery(): boolean {
  const [onBattery, set] = useState(false)
  useEffect(() => {
    let battery: Battery | null = null
    let stopped = false
    const read = (): void => set(battery !== null && !battery.charging)
    const getter = (navigator as Navigator & { getBattery?: () => Promise<Battery> }).getBattery
    if (!getter) return
    void getter.call(navigator).then(
      (found) => {
        if (stopped) return
        battery = found
        battery.addEventListener("chargingchange", read)
        read()
      },
      () => undefined,
    )
    return () => {
      stopped = true
      battery?.removeEventListener("chargingchange", read)
    }
  }, [])
  return onBattery
}

// Why the Live background is paused, for the Settings row; null while it runs or is off.
export function useLivePausedNote(): string | null {
  const on = useLiveBackground()
  const reduceMotion = useReducedMotion()
  const onBattery = useOnBattery()
  const showOnBattery = useLiveOnBattery()
  return pausedNote({ on, reduceMotion, onBattery, showOnBattery, windows: typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent) })
}

// The optional "Live background": behind the Lead chat's text, very faint, no labels.
export function ChatBackground({ render }: { render: RenderGraph }) {
  const on = useLiveBackground()
  const reduceMotion = useReducedMotion()
  const onBattery = useOnBattery()
  const showOnBattery = useLiveOnBattery()
  const visible = useVisible()
  const [lastKey, setLastKey] = useState<number | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!on) return
    const typed = (): void => {
      setLastKey(Date.now())
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => tick((n) => n + 1), TYPING_PAUSE_MS + 50)
    }
    window.addEventListener("keydown", typed, { passive: true, capture: true })
    return () => {
      window.removeEventListener("keydown", typed, { capture: true })
      window.clearTimeout(timer.current)
    }
  }, [on])
  if (!backgroundAllowed({ on, reduceMotion, onBattery, showOnBattery })) return null
  return <div className="lg-bg-layer">{render("background", backgroundMoving({ lastKey, now: Date.now(), hidden: !visible }))}</div>
}

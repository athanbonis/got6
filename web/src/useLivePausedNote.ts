import { useEffect, useState } from "react"
import { pausedNote } from "./liveCalm.js"
import { useLiveBackground, useLiveOnBattery } from "./liveGraphPref.js"
import { useReducedMotion } from "./useReducedMotion.js"

// The note Settings shows while the Live background switch is paused.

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

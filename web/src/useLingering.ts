import { useEffect, useState } from "react"

// True while `on`, and for `ms` after it turns off (so a fade-out can finish).
export function useLingering(on: boolean, ms: number): boolean {
  const [lingering, setLingering] = useState(false)
  useEffect(() => {
    if (on || ms <= 0) {
      setLingering(false)
      return
    }
    setLingering(true)
    const timer = window.setTimeout(() => setLingering(false), ms)
    return () => window.clearTimeout(timer)
  }, [on, ms])
  return on || lingering
}

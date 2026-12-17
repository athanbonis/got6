import { useEffect, useState } from "react"
import { apiFetch } from "./apiFetch.js"
import { readLowResources } from "./usageView.js"

// A line under the agent-cap setting when this computer is short of memory or busy. It never blocks anything.
export function LowResourcesNote() {
  const [line, setLine] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    apiFetch("/api/low-resources", { cache: "no-store" })
      .then(async (response) => (response.ok ? readLowResources(await response.json()) : null))
      .then((next) => alive && setLine(next))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  return line === null ? null : (
    <span className="low-resources" role="note">
      {line}
    </span>
  )
}

import { useEffect, useState } from "react"
import type { Agent } from "../../src/shared/types.js"
import { leadBusyStrip } from "./leadBusyStrip.js"
import "./artifact.css"

// Above the lead's message box while the lead works and the owner's message waits. Counts up each second.
export function LeadBusyStrip({ agent }: { agent: Pick<Agent, "leadBusy"> }) {
  const [now, setNow] = useState(() => Date.now())
  const shown = agent.leadBusy !== undefined
  useEffect(() => {
    if (!shown) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [shown])
  const strip = leadBusyStrip(agent, now)
  if (strip === null) return null
  return (
    <div className={`ak-callout ak-${strip.tone} lead-busy`} role="status">
      <b>{strip.title}</b>
      <span>{strip.detail}</span>
    </div>
  )
}

import type { Agent } from "../../src/shared/types.js"

// The strip above the lead's message box while an owner message waits on a working lead.
export interface BusyStrip {
  tone: "warn" | "needs"
  title: string
  detail: string
}

export const BUSY_HANDED_OFF = "Got6 asked the lead to hand this off and answer"

// m:ss, never negative.
export function clockText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

export function leadBusyStrip(agent: Pick<Agent, "leadBusy">, now: number): BusyStrip | null {
  const busy = agent.leadBusy
  if (busy === undefined) return null
  const waited = clockText(now - Date.parse(busy.since))
  if (busy.nudged) return { tone: "needs", title: BUSY_HANDED_OFF, detail: `${waited} waiting` }
  return { tone: "warn", title: `Lead is busy · ${waited}`, detail: busy.step ?? "working on its current step" }
}

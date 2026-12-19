import { CAP_STEP, type CapKind } from "../../shared/spendCap.js"

// The pure part of the spend cap. Caps are daily token counts; null is off. Agent-neutral.
export interface CapLimits {
  agent: number | null
  space: number | null
}
export interface CapHit {
  kind: CapKind
  cap: number
  used: number
}

// The cap an agent is at, if any: its own first, then its space's. A cap of 0 or null is off.
export function capHit(agentUsed: number, spaceUsed: number, limits: CapLimits): CapHit | null {
  if (limits.agent !== null && limits.agent > 0 && agentUsed >= limits.agent) return { kind: "agent", cap: limits.agent, used: agentUsed }
  if (limits.space !== null && limits.space > 0 && spaceUsed >= limits.space) return { kind: "space", cap: limits.space, used: spaceUsed }
  return null
}

// "Raise": a step above the cap, or above what was used when it ran past the cap (after "allow once").
export function raisedCap(hit: Pick<CapHit, "cap" | "used">): number {
  return Math.max(hit.cap, hit.used) + CAP_STEP
}

const count = (tokens: number): string => tokens.toLocaleString("en-US")

export function capNote(hit: CapHit, spaceName: string | null): string {
  const whose = hit.kind === "agent" ? "its own" : `${spaceName ?? "its space"}'s`
  return `${count(hit.used)} tokens used today, at ${whose} daily cap. The turn running now finishes; no new turn starts.`
}

import { isOpenDecision, type Decision } from "./leadDesk.js"

// What an agent is doing, by one rule for the server and the page. Pure.

export type AgentState = "working" | "coordinating" | "waiting" | "idle"

// One rule for "is this agent working": its own turn runs, or a helper (background sub-agent) does.
export function isWorking(agent: { status: string; subagents?: readonly unknown[] }): boolean {
  return agent.status === "working" || (agent.subagents?.length ?? 0) > 0
}

export function agentState(agent: { status: string; leadQueued?: unknown; subagents?: readonly unknown[] }, needsOwner: boolean): AgentState {
  if (needsOwner || agent.status === "blocked") return "waiting"
  if (agent.leadQueued) return "coordinating"
  if (isWorking(agent)) return "working"
  return "idle"
}

// Agents (pane ids) with an Allow / Deny or an open card about them.
export function askingPanes(asks: readonly { paneId: string }[], decisions: readonly Pick<Decision, "about" | "answer" | "closed">[]): Set<string> {
  const panes = new Set(asks.map((ask) => ask.paneId))
  for (const decision of decisions) if (isOpenDecision(decision) && decision.about.paneId !== null) panes.add(decision.about.paneId)
  return panes
}

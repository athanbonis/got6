import type { Agent } from "../../src/shared/types.js"
import type { ProjectLine } from "./leadChat.js"

export interface SpaceStatus {
  text: string
  // Something there waits for the owner.
  needs: boolean
}

const WAITS: Readonly<Record<string, string>> = { Permission: "Waiting for Allow or Deny", Decision: "Decision waiting" }

export function agentCountText(count: number): string {
  return count === 0 ? "No agents" : `${count} ${count === 1 ? "agent" : "agents"}`
}

// The line under each space in the phone's list: the same states as Lead's projects, then how many agents run.
export function spaceStatuses(lines: readonly Pick<ProjectLine, "id" | "tone" | "state">[], agents: readonly Pick<Agent, "workspaceId" | "gone">[]): Map<string, SpaceStatus> {
  return new Map(
    lines.map((line) => {
      const count = agents.filter((agent) => agent.workspaceId === line.id && !agent.gone).length
      const needs = line.tone === "needs"
      return [line.id, { needs, text: count === 0 && !needs ? agentCountText(0) : `${WAITS[line.state] ?? line.state} · ${agentCountText(count)}` }]
    }),
  )
}

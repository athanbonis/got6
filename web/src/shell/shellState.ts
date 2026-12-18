import { agentState, isWorkingState } from "./shellSpaceRows.js"
import type { Agent } from "../../../src/shared/types.js"
import type { ShellState } from "./shellGeometry.js"

// The tiny shell in the working line: working, thinking when only the lead itself works, orange when something waits for the owner.
export function tinyShellState(members: readonly (Pick<Agent, "status" | "gone" | "deskLead" | "leadQueued"> & { subagents?: Agent["subagents"] })[], asking: boolean): ShellState {
  if (asking) return "needs"
  const busy = members.filter((agent) => !agent.gone && isWorkingState(agentState(agent, false)))
  return busy.length > 0 && busy.every((agent) => agent.deskLead === true) ? "thinking" : "working"
}

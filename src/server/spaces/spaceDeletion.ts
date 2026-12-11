import type { WorktreeInfo } from "../../shared/types.js"

// Lead desk: what deleting a space does, in plain words. Pure; the lead's delete_space shows it before and after. Agent-neutral.

export interface DeletionAgent {
  name: string
  // Marked "mine" by the owner.
  mine: boolean
  idle: boolean
}

export interface DeletionPlan {
  // Every agent in the space; they all end.
  agents: string[]
  // Why the space can't be deleted now: agents that are working, waiting or marked "mine".
  busy: string[]
  // Clean worktrees, removed with their agents.
  removed: string[]
  // Worktrees with work, or that could not be checked: kept, with why.
  kept: { agent: string; branch: string; path: string | null; reason: string }[]
}

export function planDeletion(agents: readonly DeletionAgent[], worktrees: readonly WorktreeInfo[]): DeletionPlan {
  const busy = agents.filter((agent) => agent.mine || !agent.idle).map((agent) => agent.name)
  const removed = worktrees.filter((info) => info.path !== null && info.removable).map((info) => `${info.agentName} (${info.branch})`)
  const kept = worktrees
    .filter((info) => !info.removable && (info.path !== null || info.reason !== null))
    .map((info) => ({ agent: info.agentName, branch: info.branch, path: info.path, reason: info.reason ?? "has work" }))
  return { agents: agents.map((agent) => agent.name), busy, removed, kept }
}

export function busyText(label: string, busy: readonly string[]): string {
  return `${busy.join(", ")} still running or marked mine in ${label}. Nothing deleted; wait until they are idle, or put it on Decisions.`
}

// What goes and what stays; also the report after it is done.
export function deletionText(label: string, plan: DeletionPlan, done = false): string {
  const ends = plan.agents.length === 0 ? "no agents" : `${plan.agents.length} agent${plan.agents.length === 1 ? "" : "s"} (${plan.agents.join(", ")})`
  const lines = [done ? `Deleted ${label}; ${ends} ended. Its chat history stays on disk.` : `Deleting ${label} ends ${ends}. Its chat history stays on disk.`]
  if (plan.removed.length > 0) lines.push(`Clean worktrees removed: ${plan.removed.join(", ")}.`)
  if (plan.kept.length > 0) lines.push(`Kept, not deleted: ${plan.kept.map((one) => `${one.agent} on ${one.branch}${one.path === null ? "" : ` at ${one.path}`}: ${one.reason}`).join("; ")}.`)
  return lines.join(" ")
}

export function deleteNeedsOwner(label: string): string {
  return `Deleting ${label} needs the owner first: put it on Decisions with an option { action: { kind: "delete_space", space: "${label}" } }, then call this again once it's picked. Say what goes and what is kept (call this with preview: true).`
}

import { isRecord } from "../../shared/guards.js"
import { checkFollowMessage, checkRun, isFollowWhen, type FollowAgent, type FollowUpInput } from "../../shared/followUp.js"
import { MAX_MESSAGE } from "../../shared/schedule.js"
import type { AgentLookup } from "./leadTools.js"

// follow_up_job's arguments, checked and with agents named as Got6 knows them. Pure.

export type FollowCheck = { ok: true; input: FollowUpInput } | { ok: false; error: string }

const asAgent = (found: Extract<AgentLookup, { ok: true }>): FollowAgent => ({ paneId: found.agent.paneId, workspaceId: found.agent.workspaceId, name: found.agent.name, space: found.space })

export function checkFollowUpArgs(args: unknown, find: (agent: unknown, space: unknown) => AgentLookup): FollowCheck {
  const input = isRecord(args) ? args : {}
  const message = checkFollowMessage(input.message)
  if (message === null) return { ok: false, error: `message: 1 to ${MAX_MESSAGE} characters.` }
  const when = input.when === undefined || input.when === null || input.when === "" ? "any" : input.when
  if (!isFollowWhen(when)) return { ok: false, error: "when: any, success or failure." }
  const after = isRecord(input.after) ? input.after : null
  if (after === null) return { ok: false, error: "after: an agent ({ agent, space }) or a GitHub run ({ repo, run })." }
  const hasAgent = after.agent !== undefined && after.agent !== ""
  const hasRun = (after.repo !== undefined && after.repo !== "") || (after.run !== undefined && after.run !== "")
  if (hasAgent === hasRun) return { ok: false, error: "after: give an agent or a GitHub run (repo and run), not both." }
  let watched: FollowUpInput["after"]
  if (hasAgent) {
    const found = find(after.agent, after.space)
    if (!found.ok) return found
    watched = { kind: "agent", ...asAgent(found) }
  } else {
    const run = checkRun(after.repo, after.run)
    if (run === null) return { ok: false, error: "after: a run needs repo as owner/name and run as the run id (digits)." }
    watched = { kind: "run", ...run }
  }
  const target = typeof input.to === "string" ? input.to.trim() : ""
  if (target === "") return { ok: false, error: 'to: an agent (pane id or name), or "lead" for yourself.' }
  if (target.toLowerCase() === "lead") return { ok: true, input: { after: watched, when, to: { kind: "lead" }, message } }
  const found = find(target, input.to_space)
  if (!found.ok) return found
  return { ok: true, input: { after: watched, when, to: { kind: "agent", ...asAgent(found) }, message } }
}

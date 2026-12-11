import type { ApplyResult, CardAction } from "../../shared/cardActions.js"
import type { AgentSettings } from "../engine/agentSettings.js"
import type { BugReports } from "../core/bugReport.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { SpaceHomes } from "./spaceHomes.js"

// The setters behind a space's "Let the lead message agents here" switch and an agent's "mine", shared by their routes
// and by cards that act. Each decides on the fresh snapshot it is given, under the shared guard. A save failure throws.

// "changed": the pane now holds an agent with another name.
export type MineResult = ApplyResult | "changed"

export async function setLeadMessagesOn(homes: Pick<SpaceHomes, "leadMessages" | "setLeadMessages">, fresh: EngineSnapshot, workspaceId: string, on: boolean): Promise<ApplyResult> {
  const space = fresh.spaces.find((candidate) => candidate.id === workspaceId)
  if (!space) return "gone"
  const already = homes.leadMessages(space) === on
  // Saved even when already so: a choice made is stored, so a later default never flips it.
  await homes.setLeadMessages(space, on)
  return already ? "already" : "done"
}

export async function setMineOn(settings: Pick<AgentSettings, "mine" | "setMine">, fresh: EngineSnapshot, paneId: string, expectName: string, on: boolean): Promise<MineResult> {
  const agent = fresh.agents.find((candidate) => candidate.paneId === paneId)
  if (!agent) return "gone"
  if (expectName.toLowerCase() !== agent.name.toLowerCase()) return "changed"
  if (settings.mine(agent) === on) return "already"
  await settings.setMine(agent, on)
  return "done"
}

// The lead's one-time permissions (repos/repoTrust.ts, CloneApprovals): give one for a repo or space.
type OneTimeApprovals = { allow(key: string): "done" | "already" }

export interface CardActionSetters {
  homes: Pick<SpaceHomes, "leadMessages" | "setLeadMessages">
  settings: Pick<AgentSettings, "mine" | "setMine">
  // The lead's pause, for Got6's own card after the runaway guard; without it that action is "gone".
  lead?: { paused(): boolean; resume(): Promise<void> }
  // The lead's one-time clone permissions; without them a clone action is "gone".
  clones?: OneTimeApprovals
  // The bug-report drafts; without it a file_bug action is "gone".
  bugs?: Pick<BugReports, "fileDraft" | "filedUrl">
  // The lead's one-time permissions to delete a space, by its id; without them a delete action is "gone".
  deletes?: OneTimeApprovals
  // Adds a repo to a space's Extra repos once picked; without it an attach_repo action is "gone".
  extras?: { start(action: { workspaceId: string; repo: string }, fresh: EngineSnapshot): ApplyResult }
}

// A card's action, on the same fresh snapshot as its answer. The agent renamed or replaced counts as gone.
export async function applyCardAction(setters: CardActionSetters, fresh: EngineSnapshot, action: CardAction): Promise<ApplyResult> {
  if (action.kind === "lead_messages") return setLeadMessagesOn(setters.homes, fresh, action.workspaceId, action.on)
  if (action.kind === "resume_lead") {
    const lead = setters.lead
    if (!lead) return "gone"
    if (!lead.paused()) return "already"
    await lead.resume()
    return "done"
  }
  if (action.kind === "clone") return setters.clones ? setters.clones.allow(action.repo) : "gone"
  if (action.kind === "file_bug") {
    if (!setters.bugs) return "gone"
    const filed = await setters.bugs.fileDraft(action.draft)
    if (filed === null) return "gone"
    return filed.ok ? "done" : "failed"
  }
  if (action.kind === "delete_space") return setters.deletes && fresh.spaces.some((space) => space.id === action.workspaceId) ? setters.deletes.allow(action.workspaceId) : "gone"
  if (action.kind === "attach_repo") return setters.extras ? setters.extras.start(action, fresh) : "gone"
  const result = await setMineOn(setters.settings, fresh, action.paneId, action.agent, action.on)
  return result === "changed" ? "gone" : result
}

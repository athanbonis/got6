import { isRecord } from "../../shared/guards.js"
import { agentTarget } from "../../shared/leadDone.js"
import type { Message } from "../../shared/types.js"
import { effortLists, modelLists } from "../engine/adapters.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { RouteCall } from "./leadAgents.js"
import { routeErrorText, type ChangeResult, type Structural } from "./leadStructural.js"
import { mineText } from "./leadTasks.js"

// Lead desk, clone plan step 5: agent_setting and acknowledge, through the owner's own routes. Never the lead, the desk
// or agents marked "mine" (the routes check "mine" again on their fresh snapshot). Agent-neutral.

type SnapshotAgent = EngineSnapshot["agents"][number]
type AgentLookup = { ok: true; agent: SnapshotAgent; space: string } | { ok: false; error: string }

export interface AgentSettingsNow {
  model: string | null
  effort: string | null
  delegate: boolean
}

export interface LeadSettingsDeps {
  route: RouteCall
  structural: Structural
  leadPaneId: () => string | null
  isMine: (agent: SnapshotAgent) => boolean
  findAgent: (snapshot: EngineSnapshot, agent: unknown, space: unknown) => AgentLookup
  settingsOf: (agent: SnapshotAgent) => AgentSettingsNow
  messages: () => readonly Message[]
  acknowledged: () => ReadonlySet<string>
}

export interface LeadSettings {
  agentSetting(args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult>
  acknowledge(args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult>
}

type SettingInput = { fresh: boolean; model: string | null; effort: string | null; delegate: boolean | null; handover: boolean }

function checkSetting(input: Record<string, unknown>): { ok: true; input: SettingInput } | { ok: false; error: string } {
  const flag = (key: string): boolean | null | undefined => (input[key] === undefined || input[key] === null ? null : typeof input[key] === "boolean" ? input[key] : undefined)
  const word = (key: string): string | null | undefined => (input[key] === undefined || input[key] === null ? null : typeof input[key] === "string" && input[key].trim() !== "" && input[key].length <= 60 ? input[key].trim() : undefined)
  const fresh = flag("fresh")
  const handover = flag("handover")
  const delegate = flag("delegate")
  const model = word("model")
  const effort = word("effort")
  if (fresh === undefined || handover === undefined || delegate === undefined) return { ok: false, error: "fresh, handover and delegate: true or false." }
  if (model === undefined || effort === undefined) return { ok: false, error: "model and effort: names, as the agent's menu shows them." }
  if (fresh === true && handover === true) return { ok: false, error: "fresh or handover, not both." }
  if (fresh !== true && handover !== true && delegate === null && model === null && effort === null) return { ok: false, error: "Give fresh, model, effort, delegate or handover." }
  return { ok: true, input: { fresh: fresh === true, handover: handover === true, delegate, model, effort } }
}

export function createLeadSettings(deps: LeadSettingsDeps): LeadSettings {
  const { route, structural } = deps

  const target = (snapshot: EngineSnapshot, args: Record<string, unknown>): AgentLookup => {
    const found = deps.findAgent(snapshot, args.agent, args.space)
    if (!found.ok) return found
    if (found.agent.paneId === deps.leadPaneId()) return { ok: false, error: "That is you." }
    if (deps.isMine(found.agent)) return { ok: false, error: mineText(found.agent.name) }
    return found
  }

  const agentSetting = async (args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult> => {
    const input = isRecord(args) ? args : {}
    const found = target(snapshot, input)
    if (!found.ok) return found
    const checked = checkSetting(input)
    if (!checked.ok) return checked
    const { agent } = found
    const want = checked.input
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }
    const before = deps.settingsOf(agent)
    const id = encodeURIComponent(agent.paneId)
    const done: string[] = []
    const undo: string[] = []
    const choices = (body: unknown): string => {
      const code = isRecord(body) ? body.error : null
      const list = code === "bad_model" ? modelLists()[agent.agentType] : code === "bad_effort" ? effortLists()[agent.agentType] : undefined
      return list === undefined ? "" : ` Choices: ${list.map((option) => option.id).join(", ")}.`
    }
    const stop = (status: number, body: unknown): ChangeResult => ({ ok: false, error: `${done.length === 0 ? "" : `Did ${done.join(", ")}; then `}${routeErrorText(status, body)}${choices(body)}` })
    if (want.delegate !== null) {
      const set = await route("PUT", `/api/agents/${id}/delegate`, { on: want.delegate })
      if (set.status !== 204) return stop(set.status, set.body)
      done.push(`delegate ${want.delegate ? "on" : "off"}`)
      undo.push(`delegate ${before.delegate}`)
    }
    if (want.model !== null || want.effort !== null) {
      const set = await route("PUT", `/api/agents/${id}/model`, { expectName: agent.name, ...(want.model === null ? {} : { model: want.model }), ...(want.effort === null ? {} : { effort: want.effort }) })
      if (set.status !== 204) return stop(set.status, set.body)
      if (want.model !== null) done.push(`model ${want.model}`)
      if (want.effort !== null) done.push(`effort ${want.effort}`)
      if (want.model !== null && before.model !== null) undo.push(`model ${before.model}`)
      if (want.effort !== null) undo.push(`effort ${before.effort ?? "default"}`)
    }
    if (want.fresh) {
      const set = await route("POST", `/api/agents/${id}/fresh`, { expectName: agent.name })
      if (set.status !== 204) return stop(set.status, set.body)
      done.push("a fresh session")
    }
    if (want.handover) {
      const set = await route("POST", `/api/agents/${id}/handover`, { expectName: agent.name })
      if (set.status !== 202) return stop(set.status, set.body)
      done.push("a handover to a fresh session")
    }
    const summary = `${agent.name} in ${found.space}: ${done.join(", ")}`
    await structural.made(snapshot, { tool: "agent_setting", targets: [agentTarget(agent)], summary, result: "set", ...(undo.length === 0 ? {} : { undo: `agent_setting ${agent.name} ${undo.join(", ")}` }) }, { workspaceId: agent.workspaceId, text: `set ${done.join(", ")} for ${agent.name}.` })
    return { ok: true, text: `Set ${done.join(", ")} for ${agent.name}.` }
  }

  const acknowledge = async (args: unknown, snapshot: EngineSnapshot): Promise<ChangeResult> => {
    const input = isRecord(args) ? args : {}
    const found = target(snapshot, input)
    if (!found.ok) return found
    const { agent } = found
    const reply = deps.messages().findLast((message) => message.kind === "reply" && message.paneId === agent.paneId)
    if (!reply) return { ok: false, error: `${agent.name} has no reply yet.` }
    if (deps.acknowledged().has(reply.id)) return { ok: true, text: `${agent.name}'s last reply already has a ✅.` }
    const refused = structural.limited()
    if (refused !== null) return { ok: false, error: refused }
    const set = await route("POST", `/api/messages/${encodeURIComponent(reply.id)}/reactions`, { emoji: "✅" })
    if (set.status !== 200) return { ok: false, error: routeErrorText(set.status, set.body) }
    await structural.made(snapshot, { tool: "acknowledge", targets: [agentTarget(agent)], summary: `✅ on ${agent.name}'s last reply in ${found.space}`, result: "acknowledged" }, { workspaceId: agent.workspaceId, text: `✅ on ${agent.name}'s last reply.` })
    return { ok: true, text: `✅ on ${agent.name}'s last reply.` }
  }

  return { agentSetting, acknowledge }
}

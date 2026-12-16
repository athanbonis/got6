import { choiceWork, type AgentChoice } from "../../src/shared/agentChoices.js"
import type { LeadPlan, ProviderFields } from "./setupAgents.js"
import { sameWay, type LeadEngine, type LeadWay } from "./setupAgentsData.js"
import { SAVE_FAILED } from "./setupAgentsText.js"

// What the main button saves about the agents before anything is made, in order. The first failure stops it.

export interface SaveInput {
  choices: readonly AgentChoice[]
  picks: readonly string[]
  savedPicks: readonly string[]
  // Boxes the owner changed and did not save, per provider; only the changed ones.
  edits: ReadonlyMap<string, Partial<ProviderFields>>
  // The lead as the owner saw it.
  engine: LeadEngine | null
  lead: LeadPlan
}

export interface SaveCalls {
  saveProvider: (id: string, fields: Partial<ProviderFields> & { enabled?: boolean }) => Promise<{ ok: boolean }>
  fetchChoice: (id: string) => Promise<AgentChoice | null>
  fetchLeadEngine: () => Promise<LeadEngine | null>
  saveLeadEngine: (way: LeadWay) => Promise<boolean>
  savePicks: (picks: readonly string[]) => Promise<boolean>
  // The owner left meanwhile: nothing more is written.
  left: () => boolean
}

// text null: the owner left. engine: a newer answer to show.
export type SaveResult = { ok: true } | { ok: false; text: string | null; engine?: LeadEngine }

export const samePicks = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id))

export async function saveAgents(input: SaveInput, calls: SaveCalls): Promise<SaveResult> {
  const { choices, picks, lead } = input
  const picked = choices.filter((choice) => picks.includes(choice.id))
  const stop = (text: string | null): SaveResult => ({ ok: false, text })

  for (const choice of picked) {
    const fields = input.edits.get(choice.id)
    if (fields === undefined || Object.keys(fields).length === 0) continue
    if (calls.left()) return stop(null)
    if (!(await calls.saveProvider(choice.id, fields)).ok) return stop(SAVE_FAILED.provider(choice.label))
  }

  // Looked at again: what worked when the page opened may not work now. No answer keeps what was known.
  const fresh = await Promise.all(picked.map(async (choice) => (await calls.fetchChoice(choice.id)) ?? choice))
  if (!fresh.some((choice) => choice.state === "ready")) return stop(SAVE_FAILED.stopped)
  // The lead about to be saved must not be one that stopped, whatever else works.
  const leadId = lead.save && lead.selected !== null ? (lead.selected.provider ?? lead.selected.kind) : null
  const leadNow = fresh.find((choice) => choice.id === leadId)
  if (leadNow !== undefined && choiceWork(leadNow.state) === "broken") return stop(SAVE_FAILED.leadStopped(leadNow.label))
  for (const choice of fresh) {
    if (choice.provider === null || choice.provider.enabled || choice.state !== "ready") continue
    if (calls.left()) return stop(null)
    if (!(await calls.saveProvider(choice.id, { enabled: true })).ok) return stop(SAVE_FAILED.provider(choice.label))
  }

  if (lead.save && lead.selected !== null) {
    const now = await calls.fetchLeadEngine()
    if (now === null) return stop(SAVE_FAILED.lead)
    if (!sameWay(now.choice, input.engine?.choice ?? null)) return { ok: false, text: SAVE_FAILED.leadChanged, engine: now }
    if (calls.left()) return stop(null)
    if (!(await calls.saveLeadEngine({ kind: lead.selected.kind, provider: lead.selected.provider }))) return stop(SAVE_FAILED.lead)
  }

  if (calls.left()) return stop(null)
  if (!samePicks(picks, input.savedPicks) && !(await calls.savePicks(picks))) return stop(SAVE_FAILED.picks)
  return { ok: true }
}

import { expect, test } from "vitest"
import type { AgentChoice } from "../../src/shared/agentChoices.js"
import type { LeadPlan } from "../../web/src/setupAgents.js"
import type { LeadEngine } from "../../web/src/setupAgentsData.js"
import { saveAgents, type SaveCalls, type SaveInput } from "../../web/src/setupAgentsSave.js"
import { SAVE_FAILED } from "../../web/src/setupAgentsText.js"

const choice = (id: string, over: Partial<AgentChoice> = {}): AgentChoice => ({ id, label: id, kind: "agent", state: "ready", text: "", fix: null, command: null, link: null, login: true, provider: null, limits: [], facts: { canLead: true, hasGot6Tools: true, leadHeld: false, readOnly: false, beta: false, honours: [] }, ...over })
const claude = choice("claude")
const router = choice("openrouter", { kind: "provider", login: null, provider: { enabled: false, keyEnv: "", keyPresent: false, keySet: false, type: "openrouter", needsModel: false }, state: "needs-config" })
const routerReady = { ...router, state: "ready" as const, provider: { enabled: false, keyEnv: "R_KEY", keyPresent: true, keySet: false, type: "openrouter", needsModel: false } }
const engine = (choiceNow: LeadEngine["choice"] = null): LeadEngine => ({ choice: choiceNow, effective: null, rows: [] })
const onRouter = { kind: "claude", provider: "openrouter", label: "OpenRouter" }
const noLead: LeadPlan = { options: [], selected: null, save: false, saved: false, broken: false }
const routerLead: LeadPlan = { ...noLead, options: [onRouter], selected: onRouter, save: true }

function setup(over: Partial<SaveCalls> = {}, fresh: Record<string, AgentChoice | null> = {}) {
  const log: string[] = []
  const calls: SaveCalls = {
    saveProvider: async (id, fields) => (log.push(`provider ${id} ${JSON.stringify(fields)}`), { ok: true }),
    fetchChoice: async (id) => fresh[id] ?? null,
    fetchLeadEngine: async () => engine(),
    saveLeadEngine: async (way) => (log.push(`lead ${way.kind}/${way.provider}`), true),
    savePicks: async (picks) => (log.push(`picks ${picks.join(",")}`), true),
    left: () => false,
    ...over,
  }
  return { log, calls }
}
const input = (over: Partial<SaveInput> = {}): SaveInput => ({ choices: [claude, router], picks: ["openrouter"], savedPicks: [], edits: new Map([["openrouter", { keyEnv: "R_KEY" }]]), engine: engine(), lead: routerLead, ...over })

test("in order: the typed boxes, turning the provider on, the lead, then the picks", async () => {
  const { log, calls } = setup({}, { openrouter: routerReady })
  expect(await saveAgents(input(), calls)).toEqual({ ok: true })
  expect(log).toEqual(['provider openrouter {"keyEnv":"R_KEY"}', 'provider openrouter {"enabled":true}', "lead claude/openrouter", "picks openrouter"])
})

test("nothing to change writes nothing", async () => {
  const { log, calls } = setup({}, { claude })
  expect(await saveAgents(input({ picks: ["claude"], savedPicks: ["claude"], lead: noLead }), calls)).toEqual({ ok: true })
  expect(log).toEqual([])
})

test("a provider that is not picked is never saved or turned on", async () => {
  const { log, calls } = setup({}, { claude, openrouter: routerReady })
  await saveAgents(input({ picks: ["claude"], lead: noLead }), calls)
  expect(log).toEqual(["picks claude"])
})

test("an agent that stopped working meanwhile stops it before anything is made", async () => {
  const { log, calls } = setup({}, { claude: { ...claude, state: "sign-in" } })
  expect(await saveAgents(input({ picks: ["claude"], lead: noLead }), calls)).toEqual({ ok: false, text: SAVE_FAILED.stopped })
  expect(log).toEqual([])
})

test("a chosen lead that stopped working stops it, also while another pick works; no answer does not", async () => {
  const codex = choice("codex", { label: "Codex" })
  const onCodex = { kind: "codex", provider: null, label: "Codex" }
  const codexLead: LeadPlan = { ...noLead, options: [onCodex], selected: onCodex, save: true }
  const both = input({ choices: [claude, codex], picks: ["claude", "codex"], edits: new Map(), lead: codexLead })
  for (const state of ["sign-in", "missing", "failed"] as const) {
    const { log, calls } = setup({}, { claude, codex: { ...codex, state } })
    expect(await saveAgents(both, calls)).toEqual({ ok: false, text: SAVE_FAILED.leadStopped("Codex") })
    expect(log).toEqual([])
  }
  for (const fresh of [null, { ...codex, state: "no-answer" as const }]) {
    const { log, calls } = setup({}, { claude, codex: fresh })
    expect(await saveAgents(both, calls)).toEqual({ ok: true })
    expect(log).toEqual(["lead codex/null", "picks claude,codex"])
  }
  // A provider's own row counts, not the agent that runs it.
  const provider = setup({}, { claude, openrouter: router })
  expect(await saveAgents(input({ choices: [claude, routerReady], picks: ["claude", "openrouter"], edits: new Map() }), provider.calls)).toEqual({ ok: false, text: SAVE_FAILED.leadStopped("openrouter") })
  expect(provider.log).toEqual([])
  // Not the lead: another pick that stopped working changes nothing.
  const other = setup({}, { claude, codex: { ...codex, state: "sign-in" } })
  expect(await saveAgents({ ...both, lead: noLead }, other.calls)).toEqual({ ok: true })
})

test("a lead changed elsewhere is never overwritten; the newer answer comes back", async () => {
  const other = engine({ kind: "claude", provider: null })
  const { log, calls } = setup({ fetchLeadEngine: async () => other }, { openrouter: { ...routerReady, provider: { enabled: true, keyEnv: "R_KEY", keyPresent: true, keySet: false, type: "openrouter", needsModel: false } } })
  expect(await saveAgents(input({ edits: new Map() }), calls)).toEqual({ ok: false, text: SAVE_FAILED.leadChanged, engine: other })
  expect(log).toEqual([])
})

test("each save that fails says which one, and the rest is not tried", async () => {
  const fresh = { openrouter: routerReady }
  const provider = setup({ saveProvider: async () => ({ ok: false }) }, fresh)
  expect(await saveAgents(input(), provider.calls)).toEqual({ ok: false, text: SAVE_FAILED.provider("openrouter") })
  expect(provider.log).toEqual([])
  for (const over of [{ saveLeadEngine: async () => false }, { fetchLeadEngine: async () => null }]) {
    const lead = setup(over, fresh)
    expect(await saveAgents(input(), lead.calls)).toEqual({ ok: false, text: SAVE_FAILED.lead })
    expect(lead.log.some((line) => line.startsWith("picks"))).toBe(false)
  }
  expect(await saveAgents(input(), setup({ savePicks: async () => false }, fresh).calls)).toEqual({ ok: false, text: SAVE_FAILED.picks })
})

test("once the owner left, nothing more is written", async () => {
  const { log, calls } = setup({ left: () => true }, { openrouter: routerReady })
  expect(await saveAgents(input(), calls)).toEqual({ ok: false, text: null })
  expect(log).toEqual([])
})

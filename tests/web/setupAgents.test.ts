import { expect, test } from "vitest"
import { choiceLimits, type AgentChoice, type ChoiceFacts } from "../../src/shared/agentChoices.js"
import { agentLines, agentsView, changedFields, fieldProblem, idsOn, leadPlan, pendingFields, picksNow, someAgentWorks, startTicks, statusOf, toolOf, type AgentsInput } from "../../web/src/setupAgents.js"
import type { LeadEngine } from "../../web/src/setupAgentsData.js"
import { FOOT } from "../../web/src/setupAgentsText.js"

const FACTS: ChoiceFacts = { canLead: false, hasGot6Tools: true, leadHeld: false, readOnly: false, beta: false, honours: [] }
const choice = (id: string, over: Partial<Omit<AgentChoice, "facts">> & { facts?: Partial<ChoiceFacts> } = {}): AgentChoice => {
  const facts = { ...FACTS, ...over.facts }
  return { id, label: id, kind: "agent", state: "ready", text: "", fix: null, command: null, link: null, login: true, provider: null, limits: choiceLimits(facts), ...over, facts }
}
const claude = choice("claude", { label: "Claude Code", facts: { canLead: true } })
// Stands for an agent that can't lead: only the facts decide.
const codex = choice("codex", { label: "Codex" })
const openrouter = choice("openrouter", { label: "OpenRouter", kind: "provider", login: null, facts: { canLead: true }, provider: { enabled: false, keyEnv: "OPENROUTER_API_KEY", keyPresent: true, keySet: false, type: "openrouter", needsModel: false } })
const engine = (over: Partial<LeadEngine> = {}): LeadEngine => ({
  choice: null,
  effective: { kind: "claude", provider: null },
  rows: [
    { kind: "claude", provider: null, label: "Claude Code", canLead: true, ready: true },
    { kind: "codex", provider: null, label: "Codex", canLead: false, ready: false },
    { kind: "claude", provider: "openrouter", label: "OpenRouter", canLead: true, ready: false },
    { kind: "claude", provider: "custom", label: "Your own API", canLead: true, ready: false },
  ],
  ...over,
})
const view = (over: Partial<AgentsInput>) => agentsView({ choices: [claude, codex, openrouter], picks: [], engine: engine(), engineRead: true, chosen: null, checking: new Set(), button: "Finish", onHost: true, ...over })

test("first ticks: the saved picks, else agents known to work and be signed in; never a provider or a guess", () => {
  const unsure = choice("antigravity", { login: null })
  const out = choice("grok", { state: "sign-in", login: false })
  expect(startTicks([unsure, claude, codex, out, openrouter], [])).toEqual(["claude", "codex"])
  expect(startTicks([unsure, claude, codex, openrouter], ["openrouter", "gone"])).toEqual(["openrouter"])
})

test("a tick the owner changed wins over the first ticks, whatever the checks say later", () => {
  expect(picksNow([claude, codex], ["claude"], new Map([["claude", false], ["codex", true]]))).toEqual(["codex"])
  expect(picksNow([{ ...claude, state: "missing" }, codex], ["claude"], new Map())).toEqual(["claude"])
})

test("each state has a short status; an unknown sign-in is never called ready", () => {
  expect(statusOf(claude, null)).toEqual({ text: "Ready", ok: true })
  expect(statusOf(choice("antigravity", { login: null }), null)).toEqual({ text: "Installed", ok: true })
  expect(statusOf(choice("codex", { state: "missing" }), null).text).toBe("Not installed")
  expect(statusOf({ ...openrouter, state: "missing" }, "Claude Code").text).toBe("Needs Claude Code")
  const config = (keyEnv: string, keyPresent: boolean) => statusOf({ ...openrouter, state: "needs-config", provider: { enabled: false, keyEnv, keyPresent, keySet: false, type: "openrouter", needsModel: false } }, null).text
  expect([config("", false), config("X", false), config("X", true)]).toEqual(["Needs a key", "Key not set", "Needs an address"])
})

test("under a picked agent: what it can't do yet, and a sign-in that can't be told", () => {
  expect(agentLines(claude)).toEqual([])
  expect(agentLines(codex)).toEqual(["Can't yet: run the lead."])
  expect(agentLines(choice("codex", { facts: { canLead: true, leadHeld: true } }))).toEqual(["As the lead it asks you before most commands and can't edit files yet, and it reads files only through Got6."])
  expect(agentLines(choice("antigravity", { login: null, fix: "Run agy once.", facts: { canLead: true } }))).toEqual(["Got6 can't tell if you are signed in. Run agy once."])
})

test("a provider installs the program it runs through, and both are looked at again after", () => {
  expect(toolOf(openrouter, engine())).toBe("claude")
  expect(toolOf(openrouter, null)).toBeNull()
  expect(toolOf(choice("antigravity"), null)).toBe("agy")
  expect(toolOf(choice("grok"), engine())).toBeNull()
  expect(idsOn("claude", [claude, codex, openrouter], engine())).toEqual(["claude", "openrouter"])
})

test("a pasted key is caught before it is sent, and its box is cleared; real names pass", () => {
  for (const key of ["sk-or-v1-0123456789abcdef", "AKIAIOSFODNN7EXAMPLE", "gsk_a1B2c3D4e5F6g7H8i9J0", "two words", "1ABC"]) expect(fieldProblem("keyEnv", key)).toMatchObject({ clear: true })
  for (const name of ["OPENROUTER_API_KEY", "my_key", "SAMPLE_CORP_PRODUCTION_KEY_2", " PADDED "]) expect(fieldProblem("keyEnv", name)).toBeNull()
  expect(fieldProblem("keyEnv", "sk-secret-value")?.text).not.toContain("secret")
  expect(fieldProblem("keyEnv", " ")).toMatchObject({ clear: false })
  expect(fieldProblem("baseUrl", "https://llm.example.com/v1")).toBeNull()
  expect(fieldProblem("baseUrl", "https://me:pw@llm.example.com")).toMatchObject({ clear: true })
  expect(fieldProblem("baseUrl", "llm.example.com/v1")).toMatchObject({ clear: false })
  expect(fieldProblem("baseUrl", "sk-or-v1-0123456789abcdef")).toMatchObject({ clear: true })
})

test("the main button saves what was typed, stops at a box that is wrong, and never empties a saved one", () => {
  const saved = { keyEnv: "A_KEY", baseUrl: "" }
  expect(pendingFields(saved, { keyEnv: "B_KEY", baseUrl: "https://a.example.com " })).toEqual({ changed: { keyEnv: "B_KEY", baseUrl: "https://a.example.com" } })
  expect(pendingFields(saved, { keyEnv: "" })).toEqual({ changed: {} })
  expect(pendingFields(saved, { keyEnv: "sk-or-v1-0123456789abcdef" })).toEqual({ field: "keyEnv" })
  expect(pendingFields(saved, { baseUrl: "a.example.com" })).toEqual({ field: "baseUrl" })
})

test("only a changed box is sent", () => {
  const saved = { keyEnv: "A_KEY", baseUrl: "https://a.example.com" }
  expect(changedFields(saved, { keyEnv: " A_KEY " })).toEqual({})
  expect(changedFields(saved, { keyEnv: "B_KEY", baseUrl: "https://a.example.com" })).toEqual({ keyEnv: "B_KEY" })
})

test("the main button waits for one picked agent that works", () => {
  const broken = { ...codex, state: "sign-in" as const }
  expect(view({ choices: null })).toMatchObject({ ready: false, foot: { kind: "none" } })
  expect(view({})).toMatchObject({ ready: false, foot: { text: FOOT.pick } })
  expect(view({ choices: [broken], picks: ["codex"] })).toMatchObject({ ready: false, foot: { text: FOOT.noneWorks } })
  expect(view({ choices: [broken], picks: ["codex"], checking: new Set(["codex"]) }).foot).toMatchObject({ text: FOOT.checking })
  expect(view({ choices: [{ ...codex, state: "no-answer" }], picks: ["codex"] }).foot).toMatchObject({ text: FOOT.noAnswer })
  // One that works is enough, whatever the others are.
  expect(view({ choices: [claude, broken], picks: ["claude", "codex"] }).ready).toBe(true)
})

test("no picked agent can lead: said plainly, and the owner can still go on", () => {
  expect(view({ picks: ["codex"] })).toMatchObject({ ready: true, foot: { text: FOOT.noLead, warn: true }, lead: { save: false } })
  // Not known is not a no.
  expect(view({ choices: [choice("codex", { facts: { canLead: null } })], picks: ["codex"] }).foot).toMatchObject({ text: FOOT.leadUnknown, warn: false })
  expect(view({ picks: ["claude"], engine: null })).toMatchObject({ ready: true, foot: { text: FOOT.leadUnread }, lead: { save: false } })
})

test("a normal login picked with a provider leads, and the switch offers both", () => {
  const both = view({ picks: ["claude", "openrouter"] })
  expect(both.foot).toEqual({ kind: "switch", text: null })
  expect(both.lead).toMatchObject({ selected: { label: "Claude Code" }, save: false })
  expect(both.lead.options.map((option) => option.label)).toEqual(["Claude Code", "OpenRouter"])
  const pressed = view({ picks: ["claude", "openrouter"], chosen: { kind: "claude", provider: "openrouter" } })
  expect(pressed.lead).toMatchObject({ selected: { label: "OpenRouter" }, save: true })
})

test("only a provider picked: it leads, shown before it is saved", () => {
  expect(view({ picks: ["openrouter"], button: "Make 2 spaces" })).toMatchObject({ foot: { kind: "say", text: FOOT.leadSaves("OpenRouter", "Make 2 spaces") }, lead: { selected: { kind: "claude", provider: "openrouter" }, save: true } })
})

test("a press that no longer fits saves nothing by itself", () => {
  expect(view({ picks: ["claude"], chosen: { kind: "claude", provider: "openrouter" } }).lead).toMatchObject({ selected: { label: "Claude Code" }, save: false })
})

test("a saved lead choice stays and shows, picked or not; one that can't start says so", () => {
  const saved = engine({ choice: { kind: "claude", provider: "openrouter" }, effective: null })
  const kept = leadPlan({ choices: [claude, openrouter], picks: ["claude"], engine: saved, chosen: null })
  expect(kept).toMatchObject({ selected: { label: "OpenRouter" }, save: false, saved: true, broken: true })
  expect(view({ picks: ["claude"], engine: saved }).foot).toEqual({ kind: "switch", text: FOOT.leadBroken("OpenRouter") })
  expect(view({ picks: ["openrouter"], engine: saved }).foot).toMatchObject({ text: FOOT.leadSaved("OpenRouter") })
})

test("a lead another agent can run follows the server, not a list here", () => {
  const leads = choice("codex", { label: "Codex", facts: { canLead: true } })
  expect(view({ choices: [claude, leads], picks: ["codex"] })).toMatchObject({ foot: { text: FOOT.leadSaves("Codex", "Finish") }, lead: { save: true } })
})

test("a paired device never saves the lead and is told where to", () => {
  expect(view({ picks: ["openrouter"], onHost: false })).toMatchObject({ ready: true, foot: { text: FOOT.leadOnPc("OpenRouter") }, lead: { save: false } })
  expect(view({ picks: ["claude", "openrouter"], onHost: false }).foot).toMatchObject({ kind: "say", text: FOOT.leadRuns("Claude Code") })
})

test("the quiet note asks for one working agent, and says nothing when it can't tell", () => {
  const missing = { ...claude, state: "missing" as const }
  expect(someAgentWorks([missing, codex], [])).toBe(true)
  expect(someAgentWorks([missing, codex], ["claude"])).toBe(false)
  // A provider with a key is not a choice the owner made.
  expect(someAgentWorks([missing, openrouter], [])).toBe(false)
  expect(someAgentWorks([missing, openrouter], ["openrouter"])).toBe(true)
  expect(someAgentWorks([missing, { ...codex, state: "no-answer" }], [])).toBeNull()
  expect(someAgentWorks([], [])).toBeNull()
})

test("a local entry that only lacks a model says so and points to Settings, not to an address", () => {
  const local = (needsModel: boolean) => statusOf({ ...openrouter, state: "needs-config", provider: { enabled: true, keyEnv: "", keyPresent: false, keySet: false, type: "local", needsModel } }, null).text
  expect(local(true)).toBe("Needs a model, in Settings")
  expect(local(false)).toBe("Needs an address")
})

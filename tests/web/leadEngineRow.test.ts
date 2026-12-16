import { expect, test } from "vitest"
import { connectorsRowNote, leadEngineStage, LEAD_ENGINE_LOAD_FAILED, leadRowModel, parseLeadEngineView, type LeadEngineView } from "../../web/src/leadEngineRow.js"

const choices = (over: { codexCanLead?: boolean; orReady?: boolean; claudeLogin?: boolean } = {}) => [
  { kind: "claude", provider: null, label: "Claude", canLead: true, ready: true, login: over.claudeLogin ?? true },
  { kind: "codex", provider: null, label: "Codex", canLead: over.codexCanLead ?? true, ready: false, login: false },
  { kind: "claude", provider: "openrouter", label: "OpenRouter", canLead: true, ready: over.orReady ?? true },
  { kind: "claude", provider: "custom", label: "Your own API", canLead: true, ready: false },
]
const providers = (orReady = true) => [
  { id: "openrouter", label: "OpenRouter", enabled: true, ready: orReady },
  { id: "custom", label: "Your own API", enabled: false, ready: false },
]
const run = (kind: string, provider: string | null, model: string | null, automatic: boolean) => ({ ok: true, run: { kind, provider, model, automatic } })

function view(over: Record<string, unknown>): LeadEngineView {
  const parsed = parseLeadEngineView({ choice: null, effective: run("claude", null, null, true), kinds: [], choices: choices(), providers: providers(), ...over })
  if (parsed === null) throw new Error("bad fixture")
  return parsed
}
const by = (model: ReturnType<typeof leadRowModel>, id: string) => model.options.find((one) => one.id === id)

test("normal: automatic is picked and says who leads now; statuses come from the data", () => {
  const model = leadRowModel(view({}), false)
  expect(model.options.map((one) => one.label)).toEqual(["Automatic", "Claude", "Codex", "OpenRouter", "Your own API"])
  expect(model.options.filter((one) => one.selected).map((one) => one.label)).toEqual(["Automatic"])
  expect(by(model, "auto")?.status).toBe("now: Claude")
  expect(by(model, "claude/")).toMatchObject({ status: "signed in", bad: false, disabled: false })
  expect(by(model, "codex/")).toMatchObject({ status: "not signed in", bad: true, disabled: false })
  expect(by(model, "claude/openrouter")?.status).toBe("Claude, key found")
  expect(by(model, "claude/custom")).toMatchObject({ status: "turned off", disabled: true })
  expect(model.problem).toBeNull()
})

test("can't lead yet shows only while the server says canLead is false", () => {
  const off = leadRowModel(view({ choices: choices({ codexCanLead: false }) }), false)
  expect(by(off, "codex/")).toMatchObject({ status: "can't lead yet", disabled: true })
  const on = leadRowModel(view({ choices: choices({ codexCanLead: true }) }), false)
  expect(by(on, "codex/")?.status).not.toContain("can't lead")
})

test("a provider with a model is selected and shows the model; it keeps the model when picked again", () => {
  const model = leadRowModel(view({ choice: { kind: "claude", provider: "openrouter", model: "anthropic/claude-sonnet-4.5" }, effective: run("claude", "openrouter", "anthropic/claude-sonnet-4.5", false) }), false)
  expect(model.options.filter((one) => one.selected).map((one) => one.label)).toEqual(["OpenRouter"])
  expect(by(model, "claude/openrouter")).toMatchObject({ status: "Claude, key found, model anthropic/claude-sonnet-4.5", body: { kind: "claude", provider: "openrouter", model: "anthropic/claude-sonnet-4.5" } })
  expect(by(model, "claude/")?.body).toEqual({ kind: "claude", provider: null, model: null })
  expect(by(model, "auto")).toMatchObject({ selected: false, status: "would use Claude", body: { auto: true } })
  expect(model.problem).toBeNull()
})

test("a chosen provider that can't start says what is wrong, in plain words", () => {
  const model = leadRowModel(view({ choice: { kind: "claude", provider: "openrouter", model: null }, effective: run("claude", "openrouter", null, false), choices: choices({ orReady: false }), providers: providers(false) }), false)
  expect(by(model, "claude/openrouter")).toMatchObject({ selected: true, bad: true, status: "Claude, no key found" })
  expect(model.problem).toBe("The lead won't start: OpenRouter has no key. The variable you named is empty or missing. Fix the key or pick another choice.")
  const off = leadRowModel(view({ choice: { kind: "claude", provider: "custom", model: null }, effective: run("claude", "custom", null, false) }), false)
  expect(off.problem).toContain("Your own API is turned off")
  expect(by(off, "claude/custom")).toMatchObject({ selected: true, disabled: false })
})

test("a damaged saved choice selects nothing and says so", () => {
  const model = leadRowModel(view({ effective: { ok: false, error: "bad_choice" } }), false)
  expect(model.options.some((one) => one.selected)).toBe(false)
  expect(by(model, "auto")?.status).toBe("would use Claude")
  expect(model.problem).toBe("The saved choice can't be read, so the lead won't start. Pick one above.")
})

test("a saved kind that can't lead, and no agent at all, each have their own line", () => {
  expect(leadRowModel(view({ choice: { kind: "gone", provider: null, model: null }, effective: { ok: false, error: "bad_choice" } }), false).problem).toContain("can't lead")
  expect(leadRowModel(view({ effective: { ok: false, error: "no_lead_kind" }, choices: [] }), false).problem).toContain("No agent")
  expect(leadRowModel(view({ choice: { kind: "claude", provider: null, model: null }, effective: run("claude", null, null, false), choices: choices({ claudeLogin: false }) }), false).problem).toContain("not signed in")
})

test("read-only on a paired device: every option is disabled", () => {
  const model = leadRowModel(view({}), true)
  expect(model.readOnly).toBe(true)
  expect(model.options.every((one) => one.disabled)).toBe(true)
})

test("the view is read strictly and holds no key", () => {
  expect(parseLeadEngineView(null)).toBeNull()
  expect(parseLeadEngineView({ choice: null, effective: { ok: true }, choices: [], providers: [] })).toBeNull()
  expect(parseLeadEngineView({ choice: null, effective: run("claude", null, null, true), choices: [{ kind: 1 }], providers: [] })).toBeNull()
  expect(JSON.stringify(view({ providers: [{ id: "openrouter", label: "OpenRouter", enabled: true, ready: true, key: "sk-secret" }] }))).not.toContain("sk-secret")
})

test("a kind whose lead runs held says so, from the server's flag alone", () => {
  const held = choices().map((one) => (one.kind === "codex" ? { ...one, held: true, login: true, ready: true } : one))
  const model = leadRowModel(view({ choices: held }), false)
  expect(by(model, "codex/")).toMatchObject({ status: "signed in, asks before most commands, no edits", bad: false, disabled: false })
  expect(by(model, "claude/")?.status).toBe("signed in")
})

test("a chosen own-login agent that is not installed says the lead won't start", () => {
  const gone = choices().map((one) => (one.kind === "codex" ? { ...one, ready: false, login: null } : one))
  const model = leadRowModel(view({ choice: { kind: "codex", provider: null, model: null }, effective: run("codex", null, null, false), choices: gone }), false)
  expect(by(model, "codex/")).toMatchObject({ status: "not installed", bad: true })
  expect(model.problem).toBe("The lead won't start: Codex is not installed. Install it or pick another choice.")
})

test("the row stays when the view can't be loaded, and says so", () => {
  expect(leadEngineStage(null, false)).toBe("loading")
  expect(leadEngineStage(null, true)).toBe("failed")
  expect(leadEngineStage(view({}), true)).toBe("ready")
  expect(LEAD_ENGINE_LOAD_FAILED).toBe("Could not load this. Try again.")
})

test("the note for the connectors row comes with the view, or is null", () => {
  expect(view({ connectors: "Does nothing for Codex." }).connectors).toBe("Does nothing for Codex.")
  expect(view({}).connectors).toBeNull()
  expect(view({ connectors: 5 }).connectors).toBeNull()
})

test("the connectors row shows the note for what runs the lead, else its own", () => {
  expect(connectorsRowNote("own", view({ connectors: "for the lead" }))).toBe("for the lead")
  expect(connectorsRowNote("own", view({}))).toBe("own")
  expect(connectorsRowNote("own", null)).toBe("own")
})

import { expect, test } from "vitest"
import { createChoices, type ChoicesDeps, type LeadRow } from "../../src/server/settings/agentChoices.js"
import { adapterFor, canLead, setupKindOf, setupKinds, providerHostKind, type SetupKind } from "../../src/server/engine/adapters.js"
import { describeGrok } from "../../src/server/engine/grok/grokSetup.js"
import { providerGaps, EMPTY_PROVIDER } from "../../src/server/engine/claude/claudeProviders.js"
import { KIND_FEATURES } from "../../src/shared/types.js"
import type { ProviderView } from "../../src/server/settings/providersStore.js"
import type { Runnable } from "../../src/server/settings/setupChecks.js"
import type { ToolAnswer } from "../../src/shared/toolAnswer.js"

const SECRET = "sk-secret-value-123"
const READY: ToolAnswer = { state: "ready", text: "found.", fix: null, command: null, link: null }
const HOST: SetupKind = { kind: "claude", label: "Claude Code", beta: false, hasGot6Tools: true, leadHeld: false, readOnly: false, honours: [...KIND_FEATURES], command: "claude", checkId: "claude", describe: null }
const CODEX: SetupKind = { ...HOST, kind: "codex", label: "Codex", beta: true, honours: ["autoHandover"], command: "codex", checkId: "codex" }
const GROK: SetupKind = { ...HOST, kind: "grok", label: "Grok", beta: true, readOnly: true, command: "grok", checkId: null }

function view(id: "openrouter" | "custom", config: Partial<ProviderView["config"]>, keyPresent: boolean, keySet = false): ProviderView {
  return { id, label: id, shown: id, type: id === "custom" ? "anthropic-compatible" : "openrouter", config: { ...EMPTY_PROVIDER, ...config }, keyPresent, keySet, keyEnding: null, usedBy: { spaces: 0, agents: 0, lead: false } }
}

// The lead engine's rows for these ids; null leaves the row out (not known).
function leadRows(canLead: (id: string) => boolean | null, login: boolean | null): LeadRow[] {
  const own = ["claude", "codex", "grok"].flatMap((kind): LeadRow[] => { const can = canLead(kind); return can === null ? [] : [{ kind, provider: null, canLead: can, login: can ? login : null }] })
  const via = (["openrouter", "custom"] as const).flatMap((provider): LeadRow[] => { const can = canLead(provider); return can === null ? [] : [{ kind: "claude", provider, canLead: can }] })
  return [...own, ...via]
}

function make(all: Partial<Omit<ChoicesDeps, "providers" | "program">> & { canLead?: (id: string) => boolean | null; login?: boolean | null; providers?: ProviderView[]; program?: Runnable } = {}) {
  const { providers, program: found, canLead = (id: string) => id === "claude", login = null, ...over } = all
  const calls: string[] = []
  const program = found ?? "found"
  const deps: ChoicesDeps = {
    platform: "linux",
    env: () => ({}),
    kinds: () => [HOST, CODEX, GROK],
    providerHost: () => HOST,
    providers: () => providers ?? [view("openrouter", {}, false), view("custom", {}, false)],
    kindCheck: async (kind) => (calls.push(kind.kind), READY),
    program: () => program,
    install: () => ({ command: "curl install", link: "https://example.test/install" }),
    lead: async () => leadRows(canLead, login),
    signedIn: async () => null,
    ...over,
  }
  return { choices: createChoices(deps), calls }
}

test("agents and providers are one list, by name; Kimi and Bedrock are not offered", async () => {
  expect(setupKinds().map((kind) => kind.label).sort()).toEqual(["Antigravity", "Claude Code", "Codex", "Grok"])
  const { choices } = make({ kinds: setupKinds })
  expect(choices.ids()).toEqual(["antigravity", "claude", "codex", "grok", "openrouter", "custom"])
  expect(choices.ids()).not.toContain("kimi")
  expect(choices.ids()).not.toContain("bedrock")
  expect((await choices.all()).map((choice) => choice.kind)).toEqual(["agent", "agent", "agent", "agent", "provider", "provider"])
  expect(providerHostKind()?.kind).toBe("claude")
})

test("no provider choices when no kind runs providers", () => {
  expect(make({ providerHost: () => null }).choices.ids()).toEqual(["claude", "codex", "grok"])
})

test("a kind's limits come from its facts: lead, Got6 tools, read-only, beta, honoured settings", async () => {
  const { choices } = make({ canLead: (id) => id === "claude" })
  const codex = await choices.one("codex")
  expect(codex?.limits.map((limit) => limit.code)).toEqual(["cannot-lead", "missing-features", "beta"])
  const claude = await choices.one("claude")
  expect(claude?.limits).toEqual([])
  expect((await choices.one("grok"))?.limits.map((limit) => limit.code)).toContain("read-only")
})

test("when Codex can lead, its lead line goes by itself", async () => {
  const before = await make({ canLead: () => false }).choices.one("codex")
  const after = await make({ canLead: () => true }).choices.one("codex")
  expect(before?.facts.canLead).toBe(false)
  expect(before?.limits.map((limit) => limit.code)).toContain("cannot-lead")
  expect(after?.facts.canLead).toBe(true)
  expect(after?.limits.map((limit) => limit.code)).not.toContain("cannot-lead")
})

test("lifting the read-only fact removes its line; the fact is read from the adapter, never the name", async () => {
  const grok = adapterFor("grok")
  if (grok === null || grok.headless === undefined) throw new Error("no grok adapter")
  expect(setupKindOf("grok", grok)?.readOnly).toBe(true)
  const { readOnly: _lifted, ...open } = grok.headless
  const lifted = setupKindOf("grok", { ...grok, headless: open })
  expect(lifted?.readOnly).toBe(false)
  const line = async (kind: SetupKind | null) => (await make({ kinds: () => (kind === null ? [] : [kind]) }).choices.one("grok"))?.limits.map((limit) => limit.code)
  expect(await line(setupKindOf("grok", grok))).toContain("read-only")
  expect(await line(lifted)).not.toContain("read-only")
  // Only that fact: another kind's flag gives the line, whatever its name.
  const other = adapterFor("codex")
  if (other === null || other.headless === undefined) throw new Error("no codex adapter")
  expect(setupKindOf("codex", { ...other, headless: { ...other.headless, readOnly: true } })?.readOnly).toBe(true)
})

test("the real adapters: Codex has Got6's tools and leads held, Claude leads in full", async () => {
  const { choices } = make({ kinds: setupKinds, canLead: canLead })
  expect(await choices.one("codex")).toMatchObject({ facts: { canLead: true, hasGot6Tools: true, leadHeld: true } })
  const codes = (await choices.one("codex"))?.limits.map((limit) => limit.code)
  expect(codes).toContain("held-lead")
  expect(codes).not.toContain("cannot-lead")
  expect(codes).not.toContain("no-got6-tools")
  expect((await choices.one("claude"))?.facts).toMatchObject({ canLead: true, leadHeld: false })
})

test("a provider can lead when the lead engine says so; with no row there it is not known, told apart from no", async () => {
  const { choices } = make({ canLead: (id) => (id === "claude" ? true : id === "codex" ? false : null) })
  expect((await choices.one("claude"))?.facts.canLead).toBe(true)
  expect((await choices.one("codex"))?.facts.canLead).toBe(false)
  const provider = await choices.one("openrouter")
  expect(provider?.facts.canLead).toBeNull()
  expect(provider?.limits.map((limit) => limit.code)).toContain("lead-unknown")
  expect(provider?.limits.map((limit) => limit.code)).not.toContain("cannot-lead")
  expect((await make({ canLead: (id) => id === "openrouter" }).choices.one("openrouter"))?.facts.canLead).toBe(true)
  const broken = await make({ lead: async () => { throw new Error("boom") } }).choices.all()
  expect(broken.map((choice) => choice.facts.canLead)).toEqual(broken.map(() => null))
})

test("login: the lead engine's answer, else the kind's own; null is never read as signed out", async () => {
  expect((await make({ login: true }).choices.one("claude"))?.login).toBe(true)
  // A row with no login answer: the kind's own sign-in is asked.
  expect((await make({ signedIn: async (kind) => kind === "codex" }).choices.one("codex"))?.login).toBe(true)
  expect(await make().choices.one("claude")).toMatchObject({ state: "ready", login: null })
  expect((await make({ signedIn: async () => { throw new Error("boom") } }).choices.one("codex"))?.login).toBeNull()
  expect((await make({ kindCheck: async () => ({ ...READY, state: "sign-in" }) }).choices.one("codex"))?.login).toBe(false)
  expect((await make({ login: true, kindCheck: async () => ({ ...READY, state: "missing" }) }).choices.one("claude"))?.login).toBeNull()
  // A provider has no login of its own, even with a key set.
  expect(await make({ login: true, providers: [view("openrouter", { keyEnv: "OR_KEY", enabled: true }, true), view("custom", {}, false)] }).choices.one("openrouter")).toMatchObject({ state: "ready", login: null })
})

test("a provider needs its program, a complete config and a key with a value; no Claude login is asked", async () => {
  const gone = await make({ program: "missing" }).choices.one("openrouter")
  expect(gone).toMatchObject({ state: "missing", command: "curl install", link: "https://example.test/install" })
  expect(gone?.text).toContain("don't need a Claude Code login")
  expect((await make({ program: "refused" }).choices.one("openrouter"))?.state).toBe("failed")

  const none = await make().choices.one("openrouter")
  expect(none?.state).toBe("needs-config")
  expect(none?.text).toContain("name of the environment variable")
  const noAddress = await make({ providers: [view("openrouter", {}, false), view("custom", { keyEnv: "GW_KEY" }, true)] }).choices.one("custom")
  expect(noAddress?.state).toBe("needs-config")
  expect(noAddress?.text).toContain("an address")
  expect(`${noAddress?.text} ${noAddress?.fix}`).not.toContain("Settings")
  const noValue = await make({ providers: [view("openrouter", { keyEnv: "OR_KEY" }, false), view("custom", {}, false)] }).choices.one("openrouter")
  expect(noValue).toMatchObject({ state: "needs-config", provider: { keyEnv: "OR_KEY", keyPresent: false } })
  expect(noValue?.text).toContain("OR_KEY")
})

test("a provider that is off in Settings is not broken, and 'present' does not claim the key was tried", async () => {
  const { choices, calls } = make({ providers: [view("openrouter", { keyEnv: "OR_KEY", enabled: false }, true), view("custom", {}, false)] })
  const choice = await choices.one("openrouter")
  expect(choice).toMatchObject({ state: "ready", provider: { enabled: false, keyEnv: "OR_KEY", keyPresent: true } })
  expect(choice?.text).toContain("off in Settings")
  expect(choice?.text).toContain("has not tried")
  expect(choice?.text).not.toMatch(/works|valid|signed in/i)
  // Its program check is the only one asked: the agent's own login check never runs for a provider.
  expect(calls).toEqual([])
})

test("no answer contains a key value, only its variable name", async () => {
  const { choices } = make({ providers: [view("openrouter", { keyEnv: "OR_KEY", enabled: true }, true), view("custom", { keyEnv: "GW_KEY", baseUrl: "https://gw.example.com" }, true)], env: () => ({ OR_KEY: SECRET, GW_KEY: SECRET }) })
  expect(JSON.stringify(await choices.all())).not.toContain(SECRET)
})

test("a check that throws is told as no answer, not as broken", async () => {
  const { choices } = make({ kindCheck: async () => { throw new Error("boom") } })
  expect((await choices.one("codex"))?.state).toBe("no-answer")
})

test("an id that is not offered gets nothing", async () => {
  expect(await make().choices.one("kimi")).toBeNull()
  expect(await make().choices.one("bedrock")).toBeNull()
})

test("Grok: missing, not startable, key set by name, or sign-in unknown; it never reads a file", () => {
  expect(describeGrok("missing", {})).toMatchObject({ state: "missing", link: expect.stringContaining("docs.grok.com") })
  expect(describeGrok("refused", {}).state).toBe("failed")
  expect(describeGrok("found", {})).toMatchObject({ state: "ready", command: "grok login" })
  expect(describeGrok("found", {}).text).toContain("can't be checked")
  const keyed = describeGrok("found", { XAI_API_KEY: SECRET })
  expect(keyed.state).toBe("ready")
  expect(JSON.stringify(keyed)).not.toContain(SECRET)
  expect(keyed.text).toContain("has not tried")
})

test("what a provider lacks is read from names and addresses only", () => {
  expect(providerGaps("openrouter", EMPTY_PROVIDER, false)).toEqual(["key"])
  expect(providerGaps("openrouter", { ...EMPTY_PROVIDER, keyEnv: "K" }, false)).toEqual([])
  expect(providerGaps("openrouter", EMPTY_PROVIDER, true)).toEqual([])
  expect(providerGaps("anthropic-compatible", { ...EMPTY_PROVIDER, keyEnv: "K" }, false)).toEqual(["address"])
  expect(providerGaps("anthropic-compatible", EMPTY_PROVIDER, false)).toEqual(["address", "key"])
})


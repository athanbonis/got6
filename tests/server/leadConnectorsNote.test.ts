import { expect, test } from "vitest"
import { leadConnectorsNote } from "../../src/server/engine/adapters.js"
import { leadEngineView } from "../../src/server/settings/leadEngineRoutes.js"
import type { LeadFacts } from "../../src/server/settings/leadEngine.js"


test("Claude's own login: the switch keeps or drops the claude.ai connectors and MCP servers, only with Trimmed lead on", () => {
  const note = leadConnectorsNote("claude", false)
  expect(note).toContain("claude.ai connectors")
  expect(note).toContain("MCP servers")
  expect(note).toContain("Trimmed lead")
})

test("Claude on a provider: no claude.ai connectors at all; the switch still drops the MCP servers from its config", () => {
  const note = leadConnectorsNote("claude", true)
  expect(note).toMatch(/no claude\.ai connectors/i)
  expect(note).toContain("MCP servers")
})

test("Codex: the switch keeps the owner's Codex MCP servers, asked on every call; claude.ai is Claude-only", () => {
  const note = leadConnectorsNote("codex", false)
  expect(note).toMatch(/keeps your Codex MCP servers/)
  expect(note).toMatch(/asks before every call/)
  expect(note).toMatch(/claude\.ai connectors are Claude-only/)
})

test("a kind that cannot lead has no note", () => {
  expect(leadConnectorsNote("antigravity", false)).toBeNull()
  expect(leadConnectorsNote("nobody", false)).toBeNull()
})

const facts: LeadFacts = { kinds: ["claude", "codex"], allKinds: ["claude", "codex"], installed: () => true, loginWorks: async () => true, providerKind: (kind) => kind === "claude", providerReady: () => true }
const store = (choice: { kind: string; provider: "openrouter" | null; model: null } | null) => ({ get: () => choice, unusable: () => false }) as never

test("the lead engine view carries the note for what runs the lead now", async () => {
  const deps = (choice: Parameters<typeof store>[0]) => ({ store: store(choice), facts: () => facts, label: (kind: string) => kind, connectorsNote: (kind: string, provider: boolean) => `${kind}${provider ? " on a provider" : ""}` })
  expect((await leadEngineView(deps(null))).connectors).toBe("claude")
  expect((await leadEngineView(deps({ kind: "codex", provider: null, model: null }))).connectors).toBe("codex")
  expect((await leadEngineView(deps({ kind: "claude", provider: "openrouter", model: null }))).connectors).toBe("claude on a provider")
  expect((await leadEngineView({ ...deps(null), facts: () => ({ ...facts, installed: () => false }) })).connectors).toBeNull()
})

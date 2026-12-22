import { readFileSync } from "node:fs"
import { expect, test } from "vitest"
import type { KindFacts } from "../../src/shared/types.js"
import { adapterFor, kindFacts } from "../../src/server/engine/adapters.js"
import { buildKindSections, kindRows } from "../../web/src/settingsAgents.js"

const base: KindFacts = { label: "Kind", installed: true, beta: false, models: [], efforts: [], worktree: null, planUsage: false, commands: false, images: false, got6Tools: false, honours: [] }

test("an agent shows only the Got6 settings it honours, and no facts", () => {
  expect(kindRows({ ...base, honours: ["helperCap", "chrome"] }, null).map((row) => row.id)).toEqual(["helperCap", "claudeInChrome"])
  expect(kindRows({ ...base, honours: ["autoHandover", "keepGoing"] }, null)).toEqual([])
})

test("the artifacts row adds why it is off, and only then", () => {
  const [on] = kindRows({ ...base, honours: ["artifacts"], artifactsOff: null }, null)
  const [off] = kindRows({ ...base, honours: ["artifacts"], artifactsOff: "Off: Got6 runs with an API key, and artifacts need a claude.ai login." }, null)
  expect(on?.id).toBe("agentArtifacts")
  expect(off?.note).toBe(`${on?.note} Off: Got6 runs with an API key, and artifacts need a claude.ai login.`)
})

test("only installed agents with a setting of their own get a section", () => {
  const sections = buildKindSections(null, { a: { ...base, beta: true, honours: ["helperCap"] }, b: { ...base, installed: false, honours: ["helperCap"] }, c: base })
  expect(sections.map(({ kind, label, beta }) => ({ kind, label, beta }))).toEqual([{ kind: "a", label: "Kind", beta: true }])
})

test("adapters say which kinds hand over and where the worktree comes from", () => {
  const facts = kindFacts()
  expect(facts.claude.honours).toContain("autoHandover")
  expect(facts.codex.honours).toEqual(["autoHandover"])
  expect(facts.antigravity.honours).toEqual([])
  expect(facts.antigravity.worktree).toBe("got6")
  expect(facts.claude.installed).toBe(adapterFor("claude")?.available?.() ?? true)
})

// Settings no longer lists what an agent can't do, so the docs table has to match the adapters.
test("docs/engines.md says what each agent can and can't do", () => {
  const lines = readFileSync("docs/engines.md", "utf8").split("\n")
  const cells = (line: string): string[] => line.split("|").slice(1, -1).map((cell) => cell.trim())
  const header = cells(lines.find((line) => line.startsWith("| What |")) ?? "")
  const facts = Object.values(kindFacts())
  expect(header.slice(1).sort()).toEqual(facts.map((one) => one.label).sort())
  const can: Record<string, (one: KindFacts) => boolean> = {
    "Choose a model": (one) => one.models.length > 0,
    "Choose an effort": (one) => one.efforts.length > 0,
    "Plan usage": (one) => one.planUsage,
    "Skills and slash commands": (one) => one.commands,
    Images: (one) => one.images,
    "Got6 tools (`ask_owner`)": (one) => one.got6Tools,
    "Auto handover": (one) => one.honours.includes("autoHandover"),
    "Autocompact at the threshold": (one) => one.honours.includes("autocompact"),
    "Keep-going rule in its prompt": (one) => one.honours.includes("keepGoing"),
    "Step list for Progress": (one) => one.honours.includes("stepList"),
    "Sub-agent model, helper cap, cache time, Chrome": (one) => (["subagentModel", "helperCap", "cacheTtl", "chrome"] as const).every((feature) => one.honours.includes(feature)),
    "claude.ai artifacts": (one) => one.honours.includes("artifacts"),
  }
  for (const [what, has] of Object.entries(can)) {
    const row = cells(lines.find((line) => line.startsWith(`| ${what} |`)) ?? "")
    for (const one of facts) expect(`${what}, ${one.label}: ${row[header.indexOf(one.label)]}`).toBe(`${what}, ${one.label}: ${has(one) ? "yes" : "no"}`)
  }
})

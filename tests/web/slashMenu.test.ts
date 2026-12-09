import { expect, test } from "vitest"
import type { AgentCommand } from "../../src/shared/agentCommand.js"
import type { Agent } from "../../src/shared/types.js"
import { commandWarning, got6Action, got6Entries, groupStarts, slashEntries, slashQuery } from "../../web/src/slashMenu.js"

function agent(name: string, extra: Partial<Agent> = {}): Agent {
  return {
    paneId: `w1:${name}`,
    tabId: `w1:t-${name}`,
    workspaceId: "w1",
    name,
    agentType: "claude",
    status: "idle",
    sessionId: null,
    cwd: "C:/work",
    managed: true,
    gone: false,
    subagents: [],
    usage: null,
    delegate: false,
    model: null,
    avatar: null,
    ...extra,
  }
}

const COMMANDS: AgentCommand[] = [
  { name: "compact", description: "Free up context", source: "built-in", argumentHint: "[instructions]", note: "may not work here" },
  { name: "clear", description: "Start fresh", source: "built-in", warning: "Starts fresh." },
  { name: "new", description: "agent's own new", source: "user" },
  { name: "tools:recompile", description: "Build", source: "plugin (may be off)" },
]

test("the query is the slash word, for the one live agent or the one named first", () => {
  const ada = agent("ada")
  const bo = agent("bo")
  expect(slashQuery("/co", [ada])).toEqual({ agent: ada, lead: "", word: "/co" })
  expect(slashQuery("/co", [ada, bo])).toEqual({ agent: null, lead: "", word: "/co" })
  expect(slashQuery("/co", [ada, agent("old", { gone: true })])?.agent).toBe(ada)
  expect(slashQuery("@Bo /c", [ada, bo])).toEqual({ agent: bo, lead: "@Bo ", word: "/c" })
  expect(slashQuery("@nobody /c", [ada])).toBeNull()
  expect(slashQuery("/compact now", [ada])).toBeNull()
  expect(slashQuery("hello", [ada])).toBeNull()
})

const GROUP = { agentGroup: "Claude" }

test("/ lists only the agent's commands, every one, grouped and tagged with any note", () => {
  const entries = slashEntries({ agent: null, lead: "", word: "/" }, COMMANDS, GROUP)
  expect(entries.map((entry) => entry.label)).toEqual(["/compact", "/clear", "/new", "/tools:recompile"])
  expect(entries[0]).toMatchObject({ group: "Claude", insert: "/compact ", argumentHint: "[instructions]", tag: "built-in", note: "may not work here" })
  expect(entries[2]).toMatchObject({ tag: "user", note: null })
})

test("$ lists Got6's own commands; $invite only with People on", () => {
  expect(got6Entries("$", false).map((entry) => entry.label)).toEqual(["$new [name]", "$end [@name]", "$rename [@agent] <new name>", "$close", "$standup [question]"])
  expect(got6Entries("$", false)[0]).toMatchObject({ group: "Got6", insert: "$new ", tag: null })
  expect(got6Entries("$in", true).map((entry) => entry.label)).toEqual(["$invite @name <task>"])
  expect(got6Entries("$in", false)).toEqual([])
  expect(got6Entries("/n", false)).toEqual([])
  expect(got6Entries("$new x", false)).toEqual([])
})

test("each group starts a heading once", () => {
  const entries = [...got6Entries("$", false), ...slashEntries({ agent: null, lead: "", word: "/" }, COMMANDS, GROUP)]
  expect(groupStarts(entries)).toEqual([0, 5])
  expect(groupStarts([])).toEqual([])
})

test("typed text filters by start, then by anywhere in the name", () => {
  const entries = slashEntries({ agent: null, lead: "", word: "/com" }, COMMANDS, GROUP)
  expect(entries.map((entry) => entry.label)).toEqual(["/compact", "/tools:recompile"])
})

test("after @name the agent's commands keep the name", () => {
  const entries = slashEntries({ agent: null, lead: "@ada ", word: "/n" }, COMMANDS, GROUP)
  expect(entries.map((entry) => entry.insert)).toEqual(["@ada /new "])
})

test("a fully typed command closes the list so Enter sends it", () => {
  expect(slashEntries({ agent: null, lead: "", word: "/compact" }, COMMANDS, GROUP)).toEqual([])
})

test("a command Got6 does itself is found with what follows it", () => {
  const own: AgentCommand[] = [...COMMANDS, { name: "model", description: "Switch", source: "built-in", got6: "model" }]
  expect(got6Action("/model sonnet", own)).toMatchObject({ action: "model", arg: "sonnet" })
  expect(got6Action(" /MODEL", own)).toMatchObject({ action: "model", arg: null })
  expect(got6Action("/compact", own)).toBeNull()
  expect(got6Action("/models", own)).toBeNull()
  expect(got6Action("say /model", own)).toBeNull()
})

test("only a listed command with a warning needs a yes", () => {
  expect(commandWarning("/clear", COMMANDS)?.name).toBe("clear")
  expect(commandWarning(" /CLEAR please", COMMANDS)?.name).toBe("clear")
  expect(commandWarning("/clearly", COMMANDS)).toBeNull()
  expect(commandWarning("/compact", COMMANDS)).toBeNull()
  expect(commandWarning("please /clear", COMMANDS)).toBeNull()
})

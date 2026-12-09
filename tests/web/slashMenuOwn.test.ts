import { expect, test } from "vitest"
import type { AgentCommand } from "../../src/shared/agentCommand.js"
import { groupStarts, LEAD_OWN_COMMANDS, ownCommandOf, slashMenu, type SlashQuery } from "../../web/src/slashMenu.js"

const ENGINE: AgentCommand[] = [
  { name: "compact", description: "Free up context", source: "built-in" },
  { name: "cost", description: "Show spend", source: "built-in" },
  { name: "review", description: "Review changes", source: "built-in" },
]
const query = (word: string, lead = ""): SlashQuery => ({ agent: null, lead, word })
const options = { agentGroup: "Claude" }
const labels = (word: string, own = LEAD_OWN_COMMANDS, commands = ENGINE) => slashMenu(query(word), commands, options, own).entries.map((entry) => entry.label)

test("a bare / lists Got6's commands first, then the engine's", () => {
  const { entries, none } = slashMenu(query("/"), ENGINE, options, LEAD_OWN_COMMANDS)
  expect(entries.map((entry) => entry.label)).toEqual(["/artifacts", "/brief", "/compact", "/cost", "/review"])
  expect(entries.map((entry) => entry.group)).toEqual(["Got6", "Got6", "Claude", "Claude", "Claude"])
  expect(groupStarts(entries)).toEqual([0, 2])
  expect(none).toBe(false)
})

test("typing filters both groups: names starting with it, then names containing it", () => {
  expect(labels("/ar")).toEqual(["/artifacts"])
  expect(labels("/co")).toEqual(["/compact", "/cost"])
  expect(labels("/view")).toEqual(["/review"])
  expect(labels("/AR")).toEqual(["/artifacts"])
})

test("nothing fitting is the no-match state", () => {
  expect(slashMenu(query("/zzz"), ENGINE, options, LEAD_OWN_COMMANDS)).toEqual({ entries: [], none: true })
})

test("a command typed in full closes the list and is not the no-match state", () => {
  expect(slashMenu(query("/artifacts"), ENGINE, options, LEAD_OWN_COMMANDS)).toEqual({ entries: [], none: false })
  expect(slashMenu(query("/cost"), ENGINE, options, LEAD_OWN_COMMANDS).none).toBe(false)
})

test("without Got6's commands, or after an @name, only the engine's are listed", () => {
  expect(labels("/", [])).toEqual(["/compact", "/cost", "/review"])
  expect(slashMenu(query("/", "@lead "), ENGINE, options, LEAD_OWN_COMMANDS).entries.map((entry) => entry.label)).toEqual(["/compact", "/cost", "/review"])
})

test("an engine that has not reported yet still offers Got6's commands", () => {
  expect(labels("/", LEAD_OWN_COMMANDS, [])).toEqual(["/artifacts", "/brief"])
})

test("/brief is listed under Got6 with a description, and only where Got6's commands are", () => {
  const entry = slashMenu(query("/br"), ENGINE, options, LEAD_OWN_COMMANDS).entries[0]
  expect(entry).toMatchObject({ label: "/brief", group: "Got6", insert: "/brief " })
  expect(entry.description).not.toBe("")
  expect(labels("/br", [])).toEqual([])
})

test("/btw is not offered by Got6", () => {
  expect(labels("/btw")).toEqual([])
  expect(LEAD_OWN_COMMANDS.map((command) => command.word)).not.toContain("/btw")
})

test("Got6's own command is recognised only when it is the whole text", () => {
  expect(ownCommandOf(" /Artifacts ", LEAD_OWN_COMMANDS)?.word).toBe("/artifacts")
  expect(ownCommandOf("/artifacts now", LEAD_OWN_COMMANDS)).toBeNull()
  expect(ownCommandOf("/compact", LEAD_OWN_COMMANDS)).toBeNull()
  expect(ownCommandOf("/artifacts", [])).toBeNull()
  expect(ownCommandOf("/brief", LEAD_OWN_COMMANDS)?.word).toBe("/brief")
})

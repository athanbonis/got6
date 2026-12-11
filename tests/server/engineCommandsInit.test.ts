import { expect, test } from "vitest"
import { parseClaudeLine } from "../../src/server/engine/claude/claudeHeadless.js"
import { newRunState, stepRun } from "../../src/server/engine/headless.js"

const init = (extra: Record<string, unknown>) => JSON.stringify({ type: "system", subtype: "init", session_id: "sess-0001", model: "m1", ...extra })
const session = { kind: "session", sessionId: "sess-0001", model: "m1" }

test("init lists the engine's slash commands next to the session", () => {
  expect(parseClaudeLine(init({ slash_commands: ["compact", "cost", 7, "/review"] }))).toEqual([session, { kind: "commands", model: "m1", names: ["compact", "cost", "/review"] }])
  expect(parseClaudeLine(init({ slash_commands: [] }))).toEqual([session, { kind: "commands", model: "m1", names: [] }])
})

test("an init without a list, or with a odd one, gives the session alone", () => {
  expect(parseClaudeLine(init({}))).toEqual([session])
  expect(parseClaudeLine(init({ slash_commands: "compact" }))).toEqual([session])
})

test("the list is passed on with its model", () => {
  const { out } = stepRun(newRunState(), { kind: "commands", model: "m1", names: ["compact"] })
  expect(out).toEqual([{ kind: "commands", model: "m1", names: ["compact"] }])
})

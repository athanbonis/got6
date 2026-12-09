import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { actionBarPlacement, bubbleLook, bubbleSide, namesAgents } from "../../web/src/bubbles.js"
import { chatRows } from "../../web/src/chatRows.js"

const utcDay = (at: string): string => at.slice(0, 10)

function base(id: string, at: string) {
  return { id, paneId: "w1:p1", workspaceId: "w1", agentName: "alpha", agentType: "x", at }
}

const prompt = (id: string, at: string): Message => ({ ...base(id, at), kind: "prompt", text: "go", queued: false })
const reply = (id: string, at: string): Message => ({ ...base(id, at), kind: "reply", text: "done", transcriptPath: "" })
const blocked = (id: string, at: string): Message => ({ ...base(id, at), kind: "blocked" })

test("prompts sit on my side, replies on the agent's, blocked notices full width", () => {
  expect(bubbleSide("prompt")).toBe("mine")
  expect(bubbleSide("reply")).toBe("theirs")
  expect(bubbleSide("blocked")).toBe("wide")
})

test("the agent's face and the time show on the first bubble of a run only", () => {
  expect(bubbleLook("reply", true)).toEqual({ side: "theirs", avatar: true, time: true, name: false })
  expect(bubbleLook("reply", false)).toEqual({ side: "theirs", avatar: false, time: false, name: false })
  expect(bubbleLook("prompt", true)).toEqual({ side: "mine", avatar: false, time: true, name: false })
  expect(bubbleLook("prompt", false)).toEqual({ side: "mine", avatar: false, time: false, name: false })
  expect(bubbleLook("blocked", true)).toEqual({ side: "wide", avatar: false, time: true, name: false })
})

test("with several agents, the agent's name shows once, on the first bubble of its run", () => {
  expect(bubbleLook("reply", true, true).name).toBe(true)
  expect(bubbleLook("reply", false, true).name).toBe(false)
  expect(bubbleLook("prompt", true, true).name).toBe(false)
})

test("names show when more than one agent is in the chat or wrote in it", () => {
  const other = (id: string): Message => ({ ...reply(id, "2026-11-27T10:00:00Z"), paneId: "w1:p2" })
  expect(namesAgents(["w1:p1"], [prompt("a", "2026-11-27T10:00:00Z"), reply("b", "2026-11-27T10:00:00Z")])).toBe(false)
  expect(namesAgents(["w1:p1", "w1:p2"], [])).toBe(true)
  // A gone agent's replies still count.
  expect(namesAgents(["w1:p1"], [other("c")])).toBe(true)
  // A prompt to another pane is mine, not another agent talking.
  expect(namesAgents(["w1:p1"], [{ ...prompt("d", "2026-11-27T10:00:00Z"), paneId: "w1:p3" }])).toBe(false)
})

test("in a space with several agents, each agent's run starts with its name", () => {
  const p2 = (id: string, at: string): Message => ({ ...reply(id, at), paneId: "w1:p2", agentName: "beta" })
  const messages = [reply("a", "2026-11-27T10:00:00Z"), reply("b", "2026-11-27T10:00:10Z"), p2("c", "2026-11-27T10:00:20Z"), p2("d", "2026-11-27T10:00:30Z"), reply("e", "2026-11-27T10:00:40Z")]
  const named = chatRows(messages, { dayOf: utcDay, newId: null }).flatMap((row) => (row.kind === "message" && bubbleLook(row.message.kind, row.first, true).name ? [row.message.id] : []))
  expect(named).toEqual(["a", "c", "e"])
})

test("runs follow the side: consecutive messages from one side group, a switch starts a new run", () => {
  const messages = [
    prompt("a", "2026-11-27T10:00:00Z"),
    prompt("b", "2026-11-27T10:00:30Z"),
    reply("c", "2026-11-27T10:01:00Z"),
    reply("d", "2026-11-27T10:01:20Z"),
    blocked("e", "2026-11-27T10:01:40Z"),
    reply("f", "2026-11-27T10:02:00Z"),
    reply("g", "2026-11-27T10:30:00Z"),
  ]
  const looks = chatRows(messages, { dayOf: utcDay, newId: null }).flatMap((row) =>
    row.kind === "message" ? [`${row.message.id} ${bubbleLook(row.message.kind, row.first).side}${row.first ? " first" : ""}`] : [],
  )
  expect(looks).toEqual(["a mine first", "b mine", "c theirs first", "d theirs", "e wide first", "f theirs first", "g theirs first"])
})

test("the action bar sits above the bubble when the feed has room, else just inside the top", () => {
  expect(actionBarPlacement(200, 100, 28)).toBe("above")
  expect(actionBarPlacement(128, 100, 28)).toBe("above")
  expect(actionBarPlacement(120, 100, 28)).toBe("inside")
})

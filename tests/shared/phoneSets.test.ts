import { expect, test } from "vitest"
import type { SetView } from "../../src/shared/cardSets.js"
import type { Decision } from "../../src/shared/leadDesk.js"
import { phoneSets } from "../../src/shared/phone.js"

const about = { workspaceId: "w1", space: "api", paneId: "lead", agent: null, sessionId: null, pr: null }
const card = (id: string, extra: Partial<Decision> = {}): Decision => ({ id, setId: "s1", title: id, options: ["Yes", "No"], pick: null, why: "", assumed: [], priority: "today", about, at: "t", answer: null, ...extra })
const set = (cards: Decision[]): SetView => ({ id: "s1", title: "Plan", at: "t", about, cardIds: cards.map((one) => one.id), recipients: [], cards })

test("a phone gets an open set only when every open question is the lead's and none acts beyond it", () => {
  expect(phoneSets([set([card("a"), card("b")])], "lead")).toHaveLength(1)
  expect(phoneSets([set([card("a"), card("b", { raisedBy: { paneId: "w1:p1", name: "alpha" } })])], "lead")).toEqual([])
  expect(phoneSets([set([card("a", { actions: [{ kind: "clone", repo: "a/b" }, null] })])], "lead")).toEqual([])
  expect(phoneSets([set([card("a", { answer: { option: 0, at: "t" } })])], "lead")).toEqual([])
})

import { expect, test } from "vitest"
import { artifactFrom, type Artifact, type DecisionArtifact, type PlanArtifact } from "../../src/shared/artifactSchema.js"
import { artifactViewFrom, cardState } from "../../src/shared/artifactView.js"
import { artifactLineId, cellOf, chipLine, decisionState, deltaText, planProgress, toneClass } from "../../web/src/artifactDraw.js"
import { artifactLine } from "../../web/src/pageChips.js"

const PLAN = { type: "plan", title: "P", steps: [{ title: "a", status: "done" }, { title: "b", status: "doing" }, { title: "c", status: "todo" }, { title: "d", status: "todo" }] } as PlanArtifact
const DECISION = { type: "decision", question: "Q?", recommend: "b", options: [{ id: "a", label: "A" }, { id: "b", label: "B", why: "Safe" }] } as DecisionArtifact

test("tone classes and deltas", () => {
  expect(toneClass("needs")).toBe("ak-needs")
  expect(toneClass(undefined)).toBe("ak-plain")
  expect(deltaText({})).toBeNull()
  expect(deltaText({ delta: "+9", good: true })).toEqual({ text: "▲ +9", direction: "up" })
  expect(deltaText({ delta: "-2", good: false })).toEqual({ text: "▼ -2", direction: "down" })
  expect(deltaText({ delta: "same" })).toEqual({ text: "same", direction: "flat" })
})

test("cells: plain text or a pill with a tone", () => {
  expect(cellOf("x")).toEqual({ text: "x", pill: false })
  expect(cellOf({ pill: "Pass", tone: "ok" })).toEqual({ text: "Pass", tone: "ok", pill: true })
})

test("plan progress and the chip's second line", () => {
  expect(planProgress(PLAN)).toEqual({ done: 1, total: 4, percent: 25 })
  expect(chipLine(PLAN)).toBe("Plan · 1 of 4 done")
  expect(chipLine(DECISION)).toBe("Decision · 2 options")
  expect(chipLine({ type: "compare", title: "C", options: [{ name: "A" }, { name: "B" }] } as Artifact)).toBe("Comparison · 2 options")
  expect(chipLine({ type: "report", title: "R" } as Artifact)).toBe("Report")
})

test("decision buttons are live only while the card is open", () => {
  const open = decisionState(DECISION, { id: "c", state: "open" })
  expect(open.live).toBe(true)
  expect(open.note).toBeNull()
  expect(open.buttons.map((b) => [b.label, b.recommended, b.chosen])).toEqual([["A", false, false], ["B", true, false]])
  const answered = decisionState(DECISION, { id: "c", state: "answered", option: 0 })
  expect(answered.live).toBe(false)
  expect(answered.buttons[0].chosen).toBe(true)
  expect(answered.note).toBe("Answered.")
  expect(decisionState(DECISION, { id: "c", state: "closed" }).live).toBe(false)
  expect(decisionState(DECISION, { id: "c", state: "gone" }).live).toBe(false)
  const none = decisionState(DECISION, null)
  expect(none.live).toBe(false)
  expect(none.note).toContain("chat")
})

test("the artifact line: only that, alone", () => {
  expect(artifactLineId(" artifact:0123456789ab ")).toBe("0123456789ab")
  expect(artifactLineId("see artifact:0123456789ab")).toBeNull()
  expect(artifactLineId("artifact:0123456789abc")).toBeNull()
  expect(artifactLine([{ kind: "text", text: "artifact:0123456789ab" }])).toBe("0123456789ab")
  expect(artifactLine([{ kind: "text", text: "a " }, { kind: "text", text: "artifact:0123456789ab" }])).toBeNull()
  expect(artifactLine([{ kind: "text", text: "hello" }])).toBeNull()
})

test("the view is read safely from a response, and the card state from the desk", () => {
  const body = { id: "0123456789ab", at: 1, agent: "Ann", spaceId: "w", artifact: PLAN, card: null }
  expect(artifactViewFrom(body)).toMatchObject({ id: "0123456789ab", card: null })
  expect(artifactViewFrom({ ...body, artifact: { type: "plan" } })).toBeNull()
  expect(artifactViewFrom({ ...body, card: { id: "c", state: "answered", option: 1 } })?.card).toEqual({ id: "c", state: "answered", option: 1 })
  expect(artifactViewFrom("x")).toBeNull()
  expect(artifactFrom(PLAN)).not.toBeNull()
  expect(cardState("c", undefined).state).toBe("gone")
  expect(cardState("c", { answer: null }).state).toBe("open")
  expect(cardState("c", { answer: null, closed: {} }).state).toBe("closed")
  expect(cardState("c", { answer: { option: 2 } })).toEqual({ id: "c", state: "answered", option: 2 })
})

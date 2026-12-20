import { expect, test } from "vitest"
import { sameQuestion } from "../../src/shared/cardMatch.js"
import { checkSetArg, duplicateText, findSetDuplicate, recapText, type CardSet } from "../../src/shared/cardSets.js"
import { checkDecisionInput, type Decision } from "../../src/shared/leadDesk.js"

const GOOD = { question: "Merge PR #64?", options: ["Yes", "No"], pick: 0, why: "Green.", priority: "today" }

test("a reworded question is the same; a near miss is not", () => {
  expect(sameQuestion("1/11 How long should the UI and interfaces stay frozen before 1.0?", "1.0: how long must the UI and interfaces stay frozen before release?")).toBe(true)
  expect(sameQuestion("Is the desktop app required for 1.0?", "Is the Slack connector required for 1.0?")).toBe(false)
  expect(sameQuestion("Ship 1.0 with the desktop app?", "Ship 2.0 with the desktop app?")).toBe(false)
  expect(sameQuestion("Merge?", "Merge?")).toBe(true)
  expect(sameQuestion("Merge?", "Merge it?")).toBe(false)
})

test("the set argument: absent, good, and bad", () => {
  const check = (card: Record<string, unknown>) => checkDecisionInput(card)
  expect(checkSetArg({}, check, {})).toEqual({ ok: true, set: null })
  const good = checkSetArg({ set: { title: "Release", more: [{ question: "Tag it?", options: ["Yes", "No"], pick: 0, why: "w" }] } }, check, { priority: "blocking" })
  expect(good.ok && good.set?.more[0]?.priority).toBe("blocking")
  expect(checkSetArg({ set: { title: "", more: [GOOD] } }, check, {}).ok).toBe(false)
  expect(checkSetArg({ set: { title: "t", more: [] } }, check, {}).ok).toBe(false)
  expect(checkSetArg({ set: { title: "t", more: Array.from({ length: 12 }, () => GOOD) } }, check, {}).ok).toBe(false)
  expect(checkSetArg({ set: { title: "t", more: [{ ...GOOD, options: ["one"] }] } }, check, {}).ok).toBe(false)
})

const about = { workspaceId: "w1", space: "a", paneId: null, agent: null, sessionId: null, pr: null }
const set: CardSet = { id: "s1", title: "Release", at: "t", about, cardIds: ["d1"], recipients: [] }
const card = (id: string, title: string, answer: Decision["answer"], options: string[] = ["a", "b"]): Decision => ({ id, setId: "s1", title, options, pick: 0, why: "w", assumed: [], priority: "today", about, at: "t", answer })
const open = card("d1", "How long should the UI stay frozen before 1.0?", null)

test("a repeat in an open set of the same space is found, with the question and card id quoted", () => {
  const found = findSetDuplicate(["How long must the UI stay frozen before 1.0"], "w1", [set], [open])
  expect(found).toMatchObject({ setId: "s1", cardId: "d1" })
  expect(findSetDuplicate(["How long must the UI stay frozen before 1.0"], "w2", [set], [open])).toBeNull()
  expect(findSetDuplicate(["Is the Slack connector required for 1.0?"], "w1", [set], [open])).toBeNull()
  const text = duplicateText({ ...(found ?? { setId: "", setTitle: "", cardId: "", question: "" }), setTitle: "Release", merged: true }, "agent")
  expect(text).toContain("card d1")
  expect(text).toContain(open.title)
  expect(text).toContain("distinct: true")
  expect(text).toContain("recap")
})

test("the recap: a count line, then one line per question", () => {
  const cards = [
    card("a", "A?", { option: 1, at: "t" }, ["Yes", "No"]),
    card("b", "B?", { option: null, text: "Typed\nwords", at: "t" }, []),
    card("c", "C?", null),
  ]
  expect(recapText("Release", cards)).toBe('Answers to "Release" (2 of 3 answered):\n1. A? → No\n2. B? → Typed words\n3. C? → unanswered')
})

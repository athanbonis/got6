import { expect, test } from "vitest"
import { clearOnSaved, draftForSend, draftKeys, openComposerKeys, reopensComposer, drawerDraftKey, pruneDrafts, pruneReplyTargets, withoutSentReply, withReplyTarget } from "../../web/src/drafts.js"

const SENT = "@alpha deploy"

// Replays what the stored draft goes through: the box keeps it in step while mounted.
function run(steps: Array<(stored: string) => string>): string {
  return steps.reduce((stored, step) => step(stored), SENT)
}

const start = (stored: string): string => draftForSend(stored, SENT, "start")
const sent = (stored: string): string => draftForSend(stored, SENT, "sent")
const failed = (stored: string): string => draftForSend(stored, SENT, "failed")

test("success while the box is still open leaves no draft", () => {
  expect(run([start, sent])).toBe("")
})

test("success after switching away leaves no draft, so coming back cannot send it twice", () => {
  // Switching away keeps the stored value as it was at send start.
  expect(start(SENT)).toBe("")
  expect(run([start, sent])).toBe("")
})

test("failure after switching away brings the text back", () => {
  expect(run([start, failed])).toBe(SENT)
})

test("failure keeps text typed meanwhile and puts the sent text back in front of new text", () => {
  expect(run([start, () => `${SENT} and test`, failed])).toBe(`${SENT} and test`)
  expect(run([start, () => "something else", failed])).toBe(`${SENT}\nsomething else`)
})

test("text typed in the same channel during the send is kept", () => {
  expect(run([start, () => `${SENT} and test`, sent])).toBe(`${SENT} and test`)
  expect(run([start, () => "next one", sent])).toBe("next one")
})

test("a send that starts from a different stored value leaves it alone", () => {
  expect(draftForSend("other", SENT, "start")).toBe("other")
})

test("pruneDrafts drops drafts of spaces that are gone", () => {
  const drafts = new Map([
    ["w1", "a"],
    ["w2", "b"],
  ])
  pruneDrafts(drafts, ["w2", "w3"])
  expect([...drafts]).toEqual([["w2", "b"]])
})

test("an agent chat keeps its own draft per agent, apart from the space's", () => {
  expect(drawerDraftKey("w1:p1")).not.toBe(drawerDraftKey("w1:p2"))
  expect(drawerDraftKey("w1:p1")).not.toBe("w1")
  expect(draftKeys(["w1"], ["w1:p1"])).toEqual(["w1", drawerDraftKey("w1:p1")])
})

test("reply targets are kept per channel and cleared one at a time", () => {
  let targets = withReplyTarget({}, "w1", "m1")
  targets = withReplyTarget(targets, "w2", "m2")
  expect(targets).toEqual({ w1: "m1", w2: "m2" })
  expect(withoutSentReply(targets, "m1")).toEqual({ w2: "m2" })
  expect(withoutSentReply(targets, "zz")).toBe(targets)
  expect(withReplyTarget(targets, "w2", null)).toEqual({ w1: "m1" })
  expect(pruneReplyTargets(targets, ["w2"])).toEqual({ w2: "m2" })
})

test("a saved rename clears its stored field text even when the field is no longer on screen", () => {
  const drafts = new Map([
    ["p1", "new-name"],
    ["p2", "other"],
  ])
  clearOnSaved(drafts, "p1", false)
  expect(drafts.get("p1")).toBe("new-name")
  clearOnSaved(drafts, "p1", true)
  expect([...drafts.keys()]).toEqual(["p2"])
})

test("the open boxes are the space's channel and the lead's chat", () => {
  expect(openComposerKeys("w1", [])).toEqual(["w1"])
  expect(openComposerKeys("w1", ["w1:p2"])).toEqual(["w1", drawerDraftKey("w1:p2")])
  expect(openComposerKeys(null, ["w1:p2", "w2:p1"])).toEqual([drawerDraftKey("w1:p2"), drawerDraftKey("w2:p1")])
  expect(openComposerKeys(null, [])).toEqual([])
})

test("a failed send reopens the box with its draft only when that box was remounted", () => {
  const drawer = drawerDraftKey("w1:p2")
  const other = drawerDraftKey("w2:p1")
  expect(reopensComposer(drawer, "failed", false, [drawer])).toBe(true)
  expect(reopensComposer(drawer, "failed", false, [other, drawer])).toBe(true)
  expect(reopensComposer("w1", "failed", false, ["w1"])).toBe(true)
  // A box still mounted keeps its own text; reopening it would show the text twice.
  expect(reopensComposer(drawer, "failed", true, [drawer])).toBe(false)
  expect(reopensComposer(drawer, "failed", false, ["w1", other])).toBe(false)
  expect(reopensComposer(drawer, "sent", false, [drawer])).toBe(false)
})

import { describe, expect, test } from "vitest"
import type { HistoryStarts, Message } from "../../src/shared/types.js"
import { EMPTY_HISTORY, feedMessages, isShown, mergeMessages, nextTail, pageAnchor, spaceMessages, spaceStart, withPage, withState } from "../../web/src/history.js"

const BASE = Date.UTC(2026, 0, 1)

function at(index: number): string {
  return new Date(BASE + index * 1000).toISOString()
}

function reply(index: number, workspaceId = "w1"): Message {
  return { id: `m${index}`, kind: "reply", workspaceId, paneId: `${workspaceId}:p1`, agentName: "writer", agentType: "example", at: at(index), text: `reply ${index}`, transcriptPath: "" }
}

const ids = (messages: readonly Message[]): string[] => messages.map((message) => message.id)
const range = (from: number, to: number, workspaceId = "w1"): Message[] => Array.from({ length: to - from }, (_, index) => reply(from + index, workspaceId))

function state(messages: Message[], history: HistoryStarts) {
  return { messages, history }
}

describe("nextTail", () => {
  test("grows while the server's window overlaps what was loaded, and starts over past a gap", () => {
    expect(nextTail(undefined, at(5), at(9))).toEqual({ start: at(5), through: at(9) })
    expect(nextTail({ start: at(2), through: at(9) }, at(6), at(12))).toEqual({ start: at(2), through: at(12) })
    expect(nextTail({ start: null, through: at(9) }, at(6), at(12))).toEqual({ start: null, through: at(12) })
    expect(nextTail({ start: at(2), through: at(9) }, at(10), at(30))).toEqual({ start: at(10), through: at(30) })
    expect(nextTail({ start: at(2), through: at(9) }, null, at(12))).toEqual({ start: null, through: at(12) })
  })
})

describe("history", () => {
  test("merging dedupes by id, keeps time order, and returns the same history when nothing is new", () => {
    const first = mergeMessages(EMPTY_HISTORY, [reply(2), reply(3)])
    const again = mergeMessages(first, [reply(3), reply(2)])
    expect(again).toBe(first)
    expect(ids(mergeMessages(first, [reply(1), reply(3), reply(4)]).messages)).toEqual(["m1", "m2", "m3", "m4"])
  })

  test("paging back merges with live updates without losing or repeating a message", () => {
    let history = withState(EMPTY_HISTORY, state(range(5, 10), { all: at(5), spaces: { w1: at(5) } }))
    expect(pageAnchor(history, "w1")?.id).toBe("m5")
    // A poll lands while the page is on its way: m10 is new, m5..m9 come again.
    history = withState(history, state(range(6, 11), { all: at(6), spaces: { w1: at(6) } }))
    history = withPage(history, "w1", { messages: range(2, 5), more: true })
    expect(ids(spaceMessages(history, "w1"))).toEqual(ids(range(2, 11)))
    expect(spaceStart(history, "w1")).toBe(at(2))
    history = withPage(history, "w1", { messages: range(0, 2), more: false })
    expect(ids(spaceMessages(history, "w1"))).toEqual(ids(range(0, 11)))
    expect(spaceStart(history, "w1")).toBeNull()
    expect(pageAnchor(history, "w1")).toBeUndefined()
    // The same page again changes nothing.
    expect(ids(withPage(history, "w1", { messages: range(0, 2), more: false }).messages)).toEqual(ids(range(0, 11)))
  })

  test("a message kept for another reason is not shown above a gap", () => {
    // m1 is the pane's first message; m2..m5 are not loaded.
    const history = withState(EMPTY_HISTORY, state([reply(1), ...range(6, 9)], { all: at(6), spaces: { w1: at(6) } }))
    expect(ids(spaceMessages(history, "w1"))).toEqual(["m6", "m7", "m8"])
    expect(ids(feedMessages(history))).toEqual(["m6", "m7", "m8"])
    expect(history.known.has("m1")).toBe(true)
    expect(isShown(history, "w1", "m1")).toBe(false)
    expect(isShown(history, "w1", "m6")).toBe(true)
    expect(isShown(history, "w2", "m6")).toBe(false)
  })

  test("pages across all spaces fill every space's history too", () => {
    const messages = [reply(0, "w2"), ...range(5, 8), reply(8, "w2")]
    let history = withState(EMPTY_HISTORY, state(messages, { all: at(5), spaces: { w1: at(5), w2: at(8) } }))
    expect(ids(spaceMessages(history, "w2"))).toEqual(["m8"])
    history = withPage(history, null, { messages: [reply(1, "w2"), ...range(2, 5)], more: true })
    expect(ids(feedMessages(history))).toEqual(["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"])
    expect(ids(spaceMessages(history, "w2"))).toEqual(["m1", "m8"])
    expect(pageAnchor(history, "w2")?.id).toBe("m1")
    expect(pageAnchor(history, null)?.id).toBe("m1")
  })

  test("a space with nothing missing has no anchor", () => {
    const history = withState(EMPTY_HISTORY, state(range(0, 3), { all: null, spaces: {} }))
    expect(spaceStart(history, "w1")).toBeNull()
    expect(pageAnchor(history, "w1")).toBeUndefined()
    expect(pageAnchor(history, null)).toBeUndefined()
  })
})

test("a known prompt that was taken in since replaces the old one, and only then", () => {
  const sent: Message = { id: "p1", kind: "prompt", workspaceId: "w1", paneId: "w1:p1", agentName: "writer", agentType: "example", at: at(1), text: "go", queued: true, pickup: true }
  const first = mergeMessages(EMPTY_HISTORY, [sent, reply(2)])
  expect(mergeMessages(first, [{ ...sent }])).toBe(first)
  const next = mergeMessages(first, [{ ...sent, taken: true }])
  expect(next.messages).toEqual([{ ...sent, taken: true }, reply(2)])
  expect(mergeMessages(next, [{ ...sent, taken: true }])).toBe(next)
  // A page loaded before it was taken in does not undo it.
  expect(mergeMessages(next, [sent])).toBe(next)
})

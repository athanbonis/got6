import { describe, expect, test } from "vitest"
import { arrivedAfter, farFromBottom, followsAfterScroll, jumpBehavior, jumpButton, landingFor, nearBottom, newBelowText, NO_NEW_BELOW, onArrived, onScrolled } from "../../web/src/feedScroll.js"
import { leadNewId } from "../../web/src/leadChat.js"

const reply = (id: string) => ({ id, kind: "reply" as const, lead: undefined })
const mine = (id: string) => ({ id, kind: "prompt" as const, lead: undefined })

test("near the bottom means within about 80px", () => {
  expect(nearBottom({ scrollTop: 600, scrollHeight: 1000, clientHeight: 400 })).toBe(true)
  expect(nearBottom({ scrollTop: 530, scrollHeight: 1000, clientHeight: 400 })).toBe(true)
  expect(nearBottom({ scrollTop: 500, scrollHeight: 1000, clientHeight: 400 })).toBe(false)
})

describe("landing on open", () => {
  const messages = ["a", "b", "c", "d"].map((id) => ({ id }))
  test("lands at the latest message when nothing or one thing is unread", () => {
    expect(landingFor(messages, null)).toEqual({ kind: "bottom" })
    expect(landingFor(messages, "d")).toEqual({ kind: "bottom" })
  })
  test("lands at the first unread when several are", () => {
    expect(landingFor(messages, "b")).toEqual({ kind: "message", id: "b" })
  })
  test("an unread marker that is not loaded lands at the bottom", () => {
    expect(landingFor(messages, "zz")).toEqual({ kind: "bottom" })
  })
})

describe("a new message while scrolled up", () => {
  test("near the bottom it follows", () => {
    expect(onArrived(NO_NEW_BELOW, [reply("e")], true)).toEqual({ follow: true, state: NO_NEW_BELOW })
  })
  test("scrolled up it stays put and counts for the pill", () => {
    const first = onArrived(NO_NEW_BELOW, [reply("e")], false)
    expect(first).toEqual({ follow: false, state: { firstId: "e", count: 1 } })
    const more = onArrived(first.state, [reply("f"), reply("g")], false)
    expect(more).toEqual({ follow: false, state: { firstId: "e", count: 3 } })
    expect(newBelowText(1)).toBe("↓ New message")
    expect(newBelowText(3)).toBe("↓ 3 new messages")
  })
  test("the owner's own message always follows", () => {
    expect(onArrived({ firstId: "e", count: 1 }, [mine("f")], false)).toEqual({ follow: true, state: NO_NEW_BELOW })
    // Got6's own line does not pull the owner down.
    expect(onArrived(NO_NEW_BELOW, [{ ...mine("f"), source: "got6" }], false).follow).toBe(false)
  })
  test("reaching the bottom clears the pill; scrolling elsewhere keeps it", () => {
    const state = { firstId: "e", count: 2 }
    expect(onScrolled(state, false)).toBe(state)
    expect(onScrolled(state, true)).toEqual(NO_NEW_BELOW)
  })
  test("only messages after the last newest count as arrived", () => {
    const list = ["a", "b", "c"].map((id) => ({ id }))
    expect(arrivedAfter(list, "a").map((message) => message.id)).toEqual(["b", "c"])
    expect(arrivedAfter(list, "c")).toEqual([])
    expect(arrivedAfter(list, "gone")).toEqual([])
  })
})

test("the Lead chat's unread starts at the lead's first message since Lead was last seen", () => {
  const seen = Date.UTC(2026, 11, 1, 10, 0)
  const messages = [
    { id: "old", kind: "reply" as const, at: "2026-12-01T09:59:00.000Z" },
    { id: "you", kind: "prompt" as const, at: "2026-12-01T10:01:00.000Z" },
    { id: "new", kind: "reply" as const, at: "2026-12-01T10:02:00.000Z" },
  ]
  expect(leadNewId(messages, seen)).toBe("new")
  expect(leadNewId(messages, null)).toBe(null)
  expect(leadNewId(messages, Date.UTC(2026, 11, 1, 11, 0))).toBe(null)
})

test("a picture that loads after the view went to the bottom keeps it following; a scroll up stops it", () => {
  expect(followsAfterScroll(true, 900, 900, false)).toBe(true)
  expect(followsAfterScroll(true, 700, 900, false)).toBe(false)
  expect(followsAfterScroll(false, 950, 900, false)).toBe(false)
  expect(followsAfterScroll(false, 1200, 900, true)).toBe(true)
})

test("the jump button shows only once the view is more than a screen above the bottom", () => {
  const view = (scrollTop: number) => ({ scrollTop, scrollHeight: 3000, clientHeight: 800 })
  expect(farFromBottom(view(2200))).toBe(false)
  expect(farFromBottom(view(1500))).toBe(false)
  expect(farFromBottom(view(1399))).toBe(true)
  expect(farFromBottom(view(0))).toBe(true)
  expect(farFromBottom({ scrollTop: 0, scrollHeight: 0, clientHeight: 0 })).toBe(false)
})

test("the jump button's dot shows only while scrolled up with unseen messages, and clears at the bottom", () => {
  expect(jumpButton(false, 0)).toEqual({ show: false, dot: false })
  expect(jumpButton(true, 0)).toEqual({ show: true, dot: false })
  expect(jumpButton(true, 2)).toEqual({ show: true, dot: true })
  expect(jumpButton(false, 2)).toEqual({ show: false, dot: false })
  const arrived = onArrived(NO_NEW_BELOW, [reply("a")], false).state
  expect(jumpButton(true, arrived.count).dot).toBe(true)
  expect(jumpButton(true, onScrolled(arrived, true).count).dot).toBe(false)
})

test("the jump scrolls smoothly unless motion is reduced", () => {
  expect(jumpBehavior(false)).toBe("smooth")
  expect(jumpBehavior(true)).toBe("auto")
})

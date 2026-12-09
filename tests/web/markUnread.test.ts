import { expect, test } from "vitest"
import { unreadResultFrom } from "../../web/src/api.js"
import { holdAfterMark, holdOnOpen, localSeenAfterUnread, mayMarkSeen, messageUnreadItem, NOTHING_READ, offerSpaceUnread, spaceUnreadItem } from "../../web/src/markUnread.js"
import { readUpdates, seenMap } from "../../web/src/unread.js"

const T1 = "2026-01-01T10:00:00.000Z"
const T2 = "2026-01-01T11:00:00.000Z"

test("the browser's read point follows the server back", () => {
  expect(localSeenAfterUnread(T1)).toBe(T1)
  expect(localSeenAfterUnread(null)).toBe(NOTHING_READ)
})

test("once both moved back, nothing pushes the server forward again", () => {
  const local = (): string => T1
  expect(readUpdates(["w1"], local, { w1: T1 })).toEqual({})
  expect(seenMap(["w1"], local, { w1: T1 }, null).get("w1")).toBe(T1)
})

test("marked unread in the open space: stays unread until it is left and opened again", () => {
  let held = holdAfterMark(null, "w1", "w1")
  expect(mayMarkSeen(held, "w1")).toBe(false)
  // Scrolling, typing or a new message changes nothing about which space is open.
  held = holdOnOpen(held, "w1")
  expect(mayMarkSeen(held, "w1")).toBe(false)
  held = holdOnOpen(held, "w2")
  expect(held).toBeNull()
  held = holdOnOpen(held, "w1")
  expect(mayMarkSeen(held, "w1")).toBe(true)
})

test("marking another space unread holds nothing", () => {
  expect(holdAfterMark(null, "w2", "w1")).toBeNull()
  expect(holdAfterMark("w1", "w2", "w1")).toBe("w1")
  expect(mayMarkSeen(null, "w1")).toBe(true)
  expect(holdOnOpen("w1", null)).toBeNull()
})

test("a space is offered Mark as unread only when nothing in it is unread", () => {
  expect(offerSpaceUnread(false)).toBe(true)
  expect(offerSpaceUnread(true)).toBe(false)
})

test("the server's answer is a time or null; anything else failed", () => {
  expect(unreadResultFrom({ seen: T2 })).toEqual({ ok: true, seen: T2 })
  expect(unreadResultFrom({ seen: null })).toEqual({ ok: true, seen: null })
  for (const body of [null, {}, { seen: "soon" }, { error: "message_missing" }]) expect(unreadResultFrom(body)).toEqual({ ok: false })
})

test("the Mark unread menu items carry an icon like every other item", () => {
  const noop = (): void => undefined
  expect(spaceUnreadItem(noop)).toMatchObject({ label: "Mark as unread", icon: "markUnread" })
  expect(messageUnreadItem(noop)).toMatchObject({ label: "Mark unread from here", icon: "markUnread" })
})

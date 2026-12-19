import { describe, expect, test } from "vitest"
import type { Message, Space } from "../../src/shared/types.js"
import type { Route } from "../../web/src/route.js"
import { activityTarget, trapTarget } from "../../web/src/layout.js"

const spaces: Space[] = [
  { id: "w1", label: "billing", homeFolder: null, homeLabel: null, topic: "", links: [] },
  { id: "w2", label: "search", homeFolder: null, homeLabel: null, topic: "", links: [] },
]

const messages: Message[] = [
  { id: "m1", kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "a", agentType: "example", at: "2026-01-01T10:00:00.000Z", text: "hi", transcriptPath: "" },
]

describe("activityTarget", () => {
  const item = (spaceId: string, messageId: string): Route => ({ view: "activity", item: { spaceId, messageId } })

  test("an opened item names its channel and message, and whether the message is loaded", () => {
    expect(activityTarget(item("w1", "m1"), messages, spaces)).toEqual({ spaceId: "w1", messageId: "m1", loaded: true })
    expect(activityTarget(item("w1", "old"), messages, spaces)).toEqual({ spaceId: "w1", messageId: "old", loaded: false })
  })

  test("an item that does not fit the state falls back to plain Activity", () => {
    expect(activityTarget(item("w2", "m1"), messages, spaces)).toBeNull()
    expect(activityTarget(item("", ""), messages, spaces)).toBeNull()
    expect(activityTarget(item("w1", ""), messages, spaces)).toBeNull()
    expect(activityTarget(item("w9", "old"), messages, spaces)).toBeNull()
  })

  test("nothing is opened without an item or outside Activity", () => {
    expect(activityTarget({ view: "activity" }, messages, spaces)).toBeNull()
    expect(activityTarget({ view: "space", id: "w1" }, messages, spaces)).toBeNull()
  })
})

describe("trapTarget", () => {
  test("Tab wraps from the last control to the first and Shift+Tab the other way", () => {
    expect(trapTarget(3, 2, false)).toBe(0)
    expect(trapTarget(3, 0, true)).toBe(2)
    expect(trapTarget(3, 1, false)).toBeNull()
    expect(trapTarget(3, 1, true)).toBeNull()
  })

  test("focus outside the list goes to its first or last control", () => {
    expect(trapTarget(3, -1, false)).toBe(0)
    expect(trapTarget(3, -1, true)).toBe(2)
    expect(trapTarget(0, -1, false)).toBeNull()
  })
})

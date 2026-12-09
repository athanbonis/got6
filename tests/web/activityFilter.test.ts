import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { emptyFilterText, filterActivity, isActivityFilter, nextFilter, seenUpdatesForAll } from "../../web/src/activityFilter.js"

function reply(id: string, workspaceId: string, at: string): Message {
  return { id, kind: "reply", workspaceId, paneId: `${workspaceId}:p1`, agentName: "a", agentType: "claude", at, text: "Done.", transcriptPath: "" }
}

const items = [reply("3", "w1", "2026-11-25T11:00:00Z"), reply("2", "w2", "2026-11-25T10:00:00Z"), reply("1", "w1", "2026-11-25T09:00:00Z")]
const seen = new Map([["w1", "2026-11-25T10:00:00Z"]])

test("All keeps every row; Unread and Read split by the row's space last-seen time", () => {
  expect(filterActivity(items, "all", seen)).toEqual(items)
  expect(filterActivity(items, "unread", seen).map((item) => item.id)).toEqual(["3", "2"])
  expect(filterActivity(items, "read", seen).map((item) => item.id)).toEqual(["1"])
})

test("the opened row stays listed after its space becomes read", () => {
  expect(filterActivity(items, "unread", seen, "1").map((item) => item.id)).toEqual(["3", "2", "1"])
})

test("each filter has a short empty line", () => {
  expect(emptyFilterText("unread")).toBe("Nothing unread")
  expect(emptyFilterText("read")).toBe("Nothing read yet")
})

test("only known filter names are accepted", () => {
  expect(isActivityFilter("unread")).toBe(true)
  expect(isActivityFilter("Unread")).toBe(false)
  expect(isActivityFilter(null)).toBe(false)
})

test("arrow keys wrap around the filters", () => {
  expect(nextFilter("all", 1)).toBe("unread")
  expect(nextFilter("read", 1)).toBe("all")
  expect(nextFilter("all", -1)).toBe("read")
})

test("mark all read moves each space to its newest message and never back", () => {
  expect(seenUpdatesForAll(items, seen)).toEqual({ w1: "2026-11-25T11:00:00Z", w2: "2026-11-25T10:00:00Z" })
  expect(seenUpdatesForAll([reply("1", "w1", "2026-11-25T09:00:00Z")], seen)).toEqual({})
  expect(seenUpdatesForAll([], seen)).toEqual({})
})

import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { NO_UPDATED, updatedChipsOf } from "../../web/src/updatedPreviews.js"

const base = { id: "r1", workspaceId: "w1", paneId: "p1", agentName: "planner", agentType: "claude", at: "2026-12-21T10:00:00.000Z" }

test("a reply's stored updated list becomes note and page chips, pages keeping query and hash", () => {
  const message: Message = { ...base, kind: "reply", text: "Done.", transcriptPath: "", updated: ["/home/sam/docs/plan.md", "C:\\Work\\a b.html?v=2#top"] }
  const chips = updatedChipsOf(message)
  expect(chips.notes).toEqual(["/home/sam/docs/plan.md"])
  expect(chips.pages.map(({ path, query, hash }) => ({ path, query, hash }))).toEqual([{ path: "C:\\Work\\a b.html", query: "?v=2", hash: "#top" }])
})

test("no list, or a prompt, shows none", () => {
  expect(updatedChipsOf({ ...base, kind: "reply", text: "Done.", transcriptPath: "" })).toBe(NO_UPDATED)
  expect(updatedChipsOf({ ...base, kind: "prompt", text: "Hi", queued: false })).toBe(NO_UPDATED)
})

import { expect, test } from "vitest"
import type { Person } from "../../src/shared/people.js"
import { appendToMemory, checkInvite, HANDOFF_REQUEST, handoffEntry, handoffRequestText, handoffSavedNote, jobIntroText, MAX_PROMPT_MEMORY, memoryForPrompt } from "../../src/server/lead/personJob.js"

const RAE: Person = { id: "p1", name: "Rae", role: "reviewer", avatar: null, spaces: [{ workspaceId: "w1", label: "alpha", access: "read" }], mode: "ask" }

test("an invite is allowed only into a listed space, with that space's access", () => {
  expect(checkInvite(RAE, "w1")).toEqual({ ok: true, access: "read" })
  const refused = checkInvite(RAE, "w2")
  expect(refused.ok).toBe(false)
  if (!refused.ok) expect(refused.reason).toContain("Rae is not allowed in this space")
})

test("the intro carries name, role, read-only and memory", () => {
  const text = jobIntroText(RAE, "## Lessons\nRun the tests first.", true)
  expect(text).toContain("You are Rae")
  expect(text).toContain("Your role: reviewer.")
  expect(text).toContain("read-only")
  expect(text).toContain("Run the tests first.")
  expect(text).toContain("Never merge")
  const plain = jobIntroText({ name: "Sam", role: "" }, "  ", false)
  expect(plain).not.toContain("role")
  expect(plain).not.toContain("read-only")
  expect(plain).toContain("memory is empty")
})

test("a long memory keeps its newest part in the prompt", () => {
  const memory = `FIRST${"x".repeat(MAX_PROMPT_MEMORY)}new`
  const kept = memoryForPrompt(memory)
  expect(kept.startsWith("[older notes left out]")).toBe(true)
  expect(kept.endsWith("new")).toBe(true)
  expect(kept).not.toContain("FIRST")
})

test("a handoff is cut to 15 lines under a dated heading", () => {
  const handoff = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join("\n")
  const entry = handoffEntry(handoff, { date: "2026-11-27", space: "alpha", task: "Review the auth PR\nand more" })
  const lines = entry.split("\n")
  expect(lines[0]).toBe("## 2026-11-27 · alpha · Review the auth PR")
  expect(lines).toHaveLength(16)
  expect(lines[15]).toBe("line 15")
  expect(handoffEntry("done", { date: "d", space: "s", task: null })).toBe("## d · s\ndone")
})

test("entries are appended after the memory with a blank line", () => {
  expect(appendToMemory("", "## a\nx")).toBe("## a\nx\n")
  expect(appendToMemory("# Memory\n\n", "## a\nx")).toBe("# Memory\n\n## a\nx\n")
  expect(handoffSavedNote("Rae", 1)).toContain("(1 line)")
})

test("the handoff ask carries the notebook when there is one", () => {
  expect(handoffRequestText(null)).toBe(HANDOFF_REQUEST)
  expect(handoffRequestText("  ")).toBe(HANDOFF_REQUEST)
  const asked = handoffRequestText("## Goal\nShip it.")
  expect(asked.startsWith(HANDOFF_REQUEST)).toBe(true)
  expect(asked).toContain("lessons first")
  expect(asked.endsWith("## Goal\nShip it.")).toBe(true)
})

import { expect, test } from "vitest"
import { handoverFirstMessage, MAX_NOTEBOOK_LENGTH, NOTEBOOK_ASK, notebookAsk, notebookFromReply, sessionStartedAt, TAKEOVER_LINE } from "../../src/server/handover/handoverText.js"
import type { Message } from "../../src/shared/types.js"

test("the ask names the decisions file when there is one", () => {
  expect(notebookAsk(null)).toBe(NOTEBOOK_ASK)
  expect(notebookAsk("C:/s/DECISIONS.md")).toBe(`${NOTEBOOK_ASK} Check C:/s/DECISIONS.md and keep the decisions that still matter in your notebook's Decisions section.`)
})

test("the first message adds the decisions since the old session after the notebook", () => {
  expect(handoverFirstMessage("Goal: x", "Decisions made")).toBe(`${TAKEOVER_LINE}\n\nYour notebook:\n\nGoal: x\n\nDecisions made`)
  expect(handoverFirstMessage("Goal: x", null)).toBe(handoverFirstMessage("Goal: x"))
})

test("a session started with the prompt before its first reply", () => {
  const base = { paneId: "w1:p1", workspaceId: "w1", agentName: "a", agentType: "claude" }
  const messages = [
    { ...base, id: "1", kind: "prompt", text: "old", at: "2026-12-01T08:00:00.000Z" },
    { ...base, id: "2", kind: "reply", text: "r", transcriptPath: "", sessionId: "s0", at: "2026-12-01T08:01:00.000Z" },
    { ...base, id: "3", kind: "prompt", text: "new", at: "2026-12-01T09:00:00.000Z" },
    { ...base, id: "4", kind: "reply", text: "r", transcriptPath: "", sessionId: "s1", at: "2026-12-01T09:01:00.000Z" },
  ] as Message[]
  expect(sessionStartedAt(messages, "w1:p1", "s1")).toBe(Date.parse("2026-12-01T09:00:00.000Z"))
  expect(sessionStartedAt(messages, "w1:p1", "s9")).toBeNull()
  expect(sessionStartedAt(messages, "w1:p1", null)).toBeNull()
})

test("the ask names every notebook section and wants the notebook only", () => {
  for (const section of ["Goal", "Decisions", "Open questions", "Current state", "Owner preferences", "Links"]) expect(NOTEBOOK_ASK).toContain(section)
  expect(NOTEBOOK_ASK).toContain("Reply with the notebook only")
})

test("a reply becomes the notebook trimmed; an empty one is none", () => {
  expect(notebookFromReply("  ## Goal\nShip it.\n\n")).toBe("## Goal\nShip it.")
  expect(notebookFromReply(" \n\t ")).toBeNull()
  expect(notebookFromReply("")).toBeNull()
  expect(notebookFromReply("```markdown\n```")).toBeNull()
  expect(notebookFromReply("```md\n## Goal\nShip it.\n```")).toBe("## Goal\nShip it.")
})

test("a reply over the cap is cut, and says so", () => {
  const long = "x".repeat(MAX_NOTEBOOK_LENGTH + 500)
  const notebook = notebookFromReply(long)
  expect(notebook?.length).toBeLessThanOrEqual(MAX_NOTEBOOK_LENGTH)
  expect(notebook?.endsWith("[cut to fit]")).toBe(true)
})

test("the first message carries the takeover line and the notebook", () => {
  const text = handoverFirstMessage("## Goal\nShip it.")
  expect(text.startsWith(TAKEOVER_LINE)).toBe(true)
  expect(text).toContain("## Goal\nShip it.")
  expect(handoverFirstMessage("  ")).toContain("Your notebook is empty")
})

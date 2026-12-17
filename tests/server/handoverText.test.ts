import { expect, test } from "vitest"
import { handoverFirstMessage, NOTEBOOK_ASK, notebookAsk, notebookFromReply, sessionStartedAt, TAKEOVER_LINE } from "../../src/server/handover/handoverText.js"
import { MAX_NOTEBOOK_LENGTH, NOTEBOOK_AIM } from "../../src/shared/notebook.js"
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
  expect(NOTEBOOK_ASK).toContain(`about ${NOTEBOOK_AIM} characters`)
  expect(NOTEBOOK_ASK).toContain(`Over ${MAX_NOTEBOOK_LENGTH} characters it is cut`)
  // The replies seen ran up to 7% over what was asked.
  expect(NOTEBOOK_AIM * 1.1).toBeLessThan(MAX_NOTEBOOK_LENGTH)
})

test("a reply becomes the notebook trimmed; an empty one is none", () => {
  expect(notebookFromReply("  ## Goal\nShip it.\n\n")).toEqual({ text: "## Goal\nShip it.", cut: false, odd: false })
  expect(notebookFromReply(" \n\t ")).toBeNull()
  expect(notebookFromReply("")).toBeNull()
  expect(notebookFromReply("```markdown\n```")).toBeNull()
  expect(notebookFromReply("```md\n## Goal\nShip it.\n```")).toEqual({ text: "## Goal\nShip it.", cut: false, odd: false })
})

test("a reply over the cap is cut, and says so", () => {
  const long = "x".repeat(MAX_NOTEBOOK_LENGTH + 500)
  const notebook = notebookFromReply(long)
  expect(notebook).toMatchObject({ cut: true, odd: true })
  expect(notebook?.text.length).toBeLessThanOrEqual(MAX_NOTEBOOK_LENGTH)
  expect(notebook?.text.endsWith("[cut to fit]")).toBe(true)
})

test("the first message carries the takeover line and the notebook", () => {
  const text = handoverFirstMessage("## Goal\nShip it.")
  expect(text.startsWith(TAKEOVER_LINE)).toBe(true)
  expect(text).toContain("## Goal\nShip it.")
  expect(handoverFirstMessage("  ")).toContain("Your notebook is empty")
})

test("the lead's start rule comes last in the first message", () => {
  expect(handoverFirstMessage("Goal: x", "Decisions made", "Start quietly.").endsWith("Decisions made\n\nStart quietly.")).toBe(true)
})

test("the lead's status at restart goes after the notebook and decisions, before the restart rule", () => {
  expect(handoverFirstMessage("Goal: x", "Decisions made", "Rule", "Status")).toBe(`${TAKEOVER_LINE}\n\nYour notebook:\n\nGoal: x\n\nDecisions made\n\nStatus\n\nRule`)
  expect(handoverFirstMessage("Goal: x", null, "Rule", null)).toBe(handoverFirstMessage("Goal: x", null, "Rule"))
})

import { expect, test } from "vitest"
import { checkAskReviewInput, checkSendTaskInput, createSendLimiter, finishedText, leadTaskText, MAX_REVIEW_NOTE, MAX_REVIEW_REPORT, MAX_TASK_TEXT, reviewText, SENDS_PER_AGENT, SENDS_PER_LEAD, sentLine } from "../../src/server/lead/leadTasks.js"

test("send_task input: an agent and 1 to 4000 characters of text, hidden characters dropped", () => {
  expect(checkSendTaskInput({ agent: "w1:p1", text: "  Run the tests.\u202E\n\nThen reply.  " })).toEqual({ ok: true, input: { agent: "w1:p1", space: null, text: "Run the tests.\n\nThen reply." } })
  expect(checkSendTaskInput({ agent: "alpha", space: "api", text: "Go." })).toMatchObject({ ok: true, input: { space: "api" } })
  expect(checkSendTaskInput({ agent: "", text: "x" })).toMatchObject({ ok: false })
  expect(checkSendTaskInput({ agent: "a", text: " \u200B " })).toMatchObject({ ok: false })
  expect(checkSendTaskInput({ agent: "a", text: "x".repeat(MAX_TASK_TEXT + 1) })).toMatchObject({ ok: false, error: expect.stringContaining(String(MAX_TASK_TEXT)) })
  expect(checkSendTaskInput({ agent: "a", text: "x".repeat(MAX_TASK_TEXT) }).ok).toBe(true)
  expect(checkSendTaskInput("nope")).toMatchObject({ ok: false })
})

test("ask_review input: a reviewer, what to review (an agent or a PR) and an optional short note", () => {
  expect(checkAskReviewInput({ agent: "rev", about: "#12", note: "Focus on auth." })).toEqual({ ok: true, input: { agent: "rev", space: null, about: { pr: "#12" }, note: "Focus on auth.", goal: "", authorReport: "" } })
  expect(checkAskReviewInput({ agent: "rev", about: "https://github.com/acme/api/pull/7" })).toMatchObject({ ok: true, input: { about: { pr: "https://github.com/acme/api/pull/7" }, note: "" } })
  expect(checkAskReviewInput({ agent: "rev", about: "alpha" })).toMatchObject({ ok: true, input: { about: { agent: "alpha" } } })
  expect(checkAskReviewInput({ agent: "rev", about: "" })).toMatchObject({ ok: false })
  expect(checkAskReviewInput({ agent: "rev", about: "#1", note: "x".repeat(MAX_REVIEW_NOTE + 1) })).toMatchObject({ ok: false })
  expect(checkAskReviewInput({ agent: "rev", about: "https://evil.example/pull/1" })).toMatchObject({ ok: true, input: { about: { agent: "https://evil.example/pull/1" } } })
  expect(checkAskReviewInput({ agent: "rev", about: "#1", goal: " Refunds split. ", author_report: "All green." })).toMatchObject({ ok: true, input: { goal: "Refunds split.", authorReport: "All green." } })
  expect(checkAskReviewInput({ agent: "rev", about: "#1", goal: "x".repeat(MAX_REVIEW_NOTE + 1) })).toMatchObject({ ok: false })
  expect(checkAskReviewInput({ agent: "rev", about: "#1", author_report: "x".repeat(MAX_REVIEW_REPORT + 1) })).toMatchObject({ ok: false })
  expect(checkAskReviewInput({ agent: "rev", about: "#1", author_report: 3 })).toMatchObject({ ok: false })
})

test("the review request names what to review, says read-only and asks for a short verdict", () => {
  const pr = reviewText({ pr: "#12" }, { note: "Focus on auth.", goal: "", authorReport: "" })
  expect(pr).toContain("Please review PR #12.")
  expect(pr).toContain("Focus on auth.")
  expect(pr).toContain("Don't change files")
  const work = reviewText({ agent: "alpha", space: "api", folder: "C:/Got6/acme/api/.claude/worktrees/alpha" }, { note: "", goal: "", authorReport: "" })
  expect(work).toContain("Please review the work of alpha in api, in C:/Got6/acme/api/.claude/worktrees/alpha.")
  expect(work).not.toContain("\n\n\n")
})

test("a review is blind by default: goal and diff, no author report", () => {
  const pr = reviewText({ pr: "#12" }, { note: "", goal: "", authorReport: "" })
  expect(pr).toContain("No goal was given: take it from the PR title and description, and say in one line what you took it to be.")
  expect(pr).toContain("You don't get the author's report")
  expect(pr).not.toContain("Author's report:")
  const work = reviewText({ agent: "alpha", space: "api", folder: "/w/alpha" }, { note: "", goal: "Split refunds.", authorReport: "" })
  expect(work).toContain("Goal: Split refunds.")
  expect(work).toContain("its diff against its base branch")
  expect(work).not.toContain("No goal was given")
  expect(reviewText({ agent: "alpha", space: "api", folder: "/w/alpha" }, { note: "", goal: "", authorReport: "" })).toContain("take it from the branch's commits")
})

test("the author's report goes only when passed, after the reviewer's own check", () => {
  const text = reviewText({ pr: "#12" }, { note: "", goal: "Split refunds.", authorReport: "Done, tests green." })
  expect(text).toContain("Check it on your own first")
  expect(text).not.toContain("You don't get the author's report")
  expect(text.endsWith("Author's report:\nDone, tests green.")).toBe(true)
  expect(text.indexOf("Check it on your own first")).toBeLessThan(text.indexOf("Author's report:"))
})

test("a task is marked as from the lead, in the text the agent and the chat both get", () => {
  expect(leadTaskText("Got6", "Run the tests.")).toBe("Got6 (lead): Run the tests.")
  expect(sentLine("alpha", "api", "Run the tests.\nThen more.")).toBe('Sent to alpha in api: "Run the tests."')
  expect(sentLine("alpha", "api", "x".repeat(200))).toMatch(/^Sent to alpha in api: "x{99}…"$/)
})

test("sends are limited per agent and per lead in a sliding 10 minutes", () => {
  let now = 0
  const limiter = createSendLimiter(() => now)
  for (let index = 0; index < SENDS_PER_AGENT; index++) {
    expect(limiter.check("w1:p1")).toEqual({ ok: true })
    limiter.record("w1:p1")
  }
  expect(limiter.check("w1:p1")).toMatchObject({ ok: false, error: expect.stringContaining(`${SENDS_PER_AGENT} sends to this agent`) })
  expect(limiter.check("w1:p2")).toEqual({ ok: true })
  now = 10 * 60_000 + 1
  expect(limiter.check("w1:p1")).toEqual({ ok: true })
  for (let index = 0; index < SENDS_PER_LEAD; index++) limiter.record(`w2:p${index}`)
  expect(limiter.check("w3:p1")).toMatchObject({ ok: false, runaway: true, error: expect.stringContaining(`${SENDS_PER_LEAD} sends`) })
  limiter.reset()
  expect(limiter.check("w3:p1")).toEqual({ ok: true })
})

test("follow_up must be true or false", () => {
  expect(checkSendTaskInput({ agent: "alpha", text: "Go.", follow_up: true })).toMatchObject({ ok: true, input: { followUp: true } })
  expect(checkSendTaskInput({ agent: "alpha", text: "Go.", follow_up: "yes" })).toEqual({ ok: false, error: "follow_up: true or false." })
  expect(finishedText("alpha")).toBe("alpha finished its task; start a fresh agent for new work, or pass follow_up: true for a follow-up.")
})

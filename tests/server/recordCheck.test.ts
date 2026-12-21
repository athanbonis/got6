import { expect, test } from "vitest"
import { checkedFooter, failedCheck, isRecordCheck, mergeChecks } from "../../src/shared/recordCheck.js"
import { recordQuestion } from "../../src/shared/recordQuestion.js"
import { isMessage } from "../../src/shared/guards.js"

test("questions about facts match and give the words to look for", () => {
  expect(recordQuestion("didn't we decide where provider keys go?")).toBe("provider keys")
  expect(recordQuestion("Is the dark theme shipped?")).toContain("dark")
  expect(recordQuestion("how does the handover work?")).toBe("handover work")
  expect(recordQuestion("what did we decide about the footer")).toBe("footer")
  expect(recordQuestion("Did we merge the Codex change?")).toContain("codex")
})

test("other messages do not match", () => {
  for (const text of ["", "fix the footer", "start an agent in Plans", "thanks!", "merge it", "what do you think?", "x".repeat(700)]) expect(recordQuestion(text)).toBeNull()
  expect(recordQuestion("did we?")).toBeNull()
})

test("at most five words, no repeats", () => {
  const words = recordQuestion("did we ever discuss alpha beta gamma delta epsilon zeta alpha")
  expect(words?.split(" ")).toEqual(["discuss", "alpha", "beta", "gamma", "delta"])
})

test("footer: what was checked, nothing found, or not checked", () => {
  expect(checkedFooter({ searched: ["decisions", "notes", "v0.16.0"], found: true, failed: false })).toBe("checked: decisions, notes, v0.16.0")
  expect(checkedFooter({ searched: ["decisions", "notes"], found: false, failed: false })).toBe("checked: decisions, notes — nothing found")
  expect(checkedFooter(failedCheck())).toBe("not checked")
  expect(checkedFooter({ searched: [], found: false, failed: false })).toBe("not checked")
})

test("merging a turn's checks: union, found if any, failed only when none worked", () => {
  expect(mergeChecks([])).toBeNull()
  expect(mergeChecks([failedCheck()])).toEqual(failedCheck())
  const merged = mergeChecks([failedCheck(), { searched: ["decisions"], found: false, failed: false }, { searched: ["decisions", "v1.0.0"], found: true, failed: false }])
  expect(merged).toEqual({ searched: ["decisions", "v1.0.0"], found: true, failed: false })
})

test("a stored reply with a check is valid; a bad check is not", () => {
  const reply = { kind: "reply", id: "r1", workspaceId: "w", paneId: "p", agentName: "a", agentType: "claude", at: "2026-12-20T10:00:00.000Z", text: "hi", transcriptPath: "" }
  expect(isMessage({ ...reply, checked: { searched: ["decisions"], found: true, failed: false } })).toBe(true)
  expect(isMessage({ ...reply, checked: { searched: "decisions" } })).toBe(false)
  expect(isRecordCheck({ searched: [], found: false, failed: true })).toBe(true)
})

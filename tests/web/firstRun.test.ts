import { expect, test } from "vitest"
import { setupCheck } from "../../src/shared/firstRun.js"
import { problemNote, hooksText, hooksViewFrom, isCheck, isCheckList, isSetupView, leaveAction, shownSteps } from "../../web/src/firstRun.js"

test("server bodies are checked before use", () => {
  expect(isSetupView({ show: true, progress: { steps: { checks: "done" }, finished: false } })).toBe(true)
  expect(isSetupView({ show: "yes", progress: {} })).toBe(false)
  expect(isCheckList({ checks: [setupCheck("git", "ready", "git found.")] })).toBe(true)
  expect(isCheckList({ checks: [{ ...setupCheck("git", "ready", ""), id: "svn" }] })).toBe(false)
})

test("the clean-up step reads the server's view and says it plainly", () => {
  expect(hooksText("clean")).toContain("Nothing left")
  expect(hooksText("found")).toContain("do no harm")
  expect(hooksViewFrom({ state: "found", items: ["Stop hook", 5] })).toEqual({ state: "found", items: ["Stop hook"] })
  expect(hooksViewFrom({ state: "clean" })).toEqual({ state: "clean", items: [] })
  expect(hooksViewFrom({ state: "set_up", items: [] })).toBeNull()
  expect(hooksViewFrom(null)).toBeNull()
})

test("one check's answer is read only when every part fits", () => {
  expect(isCheck(setupCheck("gh", "missing", "gh not found."))).toBe(true)
  expect(isCheck(setupCheck("claude", "ready", "", { account: { name: "a@example.com", plan: null } }))).toBe(true)
  expect(isCheck({ ...setupCheck("gh", "ready", ""), state: "great" })).toBe(false)
  expect(isCheck({ ...setupCheck("gh", "ready", ""), account: { name: 5, plan: null } })).toBe(false)
  expect(isCheck({ ...setupCheck("git", "ready", ""), id: "other" })).toBe(false)
})

test("clean-up shows only with old entries found", () => {
  expect(shownSteps({ hooks: "found" })).toEqual(["checks", "projects", "you", "look", "extras", "hooks"])
  expect(shownSteps({ hooks: "clean" })).toEqual(["checks", "projects", "you", "look", "extras"])
  expect(shownSteps({ hooks: "unknown" })).toEqual(["checks", "projects", "you", "look", "extras"])
})

test("an update shows only the new steps, still skipping the ones that do not apply", () => {
  expect(shownSteps({ hooks: "found", only: ["look", "extras"] })).toEqual(["look", "extras"])
  expect(shownSteps({ hooks: "clean", only: ["hooks", "look"] })).toEqual(["look"])
  expect(shownSteps({ hooks: "clean", only: null })).toEqual(["checks", "projects", "you", "look", "extras"])
})

test("a quiet check after Skip setup gives one short note: no working agent, or a tool Got6 needs", () => {
  const ok = (id: "claude" | "gh" | "git") => setupCheck(id, "ready", "")
  const bad = (id: "claude" | "gh" | "git" | "agy" | "codex") => setupCheck(id, id === "agy" || id === "codex" ? "sign-in" : "missing", "")
  // One agent that works is enough: no agent is named for being missing.
  expect(problemNote([bad("claude"), ok("gh"), ok("git"), bad("agy"), bad("codex")], true)).toBeNull()
  expect(problemNote([ok("gh"), bad("git")], true)).toBe("git is missing, so some features are off. Setup has the details.")
  expect(problemNote([ok("gh"), ok("git")], false)).toBe("None of your agents works yet, so some features are off. Setup has the details.")
  expect(problemNote([bad("git")], false)).toBe("None of your agents works yet and git is missing, so some features are off. Setup has the details.")
  // Not known is not a problem.
  expect(problemNote([], null)).toBeNull()
  // The GitHub CLI is optional: never named here, in any state.
  for (const state of ["missing", "sign-in", "no-answer", "failed"] as const) expect(problemNote([setupCheck("gh", state, ""), ok("git")], true)).toBeNull()
  // Only a tool really not found is "missing"; one that can't run says so, and one that did not answer says nothing.
  expect(problemNote([setupCheck("git", "failed", "")], true)).toBe("git can't run, so some features are off. Setup has the details.")
  expect(problemNote([setupCheck("git", "no-answer", "")], true)).toBeNull()
})

test("leaving a desk not set up yet skips every step shown, so Setup stays closed", () => {
  const steps = shownSteps({ hooks: "clean" })
  expect(leaveAction({ only: null, progress: { steps: { checks: "done" }, finished: false }, steps, settled: false })).toEqual({ save: "all", steps })
})

test("leaving a dialog that opened by itself for new steps skips only those still open", () => {
  const progress = { steps: { checks: "done" }, finished: true, version: 2 } as const
  expect(leaveAction({ only: ["projects"], progress, steps: ["projects"], settled: false })).toEqual({ save: "new", steps: ["projects"] })
  expect(leaveAction({ only: ["projects", "look"], progress: { ...progress, steps: { look: "done" } }, steps: ["projects", "look"], settled: false })).toEqual({ save: "new", steps: ["projects"] })
})

test("leaving saves nothing when opened by hand on a finished desk, not loaded yet, or already finished here", () => {
  const progress = { steps: {}, finished: true, version: 3 } as const
  const steps = shownSteps({ hooks: "clean" })
  expect(leaveAction({ only: null, progress, steps, settled: false })).toEqual({ save: "nothing" })
  expect(leaveAction({ only: [], progress, steps, settled: false })).toEqual({ save: "nothing" })
  expect(leaveAction({ only: null, progress: null, steps, settled: false })).toEqual({ save: "nothing" })
  expect(leaveAction({ only: null, progress: { steps: {}, finished: false }, steps, settled: true })).toEqual({ save: "nothing" })
  expect(leaveAction({ only: ["projects"], progress: { ...progress, steps: { projects: "done" } }, steps, settled: false })).toEqual({ save: "nothing" })
})

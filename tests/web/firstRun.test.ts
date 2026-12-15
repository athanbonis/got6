import { expect, test } from "vitest"
import { setupCheck } from "../../src/shared/firstRun.js"
import { anyPending, problemNote, checkRow, currentStep, hooksText, hooksViewFrom, isCheck, isCheckList, isSetupView, shownSteps, stepAfter, stepBefore, stepLabel, stepsSkippedOnClose } from "../../web/src/firstRun.js"

test("server bodies are checked before use", () => {
  expect(isSetupView({ show: true, progress: { steps: { checks: "done" }, finished: false } })).toBe(true)
  expect(isSetupView({ show: "yes", progress: {} })).toBe(false)
  expect(isCheckList({ checks: [setupCheck("git", "ready", "git found.")] })).toBe(true)
  expect(isCheckList({ checks: [{ ...setupCheck("git", "ready", ""), id: "svn" }] })).toBe(false)
})

test("step labels count the steps", () => {
  expect(stepLabel("checks")).toBe("Step 1 of 6: Checks")
  expect(stepLabel("extras", shownSteps({ hooks: "clean" }))).toBe("Step 5 of 5: Extras")
})

test("the clean-up step reads the server's view and says it plainly", () => {
  expect(hooksText("clean")).toContain("Nothing to clean up")
  expect(hooksText("found")).toContain("no longer needs them")
  expect(hooksViewFrom({ state: "found", items: ["Stop hook", 5] })).toEqual({ state: "found", items: ["Stop hook"] })
  expect(hooksViewFrom({ state: "clean" })).toEqual({ state: "clean", items: [] })
  expect(hooksViewFrom({ state: "set_up", items: [] })).toBeNull()
  expect(hooksViewFrom(null)).toBeNull()
})

test("each check row says what it is while it runs, then its answer", () => {
  expect(checkRow("gh", "pending")).toEqual({ status: "pending", text: "GitHub CLI: checking…" })
  expect(checkRow("claude", "failed")).toEqual({ status: "missing", text: "Claude Code: could not check." })
  expect(checkRow("git", setupCheck("git", "ready", "git found."))).toEqual({ status: "ok", text: "git found." })
  expect(checkRow("claude", setupCheck("claude", "missing", "claude not found on PATH.", { fix: "Install it." }))).toEqual({ status: "missing", text: "claude not found on PATH." })
  const done = setupCheck("git", "ready", "")
  expect(anyPending({ claude: "failed", gh: done, git: done, agy: done, codex: done })).toBe(false)
  expect(anyPending({ claude: "pending", gh: done, git: done, agy: done, codex: done })).toBe(true)
  expect(isCheck(setupCheck("gh", "missing", "gh not found."))).toBe(true)
  expect(isCheck(setupCheck("claude", "ready", "", { account: { name: "a@example.com", plan: null } }))).toBe(true)
  expect(isCheck({ ...setupCheck("gh", "ready", ""), state: "great" })).toBe(false)
  expect(isCheck({ ...setupCheck("gh", "ready", ""), account: { name: 5, plan: null } })).toBe(false)
  expect(isCheck({ ...setupCheck("git", "ready", ""), id: "other" })).toBe(false)
})

test("the step shown is the first one not done, or the one picked", () => {
  const fresh = { steps: {}, finished: false }
  expect(currentStep({ progress: null, chosen: null })).toBe("wait")
  expect(currentStep({ progress: fresh, chosen: null })).toBe("checks")
  expect(currentStep({ progress: { steps: { checks: "done" } as const, finished: false }, chosen: null })).toBe("projects")
  expect(currentStep({ progress: { steps: { checks: "done", projects: "skipped" } as const, finished: false }, chosen: null })).toBe("you")
  expect(currentStep({ progress: fresh, chosen: "done" })).toBe("done")
  expect(currentStep({ progress: { steps: {}, finished: true }, chosen: null })).toBe("checks")
  // A hidden step is never the one shown.
  const shown = shownSteps({ hooks: "clean" })
  expect(currentStep({ progress: { steps: { checks: "done", projects: "done", you: "done", look: "skipped" } as const, finished: false }, chosen: null, shown })).toBe("extras")
  expect(currentStep({ progress: { steps: { checks: "done", projects: "done", you: "done", look: "done", extras: "done" } as const, finished: false }, chosen: null, shown })).toBe("done")
})

test("clean-up shows only with old entries found", () => {
  expect(shownSteps({ hooks: "found" })).toEqual(["checks", "projects", "you", "look", "extras", "hooks"])
  expect(shownSteps({ hooks: "clean" })).toEqual(["checks", "projects", "you", "look", "extras"])
  expect(shownSteps({ hooks: "unknown" })).toEqual(["checks", "projects", "you", "look", "extras"])
})

test("the next and the previous step come from the steps shown", () => {
  const shown = shownSteps({ hooks: "found" })
  expect(stepAfter("extras", shown)).toBe("hooks")
  expect(stepAfter("hooks", shown)).toBe("done")
  expect(stepAfter("extras", shownSteps({ hooks: "clean" }))).toBe("done")
  // A step that is no longer shown moves on to the next one that is, or to done.
  expect(stepAfter("hooks", shownSteps({ hooks: "clean" }))).toBe("done")
  expect(stepBefore("checks", shown)).toBeNull()
  expect(stepBefore("look", shown)).toBe("you")
  expect(stepBefore("hooks", shown)).toBe("extras")
})

test("an update shows only the new steps, still skipping the ones that do not apply", () => {
  expect(shownSteps({ hooks: "found", only: ["look", "extras"] })).toEqual(["look", "extras"])
  expect(shownSteps({ hooks: "clean", only: ["hooks", "look"] })).toEqual(["look"])
  expect(shownSteps({ hooks: "clean", only: null })).toEqual(["checks", "projects", "you", "look", "extras"])
})

test("a quiet check after Skip setup gives one short note, only for the tools Got6 needs", () => {
  const ok = (id: "claude" | "gh" | "git" | "agy" | "codex") => setupCheck(id, "ready", "")
  const bad = (id: "claude" | "gh" | "git" | "agy" | "codex") => setupCheck(id, id === "agy" || id === "codex" ? "sign-in" : "missing", "")
  expect(problemNote([ok("claude"), ok("gh"), ok("git"), bad("agy"), bad("codex")])).toBeNull()
  expect(problemNote([bad("gh"), ok("claude")])).toBe("GitHub CLI is missing, so some features are off. Setup has the details.")
  expect(problemNote([bad("claude"), bad("git")])).toBe("Claude Code and git are missing, so some features are off. Setup has the details.")
  expect(problemNote([])).toBeNull()
})

test("an auto-opened dialog for new steps skips the ones still open when it closes unfinished", () => {
  const progress = { steps: { checks: "done" }, finished: true, version: 2 } as const
  expect(stepsSkippedOnClose({ auto: true, only: ["projects"], progress, settled: false })).toEqual(["projects"])
  expect(stepsSkippedOnClose({ auto: true, only: ["projects", "look"], progress: { ...progress, steps: { look: "done" } }, settled: false })).toEqual(["projects"])
})

test("nothing is saved on close when opened by hand, not loaded yet, already finished or skipped, or not a finished desk", () => {
  const progress = { steps: {}, finished: true, version: 2 } as const
  expect(stepsSkippedOnClose({ auto: false, only: ["projects"], progress, settled: false })).toBeNull()
  expect(stepsSkippedOnClose({ auto: true, only: null, progress, settled: false })).toBeNull()
  expect(stepsSkippedOnClose({ auto: true, only: ["projects"], progress: null, settled: false })).toBeNull()
  expect(stepsSkippedOnClose({ auto: true, only: ["projects"], progress, settled: true })).toBeNull()
  expect(stepsSkippedOnClose({ auto: true, only: [], progress, settled: false })).toBeNull()
  expect(stepsSkippedOnClose({ auto: true, only: ["projects"], progress: { steps: {}, finished: false }, settled: false })).toBeNull()
  expect(stepsSkippedOnClose({ auto: true, only: ["projects"], progress: { ...progress, steps: { projects: "done" } }, settled: false })).toBeNull()
})

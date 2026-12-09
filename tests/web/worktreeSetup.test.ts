import { expect, test } from "vitest"
import { commandProblem, isSetupView, setupSaveErrorFrom, setupSaveText, toggledFiles } from "../../web/src/worktreeSetup.js"

test("reads the setup view only when it is whole", () => {
  expect(isSetupView({ available: true, files: [], command: "", candidates: [".env"], otherLines: [] })).toBe(true)
  expect(isSetupView({ available: true, files: [1], command: "", candidates: [], otherLines: [] })).toBe(false)
  expect(isSetupView(null)).toBe(false)
})

test("save errors map to plain text", () => {
  expect(setupSaveErrorFrom(400, { error: "bad_file", index: 0 })).toBe("bad_file")
  expect(setupSaveErrorFrom(409, {})).toBe("busy")
  expect(setupSaveErrorFrom(500, { error: "save_failed" })).toBe("failed")
  expect(setupSaveText("no_repo")).toContain("git repository")
})

test("a command with a line break is flagged", () => {
  expect(commandProblem("pnpm install")).toBeNull()
  expect(commandProblem("a\nb")).not.toBeNull()
})

test("ticking keeps the shown order", () => {
  expect(toggledFiles([".env", ".npmrc", "apps/a/.env"], ["apps/a/.env"], ".env")).toEqual([".env", "apps/a/.env"])
  expect(toggledFiles([".env", ".npmrc"], [".env", ".npmrc"], ".env")).toEqual([".npmrc"])
})

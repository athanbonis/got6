import { expect, test } from "vitest"
import { checkSetupCommand, checkSetupPath, checkWorktreeSetup, MAX_SETUP_COMMAND, MAX_SETUP_FILES } from "../../src/shared/worktreeSetup.js"

test("a setup path is a plain relative path inside the home", () => {
  expect(checkSetupPath(".env")).toBe(".env")
  expect(checkSetupPath("apps/web/.env.local")).toBe("apps/web/.env.local")
  for (const bad of ["", "/etc/passwd", "C:/x", "c:x", "../.env", "a/../b", "./.env", "a//b", "a/", ".git/config", ".GIT/x", "a\\b", "*.env", "!x", "#x", "a?b", "a[b]", " a", "a ", "a\nb", "a.", "x:y"]) {
    expect(checkSetupPath(bad), bad).toBeNull()
  }
  expect(checkSetupPath("a".repeat(201))).toBeNull()
})

test("a setup command is one line, trimmed and short", () => {
  expect(checkSetupCommand("  pnpm install && pnpm build  ")).toBe("pnpm install && pnpm build")
  expect(checkSetupCommand("")).toBe("")
  expect(checkSetupCommand("a\nb")).toBeNull()
  expect(checkSetupCommand("a\rb")).toBeNull()
  expect(checkSetupCommand("x".repeat(MAX_SETUP_COMMAND + 1))).toBeNull()
})

test("the setup body is checked whole, duplicates dropped", () => {
  expect(checkWorktreeSetup({ files: [".env", ".env"], command: "pnpm i" })).toEqual({ ok: true, setup: { files: [".env"], command: "pnpm i" } })
  expect(checkWorktreeSetup({ files: [".env", "../x"], command: "" })).toEqual({ ok: false, error: "bad_file", index: 1 })
  expect(checkWorktreeSetup({ files: [3], command: "" })).toEqual({ ok: false, error: "bad_file", index: 0 })
  expect(checkWorktreeSetup({ files: [], command: "a\nb" })).toEqual({ ok: false, error: "bad_command" })
  expect(checkWorktreeSetup({ files: Array.from({ length: MAX_SETUP_FILES + 1 }, (_, i) => `.e${i}`), command: "" })).toEqual({ ok: false, error: "too_many_files" })
  expect(checkWorktreeSetup(null)).toEqual({ ok: false, error: "bad_body" })
  expect(checkWorktreeSetup({ files: [] })).toEqual({ ok: false, error: "bad_body" })
})

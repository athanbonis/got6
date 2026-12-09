import { expect, test } from "vitest"
import { checkAgentName, isBranchSafeName } from "../../src/shared/agentName.js"

test("a valid name is trimmed and accepted", () => {
  expect(checkAgentName("  fix-tests_2.b  ", [])).toEqual({ ok: true, name: "fix-tests_2.b" })
  expect(checkAgentName("x".repeat(40), [])).toEqual({ ok: true, name: "x".repeat(40) })
})

test("empty, too long, a leading dash or other characters are bad names", () => {
  for (const name of [".", "..", "_x", ".x", "", "   ", "x".repeat(41), "-x", "a b", "naïve", "a/b", "a@b", "a\nb"]) {
    expect(checkAgentName(name, [])).toEqual({ ok: false, error: "bad_name" })
  }
})

test("isBranchSafeName rejects .., a trailing dot and a trailing .lock", () => {
  for (const name of ["a..b", "fix.", "fix.lock", "FIX.LOCK"]) expect(isBranchSafeName(name)).toBe(false)
  for (const name of ["fix", "fix.2", "lock", "a.lockx", "fix-lock", "a.b.c"]) expect(isBranchSafeName(name)).toBe(true)
})

test("a live name in the space is taken, ignoring case", () => {
  expect(checkAgentName("Alpha", ["alpha"])).toEqual({ ok: false, error: "name_taken" })
  expect(checkAgentName("alpha-2", ["alpha"])).toEqual({ ok: true, name: "alpha-2" })
})

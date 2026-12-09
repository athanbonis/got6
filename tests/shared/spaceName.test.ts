import { expect, test } from "vitest"
import { checkSpaceName } from "../../src/shared/spaceName.js"

test("a valid space name is trimmed and accepted, spaces inside allowed", () => {
  expect(checkSpaceName("  my garden 2.b_c-d  ", [])).toEqual({ ok: true, name: "my garden 2.b_c-d" })
  expect(checkSpaceName("x".repeat(40), [])).toEqual({ ok: true, name: "x".repeat(40) })
})

test("empty, too long, a bad first character or other characters are bad names", () => {
  for (const name of ["", "   ", "x".repeat(41), "-x", ".x", "_x", " ", "a/b", "a@b", "naïve", "a\tb", "a\nb", "#x"]) {
    expect(checkSpaceName(name, [])).toEqual({ ok: false, error: "bad_name" })
  }
})

test("a name equal to an existing label, ignoring case and outer spaces, is taken", () => {
  expect(checkSpaceName(" Garden ", ["garden"])).toEqual({ ok: false, error: "name_taken" })
  expect(checkSpaceName("garden 2", ["garden"])).toEqual({ ok: true, name: "garden 2" })
})

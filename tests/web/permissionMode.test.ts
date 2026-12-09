import { expect, test } from "vitest"
import { isPermissionModeView, PERMISSION_MODE_OPTIONS } from "../../web/src/permissionMode.js"

test("reads the view only when it is whole", () => {
  expect(isPermissionModeView({ mode: "auto" })).toBe(true)
  expect(isPermissionModeView({ mode: "bypassPermissions" })).toBe(false)
  expect(isPermissionModeView({})).toBe(false)
  expect(isPermissionModeView(null)).toBe(false)
})

test("every mode has one option, auto first", () => {
  expect(PERMISSION_MODE_OPTIONS.map((option) => option.mode)).toEqual(["auto", "ask", "edits"])
})

import { expect, test } from "vitest"
import { checkPermissionModeBody, DEFAULT_PERMISSION_MODE, isPermissionMode, stricterMode } from "../../src/shared/permissionMode.js"

test("auto is the default; only the known modes pass", () => {
  expect(DEFAULT_PERMISSION_MODE).toBe("auto")
  for (const mode of ["auto", "ask", "edits"]) expect(isPermissionMode(mode)).toBe(true)
  for (const mode of ["", "default", "bypassPermissions", "AUTO", null, 1]) expect(isPermissionMode(mode)).toBe(false)
})

test("a save body is one known mode", () => {
  expect(checkPermissionModeBody({ mode: "ask" })).toBe("ask")
  expect(checkPermissionModeBody({ mode: "bypassPermissions" })).toBeNull()
  expect(checkPermissionModeBody({})).toBeNull()
  expect(checkPermissionModeBody("auto")).toBeNull()
})

test("the stricter mode wins: ask over edits over auto", () => {
  expect(stricterMode("auto", "ask")).toBe("ask")
  expect(stricterMode("ask", "auto")).toBe("ask")
  expect(stricterMode("auto", "edits")).toBe("edits")
  expect(stricterMode("edits", "ask")).toBe("ask")
  expect(stricterMode("auto", "auto")).toBe("auto")
  expect(stricterMode("auto", undefined)).toBe("auto")
  expect(stricterMode(undefined, "edits")).toBe("edits")
})

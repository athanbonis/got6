import { expect, test } from "vitest"
import { avatarErrorFrom, avatarErrorText } from "../../web/src/avatarApi.js"

test("statuses map to avatar errors", () => {
  expect(avatarErrorFrom(409)).toBe("changed")
  expect(avatarErrorFrom(404)).toBe("gone")
  expect(avatarErrorFrom(400)).toBe("failed")
  expect(avatarErrorFrom(502)).toBe("failed")
})

test("each error has a short line", () => {
  expect(avatarErrorText("fixer", "changed")).toBe("That pane no longer holds fixer.")
  expect(avatarErrorText("fixer", "gone")).toBe("fixer is no longer running.")
  expect(avatarErrorText("fixer", "failed")).toBe("Could not change the avatar. Try again.")
})

import { expect, test } from "vitest"
import { pickSection } from "../../web/src/settingsSection.js"

test("after a reload Settings opens the section it was on, else General", () => {
  const known = ["general", "lead", "voice"]
  expect(pickSection("voice", known)).toBe("voice")
  expect(pickSection(null, known)).toBe("general")
  expect(pickSection("gone", known)).toBe("general")
})

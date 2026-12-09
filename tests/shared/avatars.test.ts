import { expect, test } from "vitest"
import { AVATAR_IDS, defaultAvatarId, isAvatarChoice, isAvatarId } from "../../src/shared/avatars.js"

test("there are 24 distinct avatar ids", () => {
  expect(AVATAR_IDS).toHaveLength(24)
  expect(new Set(AVATAR_IDS).size).toBe(24)
})

test("only known ids and initials are valid choices", () => {
  expect(isAvatarId("robot")).toBe(true)
  expect(isAvatarId("initials")).toBe(false)
  expect(isAvatarChoice("initials")).toBe(true)
  expect(isAvatarChoice("cat")).toBe(true)
  for (const bad of ["", "Robot", "dragon", null, undefined, 3, {}]) expect(isAvatarChoice(bad)).toBe(false)
})

test("the default avatar is stable, ignores case and is a known id", () => {
  expect(defaultAvatarId("fixer")).toBe(defaultAvatarId("fixer"))
  expect(defaultAvatarId("Fixer")).toBe(defaultAvatarId("fixer"))
  for (const name of ["", "a", "api-tests", "ünit", "🙂"]) expect(isAvatarId(defaultAvatarId(name))).toBe(true)
})

test("names spread over many avatars", () => {
  const names = Array.from({ length: 60 }, (_, index) => `agent-${index}`)
  expect(new Set(names.map(defaultAvatarId)).size).toBeGreaterThanOrEqual(15)
})

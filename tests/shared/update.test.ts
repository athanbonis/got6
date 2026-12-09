import { expect, test } from "vitest"
import { compareVersions, isReleaseTag, isUpdateChannel, newestReleaseTag, parseVersion } from "../../src/shared/update.js"

test("only vX.Y.Z tags are releases", () => {
  expect(isReleaseTag("v0.1.0")).toBe(true)
  expect(isReleaseTag("v12.0.3")).toBe(true)
  for (const tag of ["v1-old", "v1", "v2.0", "0.1.0", "v0.1.0-rc1", "v01.0.0", "-v0.1.0", "v0.1.0\n", "v0.1.0;rm"]) expect(isReleaseTag(tag)).toBe(false)
})

test("versions compare by number, not text", () => {
  expect(parseVersion("0.0.0")).toEqual([0, 0, 0])
  expect(parseVersion("v1.2.3")).toEqual([1, 2, 3])
  expect(parseVersion("1.2")).toBeNull()
  expect(compareVersions([0, 10, 0], [0, 9, 9])).toBeGreaterThan(0)
  expect(compareVersions([1, 0, 0], [1, 0, 0])).toBe(0)
})

test("newest release tag ignores milestone tags and blanks", () => {
  expect(newestReleaseTag(["v1-old", "v0.2.0", " v0.10.1 ", "", "v3"])).toBe("v0.10.1")
  expect(newestReleaseTag(["v1", "v2-x"])).toBeNull()
})

test("channel values", () => {
  expect(isUpdateChannel("stable")).toBe(true)
  expect(isUpdateChannel("latest")).toBe(true)
  expect(isUpdateChannel("beta")).toBe(false)
})

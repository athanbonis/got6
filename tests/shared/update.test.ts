import { expect, test } from "vitest"
import { compareNpmVersions, compareVersions, isReleaseTag, isUpdateChannel, newestReleaseTag, npmTarget, parseDistTags, parseNpmVersion, parseVersion } from "../../src/shared/update.js"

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

test("npm versions: a preview build comes after the release before it and before its own release", () => {
  const v = (text: string) => parseNpmVersion(text) ?? (() => { throw new Error(text) })()
  expect(parseNpmVersion("0.6.0-preview.2")).toEqual({ base: [0, 6, 0], preview: 2 })
  expect(parseNpmVersion("v0.6.0")).toEqual({ base: [0, 6, 0], preview: null })
  for (const bad of ["0.6.0-preview.0", "0.6.0-preview", "0.6.0-beta.1", "0.6", "0.0.0-stage"]) expect(parseNpmVersion(bad)).toBeNull()
  expect(compareNpmVersions(v("0.6.0-preview.1"), v("0.5.6"))).toBeGreaterThan(0)
  expect(compareNpmVersions(v("0.6.0-preview.9"), v("0.6.0"))).toBeLessThan(0)
  expect(compareNpmVersions(v("0.6.0-preview.10"), v("0.6.0-preview.9"))).toBeGreaterThan(0)
  expect(compareNpmVersions(v("0.6.0"), v("0.6.0"))).toBe(0)
})

test("npm target: stable takes the latest tag, Preview the newer of latest and preview", () => {
  const tags = { latest: "0.5.6", preview: "0.6.0-preview.2" }
  expect(npmTarget(tags, "stable")).toBe("0.5.6")
  expect(npmTarget(tags, "latest")).toBe("0.6.0-preview.2")
  expect(npmTarget({ latest: "0.6.0", preview: "0.6.0-preview.2" }, "latest")).toBe("0.6.0")
  expect(npmTarget({ latest: "0.5.6" }, "latest")).toBe("0.5.6")
  expect(npmTarget({ preview: "0.6.0-preview.1" }, "stable")).toBeNull()
  expect(npmTarget({ latest: 5 }, "stable")).toBeNull()
})

test("dist-tags JSON is found among npm's warnings", () => {
  expect(parseDistTags('npm warn x\n{"latest":"0.5.6"}\n')).toEqual({ latest: "0.5.6" })
  expect(parseDistTags("no json")).toBeNull()
  expect(parseDistTags("[1]")).toBeNull()
  expect(parseDistTags("{bad}")).toBeNull()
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

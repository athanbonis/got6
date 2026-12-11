import path from "node:path"
import { expect, test } from "vitest"
import { resolveDataDir } from "../../src/server/core/dataDir.js"

const HOME = path.join("X:", "profile")

test("the data folder is ~/.got6 unless GOT6_HOME is set", () => {
  expect(resolveDataDir({}, HOME)).toBe(path.join(HOME, ".got6"))
  expect(resolveDataDir({ GOT6_HOME: "X:/g" }, HOME)).toBe("X:/g")
  expect(resolveDataDir({ GOT6_HOME: "  " }, HOME)).toBe(path.join(HOME, ".got6"))
})

test("the old folder variables no longer pick a folder", () => {
  expect(resolveDataDir({ OLD_HOME: "X:/a" }, HOME)).toBe(path.join(HOME, ".got6"))
})

import { expect, test } from "vitest"
import { readEnv } from "../../src/server/core/env.js"

test("readEnv reads the named variable; blank counts as unset", () => {
  expect(readEnv({ GOT6_HOME: "a" }, "GOT6_HOME")).toBe("a")
  expect(readEnv({ GOT6_HOME: " " }, "GOT6_HOME")).toBeUndefined()
  expect(readEnv({}, "GOT6_HOME")).toBeUndefined()
})

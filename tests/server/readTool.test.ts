import { afterEach, expect, test, vi } from "vitest"
import { readTool } from "../../src/server/core/readTool.js"

afterEach(() => vi.unstubAllEnvs())

const print = ["-e", "console.log(process.env.ORCA_CLI_COMMAND ?? 'none', process.env.KEPT_ONE ?? 'none')"]

test("a tool gets our environment, minus the variables left out by prefix", async () => {
  vi.stubEnv("ORCA_CLI_COMMAND", "/tmp/other")
  vi.stubEnv("KEPT_ONE", "yes")
  expect(await readTool(process.execPath, print)).toBe("/tmp/other yes\n")
  expect(await readTool(process.execPath, print, "ORCA_")).toBe("none yes\n")
})

test("a missing tool is null", async () => {
  expect(await readTool("/nonexistent/tool", [])).toBeNull()
})

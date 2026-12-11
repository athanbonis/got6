import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createSetupRunner, keepTail, lastLines, seconds, setupDoneNote } from "../../src/server/worktrees/setupCommand.js"

vi.setConfig({ testTimeout: 30_000 })

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-setup-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("keeps only the end of the output", () => {
  expect(keepTail("abc", "def", 4)).toBe("cdef")
  expect(keepTail("", "ab", 4)).toBe("ab")
})

test("last lines skip blanks and colour codes and are cut short", () => {
  expect(lastLines("a\n\n\u001b[31mb\u001b[0m\r\nc\n", 2)).toEqual(["b", "c"])
  expect(lastLines("x".repeat(300))[0]).toHaveLength(200)
})

test("durations read as seconds or minutes", () => {
  expect(seconds(41_600)).toBe("42s")
  expect(seconds(125_000)).toBe("2m 5s")
})

test("the done note says how it went, with redacted last lines on failure", () => {
  expect(setupDoneNote({ code: 0, timedOut: false, ms: 42_000, tail: "lots" })).toBe("Worktree set up in 42s.")
  const failed = setupDoneNote({ code: 1, timedOut: false, ms: 3000, tail: "ok\nERR token SECRET\n" }, (text) => text.replace("SECRET", "[hidden]"))
  expect(failed).toBe("Worktree setup failed (exit 1) after 3s. The agent started anyway.\n\nok\nERR token [hidden]")
  expect(setupDoneNote({ code: null, timedOut: true, ms: 600_000, tail: "" })).toBe("Worktree setup stopped after 10m 0s. The agent started anyway.")
  expect(setupDoneNote({ code: null, timedOut: false, ms: 0, tail: "" })).toBe("Worktree setup could not run. The agent started anyway.")
})

test("runs the command through the shell in the folder and keeps its output", async () => {
  const run = createSetupRunner()
  const result = await run(`node -e "console.log(process.cwd()); console.error('warn'); process.exit(3)"`, dir)
  expect(result.code).toBe(3)
  expect(result.timedOut).toBe(false)
  expect(result.tail).toContain("warn")
  expect(result.tail.toLowerCase()).toContain(path.basename(dir).toLowerCase())
})

test("stops a command that runs too long", async () => {
  const run = createSetupRunner(500)
  const result = await run(`node -e "setTimeout(() => {}, 20000)"`, dir)
  expect(result.timedOut).toBe(true)
  expect(result.code).toBeNull()
})

import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"
import { beforeEach, expect, test, vi } from "vitest"

// Every git call Got6 makes on its own must not open a sign-in window: no terminal prompt, no Git Credential Manager GUI.
const seen = vi.hoisted(() => ({ envs: [] as Array<Record<string, string | undefined>>, spawned: 0 }))

vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>()
  const fakeChild = () => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true })
    setImmediate(() => {
      child.stdout.end()
      child.stderr.end()
      child.emit("close", 0)
    })
    return child
  }
  return {
    ...real,
    execFile: (_file: string, _args: string[], options: { env: Record<string, string> }, done: (error: null, stdout: string, stderr: string) => void) => {
      seen.envs.push(options.env)
      setImmediate(() => done(null, "", ""))
      return fakeChild()
    },
    spawn: (_file: string, _args: string[], options: { env: Record<string, string> }) => {
      seen.envs.push(options.env)
      seen.spawned += 1
      return fakeChild()
    },
  }
})

const { backgroundGitEnv, runGit, runGitBounded, runGitClone, SAFE_GIT_ENV } = await import("../../src/server/core/git.js")
const { runUpdateStep } = await import("../../src/server/updates/updateRunner.js")
const { QUIET_ENV } = await import("../../src/server/lead/commandEnv.js")
const { readOnlyEnv } = await import("../../src/server/lead/readEnv.js")

beforeEach(() => {
  seen.envs = []
  seen.spawned = 0
})

function expectQuiet(): void {
  expect(seen.envs.length).toBeGreaterThan(0)
  for (const env of seen.envs) expect(env).toMatchObject({ GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" })
}

test("the shared env turns off git's prompt and GCM's window", () => {
  expect(SAFE_GIT_ENV).toEqual({ GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" })
})

test("a twin in another case does not win (Windows names are not case-sensitive)", () => {
  const env = backgroundGitEnv({ gcm_interactive: "always", Git_Terminal_Prompt: "1", PATH: "/bin" })
  expect(env).toEqual({ PATH: "/bin", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" })
})

test("runGit, a clone and bounded reads run quiet", async () => {
  await runGit("/work/api", ["status"])
  await runGitClone("/work", ["clone", "https://github.com/o/r.git", "r"])
  await runGitBounded("/work/api", ["log"], 1024)
  expect(seen.spawned).toBe(1)
  expectQuiet()
})

test("update steps and the shared-clone fetch run quiet", async () => {
  await runUpdateStep("git", ["fetch", "origin"], "/work/api")
  await runUpdateStep("git", ["fetch", "--tags", "origin"], "/work/got6")
  await runUpdateStep("git", ["pull", "--ff-only"], "/work/got6")
  expect(seen.spawned).toBe(3)
  expectQuiet()
})

test("the lead's commands and reads share the same env", () => {
  expect(QUIET_ENV).toMatchObject(SAFE_GIT_ENV)
  expect(readOnlyEnv({ PATH: "/bin", gcm_interactive: "always" }, "linux")).toMatchObject(SAFE_GIT_ENV)
  expect(Object.keys(readOnlyEnv({ PATH: "/bin", gcm_interactive: "always" }, "linux"))).not.toContain("gcm_interactive")
})

import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"
import { beforeEach, expect, test, vi } from "vitest"

// Every git child process Got6 starts gets the no-prompt env: no terminal prompt, no GCM sign-in window.
const calls: Array<{ file: string; args: string[]; env: Record<string, string | undefined> }> = []

vi.mock("node:child_process", () => {
  const execFile = (file: string, args: string[], options: { env: Record<string, string | undefined> }, done: (error: Error | null, stdout: string, stderr: string) => void) => {
    calls.push({ file, args, env: options.env })
    setImmediate(() => done(null, "", ""))
  }
  const spawn = (file: string, args: string[], options: { env: Record<string, string | undefined> }) => {
    calls.push({ file, args, env: options.env })
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true })
    setImmediate(() => {
      child.stdout.end()
      child.stderr.end()
      child.emit("close", 0)
    })
    return child
  }
  return { execFile, spawn, default: { execFile, spawn } }
})

const { backgroundGitEnv, runGit, runGitBounded, runGitClone, SAFE_GIT_ENV } = await import("../../src/server/core/git.js")
const { runUpdateStep } = await import("../../src/server/updates/updateRunner.js")
const { QUIET_ENV } = await import("../../src/server/lead/commandEnv.js")
const { readOnlyEnv } = await import("../../src/server/lead/readEnv.js")

beforeEach(() => {
  calls.length = 0
})

const safe = (env: Record<string, string | undefined>): void => {
  expect(env.GIT_TERMINAL_PROMPT).toBe("0")
  expect(env.GCM_INTERACTIVE).toBe("never")
}

test("the shared env says no prompt and no sign-in window", () => {
  expect(SAFE_GIT_ENV).toEqual({ GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" })
})

test("backgroundGitEnv keeps the parent, drops undefined values and twins in another case", () => {
  const env = backgroundGitEnv({ PATH: "/bin", gcm_interactive: "always", Git_Terminal_Prompt: "1", GCM_INTERACTIVE: "always", EMPTY: undefined })
  expect(env).toEqual({ PATH: "/bin", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" })
})

test("runGit, runGitClone, runGitBounded and the update runner all pass it", async () => {
  await runGit("/repo", ["status"])
  await runGitClone("/repo", ["fetch"])
  await runGitBounded("/repo", ["log"], 100)
  await runUpdateStep("git", ["fetch", "origin"], "/repo")
  expect(calls.length).toBeGreaterThan(4)
  for (const call of calls) safe(call.env)
  expect(calls.some((call) => call.args.includes("log"))).toBe(true)
  expect(calls.some((call) => call.args.at(-2) === "fetch" && call.args.at(-1) === "origin")).toBe(true)
})

test("the lead's command envs include it and drop twins in another case", () => {
  safe(QUIET_ENV)
  const env = readOnlyEnv({ PATH: "/bin", gcm_interactive: "always", git_terminal_prompt: "1" }, "linux")
  safe(env)
  expect(env.gcm_interactive).toBeUndefined()
  expect(env.git_terminal_prompt).toBeUndefined()
})

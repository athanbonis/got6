import { readFile, rm, writeFile, mkdir } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { ShellLaunch, ShellProcess, SpawnShell } from "../../src/server/shell/shellCommand.js"
import { openShellRuns, SHELL_FOLDER, type ShellRuns, type ShellRunsDeps } from "../../src/server/shell/shellRuns.js"
import { makeTempDir } from "./tempDir.js"

// A process the test drives by hand.
interface FakeProcess extends ShellProcess {
  command: string
  cwd: string
  env: NodeJS.ProcessEnv
  write(chunk: string): void
  exit(code: number | null, error?: string | null): void
  killed: number
}

let dir: string
let spawned: FakeProcess[]
let clock: number
let ids: number
let runs: ShellRuns

const fakeSpawn: SpawnShell = (_launch: ShellLaunch, command, cwd, env) => {
  const outputs: ((chunk: string) => void)[] = []
  const exits: ((code: number | null, error: string | null) => void)[] = []
  const fake: FakeProcess = {
    command,
    cwd,
    env,
    killed: 0,
    onOutput: (listener) => void outputs.push(listener),
    onExit: (listener) => void exits.push(listener),
    kill: () => {
      fake.killed++
    },
    killNow: () => {
      fake.killed++
    },
    write: (chunk) => outputs.forEach((listener) => listener(chunk)),
    exit: (code, error = null) => exits.forEach((listener) => listener(code, error)),
  }
  spawned.push(fake)
  return fake
}

const deps = (extra: Partial<ShellRunsDeps> = {}): ShellRunsDeps => ({
  dir,
  spawn: fakeSpawn,
  launch: () => ({ file: "sh", args: (command) => ["-c", command] }),
  env: () => ({ PATH: "/bin" }),
  redact: (text) => text.replaceAll("SECRET", "[hidden]"),
  now: () => clock,
  newId: () => `run${String(++ids).padStart(13, "0")}`,
  timeoutMs: 5000,
  maxOutput: 20,
  tailChars: 8,
  ...extra,
})

const START = { workspaceId: "w1", paneId: null, agentName: null, command: "npm test", folder: "/repo" }

beforeEach(async () => {
  dir = await makeTempDir("got6-shellruns-")
  spawned = []
  clock = 1_000_000
  ids = 0
  runs = await openShellRuns(deps())
})
afterEach(async () => {
  runs.killAll()
  await runs.idle()
  await rm(dir, { recursive: true, force: true })
})

test("a run starts in its folder, streams its output and ends with its exit code", async () => {
  const started = await runs.start(START)
  if (!started.ok) throw new Error("not started")
  expect(spawned[0].command).toBe("npm test")
  expect(spawned[0].cwd).toBe("/repo")
  expect(spawned[0].env).toEqual({ PATH: "/bin" })
  spawned[0].write("ok ")
  spawned[0].write("SECRET done")
  expect(runs.list("w1")[0]).toMatchObject({ running: true, end: null, code: null, tail: "en] done", chars: 16 })
  clock += 2500
  spawned[0].exit(2)
  expect(runs.list("w1")[0]).toMatchObject({ running: false, end: "exit", code: 2, ms: 2500 })
  expect(await runs.output(started.run.id)).toBe("ok [hidden] done")
  expect(runs.list("w2")).toEqual([])
})

test("output past the cap keeps its end and says how much was cut", async () => {
  const started = await runs.start(START)
  if (!started.ok) throw new Error("not started")
  spawned[0].write("a".repeat(30))
  spawned[0].write("END")
  spawned[0].exit(0)
  const run = runs.get(started.run.id)
  expect(run?.chars).toBe(20)
  expect(run?.cut).toBe(13)
  expect(await runs.output(started.run.id)).toBe(`${"a".repeat(17)}END`)
})

test("at most three run at once per space", async () => {
  for (let index = 0; index < 3; index++) expect((await runs.start(START)).ok).toBe(true)
  expect(await runs.start(START)).toEqual({ ok: false, error: "too_many" })
  expect((await runs.start({ ...START, workspaceId: "w2" })).ok).toBe(true)
  spawned[0].exit(0)
  expect((await runs.start(START)).ok).toBe(true)
})

test("killAll ends every run and carries on past one that throws", async () => {
  expect((await runs.start(START)).ok).toBe(true)
  expect((await runs.start({ ...START, workspaceId: "w2" })).ok).toBe(true)
  expect((await runs.start({ ...START, workspaceId: "w3" })).ok).toBe(true)
  spawned[0].killNow = () => {
    spawned[0].killed++
    throw new Error("kill failed")
  }
  expect(() => runs.killAll()).not.toThrow()
  expect(spawned.map((fake) => fake.killed)).toEqual([1, 1, 1])
})

test("stop and the timeout end the process tree", async () => {
  const timed = await openShellRuns(deps({ timeoutMs: 30 }))
  const slow = await timed.start(START)
  if (!slow.ok) throw new Error("not started")
  await new Promise((resolve) => setTimeout(resolve, 80))
  expect(spawned[0].killed).toBe(1)
  spawned[0].exit(null)
  expect(timed.get(slow.run.id)).toMatchObject({ end: "timeout", code: null })

  const stopped = await runs.start(START)
  if (!stopped.ok) throw new Error("not started")
  expect(runs.stop(stopped.run.id)).toBe(true)
  expect(spawned[1].killed).toBe(1)
  spawned[1].exit(1)
  expect(runs.get(stopped.run.id)).toMatchObject({ end: "stopped", code: null })
  expect(runs.stop(stopped.run.id)).toBe(false)
  expect(runs.stop("nope")).toBe(false)
})

test("a command that cannot start ends as failed", async () => {
  const started = await runs.start(START)
  if (!started.ok) throw new Error("not started")
  spawned[0].exit(null, "ENOENT")
  expect(runs.get(started.run.id)).toMatchObject({ end: "failed", running: false })
  expect(await runs.output(started.run.id)).toContain("ENOENT")
})

test("runs survive a reload; one that was running when Got6 stopped ends as lost", async () => {
  const done = await runs.start(START)
  const left = await runs.start({ ...START, paneId: "p1", agentName: "ada", command: "sleep" })
  if (!done.ok || !left.ok) throw new Error("not started")
  spawned[0].write("hello")
  spawned[0].exit(0)
  await runs.markSent(done.run.id, "p1")
  await runs.idle()
  const again = await openShellRuns(deps())
  expect(again.list("w1").map((run) => [run.command, run.end, run.sentTo])).toEqual([
    ["npm test", "exit", ["p1"]],
    ["sleep", "lost", []],
  ])
  expect(await again.output(done.run.id)).toBe("hello")
  expect(again.get(left.run.id)?.agentName).toBe("ada")
})

test("the log keeps command, folder, exit code and time, not the full output", async () => {
  const started = await runs.start(START)
  if (!started.ok) throw new Error("not started")
  spawned[0].write("x".repeat(19))
  spawned[0].exit(0)
  await runs.idle()
  const log = await readFile(path.join(dir, SHELL_FOLDER, "runs.jsonl"), "utf8")
  expect(log).toContain('"command":"npm test"')
  expect(log).toContain('"folder":"/repo"')
  expect(log).toContain('"code":0')
  expect(log).not.toContain("x".repeat(19))
})

test("only well-formed ids reach the disk", async () => {
  await mkdir(path.join(dir, SHELL_FOLDER), { recursive: true })
  await writeFile(path.join(dir, "secret.out"), "no")
  expect(await runs.output("../secret")).toBeNull()
  expect(runs.get("../secret")).toBeNull()
})

test("old runs beyond the limit are dropped on load, with their output", async () => {
  for (let index = 0; index < 4; index++) {
    const started = await runs.start(START)
    if (!started.ok) throw new Error("not started")
    spawned[index].write(`out${index}`)
    spawned[index].exit(0)
  }
  await runs.idle()
  const again = await openShellRuns(deps({ maxRuns: 2 }))
  expect(again.list("w1").map((run) => run.id)).toEqual(["run0000000000003", "run0000000000004"])
  expect(await again.output("run0000000000001")).toBeNull()
  const third = await openShellRuns(deps({ maxRuns: 2 }))
  expect(third.list("w1")).toHaveLength(2)
  expect(await third.output("run0000000000004")).toBe("out3")
})

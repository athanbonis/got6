import { EventEmitter } from "node:events"
import { expect, test } from "vitest"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { forkServer, isChildMessage, isParentMessage, receiveHello, RESTART_EXIT_CODE, restartArgs, supervise, type ParentMessage, type SupervisedChild, type SupervisorDeps } from "../../src/server/cli/supervisor.js"

const KEY = "k".repeat(64)

type Fake = { child: SupervisedChild; args: readonly string[]; sent: ParentMessage[]; exit: (code: number | null) => void; message: (m: unknown) => void; killed: (string | undefined)[] }

function harness(opts: { forwardSignals?: boolean } = {}) {
  const children: Fake[] = []
  const logs: string[] = []
  const timers: (() => void)[] = []
  let stop: ((signal: NodeJS.Signals) => void) | null = null
  let clock = 0
  const spawned: ((fake: Fake) => void)[] = []
  const deps: SupervisorDeps = {
    spawn: (args) => {
      let exit: (code: number | null) => void = () => undefined
      let listener: (m: unknown) => void = () => undefined
      const sent: ParentMessage[] = []
      const killed: (string | undefined)[] = []
      const child: SupervisedChild = {
        exited: new Promise((resolve) => (exit = resolve)),
        send: (message) => void sent.push(message),
        onMessage: (l) => (listener = l),
        kill: (signal) => void killed.push(signal),
      }
      const fake: Fake = { child, args, sent, exit: (code) => exit(code), message: (m) => listener(m), killed }
      children.push(fake)
      spawned.shift()?.(fake)
      return child
    },
    newSecret: () => KEY,
    now: () => clock,
    onStop: (listener) => (stop = listener),
    forwardSignals: opts.forwardSignals ?? false,
    log: (line) => void logs.push(line),
    setTimer: (run) => void timers.push(run),
  }
  const next = (): Promise<Fake> => new Promise((resolve) => spawned.push(resolve))
  return { deps, children, logs, timers, next, stop: (signal: NodeJS.Signals) => stop?.(signal), tick: (ms: number) => (clock += ms) }
}

test("restarts the server on the restart code with the same session key and port, and no new browser tab", async () => {
  const h = harness()
  const firstChild = h.next()
  const done = supervise(["start"], h.deps)
  const first = await firstChild
  expect(first.args).toEqual(["start"])
  // The hello goes only once the child asks, so it is never lost.
  expect(first.sent).toEqual([])
  first.message({ kind: "ready" })
  expect(first.sent).toEqual([{ kind: "hello", sessionKey: KEY, port: null }])
  first.message({ kind: "listening", port: 4517 })
  const secondChild = h.next()
  first.exit(RESTART_EXIT_CODE)
  const second = await secondChild
  expect(second.args).toEqual(["start", "--no-open"])
  second.message({ kind: "ready" })
  expect(second.sent).toEqual([{ kind: "hello", sessionKey: KEY, port: 4517 }])
  second.exit(0)
  expect(await done).toBe(0)
  expect(h.logs).toEqual(["Got6 is restarting after the update."])
})

test("any other exit ends the supervisor with that code", async () => {
  const h = harness()
  const firstChild = h.next()
  const done = supervise(["start", "--no-open"], h.deps)
  ;(await firstChild).exit(1)
  expect(await done).toBe(1)
  expect(h.children).toHaveLength(1)
})

test("Ctrl+C: no restart, waits for the child, and ends it only after the grace", async () => {
  const h = harness()
  const firstChild = h.next()
  const done = supervise(["start"], h.deps)
  const first = await firstChild
  h.stop("SIGINT")
  // On Windows the console already told the child; nothing is forwarded.
  expect(first.killed).toEqual([])
  expect(h.timers).toHaveLength(1)
  h.timers[0]()
  expect(first.killed).toEqual([undefined])
  first.exit(RESTART_EXIT_CODE)
  expect(await done).toBe(RESTART_EXIT_CODE)
  expect(h.children).toHaveLength(1)
})

test("forwards the stop signal where the platform does not", async () => {
  const h = harness({ forwardSignals: true })
  const firstChild = h.next()
  const done = supervise(["start"], h.deps)
  const first = await firstChild
  h.stop("SIGTERM")
  expect(first.killed).toEqual(["SIGTERM"])
  first.exit(null)
  expect(await done).toBe(0)
})

test("stops after too many restarts in a minute", async () => {
  const h = harness()
  let pending = h.next()
  const done = supervise(["start"], h.deps)
  for (let i = 0; i < 4; i++) {
    const child = await pending
    pending = h.next()
    h.tick(1000)
    child.exit(RESTART_EXIT_CODE)
  }
  expect(await done).toBe(1)
  expect(h.logs.at(-1)).toMatch(/restarted too often/)
})

test("a real child process: restarted once on the restart code, then its exit code ends the supervisor", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "got6-supervisor-"))
  const file = path.join(dir, "runs.txt")
  const entry = fileURLToPath(new URL("../fixtures/supervisedChild.mjs", import.meta.url))
  const spawnChild = forkServer(entry)
  try {
    const code = await supervise([file], {
      spawn: spawnChild,
      newSecret: () => KEY,
      now: Date.now,
      onStop: () => undefined,
      forwardSignals: false,
      log: () => undefined,
      setTimer: () => undefined,
    })
    expect(code).toBe(3)
    const runs = (await readFile(file, "utf8")).trim().split("\n").map((line) => JSON.parse(line))
    expect(runs).toEqual([
      { message: { kind: "hello", sessionKey: KEY, port: null }, supervised: "1", args: [] },
      { message: { kind: "hello", sessionKey: KEY, port: 4999 }, supervised: "1", args: ["--no-open"] },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("restart args add --no-open once", () => {
  expect(restartArgs(["start"])).toEqual(["start", "--no-open"])
  expect(restartArgs(["start", "--no-open"])).toEqual(["start", "--no-open"])
})

test("messages are checked", () => {
  expect(isParentMessage({ kind: "hello", sessionKey: KEY, port: 4517 })).toBe(true)
  expect(isParentMessage({ kind: "hello", sessionKey: "short", port: null })).toBe(false)
  expect(isParentMessage({ kind: "hello", sessionKey: KEY, port: 70000 })).toBe(false)
  expect(isChildMessage({ kind: "listening", port: 4517 })).toBe(true)
  expect(isChildMessage({ kind: "listening", port: "4517" })).toBe(false)
})

test("the child takes the hello only when supervised", async () => {
  const asked: unknown[] = []
  const proc = Object.assign(new EventEmitter(), { send: (message: unknown) => asked.push(message) > 0 }) as unknown as Parameters<typeof receiveHello>[0]
  expect(await receiveHello(proc, {})).toBeNull()
  expect(asked).toEqual([])
  const waiting = receiveHello(proc, { GOT6_SUPERVISED: "1" })
  expect(asked).toEqual([{ kind: "ready" }])
  ;(proc as unknown as EventEmitter).emit("message", { kind: "hello", sessionKey: KEY, port: null })
  expect(await waiting).toEqual({ kind: "hello", sessionKey: KEY, port: null })
  const noSend = Object.assign(new EventEmitter(), { send: undefined }) as unknown as Parameters<typeof receiveHello>[0]
  expect(await receiveHello(noSend, { GOT6_SUPERVISED: "1" })).toBeNull()
})

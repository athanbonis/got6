import { expect, test } from "vitest"
import { spawnOwnedProcess } from "../../src/server/engine/ownedProcess.js"
import type { OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createAccountProcesses, LINK_WAIT_MS, LOGIN_TIMEOUT_MS, STATUS_OUTPUT_WAIT_MS, type Schedule } from "../../src/server/usage/accountLogin.js"

// A stand-in for the agent's login command: never the real one.
class FakeProc implements OwnedProcess {
  readonly pid = 4242
  writes: string[] = []
  inputClosed = false
  killed = 0
  killedNow = 0
  private out: ((chunk: string) => void)[] = []
  private err: ((chunk: string) => void)[] = []
  private exits: ((code: number | null, error: string | null) => void)[] = []
  constructor(readonly command: string, readonly args: readonly string[], readonly cwd: string, readonly env: Readonly<Record<string, string>>) {}
  write(text: string): boolean {
    this.writes.push(text)
    return true
  }
  closeInput(): void {
    this.inputClosed = true
  }
  kill(): Promise<void> {
    this.killed += 1
    this.exit(null)
    return Promise.resolve()
  }
  killNow(): void {
    this.killedNow += 1
  }
  onOutput(listener: (chunk: string) => void): void {
    this.out.push(listener)
  }
  onErrorOutput(listener: (chunk: string) => void): void {
    this.err.push(listener)
  }
  onExit(listener: (code: number | null, error: string | null) => void): void {
    this.exits.push(listener)
  }
  print(chunk: string, stderr = false): void {
    for (const listener of stderr ? this.err : this.out) listener(chunk)
  }
  exit(code: number | null, error: string | null = null): void {
    const listeners = this.exits
    this.exits = []
    for (const listener of listeners) listener(code, error)
  }
}

const LINK = "https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz"
const RUN = { command: "claude", args: ["auth", "login"], env: { CLAUDE_CONFIG_DIR: "/home/me/.claude-smt" }, hosts: ["claude.ai", "anthropic.com"] }

function setup() {
  const procs: FakeProc[] = []
  const timers: { run: () => void; ms: number; live: boolean }[] = []
  const schedule: Schedule = (run, ms) => {
    const timer = { run, ms, live: true }
    timers.push(timer)
    return () => void (timer.live = false)
  }
  const fire = (ms: number): void => {
    for (const timer of timers.filter((t) => t.live && t.ms === ms)) {
      timer.live = false
      timer.run()
    }
  }
  const processes = createAccountProcesses({
    spawn: (command, args, cwd, env = {}) => {
      const proc = new FakeProc(command, args, cwd, env)
      procs.push(proc)
      return proc
    },
    cwd: "/home/me",
    schedule,
  })
  return { procs, processes, fire }
}

test("a login runs the agent's command with the account env and closed input; the link comes back; exit 0 is signed in", async () => {
  const { procs, processes } = setup()
  let done = 0
  const started = processes.startLogin("claude/abc123", RUN, () => (done += 1))
  const proc = procs[0]!
  expect([proc.command, proc.args, proc.cwd, proc.env]).toEqual(["claude", ["auth", "login"], "/home/me", { CLAUDE_CONFIG_DIR: "/home/me/.claude-smt" }])
  expect(proc.inputClosed).toBe(true)
  // The link arrives in two chunks, wrapped in an OSC-8 hyperlink: it is only taken whole.
  proc.print("Opening browser to sign in…\n\u001b]8;;" + LINK.slice(0, 30))
  proc.print(LINK.slice(30) + "\u001b\\" + LINK + "\u001b]8;;\u001b\\\nPaste code here if prompted > ")
  expect(await started).toEqual({ ok: true, state: "waiting", url: LINK })
  expect(processes.loginState("claude/abc123")).toEqual({ state: "waiting" })
  // A second start for the same account while it runs is refused; another account may start.
  expect(await processes.startLogin("claude/abc123", RUN)).toEqual({ ok: false, error: "busy" })
  expect(procs).toHaveLength(1)
  proc.print("Login successful.\n")
  proc.exit(0)
  expect(processes.loginState("claude/abc123")).toEqual({ state: "done" })
  expect(done).toBe(1)
  // Got6 never wrote to it.
  expect(proc.writes).toEqual([])
})

test("a hostile link is never handed on; a link on stderr is read too", async () => {
  const { procs, processes, fire } = setup()
  const started = processes.startLogin("claude/abc123", RUN)
  procs[0]!.print("https://claude.ai.evil.com/oauth/authorize?x=1\n")
  fire(LINK_WAIT_MS)
  expect(await started).toEqual({ ok: true, state: "waiting", url: null })
  procs[0]!.exit(1)
  const again = processes.startLogin("claude/abc123", RUN)
  procs[1]!.print(`${LINK}\n`, true)
  expect(await again).toMatchObject({ url: LINK })
})

test("a non-zero exit is a failure, and so is no end after five minutes: the process tree is stopped", async () => {
  const { procs, processes, fire } = setup()
  const failed = processes.startLogin("claude/a1b2c3", RUN)
  procs[0]!.exit(1)
  expect(await failed).toEqual({ ok: true, state: "failed", url: null })
  expect(processes.loginState("claude/a1b2c3")).toEqual({ state: "failed", error: "failed" })

  const slow = processes.startLogin("claude/abc123", RUN)
  procs[1]!.print(`${LINK}\n`)
  await slow
  fire(LOGIN_TIMEOUT_MS)
  expect(procs[1]!.killed).toBe(1)
  expect(processes.loginState("claude/abc123")).toEqual({ state: "failed", error: "timeout" })
  // After a failure a new try may start.
  void processes.startLogin("claude/abc123", RUN)
  expect(procs).toHaveLength(3)
})

test("a login that cannot start fails; cancel stops a running one and forgets it; stopAll kills what runs", async () => {
  const throwing = createAccountProcesses({
    spawn: () => {
      throw new Error("ENOENT")
    },
    cwd: "/home/me",
  })
  expect(await throwing.startLogin("claude/abc123", RUN)).toEqual({ ok: true, state: "failed", url: null })

  const { procs: running, processes, fire } = setup()
  const started = processes.startLogin("claude/abc123", RUN)
  processes.cancelLogin("claude/abc123")
  expect(running[0]!.killed).toBe(1)
  expect(await started).toMatchObject({ ok: true })
  expect(processes.loginState("claude/abc123")).toEqual({ state: "none" })

  void processes.startLogin("claude/a1b2c3", RUN)
  processes.stopAll()
  expect(running[1]!.killedNow).toBe(1)
  fire(LINK_WAIT_MS)
})

test("runOnce hands the output to the reader only, and gives up after its timeout", async () => {
  const { procs, processes, fire } = setup()
  const read = processes.runOnce({ command: "claude", args: ["auth", "status", "--json"], env: {} }, (out) => (out.includes("loggedIn") ? "parsed" : null))
  expect(procs[0]!.inputClosed).toBe(true)
  procs[0]!.print('{"loggedIn":')
  procs[0]!.print("false}")
  procs[0]!.exit(1)
  expect(await read).toBe("parsed")

  const hung = processes.runOnce({ command: "claude", args: ["auth", "status", "--json"], env: {} }, () => "never")
  fire(20_000)
  expect(await hung).toBeNull()
  expect(procs[1]!.killed).toBe(1)

  const missing = processes.runOnce({ command: "claude", args: [], env: {} }, () => "x")
  procs[2]!.exit(null, "ENOENT")
  expect(await missing).toBeNull()
})

test("runOnce waits for output that comes after the exit, but not for ever", async () => {
  const { procs, processes, fire } = setup()
  const run = { command: "claude", args: ["auth", "status", "--json"], env: {} }
  const closes: (() => void)[] = []
  const start = () => {
    const read = processes.runOnce(run, (out) => out || null)
    return { read, proc: procs.at(-1)! }
  }
  Object.assign(FakeProc.prototype, { onClose: (listener: () => void) => void closes.push(listener) })
  try {
    const late = start()
    late.proc.exit(0)
    late.proc.print("answer")
    closes[0]!()
    expect(await late.read).toBe("answer")

    const held = start()
    held.proc.print("answer")
    held.proc.exit(0)
    fire(STATUS_OUTPUT_WAIT_MS)
    expect(await held.read).toBe("answer")
  } finally {
    delete (FakeProc.prototype as { onClose?: unknown }).onClose
  }
})

test("a real process's output is whole when it closes, also when something else prints it after the exit", async () => {
  const processes = createAccountProcesses({ spawn: spawnOwnedProcess, cwd: process.cwd() })
  // The child prints after its parent has gone. Detached, or Windows ends it together with its parent.
  const child = `setTimeout(() => console.log("late"), 150)`
  const script = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(child)}], { detached: true, windowsHide: true, stdio: ["ignore", "inherit", "ignore"] }).unref()`
  expect(await processes.runOnce({ command: process.execPath, args: ["-e", script], env: {} }, (out) => out.trim() || null)).toBe("late")
})

test("runOnce reads the error stream when asked, and passes the exit code", async () => {
  const { procs, processes } = setup()
  const read = processes.runOnce({ command: "codex", args: ["login", "status"], env: {}, stderr: true }, (out, code) => `${code}:${out.trim()}`)
  procs[0]!.print("stdout text is not read\n")
  procs[0]!.print("Not logged in\n", true)
  procs[0]!.exit(1)
  expect(await read).toBe("1:Not logged in")
})

test("runOnce without stderr ignores the error stream", async () => {
  const { procs, processes } = setup()
  const read = processes.runOnce({ command: "claude", args: [], env: {} }, (out) => out)
  procs[0]!.print("warning\n", true)
  procs[0]!.print("ok")
  procs[0]!.exit(0)
  expect(await read).toBe("ok")
})

test("logins of one exclusive group never run together; others and finished ones do", async () => {
  const { procs, processes, fire } = setup()
  const run = { ...RUN, exclusive: "codex" }
  const first = processes.startLogin("codex/a", run)
  expect(procs).toHaveLength(1)
  expect(await processes.startLogin("codex/b", run)).toEqual({ ok: false, error: "busy" })
  expect(procs).toHaveLength(1)
  // Another group, or no group, is not held up.
  const other = processes.startLogin("claude/a", RUN)
  const another = processes.startLogin("claude/b", RUN)
  expect(procs).toHaveLength(3)
  procs[0]!.exit(0)
  procs[1]!.exit(0)
  procs[2]!.exit(0)
  await first
  await other
  await another
  void fire
  const after = processes.startLogin("codex/b", run)
  expect(procs).toHaveLength(4)
  procs[3]!.exit(0)
  await after
})

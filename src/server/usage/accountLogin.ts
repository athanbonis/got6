import type { OwnedProcess, SpawnProcess } from "../engine/ownedProcess.js"
import { findSignInUrl } from "./signInUrl.js"

// Multiple accounts (beta): browser sign-in and the read-only status command, run in the background with no window.
// The login runs the agent's own login command with the account's env and its input closed: Got6 never writes to it.
// Its output is read only to find the sign-in page link, in memory, and then dropped: never logged or stored, and the
// link is not kept either (the page that asked gets it once). Exit 0 means signed in; anything else, or no end after
// the timeout (the whole process tree is stopped), is a failure. One login per account at a time.

export const LOGIN_TIMEOUT_MS = 5 * 60_000
// How long a start waits for the link before it answers without one (the browser opens anyway).
export const LINK_WAIT_MS = 15_000
export const STATUS_TIMEOUT_MS = 20_000
// How long a status command's last output may take after its exit; something it left running can hold the pipe open.
export const STATUS_OUTPUT_WAIT_MS = 1000
const MAX_OUTPUT = 64 * 1024

export type Cancel = () => void
export type Schedule = (run: () => void, ms: number) => Cancel

const realSchedule: Schedule = (run, ms) => {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

export interface LoginRun {
  command: string
  args: readonly string[]
  env: Readonly<Record<string, string>>
  // The hosts the printed link may point at.
  hosts: readonly string[]
  // Logins of the same group never run together (the agent's sign-in page uses one fixed local port): a second is busy.
  exclusive?: string
}

export interface StatusRun {
  command: string
  args: readonly string[]
  env: Readonly<Record<string, string>>
  // Read the error stream instead of the output (the agent prints its answer there).
  stderr?: true
}

export type LoginState = { state: "none" } | { state: "waiting" } | { state: "done" } | { state: "failed"; error: "timeout" | "failed" }
export type LoginStart = { ok: true; url: string | null; state: LoginState["state"] } | { ok: false; error: "busy" }

export interface AccountProcesses {
  // Starts a login for key unless one runs; resolves with the link once printed, at the end, or after LINK_WAIT_MS.
  startLogin(key: string, run: LoginRun, onDone?: () => void): Promise<LoginStart>
  loginState(key: string): LoginState
  // Stops a running login (its account was removed). The state is forgotten.
  cancelLogin(key: string): void
  // Runs a read-only command and gives its output to read, in memory; null when it could not run or took too long.
  // The output is never logged or kept: only what read returns leaves.
  // read also gets the exit code (null when it is not known).
  runOnce<T>(run: StatusRun, read: (output: string, code: number | null) => T | null): Promise<T | null>
  // When Got6 exits: every process stopped now, synchronously.
  stopAll(): void
}

export interface AccountProcessDeps {
  spawn: SpawnProcess
  // Where the commands start: the home folder.
  cwd: string
  schedule?: Schedule
  loginTimeoutMs?: number
  linkWaitMs?: number
  statusTimeoutMs?: number
}

export function createAccountProcesses(deps: AccountProcessDeps): AccountProcesses {
  const schedule = deps.schedule ?? realSchedule
  const live = new Set<OwnedProcess>()
  const logins = new Map<string, { proc: OwnedProcess | null; state: LoginState; group?: string }>()

  const start = (run: { command: string; args: readonly string[]; env: Readonly<Record<string, string>> }): OwnedProcess | null => {
    try {
      const proc = deps.spawn(run.command, [...run.args], deps.cwd, run.env)
      live.add(proc)
      proc.onExit(() => live.delete(proc))
      // Input closed at once: nothing is ever written to it.
      proc.closeInput()
      return proc
    } catch {
      return null
    }
  }

  return {
    startLogin(key, run, onDone) {
      if (logins.get(key)?.state.state === "waiting") return Promise.resolve({ ok: false, error: "busy" })
      if (run.exclusive !== undefined) {
        for (const [other, entry] of logins) if (other !== key && entry.group === run.exclusive && entry.state.state === "waiting") return Promise.resolve({ ok: false, error: "busy" })
      }
      const proc = start(run)
      const entry: { proc: OwnedProcess | null; state: LoginState; group?: string } = { proc, ...(run.exclusive === undefined ? {} : { group: run.exclusive }), state: proc === null ? { state: "failed", error: "failed" } : { state: "waiting" } }
      logins.set(key, entry)
      if (proc === null) return Promise.resolve({ ok: true, url: null, state: "failed" })
      return new Promise((resolve) => {
        let answered = false
        let text = ""
        let reading = true
        let cancelWait: Cancel = () => undefined
        const answer = (url: string | null): void => {
          if (answered) return
          answered = true
          cancelWait()
          resolve({ ok: true, url, state: entry.state.state })
        }
        // A link at the very end may still be cut between chunks, so it waits for what follows it.
        const take = (chunk: string): void => {
          if (!reading) return
          text = (text + chunk).slice(0, MAX_OUTPUT)
          const url = findSignInUrl(text.replace(/https?:\/\/\S*$/, ""), run.hosts)
          if (url !== null || text.length >= MAX_OUTPUT) {
            reading = false
            text = ""
            if (url !== null) answer(url)
          }
        }
        proc.onOutput(take)
        proc.onErrorOutput?.(take)
        // By then a link at the very end is whole.
        cancelWait = schedule(() => {
          const url = reading ? findSignInUrl(text, run.hosts) : null
          reading = false
          text = ""
          answer(url)
        }, deps.linkWaitMs ?? LINK_WAIT_MS)
        const cancelTimeout = schedule(() => {
          if (logins.get(key) !== entry || entry.state.state !== "waiting") return
          entry.state = { state: "failed", error: "timeout" }
          void proc.kill()
          answer(null)
        }, deps.loginTimeoutMs ?? LOGIN_TIMEOUT_MS)
        proc.onExit((code) => {
          cancelTimeout()
          reading = false
          text = ""
          if (logins.get(key) !== entry || entry.state.state !== "waiting") return answer(null)
          entry.state = code === 0 ? { state: "done" } : { state: "failed", error: "failed" }
          entry.proc = null
          if (code === 0) onDone?.()
          answer(null)
        })
      })
    },
    loginState: (key) => logins.get(key)?.state ?? { state: "none" },
    cancelLogin(key) {
      const entry = logins.get(key)
      logins.delete(key)
      if (entry?.proc && entry.state.state === "waiting") void entry.proc.kill()
    },
    // read also gets the exit code (null when it is not known).
  runOnce<T>(run: StatusRun, read: (output: string, code: number | null) => T | null): Promise<T | null> {
      const proc = start(run)
      if (proc === null) return Promise.resolve(null)
      return new Promise((resolve) => {
        let text = ""
        let done = false
        let cancel: Cancel = () => undefined
        const finish = (value: T | null): void => {
          if (done) return
          done = true
          cancel()
          text = ""
          resolve(value)
        }
        let exitCode: number | null = null
        const keep = (chunk: string): void => {
          if (text.length < MAX_OUTPUT) text = (text + chunk).slice(0, MAX_OUTPUT + 1)
        }
        if (run.stderr) proc.onErrorOutput?.(keep)
        else proc.onOutput(keep)
        cancel = schedule(() => {
          finish(null)
          void proc.kill()
        }, deps.statusTimeoutMs ?? STATUS_TIMEOUT_MS)
        // A status command may exit non-zero when signed out and still print its answer, so the output decides.
        const readAll = (): void => {
          if (done) return
          if (text.length > MAX_OUTPUT) return finish(null)
          let value: T | null = null
          try {
            value = read(text, exitCode)
          } catch {
            value = null
          }
          finish(value)
        }
        // The exit can come before the last output, so the answer is read once the output has ended.
        proc.onClose?.(readAll)
        proc.onExit((code, error) => {
          if (done) return
          exitCode = code
          if (error !== null) return finish(null)
          if (!proc.onClose) return readAll()
          cancel()
          cancel = schedule(readAll, STATUS_OUTPUT_WAIT_MS)
        })
      })
    },
    stopAll() {
      for (const proc of live) {
        try {
          proc.killNow()
        } catch {
          // Best effort.
        }
      }
      live.clear()
    },
  }
}

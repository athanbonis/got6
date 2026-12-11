import { fork } from "node:child_process"
import { readEnv } from "../core/env.js"

// `got6 start` from a terminal: a tiny parent that runs the server as a child in the same console and starts it
// again when it exits with RESTART_EXIT_CODE (after an update). Any other exit ends the parent with that code.
// Ctrl+C reaches both through the console; the parent then waits for the child to stop its agents.

export const RESTART_EXIT_CODE = 75
export const SUPERVISED_ENV = "GOT6_SUPERVISED"
// More restarts than this within the window means something is wrong; stop instead of looping.
const MAX_RESTARTS = 3
const RESTART_WINDOW_MS = 60_000
// How long a stop waits for the child before ending it.
const STOP_GRACE_MS = 10_000

// To the child: the session key that keeps the open page signed in across restarts, and the port it had.
export type ParentMessage = { kind: "hello"; sessionKey: string; port: number | null }
// From the child: ready for the hello (asked for, so it is never sent before the child listens for it), then its port.
export type ChildMessage = { kind: "ready" } | { kind: "listening"; port: number }

export interface SupervisedChild {
  exited: Promise<number | null>
  send(message: ParentMessage): void
  onMessage(listener: (message: unknown) => void): void
  kill(signal?: NodeJS.Signals): void
}

export interface SupervisorDeps {
  spawn(args: readonly string[]): SupervisedChild
  newSecret(): string
  now(): number
  // Calls back on Ctrl+C, a closed console or a kill; forward says whether to pass the signal on to the child.
  onStop(listener: (signal: NodeJS.Signals) => void): void
  forwardSignals: boolean
  log(line: string): void
  setTimer(run: () => void, ms: number): void
}

export function isParentMessage(value: unknown): value is ParentMessage {
  if (typeof value !== "object" || value === null) return false
  const message = value as Record<string, unknown>
  return message.kind === "hello" && typeof message.sessionKey === "string" && message.sessionKey.length >= 32 && (message.port === null || (Number.isInteger(message.port) && Number(message.port) > 0 && Number(message.port) < 65536))
}

export function isChildMessage(value: unknown): value is ChildMessage {
  if (typeof value !== "object" || value === null) return false
  const message = value as Record<string, unknown>
  if (message.kind === "ready") return true
  return message.kind === "listening" && Number.isInteger(message.port) && Number(message.port) > 0 && Number(message.port) < 65536
}

// A restart opens no new browser tab: the open page reconnects.
export function restartArgs(args: readonly string[]): string[] {
  return args.includes("--no-open") ? [...args] : [...args, "--no-open"]
}

export async function supervise(args: readonly string[], deps: SupervisorDeps): Promise<number> {
  const sessionKey = deps.newSecret()
  let port: number | null = null
  let stopping = false
  let child: SupervisedChild | null = null
  const restarts: number[] = []
  deps.onStop((signal) => {
    stopping = true
    if (deps.forwardSignals) child?.kill(signal)
    const waiting = child
    deps.setTimer(() => waiting?.kill(), STOP_GRACE_MS)
  })
  for (let first = true; ; first = false) {
    const current = deps.spawn(first ? args : restartArgs(args))
    child = current
    current.onMessage((message) => {
      if (!isChildMessage(message)) return
      if (message.kind === "ready") current.send({ kind: "hello", sessionKey, port })
      else port = message.port
    })
    const code = await current.exited
    if (stopping || code !== RESTART_EXIT_CODE) return stopping ? (code ?? 0) : (code ?? 1)
    const now = deps.now()
    restarts.push(now)
    while (restarts.length > 0 && now - restarts[0] > RESTART_WINDOW_MS) restarts.shift()
    if (restarts.length > MAX_RESTARTS) {
      deps.log("Got6 restarted too often; stopping. Run got6 again.")
      return 1
    }
    deps.log("Got6 is restarting after the update.")
  }
}

// The real child: this same entry, in the same console, with an IPC channel for the hello.
export function forkServer(entry: string): (args: readonly string[]) => SupervisedChild {
  return (args) => {
    const child = fork(entry, [...args], { stdio: ["inherit", "inherit", "inherit", "ipc"], env: { ...process.env, [SUPERVISED_ENV]: "1" } })
    const exited = new Promise<number | null>((resolve) => {
      child.once("exit", (code) => resolve(code))
      child.once("error", () => resolve(1))
    })
    return {
      exited,
      send: (message) => {
        try {
          child.send(message)
        } catch {
          // The child already ended; its exit says how.
        }
      },
      onMessage: (listener) => void child.on("message", listener),
      kill: (signal) => void child.kill(signal),
    }
  }
}

const HELLO_WAIT_MS = 5000

// In the child: the parent's hello, or null when there is no parent or it said nothing in time.
export function receiveHello(processLike: Pick<NodeJS.Process, "send" | "once" | "removeListener">, env: NodeJS.ProcessEnv): Promise<ParentMessage | null> {
  const send = processLike.send?.bind(processLike)
  if (readEnv(env, SUPERVISED_ENV) !== "1" || send === undefined) return Promise.resolve(null)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      processLike.removeListener("message", listener)
      resolve(null)
    }, HELLO_WAIT_MS)
    const listener = (message: unknown): void => {
      clearTimeout(timer)
      resolve(isParentMessage(message) ? message : null)
    }
    processLike.once("message", listener)
    tell(send, { kind: "ready" })
  })
}

// To the parent, when there is one; a closed channel is ignored.
export function tell(send: NodeJS.Process["send"], message: ChildMessage): void {
  try {
    send?.(message)
  } catch {
    // The parent is gone; the disconnect ends this process.
  }
}

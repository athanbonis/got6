import { readFileSync, rmSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { connect } from "node:net"

const PROBE_TIMEOUT_MS = 1000
const MAX_PORT = 65535

type ServerInfo = { port: number; hookToken: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function parseServerInfo(raw: string): ServerInfo | null {
  try {
    const info: unknown = JSON.parse(raw)
    if (!isRecord(info) || typeof info.port !== "number" || !Number.isInteger(info.port)) return null
    if (info.port < 1 || info.port > MAX_PORT) return null
    if (typeof info.hookToken !== "string") return null
    return { port: info.port, hookToken: info.hookToken }
  } catch {
    return null
  }
}

function answers(port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port })
    const done = (result: boolean): void => {
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once("connect", () => done(true))
    socket.once("error", () => done(false))
  })
}

// The port of a live instance named by server.json, or null when the file is missing or stale.
export async function runningPort(serverFile: string, timeoutMs: number = PROBE_TIMEOUT_MS): Promise<number | null> {
  let raw: string
  try {
    raw = await readFile(serverFile, "utf8")
  } catch {
    return null
  }
  const info = parseServerInfo(raw)
  if (!info) return null
  return (await answers(info.port, timeoutMs)) ? info.port : null
}

export function alreadyRunningMessage(port: number, serverFile: string): string {
  return `Got6 is already running. Run got6 open to open it. (Port ${port}; if it is not running, delete ${serverFile} and start again.)`
}

// Sync so it can run in an exit handler; leaves a file another instance owns.
export function releaseServerFile(serverFile: string, hookToken: string): void {
  try {
    const info = parseServerInfo(readFileSync(serverFile, "utf8"))
    if (info?.hookToken === hookToken) rmSync(serverFile, { force: true })
  } catch {
    // Missing or unreadable file: nothing of ours to remove.
  }
}

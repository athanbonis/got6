import { isRecord } from "./guards.js"

// A terminal command typed as "!command" in the message box, run once by Got6 in a folder it knows.

export const MAX_SHELL_COMMAND = 4000
// Output sent to an agent with "Send to agent": its end, at most this long.
export const SEND_OUTPUT_CHARS = 12_000

// exit: it ended by itself; failed: it could not start; lost: Got6 stopped while it ran.
export type ShellEnd = "exit" | "stopped" | "timeout" | "failed" | "lost"
const ENDS: readonly ShellEnd[] = ["exit", "stopped", "timeout", "failed", "lost"]

export interface ShellRun {
  id: string
  workspaceId: string
  // The agent whose folder it ran in; null for the space's folder.
  paneId: string | null
  agentName: string | null
  command: string
  folder: string
  // When it started (ISO).
  at: string
  running: boolean
  // Null while running.
  end: ShellEnd | null
  // The exit code; null while running or when it did not exit by itself.
  code: number | null
  // How long it ran; null while running.
  ms: number | null
  // The end of the kept output; chars: all kept output; cut: characters dropped before what was kept.
  tail: string
  chars: number
  cut: number
  // Agents it was sent to, by pane id.
  sentTo: string[]
}

const nullableString = (value: unknown): boolean => value === null || typeof value === "string"
const nullableNumber = (value: unknown): boolean => value === null || (typeof value === "number" && Number.isFinite(value))
const count = (value: unknown): boolean => typeof value === "number" && Number.isInteger(value) && value >= 0

export function isShellRun(value: unknown): value is ShellRun {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.workspaceId === "string" &&
    nullableString(value.paneId) &&
    nullableString(value.agentName) &&
    typeof value.command === "string" &&
    typeof value.folder === "string" &&
    typeof value.at === "string" &&
    typeof value.running === "boolean" &&
    (value.end === null || ENDS.some((end) => end === value.end)) &&
    nullableNumber(value.code) &&
    nullableNumber(value.ms) &&
    typeof value.tail === "string" &&
    count(value.chars) &&
    count(value.cut) &&
    Array.isArray(value.sentTo) &&
    value.sentTo.every((pane) => typeof pane === "string")
  )
}

// The command to run, trimmed; null when empty, too long or not text.
export function checkShellCommand(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const command = raw.trim()
  if (command === "" || command.length > MAX_SHELL_COMMAND || command.includes("\u0000")) return null
  return command
}

export function durationText(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${total % 60}s`
}

// How it ended, in a few words; null while running.
export function endText(run: Pick<ShellRun, "end" | "code" | "ms">): string | null {
  if (run.end === null) return null
  const after = durationText(run.ms ?? 0)
  switch (run.end) {
    case "exit":
      return `Exit code ${run.code ?? "?"} after ${after}.`
    case "stopped":
      return `Stopped after ${after}.`
    case "timeout":
      return `Timed out after ${after}.`
    case "failed":
      return "Could not start."
    case "lost":
      return "Got6 stopped while it ran."
  }
}

// A fence longer than any run of backticks in the text.
function fenceFor(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  return "`".repeat(Math.max(3, longest + 1))
}

function fenced(text: string): string[] {
  const fence = fenceFor(text)
  return [fence, text, fence]
}

// What "Send to agent" sends: the folder, command, how it ended and the end of the output.
export function shellSendText(run: Pick<ShellRun, "folder" | "command" | "end" | "code" | "ms">, output: string): string {
  const trimmed = output.replace(/\s+$/, "")
  const kept = trimmed.length > SEND_OUTPUT_CHARS ? `[earlier output cut]\n${trimmed.slice(trimmed.length - SEND_OUTPUT_CHARS)}` : trimmed
  const ended = endText(run) ?? "Still running."
  const lines = [`I ran a command in ${run.folder}:`, ...fenced(run.command)]
  if (kept === "") return [...lines, `${ended} No output.`].join("\n")
  return [...lines, `${ended} Output:`, ...fenced(kept)].join("\n")
}

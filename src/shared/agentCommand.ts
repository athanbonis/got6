import { isRecord } from "./guards.js"

// One of an agent's own slash commands or skills, typed into it as "/name".
export interface AgentCommand {
  name: string
  description: string
  // A short label shown as written, such as "built-in" or "project skill".
  source: string
  argumentHint?: string
  // Set when running it drops the agent's work so far; shown before it is sent.
  warning?: string
  // A quiet word shown beside it, such as "may not work here".
  note?: string
  // Got6 does this itself instead of sending the command, so its own state stays right.
  got6?: Got6Action
}

// model and effort: the idle switch. rename: Got6's rename. fresh: end the session and start a new one.
export const GOT6_ACTIONS = ["model", "effort", "rename", "fresh"] as const
export type Got6Action = (typeof GOT6_ACTIONS)[number]

// The command word and what follows it, for text starting with "/"; null for anything else.
export function commandParts(text: string): { name: string; arg: string | null } | null {
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!match) return null
  const arg = (match[2] ?? "").trim()
  return { name: match[1], arg: arg === "" ? null : arg }
}

// Letters, digits and "-_.:" only, so a listed name is safe to type and cannot carry other text.
export const COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/

export function isAgentCommand(value: unknown): value is AgentCommand {
  if (!isRecord(value)) return false
  if (typeof value.name !== "string" || !COMMAND_NAME.test(value.name)) return false
  if (typeof value.description !== "string" || typeof value.source !== "string") return false
  if (value.argumentHint !== undefined && typeof value.argumentHint !== "string") return false
  if (value.note !== undefined && typeof value.note !== "string") return false
  if (value.got6 !== undefined && !GOT6_ACTIONS.some((action) => action === value.got6)) return false
  return value.warning === undefined || typeof value.warning === "string"
}

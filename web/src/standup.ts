import { apiFetch } from "./apiFetch.js"
import { isRecord } from "../../src/shared/guards.js"
import { SIGNED_OUT_STATUS, SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import { startsSpecialInput } from "../../src/shared/standupText.js"
import type { Message } from "../../src/shared/types.js"
import type { Receipt } from "./derive.js"

// Prompts of one standup are sent one after another; counted from the previous one, so a slow standup stays one line.
export const STANDUP_GROUP_MS = 60_000

export const STANDUP_BUSY_TEXT = "A stand-up is in progress. Try again in a moment."

export type StandupSkipReason = "busy" | "blocked" | "unsupported" | "failed" | "unconfirmed" | "limit"
export interface StandupAnswer {
  asked: string[]
  skipped: Array<{ name: string; reason: StandupSkipReason }>
}
export type StandupError = "too_soon" | "busy" | "in_progress" | "not_found" | "invalid" | "command" | "engine" | "network" | "signed_out" | "unknown"
export type StandupResult = ({ ok: true } & StandupAnswer) | { ok: false; error: StandupError }

const SKIP_REASONS: readonly StandupSkipReason[] = ["busy", "blocked", "unsupported", "failed", "unconfirmed", "limit"]

const ERROR_TEXT: Record<StandupError, string> = {
  too_soon: "A stand-up was just asked here. Wait a minute before asking again.",
  busy: "Something else is in progress right now. Try again in a moment.",
  in_progress: STANDUP_BUSY_TEXT,
  not_found: "This space is closed.",
  invalid: "That question can't be sent.",
  command: "A stand-up question can't start with /, ! or #.",
  engine: "The engine did not answer. Try again.",
  network: "The app did not answer. Try again.",
  signed_out: SIGNED_OUT_TEXT,
  unknown: "The stand-up could not be asked. Try again.",
}

// The shared guard answers busy with this reason while a standup holds it.
export function isStandupBusy(body: unknown): boolean {
  return isRecord(body) && body.error === "busy" && body.reason === "standup"
}

// The server's rule, checked here first so nothing is sent.
export function isCommandQuestion(text: string): boolean {
  return startsSpecialInput(text)
}

function isSkipped(value: unknown): value is StandupAnswer["skipped"][number] {
  return isRecord(value) && typeof value.name === "string" && SKIP_REASONS.some((reason) => reason === value.reason)
}

function isAnswer(value: unknown): value is StandupAnswer {
  return (
    isRecord(value) &&
    Array.isArray(value.asked) &&
    value.asked.every((name) => typeof name === "string") &&
    Array.isArray(value.skipped) &&
    value.skipped.every(isSkipped)
  )
}

export function standupResultFrom(status: number, body: unknown): StandupResult {
  if (status === SIGNED_OUT_STATUS) return { ok: false, error: "signed_out" }
  if (status === 200) return isAnswer(body) ? { ok: true, asked: body.asked, skipped: body.skipped } : { ok: false, error: "unknown" }
  const code = isRecord(body) ? body.error : undefined
  if (code === "too_soon") return { ok: false, error: "too_soon" }
  if (isStandupBusy(body)) return { ok: false, error: "in_progress" }
  if (code === "busy") return { ok: false, error: "busy" }
  if (code === "bad_text") return { ok: false, error: "command" }
  if (status === 404) return { ok: false, error: "not_found" }
  if (status === 400) return { ok: false, error: "invalid" }
  if (status === 502) return { ok: false, error: "engine" }
  return { ok: false, error: "unknown" }
}

// text null asks the standard standup question.
export async function askStandup(workspaceId: string, text: string | null): Promise<StandupResult> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/standup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(text === null ? {} : { text }),
    })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // A body that is not JSON leaves the status to decide.
    }
    return standupResultFrom(response.status, body)
  } catch {
    return { ok: false, error: "network" }
  }
}

export function standupErrorText(error: StandupError): string {
  return ERROR_TEXT[error]
}

export function standupSummary({ asked, skipped }: StandupAnswer): string {
  const unconfirmed = skipped.filter((skip) => skip.reason === "unconfirmed").map((skip) => skip.name)
  const others = skipped.filter((skip) => skip.reason !== "unconfirmed")
  if (asked.length === 0 && unconfirmed.length === 0) return "Nobody is free to answer right now."
  const parts: string[] = []
  if (asked.length > 0) parts.push(`Asked ${asked.join(", ")}.`)
  if (unconfirmed.length > 0) parts.push(`${unconfirmed.join(", ")} may have been asked (the engine did not confirm).`)
  if (others.length > 0) parts.push(`Skipped ${others.map((skip) => `${skip.name} (${skip.reason})`).join(", ")}.`)
  return parts.join(" ")
}

export interface StandupEntry {
  name: string
  receipt: Receipt | null
}

export function standupLine(text: string, entries: readonly StandupEntry[]): string {
  return `Stand-up: ${text} → ${entries.map((entry) => (entry.receipt === null ? entry.name : `${entry.name} (${entry.receipt})`)).join(", ")}`
}

export interface StandupGroups {
  // The prompts of each group, keyed by the group's first prompt.
  members: Map<string, Message[]>
  // Every other prompt of a group; shown only through the first.
  hidden: Set<string>
  leadOf: Map<string, string>
}

// One standup stores one prompt per agent; they show as one message.
export function standupGroups(messages: readonly Message[]): StandupGroups {
  const groups: StandupGroups = { members: new Map(), hidden: new Set(), leadOf: new Map() }
  const open = new Map<string, { lead: Message; last: Message; panes: Set<string> }>()
  for (const message of messages) {
    if (message.kind !== "prompt" || message.standup !== true) continue
    const key = `${message.workspaceId}\n${message.text}`
    const group = open.get(key)
    if (group !== undefined && !group.panes.has(message.paneId) && Date.parse(message.at) - Date.parse(group.last.at) < STANDUP_GROUP_MS) {
      group.panes.add(message.paneId)
      group.last = message
      groups.members.get(group.lead.id)?.push(message)
      groups.hidden.add(message.id)
      groups.leadOf.set(message.id, group.lead.id)
      continue
    }
    open.set(key, { lead: message, last: message, panes: new Set([message.paneId]) })
    groups.members.set(message.id, [message])
    groups.leadOf.set(message.id, message.id)
  }
  return groups
}

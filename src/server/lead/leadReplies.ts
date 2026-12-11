import { isRecord } from "../../shared/guards.js"
import { digestText } from "../../shared/digest.js"
import type { Message } from "../../shared/types.js"

// Lead desk: read_reply's range, an agent's replies since a time or its last few, in order and capped. Agent-neutral.

type Reply = Extract<Message, { kind: "reply" }>

export const MAX_LAST_REPLIES = 5
export const MAX_ONE_REPLY = 4_000
// A reply shows this much unless asked for more.
export const REPLY_PREVIEW = 600
export const MAX_REPLIES_TEXT = 12_000

// since: only replies after it; last: at most that many, the newest. Both null: the latest reply.
export interface ReplyRange {
  since: number | null
  last: number | null
  // Start this many characters into each reply (0 when absent).
  offset?: number
  // Up to MAX_ONE_REPLY characters of each reply instead of the preview.
  full?: boolean
}

export function checkReplyRange(args: unknown): { ok: true; range: ReplyRange } | { ok: false; error: string } {
  const input = isRecord(args) ? args : {}
  let since: number | null = null
  if (input.since !== undefined && input.since !== null && input.since !== "") {
    const parsed = typeof input.since === "string" && input.since.length <= 40 ? Date.parse(input.since) : Number.NaN
    if (Number.isNaN(parsed)) return { ok: false, error: "since: an ISO time, e.g. 2026-11-30T10:00:00Z." }
    since = parsed
  }
  let last: number | null = null
  if (input.last !== undefined && input.last !== null) {
    if (typeof input.last !== "number" || !Number.isInteger(input.last) || input.last < 1 || input.last > MAX_LAST_REPLIES) return { ok: false, error: `last: 1 to ${MAX_LAST_REPLIES}.` }
    last = input.last
  }
  let offset = 0
  if (input.offset !== undefined && input.offset !== null) {
    if (typeof input.offset !== "number" || !Number.isInteger(input.offset) || input.offset < 0) return { ok: false, error: "offset: a number of characters, 0 or more." }
    offset = input.offset
  }
  if (input.full !== undefined && input.full !== null && typeof input.full !== "boolean") return { ok: false, error: "full: true or false." }
  return { ok: true, range: { since, last, offset, full: input.full === true } }
}

function cap(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n[cut: ${text.length - max} more characters]` : text
}

// The reply from offset: the preview, or with full up to MAX_ONE_REPLY; what is left says how to read it.
export function replyPiece(text: string, range: ReplyRange): string {
  const offset = range.offset ?? 0
  const limit = range.full === true ? MAX_ONE_REPLY : REPLY_PREVIEW
  if (offset > 0 && offset >= text.length) return `[nothing past character ${offset}: the reply is ${text.length} characters]`
  const end = Math.min(text.length, offset + limit)
  const left = text.length - end
  const head = offset > 0 ? `[from character ${offset} of ${text.length}]\n` : ""
  return `${head}${text.slice(offset, end)}${left > 0 ? `\n[cut: ${left} more characters; read_reply again with offset ${end} for the rest${range.full === true ? "" : ", or full: true for more at once"}]` : ""}`
}

// The pane's replies in range, oldest first, and how many older ones in range were left out.
export function repliesInRange(messages: readonly Message[], paneId: string, range: ReplyRange): { replies: Reply[]; left: number } {
  const all = messages.filter((message): message is Reply => message.kind === "reply" && message.paneId === paneId && (range.since === null || Date.parse(message.at) > range.since))
  const sorted = [...all].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  const count = range.last ?? (range.since === null ? 1 : MAX_LAST_REPLIES)
  const replies = sorted.slice(-count)
  return { replies, left: sorted.length - replies.length }
}

// What read_reply counts: a reply with a digest block served as the digest, or asked for in full (a re-fetch).
export interface ReplyTraffic {
  digestRead(): void
  refetch(): void
}

// A reply as read_reply shows it: its digest block by default, the text in pieces when asked (full or offset).
// A reply without a block is shown as before and not counted.
function replyView(text: string, range: ReplyRange, traffic: ReplyTraffic | undefined): string {
  const digest = digestText(text)
  if (digest === null) return replyPiece(text, range)
  if (range.full !== true && (range.offset ?? 0) === 0) {
    traffic?.digestRead()
    return `${digest}\n[digest only; full: true for the whole reply]`
  }
  traffic?.refetch()
  return replyPiece(text, range)
}

export function repliesText(messages: readonly Message[], agent: { paneId: string; name: string }, space: string, range: ReplyRange, traffic?: ReplyTraffic): string {
  const { replies, left } = repliesInRange(messages, agent.paneId, range)
  if (replies.length === 0) return range.since === null ? `${agent.name} in ${space} has no reply yet.` : `${agent.name} in ${space} has no reply since then.`
  const latest = replies[0]
  if (range.since === null && range.last === null && latest) return `${agent.name} in ${space}, reply at ${latest.at}:\n\n${replyView(latest.text.trim(), range, traffic)}`
  const parts = replies.map((reply) => `--- reply at ${reply.at} ---\n${replyView(reply.text.trim(), range, traffic)}`)
  const head = [`${agent.name} in ${space}, ${replies.length} ${replies.length === 1 ? "reply" : "replies"}, oldest first${left > 0 ? ` (${left} earlier not shown)` : ""}:`]
  return cap([...head, ...parts].join("\n\n"), MAX_REPLIES_TEXT)
}

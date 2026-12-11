import { isRecord } from "../../shared/guards.js"
import type { Message } from "../../shared/types.js"

// The agent an extension action started. Pane ids get reused, so a reply counts only from this same agent, after at.
export interface StartedAgent {
  paneId: string
  name: string
  workspaceId: string
  // Known only when it was known at the start.
  sessionId?: string
  // ISO time it started.
  at: string
  // Its last full reply, kept so the panel still shows it once the agent closes.
  lastReply?: StartedReply
  // Closed or replaced in its pane: only lastReply is read; that pane is never matched again.
  ended?: true
}

export interface PaneAgent {
  paneId: string
  name: string
  workspaceId: string
}

export interface StartedReply {
  text: string
  at: string
}

// Plenty for a brief; a longer reply is cut.
export const MAX_REPLY_CHARS = 64 * 1024

const TEXT = /^[^\x00-\x1f\x7f]{1,200}$/

function parseReply(value: unknown): StartedReply | null {
  if (!isRecord(value) || typeof value.text !== "string" || typeof value.at !== "string" || Number.isNaN(Date.parse(value.at))) return null
  return { text: value.text.slice(0, MAX_REPLY_CHARS), at: value.at }
}

// A bare pane id from older files, or anything malformed, is null: dropped, so it reads no reply.
export function parseStartedAgent(value: unknown): StartedAgent | null {
  if (!isRecord(value)) return null
  const { paneId, name, workspaceId, sessionId, at, lastReply, ended } = value
  if (typeof paneId !== "string" || !TEXT.test(paneId) || typeof name !== "string" || !TEXT.test(name) || typeof workspaceId !== "string" || !TEXT.test(workspaceId)) return null
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return null
  if (sessionId !== undefined && (typeof sessionId !== "string" || !TEXT.test(sessionId))) return null
  const reply = parseReply(lastReply)
  return { paneId, name, workspaceId, ...(sessionId === undefined ? {} : { sessionId }), at, ...(reply === null ? {} : { lastReply: reply }), ...(ended === true ? { ended: true as const } : {}) }
}

const isSame = (started: StartedAgent, other: { name: string; workspaceId: string }): boolean => other.name === started.name && other.workspaceId === started.workspaceId

// Its last full reply since it started; null when none yet; "gone" when its pane is empty or holds another agent now.
// live: the agents now running, or null when unknown.
export function startedReply(messages: readonly Message[], started: StartedAgent, live: readonly PaneAgent[] | null): StartedReply | null | "gone" {
  if (started.ended === true) return "gone"
  if (live !== null) {
    const there = live.find((agent) => agent.paneId === started.paneId)
    if (there === undefined || !isSame(started, there)) return "gone"
  }
  const since = Date.parse(started.at)
  const after = messages.filter((message) => message.paneId === started.paneId && Date.parse(message.at) > since)
  const newest = after.at(-1)
  if (newest !== undefined && !isSame(started, { name: newest.agentName, workspaceId: newest.workspaceId })) return "gone"
  const reply = after.findLast(
    (message) =>
      message.kind === "reply" &&
      message.interim !== true &&
      isSame(started, { name: message.agentName, workspaceId: message.workspaceId }) &&
      (started.sessionId === undefined || message.sessionId === undefined || message.sessionId === started.sessionId),
  )
  return reply?.kind === "reply" ? { text: reply.text, at: reply.at } : null
}

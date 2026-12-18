import { isQuietReply } from "../../src/shared/quietReply.js"
import { saysStillRunning } from "../../src/shared/replyMarkers.js"
import { checkAgentName } from "../../src/shared/agentName.js"
import { ownerWait, waitsForYou } from "../../src/shared/needsYou.js"
import { SUPPORTED_AGENT_TYPES, type Agent, type Message } from "../../src/shared/types.js"
import { isUnreadMessage } from "../../src/shared/unread.js"
import { isWorking } from "./agentActivity.js"
import { sameStop, type Stop } from "./shortcuts.js"
import { teamWorkingText } from "./team.js"

export type ReplyMessage = Extract<Message, { kind: "reply" }>
export type TargetError = "pick_agent" | "unknown_agent" | "agent_gone" | "unsupported_agent"
export type Target = { paneId: string; body: string } | { error: TargetError }

// Only a long reply folds; below this it reads fine in full.
const FOLD_OVER_CHARS = 2000
const FOLD_OVER_LINES = 20
// What a folded reply shows.
const PREVIEW_LINES = 12
const PREVIEW_CHARS = 1200

function latestFor(paneId: string, messages: Message[]): Message | undefined {
  let latest: Message | undefined
  for (const message of messages) {
    if (message.paneId === paneId && (!latest || message.at >= latest.at)) latest = message
  }
  return latest
}

// The one rule for "waiting on you" lives in src/shared/needsYou.ts, shared with the lead's status.
export { waitsForYou }

export function needsYou(agent: Agent, messages: Message[], acknowledged: ReadonlySet<string>): boolean {
  // Stopped at its usage limit, it goes on by itself.
  if (agent.limitWait !== undefined && agent.status !== "blocked") return false
  return ownerWait(agent.status, latestFor(agent.paneId, messages), acknowledged, 0, agent.leadQueued?.at ?? null) !== null
}

// Agent messages in one space newer than when I last looked.
export function unreadCount(workspaceId: string, messages: Message[], lastSeen: string | null): number {
  return messages.filter((message) => message.workspaceId === workspaceId && isUnreadMessage(message, lastSeen)).length
}

export function activity(messages: Message[]): Message[] {
  return messages
    .filter((message) => message.kind !== "prompt")
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
}

export function isUnreadRow(message: Message, lastSeen: ReadonlyMap<string, string>): boolean {
  if (isQuietReply(message)) return false
  const seen = lastSeen.get(message.workspaceId)
  return seen === undefined || message.at > seen
}

export function activityUnreadCount(messages: Message[], lastSeen: ReadonlyMap<string, string>): number {
  return messages.filter((message) => message.kind !== "prompt" && isUnreadRow(message, lastSeen)).length
}

function targetOf(agent: Agent, body: string): Target {
  if (agent.gone) return { error: "agent_gone" }
  if (!SUPPORTED_AGENT_TYPES.includes(agent.agentType)) return { error: "unsupported_agent" }
  return { paneId: agent.paneId, body }
}

const MENTION_PUNCTUATION = ",:;!?"
const BODY_PUNCTUATION = ",:;!?."
const END_OR_SPACE = /^(\s|$)/

// The one rule for "@name" at the start; a ".", "-" or "_" before a name character makes a longer name.
export function startsWithMention(text: string, name: string): boolean {
  const mention = `@${name.toLowerCase()}`
  if (!text.toLowerCase().startsWith(mention)) return false
  const next = text.charAt(mention.length)
  if (next === "" || /\s/.test(next) || MENTION_PUNCTUATION.includes(next)) return true
  return next === "." && END_OR_SPACE.test(text.slice(mention.length + 1))
}

function mentioned(text: string, agents: Agent[]): { agent: Agent; rest: string } | null {
  let best: Agent | null = null
  for (const agent of agents) {
    if (startsWithMention(text, agent.name) && (!best || agent.name.length > best.name.length)) best = agent
  }
  if (!best) return null
  const rest = text.slice(best.name.length + 1)
  return { agent: best, rest: rest !== "" && BODY_PUNCTUATION.includes(rest.charAt(0)) ? rest.slice(1) : rest }
}

// The box's hint: with one live agent you just type; with several, @name picks one. `short` fits a phone's one line.
export function composerHint(channelLabel: string, agents: readonly Agent[], short = false): string {
  const live = agents.filter((agent) => !agent.gone)
  if (live.length === 1) return `Message ${live[0].name}`
  if (short && live.length > 1) return "@name, then your message"
  return live.length === 0 ? `Message ${channelLabel}` : `Message ${channelLabel}, @name to pick an agent`
}

export function resolveTarget(text: string, agents: Agent[]): Target {
  const trimmed = text.trim()
  if (trimmed.startsWith("@")) {
    const match = mentioned(trimmed, agents)
    return match ? targetOf(match.agent, match.rest.trim()) : { error: "unknown_agent" }
  }
  const live = agents.filter((agent) => !agent.gone)
  return live.length === 1 ? targetOf(live[0], trimmed) : { error: "pick_agent" }
}

// A long reply shows its start, behind a "more" toggle.
export function collapsedText(text: string): string | null {
  const trimmed = text.trim()
  const lines = trimmed.split(/\r?\n/)
  if (trimmed.length <= FOLD_OVER_CHARS && lines.filter((line) => line.trim() !== "").length <= FOLD_OVER_LINES) return null
  const start = lines.slice(0, PREVIEW_LINES).join("\n")
  return start.length > PREVIEW_CHARS ? `${start.slice(0, PREVIEW_CHARS)}…` : start
}

export function shouldMarkSeen(visible: boolean, newestAt: string | null, lastSeen: string | null): boolean {
  return visible && newestAt !== null && (lastSeen === null || newestAt > lastSeen)
}

// Text typed while a message was in flight must survive the send.
export function textAfterSend(current: string, sent: string): string {
  return current === sent ? "" : current
}

export function hasDetails(message: ReplyMessage): boolean {
  return message.transcriptPath !== ""
}

// Prompts their agent reported as taken in; changes when one more is.
export function takenCount(messages: readonly Message[]): number {
  return messages.filter((message) => message.kind === "prompt" && message.taken === true).length
}

export type Receipt = "sent" | "seen" | "queued"

function isLatestPrompt(prompt: Message, messages: Message[]): boolean {
  return !messages.some((message) => message.kind === "prompt" && message.paneId === prompt.paneId && message.at > prompt.at)
}

// "seen" (✓✓) is never a guess for a prompt whose agent reports taking it in (pickup): only that report, or a reply to a
// prompt nothing was ahead of. Other prompts go by the agent's status and replies.
export function receipt(prompt: Message, messages: Message[], agent: Agent | undefined): Receipt | null {
  if (prompt.kind !== "prompt" || !isLatestPrompt(prompt, messages)) return null
  const later = messages.filter((message) => message.paneId === prompt.paneId && message.kind !== "prompt" && message.at > prompt.at).length
  const working = agent !== undefined && !agent.gone && agent.status === "working"
  // An agent command may never get a reply, so it shows only while the agent works on it.
  if (prompt.command === true) return later === 0 && working && (prompt.pickup !== true || prompt.taken === true) ? "seen" : null
  if (prompt.pickup === true) return prompt.taken === true || (!prompt.queued && later > 0) ? "seen" : prompt.queued ? "queued" : "sent"
  // A reply proves the prompt was read, so it stays read.
  if (!prompt.queued) return later > 0 ? "seen" : working ? "seen" : "sent"
  if (later === 0) return "queued"
  // One reply may be the step the prompt waited behind; only working proves it was picked up.
  if (later === 1) return working ? "seen" : "sent"
  return "seen"
}

export function newAgentNameError(raw: string, members: Agent[]): "bad_name" | "name_taken" | null {
  const checked = checkAgentName(raw, members.filter((agent) => !agent.gone).map((agent) => agent.name))
  return checked.ok ? null : checked.error
}

// Ending closes the whole tab; the dialog says what else goes with it.
export function canEnd(agent: Agent): boolean {
  return !agent.gone && agent.tabId !== ""
}

// Only the mention token and at most one space or tab go; the rest is typed text.
const LEADING_MENTION = /^@[A-Za-z0-9._-]*[ \t]?/

// Puts @name in front of a draft without losing what was typed.
export function withMention(draft: string, name: string): string {
  if (!draft.trim()) return `@${name} `
  if (startsWithMention(draft, name)) return draft
  return `@${name} ${draft.startsWith("@") ? draft.replace(LEADING_MENTION, "") : draft}`
}

export type PendingMention = { spaceId: string; name: string; from: Stop }

// A mention waits for its channel to open; any other navigation or a missing space drops it.
export function keepMention(mention: PendingMention, spaceIds: readonly string[], current: Stop): boolean {
  if (!spaceIds.includes(mention.spaceId)) return false
  const atTarget = current.view === "space" && current.id === mention.spaceId
  return atTarget || sameStop(current, mention.from)
}

export function workingOnMyPrompt(agents: Agent[], messages: Message[]): Agent[] {
  return agents.filter((agent) => !agent.gone && agent.status === "working" && latestFor(agent.paneId, messages)?.kind === "prompt")
}

export function workingText(agents: Agent[]): string {
  const names = agents.map((agent) => agent.name)
  if (names.length === 1) return `${names[0]} is working…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are working…`
  const others = names.length - 2
  return `${names[0]}, ${names[1]} and ${others} ${others === 1 ? "other" : "others"} are working…`
}

const SHOWN_SUBAGENT_TYPES = 3

function subagentCount(count: number): string {
  return `${count} ${count === 1 ? "sub-agent" : "sub-agents"}`
}

function subagentTypes(types: string[]): string {
  const shown = types.slice(0, SHOWN_SUBAGENT_TYPES).join(", ")
  const more = types.length - SHOWN_SUBAGENT_TYPES
  return more > 0 ? `${shown} +${more}` : shown
}

// Its turn ended, but its last reply says the work goes on ("(running)"); never the lead, whose chat has its own Shell.
export function workStillRuns(agent: Agent, messages: Message[]): boolean {
  return !agent.gone && agent.deskLead !== true && agent.status === "idle" && agent.limitWait === undefined && saysStillRunning(latestFor(agent.paneId, messages))
}

// The line above the composer: agents on my prompt, then agents with running subagents, then those whose work still runs.
export function workingLineText(members: Agent[], messages: Message[]): string | null {
  const mine = workingOnMyPrompt(members, messages)
  const parts: string[] = []
  const plain = mine.filter((agent) => agent.subagents.length === 0)
  if (plain.length > 0) parts.push(workingText(plain))
  for (const agent of members) {
    if (agent.gone || agent.subagents.length === 0) continue
    const count = subagentCount(agent.subagents.length)
    parts.push(
      agent.delegate
        ? teamWorkingText(agent)
        : mine.includes(agent)
        ? `${agent.name} is working with ${count}…`
        : `${agent.name} is waiting on ${count} (${subagentTypes(agent.subagents)})`,
    )
  }
  for (const agent of members) if (agent.subagents.length === 0 && workStillRuns(agent, messages)) parts.push(`${agent.name}'s work is still running`)
  return parts.length > 0 ? parts.join(" · ") : null
}

export type DotState = "working" | "needs" | "idle" | "closed"

export function dotState(agent: Agent | undefined, messages: Message[], acknowledged: ReadonlySet<string>): DotState {
  if (!agent || agent.gone) return "closed"
  if (needsYou(agent, messages, acknowledged)) return "needs"
  return isWorking(agent) || workStillRuns(agent, messages) ? "working" : "idle"
}

// From the prompt a reply answers first to that reply; null for a later reply to the same prompt.
export function workedMs(reply: ReplyMessage, messages: readonly Message[]): number | null {
  const index = messages.findIndex((message) => message.id === reply.id)
  const before = messages.slice(0, Math.max(index, 0)).findLast((message) => message.paneId === reply.paneId && message.kind !== "blocked")
  return before?.kind === "prompt" ? Date.parse(reply.at) - Date.parse(before.at) : null
}

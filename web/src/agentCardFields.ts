import { shownReplyText } from "../../src/shared/replyMarkers.js"
import type { Agent, AgentFolder, Message, Space } from "../../src/shared/types.js"
import { isWorking } from "./agentActivity.js"
import { agentTagText, modelTag } from "./agentControls.js"
import { withAccountTag } from "./accountsView.js"
import { avatarContextTip, type AvatarContextTip } from "./avatarContext.js"
import { contextLimitFor } from "./usage.js"
import { branchPrView, type BranchPrView } from "./branchPr.js"
import { waitsForYou } from "./derive.js"
import { durationWords } from "./format.js"
import { helperSummary } from "./helperChip.js"
import { memText } from "./resourceView.js"
import { limitWaitText } from "./limitWait.js"
import { spaceHasRepo } from "./spaceHasRepo.js"

export type CardState = "working" | "waiting" | "blocked" | "idle" | "sleeping" | "queued" | "limit" | "closed"

export interface AgentCardFields {
  name: string
  tag: string | null
  status: { state: CardState; text: string }
  // The sleeping lines: when it slept, how it wakes, what it freed; none when awake.
  sleepLines: string[]
  // The queued lines: which command waits, for whom, how long; none when nothing waits.
  queueLines: string[]
  context: AvatarContextTip
  // "repo · branch", marked when a worktree, or the folder name; path is the full folder.
  place: string | null
  path: string | null
  // The branch and its PR; null when not on a branch.
  branch: BranchPrView | null
  space: string | null
  running: string | null
  helpers: string | null
  lastLine: string | null
}

export interface CardInput {
  agent: Agent
  kind: string | null
  space: Space | undefined
  messages: Message[]
  acknowledged: ReadonlySet<string>
  now: number
}

const LAST_LINE_MAX = 140
const MINUTE_MS = 60_000

interface PaneMessages {
  first?: Message
  last?: Message
  lastPrompt?: Message
  lastReply?: Extract<Message, { kind: "reply" }>
}

function paneMessages(paneId: string, messages: Message[]): PaneMessages {
  const found: PaneMessages = {}
  for (const message of messages) {
    if (message.paneId !== paneId) continue
    if (!found.first || message.at < found.first.at) found.first = message
    if (!found.last || message.at >= found.last.at) found.last = message
    if (message.kind === "prompt" && (!found.lastPrompt || message.at >= found.lastPrompt.at)) found.lastPrompt = message
    if (message.kind === "reply" && (!found.lastReply || message.at >= found.lastReply.at)) found.lastReply = message
  }
  return found
}

function since(at: string, now: number): string {
  return durationWords(now - Date.parse(at))
}

function cardStatus(agent: Agent, pane: PaneMessages, acknowledged: ReadonlySet<string>, now: number): AgentCardFields["status"] {
  if (agent.gone) return { state: "closed", text: "closed" }
  if (agent.status === "blocked" || pane.last?.kind === "blocked") return { state: "blocked", text: "blocked, needs you" }
  if (agent.limitWait !== undefined && !isWorking(agent)) return { state: "limit", text: limitWaitText(agent.limitWait, now) }
  // A lead message queued after it answers it, as in "Needs you".
  const answered = pane.last !== undefined && agent.leadQueued !== undefined && agent.leadQueued.at >= pane.last.at
  if (pane.last && !answered && waitsForYou(pane.last, acknowledged)) return { state: "waiting", text: `waiting on you for ${since(pane.last.at, now)}` }
  if (agent.queued !== undefined) return { state: "queued", text: "Queued" }
  if (isWorking(agent)) {
    const turn = pane.last?.kind === "prompt" ? pane.last : undefined
    return { state: "working", text: turn ? `working for ${since(turn.at, now)}` : "working" }
  }
  if (agent.sleeping !== undefined) return { state: "sleeping", text: "Sleeping" }
  return { state: "idle", text: "idle" }
}

export function sleepLines(agent: Pick<Agent, "sleeping">): string[] {
  const asleep = agent.sleeping
  if (asleep === undefined) return []
  const after = asleep.afterMinutes === undefined ? "a while" : `${asleep.afterMinutes} min`
  return [`Slept after ${after} idle. Context saved.`, "Wakes when you send a message.", ...(asleep.savedBytes === null ? [] : [`Freed about ${memText(asleep.savedBytes)}.`])]
}

export function queueLines(agent: Pick<Agent, "queued">, now: number): string[] {
  const wait = agent.queued
  if (wait === undefined) return []
  const who = wait.waitingFor.length === 0 ? "" : ` Waiting for ${wait.waitingFor.join(", ")} to finish.`
  return [`${wait.command} is waiting for a free slot.${who} ${wait.busy} of ${wait.slots} slots busy.`, `Waiting ${durationWords(now - Date.parse(wait.at))}`]
}

function baseName(folder: string): string {
  const parts = folder.split(/[\\/]+/).filter((part) => part !== "")
  return parts.at(-1) ?? folder
}

export function placeLabel(cwd: string, folder: AgentFolder | null | undefined): string | null {
  if (cwd === "") return null
  if (!folder) return baseName(cwd)
  const name = folder.branch === null ? folder.repo : `${folder.repo} · ${folder.branch}`
  return folder.isWorktree ? `${name} (worktree)` : name
}

// The engine reports no start time, so the agent's first message is a lower bound.
export function runningText(firstAt: string | null, now: number): string | null {
  if (firstAt === null) return null
  const ms = now - Date.parse(firstAt)
  return ms < MINUTE_MS ? "under a min" : `${durationWords(ms)} or more`
}

export function lastLineOf(text: string): string | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "")
  const line = lines.at(-1)
  if (line === undefined) return null
  return line.length > LAST_LINE_MAX ? `${line.slice(0, LAST_LINE_MAX - 1)}…` : line
}

export function agentCardFields({ agent, kind, space, messages, acknowledged, now }: CardInput): AgentCardFields {
  const pane = paneMessages(agent.paneId, messages)
  return {
    name: agent.name,
    tag: withAccountTag(agentTagText(kind, modelTag(agent)), agent.account),
    status: cardStatus(agent, pane, acknowledged, now),
    sleepLines: sleepLines(agent),
    queueLines: queueLines(agent, now),
    context: avatarContextTip(agent.usage, now, contextLimitFor(agent, space?.autoHandoverOff !== true)),
    place: placeLabel(agent.cwd, agent.folder),
    path: agent.cwd === "" ? null : agent.cwd,
    // No repo in the space: no branch or PR line.
    branch: spaceHasRepo(space) ? branchPrView(agent) : null,
    space: space ? `${space.label}` : null,
    running: agent.gone ? null : runningText(pane.first?.at ?? null, now),
    helpers: helperSummary(agent)?.rowText ?? null,
    lastLine: pane.lastReply ? lastLineOf(shownReplyText(pane.lastReply.text)) : null,
  }
}

export interface Box {
  width: number
  height: number
}

const MARGIN = 8

// Right of the sidebar and level with the row, kept inside the viewport.
export function cardPosition(row: { top: number; bottom: number }, sidebarRight: number, card: Box, viewport: Box): { left: number; top: number } {
  const left = Math.max(MARGIN, Math.min(sidebarRight + MARGIN, viewport.width - MARGIN - card.width))
  const top = Math.max(MARGIN, Math.min(row.top, viewport.height - MARGIN - card.height))
  return { left, top }
}

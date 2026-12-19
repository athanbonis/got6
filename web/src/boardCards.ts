import { findPrUrls } from "../../src/shared/prLinks.js"
import { isPrUrl } from "../../src/shared/prUrl.js"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { lastLineOf } from "./agentCardFields.js"
import { branchPrView, type PrLink } from "./branchPr.js"
import { spaceHasRepo } from "./spaceHasRepo.js"
import { dotState, type DotState } from "./derive.js"
import { durationWords } from "./format.js"
import { helperSummary } from "./helperChip.js"
import { promptAuthor } from "./leadDesk.js"
import { contextLabel } from "./usage.js"

export type BoardColumn = "needs" | "working" | "done"

export interface BoardCard {
  paneId: string
  spaceId: string
  name: string
  avatar: Agent["avatar"]
  space: string
  column: BoardColumn
  closed: boolean
  // Time since the pane's last message; null when it has none.
  since: string | null
  summary: string | null
  pr: PrLink | null
  helpers: string | null
  model: string | null
  // How full the context is, Working cards only: there is no real progress number.
  context: { percent: number; label: string } | null
  lastAt: number
}

export interface BoardInput {
  agents: Agent[]
  spaces: Space[]
  messages: Message[]
  acknowledged: ReadonlySet<string>
  now: number
}

const COLUMN_OF: Record<DotState, BoardColumn> = { needs: "needs", working: "working", idle: "done", closed: "done" }

function byPane(messages: Message[]): Map<string, Message[]> {
  const panes = new Map<string, Message[]>()
  for (const message of messages) {
    const list = panes.get(message.paneId)
    if (list) list.push(message)
    else panes.set(message.paneId, [message])
  }
  return panes
}

function latestOf(messages: readonly Message[]): Message | undefined {
  let latest: Message | undefined
  for (const message of messages) if (!latest || message.at >= latest.at) latest = message
  return latest
}

function firstLine(text: string): string | null {
  const line = text.split(/\r?\n/).find((part) => part.trim() !== "")
  return line === undefined ? null : lastLineOf(line)
}

function summaryOf(latest: Message | undefined): string | null {
  if (!latest) return null
  if (latest.kind === "blocked") return "Waiting for your permission or answer"
  if (latest.kind === "prompt") {
    const line = firstLine(latest.text)
    return line === null ? null : `${promptAuthor(latest, "You")}: ${line}`
  }
  return lastLineOf(latest.text)
}

// Replies looked at for a PR link when the server has none.
const PR_REPLIES = 5

function prFromReplies(messages: readonly Message[]): PrLink | null {
  const replies = messages.filter((message) => message.kind === "reply").sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  for (const message of replies.slice(0, PR_REPLIES)) {
    const urls = findPrUrls(message.text).filter(isPrUrl)
    const url = urls[urls.length - 1]
    if (url !== undefined) return { label: `PR #${url.slice(url.lastIndexOf("/") + 1)}`, url, title: url }
  }
  return null
}

function contextOf(agent: Agent, column: BoardColumn): BoardCard["context"] {
  const percent = agent.usage?.contextPercent ?? null
  if (column !== "working" || agent.usage === null || percent === null) return null
  return { percent: Math.min(100, Math.max(0, percent)), label: contextLabel(percent) }
}

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString()
}

function cardOf(agent: Agent, space: Space, messages: readonly Message[], input: BoardInput): BoardCard | null {
  const latest = latestOf(messages)
  const lastAt = latest ? Date.parse(latest.at) : 0
  // A closed agent stays on the board for the day it was last heard from.
  if (agent.gone && (!latest || !sameDay(lastAt, input.now))) return null
  const pr = branchPrView(agent)?.pr
  const column = COLUMN_OF[dotState(agent, [...messages], input.acknowledged)]
  return {
    paneId: agent.paneId,
    spaceId: space.id,
    name: agent.name,
    avatar: agent.avatar,
    space: space.label,
    column,
    closed: agent.gone,
    since: latest ? durationWords(input.now - lastAt) : null,
    summary: summaryOf(latest),
    pr: !spaceHasRepo(space) ? null : pr && pr !== "none" ? pr : prFromReplies(messages),
    helpers: helperSummary(agent)?.label ?? null,
    model: agent.model,
    context: contextOf(agent, column),
    lastAt,
  }
}

// Every agent of an open space as a card; the column follows the same rules as the status dot.
export function boardCards(input: BoardInput): BoardCard[] {
  const spaces = new Map(input.spaces.map((space) => [space.id, space]))
  const panes = byPane(input.messages)
  const cards: BoardCard[] = []
  for (const agent of input.agents) {
    const space = spaces.get(agent.workspaceId)
    if (!space) continue
    const card = cardOf(agent, space, panes.get(agent.paneId) ?? [], input)
    if (card) cards.push(card)
  }
  return cards
}

export function replyPlaceholder(agentName: string): string {
  return `Reply to ${agentName}`
}

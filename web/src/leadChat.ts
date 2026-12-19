import { aboutCardPrefix, type Decision } from "../../src/shared/leadDesk.js"
import type { DoneEntry } from "../../src/shared/leadDone.js"
import type { Message, Note, NoteHandover, PendingPermission, Space } from "../../src/shared/types.js"
import { isGoodRestart } from "../../src/shared/handoverLine.js"
import { inputFromDescription, toolLabel } from "../../src/shared/toolLabel.js"
import type { BoardCard } from "./boardCards.js"
import { doneNewestFirst } from "./leadDesk.js"
import { cardTime, isOwnerCard, type HomeCard, type HomeSections } from "./leadHome.js"
import { monogram, tileHue } from "./projectTile.js"

// The Lead tab as a chat with the lead: pure helpers for the stream, the cards in it, the projects rail and the first run.

// A card in the chat: an open one, or an answered one shrunk to a line.
export type ChatCard = HomeCard | { kind: "answered"; key: string; decision: Decision; at: number }

// What the chat shows besides messages: what the lead did, and cards, each at its time.
export type StreamItem = { kind: "event"; key: string; at: number; entry: DoneEntry } | { kind: "card"; key: string; at: number; card: ChatCard }

// anchor: where it sits among the messages, the time of the lead message it groups under.
export type StreamLine = (StreamItem & { anchor: number }) | { kind: "more"; key: string; at: number; anchor: number; count: number; open: boolean }

// A run of the lead's actions longer than this folds behind "N more".
export const RUN_FOLD = 5

// Every open card on the page, then the answered ones.
export function chatCards(sections: HomeSections, decisions: readonly Decision[]): ChatCard[] {
  const whenever: HomeCard[] = sections.whenever.map((decision) => ({ kind: "decision", key: `card-${decision.id}`, decision, at: cardTime(decision) }))
  const answered: ChatCard[] = decisions
    .filter((decision) => decision.answer !== null)
    .map((decision) => ({ kind: "answered", key: `card-${decision.id}`, decision, at: cardTime(decision) }))
  return [...sections.blocking, ...sections.today, ...whenever, ...answered]
}

export function streamItems(cards: readonly ChatCard[], entries: readonly DoneEntry[]): StreamItem[] {
  const events = entries.flatMap((entry, index): StreamItem[] => {
    const at = Date.parse(entry.at)
    return Number.isFinite(at) ? [{ kind: "event", key: `done-${entry.at}-${index}`, at, entry }] : []
  })
  return [...events, ...cards.map((card): StreamItem => ({ kind: "card", key: card.key, at: card.at, card }))]
}

// The latest lead message at or before at; null before the first.
function leadBefore(at: number, leadTimes: readonly number[]): number | null {
  let anchor: number | null = null
  for (const time of leadTimes) if (time <= at && (anchor === null || time > anchor)) anchor = time
  return anchor
}

// Items in time order, each grouped under the nearest lead message before it; runs of actions past fold show "N more".
export function leadStream(items: readonly StreamItem[], leadTimes: readonly number[], open: ReadonlySet<string>, fold = RUN_FOLD): StreamLine[] {
  const sorted = [...items].sort((a, b) => a.at - b.at)
  const out: StreamLine[] = []
  let run: (StreamItem & { anchor: number })[] = []
  let runGroup: number | null = null
  const flush = (): void => {
    if (run.length > fold) {
      const first = run[0]
      const key = `more-${first.key}`
      const shown = open.has(key) ? run : run.slice(0, fold)
      const last = run[run.length - 1]
      out.push(...shown, { kind: "more", key, at: last.at, anchor: last.anchor, count: run.length - fold, open: open.has(key) })
    } else out.push(...run)
    run = []
  }
  for (const item of sorted) {
    const group = leadBefore(item.at, leadTimes)
    const line = { ...item, anchor: group ?? item.at }
    if (item.kind === "event" && (run.length === 0 || runGroup === group)) {
      run.push(line)
      runGroup = group
      continue
    }
    flush()
    runGroup = group
    if (item.kind === "event") run.push(line)
    else out.push(line)
  }
  flush()
  return out
}

// Status rows that land within this of the one before show as one group.
export const BURST_MS = 30_000

// What the lead did, newest first; entries within gap of the next one up group as one burst, oldest first inside.
export function doneBursts(entries: readonly DoneEntry[], gap = BURST_MS): DoneEntry[][] {
  const out: DoneEntry[][] = []
  for (const entry of doneNewestFirst(entries)) {
    const group = out.at(-1)
    const later = group === undefined ? Number.NaN : Date.parse(group[0].at)
    if (group !== undefined && later - Date.parse(entry.at) <= gap) group.unshift(entry)
    else out.push([entry])
  }
  return out
}

export type EventIcon = "pr" | "play" | "hand" | "check" | "folder" | "repo" | "stop" | "dot"

// The small icon before an action line.
export function eventIcon(entry: Pick<DoneEntry, "tool" | "result" | "summary">): EventIcon {
  const tool = entry.tool
  if (/\bPR\b/.test(entry.summary) && /\bopened\b/i.test(entry.summary)) return "pr"
  if (tool === "start_agent" || entry.result === "started") return "play"
  if (tool === "end_agent" || entry.result === "ended") return "stop"
  if (tool === "send_task" || entry.result === "sent" || entry.result === "queued") return "hand"
  if (/space/.test(tool)) return "folder"
  if (/repo/.test(tool)) return "repo"
  if (entry.result === "done" || entry.result === "answered") return "check"
  return "dot"
}

// The link sits on the name where the line already says it, else after the line.
export function linkInLine(summary: string, label: string): { before: string; after: string } | null {
  const at = label === "" ? -1 : summary.indexOf(label)
  return at < 0 ? null : { before: summary.slice(0, at), after: summary.slice(at + label.length) }
}

// "You chose X · sent to Y" for an answered card.
export function answeredLine(decision: Pick<Decision, "answer" | "options" | "raisedBy" | "about" | "delivery">, leadName: string): { choice: string; to: string } {
  const answer = decision.answer
  const choice = answer === null ? "" : answer.option === null ? (answer.text ?? "your answer") : (decision.options[answer.option] ?? "an option")
  const name = decision.raisedBy?.name ?? decision.about.agent ?? leadName
  if (decision.delivery?.state === "dropped") return { choice, to: `not sent to ${name}` }
  if (decision.delivery?.state === "queued" || decision.delivery?.state === "sending") return { choice, to: `going to ${name}` }
  return { choice, to: `sent to ${name}` }
}

// Blocking means an agent waits: a Permission or a blocking card.
export function isBlockingCard(card: ChatCard): boolean {
  if (card.kind === "ask") return true
  return card.kind === "decision" && card.decision.priority === "blocking"
}

export interface DockLine {
  key: string
  kind: "Permission" | "Decision"
  blocking: boolean
  title: string
}

export const DOCK_SHOWN = 3

// The dock over the box: open items, blocking first, newest first; three, then "N more".
export function dockLines(cards: readonly ChatCard[], open: boolean, max = DOCK_SHOWN): { lines: DockLine[]; more: number } {
  const items = cards
    .filter((card) => card.kind !== "answered")
    .map((card) => ({ card, blocking: isBlockingCard(card) }))
    .sort((a, b) => Number(b.blocking) - Number(a.blocking) || b.card.at - a.card.at)
    .map(({ card, blocking }): DockLine => ({ key: card.key, kind: card.kind === "ask" ? "Permission" : "Decision", blocking, title: dockTitle(card) }))
  const lines = open ? items : items.slice(0, max)
  return { lines, more: items.length - lines.length }
}

function dockTitle(card: ChatCard): string {
  switch (card.kind) {
    case "ask":
      return `${card.agent} wants to ${toolLabel(card.ask.toolName, inputFromDescription(card.ask.description))}`
    default:
      return card.decision.title
  }
}

// Where a card sits in the stream, for the dock to scroll to.
export function cardDomId(key: string): string {
  return `lead-${key}`
}

// "Other…" puts "About <card>: " in front of what is in the box; nothing typed is lost.
export function withPrefix(text: string, prefix: string): string {
  if (text.startsWith(prefix)) return text
  return text.trim() === "" ? prefix : `${prefix}${text}`
}

// The same prefix the server looks for to close the card once the message is sent.
export const otherPrefix = aboutCardPrefix

export type ProjectTone = "needs" | "ok" | "idle"

export interface ProjectLine {
  id: string
  name: string
  tone: ProjectTone
  // The space's emoji, or "" when it has none.
  emoji: string
  // The letters of its tile and the tile's hue; used when there is no emoji.
  mono: string
  hue: number
  // A word, never a count and never blank: Permission, Decision, Working or Idle.
  state: "Permission" | "Decision" | "Working" | "Idle"
}

export interface ProjectInput {
  spaces: readonly Pick<Space, "id" | "label" | "emoji">[]
  deskId: string | null
  cards: readonly Pick<BoardCard, "spaceId" | "paneId" | "column" | "closed" | "helpers">[]
  asks: readonly Pick<PendingPermission, "paneId">[]
  decisions: readonly Pick<Decision, "about" | "answer" | "closed" | "options">[]
}

const TONE_ORDER: Record<ProjectTone, number> = { needs: 0, ok: 1, idle: 2 }

// One line per space but the desk: those that need the owner first, then working, then idle.
// Only an Allow/Deny or an open card with options needs the owner. An agent working or with helpers running is Working,
// even while its last reply waits; anything else is Idle.
export function projectLines(input: ProjectInput): ProjectLine[] {
  const shown = input.spaces.filter((space) => space.id !== input.deskId)
  const names = shown.map((space) => space.label)
  const lines = shown
    .map((space): ProjectLine => {
      const cards = input.cards.filter((card) => card.spaceId === space.id && !card.closed)
      const panes = new Set(cards.map((card) => card.paneId))
      const base = { id: space.id, name: space.label, emoji: space.emoji ?? "", mono: monogram(space.label, names), hue: tileHue(space.label) }
      if (input.asks.some((ask) => panes.has(ask.paneId))) return { ...base, tone: "needs", state: "Permission" }
      const open = input.decisions.some((decision) => isOwnerCard(decision) && decision.about.workspaceId === space.id)
      if (open) return { ...base, tone: "needs", state: "Decision" }
      // Running helpers count as working, even when the agent itself looks idle.
      if (cards.some((card) => card.column === "working" || card.helpers !== null)) return { ...base, tone: "ok", state: "Working" }
      return { ...base, tone: "idle", state: "Idle" }
    })
  return lines.map((line, index) => ({ line, index })).sort((a, b) => TONE_ORDER[a.line.tone] - TONE_ORDER[b.line.tone] || a.index - b.index).map(({ line }) => line)
}

// First run: no space but the desk, nothing from the lead yet, and nothing sent from here.
// Never while the engine is down: empty lists then mean nothing is known, not a new install.
export function isFirstRun(spaces: readonly Pick<Space, "id">[], deskId: string | null, leadMessages: number, sent: boolean, engineUp = true): boolean {
  return engineUp && !sent && leadMessages === 0 && spaces.every((space) => space.id === deskId)
}

export const FIRST_RUN_EXAMPLES: readonly string[] = [
  "Set up a space for org/billing and fix the flaky tests",
  "Review my open PRs and tell me what's ready",
  "Bump dependencies in org/web, one PR",
]

const RAIL_KEY = "got6:leadRail"

type RailStore = Pick<Storage, "getItem" | "setItem">

export function readRailFolded(store: RailStore | null): boolean {
  try {
    return store?.getItem(RAIL_KEY) === "folded"
  } catch {
    return false
  }
}

export function writeRailFolded(store: RailStore | null, folded: boolean): void {
  try {
    store?.setItem(RAIL_KEY, folded ? "folded" : "open")
  } catch {
    // Not kept; the rail opens next time.
  }
}

// Landing: back on Lead after this long away, the calm view opens at the bottom of the chat.
export const LANDING_AWAY_MS = 30 * 60_000

export function landingDue(lastSeen: number | null, now: number, awayMs = LANDING_AWAY_MS): boolean {
  return lastSeen === null || now - lastSeen >= awayMs
}

// The permission the calm view gives way to: the oldest waiting ask, so its Allow / Deny shows (#82).
export function landingAskKey(cards: readonly ChatCard[]): string | null {
  return cards.filter((card) => card.kind === "ask").sort((a, b) => a.at - b.at)[0]?.key ?? null
}

const SEEN_KEY = "got6:leadSeen"

export function readLeadSeen(store: RailStore | null): number | null {
  try {
    const value = Number(store?.getItem(SEEN_KEY) ?? "")
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

// The lead's first message since Lead was last on screen; null when nothing is new or Lead was never seen.
export function leadNewId(messages: readonly Pick<Message, "id" | "kind" | "at">[], seenAt: number | null): string | null {
  if (seenAt === null) return null
  const seen = new Date(seenAt).toISOString()
  return messages.find((message) => message.kind !== "prompt" && message.at > seen)?.id ?? null
}

export function writeLeadSeen(store: RailStore | null, at: number): void {
  try {
    store?.setItem(SEEN_KEY, String(at))
  } catch {
    // Not kept; the next visit lands on the calm view.
  }
}

// "Earlier · 3 open · last at 11:48"; with nothing open, "nothing open".
// The landing's line back to the chat: "Chat", the open count when there is one, the last message's time.
export function backParts(open: number, lastAt: string | null): string[] {
  return ["Chat", ...(open > 0 ? [`${open} open`] : []), ...(lastAt === null ? [] : [lastAt])]
}

export const LANDING_SUGGESTIONS: readonly string[] = ["Review my open PRs and tell me what's ready", "What happened overnight?"]

// Notes from before lead actions were marked: the lines its send path, start and end wrote into the desk.
const OLD_LEAD_ACTION = /^(Sent to .+ in .+: "|Queued for .+ in .+ \(#\d+\)\.$|Started .+ in .+\.$|Ended .+ in .+\.$|Sent the plan to )/

// Unmarked answer-delivery lines from before: '"<card>": <answer>. Queued for …' and the like (answerNoteText).
const OLD_ANSWER_NOTE = /^"[\s\S]+": [\s\S]+\. (Decision recorded\.|Sent to .+\.|Queued for .+; it goes when .+ is free\.|Not delivered to .+: [\s\S]+\.|Got6 could not confirm it reached .+; don't send it again\.)$/

// The Lead chat shows the lead and the owner, not the plumbing of what the lead did or how an answer went (kept on the Activity page).
export function leadChatNotes<T extends Pick<Note, "text" | "leadAction"> & { handover?: Pick<NoteHandover, "kind"> }>(notes: readonly T[]): T[] {
  return notes
    .filter((note) => note.leadAction !== true && note.handover?.kind !== "ask" && !OLD_LEAD_ACTION.test(note.text) && !OLD_ANSWER_NOTE.test(note.text))
    .map((note) => ({ ...note, text: quietNoteText(note.text) }))
}

// The Lead chat shows no text Got6 wrote to the lead itself (a handover's ask and first message).
export function withoutSystemPrompts<T extends Pick<Message, "kind"> & { system?: boolean }>(messages: readonly T[]): T[] {
  return messages.filter((message) => !(message.kind === "prompt" && message.system === true))
}

// The lines the Lead chat draws. A good restart has none, but its note stays in the list the chat folds messages by.
export function leadChatLines<T extends Pick<Note, "text"> & { handover?: Pick<NoteHandover, "kind" | "issue"> }>(notes: readonly T[]): T[] {
  return notes.filter((note) => !isGoodRestart(note))
}

// Card titles in the chat's event lines stay short: cut at 40 characters with an ellipsis.
export const TITLE_MAX = 40
export function shortTitle(title: string): string {
  const one = title.trim().replace(/\s+/g, " ")
  return one.length <= TITLE_MAX ? one : `${one.slice(0, TITLE_MAX - 1).trimEnd()}…`
}

const WITHDREW = /^[^"]*? withdrew "([\s\S]*?)"(?::[\s\S]*|\.)?$/

// The quiet one-line form of a note: a withdrawn card is "Card closed: <short title>" (the full reason stays in the space's Activity).
export function quietNoteText(text: string): string {
  const withdrew = WITHDREW.exec(text.trim())
  return withdrew ? `Card closed: ${shortTitle(withdrew[1] ?? "")}` : text.trim()
}

export interface LeadHealth {
  // The Lead desk is on.
  deskOn: boolean
  // Undefined while its pane is missing: never started, ended, or failed to start.
  lead: { gone: boolean } | undefined
  starting: boolean
}

// "Got6 isn't responding" only when the lead truly can't answer: its pane is missing or gone.
// Busy, paused or with helpers running is not that.
export function leadNotResponding(health: LeadHealth): boolean {
  if (!health.deskOn || health.starting) return false
  return health.lead === undefined || health.lead.gone
}

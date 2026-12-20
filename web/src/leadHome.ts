import { isOpenDecision, questionOf, type Decision, type LeadDeskView } from "../../src/shared/leadDesk.js"
import type { DoneEntry } from "../../src/shared/leadDone.js"
import type { PanelChip } from "../../src/shared/panelFields.js"
import type { Agent, Message, PendingPermission, Space } from "../../src/shared/types.js"
import { replyQuestion } from "../../src/shared/openQuestion.js"
import type { BoardCard } from "./boardCards.js"
import { durationWords } from "./format.js"
import { heldAction } from "./leadDesk.js"
import { setCards } from "./deckSets.js"
import type { SetView } from "../../src/shared/cardSets.js"

// Lead home: pure helpers for the sentence, counts and cards.

// An Allow / Deny ask, or a card with options. A question in an agent's reply goes to the lead, never here.
export type HomeCard =
  | { kind: "ask"; key: string; ask: PendingPermission; agent: string; space: string; workspaceId: string | null; at: number }
  | { kind: "decision"; key: string; decision: Decision; at: number }

export interface HomeSections {
  blocking: HomeCard[]
  today: HomeCard[]
  whenever: Decision[]
}

export interface HomeInput {
  decisions: readonly Decision[]
  asks: readonly PendingPermission[]
  agents: readonly Pick<Agent, "paneId" | "name" | "workspaceId">[]
  spaces: readonly Pick<Space, "id" | "label">[]
}

export function cardTime(decision: Pick<Decision, "at" | "bumpedAt">): number {
  const at = Date.parse(decision.bumpedAt ?? decision.at)
  return Number.isFinite(at) ? at : 0
}

// What reaches the owner: open cards with options (the deck); a question without options is the lead's.
export function isOwnerCard(decision: Pick<Decision, "answer" | "closed" | "options">): boolean {
  return isOpenDecision(decision) && decision.options.length > 0
}

// Blocking (asks, blocking cards), then Today, oldest first; Whenever folded.
// Agents waiting on a reply are the lead's to handle; they get no card here.
export function homeSections(input: HomeInput): HomeSections {
  const open = input.decisions.filter(isOwnerCard)
  const asks: HomeCard[] = input.asks.map((ask) => {
    const agent = input.agents.find((candidate) => candidate.paneId === ask.paneId)
    const space = input.spaces.find((candidate) => candidate.id === agent?.workspaceId)
    return { kind: "ask", key: `ask-${ask.id}`, ask, agent: agent?.name ?? "An agent", space: space?.label ?? "", workspaceId: agent?.workspaceId ?? null, at: ask.at }
  })
  const asDecision = (decision: Decision): HomeCard => ({ kind: "decision", key: `card-${decision.id}`, decision, at: cardTime(decision) })
  const byAge = (a: HomeCard, b: HomeCard): number => a.at - b.at
  const blocking = [...asks, ...open.filter((decision) => decision.priority === "blocking").map(asDecision)].sort(byAge)
  const today = open.filter((decision) => decision.priority === "today").map(asDecision).sort(byAge)
  const whenever = open.filter((decision) => decision.priority === "whenever").sort((a, b) => cardTime(a) - cardTime(b))
  return { blocking, today, whenever }
}

// Every open card on the Lead page.
export function homeCardCount(sections: HomeSections): number {
  return sections.blocking.length + sections.today.length + sections.whenever.length
}

// The Lead tab's dot, no number: shown while any card or Allow/Deny ask waits; red when one blocks (asks always do).
export interface LeadTabDot {
  needs: boolean
  label: string
}

// Each open set counts as one item, red when any of its questions blocks.
export function leadTabBadge(sections: HomeSections, sets: readonly Pick<SetView, "cards">[] = []): LeadTabDot | null {
  const open = sets.filter((set) => setCards(set).length > 0)
  if (homeCardCount(sections) + open.length === 0) return null
  return { needs: sections.blocking.length > 0 || open.some((set) => setCards(set).some((card) => card.priority === "blocking")), label: "decisions waiting" }
}

export interface HomeCounts {
  // Allow / Deny asks.
  permissions: number
  // Cards with options.
  decisions: number
  // Of both, those an agent waits on.
  blocking: number
  working: number
  // Stuck by rule: the lead paused, and jobs held for a lead that is paused or not running.
  stuck: number
}

export function homeCounts(sections: HomeSections, cards: readonly BoardCard[], view: LeadDeskView | undefined, lead: Agent | undefined): HomeCounts {
  const held = view && heldAction(view, lead) !== null ? view.held.length : 0
  const permissions = sections.blocking.filter((card) => card.kind === "ask").length
  return {
    permissions,
    decisions: homeCardCount(sections) - permissions,
    blocking: sections.blocking.length,
    working: cards.filter((card) => card.column === "working").length,
    stuck: held + (view?.paused === true ? 1 : 0),
  }
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

// The lead's one sentence; marked is the part drawn in the accent. "Stuck" only when something is.
export function leadSentence(counts: HomeCounts): { marked: string | null; rest: string } {
  const { permissions, decisions, blocking, working, stuck } = counts
  const needs = permissions + decisions
  const work = working === 0 ? " No agent working." : ` ${plural(working, "agent", "agents")} working.`
  const tail = `${work}${stuck === 0 ? "" : ` ${stuck} stuck.`}`
  if (needs === 0) return { marked: null, rest: `Nothing needs you.${tail}` }
  const parts = [permissions > 0 ? plural(permissions, "permission", "permissions") : null, decisions > 0 ? plural(decisions, "decision", "decisions") : null].filter((part) => part !== null)
  const marked = `${parts.join(" and ")} ${needs === 1 ? "needs" : "need"} you`
  let block = "."
  if (blocking === needs) block = needs === 1 ? ", and it blocks an agent." : ", all blocking an agent."
  else if (blocking > 0) block = `, ${blocking} blocking an agent.`
  return { marked, rest: `${block}${tail}` }
}

export interface OptionButton {
  index: number
  label: string
  primary: boolean
}

// The lead's pick first, as the primary button; the rest in their own order.
export function optionButtons(decision: Pick<Decision, "options" | "pick">): OptionButton[] {
  const buttons = decision.options.map((label, index) => ({ index, label, primary: index === decision.pick }))
  return [...buttons.filter((button) => button.primary), ...buttons.filter((button) => !button.primary)]
}

function filled(text: string | undefined): string | null {
  return text === undefined || text.trim() === "" ? null : text
}

// The Why line is the lead's: its why on its own card, its note on an agent's. An agent's own why shows as what it said.
export function whyLines(decision: Pick<Decision, "why" | "leadWhy" | "raisedBy">): { why: string | null; agentWhy: string | null } {
  if (decision.raisedBy === undefined) return { why: filled(decision.why), agentWhy: null }
  return { why: filled(decision.leadWhy), agentWhy: filled(decision.why) }
}

// The card's whole question and what the agent said before it: from its source reply when the page has it, else as stored.
export function cardQuestion(decision: Pick<Decision, "title" | "question" | "sourceId" | "context">, messages: readonly Pick<Message, "id">[]): { question: string; context: string | null } {
  const source = decision.sourceId === undefined ? undefined : messages.find((message) => message.id === decision.sourceId)
  const asked = source !== undefined && "text" in source && typeof source.text === "string" ? replyQuestion(source.text) : null
  if (asked !== null) return { question: asked.full, context: filled(asked.context) }
  return { question: questionOf(decision), context: filled(decision.context) }
}

type SourceAgent = Pick<Agent, "paneId" | "folder" | "pr">

// What the agent works on: the card's PR, else its own PR, else its branch.
export function agentTask(about: Pick<Decision["about"], "pr">, agent: SourceAgent | undefined): string | null {
  if (about.pr !== null) return about.pr.startsWith("#") ? `PR ${about.pr}` : about.pr
  if (agent?.pr) return `PR #${agent.pr.number} ${agent.pr.title}`
  return agent?.folder?.branch ?? null
}

// "agent · space · what it works on · 6 min"; a lead card without an agent: "space · PR · 6 min".
export function cardSource(decision: Decision, agents: readonly SourceAgent[], now: number): string {
  const paneId = decision.about.paneId ?? decision.raisedBy?.paneId ?? null
  const agent = paneId === null ? undefined : agents.find((candidate) => candidate.paneId === paneId)
  const name = decision.about.agent ?? decision.raisedBy?.name ?? null
  return sourceLine([name, decision.about.space, agentTask(decision.about, agent)], cardTime(decision), now)
}

export const MAX_HOME_CHIPS = 3

// At most three chips, the link counted as one.
export function cardChips(decision: Pick<Decision, "chips" | "link">): PanelChip[] {
  return (decision.chips ?? []).slice(0, MAX_HOME_CHIPS - (decision.link === undefined ? 0 : 1))
}

// "space · agent · PR · 6 min".
export function sourceLine(parts: readonly (string | null)[], at: number, now: number): string {
  const age = at > 0 ? durationWords(Math.max(0, now - at)) : null
  return [...parts, age].filter((part): part is string => part !== null && part !== "").join(" · ")
}

// The message a card came from: its source reply, else the agent's last message by the card's time.
export function cardMessageId(paneId: string | null, at: number, sourceId: string | undefined, messages: readonly Pick<Message, "id" | "paneId" | "at">[]): string | null {
  if (sourceId !== undefined && messages.some((message) => message.id === sourceId)) return sourceId
  if (paneId === null) return null
  let best: Pick<Message, "id" | "at"> | null = null
  let latest: Pick<Message, "id" | "at"> | null = null
  for (const message of messages) {
    if (message.paneId !== paneId) continue
    if (latest === null || message.at >= latest.at) latest = message
    if (Date.parse(message.at) <= at && (best === null || message.at >= best.at)) best = message
  }
  return (best ?? latest)?.id ?? null
}

export interface DigestLink {
  label: string
  paneId: string | null
  workspaceId: string | null
}

// Where a digest line goes: its agent's chat, else its space.
export function digestLink(entry: Pick<DoneEntry, "targets">): DigestLink | null {
  const agent = entry.targets.find((target) => target.kind === "agent" && target.workspaceId !== null)
  if (agent) return { label: agent.name, paneId: agent.id, workspaceId: agent.workspaceId }
  const placed = entry.targets.find((target) => target.workspaceId !== null)
  if (!placed) return null
  return { label: placed.kind === "card" ? "card" : placed.name, paneId: null, workspaceId: placed.workspaceId }
}

// Opening an agent from the Lead tab: the lead is the page itself; any other agent's space opens, to read.
export function leadTabOpen(paneId: string, leadPane: string | null, agents: readonly Pick<Agent, "paneId" | "workspaceId">[]): { kind: "chat" } | { kind: "space"; id: string } | null {
  if (paneId === leadPane) return { kind: "chat" }
  const agent = agents.find((candidate) => candidate.paneId === paneId)
  return agent ? { kind: "space", id: agent.workspaceId } : null
}

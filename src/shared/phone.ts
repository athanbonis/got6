import { systemLineOf } from "./got6Notes.js"
import { shownReplyText } from "./replyMarkers.js"
import { foldedReplyIds, leadRestartText } from "./handoverLine.js"
import { isQuietReply } from "./quietReply.js"
import type { Decision } from "./leadDesk.js"
import type { SetView } from "./cardSets.js"
import { questionOf } from "./leadDesk.js"
import type { PhoneMode } from "./phoneServe.js"
import type { Message, Note } from "./types.js"

// What a phone sees of the Lead, and what Settings shows about phone access.

export const PHONE_MESSAGE_LIMIT = 80

export interface PhoneMessage {
  id: string
  // me: the owner's words; lead: the lead's reply; note: a quiet line, or Got6's own words to the lead.
  from: "me" | "lead" | "note"
  name: string
  text: string
  at: string
  // A system line's whole text, shown when it is opened.
  full?: string
}

export interface PhoneDecision {
  id: string
  question: string
  options: string[]
  pick: number | null
  why: string
  context: string | null
  raisedBy: string | null
}

export interface PhoneLeadView {
  // null: no lead on the desk yet; running false: it isn't running now (a message then starts it).
  lead: { name: string; paneId: string; status: string; running: boolean } | null
  paused: boolean
  messages: PhoneMessage[]
  decisions: PhoneDecision[]
  // Open card sets the lead asked: each is one item with its questions and the drafts saved so far (on any device).
  sets: SetView[]
}

// lead: the Lead-only phone view and its few routes. full: the whole app, as the owner, but for a short deny-list.
export type DeviceScope = "lead" | "full"

export interface PhoneMe {
  name: string
  scope: DeviceScope
  pairedAt: number
  // When the session ends without further use; never past pairing + 7 days (Lead only) or + 30 days (Full access).
  endsAt: number
}

export interface PhoneAddressRow {
  address: string
  adapter: string
  allowed: boolean
  why: string | null
}

export interface PhoneDeviceRow {
  id: string
  name: string
  pairedAt: number
  lastSeen: number
  lastIp: string
  scope: DeviceScope
  endsAt: number
}

export interface PhoneAccessView {
  on: boolean
  mode: PhoneMode
  address: string | null
  // Tailscale Serve mode: the saved tailnet name and the fixed local port the command points at.
  hostName: string | null
  port: number | null
  // Where devices reach Got6 now ("http://192.168.1.5:4517", "https://studio-pc.tail4c2e.ts.net"); null when
  // not listening. It listens only while a device is paired or a code is open.
  url: string | null
  note: string | null
  addresses: PhoneAddressRow[]
  devices: PhoneDeviceRow[]
  pairing: { expiresAt: number; scope: DeviceScope; triesLeft: number } | null
  pausedUntil: number | null
  log: { at: number; text: string }[]
}

// The lead's chat as the phone shows it: its newest messages, oldest first. A handover of the lead shows as in the
// desk's own Lead chat: none of its messages, and a line only when something was wrong.
export function phoneMessages(all: readonly (Message | Note)[], workspaceId: string, limit = PHONE_MESSAGE_LIMIT): PhoneMessage[] {
  const rows: PhoneMessage[] = []
  const folded = foldedReplyIds(all.filter((line) => line.kind === "note"))
  for (const message of all) {
    if (message.workspaceId !== workspaceId || folded.has(message.id) || (message.kind === "prompt" && message.system === true)) continue
    if (message.kind === "note" && (message.handover?.kind === "ask" || message.handover?.kind === "handover")) {
      const text = leadRestartText(message.handover)
      if (text !== null) rows.push({ id: message.id, from: "note", name: message.agentName, text, at: message.at })
      continue
    }
    if (message.kind === "reply" && isQuietReply(message)) continue
    if (message.kind === "reply") {
      const text = shownReplyText(message.text)
      if (text.trim() !== "") rows.push({ id: message.id, from: "lead", name: message.agentName, text, at: message.at })
    }
    else if (message.kind === "note") rows.push({ id: message.id, from: "note", name: message.agentName, text: message.text, at: message.at })
    else if (message.kind === "prompt" && message.source === "got6") {
      // Got6's own words to the lead are not for reading; the owner's inside them are, and a follow-up's short line.
      const system = systemLineOf(message)
      if (system !== null) rows.push({ id: message.id, from: "note", name: "Got6", text: system.line, full: system.full, at: message.at })
      else if (message.ownerText !== undefined) rows.push({ id: message.id, from: "note", name: "Got6", text: message.ownerText, at: message.at })
    }
    else if (message.kind === "prompt" && message.lead === undefined) rows.push({ id: message.id, from: "me", name: "You", text: message.text, at: message.at })
  }
  return rows.slice(-limit)
}

// A phone acts on the lead's cards only: about the lead or no agent, and not raised by another agent.
export function isLeadCard(decision: Pick<Decision, "about" | "raisedBy">, leadPaneId: string | null): boolean {
  const pane = decision.about.paneId
  const raiser = decision.raisedBy?.paneId
  return (pane === null || pane === leadPaneId) && (raiser === undefined || raiser === leadPaneId)
}

// Card actions a phone may run: only ones about the lead itself.
const PHONE_ACTIONS: ReadonlySet<string> = new Set(["resume_lead", "lead_messages"])

export function phoneMayPick(decision: Pick<Decision, "actions">, option: number | null): boolean {
  const action = option === null ? null : (decision.actions?.[option] ?? null)
  return action === null || PHONE_ACTIONS.has(action.kind)
}

// Cards still waiting on the owner that a phone may answer.
export function phoneDecisions(decisions: readonly Decision[], leadPaneId: string | null): PhoneDecision[] {
  return decisions
    .filter((decision) => decision.answer === null && decision.closed === undefined)
    .filter((decision) => isLeadCard(decision, leadPaneId) && decision.options.every((_, index) => phoneMayPick(decision, index)))
    .map((decision) => ({ id: decision.id, question: questionOf(decision), options: decision.options, pick: decision.pick, why: decision.why, context: decision.context ?? null, raisedBy: decision.raisedBy?.name ?? null }))
}

// Open sets a phone may answer: every open question is the lead's and none acts beyond the lead (as the set routes check).
export function phoneSets(sets: readonly SetView[], leadPaneId: string | null): SetView[] {
  return sets.flatMap((set) => {
    const cards = set.cards.filter((card) => card.answer === null && card.closed === undefined)
    const ok = cards.length > 0 && cards.every((card) => isLeadCard(card, leadPaneId) && card.options.every((_, index) => phoneMayPick(card, index)))
    return ok ? [{ ...set, cards }] : []
  })
}

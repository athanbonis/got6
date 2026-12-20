import { sameQuestion } from "./cardMatch.js"
import { isRecord } from "./guards.js"
import { chosenText, deliveryLine, isOpenDecision, oneLine, questionOf, type Decision, type DecisionAbout, type DecisionDelivery, type DecisionRaiser } from "./leadDesk.js"

// Card sets ("interviews"): related questions asked together. The owner answers them all as drafts, then sends once;
// the asking agent and the lead each get one recap. Agent-neutral.

// Questions in one set, the call's own card included.
export const MAX_SET_CARDS = 12
export const MAX_SET_TITLE = 80
// Closed with this reason: a set sent with the question still unanswered.
export const UNANSWERED_REASON = "unanswered"

// An agent that gets the recap: the one that asked, and any that asked the same again (merged in).
export interface SetRecipient {
  about: DecisionAbout
  name: string
  // Saved before typing, like a card's; set when the set is sent.
  delivery?: DecisionDelivery
}

export interface CardSet {
  id: string
  title: string
  at: string
  // The agent that asked; left out when the lead did.
  raisedBy?: DecisionRaiser
  // Where the first question is about.
  about: DecisionAbout
  // The cards, in the order asked.
  cardIds: string[]
  recipients: SetRecipient[]
  submitted?: { at: string; early: boolean }
  // What the owner sent, as typed to the agents; kept so a queued delivery never depends on the cards.
  recap?: string
  // When Got6 typed it into the lead; set before typing, so never twice.
  leadTold?: string
}

export type NewCardSet = Pick<CardSet, "title" | "raisedBy" | "about"> & { recipients: SetRecipient[] }

// What the web gets: an open set with its open and answered-draft cards in order.
export interface SetView extends CardSet {
  cards: Decision[]
}

export function isOpenSet(set: Pick<CardSet, "submitted">, cards: readonly Pick<Decision, "answer" | "closed">[]): boolean {
  return set.submitted === undefined && cards.some(isOpenDecision)
}

export interface SetCardsCheck<T> {
  title: string
  // The questions after the first; the call's own fields are the first.
  more: T[]
}

type One<T> = { ok: true; input: T } | { ok: false; error: string }

// The "set" argument of decide and ask_owner: { title, more: [card, ...] }. Each extra card is checked like the call's own;
// inherit gives it the call's priority, space, agent and pr.
export function checkSetArg<T>(args: Record<string, unknown>, check: (card: Record<string, unknown>) => One<T>, inherit: Record<string, unknown>): { ok: true; set: SetCardsCheck<T> | null } | { ok: false; error: string } {
  if (args.set === undefined || args.set === null) return { ok: true, set: null }
  const error = `set: { title (one line, up to ${MAX_SET_TITLE} characters), more: 1 to ${MAX_SET_CARDS - 1} more questions, each with the same fields as the call's own }.`
  if (!isRecord(args.set)) return { ok: false, error }
  const title = oneLine(args.set.title, MAX_SET_TITLE)
  const more = args.set.more
  if (title === null || !Array.isArray(more) || more.length < 1 || more.length > MAX_SET_CARDS - 1) return { ok: false, error }
  const checked: T[] = []
  for (const [at, card] of more.entries()) {
    if (!isRecord(card)) return { ok: false, error }
    const one = check({ ...inherit, ...card })
    if (!one.ok) return { ok: false, error: `set.more[${at}]: ${one.error}` }
    checked.push(one.input)
  }
  return { ok: true, set: { title, more: checked } }
}

export const SET_ACTION_ERROR = "A card with an action can't go in a set: ask it on its own."

// The questions a set holds that an open set already asks in the same space: the first match, to quote.
export interface SetDuplicate {
  setId: string
  setTitle: string
  cardId: string
  question: string
  // The asking agent now gets that set's recap.
  merged: boolean
}

export function findSetDuplicate(questions: readonly string[], workspaceId: string | null, sets: readonly CardSet[], decisions: readonly Decision[]): Omit<SetDuplicate, "merged"> | null {
  for (const set of sets) {
    const cards = decisions.filter((card) => card.setId === set.id)
    if (!isOpenSet(set, cards) || set.about.workspaceId !== workspaceId) continue
    for (const card of cards.filter(isOpenDecision)) {
      if (questions.some((question) => sameQuestion(question, questionOf(card)))) return { setId: set.id, setTitle: set.title, cardId: card.id, question: questionOf(card) }
    }
  }
  return null
}

// What the asking agent or lead reads when its card repeats a question in an open set.
export function duplicateText(duplicate: SetDuplicate, asker: "agent" | "lead"): string {
  const told = duplicate.merged ? " You will get the recap with the owner's answers when the set is sent." : asker === "lead" ? " You get the recap when the set is sent." : ""
  return `Not added: "${duplicate.question}" (card ${duplicate.cardId}) is already open in the owner's set "${duplicate.setTitle}".${told} If yours is really different, ask again with distinct: true.`
}

// How many answered of the cards still counted.
export function answeredCount(cards: readonly Pick<Decision, "answer" | "closed">[]): number {
  return cards.filter((card) => card.answer !== null).length
}

// The recap: the first line says how many were answered; then one line per question, the owner's words as they saw them.
export function recapText(title: string, cards: readonly Pick<Decision, "title" | "question" | "options" | "answer">[]): string {
  const lines = cards.map((card, at) => `${at + 1}. ${questionOf(card).replace(/\s+/g, " ").trim()} → ${card.answer === null ? "unanswered" : chosenText(card).replace(/\s+/g, " ").trim()}`)
  return [`Answers to "${title}" (${answeredCount(cards)} of ${cards.length} answered):`, ...lines].join("\n")
}

// What the lead reads once the owner sends a set: the recap, and how it got to each agent.
export function leadSetText(set: Pick<CardSet, "id" | "recipients" | "raisedBy">, recap: string): string {
  const asker = set.raisedBy === undefined ? "" : ` (asked by ${set.raisedBy.name})`
  const delivery = set.recipients.flatMap((recipient) => (recipient.delivery === undefined ? [] : [deliveryLine(recipient.name, recipient.delivery)]))
  return [`Set ${set.id}${asker}, sent by the owner. Reply once with every answer and what happens next.`, recap, ...delivery].join("\n")
}

// What adding a set answers.
export type AddSet = { ok: true; set: CardSet; decisions: Decision[] } | { ok: false; error: "too_many" | "too_many_for_agent" }

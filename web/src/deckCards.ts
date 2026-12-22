import { isOpenDecision, questionOf, type Decision, type DecisionPriority } from "../../src/shared/leadDesk.js"
import type { PanelChip } from "../../src/shared/panelFields.js"
import type { SetView } from "../../src/shared/cardSets.js"
import { CAP_STEP, type SpendCapCard } from "../../src/shared/spendCap.js"
import { setCards } from "./deckSets.js"
import { compactTokens } from "./receiptText.js"
import { cardTime, type HomeCard } from "./leadHome.js"

// The Decisions deck over the Lead box: one card at a time. Pure helpers for its order, paging and lines.

const RANK: Record<DecisionPriority, number> = { blocking: 0, today: 1, whenever: 2 }

// An answer that didn't reach its agent and wasn't sent to the lead instead: the card comes back.
export function deliveryFailed(decision: Pick<Decision, "answer" | "delivery">): boolean {
  const delivery = decision.delivery
  if (decision.answer === null || delivery === undefined || delivery.viaLead === true) return false
  return delivery.state === "dropped" || delivery.state === "unsure"
}

export interface DeckInput {
  decisions: readonly Decision[]
  // Answered here and still on its way out; the next poll drops it anyway.
  leaving: ReadonlySet<string>
  // Failed cards the owner hid in this browser.
  hidden: ReadonlySet<string>
}

// Failed answers first (back to the front), then open cards: blocking, today, whenever, each oldest first.
// A card without options is never shown: such questions go to the lead.
export function deckCards(input: DeckInput): Decision[] {
  const failed = input.decisions.filter((decision) => deliveryFailed(decision) && !input.hidden.has(decision.id))
  const open = input.decisions
    .filter((decision) => isOpenDecision(decision) && decision.options.length > 0 && !input.leaving.has(decision.id))
    .sort((a, b) => RANK[a.priority] - RANK[b.priority] || cardTime(a) - cardTime(b))
  return [...failed, ...open]
}

// Where the deck is: the card shown, kept by id so a new card never moves it; else the first.
// A Lead row's key ("ask-…", "card-…") as the deck card's id.
export function deckIdOfKey(key: string): string {
  return key.startsWith("card-") ? key.slice("card-".length) : key
}

export function deckPlace(cards: readonly Pick<Decision, "id">[], currentId: string | null): number {
  const at = currentId === null ? -1 : cards.findIndex((card) => card.id === currentId)
  return at < 0 ? 0 : at
}

// ‹ and ›: one step, no wrap; null at either end.
export function stepCard(cards: readonly Pick<Decision, "id">[], currentId: string | null, step: -1 | 1): string | null {
  const next = deckPlace(cards, currentId) + step
  return next < 0 || next >= cards.length ? null : (cards[next]?.id ?? null)
}

// After the shown card leaves: the one now in its place, else the one before.
export function nextAfter(cards: readonly Pick<Decision, "id">[], leftId: string): string | null {
  const at = cards.findIndex((card) => card.id === leftId)
  const rest = cards.filter((card) => card.id !== leftId)
  if (rest.length === 0) return null
  return (rest[Math.min(Math.max(at, 0), rest.length - 1)] ?? rest[0]).id
}

function names(text: string, name: string | null): boolean {
  return name !== null && name.trim() !== "" && text.toLowerCase().includes(name.toLowerCase())
}

export function aboutText(decision: Pick<Decision, "about" | "raisedBy">): string {
  const agent = decision.about.agent ?? decision.raisedBy?.name ?? null
  return [decision.about.space, agent].filter((part) => part !== null && part !== "").join(" · ")
}

// "space · agent" only when the question and context don't name the place, or the open cards span two spaces or more.
export function showAbout(decision: Pick<Decision, "about" | "raisedBy" | "title" | "question" | "context">, cards: readonly { about: { workspaceId: string | null } }[]): boolean {
  if (aboutText(decision) === "") return false
  const spaces = new Set(cards.map((card) => card.about.workspaceId).filter((id) => id !== null))
  if (spaces.size >= 2) return true
  const said = `${questionOf(decision)} ${decision.context ?? ""}`
  return !names(said, decision.about.space) && !names(said, decision.about.agent ?? decision.raisedBy?.name ?? null)
}

// The deck steps aside to one line while the owner writes something long.
export const FOLD_LINES = 3
export const FOLD_CHARS = 180

export function deckFolds(text: string): boolean {
  return text.split("\n").length > FOLD_LINES || text.length > FOLD_CHARS
}

// The amber line on a card whose answer didn't get through.
export function failureText(decision: Pick<Decision, "delivery" | "about" | "raisedBy">): string | null {
  const delivery = decision.delivery
  const name = decision.about.agent ?? decision.raisedBy?.name ?? "the agent"
  if (delivery?.state === "dropped") return `Couldn't reach ${name}; ${delivery.why ?? "it was refused"}.`
  if (delivery?.state === "unsure") return `May not have reached ${name}.`
  return null
}

// Retry only when it surely wasn't typed; an unsure one is never typed again.
export function canRetry(decision: Pick<Decision, "delivery">): boolean {
  return decision.delivery?.state === "dropped" && decision.delivery.viaLead !== true
}

// ← and → page the deck only when the owner isn't typing.
export function isTypingTarget(target: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (target === null) return false
  const tag = (target.tagName ?? "").toUpperCase()
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable === true
}

// Motion, in ms: the check, the slide out, the next card's rise; reduced motion shows the check, then swaps.
export const MOTION = { check: 60, out: 200, rise: 240, reduced: 400 } as const

const HIDDEN_KEY = "got6:deckHidden"

type Store = Pick<Storage, "getItem" | "setItem">

export function readDeckHidden(store: Store | null): Set<string> {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(HIDDEN_KEY) ?? "[]")
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [])
  } catch {
    return new Set()
  }
}

export function writeDeckHidden(store: Store | null, ids: ReadonlySet<string>): void {
  try {
    store?.setItem(HIDDEN_KEY, JSON.stringify([...ids].slice(-100)))
  } catch {
    // Not kept; the card shows again next time.
  }
}

// Permission asks in the deck: Allow and Deny are the two options, in this order, with no pick.
export const ASK_OPTIONS = ["Allow", "Deny"] as const

// A third button only where the agent's adapter offered a rule ("Don't ask again"); risky calls are Allow once only.
export function askOptions(ask: { rule?: string }): string[] {
  return ask.rule === undefined ? [...ASK_OPTIONS] : [...ASK_OPTIONS, dontAskAgainText(ask.rule)]
}

export function dontAskAgainText(rule: string): string {
  return `Don't ask again: ${rule}`
}

export function askChoice(option: number): "allow" | "deny" | "always" {
  return option === 0 ? "allow" : option === 2 ? "always" : "deny"
}

export type DeckAsk = Extract<HomeCard, { kind: "ask" }>

// An agent paused at its daily token cap (src/server/usage/spendCap.ts), waiting for Raise, Allow once or Stop.
export type SpendCap = SpendCapCard

export { CAP_STEP }

// The buttons, in order: the choices carry the same index as CAP_CHOICES.
export const CAP_CHOICES = ["raise", "once", "stop"] as const

export function capLines(cap: Pick<SpendCap, "task" | "capTokens" | "note">): { question: string; context: string | null; more: string; once: string; stop: string } {
  return { question: `${cap.task} reached its ${compactTokens(cap.capTokens)} cap.`, context: cap.note, more: `Raise +${compactTokens(CAP_STEP)}`, once: "Allow once", stop: "Stop" }
}

// One deck card: a permission ask, a decision or a spend cap. The id is the card's key.
// advice: the lead's one line on an ask; null while nothing supplies one.
export type DeckItem = { kind: "ask"; id: string; card: DeckAsk; advice: string | null } | { kind: "decision"; id: string; decision: Decision } | { kind: "cap"; id: string; cap: SpendCap } | { kind: "set"; id: string; set: SetView }

export interface DeckItemsInput extends DeckInput {
  asks: readonly DeckAsk[]
  // Tasks stopped at their cap.
  caps?: readonly SpendCap[]
  // Open card sets; each is one item.
  sets?: readonly SetView[]
  // The lead's line per ask id, when it gave one.
  advice?: Readonly<Record<string, string>>
}

// Failed answers first (as before), then caps and asks (an agent waits on each, oldest first), then the open decisions.
export function deckItems(input: DeckItemsInput): DeckItem[] {
  const cards = deckCards(input)
  const asDecision = (decision: Decision): DeckItem => ({ kind: "decision", id: decision.id, decision })
  const asks = input.asks
    .filter((card) => !input.leaving.has(card.key))
    .sort((a, b) => a.at - b.at)
    .map((card): DeckItem => ({ kind: "ask", id: card.key, card, advice: input.advice?.[card.ask.id]?.trim() || null }))
  const caps = (input.caps ?? []).filter((cap) => !input.leaving.has(cap.id)).map((cap): DeckItem => ({ kind: "cap", id: cap.id, cap }))
  // A set sits among the open decisions by its most urgent open question, oldest first.
  const sets = (input.sets ?? []).filter((set) => !input.leaving.has(set.id) && setCards(set).length > 0)
  const rank = (item: DeckItem): number => (item.kind === "set" ? Math.min(...setCards(item.set).map((card) => RANK[card.priority])) : item.kind === "decision" ? RANK[item.decision.priority] : 0)
  const time = (item: DeckItem): number => (item.kind === "set" ? Date.parse(item.set.at) : item.kind === "decision" ? cardTime(item.decision) : 0)
  const open = [...cards.filter((decision) => !deliveryFailed(decision)).map(asDecision), ...sets.map((set): DeckItem => ({ kind: "set", id: set.id, set }))].sort((a, b) => rank(a) - rank(b) || time(a) - time(b))
  return [...cards.filter(deliveryFailed).map(asDecision), ...caps, ...asks, ...open]
}

// How a decision card is drawn: proof (a PR with its checks), decision (a pick with the rest as small links) or the plain one.
export type DecisionLook = "proof" | "decision" | "plain"

export function decisionLook(decision: Pick<Decision, "options" | "pick" | "answer" | "delivery" | "about" | "chips">): DecisionLook {
  if (decision.options.length === 0 || deliveryFailed(decision)) return "plain"
  if (decision.pick === null || decision.options[decision.pick] === undefined) return "plain"
  if (decision.about.pr !== null && (decision.chips?.length ?? 0) > 0) return "proof"
  return "decision"
}

// A proof card's checks: the lead's evidence chips, each with its label ("CI 6 passed") and whether it is good news.
export function proofChecks(chips: readonly PanelChip[] | undefined): { text: string; ok: boolean }[] {
  return (chips ?? []).map((chip) => ({ text: chip.label === undefined || chip.label === "" ? chip.text : `${chip.label} ${chip.text}`, ok: chip.tone === "ok" }))
}

// What showAbout reads from each card: the space it is about.
export function itemAbout(item: DeckItem): { about: { workspaceId: string | null } } {
  return { about: { workspaceId: item.kind === "ask" ? item.card.workspaceId : item.kind === "cap" ? null : item.kind === "set" ? item.set.about.workspaceId : item.decision.about.workspaceId } }
}

// The first card about a project: about it, or about or raised by one of its agents (panes). Null when none.
export function firstCardIn(cards: readonly DeckItem[], spaceId: string, panes: ReadonlySet<string>): string | null {
  const ours = (item: DeckItem): boolean => {
    if (item.kind === "ask") return item.card.workspaceId === spaceId || panes.has(item.card.ask.paneId)
    if (item.kind === "cap") return false
    if (item.kind === "set") return item.set.about.workspaceId === spaceId
    const { about, raisedBy } = item.decision
    return about.workspaceId === spaceId || (about.paneId !== null && panes.has(about.paneId)) || (raisedBy !== undefined && panes.has(raisedBy.paneId))
  }
  return cards.find(ours)?.id ?? null
}

// The card a tap asks for when it is still in the deck; else the project's first card (firstCardIn).
export function cardOrFirst(cards: readonly DeckItem[], cardId: string | null, spaceId: string, panes: ReadonlySet<string>): string | null {
  if (cardId !== null && cards.some((item) => item.id === cardId)) return cardId
  return firstCardIn(cards, spaceId, panes)
}

// The asks among the home sections' blocking cards.
// The Lead desk space shows the deck (once the desk view has loaded), like the Lead tab.
export function deckInSpace(leadDesk: boolean | undefined, viewLoaded: boolean): boolean {
  return leadDesk === true && viewLoaded
}

export function deckAsks(blocking: readonly HomeCard[]): DeckAsk[] {
  return blocking.filter((card): card is DeckAsk => card.kind === "ask")
}

export function itemFailed(item: DeckItem): boolean {
  return item.kind === "decision" && deliveryFailed(item.decision)
}

// Blocking: every ask, and a blocking decision whose answer hasn't failed.
export function itemBlocking(item: DeckItem): boolean {
  if (item.kind === "set") return setCards(item.set).some((card) => card.priority === "blocking")
  return item.kind === "ask" || item.kind === "cap" || (item.decision.priority === "blocking" && !deliveryFailed(item.decision))
}

export interface DeckKey {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  defaultPrevented: boolean
}

// What a key does on the deck: only ← and → move between cards. Enter, Space and letters never answer.
export function deckKeyTarget(event: DeckKey, items: readonly Pick<DeckItem, "id">[], currentId: string | null, typing: boolean): string | null {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || typing) return null
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return null
  return stepCard(items, currentId, event.key === "ArrowLeft" ? -1 : 1)
}

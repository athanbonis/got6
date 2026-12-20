import { isOpenDecision, questionOf, type Decision } from "../../src/shared/leadDesk.js"
import type { SetView } from "../../src/shared/cardSets.js"

// A card set on the deck: one item, one question at a time, a summary at the end. Pure helpers.

// The place after the last question: every answer, then one Send.
export const SUMMARY = "summary"

// The questions still open, in order.
export function setCards(set: Pick<SetView, "cards">): Decision[] {
  return set.cards.filter(isOpenDecision)
}

// What the owner picked, saved as a draft (or shown from this page until the server's copy arrives).
export interface SetPick {
  option: number | null
  text?: string
  // The `at` of the server's draft when this was made (null: none yet); a different one later means another device answered since.
  base?: string | null
}

// What to do with text in "Other…" once the owner pauses: save the trimmed text, clear a typed answer the field no longer has,
// or nothing (already saved, or an option pick, which an empty field never clears).
export type TextAction = { kind: "save"; text: string } | { kind: "clear" } | null

export function textAction(pick: SetPick | null, text: string): TextAction {
  const clean = text.trim()
  const typed = pick !== null && pick.option === null
  if (clean === "") return typed ? { kind: "clear" } : null
  return typed && pick.text === clean ? null : { kind: "save", text: clean }
}

// Runs fn after the pause in typing; the returned function cancels it (typing again cancels and starts over).
export const TYPING_PAUSE_MS = 700
export function afterPause(fn: () => void, ms: number = TYPING_PAUSE_MS): () => void {
  const timer = setTimeout(fn, ms)
  return () => clearTimeout(timer)
}

// A local pick on top of the server's draft: marks which draft it was made over.
export function withBase(pick: SetPick, card: Pick<Decision, "draft">): SetPick {
  return { ...pick, base: card.draft?.at ?? null }
}

export function draftOf(card: Pick<Decision, "draft">, mine: Readonly<Record<string, SetPick>>, id: string): SetPick | null {
  return mine[id] ?? card.draft ?? null
}

// The picked answer as the owner saw it; "" with none.
export function pickText(card: Pick<Decision, "options">, pick: SetPick | null): string {
  if (pick === null) return ""
  return pick.option === null ? (pick.text ?? "") : (card.options[pick.option] ?? "")
}

// The picks still ahead of the server: one the server's draft now matches is dropped, so a change made on another device shows.
export function prunePicks(set: Pick<SetView, "cards">, mine: Readonly<Record<string, SetPick>>): Readonly<Record<string, SetPick>> {
  const kept: Record<string, SetPick> = {}
  for (const [id, pick] of Object.entries(mine)) {
    const draft = set.cards.find((card) => card.id === id)?.draft
    const same = draft !== undefined && draft.option === pick.option && (pick.option !== null || draft.text === pick.text)
    // Another device saved since this was made (the draft moved on and is not ours): its answer shows, not this older one.
    const overtaken = pick.base !== undefined && (draft?.at ?? null) !== pick.base
    if (!same && !overtaken) kept[id] = pick
  }
  return Object.keys(kept).length === Object.keys(mine).length ? mine : kept
}

export function setProgress(set: Pick<SetView, "cards">, mine: Readonly<Record<string, SetPick>> = {}): { answered: number; total: number } {
  const cards = setCards(set)
  return { answered: cards.filter((card) => draftOf(card, mine, card.id) !== null).length, total: cards.length }
}

// "4 of 11"
export function progressText(progress: { answered: number; total: number }): string {
  return `${progress.answered} of ${progress.total}`
}

// After answering one: the next question without an answer, going on from it and wrapping round; the summary when all have one.
export function nextOpen(set: Pick<SetView, "cards">, mine: Readonly<Record<string, SetPick>>, fromId: string): string {
  const cards = setCards(set)
  const at = cards.findIndex((card) => card.id === fromId)
  const order = [...cards.slice(at + 1), ...cards.slice(0, Math.max(at, 0) + 1)]
  return order.find((card) => card.id !== fromId && draftOf(card, mine, card.id) === null)?.id ?? SUMMARY
}

// Back and Next: one step through the questions; Next on the last goes to the summary; null at either end.
export function stepSet(set: Pick<SetView, "cards">, at: string, step: -1 | 1): string | null {
  const cards = setCards(set)
  if (at === SUMMARY) return step === -1 ? (cards.at(-1)?.id ?? null) : null
  const next = cards.findIndex((card) => card.id === at) + step
  if (next < 0) return null
  return next >= cards.length ? SUMMARY : (cards[next]?.id ?? null)
}

// Where the set opens: where the owner was (if still there), else the first question with no answer, else the summary.
export function startPlace(set: Pick<SetView, "cards">, mine: Readonly<Record<string, SetPick>>, kept: string | null): string {
  const cards = setCards(set)
  if (kept === SUMMARY || (kept !== null && cards.some((card) => card.id === kept))) return kept
  return cards.find((card) => draftOf(card, mine, card.id) === null)?.id ?? SUMMARY
}

export interface SummaryRow {
  id: string
  number: number
  question: string
  // null: not answered yet.
  answer: string | null
}

export function summaryRows(set: Pick<SetView, "cards">, mine: Readonly<Record<string, SetPick>> = {}): SummaryRow[] {
  return setCards(set).map((card, at) => {
    const pick = draftOf(card, mine, card.id)
    return { id: card.id, number: at + 1, question: questionOf(card), answer: pick === null ? null : pickText(card, pick) }
  })
}

// The line before sending with questions left.
export function sendNowText(unanswered: number): string {
  return `${unanswered} ${unanswered === 1 ? "question has" : "questions have"} no answer. Send anyway? They go as unanswered.`
}

// The deck's own memory of where the owner was in each set: set id → question id.
const PLACE_KEY = "got6:deckSetAt"

type Store = Pick<Storage, "getItem" | "setItem">

export function readPlaces(store: Store | null): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(PLACE_KEY) ?? "{}")
    if (typeof parsed !== "object" || parsed === null) return {}
    const places: Record<string, string> = {}
    for (const [setId, place] of Object.entries(parsed)) if (typeof place === "string") places[setId] = place
    return places
  } catch {
    return {}
  }
}

export function writePlace(store: Store | null, setId: string, place: string): void {
  try {
    const places = { ...readPlaces(store), [setId]: place }
    const kept = Object.fromEntries(Object.entries(places).slice(-30))
    store?.setItem(PLACE_KEY, JSON.stringify(kept))
  } catch {
    // Not kept; the set opens at its first open question.
  }
}

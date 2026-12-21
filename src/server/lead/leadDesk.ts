import { randomBytes } from "node:crypto"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { checkEvidence, checkPr, DECISION_PRIORITIES, DELIVERY_STATES, isOpenDecision, MAX_HELD_JOBS, pickIndex, waitsForLead, type Decision, type DecisionAbout, type DecisionAnswer, type DecisionClosed, type DecisionDelivery, type DecisionRaiser, type DeliveryState, type HeldJob, type NewDecision, type AddDecision } from "../../shared/leadDesk.js"
import { parseApplied, parseCardAction, type ApplyResult } from "../../shared/cardActions.js"
import { findSetDuplicate, recapText, UNANSWERED_REASON, type AddSet, type CardSet, type NewCardSet, type SetDuplicate, type SetRecipient } from "../../shared/cardSets.js"
import { MAX_CARD_CONTEXT } from "../../shared/openQuestion.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// Lead desk: lead-desk.json in the data folder (the desk, the lead and its Decision cards). An old `enabled: false` with a lead loads as paused.
// Nothing else reads it; deleting it returns Got6 to how it was.

const FILE = "lead-desk.json"
// Open cards kept at once; the lead is told to wait when full.
export const MAX_OPEN_DECISIONS = 30
// Answered cards kept, newest first.
export const MAX_ANSWERED_DECISIONS = 100
// Dismissed or withdrawn cards kept, newest first.
export const MAX_CLOSED_DECISIONS = 20

// An agent the lead started with start_agent; these count toward its cap.
export interface LeadStarted {
  paneId: string
  workspaceId: string
  name: string
  at: string
}

export interface LeadDeskData {
  workspaceId: string | null
  personId: string | null
  paneId: string | null
  paused: boolean
  decisions: Decision[]
  started: LeadStarted[]
  held: HeldJob[]
  sets: CardSet[]
}

export type AnswerDecision = { ok: true; decision: Decision } | { ok: false; error: "not_found" | "answered" | "closed" | "bad_option" | "changed" | "in_set"; device?: string }
export type { AddSet }
export type DraftDecision = { ok: true; decision: Decision } | { ok: false; error: "not_found" | "not_in_set" | "answered" | "closed" | "submitted" | "bad_option" | "changed" }
export type SubmitSet = { ok: true; set: CardSet; cards: Decision[] } | { ok: false; error: "not_found" | "submitted" | "unanswered"; unanswered?: number }

// What the owner picked on a set card: an option as shown, or typed text (option null; "Other").
export interface DraftInput {
  option: number | null
  // The option's text as the owner saw it, or the typed text.
  shown: string
  at: string
  device?: string
  // Takes the draft off (an answer the owner cleared); idempotent. option and shown are not looked at.
  clear?: true
}
export type CloseDecision = { ok: true; decision: Decision } | { ok: false; error: "not_found" | "answered" | "closed" }
export type AnnotateDecision = { ok: true; decision: Decision } | { ok: false; error: "not_found" | "answered" | "closed" | "not_agent_card" | "bad_pick" }

export interface LeadDesk {
  data(): LeadDeskData
  setDesk(change: Partial<Pick<LeadDeskData, "workspaceId" | "personId" | "paneId">>): Promise<void>
  setPaused(paused: boolean): Promise<void>
  // perAgent: at most this many open cards raised by the card's agent; a repeat still bumps.
  addDecision(decision: NewDecision, perAgent?: number): Promise<AddDecision>
  // shown: the option's text as the owner saw it; a card that no longer reads so is not answered.
  // option null: a typed answer (shown is the text), only on a card with no options.
  // delivery: how it goes to the agent the card names, saved with the answer.
  answer(id: string, option: number | null, at: string, shown: string, delivery?: DecisionDelivery, device?: string): Promise<AnswerDecision>
  // The lead's pick, why and assumptions on an open card an agent raised.
  annotate(id: string, note: { pick: string | number | null; why: string; assumed: string[] }): Promise<AnnotateDecision>
  // Moves an answered card's delivery on, only from one of the states given; false when it was not there.
  setDelivery(id: string, delivery: DecisionDelivery, from: readonly DeliveryState[]): Promise<boolean>
  // What the picked option's action did; only on an answered card.
  setApplied(id: string, applied: ApplyResult): Promise<void>
  // A set of related questions at once: one open slot for the owner's list and for the asking agent's limit.
  addSet(set: NewCardSet, cards: NewDecision[], perAgent?: number): Promise<AddSet>
  // Keeps the owner's pick on an open card of a set; nothing is sent. Any number of times until the set is sent.
  setDraft(setId: string, cardId: string, draft: DraftInput): Promise<DraftDecision>
  // Turns every draft into an answer at once (a question with none closes as "unanswered"), only with early set when some
  // are missing, and saves each recipient's delivery. Once: a second call is refused.
  submitSet(setId: string, input: { at: string; early: boolean; deliveries: Readonly<Record<string, DecisionDelivery>> }): Promise<SubmitSet>
  // Moves a recipient's delivery on, only from one of the states given; false when it was not there.
  setSetDelivery(setId: string, paneId: string, delivery: DecisionDelivery, from: readonly DeliveryState[]): Promise<boolean>
  // Marks the set typed into the lead (before typing); null takes the mark off after a send that surely failed.
  markSetLeadTold(setId: string, at: string | null): Promise<void>
  // A question that repeats one in an open set of the same space: the match, and the asker (an agent) is added to its recipients.
  refuseDuplicate(questions: readonly string[], workspaceId: string | null, raiser: SetRecipient | null): Promise<SetDuplicate | null>
  // A question with no options, kept closed ("to_lead") off the owner's list until it is typed into the lead.
  // perAgent: at most this many waiting from the card's agent; a repeat of a waiting one is not added again.
  handToLead(decision: NewDecision, perAgent?: number): Promise<AddDecision>
  // Marks questions typed into the lead (before typing); null takes the mark off after a send that surely failed.
  markLeadTold(ids: readonly string[], at: string | null): Promise<void>
  // Dismissed by the owner or withdrawn by the lead; only an open card. delivery: how the agent that raised it is told.
  // A question sent to the lead may also be settled (its agent ended, or it was answered in the space).
  // Closed "to_lead": the owner wrote to the lead about it ("Other…"), so it counts as told.
  close(id: string, closed: DecisionClosed, delivery?: DecisionDelivery): Promise<CloseDecision>
  // Undoes an answer or a dismissal that never reached the lead.
  reopen(id: string): Promise<void>
  addStarted(entry: LeadStarted): Promise<void>
  forgetStarted(paneIds: readonly string[]): Promise<void>
  // Saved before anything else happens, so the owner's job is never lost.
  holdJob(job: Omit<HeldJob, "id" | "at">): Promise<{ ok: true; job: HeldJob } | { ok: false; error: "too_many" }>
  // Taken off (and saved) before it is typed, so it is never sent twice.
  takeJob(id: string): Promise<HeldJob | null>
  // A send that surely did not arrive: first in line again.
  putBack(job: HeldJob): Promise<void>
}

const EMPTY: LeadDeskData = { workspaceId: null, personId: null, paneId: null, paused: false, decisions: [], started: [], held: [], sets: [] }

function parseHeld(value: unknown): HeldJob | null {
  if (!isRecord(value)) return null
  const { id, text, at } = value
  if (typeof id !== "string" || typeof text !== "string" || typeof at !== "string") return null
  return { id, text, at, workspaceId: stringOrNull(value.workspaceId), space: stringOrNull(value.space), ...(typeof value.line === "string" ? { line: value.line } : {}) }
}

function parseStarted(value: unknown): LeadStarted | null {
  if (!isRecord(value)) return null
  const { paneId, workspaceId, name, at } = value
  return typeof paneId === "string" && typeof workspaceId === "string" && typeof name === "string" && typeof at === "string" ? { paneId, workspaceId, name, at } : null
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null
}

function parseAbout(value: unknown): DecisionAbout {
  const about = isRecord(value) ? value : {}
  const pr = checkPr(about.pr)
  return { workspaceId: stringOrNull(about.workspaceId), space: stringOrNull(about.space), paneId: stringOrNull(about.paneId), agent: stringOrNull(about.agent), sessionId: stringOrNull(about.sessionId), pr: pr ?? null }
}

// "sending" on load means Got6 stopped mid-send: it may have arrived, so it is never typed again.
export function parseDelivery(value: unknown): DecisionDelivery | undefined {
  if (!isRecord(value) || typeof value.at !== "string") return undefined
  const state = DELIVERY_STATES.find((candidate) => candidate === value.state)
  if (state === undefined) return undefined
  const why = typeof value.why === "string" ? value.why : state === "sending" ? "Got6 stopped while sending" : undefined
  return { state: state === "sending" ? "unsure" : state, at: value.at, ...(why === undefined ? {} : { why }), ...(value.viaLead === true ? { viaLead: true } : {}) }
}

function parseClosed(value: unknown): DecisionClosed | undefined {
  if (!isRecord(value) || (value.how !== "dismissed" && value.how !== "withdrawn" && value.how !== "settled" && value.how !== "to_lead") || typeof value.at !== "string") return undefined
  return { how: value.how, at: value.at, ...(typeof value.reason === "string" ? { reason: value.reason } : {}) }
}

function validIndex(value: unknown, length: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < length
}

// An option picked, or typed text on a card with no options.
function parseAnswer(value: unknown, options: readonly string[], inSet = false): DecisionAnswer | null {
  if (!isRecord(value) || typeof value.at !== "string") return null
  const where = typeof value.device === "string" ? { device: value.device } : {}
  // A set card also takes typed text ("Other").
  if (options.length === 0 || (inSet && value.option === null)) return value.option === null && typeof value.text === "string" ? { option: null, text: value.text, at: value.at, ...where } : null
  return validIndex(value.option, options.length) ? { option: value.option, at: value.at, ...where } : null
}

function parseRaiser(value: unknown): DecisionRaiser | undefined {
  return isRecord(value) && typeof value.paneId === "string" && typeof value.name === "string" ? { paneId: value.paneId, name: value.name } : undefined
}

function parseDecision(value: unknown, setOf: ReadonlyMap<string, string>): Decision | null {
  if (!isRecord(value)) return null
  const { id, title, options, pick, why, assumed, priority, at, bumpedAt, answer } = value
  if (typeof id !== "string" || typeof title !== "string" || typeof why !== "string" || typeof at !== "string") return null
  if (!Array.isArray(options) || !options.every((option) => typeof option === "string") || options.length === 1) return null
  if (pick !== null && !validIndex(pick, options.length)) return null
  const level = DECISION_PRIORITIES.find((candidate) => candidate === priority)
  if (level === undefined) return null
  const lines = Array.isArray(assumed) ? assumed.filter((line): line is string => typeof line === "string") : []
  // Only a card a parsed set lists keeps its set; else it is a plain card again, its draft dropped.
  const memberOf = setOf.get(id)
  const setId = memberOf !== undefined && memberOf === value.setId ? memberOf : undefined
  const answered = parseAnswer(answer, options, setId !== undefined)
  const draft = setId !== undefined && answered === null && parseClosed(value.closed) === undefined ? parseAnswer(value.draft, options, true) : null
  const raisedBy = parseRaiser(value.raisedBy)
  const closed = answered === null ? parseClosed(value.closed) : undefined
  // An answer, or a dismissal or withdrawal the agent that raised the card is told of.
  const delivery = answered !== null || (closed !== undefined && closed.how !== "settled" && closed.how !== "to_lead") ? parseDelivery(value.delivery) : undefined
  const leadTold = closed?.how === "to_lead" && typeof value.leadTold === "string" ? value.leadTold : undefined
  const evidence = checkEvidence(value)
  const actions = Array.isArray(value.actions) && value.actions.length === options.length ? value.actions.map(parseCardAction) : null
  const applied = answered === null ? undefined : parseApplied(value.applied)
  const replies = Array.isArray(value.replies) && value.replies.length === options.length ? value.replies.map((reply: unknown) => (typeof reply === "string" && reply !== "" ? reply : null)) : null
  return {
    id,
    title,
    ...(typeof value.question === "string" && value.question !== "" ? { question: value.question } : {}),
    options,
    ...(replies !== null && replies.some((reply) => reply !== null) ? { replies } : {}),
    pick,
    why,
    assumed: lines,
    priority: level,
    about: parseAbout(value.about),
    at,
    ...(typeof bumpedAt === "string" ? { bumpedAt } : {}),
    ...(raisedBy ? { raisedBy } : {}),
    ...(typeof value.leadWhy === "string" ? { leadWhy: value.leadWhy } : {}),
    ...(typeof value.sourceId === "string" ? { sourceId: value.sourceId } : {}),
    ...(typeof value.context === "string" && value.context !== "" ? { context: value.context.slice(0, MAX_CARD_CONTEXT) } : {}),
    answer: answered,
    ...(closed ? { closed } : {}),
    ...(delivery ? { delivery } : {}),
    ...(leadTold === undefined ? {} : { leadTold }),
    ...(setId === undefined ? {} : { setId }),
    ...(draft === null ? {} : { draft }),
    ...(actions !== null && actions.some((action) => action !== null) ? { actions } : {}),
    ...(applied ? { applied } : {}),
    ...(evidence.ok ? evidence.evidence : {}),
  }
}

// An open card with no options from before they went to the lead: closed and handed to the lead, once.
function toLeadOnLoad(decision: Decision, at: string): Decision {
  if (!isOpenDecision(decision) || decision.options.length > 0) return decision
  return { ...decision, closed: { how: "to_lead", at, reason: "no options" } }
}

function parseRecipient(value: unknown): SetRecipient | null {
  if (!isRecord(value) || typeof value.name !== "string") return null
  const delivery = parseDelivery(value.delivery)
  return { about: parseAbout(value.about), name: value.name, ...(delivery ? { delivery } : {}) }
}

function parseSet(value: unknown): CardSet | null {
  if (!isRecord(value)) return null
  const { id, title, at, cardIds } = value
  if (typeof id !== "string" || typeof title !== "string" || typeof at !== "string" || !Array.isArray(cardIds)) return null
  const ids = cardIds.filter((one): one is string => typeof one === "string")
  if (ids.length === 0) return null
  const raisedBy = parseRaiser(value.raisedBy)
  const submitted = isRecord(value.submitted) && typeof value.submitted.at === "string" ? { at: value.submitted.at, early: value.submitted.early === true } : undefined
  return {
    id,
    title,
    at,
    ...(raisedBy ? { raisedBy } : {}),
    about: parseAbout(value.about),
    cardIds: ids,
    recipients: (Array.isArray(value.recipients) ? value.recipients : []).flatMap((one) => parseRecipient(one) ?? []),
    ...(submitted ? { submitted } : {}),
    ...(typeof value.recap === "string" ? { recap: value.recap } : {}),
    ...(typeof value.leadTold === "string" ? { leadTold: value.leadTold } : {}),
  }
}

export function parseLeadDesk(raw: string | null, now: () => number = Date.now): LeadDeskData {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw ?? "")
  } catch {
    return EMPTY
  }
  if (!isRecord(parsed)) return EMPTY
  const at = new Date(now()).toISOString()
  // Older versions drop sets and the fields on cards that name them; such cards load as plain ones.
  const parsedSets = (Array.isArray(parsed.sets) ? parsed.sets : []).flatMap((value) => parseSet(value) ?? [])
  const setOf = new Map(parsedSets.flatMap((set) => set.cardIds.map((cardId): [string, string] => [cardId, set.id])))
  const decisions = (Array.isArray(parsed.decisions) ? parsed.decisions : []).flatMap((value) => {
    const decision = parseDecision(value, setOf)
    return decision === null ? [] : [toLeadOnLoad(decision, at)]
  })
  const sets = trimSets(parsedSets.map((set) => ({ ...set, cardIds: set.cardIds.filter((cardId) => decisions.some((decision) => decision.id === cardId && decision.setId === set.id)) })), decisions)
  const paneId = stringOrNull(parsed.paneId)
  // A lead the owner had switched off (old beta switch) comes back paused, not active.
  const wasOff = parsed.enabled === false && paneId !== null
  return {
    workspaceId: stringOrNull(parsed.workspaceId),
    personId: stringOrNull(parsed.personId),
    paneId,
    paused: parsed.paused === true || wasOff,
    decisions,
    started: (Array.isArray(parsed.started) ? parsed.started : []).flatMap((value) => parseStarted(value) ?? []),
    held: (Array.isArray(parsed.held) ? parsed.held : []).flatMap((value) => parseHeld(value) ?? []),
    sets,
  }
}

// Same question about the same thing: one open card.
function sameCard(a: Pick<Decision, "title" | "about" | "raisedBy">, b: Pick<Decision, "title" | "about" | "raisedBy">): boolean {
  return a.title.toLowerCase() === b.title.toLowerCase() && a.about.workspaceId === b.about.workspaceId && a.about.paneId === b.about.paneId && a.about.pr === b.about.pr && a.raisedBy?.paneId === b.raisedBy?.paneId
}

// Cards of an open set count once.
function countedOpen(decisions: readonly Decision[]): Decision[] {
  const seen = new Set<string>()
  return decisions.filter(isOpenDecision).filter((decision) => {
    if (decision.setId === undefined) return true
    if (seen.has(decision.setId)) return false
    seen.add(decision.setId)
    return true
  })
}

const queuedSet = (set: CardSet): boolean => set.recipients.some((recipient) => recipient.delivery?.state === "queued")

// A set is kept while a card of it is, or a recap still waits for an agent.
function trimSets(sets: readonly CardSet[], decisions: readonly Decision[]): CardSet[] {
  const ids = new Set(decisions.map((decision) => decision.id))
  return sets.map((set) => ({ ...set, cardIds: set.cardIds.filter((id) => ids.has(id)) })).filter((set) => set.cardIds.length > 0 || queuedSet(set))
}

function trimDone(decisions: readonly Decision[]): Decision[] {
  const answered = decisions.filter((decision) => decision.answer !== null).sort((a, b) => (b.answer?.at ?? "").localeCompare(a.answer?.at ?? ""))
  const closed = decisions.filter((decision) => decision.answer === null && decision.closed !== undefined).sort((a, b) => (b.closed?.at ?? "").localeCompare(a.closed?.at ?? ""))
  const kept = new Set([...answered.slice(0, MAX_ANSWERED_DECISIONS), ...closed.slice(0, MAX_CLOSED_DECISIONS)].map((decision) => decision.id))
  // An answer still waiting for its agent, or a question for the lead not yet sent or still open in a reply (it would
  // be asked again), is never trimmed.
  const forLead = (decision: Decision): boolean => decision.closed?.how === "to_lead" && (decision.leadTold === undefined || decision.sourceId !== undefined)
  return decisions.filter((decision) => isOpenDecision(decision) || kept.has(decision.id) || decision.delivery?.state === "queued" || forLead(decision))
}

export function createMemoryLeadDesk(persist: (text: string) => Promise<void> = async () => undefined, initial: LeadDeskData = EMPTY, newId: () => string = () => randomBytes(6).toString("hex"), now: () => number = Date.now): LeadDesk {
  let data = initial
  let queue: Promise<unknown> = Promise.resolve()
  // Saved first, kept only once saved, so memory and disk never disagree.
  const change = <T>(edit: (current: LeadDeskData) => { next: LeadDeskData | null; result: T }): Promise<T> => {
    const write = async (): Promise<T> => {
      const { next, result } = edit(data)
      if (next !== null) {
        await persist(JSON.stringify(next, null, 2))
        data = next
      }
      return result
    }
    const next = queue.then(write)
    queue = next.catch(() => undefined)
    return next
  }

  return {
    data: () => structuredClone(data),
    setDesk: (edit) => change((current) => ({ next: { ...current, ...edit }, result: undefined })),
    setPaused: (paused) => change((current) => ({ next: { ...current, paused }, result: undefined })),
    addDecision: (input, perAgent) =>
      change((current): { next: LeadDeskData | null; result: AddDecision } => {
        const at = new Date(now()).toISOString()
        const repeat = current.decisions.find((decision) => isOpenDecision(decision) && decision.setId === undefined && sameCard(decision, input))
        if (repeat) {
          // The options and pick stay as first shown, so a click never lands on an option the owner did not see. Evidence is the newest.
          // On an agent's card the assumptions are the lead's, so they stay.
          const { chips: _chips, link: _link, ...kept } = repeat
          const assumed = repeat.raisedBy ? repeat.assumed : input.assumed
          const bumped: Decision = { ...kept, priority: input.priority, why: input.why, assumed, bumpedAt: at, ...(input.chips ? { chips: input.chips } : {}), ...(input.link ? { link: input.link } : {}) }
          return { next: { ...current, decisions: current.decisions.map((decision) => (decision.id === repeat.id ? bumped : decision)) }, result: { ok: true, decision: bumped, bumped: true } }
        }
        const open = countedOpen(current.decisions)
        if (open.length >= MAX_OPEN_DECISIONS) return { next: null, result: { ok: false, error: "too_many" } }
        const raiser = input.raisedBy?.paneId
        if (perAgent !== undefined && raiser !== undefined && open.filter((decision) => decision.raisedBy?.paneId === raiser).length >= perAgent) return { next: null, result: { ok: false, error: "too_many_for_agent" } }
        const decision: Decision = { ...input, id: newId(), at, answer: null }
        return { next: { ...current, decisions: [...current.decisions, decision] }, result: { ok: true, decision, bumped: false } }
      }),
    handToLead: (input, perAgent) =>
      change((current): { next: LeadDeskData | null; result: AddDecision } => {
        const waiting = current.decisions.filter(waitsForLead)
        const repeat = waiting.find((decision) => sameCard(decision, input))
        if (repeat) return { next: null, result: { ok: true, decision: repeat, bumped: true } }
        if (waiting.length >= MAX_OPEN_DECISIONS) return { next: null, result: { ok: false, error: "too_many" } }
        const raiser = input.raisedBy?.paneId
        if (perAgent !== undefined && raiser !== undefined && waiting.filter((decision) => decision.raisedBy?.paneId === raiser).length >= perAgent) return { next: null, result: { ok: false, error: "too_many_for_agent" } }
        const at = new Date(now()).toISOString()
        const decision: Decision = { ...input, id: newId(), at, answer: null, closed: { how: "to_lead", at } }
        const decisions = trimDone([...current.decisions, decision])
        return { next: { ...current, decisions, sets: trimSets(current.sets, decisions) }, result: { ok: true, decision, bumped: false } }
      }),
    addSet: (input, cards, perAgent) =>
      change((current): { next: LeadDeskData | null; result: AddSet } => {
        const at = new Date(now()).toISOString()
        const open = countedOpen(current.decisions)
        if (open.length >= MAX_OPEN_DECISIONS) return { next: null, result: { ok: false, error: "too_many" } }
        const raiser = input.raisedBy?.paneId
        if (perAgent !== undefined && raiser !== undefined && open.filter((decision) => decision.raisedBy?.paneId === raiser).length >= perAgent) return { next: null, result: { ok: false, error: "too_many_for_agent" } }
        const setId = newId()
        const decisions = cards.map((card): Decision => ({ ...card, ...(input.raisedBy === undefined ? {} : { raisedBy: input.raisedBy }), id: newId(), at, answer: null, setId }))
        const set: CardSet = { ...input, id: setId, at, cardIds: decisions.map((decision) => decision.id) }
        return { next: { ...current, decisions: [...current.decisions, ...decisions], sets: [...current.sets, set] }, result: { ok: true, set, decisions } }
      }),
    setDraft: (setId, cardId, input) =>
      change((current): { next: LeadDeskData | null; result: DraftDecision } => {
        const set = current.sets.find((one) => one.id === setId)
        const found = current.decisions.find((decision) => decision.id === cardId)
        if (!set || !found) return { next: null, result: { ok: false, error: "not_found" } }
        if (found.setId !== setId) return { next: null, result: { ok: false, error: "not_in_set" } }
        if (set.submitted !== undefined) return { next: null, result: { ok: false, error: "submitted" } }
        if (found.answer !== null) return { next: null, result: { ok: false, error: "answered" } }
        if (found.closed !== undefined) return { next: null, result: { ok: false, error: "closed" } }
        if (input.clear === true) {
          if (found.draft === undefined) return { next: null, result: { ok: true, decision: found } }
          const { draft: _gone, ...bare } = found
          return { next: { ...current, decisions: current.decisions.map((old) => (old.id === cardId ? bare : old)) }, result: { ok: true, decision: bare } }
        }
        const { option, shown } = input
        if (option !== null && (!validIndex(option, found.options.length))) return { next: null, result: { ok: false, error: "bad_option" } }
        if (option !== null && found.options[option] !== shown) return { next: null, result: { ok: false, error: "changed" } }
        const where = input.device === undefined ? {} : { device: input.device }
        const draft: DecisionAnswer = option === null ? { option: null, text: shown, at: input.at, ...where } : { option, at: input.at, ...where }
        const decision: Decision = { ...found, draft }
        return { next: { ...current, decisions: current.decisions.map((old) => (old.id === cardId ? decision : old)) }, result: { ok: true, decision } }
      }),
    submitSet: (setId, input) =>
      change((current): { next: LeadDeskData | null; result: SubmitSet } => {
        const set = current.sets.find((one) => one.id === setId)
        if (!set) return { next: null, result: { ok: false, error: "not_found" } }
        if (set.submitted !== undefined) return { next: null, result: { ok: false, error: "submitted" } }
        const open = set.cardIds.flatMap((id) => current.decisions.find((decision) => decision.id === id && isOpenDecision(decision)) ?? [])
        const missing = open.filter((card) => card.draft === undefined).length
        if (missing > 0 && !input.early) return { next: null, result: { ok: false, error: "unanswered", unanswered: missing } }
        const resolve = (card: Decision): Decision => {
          const { draft, ...rest } = card
          return draft === undefined ? { ...rest, closed: { how: "settled", at: input.at, reason: UNANSWERED_REASON } } : { ...rest, answer: { ...draft, at: input.at } }
        }
        const resolved = open.map(resolve)
        const byId = new Map(resolved.map((card) => [card.id, card]))
        const recap = recapText(set.title, resolved)
        const recipients = set.recipients.map((recipient) => {
          const delivery = recipient.about.paneId === null ? undefined : input.deliveries[recipient.about.paneId]
          return delivery === undefined ? recipient : { ...recipient, delivery }
        })
        const sent: CardSet = { ...set, recipients, recap, submitted: { at: input.at, early: missing > 0 } }
        const decisions = trimDone(current.decisions.map((old) => byId.get(old.id) ?? old))
        return { next: { ...current, decisions, sets: trimSets(current.sets.map((one) => (one.id === setId ? sent : one)), decisions) }, result: { ok: true, set: sent, cards: resolved } }
      }),
    setSetDelivery: (setId, paneId, delivery, from) =>
      change((current) => {
        const set = current.sets.find((one) => one.id === setId)
        const has = (recipient: SetRecipient): boolean => recipient.about.paneId === paneId && recipient.delivery !== undefined && from.includes(recipient.delivery.state)
        if (!set || !set.recipients.some(has)) return { next: null, result: false }
        const moved = set.recipients.map((recipient) => (has(recipient) ? { ...recipient, delivery } : recipient))
        return { next: { ...current, sets: current.sets.map((one) => (one.id === setId ? { ...set, recipients: moved } : one)) }, result: true }
      }),
    markSetLeadTold: (setId, at) =>
      change((current) => {
        const set = current.sets.find((one) => one.id === setId)
        if (!set) return { next: null, result: undefined }
        const { leadTold: _told, ...rest } = set
        return { next: { ...current, sets: current.sets.map((one) => (one.id === setId ? (at === null ? rest : { ...rest, leadTold: at }) : one)) }, result: undefined }
      }),
    refuseDuplicate: (questions, workspaceId, raiser) =>
      change((current): { next: LeadDeskData | null; result: SetDuplicate | null } => {
        const found = findSetDuplicate(questions, workspaceId, current.sets, current.decisions)
        if (found === null) return { next: null, result: null }
        const result: SetDuplicate = { ...found, merged: raiser !== null }
        const set = current.sets.find((one) => one.id === found.setId)
        const known = raiser === null || set === undefined || set.recipients.some((recipient) => recipient.about.paneId === raiser.about.paneId)
        if (known || set === undefined || raiser === null) return { next: null, result }
        return { next: { ...current, sets: current.sets.map((one) => (one.id === set.id ? { ...set, recipients: [...set.recipients, raiser] } : one)) }, result }
      }),
    markLeadTold: (ids, at) =>
      change((current) => {
        const marks = (decision: Decision): boolean => ids.includes(decision.id) && decision.closed?.how === "to_lead"
        if (!current.decisions.some(marks)) return { next: null, result: undefined }
        const marked = (decision: Decision): Decision => {
          if (at !== null) return { ...decision, leadTold: at }
          const { leadTold: _told, ...rest } = decision
          return rest
        }
        return { next: { ...current, decisions: current.decisions.map((decision) => (marks(decision) ? marked(decision) : decision)) }, result: undefined }
      }),
    answer: (id, option, at, shown, delivery, device) =>
      change((current): { next: LeadDeskData | null; result: AnswerDecision } => {
        const found = current.decisions.find((decision) => decision.id === id)
        if (!found) return { next: null, result: { ok: false, error: "not_found" } }
        if (found.answer !== null) return { next: null, result: { ok: false, error: "answered", ...(found.answer.device === undefined ? {} : { device: found.answer.device }) } }
        if (found.closed !== undefined) return { next: null, result: { ok: false, error: "closed" } }
        if (found.setId !== undefined) return { next: null, result: { ok: false, error: "in_set" } }
        const typed = found.options.length === 0
        if (typed !== (option === null)) return { next: null, result: { ok: false, error: "bad_option" } }
        if (option !== null && !validIndex(option, found.options.length)) return { next: null, result: { ok: false, error: "bad_option" } }
        if (option !== null && found.options[option] !== shown) return { next: null, result: { ok: false, error: "changed" } }
        const where = device === undefined ? {} : { device }
        const answer: DecisionAnswer = option === null ? { option: null, text: shown, at, ...where } : { option, at, ...where }
        const decision: Decision = { ...found, answer, ...(delivery ? { delivery } : {}) }
        const decisions = trimDone(current.decisions.map((old) => (old.id === id ? decision : old)))
        return { next: { ...current, decisions, sets: trimSets(current.sets, decisions) }, result: { ok: true, decision } }
      }),
    annotate: (id, note) =>
      change((current): { next: LeadDeskData | null; result: AnnotateDecision } => {
        const found = current.decisions.find((decision) => decision.id === id)
        if (!found) return { next: null, result: { ok: false, error: "not_found" } }
        if (found.answer !== null) return { next: null, result: { ok: false, error: "answered" } }
        if (found.closed !== undefined) return { next: null, result: { ok: false, error: "closed" } }
        if (!found.raisedBy) return { next: null, result: { ok: false, error: "not_agent_card" } }
        const pick = pickIndex(found.options, note.pick)
        if (pick === undefined) return { next: null, result: { ok: false, error: "bad_pick" } }
        const decision: Decision = { ...found, pick, leadWhy: note.why, assumed: note.assumed }
        return { next: { ...current, decisions: current.decisions.map((old) => (old.id === id ? decision : old)) }, result: { ok: true, decision } }
      }),
    setDelivery: (id, delivery, from) =>
      change((current) => {
        const found = current.decisions.find((decision) => decision.id === id)
        if (!found || found.delivery === undefined || !from.includes(found.delivery.state)) return { next: null, result: false }
        return { next: { ...current, decisions: current.decisions.map((decision) => (decision.id === id ? { ...decision, delivery } : decision)) }, result: true }
      }),
    setApplied: (id, applied) =>
      change((current) => {
        if (!current.decisions.some((decision) => decision.id === id && decision.answer !== null)) return { next: null, result: undefined }
        return { next: { ...current, decisions: current.decisions.map((decision) => (decision.id === id ? { ...decision, applied } : decision)) }, result: undefined }
      }),
    close: (id, closed, delivery) =>
      change((current): { next: LeadDeskData | null; result: CloseDecision } => {
        const found = current.decisions.find((decision) => decision.id === id)
        if (!found) return { next: null, result: { ok: false, error: "not_found" } }
        if (found.answer !== null) return { next: null, result: { ok: false, error: "answered" } }
        const settling = closed.how === "settled" && found.closed?.how === "to_lead"
        if (found.closed !== undefined && !settling) return { next: null, result: { ok: false, error: "closed" } }
        // Closed "to_lead" here, the lead already has it (the owner wrote to it about the card): never typed in again.
        const told = closed.how === "to_lead" && !settling ? { leadTold: closed.at } : {}
        const decision: Decision = { ...found, closed, ...told, ...(delivery ? { delivery } : {}) }
        const decisions = trimDone(current.decisions.map((old) => (old.id === id ? decision : old)))
        return { next: { ...current, decisions, sets: trimSets(current.sets, decisions) }, result: { ok: true, decision } }
      }),
    reopen: (id) =>
      change((current) => {
        if (!current.decisions.some((decision) => decision.id === id && !isOpenDecision(decision))) return { next: null, result: undefined }
        const reopened = (decision: Decision): Decision => {
          const { closed: _closed, delivery: _delivery, applied: _applied, ...rest } = decision
          return { ...rest, answer: null }
        }
        return { next: { ...current, decisions: current.decisions.map((decision) => (decision.id === id ? reopened(decision) : decision)) }, result: undefined }
      }),
    addStarted: (entry) => change((current) => ({ next: { ...current, started: [...current.started.filter((old) => old.paneId !== entry.paneId), entry] }, result: undefined })),
    forgetStarted: (paneIds) =>
      change((current) => {
        const kept = current.started.filter((old) => !paneIds.includes(old.paneId))
        return { next: kept.length === current.started.length ? null : { ...current, started: kept }, result: undefined }
      }),
    holdJob: (input) =>
      change((current): { next: LeadDeskData | null; result: { ok: true; job: HeldJob } | { ok: false; error: "too_many" } } => {
        if (current.held.length >= MAX_HELD_JOBS) return { next: null, result: { ok: false, error: "too_many" } }
        const job: HeldJob = { ...input, id: newId(), at: new Date(now()).toISOString() }
        return { next: { ...current, held: [...current.held, job] }, result: { ok: true, job } }
      }),
    takeJob: (id) =>
      change((current) => {
        const job = current.held.find((candidate) => candidate.id === id) ?? null
        return { next: job === null ? null : { ...current, held: current.held.filter((candidate) => candidate.id !== id) }, result: job }
      }),
    putBack: (job) => change((current) => ({ next: { ...current, held: [job, ...current.held.filter((candidate) => candidate.id !== job.id)] }, result: undefined })),
  }
}

export async function openLeadDesk(dir: string): Promise<LeadDesk> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FILE)
  return createMemoryLeadDesk((text) => writeAtomically(file, text), parseLeadDesk(await readOptional(file)))
}

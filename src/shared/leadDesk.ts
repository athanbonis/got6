import { actionResultText, CARD_ACTION_ERROR, cardActionLabel, checkCardActionInput, type ApplyResult, type CardAction, type CardActionInput } from "./cardActions.js"
import { isRecord } from "./guards.js"
import { withoutHidden } from "./hiddenText.js"
import { CHIP_TONES, isTone, MAX_CHIPS, type PanelChip } from "./panelFields.js"
import { httpsLink } from "./panelText.js"
import type { SetView } from "./cardSets.js"

// Lead desk: a lead agent that coordinates and brings the owner Decision cards. Agent-neutral.

export const LEAD_DEFAULT_NAME = "Got6"
export const LEAD_SPACE_LABEL = "Lead desk"

export type DecisionPriority = "blocking" | "today" | "whenever"
export const DECISION_PRIORITIES: readonly DecisionPriority[] = ["blocking", "today", "whenever"]

export const MAX_TITLE = 160
export const MAX_OPTION = 60
export const MIN_OPTIONS = 2
export const MAX_OPTIONS = 4
export const MAX_WHY = 300
export const MAX_ASSUMED = 3
export const MAX_ASSUMED_LINE = 160
export const MAX_NAME_ARG = 100
export const MAX_REASON = 200
export const MAX_CARD_ID = 64
export const MAX_CHIP_TEXT = 40
export const MAX_CHIP_LABEL = 20
export const MAX_LINK_LABEL = 40
// decide's own caps: a plain question, short options, a reply in the owner's voice.
export const MAX_QUESTION = 90
export const MAX_CONTEXT_LINE = 140
export const MAX_OPTION_LABEL = 32
export const MAX_REPLY = 90
export const MAX_DECIDE_WHY = 120
export const MAX_DECIDE_ASSUMED_LINE = 120

// What a card is about: names as the lead gave them, ids once Got6 found them.
export interface DecisionAbout {
  workspaceId: string | null
  space: string | null
  paneId: string | null
  agent: string | null
  // The agent's session when the card was made; an answer never goes to a newer one.
  sessionId: string | null
  // "#12" or a GitHub pull request URL, shown as text only.
  pr: string | null
}

// How the owner's answer gets to the agent the card names. Saved before typing, so it is never typed twice.
export type DeliveryState = "queued" | "sending" | "sent" | "unsure" | "dropped"
export const DELIVERY_STATES: readonly DeliveryState[] = ["queued", "sending", "sent", "unsure", "dropped"]

export interface DecisionDelivery {
  state: DeliveryState
  why?: string
  at: string
  // The owner sent it to the lead instead, after it was dropped.
  viaLead?: true
}

// option null: the owner typed text (a card with no options).
export interface DecisionAnswer {
  option: number | null
  text?: string
  at: string
  // The device it was answered on; left out on older cards.
  device?: string
}

// Closed without an answer: the owner dismissed it, the lead withdrew it with a reason, the agent's question settled,
// or it had no options and went to the lead instead (never on the owner's list).
export interface DecisionClosed {
  how: "dismissed" | "withdrawn" | "settled" | "to_lead"
  at: string
  reason?: string
}

// An agent that put a card on the list itself (ask_owner, or a question in its reply).
export interface DecisionRaiser {
  paneId: string
  name: string
}

// One https link on a card ("Health report"), drawn by Got6.
export interface DecisionLink {
  label: string
  url: string
}

// Optional evidence on a card: chips in the panel tones and one https link.
export interface DecisionEvidence {
  chips?: PanelChip[]
  link?: DecisionLink
}

export interface Decision extends DecisionEvidence {
  id: string
  // On cards from before decide took a question, the question itself; on newer ones the same text as question.
  title: string
  // The plain question (decide); left out on older cards and agents' cards: read it with questionOf.
  question?: string
  // Empty: the owner types an answer.
  options: string[]
  // What each option says as the owner's own words, by index; null: the label.
  replies?: (string | null)[]
  // Index of the lead's pick in options; null on an agent's card until the lead annotates it.
  pick: number | null
  // The lead's why, or on an agent's card the agent's ("" when it gave none).
  why: string
  assumed: string[]
  priority: DecisionPriority
  about: DecisionAbout
  at: string
  raisedBy?: DecisionRaiser
  // The lead's note on an agent's card.
  leadWhy?: string
  // A card made from a question in a reply: that reply's id.
  sourceId?: string
  // On such a card, what the reply said just before the question: plain text, at most MAX_CARD_CONTEXT.
  // On a lead's card, its one line of what happened.
  context?: string
  // A repeat of the same open card moves this, not the count.
  bumpedAt?: string
  answer: DecisionAnswer | null
  closed?: DecisionClosed
  // Only on a card that names an agent, once answered.
  delivery?: DecisionDelivery
  // What each option does when picked, by index; null for a plain one.
  actions?: (CardAction | null)[]
  // What the picked option's action did.
  applied?: ApplyResult
  // On a card sent to the lead: when Got6 typed it in. Set before typing, so it is never typed twice.
  leadTold?: string
  // The set (an interview) this card belongs to: it is answered as a draft and sent with the others (see cardSets.ts).
  setId?: string
  // The owner's pick on an open set card, kept until the set is sent; the card stays open.
  draft?: DecisionAnswer
}

// A card to add, without what the desk fills in itself; the desk's answer to adding one.
export type NewDecision = Omit<Decision, "id" | "at" | "answer" | "bumpedAt" | "closed" | "setId" | "draft">
export type AddDecision = { ok: true; decision: Decision; bumped: boolean } | { ok: false; error: "too_many" | "too_many_for_agent" }

export function isOpenDecision(decision: Pick<Decision, "answer" | "closed">): boolean {
  return decision.answer === null && decision.closed === undefined
}

// What "Other…" on a card puts in front of the owner's message to the lead.
export function aboutCardPrefix(question: string): string {
  return `About ${question.replace(/\s+/g, " ").trim()}: `
}

// The open card a message to the lead is about: one "Other…" started, the prefix kept and something typed after it.
export function discussedCard<T extends Pick<Decision, "question" | "title" | "answer" | "closed">>(decisions: readonly T[], text: string): T | null {
  const said = text.trimStart()
  const found = decisions.filter((decision) => {
    const prefix = aboutCardPrefix(questionOf(decision))
    return isOpenDecision(decision) && said.startsWith(prefix) && said.slice(prefix.length).trim() !== ""
  })
  return found.sort((a, b) => questionOf(b).length - questionOf(a).length)[0] ?? null
}

// A question with no options, sent to the lead and not typed into it yet.
export function waitsForLead(decision: Pick<Decision, "closed" | "leadTold">): boolean {
  return decision.closed?.how === "to_lead" && decision.leadTold === undefined
}

// The lead's line for such a question: who asks, where, and what the reply said before it.
export function leadQuestionLine(decision: Pick<Decision, "title" | "about" | "raisedBy" | "context">): string {
  const agent = decision.raisedBy?.name ?? decision.about.agent ?? "An agent"
  const where = decision.about.space === null || decision.about.space === "" ? "" : ` in ${decision.about.space}`
  const context = decision.context === undefined || decision.context === "" ? "" : ` (context: ${decision.context.replace(/\s+/g, " ").trim()})`
  return `${agent}${where} asks: ${decision.title}${context}`
}

// What the lead reads for questions agents asked without options.
export function leadQuestionsText(lines: readonly string[]): string {
  if (lines.length === 0) return ""
  const how = lines.length === 1 ? "Answer it yourself" : "Answer each yourself"
  return [...lines, `${how} with send_task, or ask the owner with decide and real options.`].join("\n")
}

// The card's question: question on new cards, title on older ones.
export function questionOf(decision: Pick<Decision, "question" | "title">): string {
  return decision.question ?? decision.title
}

export interface DecisionInput extends DecisionEvidence {
  question: string
  context?: string
  options: string[]
  // Only when some option has a reply.
  replies?: (string | null)[]
  pick: number
  why: string
  assumed: string[]
  priority: DecisionPriority
  space: string | null
  agent: string | null
  pr: string | null
  // Only when some option has an action; labels in options are Got6's, from the names as given.
  actions?: (CardActionInput | null)[]
}

// A job the owner gave the lead, kept until it is sent to it (the lead paused, busy or starting).
export interface HeldJob {
  id: string
  text: string
  // The space the owner picked, as a hint; null: the lead picks.
  workspaceId: string | null
  space: string | null
  at: string
  // Not the owner's words: a scheduled job or follow-up, with the short line the chat shows for it.
  line?: string
}

// The longest job the owner can give the lead.
export const MAX_JOB_TEXT = 20_000
// Held at once; more is refused so the owner's text stays in the box.
export const MAX_HELD_JOBS = 20

export interface LeadDeskView {
  workspaceId: string | null
  paneId: string | null
  paused: boolean
  decisions: Decision[]
  held: HeldJob[]
  // Open sets with their cards; the set's cards are not in decisions.
  sets?: SetView[]
}

// What the lead reads for a job the owner gave it.
export function leadJobText(job: Pick<HeldJob, "text" | "space">): string {
  return `New job${job.space === null ? "" : ` for ${job.space}`}: ${job.text}`
}

export type DecisionCheck = { ok: true; input: DecisionInput } | { ok: false; error: string }

export function oneLine(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const text = value.replace(/\s+/g, " ").trim()
  return text === "" || text.length > max ? null : text
}

function optionalName(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null
  return oneLine(value, MAX_NAME_ARG) ?? undefined
}

const PR_NUMBER = /^#?(\d{1,7})$/
const PR_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/\d{1,7}$/

export function checkPr(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : ""
  const number = PR_NUMBER.exec(text)
  if (number) return `#${number[1]}`
  return PR_URL.test(text) ? text : undefined
}

function checkChip(value: unknown): PanelChip | null {
  if (!isRecord(value) || !isTone(value.tone)) return null
  const text = oneLine(value.text, MAX_CHIP_TEXT)
  if (text === null) return null
  if (value.label === undefined || value.label === null || value.label === "") return { text, tone: value.tone }
  const label = oneLine(value.label, MAX_CHIP_LABEL)
  return label === null ? null : { text, tone: value.tone, label }
}

type EvidenceCheck = { ok: true; evidence: DecisionEvidence } | { ok: false; error: string }

// Chips and link for a card: missing is fine, anything given must be good.
export function checkEvidence(args: Record<string, unknown>): EvidenceCheck {
  const evidence: DecisionEvidence = {}
  const rawChips = args.chips ?? []
  const chipError = `chips: at most ${MAX_CHIPS} of { text (up to ${MAX_CHIP_TEXT} characters), tone (${CHIP_TONES.join(", ")}), label (optional, up to ${MAX_CHIP_LABEL}) }.`
  if (!Array.isArray(rawChips) || rawChips.length > MAX_CHIPS) return { ok: false, error: chipError }
  const chips = rawChips.map(checkChip)
  const good = chips.filter((chip) => chip !== null)
  if (good.length !== chips.length) return { ok: false, error: chipError }
  if (good.length > 0) evidence.chips = good
  if (args.link !== undefined && args.link !== null) {
    const linkError = `link: { label (up to ${MAX_LINK_LABEL} characters), url (https) }.`
    if (!isRecord(args.link)) return { ok: false, error: linkError }
    const label = oneLine(args.link.label, MAX_LINK_LABEL)
    const url = httpsLink(args.link.url)
    if (label === null || url === null) return { ok: false, error: linkError }
    evidence.link = { label, url }
  }
  return { ok: true, evidence }
}

type OptionCheck = { ok: true; label: string; given: string | null; reply: string | null; action: CardActionInput | null } | { ok: false; error: string }

const OPTION_ERROR = `options: each a short string (1 to ${MAX_OPTION_LABEL} characters) or { label, reply?, action? }; reply is one line up to ${MAX_REPLY} characters, in the owner's voice.`

// One decide option: a short label, or { label, reply?, action? }. An action's label is Got6's, from the names given.
function checkOption(option: unknown): OptionCheck {
  if (typeof option === "string") {
    const label = oneLine(option, MAX_OPTION_LABEL)
    return label === null ? { ok: false, error: OPTION_ERROR } : { ok: true, label, given: null, reply: null, action: null }
  }
  if (!isRecord(option)) return { ok: false, error: OPTION_ERROR }
  const reply = option.reply === undefined || option.reply === null || option.reply === "" ? null : oneLine(option.reply, MAX_REPLY)
  if (reply === null && option.reply !== undefined && option.reply !== null && option.reply !== "") return { ok: false, error: OPTION_ERROR }
  if (option.action !== undefined) {
    const action = checkCardActionInput(option.action)
    if (action === null) return { ok: false, error: CARD_ACTION_ERROR }
    // The lead's own label (if any) still counts for pick; the card shows Got6's.
    return { ok: true, label: cardActionLabel(action), given: oneLine(option.label, MAX_OPTION_LABEL), reply, action }
  }
  const label = oneLine(option.label, MAX_OPTION_LABEL)
  return label === null ? { ok: false, error: OPTION_ERROR } : { ok: true, label, given: null, reply, action: null }
}

// A pick by text: the shown label, or the label the lead wrote on an option that carries an action.
function pickByText(options: readonly string[], given: readonly (string | null)[], pick: string): number {
  const want = pick.trim().toLowerCase()
  const shown = options.findIndex((option) => option.toLowerCase() === want)
  return shown >= 0 ? shown : given.findIndex((label) => label !== null && label.toLowerCase() === want)
}

// The decide tool's arguments; every field checked and capped. The error says what to fix, for the lead.
// title is still taken for question, as older leads send it.
export function checkDecisionInput(args: unknown): DecisionCheck {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const question = oneLine(args.question ?? args.title, MAX_QUESTION)
  if (question === null) return { ok: false, error: `question: one plain line, 1 to ${MAX_QUESTION} characters.` }
  const context = args.context === undefined || args.context === null || args.context === "" ? undefined : (oneLine(args.context, MAX_CONTEXT_LINE) ?? null)
  if (context === null) return { ok: false, error: `context: one line, up to ${MAX_CONTEXT_LINE} characters.` }
  const raw = args.options
  if (!Array.isArray(raw) || raw.length < MIN_OPTIONS || raw.length > MAX_OPTIONS) return { ok: false, error: `options: ${MIN_OPTIONS} to ${MAX_OPTIONS} of them.` }
  const checked = raw.map(checkOption)
  const options: string[] = []
  const replies: (string | null)[] = []
  const actions: (CardActionInput | null)[] = []
  const given: (string | null)[] = []
  for (const option of checked) {
    if (!option.ok) return option
    given.push(option.given)
    options.push(option.label)
    replies.push(option.reply)
    actions.push(option.action)
  }
  if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) return { ok: false, error: "options: each must differ." }
  const acting = actions.some((action) => action !== null) ? { actions } : {}
  const replying = replies.some((reply) => reply !== null) ? { replies } : {}
  const pick = typeof args.pick === "number" && Number.isInteger(args.pick) ? args.pick : typeof args.pick === "string" ? pickByText(options, given, args.pick) : -1
  if (pick < 0 || pick >= options.length) return { ok: false, error: "pick: one of the options' labels, as written." }
  const why = oneLine(args.why, MAX_DECIDE_WHY)
  if (why === null) return { ok: false, error: `why: one line, 1 to ${MAX_DECIDE_WHY} characters: what you checked.` }
  const rawAssumed = args.assumed ?? []
  if (!Array.isArray(rawAssumed) || rawAssumed.length > MAX_ASSUMED) return { ok: false, error: `assumed: at most ${MAX_ASSUMED} lines.` }
  const assumed = rawAssumed.map((line) => oneLine(line, MAX_DECIDE_ASSUMED_LINE))
  if (assumed.some((line) => line === null)) return { ok: false, error: `assumed: each one line, 1 to ${MAX_DECIDE_ASSUMED_LINE} characters.` }
  const priority = DECISION_PRIORITIES.find((candidate) => candidate === args.priority)
  if (priority === undefined) return { ok: false, error: "priority: blocking, today or whenever." }
  const space = optionalName(args.space)
  const agent = optionalName(args.agent)
  if (space === undefined || agent === undefined) return { ok: false, error: `space and agent: names, at most ${MAX_NAME_ARG} characters.` }
  const pr = checkPr(args.pr)
  if (pr === undefined) return { ok: false, error: "pr: a number like #12 or a GitHub pull request URL." }
  const evidence = checkEvidence(args)
  if (!evidence.ok) return evidence
  return { ok: true, input: { question, ...(context === undefined ? {} : { context }), options, ...replying, pick, why, assumed: assumed.filter((line) => line !== null), priority, space, agent, pr, ...acting, ...evidence.evidence } }
}

const RANK: Record<DecisionPriority, number> = { blocking: 0, today: 1, whenever: 2 }

// Open cards first, blocking first, then oldest; answered ones after, newest answer first; then closed ones, newest first.
export function sortDecisions(decisions: readonly Decision[]): Decision[] {
  const open = decisions.filter(isOpenDecision)
  const answered = decisions.filter((decision) => decision.answer !== null)
  const closed = decisions.filter((decision) => decision.answer === null && decision.closed !== undefined)
  open.sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.at.localeCompare(b.at))
  answered.sort((a, b) => (b.answer?.at ?? "").localeCompare(a.answer?.at ?? ""))
  closed.sort((a, b) => (b.closed?.at ?? "").localeCompare(a.closed?.at ?? ""))
  return [...open, ...answered, ...closed]
}

export function openDecisions(decisions: readonly Decision[]): number {
  return decisions.filter(isOpenDecision).length
}

export interface WithdrawInput {
  cardId: string
  reason: string
}

export type WithdrawCheck = { ok: true; input: WithdrawInput } | { ok: false; error: string }

// The withdraw tool's arguments, checked like decide's.
export function checkWithdrawInput(args: unknown): WithdrawCheck {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const cardId = oneLine(args.cardId, MAX_CARD_ID)
  if (cardId === null) return { ok: false, error: "cardId: the card's id, as decide or status gave it." }
  const reason = oneLine(args.reason, MAX_REASON)
  if (reason === null) return { ok: false, error: `reason: one line, 1 to ${MAX_REASON} characters.` }
  return { ok: true, input: { cardId, reason } }
}

// What the lead reads when the owner dismisses a card; with how it got to the agent that raised it.
export function dismissText(decision: Pick<Decision, "title" | "about" | "delivery">): string {
  const told = decision.delivery === undefined ? "" : `\n${deliveryLine(decision.about.agent ?? "the agent", decision.delivery)}`
  return `Dismissed: ${decision.title}${told}`
}

// A card an agent raised, closed by the owner or the lead without an answer: that agent is told. Not a settled one.
export function tellsRaiser(decision: Pick<Decision, "raisedBy" | "about">, how: DecisionClosed["how"]): boolean {
  return decision.raisedBy !== undefined && decision.about.paneId !== null && how !== "settled" && how !== "to_lead"
}

// What the agent gets: the owner's answer, or why its card closed.
export function agentDeliveryText(decision: Pick<Decision, "title" | "options" | "replies" | "answer" | "closed">): string {
  const closed = decision.answer === null ? decision.closed : undefined
  if (closed?.how === "dismissed") return `Decision "${decision.title}": dismissed by the owner — use your judgement.`
  // Fixed text: the lead's reason never goes into the agent, as the owner's words, past the lead's own send checks.
  if (closed?.how === "withdrawn") return `Decision "${decision.title}": withdrawn by the lead — use your judgement.`
  // The visible label (or the owner's typed text), never the lead's hidden reply: only what the owner saw goes in as their words.
  return ownerAnswerText(decision, chosenText(decision))
}

// The owner's answer as text; "" while open.
export function chosenText(decision: Pick<Decision, "options" | "answer">): string {
  const answer = decision.answer
  if (answer === null) return ""
  return answer.option === null ? (answer.text ?? "") : (decision.options[answer.option] ?? "")
}

// The answer in the owner's words: the option's reply, else its label (as before replies); a typed answer as typed.
export function answerWords(decision: Pick<Decision, "options" | "replies" | "answer">): string {
  const answer = decision.answer
  if (answer === null || answer.option === null) return chosenText(decision)
  return decision.replies?.[answer.option] ?? chosenText(decision)
}

// The longest answer the owner can type on a card.
export const MAX_ANSWER_TEXT = 4_000

// A typed answer, cleaned like the lead's send_task text; null when empty or too long.
export function cleanAnswerText(value: unknown): string | null {
  if (typeof value !== "string") return null
  const text = withoutHidden(value).trim()
  return text === "" || text.length > MAX_ANSWER_TEXT ? null : text
}

export const MAX_OPEN_PER_AGENT = 3
export const ASKS_PER_AGENT = 5
export const ASK_WINDOW_MS = 10 * 60_000

export interface AskOwnerInput {
  title: string
  // Empty (the question goes to the lead), or 2 to 4: the owner then picks one.
  options: string[]
  why: string
  priority: DecisionPriority
}

export type AskOwnerCheck = { ok: true; input: AskOwnerInput } | { ok: false; error: string }

// ask_owner's arguments, checked like decide's; options may be left out to ask the lead instead.
export function checkAskOwnerInput(args: unknown): AskOwnerCheck {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const title = oneLine(args.title, MAX_TITLE)
  if (title === null) return { ok: false, error: `title: one line, 1 to ${MAX_TITLE} characters.` }
  const raw = args.options ?? []
  const optionError = `options: none (the lead answers) or ${MIN_OPTIONS} to ${MAX_OPTIONS} different short strings, each up to ${MAX_OPTION} characters.`
  if (!Array.isArray(raw) || raw.length === 1 || raw.length > MAX_OPTIONS) return { ok: false, error: optionError }
  const options = raw.map((option) => oneLine(option, MAX_OPTION))
  const shown = options.filter((option) => option !== null)
  if (shown.length !== options.length || new Set(shown.map((option) => option.toLowerCase())).size !== shown.length) return { ok: false, error: optionError }
  const why = args.why === undefined || args.why === null || args.why === "" ? "" : oneLine(args.why, MAX_WHY)
  if (why === null) return { ok: false, error: `why: one line, up to ${MAX_WHY} characters.` }
  const priority = DECISION_PRIORITIES.find((candidate) => candidate === args.priority)
  if (priority === undefined) return { ok: false, error: "priority: blocking, today or whenever." }
  return { ok: true, input: { title, options: shown, why, priority } }
}

export interface AnnotateInput {
  cardId: string
  // An option as written, or its index; null: no pick.
  pick: string | number | null
  why: string
  assumed: string[]
}

export type AnnotateCheck = { ok: true; input: AnnotateInput } | { ok: false; error: string }

// The lead's note on an agent's card.
export function checkAnnotateInput(args: unknown): AnnotateCheck {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const cardId = oneLine(args.cardId, MAX_CARD_ID)
  if (cardId === null) return { ok: false, error: "cardId: the card's id, as status gave it." }
  const pick = args.pick === undefined || args.pick === null || args.pick === "" ? null : typeof args.pick === "number" && Number.isInteger(args.pick) ? args.pick : oneLine(args.pick, MAX_OPTION)
  if (pick === null && args.pick !== undefined && args.pick !== null && args.pick !== "") return { ok: false, error: "pick: one of the card's options, as written." }
  const why = oneLine(args.why, MAX_WHY)
  if (why === null) return { ok: false, error: `why: one line, 1 to ${MAX_WHY} characters.` }
  const rawAssumed = args.assumed ?? []
  if (!Array.isArray(rawAssumed) || rawAssumed.length > MAX_ASSUMED) return { ok: false, error: `assumed: at most ${MAX_ASSUMED} lines.` }
  const assumed = rawAssumed.map((line) => oneLine(line, MAX_ASSUMED_LINE))
  const lines = assumed.filter((line) => line !== null)
  if (lines.length !== assumed.length) return { ok: false, error: `assumed: each one line, 1 to ${MAX_ASSUMED_LINE} characters.` }
  return { ok: true, input: { cardId, pick, why, assumed: lines } }
}

// The pick's index on a card, or null; undefined when it names no option.
export function pickIndex(options: readonly string[], pick: string | number | null): number | null | undefined {
  if (pick === null) return null
  const index = typeof pick === "number" ? pick : options.findIndex((option) => option.toLowerCase() === pick.toLowerCase())
  return index >= 0 && index < options.length ? index : undefined
}

// What the agent gets, as the owner's own words.
export function ownerAnswerText(decision: Pick<Decision, "title">, answer: string): string {
  return `Decision "${decision.title}": ${answer}`
}

// One line for the lead on how the answer is getting to the agent.
export function deliveryLine(name: string, delivery: DecisionDelivery): string {
  if (delivery.state === "sent") return `Sent to ${name}.`
  if (delivery.state === "queued") return `Queued for ${name}; it goes when ${name} is free.`
  if (delivery.state === "dropped") return `Not delivered to ${name}: ${delivery.why ?? "refused"}.`
  return `Got6 could not confirm it reached ${name}; don't send it again.`
}

// The note in the target space once the owner answers; null when the agent's chat shows the answer itself.
export function answerNoteText(decision: Pick<Decision, "title" | "about" | "delivery">, chosen: string): string | null {
  const head = `"${decision.title}": ${chosen}.`
  const delivery = decision.delivery
  if (delivery === undefined) return `${head} Decision recorded.`
  if (delivery.state === "sent") return null
  return `${head} ${deliveryLine(decision.about.agent ?? "the agent", delivery)}`
}

type LeadNoticeCard = Pick<Decision, "id" | "title" | "pick" | "about" | "delivery" | "actions" | "applied">

// What the lead reads (as Got6's note) when the owner answers a card: compact, the owner's words quoted.
export function answerText(decision: LeadNoticeCard, words: string, option: number | null): string {
  const where = [decision.about.space, decision.about.agent, decision.about.pr].filter((part) => part !== null)
  const pick = option === null ? "typed" : option === decision.pick ? "your pick" : "not your pick"
  const delivery = decision.delivery === undefined ? [] : [deliveryLine(decision.about.agent ?? "the agent", decision.delivery)]
  const action = option === null ? null : (decision.actions?.[option] ?? null)
  const applied = action === null || decision.applied === undefined ? [] : [actionResultText(action, decision.applied)]
  return [`Card ${decision.id} · ${pick} · "${words}"`, `Q: ${[decision.title, ...where].join(" · ")}`, ...applied, ...delivery].join("\n")
}

// What the lead reads when the owner sends it an answer that didn't reach the agent.
export function toLeadText(decision: LeadNoticeCard, chosen: string, option: number | null): string {
  const name = decision.about.agent ?? "the agent"
  const { delivery: _delivery, ...rest } = decision
  if (decision.delivery?.state === "unsure") return `${answerText(rest, chosen, option)}\nIt may not have reached ${name}. Check with ${name} before passing it on.`
  return `${answerText(rest, chosen, option)}\nIt didn't reach ${name} (${decision.delivery?.why ?? "refused"}). Pass it on if it still matters.`
}

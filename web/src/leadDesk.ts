import { actionResultText, needsConfirm, type CardAction } from "../../src/shared/cardActions.js"
import { isOpenDecision, openDecisions, type Decision, type DecisionPriority, type HeldJob, type LeadDeskView } from "../../src/shared/leadDesk.js"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import type { DoneEntry } from "../../src/shared/leadDone.js"

// Lead desk: pure helpers for the pinned entry and the Decisions panel. Every card field is shown as text.

// A prompt the lead sent (send_task, ask_review): its name; null for the owner's own.
export function leadSender(message: Message): string | null {
  return message.kind === "prompt" && message.lead !== undefined ? message.lead : null
}

// The lead's name for a prompt it sent: the current one when known (history keeps the name it was written under).
export function shownLeadName(message: Message, current: string | null): string | null {
  const stored = leadSender(message)
  return stored === null ? null : current !== null && current !== "" ? current : stored
}

// The prompt text without the "<name> (lead): " prefix that older messages carry; the sender label says it.
export function shownLeadText(message: Message): string {
  if (message.kind !== "prompt") return ""
  const stored = leadSender(message)
  if (stored === null) return message.text
  const prefix = `${stored} (lead): `
  return message.text.startsWith(prefix) ? message.text.slice(prefix.length) : message.text
}

// Who a prompt is from in a preview: the lead's name when it sent it, else the owner's label.
export function promptAuthor(message: Message, owner: string): string {
  return leadSender(message) ?? owner
}

const MAX_QUEUED_PREVIEW = 120

// The lead's message waiting for a busy agent, one line, until it is sent.
export function leadQueuedText(agent: Pick<Agent, "name" | "leadQueued">): string | null {
  const queued = agent.leadQueued
  if (queued === undefined) return null
  const first = queued.text.split("\n")[0]?.trim() ?? ""
  const shown = first.length > MAX_QUEUED_PREVIEW ? `${first.slice(0, MAX_QUEUED_PREVIEW - 1)}…` : first
  return `Queued from lead for ${agent.name}, sent when it can take it: "${shown}"`
}

// The per-space switch in Settings.
export const LEAD_MESSAGES_LABEL = "Let the lead message agents here"
export const LEAD_MESSAGES_NOTE = "On for new spaces. Off: agents here in Auto mode are read only to the lead. Ask and Edits agents can always get its tasks."

export const PRIORITY_LABELS: Record<DecisionPriority, string> = { blocking: "Blocking", today: "Today", whenever: "Whenever" }

// The space, agent and PR a card is about, in one line.
export function decisionWhere(decision: Pick<Decision, "about">): string {
  const { space, agent, pr } = decision.about
  return [space, agent, pr].filter((part) => part !== null).join(" · ")
}

// The desk is pinned above the spaces, so the list leaves it out.
export function listedSpaces(spaces: readonly Space[]): Space[] {
  return spaces.filter((space) => space.leadDesk !== true)
}

export function deskSpace(spaces: readonly Space[], view: LeadDeskView | undefined): Space | undefined {
  return view?.workspaceId ? spaces.find((space) => space.id === view.workspaceId) : undefined
}

export function leadAgent(agents: readonly Agent[], view: LeadDeskView | undefined): Agent | undefined {
  return view?.paneId ? agents.find((agent) => agent.paneId === view.paneId && !agent.gone) : undefined
}

export function openCount(view: LeadDeskView | undefined): number {
  return view ? openDecisions(view.decisions) : 0
}

// Closed cards shown in the folded "Closed" section.
export const MAX_CLOSED_SHOWN = 20

// Open and answered cards in the list; dismissed and withdrawn ones in Closed. Order kept as the server sorted it.
export function splitDecisions(decisions: readonly Decision[]): { listed: Decision[]; closed: Decision[] } {
  return { listed: decisions.filter((decision) => decision.closed === undefined), closed: decisions.filter((decision) => decision.closed !== undefined).slice(0, MAX_CLOSED_SHOWN) }
}

// The panel's list. With the deck shown above the box, open cards live there, so the list keeps answered ones only.
export function panelListed(listed: readonly Decision[], deckShown: boolean): Decision[] {
  return deckShown ? listed.filter((decision) => decision.answer !== undefined) : [...listed]
}

// How the owner's answer is getting to the card's agent; null when the card names none.
export function deliveryText(decision: Pick<Decision, "about" | "delivery">): string | null {
  const delivery = decision.delivery
  if (delivery === undefined) return null
  const name = decision.about.agent ?? "the agent"
  if (delivery.viaLead === true) return delivery.state === "sending" ? "Sending to the lead…" : delivery.state === "unsure" ? "Sent to the lead, not confirmed." : "Sent to the lead instead."
  if (delivery.state === "queued") return `Queued for ${name}; it goes when ${name} is free.`
  if (delivery.state === "sending") return `Sending to ${name}…`
  if (delivery.state === "sent") return `Sent to ${name}.`
  if (delivery.state === "unsure") return `Sent to ${name}, not confirmed.`
  return `Not delivered: ${delivery.why ?? "refused"}.`
}

// What the picked option's action did; null when it had none.
export function appliedText(decision: Pick<Decision, "answer" | "actions" | "applied">): string | null {
  const option = decision.answer?.option ?? null
  const action = option === null ? null : (decision.actions?.[option] ?? null)
  return action === null || decision.applied === undefined ? null : actionResultText(action, decision.applied)
}

// The action to confirm before this option is sent; null when it goes at once.
export function confirmFor(decision: Pick<Decision, "actions">, option: number): CardAction | null {
  const action = decision.actions?.[option] ?? null
  return needsConfirm(action) ? action : null
}

// Who put the card up, when an agent did.
export function raisedText(decision: Pick<Decision, "raisedBy">): string | null {
  return decision.raisedBy ? `Asked by ${decision.raisedBy.name}` : null
}

export function canSendToLead(decision: Pick<Decision, "delivery">): boolean {
  return decision.delivery?.state === "dropped" && decision.delivery.viaLead !== true
}

export function closedText(decision: Pick<Decision, "closed">, leadName: string): string {
  const closed = decision.closed
  if (closed?.how === "withdrawn") return `${leadName} withdrew it${closed.reason ? `: ${closed.reason}` : "."}`
  if (closed?.how === "settled") return `Settled: ${closed.reason ?? "answered in the space"}.`
  if (closed?.how === "to_lead") return `Sent to ${leadName}.`
  return "You dismissed it."
}

// One line under the panel's head: what the lead can do and whether it runs.
export function leadStateText(view: LeadDeskView, lead: Agent | undefined): string {
  if (!lead) return "The lead isn't running."
  if (view.paused) return `${lead.name} is paused: its tools refuse until you resume it.`
  return `${lead.name} is ${lead.status === "working" ? "working" : lead.status === "blocked" ? "waiting for you" : "idle"}.`
}

// The panel sits beside the chat only when both fit; below that it is a tab.
export const SPLIT_MIN_PX = 1100

export function deskSplit(width: number): boolean {
  return width >= SPLIT_MIN_PX
}

const ERRORS: Readonly<Record<string, string>> = {
  already_running: "The lead is already running.",
  no_lead_kind: "No agent kind here can be the lead. It needs Claude.",
  no_folder: "Got6 has no folder for the desk.",
  folder_failed: "Could not make the desk folder.",
  create_failed: "Could not make the desk.",
  person_failed: "Could not save the lead as a person.",
  name_taken: "An agent in the desk already has the lead's name.",
  start_failed: "The lead did not start.",
  answered: "That card is already answered.",
  closed: "That card is already closed.",
  changed: "That card changed. Look again and choose.",
  not_found: "That card is gone.",
  ask_gone: "That request is no longer waiting.",
  busy: "Got6 is busy. Try again in a moment.",
  save_failed: "Could not save. Try again.",
  agent_blocked: "The lead is waiting for you. Answer it first.",
  network: "Got6 can't be reached.",
  too_many_held: "Too many jobs are held for the lead. Resume or start it first.",
  invalid_body: "Type the job first.",
  held_delivering: "That job is being sent to the lead right now; it can't be removed.",
  held_gone: "That job already went to the lead.",
  engine_failed: "Got6 can't see the agents right now.",
  not_dropped: "That answer is already on its way.",
  lead_not_running: "The lead isn't running. Start it first.",
}

// device: where a card was answered, when the server says.
export function leadDeskErrorText(code: string, device?: string): string {
  if (code === "answered" && device !== undefined) return `Already answered on ${device}.`
  return ERRORS[code] ?? "That didn't work."
}

// The top-bar Lead button: blocking cards win the badge; the label says both counts.
export interface LeadBadge {
  count: number
  blocking: boolean
  label: string
}

export function leadBadge(view: LeadDeskView | undefined): LeadBadge {
  const open = openCount(view)
  const blocking = view ? view.decisions.filter((decision) => isOpenDecision(decision) && decision.priority === "blocking").length : 0
  const parts = ["Lead desk"]
  if (open > 0) parts.push(`${open} open ${open === 1 ? "decision" : "decisions"}`)
  if (blocking > 0) parts.push(`${blocking} blocking`)
  return { count: blocking > 0 ? blocking : open, blocking: blocking > 0, label: parts.join(", ") }
}

const MAX_HELD_PREVIEW = 120

// A job waiting for the lead, one line.
export function heldJobText(job: Pick<HeldJob, "text" | "space">, leadName: string): string {
  const first = job.text.split("\n")[0]?.trim() ?? ""
  const shown = first.length > MAX_HELD_PREVIEW ? `${first.slice(0, MAX_HELD_PREVIEW - 1)}…` : first
  return `Held for ${leadName}${job.space === null ? "" : ` (${job.space})`}: "${shown}"`
}

// What the owner can do about held jobs: resume a paused lead, start one that isn't running, or nothing (it goes once the lead is idle).
// "Pause Got6" or "Resume Got6"; null while no lead runs (then it is started, not paused).
export function leadPauseLabel(view: Pick<LeadDeskView, "paused"> | undefined, lead: Pick<Agent, "name"> | undefined): string | null {
  if (!view || !lead) return null
  return view.paused ? `Resume ${lead.name}` : `Pause ${lead.name}`
}

export function heldAction(view: Pick<LeadDeskView, "paused">, lead: Agent | undefined): "resume" | "start" | null {
  if (view.paused) return "resume"
  return lead ? null : "start"
}

export interface JobSent {
  held: boolean
  paused: boolean
  startError: string | null
}

// After the job went to the lead: null when there is nothing to add (sent, or shown as held).
export function jobSentText(sent: JobSent, leadName: string): string | null {
  if (!sent.held) return null
  if (sent.startError !== null) return `Held for the lead; it didn't start: ${leadDeskErrorText(sent.startError)}`
  return sent.paused ? `Held: ${leadName} is paused. Resume it to send the job.` : null
}

// One Done-feed line: time, what and how it went.
export function doneLineText(entry: DoneEntry): string {
  return `${entry.at.slice(11, 16)} ${entry.summary} (${entry.result})`
}

// The Activity page lists what the lead did newest first; a line without a valid time goes last.
export function doneNewestFirst(entries: readonly DoneEntry[]): DoneEntry[] {
  const time = (entry: DoneEntry): number => {
    const at = Date.parse(entry.at)
    return Number.isFinite(at) ? at : -Infinity
  }
  return [...entries].sort((a, b) => time(b) - time(a))
}

// The space a Done-feed line opens: its first target that has one.
export function doneSpace(entry: DoneEntry): string | null {
  return entry.targets.find((target) => target.workspaceId !== null)?.workspaceId ?? null
}

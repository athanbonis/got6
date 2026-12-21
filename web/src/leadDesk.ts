import { needsConfirm, type CardAction } from "../../src/shared/cardActions.js"
import { systemLineOf } from "../../src/shared/got6Notes.js"
import { openDecisions, type Decision, type HeldJob, type LeadDeskView } from "../../src/shared/leadDesk.js"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import type { DoneEntry } from "../../src/shared/leadDone.js"

// Lead: pure helpers for the lead's cards, held jobs and messages. Every card field is shown as text.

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
  return leadSender(message) ?? (systemLineOf(message) === null ? owner : "Got6")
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
export const LEAD_MESSAGES_NOTE = "Off: agents here in Auto mode are read only to the lead."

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
  return view ? openDecisions(view.decisions) + (view.sets?.length ?? 0) : 0
}

// The action to confirm before this option is sent; null when it goes at once.
export function confirmFor(decision: Pick<Decision, "actions">, option: number): CardAction | null {
  const action = decision.actions?.[option] ?? null
  return needsConfirm(action) ? action : null
}

// One line under the panel's head: what the lead can do and whether it runs.
export function leadStateText(view: LeadDeskView, lead: Agent | undefined): string {
  if (!lead) return "The lead isn't running."
  if (view.paused) return `${lead.name} is paused: its tools refuse until you resume it.`
  return `${lead.name} is ${lead.status === "working" ? "working" : lead.status === "blocked" ? "waiting for you" : "idle"}.`
}

const ERRORS: Readonly<Record<string, string>> = {
  already_running: "The lead is already running.",
  no_lead_kind: "No agent that can lead is installed. Install one in Setup.",
  no_folder: "Got6 has no folder for the desk.",
  folder_failed: "Could not make the desk folder.",
  create_failed: "Could not make the desk.",
  name_taken: "An agent in the desk already has the lead's name.",
  start_failed: "The lead did not start.",
  answered: "That card is already answered.",
  submitted: "That set was already sent.",
  unanswered: "Some questions have no answer yet.",
  in_set: "That question is part of a set. Answer it in the set.",
  not_in_set: "That question is not in this set.",
  closed: "That card is already closed.",
  changed: "That card changed. Look again and choose.",
  not_found: "That card is gone.",
  agent_changed: "That agent restarted. The card is out of date.",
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

const MAX_HELD_PREVIEW = 120

// A job waiting for the lead, one line.
export function heldJobText(job: Pick<HeldJob, "text" | "space" | "line">, leadName: string): string {
  const first = (job.line ?? job.text).split("\n")[0]?.trim() ?? ""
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

// What the lead did, newest first; a line without a valid time goes last.
export function doneNewestFirst(entries: readonly DoneEntry[]): DoneEntry[] {
  const time = (entry: DoneEntry): number => {
    const at = Date.parse(entry.at)
    return Number.isFinite(at) ? at : -Infinity
  }
  return [...entries].sort((a, b) => time(b) - time(a))
}

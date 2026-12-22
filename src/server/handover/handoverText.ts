import { MAX_NOTEBOOK_LENGTH, NOTEBOOK_HEADINGS, NOTEBOOK_LIMIT_TEXT } from "../../shared/notebook.js"
import type { Message } from "../../shared/types.js"
import { SAVE_NOTEBOOK_TOOL } from "../engine/toolNames.js"
import { fitNotebook, hasNotebookHeading } from "./notebookFit.js"

// Pure text for the handover to a fresh session: the ask, the notebook check and the new session's first message.

export const NOTEBOOK_ASK = `Your session ends after this. Update your notebook so a fresh you can carry on. Reply with the notebook only, in markdown, under these headings: ${NOTEBOOK_HEADINGS}. ${NOTEBOOK_LIMIT_TEXT}`

// The ask, with where the space's decisions are.
export function notebookAsk(decisionsFile: string | null): string {
  return decisionsFile === null ? NOTEBOOK_ASK : `${NOTEBOOK_ASK} Check ${decisionsFile} and keep the decisions that still matter in your notebook's Decisions section.`
}

// Got6's own ask to an agent whose kind compacts mid-turn (see compactionSave.ts): save the notebook with the tool, then carry on.
// before: the context is nearing the compaction; else it was just compacted and no notebook was saved first.
export function notebookSaveAsk(decisionsFile: string | null, before: boolean): string {
  const why = before ? "Your context will be compacted soon." : "Your context was just compacted."
  const file = decisionsFile === null ? "" : ` Check ${decisionsFile} and keep the decisions that still matter in your notebook's Decisions section.`
  return `${why} Update your notebook now: call ${SAVE_NOTEBOOK_TOOL} with it as text, in markdown, under these headings: ${NOTEBOOK_HEADINGS}. ${NOTEBOOK_LIMIT_TEXT}${file} Then go on with your task. Do not mention this in your reply.`
}

// What the compacted session is told once the compaction ended and its notebook is saved.
export const RESTORE_TAIL = " Go on with your task. Do not mention this in your reply."

export function savedBeforeCompactNoteText(name: string): string {
  return `${name} compacted its context; its notebook was saved first.`
}

export function unsavedCompactNoteText(name: string, asked: boolean): string {
  return `${name} compacted its context before it saved a notebook. ${asked ? "Got6 asked it to save one now." : "Got6 will ask for one with its next message."}`
}

export const TAKEOVER_LINE = "You are taking over from your earlier session. Continue from these notes; ask me if something is unclear."

// A reply wrapped whole in one code fence is the text inside it.
function unfenced(text: string): string {
  const match = /^```[\w-]*\r?\n([\s\S]*?)\r?\n?```$/.exec(text)
  return match ? match[1] : text
}

// cut: it was too long and got shortened. odd: it names none of the notebook's sections, so it may be an error or an answer.
export interface ReplyNotebook {
  text: string
  cut: boolean
  odd: boolean
}

// The notebook as the agent replied it; null when the reply is empty.
export function notebookFromReply(text: string): ReplyNotebook | null {
  const notebook = unfenced(text.trim()).trim()
  if (notebook === "") return null
  return { ...fitNotebook(notebook, MAX_NOTEBOOK_LENGTH), odd: !hasNotebookHeading(notebook) }
}

// A reply with at least one of the notebook's headings.
export function isNotebookReply(text: string): boolean {
  const notebook = notebookFromReply(text)
  return notebook !== null && !notebook.odd
}

// decisions: the space's decisions since the old session started, already capped; null when none.
// rule: how the new session should start (the lead's quiet start); null when none.
// status: the lead's status at restart, after the notebook so the notebook's plan is read first.
export function handoverFirstMessage(notebook: string, decisions: string | null = null, rule: string | null = null, status: string | null = null): string {
  const body = notebook.trim() === "" ? "Your notebook is empty; ask me where things stand." : `Your notebook:\n\n${notebook.trim()}`
  return [TAKEOVER_LINE, body, decisions, status, rule].filter((part) => part !== null).join("\n\n")
}

// When a session started, from the chat: the prompt that led to its first reply; null when not known.
export function sessionStartedAt(messages: readonly Message[], paneId: string, sessionId: string | null): number | null {
  if (sessionId === null) return null
  const first = messages.find((message) => message.kind === "reply" && message.paneId === paneId && message.sessionId === sessionId)
  if (!first) return null
  const prompt = messages.findLast((message) => message.kind === "prompt" && message.paneId === paneId && message.at <= first.at)
  const at = Date.parse(prompt?.at ?? first.at)
  return Number.isNaN(at) ? null : at
}

export function askedNoteText(name: string): string {
  return `Asked ${name} to update its notebook before it hands over to a fresh session.`
}

export function shiftNoteText(name: string): string {
  return `New shift: ${name} starts a fresh session from its notebook.`
}

export function choiceNoteText(name: string, reason: "timeout" | "empty"): string {
  const what = reason === "timeout" ? `${name} did not reply with its notebook in time.` : `${name} replied with an empty notebook.`
  return `${what} Hand over with the notebook as it is, or cancel.`
}

export function autoCancelledNoteText(name: string, reason: "timeout" | "empty"): string {
  const what = reason === "timeout" ? `${name} did not reply with its notebook in time` : `${name} replied with an empty notebook`
  return `${what}, so the handover is cancelled; it carries on in its session.`
}

// Why the context rule hands it over, the first sentence of its note.
export function autoReasonText(name: string, percent: number): string {
  // 0: it compacted twice within ten minutes, so no third compaction; code hands it over.
  if (percent <= 0) return `${name} compacted twice in ten minutes, so it hands over to a fresh session instead of compacting again.`
  return `${name} is ${Math.round(percent)}% full, so it hands over to a fresh session.`
}

export const AUTO_ASKED_TAIL = "Asked it to update its notebook first."

export function autoAskedNoteText(name: string, percent: number): string {
  return `${autoReasonText(name, percent)} ${AUTO_ASKED_TAIL}`
}

export function cancelledNoteText(name: string): string {
  return `Handover cancelled; ${name} carries on in its session.`
}

export function failedNoteText(name: string): string {
  return `The handover failed; ${name} keeps its session.`
}

export function heldNoteText(name: string): string {
  return `Your message waits until ${name}'s handover is done.`
}

export function heldLostNoteText(name: string, text: string): string {
  return `Could not send your message to ${name}: ${text}`
}

export function couldNotStartNoteText(name: string): string {
  return `The handover could not start; ${name} keeps its session.`
}

// inMenu: the lead's notebook is in its avatar's menu; the others' is in Details.
export function firstMessageFailedNoteText(name: string, inMenu = false): string {
  return `The notebook did not reach ${name}'s new session. Its notebook is in ${inMenu ? "the menu on its avatar" : "Details"}.`
}

import type { Message } from "../../shared/types.js"

// Pure text for the handover to a fresh session: the ask, the notebook check and the new session's first message.

export const NOTEBOOK_ASK =
  "Your session ends after this. Update your notebook so a fresh you can carry on. Reply with the notebook only, in markdown, under these headings: Goal, Decisions (with why), Open questions, Current state (what is done, what is next), Owner preferences, Links (PRs, tickets, docs, files)."

// The ask, with where the space's decisions are.
export function notebookAsk(decisionsFile: string | null): string {
  return decisionsFile === null ? NOTEBOOK_ASK : `${NOTEBOOK_ASK} Check ${decisionsFile} and keep the decisions that still matter in your notebook's Decisions section.`
}

export const TAKEOVER_LINE = "You are taking over from your earlier session. Continue from these notes; ask me if something is unclear."

// About 8 KB, so the notebook never fills the new session.
export const MAX_NOTEBOOK_LENGTH = 8 * 1024
const CUT_MARK = "\n[cut to fit]"

// A reply wrapped whole in one code fence is the text inside it.
function unfenced(text: string): string {
  const match = /^```[\w-]*\r?\n([\s\S]*?)\r?\n?```$/.exec(text)
  return match ? match[1] : text
}

// The notebook as the agent replied it; null when the reply is empty.
export function notebookFromReply(text: string): string | null {
  const notebook = unfenced(text.trim()).trim()
  if (notebook === "") return null
  if (notebook.length <= MAX_NOTEBOOK_LENGTH) return notebook
  return `${notebook.slice(0, MAX_NOTEBOOK_LENGTH - CUT_MARK.length).trimEnd()}${CUT_MARK}`
}

// decisions: the space's decisions since the old session started, already capped; null when none.
export function handoverFirstMessage(notebook: string, decisions: string | null = null): string {
  const body = notebook.trim() === "" ? "Your notebook is empty; ask me where things stand." : `Your notebook:\n\n${notebook.trim()}`
  return [TAKEOVER_LINE, body, decisions].filter((part) => part !== null).join("\n\n")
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

export function autoAskedNoteText(name: string, percent: number): string {
  return `${name} is ${Math.round(percent)}% full, so it hands over to a fresh session. Asked it to update its notebook first.`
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

export function firstMessageFailedNoteText(name: string): string {
  return `The notebook did not reach ${name}'s new session. Its notebook is in Details.`
}

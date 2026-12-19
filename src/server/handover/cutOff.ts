import type { Message, Note } from "../../shared/types.js"
import { freshNoteText } from "./freshStart.js"
import { notebookFromReply } from "./handoverText.js"

// A handover the restart cut off: the agent was asked, its notebook came, and the process stopped before the new session got
// its first message.
export interface CutOffHandover {
  askedAt: string
  // The notebook reply, the first full reply at or after the ask.
  replyId: string
  replyText: string
}

// From the chat alone (its messages and its notes, which the store keeps apart), so nothing new is saved. The pane's latest ask counts when no later line closes it: the "New shift"
// line a finished handover writes, or the owner's own New session. Null when none, or when no usable notebook reply came.
export function cutOffHandover(messages: readonly Message[], notes: readonly Note[], paneId: string, agentName: string): CutOffHandover | null {
  const mine = notes.filter((note) => note.paneId === paneId)
  const ask = mine.findLast((note) => note.handover?.kind === "ask")
  if (ask === undefined) return null
  // Times are in whole milliseconds, so a line in the same one as the ask may sit on either side; the ask is the only tie.
  const closed = mine.some((note) => note !== ask && note.at >= ask.at && (note.handover?.kind === "handover" || note.text === freshNoteText(agentName)))
  if (closed) return null
  const reply = messages.find((message) => message.kind === "reply" && message.paneId === paneId && message.interim !== true && message.at >= ask.at)
  if (reply === undefined || reply.kind !== "reply" || notebookFromReply(reply.text) === null) return null
  return { askedAt: ask.at, replyId: reply.id, replyText: reply.text }
}

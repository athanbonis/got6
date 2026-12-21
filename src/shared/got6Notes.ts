import { isQuietReply } from "./quietReply.js"
import type { Message } from "./types.js"

// Got6's notes: text Got6 itself types into the lead (wake nudges, answer and dismiss notices, held-job wrappers,
// agents' questions without options). Stored like any prompt, marked, and left out of the owner's views. Older prompts
// carry no mark and show as before.

export type Got6NoteKind = "wake" | "answer" | "dismiss" | "held_job" | "notice" | "question"
export const GOT6_NOTE_KINDS: readonly Got6NoteKind[] = ["wake", "answer", "dismiss", "held_job", "notice", "question"]

// What a send to the lead says about itself; ownerText: the owner's own words inside it (a held job);
// line: the short system line the owner's chat shows for it (a follow-up or scheduled job).
export interface Got6Tag {
  kind: Got6NoteKind
  ownerText?: string
  line?: string
}

type Prompt = Extract<Message, { kind: "prompt" }>

export function isGot6NoteKind(value: unknown): value is Got6NoteKind {
  return GOT6_NOTE_KINDS.some((kind) => kind === value)
}

export function isGot6Note(message: Message): message is Prompt & { source: "got6" } {
  return message.kind === "prompt" && message.source === "got6"
}

// The stored prompt's marks for a tagged send.
export function got6Fields(tag: Got6Tag | undefined): Pick<Prompt, "source" | "noteKind" | "ownerText" | "line"> {
  if (tag === undefined) return {}
  return { source: "got6", noteKind: tag.kind, ...(tag.ownerText === undefined ? {} : { ownerText: tag.ownerText }), ...(tag.line === undefined ? {} : { line: tag.line }) }
}

// What the owner sees: Got6's notes and the lead's quiet replies dropped, but a held job shows as the
// owner's own text, and a note with a line stays, marked, for the chat to draw as a system line.
export function ownerMessages(messages: readonly Message[]): Message[] {
  const out: Message[] = []
  for (const message of messages) {
    if (isQuietReply(message)) continue
    if (!isGot6Note(message) || message.line !== undefined) {
      out.push(message)
      continue
    }
    if (message.ownerText === undefined) continue
    const { pastes: _pastes, source: _source, noteKind: _kind, ownerText, ...rest } = message
    out.push({ ...rest, text: ownerText })
  }
  return out
}

export interface SystemLine {
  line: string
  // The whole text, shown when the line is opened.
  full: string
}

// The system line a message shows as; null for any other message, whatever its text.
export function systemLineOf(message: Message): SystemLine | null {
  if (!isGot6Note(message) || message.line === undefined) return null
  return { line: message.line, full: message.text.replace(/^New job: /, "") }
}

export function got6Notes(messages: readonly Message[]): Prompt[] {
  return messages.filter(isGot6Note)
}

// The muted row's label: "Got6 → lead · wake".
export function noteLabel(message: Pick<Prompt, "noteKind">): string {
  return `Got6 → lead · ${message.noteKind ?? "notice"}`
}


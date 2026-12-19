import type { Note } from "../../src/shared/types.js"
import { tokensShort } from "../../src/shared/handoverLine.js"

// Which of the chat's system lines are only for the record, and how runs of them fold. Pure; NoteLines.tsx draws them.

// Got6's own notes the owner has nothing to do with. A note not listed here shows whole: a new one is never hidden by mistake.
const ROUTINE: readonly RegExp[] = [
  /^Added .+ to Links$/,
  /^Setting up worktree…$/,
  /^Worktree set up in [\dms ]+\.$/,
  /^Made a worktree in .+, on branch .+\.$/,
  /^.+ \(lead\) started .+\.$/,
  /^.+ put "[^\n]+" on Decisions\.$/,
  /^.+ asked the lead: "[^\n]+"$/,
  /^.+ withdrew "[^\n]+$/,
  /^Permissions set to Auto \(.+\)$/,
  /^.+ compacted its context before it saved a notebook\. [^\n]+$/,
  /^.+ switches to .+ from its next message\.$/,
  /^.+ starts a new conversation from its next message\.$/,
  /^Asked .+ to update its notebook before it hands over to a fresh session\.$/,
  /^.+ is \d+% full, so it hands over to a fresh session\. [^\n]+$/,
  /^Handover cancelled; .+ carries on in its session\.$/,
]

export function isRoutineNote(note: Pick<Note, "text" | "job" | "limit" | "handover">): boolean {
  return note.job === undefined && note.limit === undefined && ROUTINE.some((pattern) => pattern.test(note.text))
}

const SETUP_STARTED = /^Setting up worktree…$/
const SETUP_ENDED = /^Worktree set ?up /

// "Setting up worktree…" says nothing once the setup's own end is in the chat.
export function withoutFinishedSetups(notes: readonly Note[]): Note[] {
  return notes.filter((note, index) => !SETUP_STARTED.test(note.text) || !notes.slice(index + 1).some((later) => later.paneId === note.paneId && SETUP_ENDED.test(later.text)))
}

export type NoteItem =
  | { kind: "plain"; note: Note }
  // Compactions (or handovers) of one agent with nothing said in between; note is the newest.
  | { kind: "notebook"; note: Note; count: number }
  // Routine notes with nothing said in between, oldest first.
  | { kind: "routine"; notes: Note[] }

// The notes between two rows of the chat, in time order.
// warns: a handover line that says something went wrong; it stays a line of its own.
export function foldNotes(notes: readonly Note[], warns: (note: Note) => boolean = () => false): NoteItem[] {
  const items: NoteItem[] = []
  for (const note of notes) {
    if ((note.handover !== undefined || note.shift === true) && note.handover?.kind !== "ask" && !warns(note)) {
      const same = items.findLastIndex((item) => item.kind !== "routine" && item.note.paneId === note.paneId)
      const last = items[same]
      if (last?.kind === "notebook" && last.note.handover?.kind === note.handover?.kind) {
        items.splice(same, 1)
        items.push({ kind: "notebook", note, count: last.count + 1 })
      } else items.push({ kind: "notebook", note, count: 1 })
      continue
    }
    if (!isRoutineNote(note)) {
      items.push({ kind: "plain", note })
      continue
    }
    const open = items.find((item) => item.kind === "routine")
    if (open?.kind === "routine") open.notes.push(note)
    else items.push({ kind: "routine", notes: [note] })
  }
  return items
}

// "Compacted at 127k", "Compacted 2×"; with a name when the chat has several agents.
export function notebookLineText(note: Pick<Note, "handover" | "agentName">, count: number, named: boolean): string {
  const compact = note.handover?.kind === "compact"
  const verb = compact ? "compacted" : "handed over"
  const size = tokensShort(note.handover?.tokens ?? null)
  const text = `${verb}${count > 1 ? ` ${count}×` : size === null ? "" : ` at ${size}`}`
  // Older shift notes carry no handover.
  if (note.handover === undefined) return named ? `New shift · ${note.agentName}` : "New shift"
  return named ? `${note.agentName} ${text}` : `${text.charAt(0).toUpperCase()}${text.slice(1)}`
}

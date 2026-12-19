import { useContext, useState } from "react"
import type { Note } from "../../src/shared/types.js"
import { leadRestartText } from "../../src/shared/handoverLine.js"
import type { AgentSwitches } from "./menuTypes.js"
import { formatTime, withDeviceClock } from "./format.js"
import { LeadChatContext } from "./leadMention.js"
import { LimitNoteActions } from "./LimitNoteActions.js"
import { foldNotes, notebookLineText } from "./noteFold.js"
import { ScheduleNoteActions } from "./ScheduleNoteActions.js"

function Time({ at }: { at: string }) {
  return (
    <time className="note-time" dateTime={at}>
      {formatTime(at)}
    </time>
  )
}

// One dim line; the whole line opens the notebook.
function NotebookLine({ note, count, named, onShowNotebook }: { note: Note; count: number; named: boolean; onShowNotebook?: AgentSwitches["onShowNotebook"] }) {
  const text = notebookLineText(note, count, named)
  if (!onShowNotebook)
    return (
      <li className="quiet-line">
        <span className="quiet-text">{text}</span>
        <Time at={note.at} />
      </li>
    )
  return (
    <li className="quiet-line">
      <button type="button" className="quiet-open" aria-haspopup="dialog" title={`Open ${note.agentName}'s notebook`} onClick={() => onShowNotebook({ paneId: note.paneId, name: note.agentName })}>
        <span className="quiet-text">{text}</span>
        <span className="quiet-link">notebook</span>
        <Time at={note.at} />
      </button>
    </li>
  )
}

// The newest of a run of routine notes, cut to one line; a tap shows them all, whole.
function RoutineLine({ notes }: { notes: readonly Note[] }) {
  const [open, setOpen] = useState(false)
  const last = notes[notes.length - 1]
  if (open)
    return (
      <li className="quiet-line open">
        <button type="button" className="quiet-open" aria-expanded onClick={() => setOpen(false)}>
          {notes.map((note) => (
            <span key={note.id} className="quiet-entry">
              {note.text} <Time at={note.at} />
            </span>
          ))}
        </button>
      </li>
    )
  return (
    <li className="quiet-line">
      <button type="button" className="quiet-open" aria-expanded={false} title={last.text} onClick={() => setOpen(true)}>
        <span className="quiet-text">{last.text}</span>
        {notes.length > 1 && <span className="quiet-more">+{notes.length - 1}</span>}
        <Time at={last.at} />
      </button>
    </li>
  )
}

// A note the owner may act on: whole, with its buttons.
function PlainNote({ note, warning }: { note: Note; warning: string | null }) {
  const text = warning ?? (note.job || note.limit ? withDeviceClock(note.text) : note.text)
  return (
    <li className="muted small usage-alert">
      <span className="note-text" title={text}>
        {text}
      </span>
      <span className="note-sep" aria-hidden="true">
        {" · "}
      </span>
      <Time at={note.at} />
      {note.job && <ScheduleNoteActions jobId={note.job.id} />}
      {note.limit && <LimitNoteActions id={note.limit.id} />}
    </li>
  )
}

// The system lines between two rows of the chat.
export function NoteLines({ notes, named, onShowNotebook }: { notes: readonly Note[]; named: boolean; onShowNotebook?: AgentSwitches["onShowNotebook"] }) {
  const inLeadChat = useContext(LeadChatContext) !== null
  const warningOf = (note: Note): string | null => (inLeadChat && note.handover !== undefined ? leadRestartText(note.handover) : null)
  return foldNotes(notes, (note) => warningOf(note) !== null).map((item) => {
    switch (item.kind) {
      case "notebook":
        return <NotebookLine key={item.note.id} note={item.note} count={item.count} named={named} onShowNotebook={onShowNotebook} />
      case "routine":
        return <RoutineLine key={item.notes[0].id} notes={item.notes} />
      case "plain":
        return <PlainNote key={item.note.id} note={item.note} warning={warningOf(item.note)} />
      default:
        item satisfies never
        return null
    }
  })
}

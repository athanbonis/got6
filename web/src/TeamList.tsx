import { useId, useState } from "react"
import type { Agent, Message } from "../../src/shared/types.js"
import { placeChipText } from "./placePick.js"
import { helperEntryText, helperSummary, toggleOpen, type HelperEntry } from "./helperChip.js"
import { interimNote } from "./team.js"

// Panes whose helper list is open; kept for the page session.
let openHelpers: ReadonlySet<string> = new Set()

// A quiet sub-row under the agent for its helpers; hover shows them, a click pins the list open.
export function HelpersChip({ agent }: { agent: Agent }) {
  const summary = helperSummary(agent)
  const [open, setOpen] = useState(() => openHelpers.has(agent.paneId))
  const tipId = useId()
  const listId = useId()
  if (summary === null) return null
  const toggle = (): void => {
    openHelpers = toggleOpen(openHelpers, agent.paneId)
    setOpen(openHelpers.has(agent.paneId))
  }
  return (
    <span className="helpers">
      <span className="helpers-anchor">
        <button
          type="button"
          className="helpers-chip muted small"
          aria-label={summary.buttonLabel}
          aria-expanded={open}
          aria-controls={listId}
          aria-describedby={open ? undefined : tipId}
          onClick={toggle}
        >
          <span aria-hidden="true">↳</span>
          {summary.working && <span className="helpers-working" aria-hidden="true" />}
          <span className="truncate">{summary.rowText}</span>
        </button>
        <span id={tipId} role="tooltip" className="helpers-tip small">
          <HelperLines entries={summary.entries} />
        </span>
      </span>
      {open && (
        <ul id={listId} className="team-list" aria-label={`${agent.name}'s sub-agents`}>
          <HelperLines entries={summary.entries} item />
        </ul>
      )}
    </span>
  )
}

function HelperLines({ entries, item = false }: { entries: HelperEntry[]; item?: boolean }) {
  return entries.map((entry) =>
    item ? (
      <li key={entry.type} className="muted small truncate">{helperEntryText(entry)}</li>
    ) : (
      <span key={entry.type} className="truncate">{helperEntryText(entry)}</span>
    ),
  )
}

// One chip for where the agent runs, its model and effort; onModel, when given, makes it open the model picker.
export function AgentTags({ agent, kind, onModel }: { agent: Agent; kind: string | null; onModel?: () => void }) {
  const text = placeChipText(agent, kind)
  // The overall lead (deskLead) is tagged lead too.
  const lead = !agent.gone && (agent.delegate || agent.deskLead === true)
  return (
    <>
      {text !== null &&
        (onModel ? (
          <button type="button" className="agent-tag agent-tag-button muted small" title={text} aria-haspopup="dialog" aria-label={`${agent.name} runs on ${text}. Change`} onClick={onModel}>
            {text}
          </button>
        ) : (
          <AgentTag text={text} />
        ))}
      {lead && <span className="agent-tag muted small">lead</span>}
    </>
  )
}

export function AgentTag({ text }: { text: string }) {
  return (
    <span className="agent-tag muted small" title={text}>
      {text}
    </span>
  )
}

export function InterimNote({ message, agent, latest }: { message: Extract<Message, { kind: "reply" }>; agent: Agent | undefined; latest: boolean }) {
  const note = interimNote(message, agent, latest)
  return note === null ? null : <p className="interim-note muted small">{note}</p>
}

// The header chip for a project's one agent: where it runs, its model and effort; a click opens the model picker.
export function PlaceHeadChip({ agent, kind, onModel }: { agent: Agent; kind: string | null; onModel: (() => void) | null }) {
  const text = placeChipText(agent, kind)
  if (text === null) return null
  if (onModel === null) return <span className="mp-head-chip" title={text}><span>{text}</span></span>
  return (
    <button type="button" className="mp-head-chip" title={text} aria-haspopup="dialog" aria-label={`${agent.name} runs on ${text}. Change`} onClick={onModel}>
      <span>{text}</span>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 3.5 5 6.5 8 3.5" />
      </svg>
    </button>
  )
}

import { useId, useState } from "react"
import type { Agent, Message } from "../../src/shared/types.js"
import { agentTagText, modelTag } from "./agentControls.js"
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

// onModel, when given and a model is known, makes the tag open the switch dialog.
export function AgentTags({ agent, kind, onModel }: { agent: Agent; kind: string | null; onModel?: () => void }) {
  const model = modelTag(agent)
  const text = agentTagText(kind, model)
  // The Lead desk's lead (beta) is tagged lead too.
  const lead = !agent.gone && (agent.delegate || agent.deskLead === true)
  return (
    <>
      {text !== null &&
        (model !== null && onModel ? (
          <button type="button" className="agent-tag agent-tag-button muted small" title={text} aria-haspopup="dialog" aria-label={`${text}. Switch ${agent.name}'s model`} onClick={onModel}>
            {text}
          </button>
        ) : (
          <AgentTag text={text} />
        ))}
      {agent.account !== undefined && <AgentTag text={agent.account} />}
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

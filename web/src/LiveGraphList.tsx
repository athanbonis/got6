import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react"
import { BottomSheet, SheetRow } from "./BottomSheet.js"
import { findAgent, helperText, type GraphList, type ListSpace } from "./liveGraphListView.js"
import { summaryLine, type AgentFacts } from "./liveGraphModel.js"
import "./liveGraphList.css"

interface LiveGraphListProps {
  list: GraphList
  leadName: string
  // The newest event, as under the graph's summary.
  event: ReactNode
  onOpenAgent: (paneId: string) => void
  onOpenSpace: (spaceId: string) => void
}

// The Live graph on a phone: the same spaces and agents as a list (liveGraphListView.ts says why).
export function LiveGraphList({ list, leadName, event, onOpenAgent, onOpenSpace }: LiveGraphListProps) {
  const [openPane, setOpenPane] = useState<string | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const open = findAgent(list, openPane)
  const gone = openPane !== null && open === null
  useEffect(() => {
    if (gone) setOpenPane(null)
  }, [gone])
  return (
    <div className="lgl">
      <div className="lgl-head">
        <b className="lgl-lead">{leadName || "Lead"}</b>
        <span className="lgl-sum">{summaryLine(list)}</span>
        {event}
      </div>
      <div className="lgl-scroll">
        {list.spaces.length === 0 && <p className="lgl-empty muted">No spaces yet. Spaces and their agents show up here as the lead starts them.</p>}
        {list.spaces.map((space) => (
          <section key={space.id} className="lgl-space" aria-label={space.name}>
            <button type="button" className="lgl-space-row" aria-label={`Open ${space.name}, ${space.text}`} onClick={() => onOpenSpace(space.id)}>
              <span className="lgl-space-text">
                <b>{space.name}</b>
                <span className={`lgl-note${space.needsOwner ? " needs" : ""}`}>{space.topic === "" ? space.text : `${space.text} · ${space.topic}`}</span>
              </span>
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 3.5 10.5 8 6 12.5" />
              </svg>
            </button>
            {space.agents.map((agent) => (
              <button
                key={agent.paneId}
                type="button"
                className={`lgl-agent st-${agent.state}`}
                aria-haspopup="dialog"
                onClick={(press) => {
                  opener.current = press.currentTarget
                  setOpenPane(agent.paneId)
                }}
              >
                <i className="lgl-dot" aria-hidden="true" />
                <span className="lgl-name">{agent.name}</span>
                <span className="lgl-state">{agent.text}</span>
                {agent.progress && <i className="lgl-bar" style={{ "--p": agent.progress.percent } as CSSProperties} aria-hidden="true" />}
              </button>
            ))}
          </section>
        ))}
      </div>
      {open && <AgentSheet agent={open.agent} space={open.space} opener={opener} onClose={() => setOpenPane(null)} onOpenAgent={onOpenAgent} />}
    </div>
  )
}

interface AgentSheetProps {
  agent: AgentFacts
  space: ListSpace
  opener: RefObject<HTMLElement | null>
  onClose: () => void
  onOpenAgent: (paneId: string) => void
}

function AgentSheet({ agent, space, opener, onClose, onOpenAgent }: AgentSheetProps) {
  return (
    <BottomSheet label={`Agent ${agent.name}`} title={agent.name} opener={opener} onClose={onClose}>
      <dl className="lgl-facts">
        <dt>Space</dt>
        <dd>{space.name}</dd>
        <dt>Status</dt>
        <dd className={`lgl-agent-state st-${agent.state}`}>{agent.text}</dd>
        {agent.progress && (
          <>
            <dt>Steps</dt>
            <dd>{agent.progress.text}</dd>
          </>
        )}
        {agent.helperList.length > 0 && (
          <>
            <dt>Helpers</dt>
            <dd>
              {agent.helperList.map((helper) => (
                <div key={helper.id}>{helperText(helper)}</div>
              ))}
            </dd>
          </>
        )}
      </dl>
      <SheetRow
        icon="messages"
        label="Open its space"
        onClick={() => {
          onClose()
          onOpenAgent(agent.paneId)
        }}
      />
    </BottomSheet>
  )
}

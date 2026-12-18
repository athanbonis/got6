import { useEffect, useRef, useState, type RefObject } from "react"
import type { Decision } from "../../../src/shared/leadDesk.js"
import type { Agent, Message, PendingPermission, Space } from "../../../src/shared/types.js"
import { diffSnapshots, pillText, snapshotOf, startEvent, type LiveEvent, type LiveSnapshot } from "../liveEvents.js"
import { useVisible } from "../useVisible.js"
import { ShellCanvas } from "./ShellCanvas.js"
import { useBox } from "./ShellStage.js"
import type { ShellState } from "./shellGeometry.js"
import type { ShellLayer } from "./shellLayers.js"
import { agentLine, artSize, openHint, pressSpaces, type SpacesPick, spaceRows, spacesSummary, tapLayer, visibleRows } from "./shellSpaceRows.js"
import "./shellSpaces.css"

// The Shell's spaces view, the Spaces tab's page: the shell opened into one layer per space, then each space with its agents.

// The newest event, from two polls apart.
function useLatestEvent(agents: readonly Agent[], messages: readonly Message[], needs: number): LiveEvent | null {
  const before = useRef<LiveSnapshot | null>(null)
  const [latest, setLatest] = useState<LiveEvent | null>(() => startEvent(agents, messages))
  useEffect(() => {
    const after = snapshotOf(agents, messages, needs)
    const newest = diffSnapshots(before.current, after, Date.now()).events.at(-1)
    before.current = after
    if (newest) setLatest(newest)
  }, [agents, messages, needs])
  return latest
}

function EventLine({ event }: { event: LiveEvent | null }) {
  const visible = useVisible()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!visible) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [visible])
  return (
    <p className="ss-event" role="status">
      {pillText(event, now)}
    </p>
  )
}

function Chev() {
  return (
    <svg className="ss-chev" viewBox="0 0 8 12" width="8" height="12" aria-hidden="true">
      <path d="M1.5 1.5 6 6l-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export interface ShellSpacesProps {
  spaces: readonly Space[]
  agents: readonly Agent[]
  messages: readonly Message[]
  asks: readonly PendingPermission[]
  decisions: readonly Decision[]
  deskId: string | null
  state: ShellState
  layers: readonly ShellLayer[]
  summary: string
  onOpenSpace: (spaceId: string) => void
  // The plain list of spaces.
  onAllSpaces?: () => void
  // Whole or open into layers; the pane owns it so Back and Esc close the layers first.
  pick: SpacesPick
  onPick: (next: SpacesPick) => void
}

export function ShellSpaces(props: ShellSpacesProps) {
  const { spaces, agents, messages, asks, decisions, deskId } = props
  const view = spaceRows({ spaces, agents, asks, decisions, deskId })
  const latest = useLatestEvent(agents, messages, view.needsOwner)
  const host: RefObject<HTMLDivElement | null> = useRef(null)
  const box = useBox(host)
  const { pick, onPick } = props
  const picked = pick.open ? pick.picked : null
  const layer = props.layers.find((item) => item.id === picked)
  const rows = visibleRows(view, layer ? layer.id : null)
  const size = artSize(box)
  const hint = openHint(layer, rows.length)
  const pickLayer = (id: string | null): void => {
    const tap = tapLayer(pick, id)
    if (tap.kind === "open") props.onOpenSpace(tap.spaceId)
    else onPick(tap.next)
  }
  return (
    <div className="ss">
      <header className="ss-head">
        <h2 className="ss-title">Spaces</h2>
        <p className={`ss-sum${view.needsOwner > 0 ? " needs" : ""}`}>{spacesSummary(view)}</p>
        <EventLine event={latest} />
      </header>
      <div className="ss-body">
        <div ref={host} className="ss-art">
          {box.w > 0 && (
            <ShellCanvas
              size="big"
              width={size.w}
              height={size.h}
              state={props.state}
              layers={props.layers}
              exploded={pick.open}
              selected={picked}
              onToggle={pick.open ? undefined : () => onPick(pressSpaces(pick, null))}
              onPick={pick.open ? pickLayer : undefined}
              label={pick.open ? `Shell, open: ${props.summary}. Press a layer to see its agents, press it again to open the space, or use the up and down arrows. Press outside the layers to close.` : `Shell: ${props.summary}. Press to open its layers.`}
            />
          )}
        </div>
        {props.onAllSpaces && (
          <button type="button" className="ss-pill" onClick={props.onAllSpaces}>
            All spaces <Chev />
          </button>
        )}
        <div className="ss-list">
          {hint !== null && layer && (
            <button type="button" className="ss-hint" onClick={() => props.onOpenSpace(layer.id)}>
              {hint} <Chev />
            </button>
          )}
          {rows.length === 0 && (
            <p className="ss-empty" role="status">
              {layer ? `${layer.label}: ${layer.id === "more" ? layer.sub : "no agents here"}` : view.rows.length === 0 ? "No agents yet. Spaces show up here as the lead starts them." : pick.open ? "Nothing needs you. Press a layer for its agents." : "Nothing needs you. Press the shell to open its layers."}
            </p>
          )}
          <ul className="ss-rows">
            {rows.map((row) => (
              <li key={row.id} className={`ss-row${row.needs ? " needs" : ""}`}>
                <button type="button" className="ss-open" aria-label={`Open ${row.name}, ${row.text}`} onClick={() => props.onOpenSpace(row.id)}>
                  <span className="ss-name">{row.name}</span>
                  <span className="ss-note">{row.topic === "" ? row.text : `${row.text} · ${row.topic}`}</span>
                </button>
                <ul className="ss-agents">
                  {row.agents.map((agent) => (
                    <li key={agent.paneId}>
                      <button type="button" className={`ss-agent st-${agent.state}`} aria-label={`${[agent.name, agentLine(agent)].filter((part) => part !== "").join(", ")}, in ${row.name}`} onClick={() => props.onOpenSpace(row.id)}>
                        <i aria-hidden="true" />
                        <b>{agent.name}</b>
                        {agentLine(agent) !== "" && <span>{agentLine(agent)}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { ShellCanvas } from "../shell/ShellCanvas.js"
import { useBox } from "../shell/ShellStage.js"
import type { ShellState } from "../shell/shellGeometry.js"
import type { ShellLayer } from "../shell/shellLayers.js"
import { LeadShellContext, type LeadShellValue } from "./leadShellContext.js"
import { canvasTap, chatReachable, escapeIsOurs, headerButtonLabel, nextView, ringsOpen, shellForward, shellSpeed, START_VIEW } from "./leadShellMachine.js"
import { opensSpace, ringGap, ringRows, sceneSize } from "./leadShellRings.js"
import "./leadShell.css"

// How long the "reply arrives" mark stays on the frame; the new bubble grows in place meanwhile.
const ARRIVE_MS = 900

interface Props {
  layers: readonly ShellLayer[]
  state: ShellState
  summary: string
  statusLine: string
  needs: boolean
  // The phone top bar's left zone; the shell button and the title go there. Null on desktop: the frame has its own header row.
  headSlot: HTMLElement | null
  onOpenSpace: (spaceId: string) => void
  onOpenSpaces: () => void
  children: ReactNode
}

// The lead chat over its living shell: the shell runs blurred behind the chat; the top bar's shell button, or a tap on the chat's edge, brings it forward; a tap on the shell opens it into one ring per space.
export function LeadShellFrame(props: Props) {
  const [view, send] = useReducer(nextView, START_VIEW)
  const [working, setWorking] = useState(false)
  const [arrive, setArrive] = useState(false)
  const wasWorking = useRef(false)
  const host = useRef<HTMLDivElement>(null)
  const box = useBox(host)
  const rings = props.layers.filter((layer) => layer.label !== null).length

  const value = useMemo<LeadShellValue>(() => ({ reportWorking: setWorking }), [])
  useEffect(() => {
    const was = wasWorking.current
    wasWorking.current = working
    if (!was || working) return
    setArrive(true)
    const timer = window.setTimeout(() => setArrive(false), ARRIVE_MS)
    return () => window.clearTimeout(timer)
  }, [working])

  useEffect(() => {
    if (!escapeIsOurs(view)) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      // Ours alone: the app-wide Esc does not also act.
      event.preventDefault()
      event.stopPropagation()
      send("escape")
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [view])

  const size = sceneSize(box, rings)
  const gap = ringGap(size.w, size.h, props.layers.length)
  const rows = ringRows(props.layers, size.w, size.h)
  const tap = canvasTap(view)
  const open = ringsOpen(view)
  const openRow = useCallback(
    (id: string): void => {
      send("openSpace")
      if (opensSpace(id) === "list") props.onOpenSpaces()
      else props.onOpenSpace(id)
    },
    [props.onOpenSpace, props.onOpenSpaces],
  )
  const head = (
    <div className={`ls-head${props.headSlot === null ? " inline" : ""}`}>
      <button type="button" className="ls-shellbtn" aria-pressed={shellForward(view)} aria-label={headerButtonLabel(view)} onClick={() => send("headerButton")}>
        <span className="ls-mark" aria-hidden="true">
          <ShellCanvas size="tiny" width={30} height={30} state={props.state} moving={false} />
        </span>
      </button>
      <div className="ls-title">
        <b>Lead</b>
        <span className={props.needs ? "needs" : undefined}>{props.statusLine}</span>
      </div>
    </div>
  )
  return (
    <LeadShellContext.Provider value={value}>
      <div ref={host} className="ls" data-view={view} data-working={working ? "1" : undefined} data-arrive={arrive ? "1" : undefined} data-needs={props.needs ? "1" : undefined}>
        {props.headSlot === null && head}
        <div className="ls-bg" aria-hidden={shellForward(view) ? undefined : true}>
          {size.w > 0 && (
            <div className="ls-art" style={{ width: size.w, height: size.h }}>
              <ShellCanvas
                size="big"
                width={size.w}
                height={size.h}
                state={props.state}
                layers={props.layers}
                exploded={open}
                labels={false}
                speed={shellSpeed(working)}
                gap={gap}
                {...(tap === null ? {} : { onToggle: () => send(tap) })}
                label={open ? `Shell, open: ${props.summary}. Press outside the names to close the rings.` : `Shell: ${props.summary}. Press to open it into one ring per space.`}
              />
              <ul className="ls-rows" data-open={open ? "1" : undefined} aria-label="Spaces">
                {rows.map((row) => (
                  <li key={row.id} style={{ left: row.x, top: row.y, width: row.w }}>
                    <button type="button" className={`ls-row${row.hot ? " needs" : row.working ? " working" : ""}${row.faint ? " faint" : ""}`} tabIndex={open ? 0 : -1} onClick={() => openRow(row.id)}>
                      <span className="ls-row-name">{row.name}</span>
                      <span className="ls-row-status">{row.status}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="ls-chat" inert={!chatReachable(view)}>
          {props.children}
        </div>
        <button type="button" className="ls-back" tabIndex={shellForward(view) ? 0 : -1} onClick={() => send("back")}>
          Back to chat <kbd aria-hidden="true">Esc</kbd>
        </button>
        {props.headSlot !== null && createPortal(head, props.headSlot)}
      </div>
    </LeadShellContext.Provider>
  )
}

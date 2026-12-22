import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { ShellCanvas } from "../shell/ShellCanvas.js"
import { useBox } from "../shell/ShellStage.js"
import type { ShellState } from "../shell/shellGeometry.js"
import type { ShellLayer } from "../shell/shellLayers.js"
import { LeadShellContext, type LeadShellValue } from "./leadShellContext.js"
import { canvasTap, chatReachable, escapeIsOurs, headerButtonLabel, ringsOpen, shellForward, shellSpeed, type ShellEvent, type ShellView } from "./leadShellMachine.js"
import { allAnswered, ALL_ANSWERED_MS, calmFit, cardsMaxHeight, cardsShown, marksRoom, marksThatFit, panelMaxHeight, shellFit } from "./leadShellCards.js"
import { backLabel, chatEnd, newsSince, newsSpoken, newsText } from "./shellNews.js"
import { slideCentred } from "./leadShellSlide.js"
import { useReducedMotion } from "../useReducedMotion.js"
import type { Message } from "../../../src/shared/types.js"
import { opensSpace, ringGap, ringRows, sceneSize } from "./leadShellRings.js"
import { detailRoom, panelHeight, PANEL_LIFT, ringDetail, tapRing } from "./leadShellDetail.js"
import { spacesSummary, type SpaceRows } from "../shell/shellSpaceRows.js"
import { drawingSpot, type ProjectProgress } from "./shellProgress.js"
import { ShellProgress, type StepActions } from "./ShellProgressPanel.js"
import { saveChosenTab } from "../spaceTabs.js"
import "./leadShell.css"

// How long the "reply arrives" mark stays on the frame; the new bubble grows in place meanwhile.
const ARRIVE_MS = 900
// Space kept over the shell while cards wait: the phone's header is outside the frame, the desktop's inside it.
const HEAD_CLEAR_PHONE = 8
const HEAD_CLEAR_DESKTOP = 64

interface Props {
  // Kept by the Lead page, which hides the projects rail with it.
  view: ShellView
  send: (event: ShellEvent) => void
  layers: readonly ShellLayer[]
  state: ShellState
  summary: string
  statusLine: string
  // The lead chat, for the count of new messages on Back to chat.
  messages: readonly Message[]
  needs: boolean
  // The Decisions deck's own box (mounted once by the page) and how many cards wait: they show here, in the shell view.
  deckBox: HTMLElement | null
  deckCount: number
  // The phone top bar's left zone; the shell button and the title go there. Null on desktop: the frame has its own header row.
  headSlot: HTMLElement | null
  onOpenSpace: (spaceId: string) => void
  onOpenSpaces: () => void
  // Every space's agents, for the panel a pressed ring row opens.
  spaceView: SpaceRows
  // True once, when a link or Back asks for the rings; onRingsShown says they are open.
  showRings: boolean
  onRingsShown: () => void
  // Every project's progress, for the marks round the shell; a tap on one that needs the owner calls onCard with its card.
  projects: readonly ProjectProgress[]
  onCard: (spaceId: string, cardId?: string | null) => void
  // Approve, Not now and Ask why on a plan step waiting on the owner; Ask why goes back to the chat with the words in its box.
  stepActions: StepActions
  children: ReactNode
}

// The lead chat over its living shell: the shell runs blurred behind the chat; the top bar's shell button, or a tap on the chat's edge, brings it forward; a tap on the shell opens it into one ring per space.
export function LeadShellFrame(props: Props) {
  const { view, send } = props
  const [working, setWorking] = useState(false)
  const [arrive, setArrive] = useState(false)
  const wasWorking = useRef(false)
  const host = useRef<HTMLDivElement>(null)
  const box = useBox(host)
  const reduce = useReducedMotion()
  // The frame goes away (the first-run page): the next one starts at the chat.
  useEffect(() => () => send("back"), [send])
  // Focus that was in the hidden rail or the chat goes to the button that brings them back.
  const shellButton = useRef<HTMLButtonElement>(null)
  const forward = shellForward(view)
  const last = useRef({ forward, w: 0 })
  // The chat's end when the shell came in front of it, and what the lead wrote since.
  const end = useRef<string | null>(null)
  if (!forward || end.current === null) end.current = chatEnd(props.messages)
  const news = forward ? newsSince(props.messages, end.current) : 0
  // Back to chat keeps its words, so its width, while it fades out.
  const backNews = useRef<string | null>(null)
  if (forward) backNews.current = newsText(news)
  useLayoutEffect(() => {
    const frame = host.current
    if (frame === null) return
    const was = last.current
    const w = frame.clientWidth
    last.current = { forward, w }
    if (was.forward === forward) return
    if (forward) {
      if (document.activeElement?.closest(".lead-rail[hidden], .ls-chat")) shellButton.current?.focus()
      // The chat keeps its width while it is behind, so its lines do not wrap again as it fades.
      if (was.w > 0 && was.w !== w) frame.style.setProperty("--ls-chat-w", `${was.w}px`)
      else frame.style.removeProperty("--ls-chat-w")
    }
    slideCentred(frame, was.w, w, reduce)
  })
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

  // The deck's box moves between its place in the chat and the cards slot here; its React state stays.
  const slot = useRef<HTMLDivElement>(null)
  const cardsOn = cardsShown(view, props.deckCount)
  const { deckBox } = props
  useLayoutEffect(() => {
    if (deckBox === null) return
    const place = host.current?.querySelector<HTMLElement>(".deck-anchor")
    const to = cardsOn ? slot.current : place
    if (!to || deckBox.parentElement === to) return
    const feed = host.current?.querySelector<HTMLElement>(".feed")
    const was = { top: feed?.scrollTop ?? 0, h: feed?.clientHeight ?? 0 }
    to.appendChild(deckBox)
    place?.removeAttribute("style")
    if (!cardsOn || !place || !feed) return
    // The deck's room in the chat stays empty while it is away, so the chat keeps its scroll position.
    place.style.cssText = "display: block; flex: none"
    place.style.height = `${Math.max(0, feed.clientHeight - was.h)}px`
    feed.scrollTop = was.top
  })
  const [done, setDone] = useState(false)
  const before = useRef(props.deckCount)
  useEffect(() => {
    const was = before.current
    before.current = props.deckCount
    if (!allAnswered(was, props.deckCount, view)) return
    setDone(true)
    const timer = window.setTimeout(() => setDone(false), ALL_ANSWERED_MS)
    return () => window.clearTimeout(timer)
  }, [props.deckCount, view])
  useEffect(() => {
    if (view !== "shell") setDone(false)
  }, [view])
  const cardsBox = useBox(slot)
  // The shell keeps its full size, so the canvas does not redraw; with cards it scales down above them.
  const size = sceneSize(box, rings)
  const gap = ringGap(size.w, size.h, props.layers.length)
  const rows = ringRows(props.layers, size.w, size.h)
  const tap = canvasTap(view)
  const open = ringsOpen(view)
  const [picked, setPicked] = useState<string | null>(null)
  // The project whose parts are open in the card's place, and that panel's height.
  const [project, setProject] = useState<string | null>(null)
  const [panelH, setPanelH] = useState(0)
  useEffect(() => {
    if (view !== "shell") setProject(null)
  }, [view])
  const { showRings, onRingsShown } = props
  useEffect(() => {
    if (!showRings) return
    send("showRings")
    onRingsShown()
  }, [showRings, onRingsShown])
  useEffect(() => {
    if (!open) setPicked(null)
  }, [open])
  useEffect(() => {
    if (picked !== null) host.current?.querySelector(".ls-row.picked")?.scrollIntoView({ block: "nearest" })
  }, [picked])
  const goTo = useCallback(
    (spaceId: string): void => {
      send("openSpace")
      props.onOpenSpace(spaceId)
    },
    [props.onOpenSpace],
  )
  const phone = props.headSlot !== null
  // On desktop the frame's own header row sits over its top.
  const headClear = phone ? HEAD_CLEAR_PHONE : HEAD_CLEAR_DESKTOP
  // An open project panel takes the cards' place, so the shell fits above it the same way.
  const panelOn = view === "shell" && project !== null && panelH > 0
  const fit = panelOn ? shellFit(box.h, size.h, panelH, headClear) : cardsOn ? shellFit(box.h, size.h, cardsBox.h, headClear) : calmFit(box.w, view)
  const pressRow = (id: string): void => {
    const tap = tapRing(picked, id)
    if (tap.kind === "open") goTo(tap.spaceId)
    else setPicked(tap.picked)
  }
  const pickedLayer = picked === null ? undefined : props.layers.find((layer) => layer.id === picked)
  const detail =
    open && picked !== null && pickedLayer !== undefined
      ? ringDetail(
          props.spaceView,
          picked,
          props.layers.map((layer) => layer.id).filter((id) => opensSpace(id) === "space"),
          pickedLayer.label ?? "",
        )
      : null
  const head = (
    <div className={`ls-head${props.headSlot === null ? " inline" : ""}`}>
      <button ref={shellButton} type="button" className="ls-shellbtn" aria-pressed={shellForward(view)} aria-label={forward ? backLabel(news) : headerButtonLabel(view)} onClick={() => send("headerButton")}>
        <span className="ls-mark" aria-hidden="true">
          <ShellCanvas size="tiny" width={30} height={30} state={props.state} moving={false} />
        </span>
        {props.needs && <span className="tab-dot needs ls-dot" aria-hidden="true" />}
      </button>
      <div className="ls-title">
        <b>Lead</b>
        <span className={props.needs ? "needs" : undefined}>{props.statusLine}</span>
      </div>
    </div>
  )
  return (
    <LeadShellContext.Provider value={value}>
      <div ref={host} className="ls" data-view={view} data-detail={detail !== null ? "1" : undefined} data-working={working ? "1" : undefined} data-arrive={arrive ? "1" : undefined} data-needs={props.needs ? "1" : undefined} data-cards={cardsOn ? "1" : undefined}>
        {props.headSlot === null && head}
        <div className="ls-bg" style={cardsOn || detail === null ? undefined : { bottom: detailRoom(box.h) }} aria-hidden={shellForward(view) ? undefined : true}>
          {size.w > 0 && (
            <div className="ls-art" style={{ width: size.w, height: size.h, ...(fit === null ? {} : { transform: `translateY(${fit.shift}px) scale(${fit.scale})` }) }}>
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
                label={open ? `Shell, open: ${props.summary}. Press outside the names to close the rings.` : `Shell: ${props.summary}. Press to open it into one ring per project.`}
              />
              <ul className="ls-rows" data-open={open ? "1" : undefined} aria-label="Projects">
                {rows.map((row) => (
                  <li key={row.id} style={{ left: row.x, top: row.y, width: row.w }}>
                    <button type="button" className={`ls-row${picked === row.id ? " picked" : ""}${row.hot ? " needs" : row.working ? " working" : ""}${row.faint ? " faint" : ""}`} tabIndex={open ? 0 : -1} aria-pressed={phone ? undefined : picked === row.id} onClick={() => pressRow(row.id)}>
                      <span className="ls-row-name">{row.name}</span>
                      <span className="ls-row-status">{row.status}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <p className="ls-sum" hidden={phone} data-open={open ? "1" : undefined} aria-live="polite">
          {spacesSummary(props.spaceView)}
        </p>
        {detail !== null && (
          <section className="ls-detail" style={{ height: panelHeight(box.h), bottom: PANEL_LIFT }} aria-label={`${detail.title}: agents`}>
            <h3>{detail.title}</h3>
            <ul>
              {detail.kind === "space"
                ? detail.agents.map((agent) => (
                    <li key={agent.paneId}>
                      <button type="button" className={`ls-item${agent.state === "waiting" ? " needs" : ""}`} onClick={() => goTo(detail.spaceId)}>
                        <span className="ls-item-name">{agent.name}</span>
                        <span className="ls-item-line">{agent.line}</span>
                      </button>
                    </li>
                  ))
                : detail.spaces.map((space) => (
                    <li key={space.id}>
                      <button type="button" className={`ls-item${space.needs ? " needs" : ""}`} onClick={() => goTo(space.id)}>
                        <span className="ls-item-name">{space.name}</span>
                        <span className="ls-item-line">{space.text}</span>
                      </button>
                    </li>
                  ))}
            </ul>
            {(detail.kind === "space" ? detail.agents.length === 0 : detail.spaces.length === 0) && <p className="ls-empty">{detail.empty}</p>}
            {detail.kind === "space" && detail.openLabel !== null && (
              <button type="button" className="ls-open" onClick={() => goTo(detail.spaceId)}>
                {detail.openLabel}
              </button>
            )}
          </section>
        )}
        {view === "shell" && size.w > 0 && (
          <ShellProgress
            projects={props.projects}
            spot={drawingSpot(box, size, fit)}
            room={{ width: box.w, ...marksRoom(box.h, panelOn ? panelH : cardsOn ? cardsBox.h : 0, headClear) }}
            max={marksThatFit(box.w)}
            picked={project}
            maxH={panelMaxHeight(box.h, headClear)}
            onPick={setProject}
            onHeight={setPanelH}
            onOpen={(spaceId) => {
              // The panel's Open is the project's messages, whatever tab was last picked there.
              saveChosenTab({ spaceId, tab: "messages" })
              goTo(spaceId)
            }}
            onCard={props.onCard}
            actions={{
              ...props.stepActions,
              onAskLead: (text) => {
                setProject(null)
                send("back")
                props.stepActions.onAskLead(text)
              },
            }}
          />
        )}
        <div ref={slot} className="ls-cards" hidden={!cardsOn} style={{ maxHeight: cardsMaxHeight(box.h), ...(panelOn ? { visibility: "hidden" } : {}) }} />
        {done && !cardsOn && (
          <p className="ls-done" role="status" style={{ animationDuration: `${ALL_ANSWERED_MS}ms` }}>
            All answered.
          </p>
        )}
        <div className="ls-chat" inert={!chatReachable(view)}>
          {props.children}
        </div>
        <button type="button" className="ls-back" aria-label={backLabel(news)} tabIndex={forward ? 0 : -1} onClick={() => send("back")}>
          Back to chat {backNews.current !== null && <b>{backNews.current}</b>} <kbd>Esc</kbd>
        </button>
        <p className="visually-hidden" role="status">
          {newsSpoken(news)}
        </p>
        {props.headSlot !== null && createPortal(head, props.headSlot)}
      </div>
    </LeadShellContext.Provider>
  )
}

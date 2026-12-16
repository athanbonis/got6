import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Agent, Message, PendingPermission, Space } from "../../src/shared/types.js"
import { diffSnapshots, pillText, snapshotOf, startEvent, type Flow, type LiveEvent, type LiveSnapshot } from "./liveEvents.js"
import { buildGraph, CENTRE, lastActivity, NODE_H, NODE_W, nodeDot, spokeAt, spokeKind, spokePath, STAGE_H, STAGE_W, summaryLine, type Graph, type GraphAgent, type NodeState } from "./liveGraphModel.js"
import { clusterBox, detailsAt, fitBox, graphBox, isZoomed, labelScale, lerpView, limits, panBy, pinchStep, sameView, unionBox, wheelFactor, zoomAt, type Box, type Point, type View } from "./liveGraphZoom.js"
import { ambientDue, ambientPeriod, clusterMotion, flowingPanes, frameDue } from "./liveMotion.js"
import { Satellites } from "./Satellites.js"
import { useGraphList } from "./useGraphList.js"
import { LiveGraphList } from "./LiveGraphList.js"
import { buildList } from "./liveGraphListView.js"
import { useVisible } from "./useVisible.js"
import "./liveGraph.css"
import "./progress.css"

// full: agents as dots with their name and status, space names, with a full-screen button. mini: small nodes and space names, for the Lead landing.
// background: faint, no labels, behind the Lead chat.
export type GraphVariant = "full" | "mini" | "background"

const NS = "http://www.w3.org/2000/svg"
const TONES = ["amber", "blue", "teal", "plum", "olive", "slate"] as const
// A dot's trip along its spoke, in ms; "helpers" dots go outward from the agent's dot.
const TRIP_MS = 1500
// Moving dots, in stage units: the small variants are drawn at about a third, so their dots are larger to stay visible.
const TRIP_DOT_R: Record<GraphVariant, number> = { full: 2.4, mini: 6, background: 7 }
const HELPER_PX = 60
// Where trips start: just outside the lead's small ring.
const CENTRE_RADIUS = 12
// Dots of the mini and background variants, in stage units (the stage is drawn small there).
const SMALL_DOT_R = 10
// The mist's stops; their opacities ease out (in the CSS) so the edge never shows.
const MIST_STOPS = [0, 0.45, 0.75, 1]
// The spokes fade toward the lead over this radius.
const FADE_R = 420
const ZOOM_MS = 320
// A cluster zoomed to is not blown up past this.
const CLUSTER_MAX_K = 2.2
const NO_TOUCH = "button, [role=button], a"

interface Dot {
  paneId: string
  kind: Flow["kind"]
  t0: number
  node: SVGCircleElement | null
}

function reduced(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches
}

// Per-space drift: slow and small, set as CSS variables so the browser does the moving.
function driftStyle(spaceId: string): CSSProperties {
  const m = clusterMotion(spaceId)
  return { "--dx": `${m.dx}px`, "--dy": `${m.dy}px`, "--dur": `${m.duration}s`, "--delay": `${m.delay}s` } as CSSProperties
}

function ease(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
}

// Two polls apart, what moved: dots on the lines, and the newest event for the pill.
export function useLiveFeed(agents: readonly Agent[], messages: readonly Message[], needs: number): { flows: { id: number; flow: Flow }[]; latest: LiveEvent | null } {
  const before = useRef<LiveSnapshot | null>(null)
  const counter = useRef(0)
  const [flows, setFlows] = useState<{ id: number; flow: Flow }[]>([])
  const [latest, setLatest] = useState<LiveEvent | null>(() => startEvent(agents, messages))
  useEffect(() => {
    const after = snapshotOf(agents, messages, needs)
    const diff = diffSnapshots(before.current, after, Date.now())
    before.current = after
    if (diff.flows.length > 0) setFlows(diff.flows.map((flow) => ({ id: ++counter.current, flow })))
    const newest = diff.events.at(-1)
    if (newest) setLatest(newest)
  }, [agents, messages, needs])
  return { flows, latest }
}

// The newest event, a plain muted line under the summary.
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
    <span className="lg-event" role="status">
      {pillText(event, now)}
    </span>
  )
}

interface DrawProps {
  graph: Graph
  leadName: string
  variant: GraphVariant
  // False: dots stand still (typing, or a hidden tab).
  moving: boolean
  flows: { id: number; flow: Flow }[]
  latest: LiveEvent | null
  onOpenAgent: (paneId: string) => void
  onOpenSpace: (spaceId: string) => void
  // "+N more" opens the list view.
  onOpenList?: () => void
}

// Draws the model; dots are moved by hand on the SVG, so a poll never re-renders them.
export function LiveGraphCanvas({ graph, leadName, variant, moving, flows, latest, onOpenAgent, onOpenSpace, onOpenList }: DrawProps) {
  const wrap = useRef<HTMLDivElement>(null)
  const dots = useRef<SVGGElement>(null)
  const queue = useRef<Dot[]>([])
  const seen = useRef(0)
  const byPane = useRef(new Map<string, { x: number; y: number; tone: string; state: NodeState; spaceId: string }>())
  const lastAmbient = useRef(new Map<string, number>())
  const visible = useVisible()
  const stage = useRef<HTMLDivElement>(null)
  const view = useRef<View>({ k: 1, x: 0, y: 0 })
  const moved = useRef(false)
  const focusId = useRef<string | null>(null)
  const tween = useRef(0)
  const pointers = useRef(new Map<number, Point>())
  const [panning, setPanning] = useState(false)
  const [full, setFull] = useState(false)
  const uid = useId().replace(/:/g, "")
  const compact = variant !== "full"
  const quiet = variant === "background"

  const nodeRects = useMemo(() => graph.spaces.flatMap((space) => space.agents.map((agent) => ({ id: agent.paneId, x: agent.x, y: agent.y, w: NODE_W, h: NODE_H }))), [graph])

  byPane.current = new Map(graph.spaces.flatMap((space) => space.agents.map((agent) => [agent.paneId, { ...nodeDot(agent), tone: space.tone, state: agent.state, spaceId: space.id }] as const)))

  const interactive = variant === "full"
  // What fits: the stage, plus any clusters outside it, plus the centre mark.
  const boxes = useMemo(() => {
    const clusters = new Map(graph.spaces.map((space) => [space.id, clusterBox(space, { w: NODE_W, h: NODE_H })]))
    const all = unionBox([{ x: 0, y: 0, w: STAGE_W, h: STAGE_H }, ...clusters.values()]) as Box
    return { clusters, all: graphBox([all], CENTRE) }
  }, [graph])
  const boxKey = `${boxes.all.x},${boxes.all.y},${boxes.all.w},${boxes.all.h}`
  const frameSize = (): { w: number; h: number } => {
    const box = wrap.current?.getBoundingClientRect()
    return { w: box?.width ?? 0, h: box?.height ?? 0 }
  }
  const fitView = (): View => fitBox(boxes.all, frameSize(), interactive ? undefined : 0)
  const fitRef = useRef(fitView)
  fitRef.current = fitView
  // Sets the stage's transform and the zoom-driven bits (label size, details) by hand: a wheel turn never re-renders the graph.
  const apply = (next: View): void => {
    view.current = next
    const element = stage.current
    const frame = wrap.current
    if (!element || !frame) return
    element.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.k})`
    frame.style.setProperty("--ls", String(labelScale(next.k)))
    const details = detailsAt(next.k)
    frame.toggleAttribute("data-topic", details.topic)
    frame.toggleAttribute("data-helpers", details.helperLabels)
  }
  const stopTween = (): void => cancelAnimationFrame(tween.current)
  // Smooth to a view; a jump with reduced motion.
  const goTo = (target: View): void => {
    stopTween()
    const from = view.current
    if (reduced() || sameView(from, target)) {
      apply(target)
      return
    }
    const t0 = performance.now()
    const step = (now: number): void => {
      const t = Math.min(1, (now - t0) / ZOOM_MS)
      apply(t >= 1 ? target : lerpView(from, target, ease(t)))
      if (t < 1) tween.current = requestAnimationFrame(step)
    }
    tween.current = requestAnimationFrame(step)
  }
  const fitAll = (): void => {
    moved.current = false
    focusId.current = null
    goTo(fitRef.current())
  }
  const touched = (): void => {
    moved.current = true
    focusId.current = null
    stopTween()
  }

  // Fit into the frame (also in full screen), and again when the frame or the graph's extent changes, unless the owner moved the view.
  useLayoutEffect(() => {
    const element = wrap.current
    if (!element) return
    const fit = (): void => {
      const size = frameSize()
      if (size.w > 0 && size.h > 0 && !moved.current) apply(fitRef.current())
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxKey, interactive])

  // Wheel and trackpad pinch (ctrl+wheel) zoom round the pointer; Esc zooms out, only when zoomed in.
  useEffect(() => {
    const element = wrap.current
    if (!element || !interactive) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      touched()
      const box = element.getBoundingClientRect()
      const at = { x: event.clientX - box.left, y: event.clientY - box.top }
      apply(zoomAt(view.current, wheelFactor(event.deltaY, event.ctrlKey, event.deltaMode), at, limits(fitRef.current())))
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (!isZoomed(view.current, fitRef.current())) return
      event.preventDefault()
      fitAll()
    }
    element.addEventListener("wheel", onWheel, { passive: false })
    document.addEventListener("keydown", onKey)
    return () => {
      element.removeEventListener("wheel", onWheel)
      document.removeEventListener("keydown", onKey)
      stopTween()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive])

  // Drag on empty space pans; two fingers pan and pinch.
  const local = (event: ReactPointerEvent): Point => {
    const box = wrap.current?.getBoundingClientRect()
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) }
  }
  const onPointerDown = (event: ReactPointerEvent): void => {
    if (!interactive || (event.pointerType === "mouse" && event.button !== 0)) return
    if (event.target instanceof Element && event.target.closest(NO_TOUCH)) return
    pointers.current.set(event.pointerId, local(event))
    wrap.current?.setPointerCapture(event.pointerId)
    stopTween()
    setPanning(true)
  }
  const onPointerMove = (event: ReactPointerEvent): void => {
    const before = pointers.current.get(event.pointerId)
    if (!before) return
    const now = local(event)
    const others = [...pointers.current].filter(([id]) => id !== event.pointerId).map(([, point]) => point)
    pointers.current.set(event.pointerId, now)
    // Only a real move counts: a plain click on empty space keeps the auto fit.
    if (now.x !== before.x || now.y !== before.y) touched()
    if (others.length === 0) apply(panBy(view.current, now.x - before.x, now.y - before.y))
    else apply(pinchStep(view.current, [before, others[0]], [now, others[0]], limits(fitRef.current())))
  }
  const onPointerUp = (event: ReactPointerEvent): void => {
    if (!pointers.current.delete(event.pointerId)) return
    if (pointers.current.size === 0) setPanning(false)
  }
  // Click a space's name: zoom into its cluster; click it again there to open the space.
  const onLabel = (spaceId: string): void => {
    const box = boxes.clusters.get(spaceId)
    if (!interactive || !box || focusId.current === spaceId) {
      onOpenSpace(spaceId)
      return
    }
    moved.current = true
    goTo(fitBox(box, frameSize(), 40, CLUSTER_MAX_K))
    focusId.current = spaceId
  }
  useEffect(() => {
    const onChange = (): void => setFull(document.fullscreenElement === wrap.current)
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  // New flows join the queue; the first render's are not replayed.
  useEffect(() => {
    if (reduced()) return
    const now = performance.now()
    for (const { id, flow } of flows) {
      if (id <= seen.current) continue
      seen.current = id
      const count = flow.kind === "helpers" ? 2 : 1
      for (let i = 0; i < count; i++) queue.current.push({ paneId: flow.paneId, kind: flow.kind, t0: now + i * 260, node: null })
    }
    // At most a few dozen at once, however busy a poll was.
    if (queue.current.length > 48) queue.current.splice(0, queue.current.length - 48)
  }, [flows])

  // One frame loop, only while something is moving, the tab shows and motion is wanted.
  useEffect(() => {
    if (!moving || !visible || reduced()) return
    let handle = 0
    const period = ambientPeriod(variant)
    const dotR = String(TRIP_DOT_R[variant])
    let lastDrawn = -Infinity
    const frame = (now: number): void => {
      if (!frameDue(variant, now, lastDrawn)) {
        handle = requestAnimationFrame(frame)
        return
      }
      lastDrawn = now
      const layer = dots.current
      const list = queue.current
      // A steady trickle along the lines of agents that are working; inward and outward by turns.
      const flowing = flowingPanes([...byPane.current].map(([paneId, node]) => ({ paneId, state: node.state })))
      for (const paneId of ambientDue(flowing, lastAmbient.current, Date.now(), period)) {
        if (list.length < 48) list.push({ paneId, kind: Math.floor(Date.now() / period) % 2 === 0 ? "out" : "in", t0: now, node: null })
      }
      for (let i = list.length - 1; i >= 0; i--) {
        const dot = list[i]
        const to = byPane.current.get(dot.paneId)
        if (now < dot.t0) continue
        if (!to || !layer) {
          dot.node?.remove()
          list.splice(i, 1)
          continue
        }
        if (!dot.node) {
          dot.node = document.createElementNS(NS, "circle")
          dot.node.setAttribute("r", dotR)
          dot.node.setAttribute("class", `lg-dot tone-${to.tone}`)
          const own = [...layer.querySelectorAll<SVGGElement>("g[data-dots]")].find((group) => group.dataset.dots === to.spaceId) ?? layer
          own.append(dot.node)
        }
        const t = Math.min(1, (now - dot.t0) / TRIP_MS)
        const dx = to.x - CENTRE.x
        const dy = to.y - CENTRE.y
        const len = Math.hypot(dx, dy) || 1
        let x: number
        let y: number
        if (dot.kind === "helpers") {
          // From the agent's dot outward, away from the lead.
          x = to.x + (dx / len) * (6 + ease(t) * HELPER_PX)
          y = to.y + (dy / len) * (6 + ease(t) * HELPER_PX)
        } else {
          // Along the curved spoke.
          const r0 = CENTRE_RADIUS / len
          const p = dot.kind === "in" ? 1 - ease(t) : ease(t)
          const at = spokeAt(CENTRE, to, r0 + (1 - r0) * p)
          x = at.x
          y = at.y
        }
        dot.node.setAttribute("cx", String(x))
        dot.node.setAttribute("cy", String(y))
        dot.node.setAttribute("opacity", String(Math.min(1, Math.min(t, 1 - t) * 8)))
        if (t >= 1) {
          dot.node.remove()
          list.splice(i, 1)
        }
      }
      handle = requestAnimationFrame(frame)
    }
    handle = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(handle)
  }, [moving, visible, variant])

  const toggleFull = (): void => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void wrap.current?.requestFullscreen?.()
  }
  const agentLabel = (agent: GraphAgent, spaceName: string): string => `${agent.name}, ${agent.text}, in ${spaceName}`

  return (
    <div ref={wrap} className={`lg lg-${variant}${full ? " is-full" : ""}${panning ? " panning" : ""}${moving && visible ? "" : " lg-still"}`} data-needs={graph.needsOwner > 0 ? "" : undefined} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      {variant === "full" && (
        <div className="lg-tools">
          <button type="button" className="lg-tool" title="Fit everything to the view" onClick={fitAll}>
            Fit
          </button>
          <button type="button" className="lg-tool" onClick={toggleFull}>
            {full ? "Exit full screen" : "Full screen"}
          </button>
        </div>
      )}
      <div ref={stage} className="lg-stage">
        <svg className="lg-svg" viewBox={`0 0 ${STAGE_W} ${STAGE_H}`} aria-hidden="true">
          <defs>
            {TONES.map((tone) => (
              <radialGradient key={tone} id={`${uid}-${tone}`}>
                {MIST_STOPS.map((offset, i) => (
                  <stop key={offset} offset={offset} className={`lg-mist-stop m${i} tone-${tone}`} />
                ))}
              </radialGradient>
            ))}
            {/* Spokes fade toward the lead. */}
            <radialGradient id={`${uid}-fade`} gradientUnits="userSpaceOnUse" cx={CENTRE.x} cy={CENTRE.y} r={FADE_R}>
              <stop offset="0" className="lg-fade-stop f0" />
              <stop offset="0.25" className="lg-fade-stop f1" />
              <stop offset="1" className="lg-fade-stop f2" />
            </radialGradient>
          </defs>
          {graph.spaces.map((space) => {
            const dots = space.agents.map(nodeDot)
            const cx = dots.length > 0 ? dots.reduce((a, b) => a + b.x, 0) / dots.length : space.label.x
            const cy = dots.length > 0 ? dots.reduce((a, b) => a + b.y, 0) / dots.length : space.label.y + 40
            const live = space.agents.some((agent) => agent.state === "working" || agent.state === "coordinating")
            return <ellipse key={space.id} className={`lg-glow lg-drift${live ? " live" : ""}`} style={driftStyle(space.id)} cx={cx} cy={cy} rx={230} ry={180} fill={`url(#${uid}-${space.tone})`} />
          })}
          <circle className="lg-ring" cx={CENTRE.x} cy={CENTRE.y} r={56} />
          <circle className="lg-orbit" cx={CENTRE.x} cy={CENTRE.y} r={170} />
          {/* Spokes and their moving dots drift with their space's nodes, so a line always meets its dot. */}
          <g ref={dots}>
            {graph.spaces.map((space) => (
              <g key={space.id} className="lg-drift" style={driftStyle(space.id)}>
                {space.agents.map((agent) => {
                  const kind = spokeKind(agent.state)
                  return <path key={agent.paneId} className={`lg-spoke k-${kind}`} d={spokePath(CENTRE, nodeDot(agent))} stroke={kind === "needs" ? undefined : `url(#${uid}-fade)`} />
                })}
                <g data-dots={space.id} />
              </g>
            ))}
          </g>
          {variant === "full" &&
            graph.spaces.map((space) => (
              <g key={space.id} className={`lg-drift tone-${space.tone}`} style={driftStyle(space.id)}>
                {space.agents.map((agent) => (
                  <Satellites key={agent.paneId} agent={agent} others={nodeRects.filter((rect) => rect.id !== agent.paneId)} />
                ))}
              </g>
            ))}
          {compact &&
            graph.spaces.map((space) => (
              <g key={space.id} className="lg-drift" style={driftStyle(space.id)}>
                {space.agents.map((agent) => {
                  const at = nodeDot(agent)
                  // Behind the chat the dots are smaller still.
                  const r = quiet ? SMALL_DOT_R / 2 : SMALL_DOT_R
                  const label = agentLabel(agent, space.name)
                  const dot = (
                    <>
                      {agent.state === "waiting" && <circle className="lg-node-ring" cx={at.x} cy={at.y} r={r * 2} />}
                      {(agent.state === "working" || agent.state === "coordinating") && <circle className={`lg-node-pulse st-${agent.state}`} cx={at.x} cy={at.y} r={r * 2.2} />}
                      <circle className={`lg-node st-${agent.state}`} cx={at.x} cy={at.y} r={agent.state === "idle" ? r * 0.75 : r} />
                    </>
                  )
                  return quiet ? (
                    <g key={agent.paneId}>{dot}</g>
                  ) : (
                    <g key={agent.paneId} className="lg-node-hit" role="button" tabIndex={0} aria-label={label} onClick={() => onOpenAgent(agent.paneId)} onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && onOpenAgent(agent.paneId)}>
                      <title>{label}</title>
                      {/* An invisible hit area, larger than the dot. */}
                      <circle className="lg-hit" cx={at.x} cy={at.y} r={SMALL_DOT_R * 2.4} />
                      {dot}
                    </g>
                  )
                })}
              </g>
            ))}
        </svg>
        {!quiet &&
          graph.spaces.map((space) => (
            <div key={space.id} className="lg-cluster lg-drift" style={driftStyle(space.id)}>
              <button type="button" className={`lg-label tone-${space.tone}`} style={{ left: space.label.x, top: space.label.y }} onClick={() => onLabel(space.id)} aria-label={interactive ? `Zoom to ${space.name}` : `Open ${space.name}`}>
                <b>{space.name}</b>
                {space.topic !== "" && !compact && <span className="lg-topic">{space.topic}</span>}
              </button>
              {!compact &&
                space.agents.map((agent) => (
                  <button key={agent.paneId} type="button" className={`lg-agent side-${agent.side} st-${agent.state}`} style={{ left: agent.x, top: agent.y, width: NODE_W, height: NODE_H }} onClick={() => onOpenAgent(agent.paneId)} aria-label={agentLabel(agent, space.name)} title={agent.progress?.text}>
                    <i className="lg-pt" aria-hidden="true" />
                    <span className="lg-txt">
                      <b className="lg-name">{agent.name}</b>
                      <span className="lg-status">{agent.text}</span>
                      {agent.progress && <i className="lg-hair" style={{ "--p": agent.progress.percent } as CSSProperties} aria-hidden="true" />}
                    </span>
                  </button>
                ))}
            </div>
          ))}
        <div className="lg-lead" aria-hidden="true" />
        {!quiet && (
          <div className="lg-lead-text">
            <div className="lg-lead-name">{leadName || "Lead"}</div>
            <div className="lg-sum">{summaryLine(graph)}</div>
            {!compact && <EventLine event={latest} />}
          </div>
        )}
      </div>
      {graph.hiddenSpaces > 0 && !quiet && !compact && onOpenList && (
        <button type="button" className="lg-more" onClick={onOpenList}>
          +{graph.hiddenSpaces} more
        </button>
      )}
      {graph.spaces.length === 0 && !quiet && <p className="lg-empty muted">No spaces yet. Spaces and their agents show up here as the lead starts them.</p>}
    </div>
  )
}

export interface LiveGraphProps {
  spaces: readonly Space[]
  agents: readonly Agent[]
  messages: readonly Message[]
  asks: readonly PendingPermission[]
  decisions: readonly Decision[]
  deskId: string | null
  leadName: string
  variant: GraphVariant
  moving?: boolean
  onOpenAgent: (paneId: string) => void
  onOpenSpace: (spaceId: string) => void
  onOpenList?: () => void
}

// The graph on the app's own state; the app already polls it every 2 s, so nothing else is fetched. On a phone the full one is a list.
export function LiveGraph(props: LiveGraphProps) {
  const asList = useGraphList() && props.variant === "full"
  return asList ? <PhoneList {...props} /> : <Canvas {...props} />
}

function PhoneList({ spaces, agents, messages, asks, decisions, deskId, leadName, onOpenAgent, onOpenSpace }: LiveGraphProps) {
  const list = useMemo(() => buildList({ spaces, agents, asks, decisions, deskId }), [spaces, agents, asks, decisions, deskId])
  const { latest } = useLiveFeed(agents, messages, list.needsOwner)
  return <LiveGraphList list={list} leadName={leadName} event={<EventLine event={latest} />} onOpenAgent={onOpenAgent} onOpenSpace={onOpenSpace} />
}

function Canvas({ spaces, agents, messages, asks, decisions, deskId, leadName, variant, moving = true, onOpenAgent, onOpenSpace, onOpenList }: LiveGraphProps) {
  const activity = useMemo(() => lastActivity(messages), [messages])
  const graph = useMemo(() => buildGraph({ spaces, agents, asks, decisions, deskId, activity }), [spaces, agents, asks, decisions, deskId, activity])
  const feed = useLiveFeed(agents, messages, graph.needsOwner)
  return <LiveGraphCanvas graph={graph} leadName={leadName} variant={variant} moving={moving} flows={feed.flows} latest={feed.latest} onOpenAgent={onOpenAgent} onOpenSpace={onOpenSpace} onOpenList={onOpenList} />
}

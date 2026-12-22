import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react"
import { createPortal } from "react-dom"
import { cardPosition, type AgentCardFields } from "./agentCardFields.js"
import { BranchPrLine } from "./BranchPrLine.js"
import { useResources } from "./resourceFeed.js"
import { cardUsageLine } from "./resourceView.js"
import { cancelQueued } from "./queueApi.js"

const OPEN_DELAY_MS = 400
const CLOSE_DELAY_MS = 200

type CardMode = "hover" | "pinned" | null

// Only one card is open at a time across all rows.
let closeOpenCard: (() => void) | null = null

export interface AgentCardControl {
  open: boolean
  rowRef: RefObject<HTMLLIElement | null>
  triggerRef: RefObject<HTMLButtonElement | null>
  cardRef: RefObject<HTMLDivElement | null>
  rowHandlers: {
    onMouseEnter: () => void
    onMouseLeave: () => void
    onClick: (event: MouseEvent<HTMLElement>) => void
  }
  cardHandlers: { onMouseEnter: () => void; onMouseLeave: () => void }
  close: () => void
  // Closes and puts focus on the name button, so a dialog opened from the card returns focus there.
  closeToTrigger: () => void
}

export function useAgentCard(): AgentCardControl {
  const [mode, setMode] = useState<CardMode>(null)
  const rowRef = useRef<HTMLLIElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | null>(null)
  const modeRef = useRef<CardMode>(null)
  modeRef.current = mode

  const clearTimer = (): void => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  const close = useCallback((): void => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    setMode(null)
  }, [])
  const show = (next: Exclude<CardMode, null>): void => {
    clearTimer()
    if (closeOpenCard !== close) closeOpenCard?.()
    closeOpenCard = close
    setMode(next)
  }
  const later = (run: () => void, ms: number): void => {
    clearTimer()
    timer.current = window.setTimeout(run, ms)
  }

  useEffect(() => {
    if (mode === null) {
      if (closeOpenCard === close) closeOpenCard = null
      return
    }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (rowRef.current?.contains(target) || cardRef.current?.contains(target)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return
      const active = document.activeElement
      const focusInside = active instanceof Node && (cardRef.current?.contains(active) || rowRef.current?.contains(active))
      // One Esc closes the card only, not the page behind it too.
      event.preventDefault()
      close()
      if (focusInside) triggerRef.current?.focus()
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [mode, close])

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    if (closeOpenCard === close) closeOpenCard = null
  }, [close])

  return {
    open: mode !== null,
    rowRef,
    triggerRef,
    cardRef,
    rowHandlers: {
      onMouseEnter: () => {
        if (modeRef.current === null) later(() => show("hover"), OPEN_DELAY_MS)
        else if (modeRef.current === "hover") clearTimer()
      },
      onMouseLeave: () => {
        if (modeRef.current === null) clearTimer()
        else if (modeRef.current === "hover") later(close, CLOSE_DELAY_MS)
      },
      // The avatar, the model tag, the helpers chip and the rename field keep their own clicks.
      onClick: (event) => {
        const target = event.target
        const control = target instanceof Element ? target.closest("button, input, textarea, a, [tabindex]") : null
        if (control !== null && control !== triggerRef.current) return
        if (modeRef.current === "pinned") close()
        else show("pinned")
      },
    },
    cardHandlers: {
      onMouseEnter: () => {
        if (modeRef.current === "hover") clearTimer()
      },
      onMouseLeave: () => {
        if (modeRef.current === "hover") later(close, CLOSE_DELAY_MS)
      },
    },
    close,
    closeToTrigger: () => {
      triggerRef.current?.focus()
      close()
    },
  }
}

interface AgentCardProps {
  id: string
  paneId: string
  fields: AgentCardFields
  control: AgentCardControl
  face: ReactNode
  // Absent when the avatar cannot be changed now.
  onChangeAvatar?: () => void
  // Absent when the agent has no git checkout to read.
  onShowChanges?: () => void
  // Opens the PR checks card; absent when there is none.
  onShowGate?: () => void
  // Code health of the branch; loud only on a drop.
  health?: { text: string; loud: boolean } | null
  // Opens the read-only "See its screen" view; absent when there is none.
  onShowScreen?: () => void
}

export function AgentCard({ id, paneId, fields, control, face, onChangeAvatar, onShowChanges, onShowGate, health, onShowScreen }: AgentCardProps) {
  const { rowRef, cardRef, cardHandlers } = control
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const measure = (): void => {
      const row = rowRef.current
      const card = cardRef.current
      if (!row || !card) return
      const sidebar = row.closest(".sidebar") ?? row
      const next = cardPosition(
        row.getBoundingClientRect(),
        sidebar.getBoundingClientRect().right,
        { width: card.offsetWidth, height: card.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      )
      // Same spot keeps the same state, so a re-measure never loops.
      setPlace((current) => (current && current.left === next.left && current.top === next.top ? current : next))
    }
    measure()
    window.addEventListener("resize", measure)
    window.addEventListener("scroll", measure, true)
    return () => {
      window.removeEventListener("resize", measure)
      window.removeEventListener("scroll", measure, true)
    }
  }, [rowRef, cardRef, fields])

  const { context } = fields
  const usageLine = cardUsageLine(useResources(), paneId)
  return createPortal(
    <div
      ref={cardRef}
      id={id}
      role="dialog"
      aria-label={`About ${fields.name}`}
      className={fields.status.state === "sleeping" ? "agent-card agent-card-sleeping" : fields.status.state === "queued" ? "agent-card agent-card-queued" : "agent-card"}
      style={place ? { left: place.left, top: place.top } : { visibility: "hidden", left: 0, top: 0 }}
      {...cardHandlers}
    >
      <div className="agent-card-head">
        {face}
        <strong className="truncate">{fields.name}</strong>
        {fields.tag !== null && <span className="agent-tag muted small">{fields.tag}</span>}
      </div>
      <div className={`agent-card-status small status-${fields.status.state}`}>
        <span className="agent-card-dot" aria-hidden="true" />
        {fields.status.text}
      </div>
      <div className="agent-card-context">
        {context.known && (
          <span className={`agent-card-bar context-${context.level}`} aria-hidden="true">
            <span className="context-fill" style={{ width: `${context.width}%` }} />
          </span>
        )}
        <span className="small muted" title={context.known ? (context.tip ?? undefined) : undefined}>
          {context.text}
        </span>
      </div>
      {fields.sleepLines.map((line) => (
        <div key={line} className="agent-card-usage small muted">{line}</div>
      ))}
      {fields.queueLines.map((line) => (
        <div key={line} className="agent-card-usage small muted">{line}</div>
      ))}
      {fields.status.state === "queued" && (
        <button type="button" className="btn agent-card-avatar" onClick={() => void cancelQueued(paneId)}>
          Cancel
        </button>
      )}
      {usageLine !== null && <div className="agent-card-usage small muted">{usageLine}</div>}
      <dl className="agent-card-facts small">
        {fields.place !== null && (
          <>
            <dt>Folder</dt>
            <dd className="truncate" title={fields.path ?? undefined}>{fields.place}</dd>
          </>
        )}
        {fields.branch !== null && (
          <>
            <dt>Branch</dt>
            <dd className="truncate">
              <BranchPrLine view={fields.branch} />
            </dd>
          </>
        )}
        {health != null && (
          <>
            <dt>Health</dt>
            <dd className={health.loud ? "inline-error" : "muted"}>{health.text}</dd>
          </>
        )}
        {fields.space !== null && (
          <>
            <dt>Project</dt>
            <dd className="truncate">{fields.space}</dd>
          </>
        )}
        {fields.running !== null && (
          <>
            <dt>Running</dt>
            <dd>{fields.running}</dd>
          </>
        )}
        {fields.helpers !== null && (
          <>
            <dt>Sub-agents</dt>
            <dd>{fields.helpers}</dd>
          </>
        )}
      </dl>
      {fields.lastLine !== null && <p className="agent-card-last small muted">“{fields.lastLine}”</p>}
      {onShowScreen && (
        <button
          type="button"
          className="btn agent-card-avatar"
          aria-haspopup="dialog"
          onClick={() => {
            control.closeToTrigger()
            onShowScreen()
          }}
        >
          See its screen
        </button>
      )}
      {onShowChanges && (
        <button
          type="button"
          className="btn agent-card-avatar"
          aria-haspopup="dialog"
          onClick={() => {
            control.closeToTrigger()
            onShowChanges()
          }}
        >
          Changes
        </button>
      )}
      {onShowGate && (
        <button
          type="button"
          className="btn agent-card-avatar"
          aria-haspopup="dialog"
          onClick={() => {
            control.closeToTrigger()
            onShowGate()
          }}
        >
          PR checks
        </button>
      )}
      {onChangeAvatar && (
        <button
          type="button"
          className="btn agent-card-avatar"
          aria-haspopup="dialog"
          onClick={() => {
            control.closeToTrigger()
            onChangeAvatar()
          }}
        >
          Change avatar…
        </button>
      )}
    </div>,
    document.body,
  )
}

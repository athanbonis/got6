import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react"
import { createPortal } from "react-dom"
import { ActionIcon } from "./ActionIcon.js"
import type { ActionIconName } from "./actionIcons.js"
import { TABBABLE_SELECTOR } from "./focusTrap.js"
import { trapTarget } from "./layout.js"
import { useCountsAsMenu } from "./Menu.js"
import { phoneHistory } from "./phoneHistory.js"
import { dragDown, swipedDown } from "./sheetSwipe.js"
import type { Point } from "./sideDrawer.js"

interface BottomSheetProps {
  label: string
  // Shown at the top; the label when not given.
  title?: ReactNode
  // Gets focus back on close. Not read from the page: iOS never focuses a tapped button.
  opener: RefObject<HTMLElement | null>
  onClose: () => void
  children: ReactNode
}

// A menu from the bottom of the screen, for touch. Closes on a tap outside, a swipe down, Escape or Back.
export function BottomSheet({ label, title, opener, onClose, children }: BottomSheetProps) {
  const panel = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useCountsAsMenu()

  useEffect(() => phoneHistory().openSheet(() => close.current()), [])

  // Before paint, so an action that moves focus itself (Reply) still has the last word.
  useLayoutEffect(() => {
    const element = panel.current
    const back = opener.current
    element?.focus({ preventScroll: true })
    return () => {
      const active = document.activeElement
      if (active === null || active === document.body || element?.contains(active)) back?.focus({ preventScroll: true })
    }
  }, [opener])

  useEffect(() => {
    const element = panel.current
    if (!element) return
    let from: Point | null = null
    let startedAt = 0
    let dragging: boolean | null = null
    const pointOf = (touch: Touch): Point => ({ x: touch.clientX, y: touch.clientY })
    const reset = (): void => {
      from = null
      element.style.transform = ""
      element.classList.remove("dragging")
    }
    const start = (event: TouchEvent): void => {
      if (event.touches.length !== 1) return reset()
      const scroller = body.current
      const onContent = event.target instanceof Node && scroller?.contains(event.target) === true
      // Scrolled content goes back to its top first.
      from = onContent && scroller.scrollTop > 0 ? null : pointOf(event.touches[0])
      startedAt = event.timeStamp
      dragging = null
    }
    const move = (event: TouchEvent): void => {
      if (from === null) return
      const down = dragDown(from, pointOf(event.touches[0]))
      // The first move decides between a swipe and a scroll.
      dragging ??= down > 0
      if (!dragging) return
      if (event.cancelable) event.preventDefault()
      element.classList.add("dragging")
      element.style.transform = `translateY(${down}px)`
    }
    const end = (event: TouchEvent): void => {
      const touch = event.changedTouches[0]
      const shut = from !== null && dragging === true && touch !== undefined && swipedDown(from, pointOf(touch), event.timeStamp - startedAt)
      reset()
      if (shut) close.current()
    }
    element.addEventListener("touchstart", start, { passive: true })
    element.addEventListener("touchmove", move, { passive: false })
    element.addEventListener("touchend", end)
    element.addEventListener("touchcancel", reset)
    return () => {
      element.removeEventListener("touchstart", start)
      element.removeEventListener("touchmove", move)
      element.removeEventListener("touchend", end)
      element.removeEventListener("touchcancel", reset)
    }
  }, [])

  const onTab = (event: KeyboardEvent): void => {
    const all = [...(panel.current?.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR) ?? [])].filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0)
    const target = trapTarget(all.length, all.findIndex((element) => element === document.activeElement), event.shiftKey)
    if (target === null) return
    event.preventDefault()
    all[target]?.focus()
  }

  // On body, so no blur or stacking of the chat holds it. Its events stay in here: React would pass them to the message that opened it.
  return createPortal(
    <div
      className="sheet-layer"
      onClick={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) onClose()
      }}
      onContextMenu={(event) => event.stopPropagation()}
      onFocus={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // A card or menu opened from the sheet closes first.
        if (event.key === "Escape" && panel.current?.querySelector('[aria-expanded="true"]')) return
        event.stopPropagation()
        if (event.key === "Escape") {
          event.preventDefault()
          onClose()
        } else if (event.key === "Tab") onTab(event)
      }}
    >
      <div ref={panel} className="sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <div className="sheet-head">
          <span className="sheet-grab" aria-hidden="true" />
          <div className="sheet-title">{title ?? label}</div>
        </div>
        <div ref={body} className="sheet-body">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  )
}

interface SheetRowProps {
  icon: ActionIconName
  label: string
  hint?: ReactNode
  danger?: boolean
  disabled?: boolean
  onClick: () => void
}

export function SheetRow({ icon, label, hint, danger = false, disabled = false, onClick }: SheetRowProps) {
  return (
    <button type="button" className={`sheet-row${danger ? " danger" : ""}`} disabled={disabled} onClick={onClick}>
      <ActionIcon name={icon} />
      <span className="sheet-row-label">{label}</span>
      {hint !== undefined && <span className="sheet-row-hint muted small">{hint}</span>}
    </button>
  )
}

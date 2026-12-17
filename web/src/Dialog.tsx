import { useEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { isTabbable, TABBABLE_SELECTOR, trapTabIndex, type TabRelation } from "./focusTrap.js"

interface DialogProps {
  label: string
  size: "narrow" | "wide" | "large" | "preview" | "gallery"
  onClose: () => void
  children: ReactNode
}

function skippedRadio(element: HTMLElement): boolean {
  if (!(element instanceof HTMLInputElement) || element.type !== "radio" || element.checked || element.name === "") return false
  return (element.form ?? document).querySelector(`input[type="radio"][name="${CSS.escape(element.name)}"]:checked`) != null
}

// What a closed <details> hides still has boxes in some browsers, but can't take focus.
function visible(element: HTMLElement): boolean {
  if (element.getClientRects().length === 0) return false
  // Safari before 17.4 has no checkVisibility.
  return typeof element.checkVisibility !== "function" || element.checkVisibility({ visibilityProperty: true })
}

function tabbables(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)].filter((element) =>
    isTabbable({ tabIndex: element.tabIndex, visible: visible(element), skippedRadio: skippedRadio(element) }),
  )
}

function focusInside(box: HTMLElement): void {
  ;(tabbables(box)[0] ?? box).focus()
}

// Focus lands on the page when a focused element is removed or disabled.
function focusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body
}

export function Dialog({ label, size, onClose, children }: DialogProps) {
  // Read during render, before autoFocus moves focus into the dialog.
  const [previous] = useState(() => document.activeElement)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = box.current
    if (element && !element.contains(document.activeElement)) focusInside(element)
    return () => {
      // Still attached means StrictMode's trial unmount, not a real close.
      if (element?.isConnected) return
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [previous])

  // An in-dialog action that removes or disables the focused control would drop focus to the page.
  useEffect(() => {
    const element = box.current
    if (!element) return
    let frame = 0
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (element.isConnected && focusLost()) focusInside(element)
      })
    })
    observer.observe(element, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [])

  // Tab and Shift+Tab cycle inside the topmost dialog, also when focus has slipped out of it.
  useEffect(() => {
    const element = box.current
    if (!element) return
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Tab" || event.defaultPrevented) return
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]')
      if (dialogs[dialogs.length - 1] !== element) return
      const all = tabbables(element)
      const active = document.activeElement
      const inside = active instanceof Node && element.contains(active)
      const relations = all.map((candidate): TabRelation => {
        if (!inside) return "after"
        if (candidate === active) return "focused"
        return active.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING ? "after" : "before"
      })
      const target = trapTabIndex(relations, event.shiftKey)
      if (target === null) return
      event.preventDefault()
      ;(target === "dialog" ? element : all[target])?.focus()
    }
    document.addEventListener("keydown", onKeyDown, true)
    return () => document.removeEventListener("keydown", onKeyDown, true)
  }, [])

  // On body, so a parent's stacking context (like the Lead chat's isolation) can't put it under the top bar.
  return createPortal(
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div ref={box} className={`dialog ${size}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body,
  )
}

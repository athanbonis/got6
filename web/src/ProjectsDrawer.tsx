import { useEffect, useRef, useState, type ReactNode } from "react"
import { LEAD_ASK_EVENT } from "./askLead.js"
import { createPortal } from "react-dom"
import type { ProjectLine } from "./leadChat.js"
import { useSwipeShut } from "./sideDrawer.js"
import { useFoldedList } from "./useFoldedList.js"

interface ProjectsDrawerProps {
  lines: readonly ProjectLine[]
  // The place in the top bar for the button; null until it is mounted.
  slot: HTMLElement | null
  // The space sidebar, the same one wide windows show beside a space.
  children: ReactNode
}

// Phones: the space sidebar behind a button in the top bar, as a drawer from the left (phoneLayout.css).
// The button stays with no spaces, so New space is always in reach.
export function ProjectsDrawer({ lines, slot, children }: ProjectsDrawerProps) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const close = (): void => {
    setOpen(false)
    button.current?.focus()
  }
  const { listColumn, onListClick, onListKey } = useFoldedList(open, () => setOpen(false), () => undefined)
  useSwipeShut(open, close)
  // A menu here asked the lead: the drawer shuts so the lead's chat shows.
  useEffect(() => {
    if (!open) return
    const shut = (): void => setOpen(false)
    window.addEventListener(LEAD_ASK_EVENT, shut)
    return () => window.removeEventListener(LEAD_ASK_EVENT, shut)
  }, [open])
  const waiting = lines.filter((line) => line.tone === "needs").length
  return (
    <>
      {slot !== null &&
        createPortal(
          <button ref={button} type="button" className="projects-button" aria-expanded={open} aria-label={waiting === 0 ? "Projects" : `Projects, ${waiting} need${waiting === 1 ? "s" : ""} you`} onClick={() => setOpen(!open)}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
              <path d="M3 5.5h14M3 10h14M3 14.5h9" />
            </svg>
            {waiting > 0 && <span className="lead-st needs" aria-hidden="true" />}
          </button>,
          slot,
        )}
      {open &&
        createPortal(
          <>
            <div
              className="projects-drawer"
              role="dialog"
              aria-label="Projects"
              ref={listColumn}
              onClick={onListClick}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  // Handled here, so the app-wide Esc does not also act.
                  event.preventDefault()
                  close()
                } else onListKey(event)
              }}
            >
              {children}
            </div>
            <div className="list-backdrop" aria-hidden="true" onClick={close} />
          </>,
          // Over the top bar too.
          slot?.closest(".app") ?? document.body,
        )}
    </>
  )
}

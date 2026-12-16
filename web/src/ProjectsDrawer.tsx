import { useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import type { ProjectLine } from "./leadChat.js"
import { useSwipeShut } from "./sideDrawer.js"
import { useFoldedList } from "./useFoldedList.js"

interface ProjectsDrawerProps {
  lines: readonly ProjectLine[]
  // The place in the top bar for the button; null until it is mounted.
  slot: HTMLElement | null
  tile: (line: ProjectLine) => ReactNode
  onOpenSpace: (workspaceId: string) => void
  onAdd: () => void
}

// Phones: the projects behind a button in the top bar, in the same drawer as the list of spaces (phoneLayout.css).
export function ProjectsDrawer({ lines, slot, tile, onOpenSpace, onAdd }: ProjectsDrawerProps) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const close = (): void => {
    setOpen(false)
    button.current?.focus()
  }
  const { listColumn, onListKey } = useFoldedList(open, close, () => undefined)
  useSwipeShut(open, close)
  if (lines.length === 0) return null
  const waiting = lines.filter((line) => line.tone === "needs").length
  return (
    <>
      {slot !== null &&
        createPortal(
          <button ref={button} type="button" className="projects-button" aria-expanded={open} aria-label={waiting === 0 ? "Projects" : `Projects, ${waiting} need${waiting === 1 ? "s" : ""} you`} onClick={() => setOpen(!open)}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
              <path d="M3 5.5h14M3 10h14M3 14.5h9" />
            </svg>
            Projects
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
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  // Handled here, so the app-wide Esc does not also act.
                  event.preventDefault()
                  close()
                } else onListKey(event)
              }}
            >
              <h2 className="side-heading">Projects</h2>
              <ul>
                {lines.map((line) => (
                  <li key={line.id}>
                    <button type="button" className="nav-item" onClick={() => onOpenSpace(line.id)}>
                      {tile(line)}
                      <span className="projects-name">{line.name}</span>
                      <span className={`projects-state${line.tone === "needs" ? " needs" : ""}`}>{line.state}</span>
                      <span className={`lead-st ${line.tone}`} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="link"
                onClick={() => {
                  setOpen(false)
                  onAdd()
                }}
              >
                + Add a project
              </button>
            </div>
            <div className="list-backdrop" aria-hidden="true" onClick={close} />
          </>,
          // Over the top bar too, like the list of spaces.
          slot?.closest(".app") ?? document.body,
        )}
    </>
  )
}

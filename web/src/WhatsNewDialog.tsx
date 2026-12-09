import { useEffect, useState } from "react"
import { inlinePieces, type ChangelogSection } from "../../src/shared/changelog.js"
import { apiFetch } from "./apiFetch.js"
import { CheckForUpdates } from "./CheckForUpdates.js"
import { Dialog } from "./Dialog.js"

async function fetchChangelog(): Promise<ChangelogSection[]> {
  try {
    const response = await apiFetch("/api/changelog", { cache: "no-store" })
    if (!response.ok) return []
    const body: unknown = await response.json()
    const sections = typeof body === "object" && body !== null && "sections" in body ? body.sections : null
    return Array.isArray(sections) ? sections.filter(isSection) : []
  } catch {
    return []
  }
}

function isSection(value: unknown): value is ChangelogSection {
  return typeof value === "object" && value !== null && "title" in value && typeof value.title === "string" && "groups" in value && Array.isArray(value.groups)
}

// Built from parsed pieces only: React escapes text, links are http(s) (checked in the parser).
function Line({ text }: { text: string }) {
  return (
    <li>
      {inlinePieces(text).map((piece, index) => {
        if (piece.code) return <code key={index}>{piece.text}</code>
        if (piece.href !== undefined)
          return (
            <a key={index} href={piece.href} target="_blank" rel="noopener noreferrer">
              {piece.text}
            </a>
          )
        return piece.bold ? <strong key={index}>{piece.text}</strong> : piece.text
      })}
    </li>
  )
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

// "2026-12-02" -> "2 Dec 2026"; anything else is shown as is.
export function prettyDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined
  return match && month ? `${Number(match[3])} ${month} ${match[1]}` : date
}

function groupClass(title: string): string {
  const key = title.toLowerCase()
  return ["new", "changed", "fixed", "removed", "security"].includes(key) ? ` wn-${key}` : ""
}

export function WhatsNewDialog({ onClose, onChecked }: { onClose: () => void; onChecked: () => void }) {
  const [sections, setSections] = useState<ChangelogSection[] | null>(null)
  useEffect(() => {
    let live = true
    void fetchChangelog().then((found) => {
      if (live) setSections(found)
    })
    return () => {
      live = false
    }
  }, [])

  return (
    <Dialog label="What's new" size="wide" onClose={onClose}>
      <header className="dialog-head">
        <div>
          <h2>What's new</h2>
          <p className="muted small">I've got your six.</p>
        </div>
        <button type="button" className="btn" onClick={onClose} autoFocus>
          Close
        </button>
      </header>
      <p>
        <CheckForUpdates onChecked={onChecked} />
      </p>
      <div className="guide whats-new" tabIndex={0} role="region" aria-label="Changes by version">
        {sections === null ? (
          <p className="muted">Loading…</p>
        ) : sections.length === 0 ? (
          <p className="muted">No changes listed yet.</p>
        ) : (
          sections.filter((section) => section.groups.length > 0).map((section) => (
            <section key={section.title}>
              <h3>
                {section.title}
                {section.date !== null && <span className="wn-date">{prettyDate(section.date)}</span>}
              </h3>
              {section.groups.map((group) => (
                <div key={group.title} className={`wn-group${groupClass(group.title)}`}>
                  <h4>{group.title}</h4>
                  <ul>
                    {group.lines.map((line, index) => (
                      <Line key={index} text={line} />
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          ))
        )}
      </div>
    </Dialog>
  )
}

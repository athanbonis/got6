import { useEffect, useState } from "react"
import type { DoneEntry } from "../../src/shared/leadDone.js"
import { doneLineText, doneSpace } from "./leadDesk.js"
import { fetchDone } from "./leadDeskApi.js"

const REFRESH_MS = 15_000

// "Done by the lead": the newest 20 things it did, each opening its space. Read while open.
export function DoneFeed({ onOpenSpace }: { onOpenSpace: (workspaceId: string) => void }) {
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<DoneEntry[]>([])
  useEffect(() => {
    if (!open) return
    let live = true
    const load = async (): Promise<void> => {
      const result = await fetchDone()
      if (live && result.ok) setEntries(result.entries)
    }
    void load()
    const timer = window.setInterval(() => void load(), REFRESH_MS)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [open])
  return (
    <details className="decisions-closed done-feed" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="small">Done by the lead</summary>
      {entries.length === 0 ? (
        <p className="muted small pad">Nothing yet.</p>
      ) : (
        <ul className="done-list small">
          {entries.map((entry, index) => {
            const space = doneSpace(entry)
            const text = doneLineText(entry)
            return (
              <li key={`${entry.at}-${index}`} title={entry.undo === undefined ? entry.tool : `${entry.tool} · undo: ${entry.undo}`}>
                {space === null ? (
                  text
                ) : (
                  <button type="button" className="link small" onClick={() => onOpenSpace(space)}>
                    {text}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </details>
  )
}

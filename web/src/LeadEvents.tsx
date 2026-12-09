import { useEffect, useState } from "react"
import type { DoneEntry } from "../../src/shared/leadDone.js"
import { eventIcon, linkInLine } from "./leadChat.js"
import { fetchDone } from "./leadDeskApi.js"
import { digestLink } from "./leadHome.js"
import { LeadIcon } from "./LeadIcon.js"
import { statusLine } from "./leadStatusLine.js"
// Styles (.lead-ev) come from leadHome.css, loaded by LeadHomePane after chatBubbles.css; importing it here would reorder them.

// What the lead did, read every 15 s while shown.
export function useDone(): DoneEntry[] {
  const [entries, setEntries] = useState<DoneEntry[]>([])
  useEffect(() => {
    let live = true
    const load = async (): Promise<void> => {
      const result = await fetchDone()
      if (live && result.ok) setEntries(result.entries)
    }
    void load()
    const timer = window.setInterval(() => void load(), 15_000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [])
  return entries
}

export function clock(at: string): string {
  return new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
}

// One muted line for something the lead did: icon, what, a link, the time.
export function EventRow({ entry, onOpenAgent, onOpenSpace, time = true }: { entry: DoneEntry; onOpenAgent: (paneId: string) => void; onOpenSpace: (workspaceId: string) => void; time?: boolean }) {
  const link = digestLink(entry)
  const icon = eventIcon(entry)
  // Routine status reads from a few fixed phrasings; the full summary stays on hover.
  const phrased = statusLine(entry, link?.label ?? null)
  const text = phrased ?? entry.summary
  const inline = link === null ? null : linkInLine(text, link.label)
  const title = [phrased === null ? null : entry.summary, entry.undo === undefined ? null : `Undo: ${entry.undo}`].filter((part) => part !== null).join("\n")
  const button =
    link === null ? null : (
      <button type="button" className="link lead-ev-link" onClick={() => (link.paneId !== null ? onOpenAgent(link.paneId) : link.workspaceId !== null && onOpenSpace(link.workspaceId))}>
        {link.label}
      </button>
    )
  return (
    <div className="lead-ev" title={title === "" ? undefined : title}>
      <LeadIcon name={icon} className={icon === "pr" || icon === "check" ? "lead-ok" : undefined} />
      <span className="lead-ev-text">
        {inline === null ? (
          <>
            {text} {button}
          </>
        ) : (
          <>
            {inline.before}
            {button}
            {inline.after}
          </>
        )}
      </span>
      {time && (
        <time className="lead-ev-time" dateTime={entry.at}>
          {clock(entry.at)}
        </time>
      )}
    </div>
  )
}

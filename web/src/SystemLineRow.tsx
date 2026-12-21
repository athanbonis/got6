import { useState } from "react"
import { formatTime } from "./format.js"

// A follow-up or scheduled job Got6 sent the lead: one dim line; a tap unfolds what the lead got, whole.
export function SystemLineRow({ id, line, full, at }: { id?: string; line: string; full: string; at: string }) {
  const [open, setOpen] = useState(false)
  return (
    <li id={id} className={`quiet-line${open ? " open" : ""}`}>
      <button type="button" className="quiet-open" aria-expanded={open} title={open ? undefined : line} onClick={() => setOpen(!open)}>
        <span className={open ? "quiet-entry quiet-full" : "quiet-text"}>{open ? full : line}</span>
        <time className="note-time" dateTime={at}>
          {formatTime(at)}
        </time>
      </button>
    </li>
  )
}

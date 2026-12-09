import { useId, useState } from "react"
import { pasteLabel } from "./pastedText.js"

// A long paste, folded; opens to show the full text. In the message box it can also be removed.
export function PasteChip({ text, onRemove }: { text: string; onRemove?: () => void }) {
  const [open, setOpen] = useState(false)
  const viewId = useId()
  const label = pasteLabel(text)
  return (
    <div className="paste-chip">
      <div className="paste-chip-head small">
        <button type="button" className="paste-chip-toggle" aria-expanded={open} aria-controls={open ? viewId : undefined} title={open ? "Hide the pasted text" : "Show the pasted text"} onClick={() => setOpen(!open)}>
          <span aria-hidden="true">{open ? "▾" : "▸"}</span> {label}
        </button>
        {onRemove !== undefined && (
          <button type="button" className="icon-btn paste-chip-remove" aria-label={`Remove ${label}`} title="Remove" onClick={onRemove}>
            ×
          </button>
        )}
      </div>
      {open && (
        <pre id={viewId} className="paste-view">
          {text}
        </pre>
      )}
    </div>
  )
}

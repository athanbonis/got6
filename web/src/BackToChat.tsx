import { useContext, useEffect } from "react"
import { BackDotContext } from "./PhoneSpace.js"
import { escGoesBack } from "./escGoesBack.js"

// Top-left of any full-page view opened from Lead (graph, Settings, Progress): a clear way back, and Esc does the same.
export function BackToChat({ onBack, label = "Back to chat" }: { onBack: () => void; label?: string }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!escGoesBack(event, event.target instanceof HTMLElement ? event.target : null)) return
      event.preventDefault()
      onBack()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onBack])
  const dot = useContext(BackDotContext)
  return (
    <button type="button" className="btn small back-to-chat" onClick={onBack} title={`${label} (Esc)`} aria-label={dot === null ? undefined : `${label}, ${dot.label}`}>
      {dot !== null && <span className={`tab-dot${dot.needs ? " needs" : ""}`} aria-hidden="true" />}
      <span aria-hidden="true">←</span> <span className="back-label">{label}</span>
    </button>
  )
}

import { createContext, useContext } from "react"

export interface LeadPause {
  // "Pause Got6" or "Resume Got6"; null while no lead runs.
  label: string | null
  state: string
  error: string | null
  onToggle: () => void
}

// Given by the app; the desk space's Settings tab reads it.
export const LeadPauseContext = createContext<LeadPause | null>(null)

// On the desk space's Settings tab: what the lead is doing, and Pause / Resume.
export function LeadPauseSection({ disabled }: { disabled: boolean }) {
  const pause = useContext(LeadPauseContext)
  if (pause === null) return null
  return (
    <section className="worktree-files">
      <h3 className="space-panel-title">Lead</h3>
      <p className="muted small">{pause.state}</p>
      {pause.label !== null && (
        <div className="space-panel-actions">
          <button type="button" className="btn" disabled={disabled} onClick={pause.onToggle}>
            {pause.label}
          </button>
        </div>
      )}
      {pause.error !== null && (
        <p className="inline-error" role="alert">
          {pause.error}
        </p>
      )}
    </section>
  )
}

import { createContext, useContext } from "react"

export interface LeadPause {
  // "Pause Got6" or "Resume Got6"; null while no lead runs.
  label: string | null
  paused: boolean
  state: string
  error: string | null
  onToggle: () => void
}

// Given by the app; Settings › Lead and the desk space's Settings tab read it.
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

// Settings › Lead: one switch, on while the lead is paused. Shown only while a lead runs.
export function LeadPauseRow() {
  const pause = useContext(LeadPauseContext)
  if (pause === null || pause.label === null) return null
  return (
    <div className="row" id="settings-row-leadPause">
      <div>
        <span className="name">Paused</span>
      </div>
      <div className="ctl">
        <button type="button" className="sw" role="switch" aria-checked={pause.paused} aria-label={pause.label} onClick={pause.onToggle} />
      </div>
      <div className="desc" role="status">
        {pause.error ?? pause.state}
      </div>
    </div>
  )
}

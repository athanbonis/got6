import type { ReactNode } from "react"
import "./advancedSettings.css"

// A closed "Advanced" for settings few people need. note: what is changed or locked inside, so nothing hides while it is closed.
export function AdvancedSettings({ what, note = null, children }: { what: string; note?: string | null; children: ReactNode }) {
  return (
    <details className="settings-advanced">
      <summary>
        Advanced: {what}
        {note !== null && <span className="advanced-note">{note}</span>}
      </summary>
      {children}
    </details>
  )
}

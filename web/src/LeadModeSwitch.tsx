import { useEffect, useState } from "react"
import type { SettingsView } from "../../src/shared/got6Settings.js"
import { LEAD_MODE_BUTTONS, leadModeNow, type LeadModeChoice } from "./leadModeChoice.js"
import { fetchSettings, saveSetting } from "./settingsApi.js"
import { onSettingsView } from "./settingsFeed.js"

// Ask / Auto for the lead, in its own chat. The same setting as Settings; the running lead takes it from its next turn.
export function LeadModeSwitch() {
  const [view, setView] = useState<SettingsView | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const stop = onSettingsView(setView)
    void fetchSettings()
    return stop
  }, [])
  const now = leadModeNow(view)
  if (now === null) return null
  const pick = async (mode: LeadModeChoice): Promise<void> => {
    if (busy || mode === now.mode) return
    setBusy(true)
    setFailed(false)
    const result = await saveSetting("leadPermissionMode", mode)
    setBusy(false)
    if (!result.ok) setFailed(true)
  }
  return (
    <span className="lead-mode" role="group" aria-label="Lead permission mode">
      {LEAD_MODE_BUTTONS.map((button) => (
        <button key={button.mode} type="button" className="lead-mode-btn small" aria-pressed={now.mode === button.mode} title={now.locked ?? button.title} disabled={now.locked !== null || busy} onClick={() => void pick(button.mode)}>
          {button.label}
        </button>
      ))}
      {failed && (
        <span className="inline-error small" role="alert">
          Not switched.
        </span>
      )}
    </span>
  )
}

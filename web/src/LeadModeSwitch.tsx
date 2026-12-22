import { useEffect, useState } from "react"
import type { SettingsView } from "../../src/shared/got6Settings.js"
import { LEAD_MODE_BUTTONS, leadModeNow, type LeadModeChoice } from "./leadModeChoice.js"
import { fetchSettings, saveSetting } from "./settingsApi.js"
import { onSettingsView } from "./settingsFeed.js"

// The lead's own mode (Settings, Lead): the same setting everywhere; the running lead takes it from its next turn.
export function useLeadMode() {
  const [view, setView] = useState<SettingsView | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const stop = onSettingsView(setView)
    void fetchSettings()
    return stop
  }, [])
  const now = leadModeNow(view)
  const pick = async (mode: LeadModeChoice): Promise<void> => {
    if (now === null || busy || mode === now.mode) return
    setBusy(true)
    setFailed(false)
    const result = await saveSetting("leadPermissionMode", mode)
    setBusy(false)
    if (!result.ok) setFailed(true)
  }
  return { now, busy, failed, pick }
}

// Ask / Auto for the lead, at the top of the preset sheet. It is one live setting, not saved per preset.
export function LeadModeRow() {
  const { now, busy, failed, pick } = useLeadMode()
  if (now === null) return null
  const what = LEAD_MODE_BUTTONS.find((button) => button.mode === now.mode)?.title
  return (
    <div className="ps-mode">
      <div className="mp-chips" role="group" aria-label="Lead permission mode">
        {LEAD_MODE_BUTTONS.map((button) => (
          <button key={button.mode} type="button" className={`mp-chip${now.mode === button.mode ? " on" : ""}`} aria-pressed={now.mode === button.mode} title={now.locked ?? button.title} disabled={now.locked !== null || busy} onClick={() => void pick(button.mode)}>
            <span>{button.label}</span>
          </button>
        ))}
      </div>
      <p className="muted small">{now.locked ?? what}</p>
      {failed && (
        <span className="inline-error small" role="alert">
          Not switched.
        </span>
      )}
    </div>
  )
}

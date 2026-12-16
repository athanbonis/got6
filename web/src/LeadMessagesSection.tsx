import { useCallback, useEffect, useId, useState } from "react"
import { leadDeskErrorText, LEAD_MESSAGES_LABEL, LEAD_MESSAGES_NOTE } from "./leadDesk.js"
import { fetchLeadMessages, saveLeadMessages } from "./leadDeskApi.js"
import { useReportChanged } from "./advancedChanges.js"

// The space's "Let the lead message agents here" switch, next to Permissions. Off: Auto-mode agents here are read only to the lead.
export function LeadMessagesSection({ spaceId, disabled }: { spaceId: string; disabled: boolean }) {
  const id = useId()
  const [on, setOn] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const result = await fetchLeadMessages(spaceId)
    setOn(result.ok ? result.on : null)
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])
  useReportChanged("leadMessages", on === false)

  if (on === null) return null

  const toggle = async (next: boolean): Promise<void> => {
    if (saving) return
    setSaving(true)
    setError(null)
    const result = await saveLeadMessages(spaceId, next)
    setSaving(false)
    if (!result.ok) return setError(leadDeskErrorText(result.error))
    await load()
  }

  return (
    <fieldset className="worktree-files" disabled={disabled || saving} aria-describedby={error !== null ? `${id}-error` : undefined}>
      <legend className="space-panel-title">Lead desk</legend>
      <label className="small">
        <input type="checkbox" checked={on} onChange={(event) => void toggle(event.target.checked)} /> {LEAD_MESSAGES_LABEL}
      </label>
      <p className="muted small">{LEAD_MESSAGES_NOTE}</p>
      {error !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

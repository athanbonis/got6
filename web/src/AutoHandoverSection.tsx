import { useCallback, useEffect, useId, useState } from "react"
import { fetchAutoHandover, saveAutoHandover } from "./agentApi.js"
import { AUTO_HANDOVER_LABEL, AUTO_HANDOVER_NOTE } from "./handover.js"
import { useReportChanged } from "./advancedChanges.js"

// The space's "Hand over at 85%" switch: on by default.
// onSaved refreshes the app's state, so context hovers name the new limit.
export function AutoHandoverSection({ spaceId, disabled, onSaved }: { spaceId: string; disabled: boolean; onSaved?: () => Promise<void> }) {
  const id = useId()
  const [on, setOn] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setOn(await fetchAutoHandover(spaceId))
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])
  useReportChanged("autoHandover", on === false)

  if (on === null) return null

  const toggle = async (next: boolean): Promise<void> => {
    if (saving) return
    setSaving(true)
    setError(null)
    const saved = await saveAutoHandover(spaceId, next)
    setSaving(false)
    if (!saved) return setError("Could not save. Try again.")
    await load()
    await onSaved?.()
  }

  return (
    <fieldset className="worktree-files" disabled={disabled || saving} aria-describedby={error !== null ? `${id}-error` : undefined}>
      <legend className="space-panel-title">Fresh sessions</legend>
      <label className="small">
        <input type="checkbox" checked={on} onChange={(event) => void toggle(event.target.checked)} /> {AUTO_HANDOVER_LABEL}
      </label>
      <p className="muted small">{AUTO_HANDOVER_NOTE}</p>
      {error !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

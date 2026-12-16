import { useState } from "react"
import { useReportChanged } from "./advancedChanges.js"
import { clearSpaceLimits } from "./api.js"
import { setupSaveText } from "./worktreeSetup.js"

interface SpaceLimitsSectionProps {
  spaceId: string
  // Who left the limits, such as "<extension> <action>"; nothing shows without it.
  limitedBy: string | undefined
  disabled: boolean
  onSaved: () => Promise<void>
}

// Start limits an integration left here, which every new or resumed agent gets; the owner may clear them.
export function SpaceLimitsSection({ spaceId, limitedBy, disabled, onSaved }: SpaceLimitsSectionProps) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useReportChanged("spaceLimits", limitedBy !== undefined)
  if (limitedBy === undefined) return null

  const clear = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    setError(null)
    const result = await clearSpaceLimits(spaceId)
    setSaving(false)
    if (!result.ok) {
      setError(setupSaveText(result.error))
      return
    }
    await onSaved()
  }

  return (
    <div className="worktree-files">
      <p className="small">Started by {limitedBy}: limited tools.</p>
      <p className="muted small">Every agent started or resumed here gets the same limits.</p>
      <button type="button" className="btn small" disabled={disabled || saving} onClick={() => void clear()}>
        {saving ? "Clearing…" : "Clear limits"}
      </button>
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

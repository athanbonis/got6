import { useCallback, useEffect, useId, useState } from "react"
import type { PermissionMode, PermissionModeView } from "../../src/shared/permissionMode.js"
import { fetchPermissionMode, savePermissionMode } from "./api.js"
import { PERMISSION_MODE_OPTIONS } from "./permissionMode.js"
import { setupSaveText } from "./worktreeSetup.js"

interface PermissionModeSectionProps {
  spaceId: string
  disabled: boolean
}

// How freely this space's agents act before asking.
export function PermissionModeSection({ spaceId, disabled }: PermissionModeSectionProps) {
  const id = useId()
  const [view, setView] = useState<PermissionModeView | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setView(await fetchPermissionMode(spaceId))
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])

  if (view === null) return null

  const choose = async (mode: PermissionMode): Promise<void> => {
    if (saving || mode === view.mode) return
    setSaving(true)
    setError(null)
    const result = await savePermissionMode(spaceId, mode)
    setSaving(false)
    if (!result.ok) {
      setError(setupSaveText(result.error))
      return
    }
    await load()
  }

  return (
    <fieldset className="worktree-files" disabled={disabled || saving} aria-describedby={error !== null ? `${id}-error` : undefined}>
      <legend className="space-panel-title">Permissions</legend>
      {PERMISSION_MODE_OPTIONS.map((option) => (
        <label key={option.mode} className="small">
          <input type="radio" name={`${id}-mode`} value={option.mode} checked={view.mode === option.mode} onChange={() => void choose(option.mode)} /> {option.label}
        </label>
      ))}
      <p className="muted small">Claude and Codex agents switch from their next turn; others when they next start.</p>
      {error !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

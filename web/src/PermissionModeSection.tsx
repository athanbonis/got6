import { useCallback, useEffect, useId, useState } from "react"
import type { PermissionMode, PermissionModeView } from "../../src/shared/permissionMode.js"
import { fetchAllowRules, fetchPermissionMode, removeAllowRule, savePermissionMode } from "./api.js"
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
  const [rules, setRules] = useState<string[]>([])

  const load = useCallback(async () => {
    const [mode, saved] = await Promise.all([fetchPermissionMode(spaceId), fetchAllowRules(spaceId)])
    setView(mode)
    setRules(saved ?? [])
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

  const remove = async (rule: string): Promise<void> => {
    if (saving) return
    setSaving(true)
    setError(null)
    const ok = await removeAllowRule(spaceId, rule)
    setSaving(false)
    if (!ok) setError("Could not remove it. Try again.")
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
      {rules.length > 0 && (
        <>
          <p className="small">Don't ask again (Claude):</p>
          <ul className="allow-rules">
            {rules.map((rule) => (
              <li key={rule} className="small">
                <code>{rule}</code>{" "}
                <button type="button" className="reset" onClick={() => void remove(rule)} aria-label={`Remove ${rule}`}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {error !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

import { useCallback, useEffect, useId, useState } from "react"
import { startInMainNote, type StartInMainView } from "../../src/shared/startInMain.js"
import { fetchStartInMain, saveStartInMain } from "./api.js"
import { setupSaveText } from "./worktreeSetup.js"
import { useReportChanged } from "./advancedChanges.js"

interface StartInMainSectionProps {
  spaceId: string
  disabled: boolean
}

// New agents start in the repo's main checkout and make their worktree before their first edit.
export function StartInMainSection({ spaceId, disabled }: StartInMainSectionProps) {
  const id = useId()
  const [view, setView] = useState<StartInMainView | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setView(await fetchStartInMain(spaceId))
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])
  useReportChanged("startInMain", view?.on === true)

  if (view === null) return null

  const toggle = async (on: boolean): Promise<void> => {
    if (saving) return
    setSaving(true)
    setError(null)
    const result = await saveStartInMain(spaceId, on)
    setSaving(false)
    if (!result.ok) {
      setError(setupSaveText(result.error))
      return
    }
    await load()
  }

  return (
    <fieldset className="worktree-files" disabled={disabled || saving} aria-describedby={error !== null ? `${id}-error` : undefined}>
      <legend className="space-panel-title">Where agents start</legend>
      <label className="small">
        <input type="checkbox" checked={view.on} onChange={(event) => void toggle(event.target.checked)} /> Start in main checkout
      </label>
      <p className="muted small">New agents read in the main checkout and make their worktree before their first edit.</p>
      {startInMainNote(view) !== null && <p className="muted small">{startInMainNote(view)}</p>}
      {error !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

import { useCallback, useEffect, useId, useState } from "react"
import { useReportChanged } from "./advancedChanges.js"
import { loadPresets, setProjectPreset, type PresetsView } from "./presetApi.js"
import { movedText } from "./presetText.js"

const SAME = ""

// A project's own preset, or the one the whole of Got6 is on. A change moves this project's agents once idle.
export function ProjectPresetSection({ spaceId, disabled }: { spaceId: string; disabled: boolean }) {
  const id = useId()
  const [view, setView] = useState<PresetsView | null>(null)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const load = useCallback(async () => setView(await loadPresets()), [])
  useEffect(() => {
    void load()
  }, [load])
  const own = view?.projects[spaceId] ?? null
  useReportChanged("preset", own !== null)
  if (view === null) return null
  const active = view.presets.find((one) => one.id === view.active)?.name ?? "Got6's"
  const change = async (value: string): Promise<void> => {
    if (saving) return
    setSaving(true)
    setStatus(null)
    const result = await setProjectPreset(spaceId, value === SAME ? null : value)
    setSaving(false)
    if (!result.ok) return setStatus("Not saved. Try again.")
    await load()
    setStatus(movedText(value === SAME ? active : (view.presets.find((one) => one.id === value)?.name ?? "The preset"), result.moved))
  }
  return (
    <fieldset className="worktree-files" disabled={disabled || saving}>
      <legend className="space-panel-title">Preset</legend>
      <p className="muted small" id={`${id}-what`}>
        Where each role runs here, its model and effort. Agents move once idle; nothing is cut off mid-turn.
      </p>
      <select className="field" aria-label="Preset for this project" aria-describedby={`${id}-what`} value={own ?? SAME} onChange={(event) => void change(event.target.value)}>
        <option value={SAME}>Same as Got6 ({active})</option>
        {view.presets.map((one) => (
          <option key={one.id} value={one.id}>
            {one.name}
          </option>
        ))}
      </select>
      {status !== null && (
        <p className="small" role="status">
          {status}
        </p>
      )}
    </fieldset>
  )
}

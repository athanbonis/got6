import { useCallback, useEffect, useId, useState } from "react"
import type { Role } from "../../src/shared/roleModels.js"
import { useReportChanged } from "./advancedChanges.js"
import { nextChoice, roleRows, type RoleView } from "./roleModelRows.js"
import { fetchRoleModels, saveRoleModel } from "./roleModelsApi.js"

const DEFAULT_LABEL = "Default"

// One compact row per role: a model and an effort, Default first. New agents in that role use it; running ones keep theirs.
export function RoleModelsSection({ spaceId, disabled }: { spaceId: string; disabled: boolean }) {
  const id = useId()
  const [view, setView] = useState<RoleView | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setView(await fetchRoleModels(spaceId))
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])
  useReportChanged("roleModels", view !== null && view.roles.some((role) => role.model !== null || role.effort !== null))

  if (view === null || view.kinds.length === 0) return null
  const rows = roleRows(view)

  const change = async (role: Role, pick: { model: string } | { effort: string }): Promise<void> => {
    if (saving) return
    setSaving(true)
    setError(null)
    const saved = await saveRoleModel(spaceId, role, nextChoice(view, role, pick))
    setSaving(false)
    if (!saved) return setError("Could not save. Try again.")
    await load()
  }

  return (
    <fieldset className="worktree-files role-models" disabled={disabled || saving} aria-describedby={error !== null ? `${id}-error` : undefined}>
      <legend className="space-panel-title">Models by role</legend>
      <p className="muted small">New agents in a role use its model. Default is the agent kind&apos;s own.</p>
      {rows.map((row) => (
        <div className="role-model-row" key={row.role}>
          <span className="small role-model-name" id={`${id}-${row.role}`}>
            {row.label}
          </span>
          <select className="field" aria-labelledby={`${id}-${row.role}`} aria-label={`${row.label} model`} value={row.model} onChange={(event) => void change(row.role, { model: event.target.value })}>
            <option value="">{DEFAULT_LABEL}</option>
            {row.modelGroups.length === 1
              ? row.modelGroups[0]?.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))
              : row.modelGroups.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
          </select>
          <select className="field" aria-label={`${row.label} effort`} value={row.effort} onChange={(event) => void change(row.role, { effort: event.target.value })}>
            <option value="">{DEFAULT_LABEL}</option>
            {row.effortOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      ))}
      {error !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

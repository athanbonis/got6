import { useCallback, useEffect, useId, useState } from "react"
import { fetchGuidance, guidanceKindName, guidanceSourceText, saveWorkflowPack, WORKFLOW_PACK_LABEL, WORKFLOW_PACK_NOTE, type GuidanceView } from "./workflowPackApi.js"
import { useReportChanged } from "./advancedChanges.js"

// The space's workflow pack switch and a read-only "What Got6 adds for agents", collapsed.
export function WorkflowPackSection({ spaceId, disabled }: { spaceId: string; disabled: boolean }) {
  const id = useId()
  const [view, setView] = useState<GuidanceView | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setView(await fetchGuidance(spaceId))
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])
  useReportChanged("workflowPack", view?.source === "set")

  if (view === null) return null

  const toggle = async (next: boolean): Promise<void> => {
    if (saving) return
    setSaving(true)
    setError(null)
    const saved = await saveWorkflowPack(spaceId, next)
    setSaving(false)
    if (!saved) return setError("Could not save. Try again.")
    await load()
  }

  const source = guidanceSourceText(view.source)
  return (
    <fieldset className="worktree-files" disabled={disabled || saving} aria-describedby={error !== null ? `${id}-error` : undefined}>
      <legend className="space-panel-title">{WORKFLOW_PACK_LABEL}</legend>
      <label className="small">
        <input type="checkbox" checked={view.pack} onChange={(event) => void toggle(event.target.checked)} /> Use the workflow pack here
      </label>
      <p className="muted small">
        {WORKFLOW_PACK_NOTE}
        {source === null ? "" : ` ${source}`}
      </p>
      <details className="small">
        <summary>What Got6 adds for agents</summary>
        <p className="muted">Only Got6's part. Agents also read the repo's own instruction files (such as CLAUDE.md or AGENTS.md) and their own settings.</p>
        {view.perEngine.map((entry) => (
          <div key={entry.kind}>
            <p className="muted">
              {guidanceKindName(entry.kind)}
              {entry.delivered ? "" : ": not delivered (no way to pass it yet)"}
            </p>
            {entry.delivered && <p>{entry.text}</p>}
          </div>
        ))}
        <p className="muted">The lead is told none of this.</p>
      </details>
      {error !== null && (
        <p className="inline-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

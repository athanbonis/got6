import { useCallback, useEffect, useId, useState, type FormEvent } from "react"
import { fetchSpendLimit, saveSpendLimit, type SpendLimitView } from "./agentApi.js"
import { parseSpendDraft, spendDraftOf, spendPlaceholder } from "./spendOverrideField.js"
import { useReportChanged } from "./advancedChanges.js"

// The space's own daily token limit for the spending warning, in thousands. Empty uses the global one.
export function SpendLimitSection({ spaceId, disabled }: { spaceId: string; disabled: boolean }) {
  const id = useId()
  const [view, setView] = useState<SpendLimitView | null>(null)
  const [draft, setDraft] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const next = await fetchSpendLimit(spaceId)
    setView(next)
    if (next !== null) setDraft(spendDraftOf(next.tokens))
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])
  useReportChanged("spendLimit", view !== null && view.tokens !== null)

  if (view === null) return null

  const parsed = parseSpendDraft(draft)
  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving || !parsed.ok) return
    setSaving(true)
    setError(null)
    const saved = await saveSpendLimit(spaceId, parsed.tokens)
    setSaving(false)
    if (!saved) return setError("Could not save. Try again.")
    await load()
  }
  const problem = parsed.ok ? null : "Use a number above 0, or leave it empty."
  const shown = problem ?? error

  return (
    <form onSubmit={(event) => void save(event)}>
      <fieldset className="worktree-files" disabled={disabled || saving} aria-describedby={shown !== null ? `${id}-error` : undefined}>
        <legend className="space-panel-title">Spending</legend>
        <label className="small" htmlFor={`${id}-field`}>
          Daily token budget for this project (thousands)
        </label>
        <input id={`${id}-field`} inputMode="decimal" value={draft} placeholder={spendPlaceholder(view.global)} aria-invalid={problem !== null} onChange={(event) => setDraft(event.target.value)} />
        <p className="muted small">For the spending warning; empty uses the budget in Settings.</p>
        {shown !== null && (
          <p className="inline-error" id={`${id}-error`} role="alert">
            {shown}
          </p>
        )}
        <button type="submit" className="btn" disabled={!parsed.ok || draft === spendDraftOf(view.tokens)}>
          {saving ? "Saving…" : "Save"}
        </button>
      </fieldset>
    </form>
  )
}

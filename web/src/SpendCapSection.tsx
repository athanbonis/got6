import { useCallback, useEffect, useId, useState, type FormEvent } from "react"
import { fetchSpendCap, saveSpendCap, type SpendCapView } from "./agentApi.js"
import { parseSpendDraft, spendDraftOf } from "./spendOverrideField.js"
import { useReportChanged } from "./advancedChanges.js"

// The space's daily token caps, in thousands. An agent at one is paused until the owner answers its card. Empty is off.
export function SpendCapSection({ spaceId, disabled }: { spaceId: string; disabled: boolean }) {
  const id = useId()
  const [view, setView] = useState<SpendCapView | null>(null)
  const [agent, setAgent] = useState("")
  const [space, setSpace] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const next = await fetchSpendCap(spaceId)
    setView(next)
    if (next !== null) {
      setAgent(spendDraftOf(next.agent))
      setSpace(spendDraftOf(next.space))
    }
  }, [spaceId])

  useEffect(() => {
    void load()
  }, [load])
  useReportChanged("spendCap", view !== null && (view.agent !== null || view.space !== null))

  if (view === null) return null

  const parsedAgent = parseSpendDraft(agent)
  const parsedSpace = parseSpendDraft(space)
  const valid = parsedAgent.ok && parsedSpace.ok
  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving || !parsedAgent.ok || !parsedSpace.ok) return
    setSaving(true)
    setError(null)
    const saved = await saveSpendCap(spaceId, { agent: parsedAgent.tokens, space: parsedSpace.tokens })
    setSaving(false)
    if (!saved) return setError("Could not save. Try again.")
    await load()
  }
  const problem = valid ? null : "Use a number above 0, or leave it empty."
  const shown = problem ?? error
  const unchanged = agent === spendDraftOf(view.agent) && space === spendDraftOf(view.space)

  return (
    <form onSubmit={(event) => void save(event)}>
      <fieldset className="worktree-files" disabled={disabled || saving} aria-describedby={shown !== null ? `${id}-error` : undefined}>
        <legend className="space-panel-title">Spend cap</legend>
        <label className="small" htmlFor={`${id}-agent`}>
          Daily cap per agent (thousands of tokens)
        </label>
        <input id={`${id}-agent`} inputMode="decimal" value={agent} placeholder="Off" aria-invalid={!parsedAgent.ok} onChange={(event) => setAgent(event.target.value)} />
        <label className="small" htmlFor={`${id}-space`}>
          Daily cap for the whole project (thousands of tokens)
        </label>
        <input id={`${id}-space`} inputMode="decimal" value={space} placeholder="Off" aria-invalid={!parsedSpace.ok} onChange={(event) => setSpace(event.target.value)} />
        <p className="muted small">An agent at a cap starts no new turn; the one running finishes. You choose on the Lead page: raise, allow once or stop.</p>
        {shown !== null && (
          <p className="inline-error" id={`${id}-error`} role="alert">
            {shown}
          </p>
        )}
        <button type="submit" className="btn" disabled={!valid || unchanged}>
          {saving ? "Saving…" : "Save"}
        </button>
      </fieldset>
    </form>
  )
}

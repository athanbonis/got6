import { useCallback, useEffect, useState } from "react"
import { onDevicePage } from "./access.js"
import { fetchLeadEngine, saveLeadEngine } from "./leadEngineApi.js"
import { LEAD_ENGINE_LATER, LEAD_ENGINE_NAME, LEAD_ENGINE_NOTE, LEAD_ENGINE_READ_ONLY, leadEngineSaveText, leadRowModel, type LeadEngineBody, type LeadEngineView } from "./leadEngineRow.js"

// What runs the lead: automatic, an agent's own login, or an API provider. Read-only on a paired device (the server refuses too).
export function LeadEngineChoice({ readOnly = onDevicePage }: { readOnly?: boolean }) {
  const [view, setView] = useState<LeadEngineView | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const load = useCallback(async () => setView(await fetchLeadEngine()), [])
  useEffect(() => {
    void load()
  }, [load])
  const pick = async (body: LeadEngineBody): Promise<void> => {
    setSaving(true)
    setFailed(null)
    const result = await saveLeadEngine(body)
    if (!result.ok) setFailed(leadEngineSaveText(result.error))
    await load()
    setSaving(false)
  }
  if (view === null) return null
  const model = leadRowModel(view, readOnly)
  return (
    <div className="row lead-engine" id="settings-row-leadEngine">
      <div className="name">
        {LEAD_ENGINE_NAME}
        {readOnly && <span className="pill">{LEAD_ENGINE_READ_ONLY}</span>}
      </div>
      <div className="desc">{LEAD_ENGINE_NOTE}</div>
      <div className="modes" role="group" aria-label={LEAD_ENGINE_NAME}>
        {model.options.map((option) => (
          <button key={option.id} type="button" className="mode" aria-pressed={option.selected} disabled={option.disabled || saving} onClick={() => void pick(option.body)}>
            {option.label}
            <small className={option.bad ? "bad" : "ok"}>{option.status}</small>
          </button>
        ))}
      </div>
      {(failed ?? model.problem) !== null && (
        <p className="problem" role="alert">
          {failed ?? model.problem}
        </p>
      )}
      <p className="lead-note">{LEAD_ENGINE_LATER}</p>
    </div>
  )
}

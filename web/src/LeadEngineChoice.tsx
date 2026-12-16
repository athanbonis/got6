import { useCallback, useEffect, useState } from "react"
import { onDevicePage } from "./access.js"
import { fetchLeadEngine, saveLeadEngine } from "./leadEngineApi.js"
import { LEAD_ENGINE_LATER, LEAD_ENGINE_NAME, LEAD_ENGINE_NOTE, LEAD_ENGINE_READ_ONLY, leadEngineSaveText, leadRowModel, LEAD_ENGINE_LOAD_FAILED, leadEngineStage, type LeadEngineBody, type LeadEngineView } from "./leadEngineRow.js"

// What runs the lead: automatic, an agent's own login, or an API provider. Read-only on a paired device (the server refuses too).
export function LeadEngineChoice({ readOnly = onDevicePage, onChanged }: { readOnly?: boolean; onChanged?: () => void }) {
  const [view, setView] = useState<LeadEngineView | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  // A failed reload keeps what was shown; the first failure leaves the row with a retry.
  const load = useCallback(async () => {
    const next = await fetchLeadEngine()
    setView((was) => next ?? was)
    setTried(true)
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  const pick = async (body: LeadEngineBody): Promise<void> => {
    setSaving(true)
    setFailed(null)
    const result = await saveLeadEngine(body)
    if (!result.ok) setFailed(leadEngineSaveText(result.error))
    await load()
    onChanged?.()
    setSaving(false)
  }
  const stage = leadEngineStage(view, tried)
  if (stage === "loading") return null
  if (view === null) {
    return (
      <div className="row lead-engine" id="settings-row-leadEngine">
        <div className="name">{LEAD_ENGINE_NAME}</div>
        <p className="problem" role="alert">
          {LEAD_ENGINE_LOAD_FAILED}{" "}
          <button type="button" className="link" onClick={() => void load()}>
            Retry
          </button>
        </p>
      </div>
    )
  }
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

import { useEffect, useState } from "react"
import type { GateSlot, SlotSetting, SlotSettings } from "../../src/shared/qualityGate.js"
import { fetchGateDefaults, saveGateDefaults } from "./gateSettingsApi.js"
import { GATE_NOTE, gateSlotRows, SLOT_CHOICES, withSlotSetting } from "./gateSettingsRows.js"

// One row per quality-gate slot: company first, Got6 only, or both.
export function GateSettings() {
  const [settings, setSettings] = useState<SlotSettings | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void fetchGateDefaults().then((loaded) => {
      setSettings(loaded)
      setFailed(loaded === null)
    })
  }, [])

  const choose = async (slot: GateSlot, value: SlotSetting): Promise<void> => {
    if (settings === null || busy) return
    setBusy(true)
    const next = withSlotSetting(settings, slot, value)
    const saved = await saveGateDefaults(next)
    if (saved) setSettings(next)
    setFailed(!saved)
    setBusy(false)
  }

  if (settings === null) return failed ? <p className="inline-error small">Could not load the quality gate settings.</p> : <p className="muted">Loading…</p>
  return (
    <div className="card">
      <p className="muted small">{GATE_NOTE}</p>
      {gateSlotRows(settings).map((row) => (
        <div className="row" key={row.slot} id={`settings-row-gate-${row.slot}`}>
          <div>
            <span className="name">{row.label}</span>
          </div>
          <div className="ctl">
            <span className="seg" role="group" aria-label={row.label}>
              {SLOT_CHOICES.map((choice) => (
                <button key={choice.value} type="button" aria-pressed={row.value === choice.value} disabled={busy} onClick={() => void choose(row.slot, choice.value)}>
                  {choice.label}
                </button>
              ))}
            </span>
          </div>
        </div>
      ))}
      {failed && (
        <p className="inline-error small" role="alert">
          Could not save. Try again.
        </p>
      )}
    </div>
  )
}

import { useState } from "react"
import type { Agent, ModelOption } from "../../src/shared/types.js"
import { switchModel } from "./agentApi.js"
import { canSubmitSwitch, currentEffortId, currentModelId, modelErrorText, presetChoice, savedText, SWITCH_NOTE, switchChange, switchedLabel, type SwitchPhase, type SwitchPreset } from "./agentControls.js"
import { Dialog } from "./Dialog.js"

interface SwitchModelDialogProps {
  // As it was when the dialog opened: the name the server checks.
  agent: Agent
  options: readonly ModelOption[]
  // The kind's effort levels; none hides the choice.
  efforts?: readonly ModelOption[]
  // Chosen when it opens, as typed with /model or /effort; a value naming no choice is left out.
  preset?: SwitchPreset
  onBusy: (busy: boolean) => void
  onAsked: () => void
  onClose: () => void
}

// The radio value for the agent's own default effort.
const DEFAULT_EFFORT = ""

// Saves the model and effort; the agent switches to them from its next message. Only while it is idle.
export function SwitchModelDialog({ agent, options, efforts = [], preset, onBusy, onAsked, onClose }: SwitchModelDialogProps) {
  const [current] = useState(() => ({ model: currentModelId(agent, options), effort: currentEffortId(agent, efforts) }))
  const [model, setModel] = useState<string | null>(() => presetChoice(preset?.model, options) ?? current.model)
  const [effort, setEffort] = useState<string | null>(() => presetChoice(preset?.effort, efforts) ?? current.effort)
  const [phase, setPhase] = useState<SwitchPhase>("choose")
  const [error, setError] = useState<string | null>(null)
  const change = switchChange({ model, effort }, current)

  const close = (): void => {
    if (phase !== "sending") onClose()
  }

  const submit = async (): Promise<void> => {
    if (!canSubmitSwitch(change, phase)) return
    setPhase("sending")
    setError(null)
    onBusy(true)
    const result = await switchModel(agent.paneId, change, agent.name)
    onBusy(false)
    if (!result.ok) {
      setPhase("choose")
      setError(modelErrorText(agent.name, result.error))
      return
    }
    onAsked()
    setPhase("saved")
  }

  const title = efforts.length > 0 ? `Model and effort for ${agent.name}` : `Switch ${agent.name} to another model`
  if (phase === "saved") {
    return (
      <Dialog label={title} size="wide" onClose={close}>
        <h2 className="dialog-title">{title}</h2>
        <p role="status">{savedText(agent.name, switchedLabel(change, options, efforts))}</p>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={close} autoFocus>
            Close
          </button>
        </div>
      </Dialog>
    )
  }

  const sending = phase === "sending"
  return (
    <Dialog label={title} size="wide" onClose={close}>
      <h2 className="dialog-title">{title}</h2>
      <p>Now on: {agent.model ?? "not known yet"}{efforts.length > 0 ? `, ${agent.effort ?? "default"} effort` : ""}</p>
      {options.length > 0 && (
        <fieldset className="switch-choices" disabled={sending}>
          <legend className="small">Model</legend>
          {options.map((option) => (
            <label key={option.id} className="checkbox">
              <input type="radio" name="switch-model" value={option.id} checked={model === option.id} onChange={() => setModel(option.id)} />
              {option.label}
              {option.id === current.model && <span className="muted small"> (current)</span>}
            </label>
          ))}
        </fieldset>
      )}
      {efforts.length > 0 && (
        <fieldset className="switch-choices" disabled={sending}>
          <legend className="small">Effort</legend>
          {[{ id: DEFAULT_EFFORT, label: "Default" }, ...efforts].map((option) => {
            const id = option.id === DEFAULT_EFFORT ? null : option.id
            return (
              <label key={option.id} className="checkbox">
                <input type="radio" name="switch-effort" value={option.id} checked={effort === id} onChange={() => setEffort(id)} />
                {option.label}
                {id === current.effort && <span className="muted small"> (current)</span>}
              </label>
            )
          })}
        </fieldset>
      )}
      <p className="muted small">{SWITCH_NOTE}</p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" disabled={!canSubmitSwitch(change, phase)} onClick={() => void submit()}>
          {sending ? "Switching…" : "Switch"}
        </button>
        <button type="button" className="btn" disabled={sending} onClick={close} autoFocus>
          Cancel
        </button>
      </div>
    </Dialog>
  )
}

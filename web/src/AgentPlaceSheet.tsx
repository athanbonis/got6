import { useEffect, useState } from "react"
import type { Agent, ModelOption } from "../../src/shared/types.js"
import { samePlace, type PlacePick } from "../../src/shared/place.js"
import { presetChoice } from "./agentControls.js"
import { Dialog } from "./Dialog.js"
import { loadAgentPlace, loadPlaces, switchPlace, type AgentPlace, type PlaceView } from "./placeApi.js"
import { moveConfirmText, placeSwitchErrorText, pickStep } from "./placePick.js"
import { PlacePickerSheet } from "./PlacePickerSheet.js"

interface AgentPlaceSheetProps {
  // As it was when the sheet opened: the name the server checks.
  agent: Agent
  modelsFor: (kind: string) => readonly ModelOption[]
  effortsFor: (kind: string) => readonly ModelOption[]
  // Chosen when it opens, as typed with /model or /effort.
  preset?: { model?: string; effort?: string }
  onFix?: (place: PlaceView) => void
  onSwitched: () => void
  onClose: () => void
}

type Shown = { text: string; undo?: PlacePick } | null

// The chip's sheet for a running agent (or the lead): reads where it runs, applies a tap in the same session at once (with
// Undo), confirms a move to another place, and waits for the turn when it is mid-turn.
export function AgentPlaceSheet({ agent, modelsFor, effortsFor, preset, onFix, onSwitched, onClose }: AgentPlaceSheetProps) {
  const [places, setPlaces] = useState<PlaceView[] | null>(null)
  const [now, setNow] = useState<AgentPlace | null>(null)
  const [failed, setFailed] = useState(false)
  const [shown, setShown] = useState<Shown>(null)
  const [confirm, setConfirm] = useState<PlacePick | null>(null)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    let gone = false
    void Promise.all([loadPlaces(), loadAgentPlace(agent.paneId)]).then(([list, place]) => {
      if (gone) return
      if (list === null || place === null) return setFailed(true)
      setPlaces(list)
      setNow(place)
    })
    return () => {
      gone = true
    }
  }, [agent.paneId])

  const send = async (pick: PlacePick, undoTo: PlacePick | null): Promise<void> => {
    if (now === null || sending) return
    setSending(true)
    const result = await switchPlace(agent.paneId, agent.name, pick, now.busy)
    setSending(false)
    if (!result.ok) return setShown({ text: placeSwitchErrorText(agent.name, result) })
    onSwitched()
    const label = places?.find((place) => samePlace(place, pick))?.label ?? pick.kind
    if (result.done === "queued") return setShown({ text: `${agent.name} switches after this turn. Nothing is cut off.` })
    if (result.done === "fresh" || result.done === "resume") return onClose()
    setNow({ ...now, current: pick })
    setShown(result.done === "none" ? null : { text: `Switched from the next message, same session, on ${label}.`, ...(undoTo === null ? {} : { undo: undoTo }) })
  }

  const apply = (pick: PlacePick, tap: boolean): void => {
    if (now === null) return
    if (pickStep(now.current, pick) === "move" && !now.busy) return setConfirm(pick)
    void send(pick, tap ? now.current : null)
  }

  if (failed) {
    return (
      <Dialog label={`Where ${agent.name} runs`} size="narrow" onClose={onClose}>
        <p role="status">Got6 couldn't read where {agent.name} runs. Try again in a moment.</p>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
      </Dialog>
    )
  }
  if (places === null || now === null) return null

  const target = confirm === null ? undefined : places.find((place) => samePlace(place, confirm))
  if (confirm !== null && target !== undefined) {
    return (
      <Dialog label={`Switch ${agent.name} to ${target.label}?`} size="narrow" onClose={() => setConfirm(null)}>
        <h2 className="dialog-title">Switch {agent.name} to {target.label}?</h2>
        {moveConfirmText(agent.name, target, now.lead).map((line) => (
          <p key={line}>{line}</p>
        ))}
        {shown !== null && <p role="status">{shown.text}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={() => setConfirm(null)} disabled={sending}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={sending} autoFocus onClick={() => void send(confirm, null)}>
            Switch
          </button>
        </div>
      </Dialog>
    )
  }

  const start = now.current
  const opened = now.queued ?? start
  // A preset as typed with /model or /effort; one naming no choice is left out.
  const presetModel = presetChoice(preset?.model, modelsFor(opened.kind))
  const presetEffort = presetChoice(preset?.effort, effortsFor(opened.kind))
  const presetPick: PlacePick = { ...opened, ...(presetModel === null ? {} : { model: presetModel }), ...(presetEffort === null ? {} : { effort: presetEffort }) }
  const status =
    shown === null ? (now.queued !== null ? `${agent.name} switches after this turn.` : null) : (
      <>
        {shown.text}
        {shown.undo !== undefined && (
          <>
            {" "}
            <button type="button" className="mp-more" onClick={() => void send(shown.undo as PlacePick, null)}>
              Undo
            </button>
          </>
        )}
      </>
    )
  return (
    <PlacePickerSheet
      key={JSON.stringify(now.current)}
      mode={now.lead ? "lead" : "agent"}
      title={
        <>
          <b>{agent.name}</b> <span className="muted">runs on</span>
        </>
      }
      places={places}
      start={start}
      initial={presetPick}
      modelsFor={modelsFor}
      effortsFor={effortsFor}
      busy={now.busy}
      status={status}
      onApply={apply}
      {...(onFix ? { onFix } : {})}
      onClose={onClose}
      startLabel={now.modelLabel ?? null}
      foot={<p className="muted small mp-foot">{now.busy ? `${agent.name} is working. The switch happens when this turn ends; nothing is cut off.` : "Tap a model or effort: it switches from the next message, same session."}</p>}
    />
  )
}

import { useEffect, useState } from "react"
import type { Agent, ModelOption } from "../../src/shared/types.js"
import { samePlace, type PlacePick } from "../../src/shared/place.js"

const samePick = (a: PlacePick, b: PlacePick): boolean => samePlace(a, b) && a.model === b.model && a.effort === b.effort
import { presetChoice } from "./agentControls.js"
import { accountConfirmText, accountLabel, accountMovedText } from "./accountPick.js"
import { Dialog } from "./Dialog.js"
import { loadAgentPlace, loadPlaces, switchPlace, type AgentPlace, type PlaceView } from "./placeApi.js"
import { moveConfirmText, placeSwitchErrorText, pickStep } from "./placePick.js"
import { PlacePickerSheet } from "./PlacePickerSheet.js"
import { loadAgentPreset, type AgentPreset } from "./presetApi.js"
import { pickLine } from "./presetText.js"
import "./presets.css"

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
  // The account a confirm is for; null when it is a place move.
  const [toAccount, setToAccount] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  // The preset's pick for this agent; null when it is on it or Got6 couldn't read it.
  const [ownPick, setOwnPick] = useState<AgentPreset | null>(null)

  useEffect(() => {
    let gone = false
    void loadAgentPreset(agent.paneId).then((found) => !gone && setOwnPick(found !== null && found.own ? found : null))
    return () => {
      gone = true
    }
  }, [agent.paneId])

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

  const send = async (pick: PlacePick, undoTo: PlacePick | null, account?: string): Promise<void> => {
    if (now === null || sending) return
    setSending(true)
    const result = await switchPlace(agent.paneId, agent.name, pick, now.busy, account)
    setSending(false)
    if (!result.ok) return setShown({ text: placeSwitchErrorText(agent.name, result) })
    onSwitched()
    const view = now.accounts ?? null
    if (account !== undefined && view !== null) {
      setConfirm(null)
      setToAccount(null)
      if (result.done === "queued") {
        setNow({ ...now, queuedAccount: account })
        return setShown({ text: `${agent.name} switches to ${accountLabel(view, account)} after this turn. Nothing is cut off.` })
      }
      // The sheet stays open on the new account and says what happened.
      setNow({ ...now, current: pick, accounts: { ...view, current: account } })
      return setShown({ text: accountMovedText(accountLabel(view, view.current), accountLabel(view, account)) })
    }
    const label = places?.find((place) => samePlace(place, pick))?.label ?? pick.kind
    if (result.done === "queued") return setShown({ text: `${agent.name} switches after this turn. Nothing is cut off.` })
    if (result.done === "fresh" || result.done === "resume") return onClose()
    setNow({ ...now, current: pick })
    setShown(result.done === "none" ? null : { text: `Switched from the next message, same session, on ${label}.`, ...(undoTo === null ? {} : { undo: undoTo }) })
  }

  const apply = (pick: PlacePick, tap: boolean, account?: string): void => {
    if (now === null) return
    if (account !== undefined) {
      if (now.busy) return void send(pick, null, account)
      setToAccount(account)
      return setConfirm(pick)
    }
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

  const view = now.accounts ?? null
  if (confirm !== null && toAccount !== null && view !== null) {
    const to = accountLabel(view, toAccount)
    const who = now.lead ? "the lead" : agent.name
    const cancel = (): void => {
      setToAccount(null)
      setConfirm(null)
    }
    return (
      <Dialog label={`Switch ${who} to ${to}?`} size="narrow" onClose={cancel}>
        <h2 className="dialog-title">
          Switch {who} to {to}?
        </h2>
        {accountConfirmText(agent.name, now.lead, accountLabel(view, view.current), to).map((line) => (
          <p key={line}>{line}</p>
        ))}
        {shown !== null && <p role="status">{shown.text}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={cancel} disabled={sending}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={sending} autoFocus onClick={() => void send(confirm, null, toAccount)}>
            Switch
          </button>
        </div>
      </Dialog>
    )
  }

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
    shown === null ? (now.queued !== null ? (view !== null && now.queuedAccount != null ? `${agent.name} switches to ${accountLabel(view, now.queuedAccount)} after this turn.` : `${agent.name} switches after this turn.`) : null) : (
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
      key={JSON.stringify(now.current) + (view?.current ?? "")}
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
      accounts={view}
      foot={
        <>
          <p className="muted small mp-foot">{now.busy ? `${agent.name} is working. The switch happens when this turn ends; nothing is cut off.` : "Tap a model or effort: it switches from the next message, same session."}</p>
          {ownPick !== null && !samePick(ownPick.target, now.current) && (
            <div className="ps-ownpick">
              <span className="ps-badge">own pick</span>
              <p className="small">
                {ownPick.preset.name} would run it on {pickLine(ownPick.target, { places, modelsFor, effortsFor })}. The next preset switch moves it back.
              </p>
              <button type="button" className="mp-more" disabled={sending} onClick={() => apply(ownPick.target, false)}>
                Back to {ownPick.preset.name}
              </button>
            </div>
          )}
        </>
      }
    />
  )
}

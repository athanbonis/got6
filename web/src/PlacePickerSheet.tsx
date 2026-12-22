import { useEffect, useRef, useState, type ReactNode } from "react"
import type { AccountChoiceView } from "../../src/shared/accounts.js"
import type { ModelOption } from "../../src/shared/types.js"
import { samePlace, type PlacePick } from "../../src/shared/place.js"
import { accountLabel } from "./accountPick.js"
import { AccountRow } from "./AccountRow.js"
import { BottomSheet } from "./BottomSheet.js"
import { loadLiveModels, type LiveModel, type PlaceView } from "./placeApi.js"
import { applyText, blockedText, checkedText, LIVE_SHOWN, modelRows, pickStep, placeBadge, tapApplies, type PickerMode } from "./placePick.js"

// One sheet for where an agent runs, its model and its effort: a running agent, a new one, a project's default, the lead.
// A model or effort tap in the same place applies at once (running agents); anything else goes with the button.

export interface PlacePickerProps {
  mode: PickerMode
  title: ReactNode
  places: readonly PlaceView[]
  start: PlacePick
  // Picked when it opens, when not the start (a preset, a queued switch).
  initial?: PlacePick
  modelsFor: (kind: string) => readonly ModelOption[]
  effortsFor: (kind: string) => readonly ModelOption[]
  // Mid-turn: the button waits for the turn to end.
  busy?: boolean
  // A line under the sheet: what the last tap did, or why it failed.
  status?: ReactNode
  // Applies the pick; a tap applies it straight away (tap true) or the button does. account: another account of the
  // kind's own login, when one was picked.
  onApply: (pick: PlacePick, tap: boolean, account?: string) => void
  // The kind's own login's accounts (2 or more), for a running agent or the lead; absent or null hides the row.
  accounts?: AccountChoiceView | null
  // Sign in or set up a place that isn't ready; absent hides the button.
  onFix?: (place: PlaceView) => void
  onClose: () => void
  // Shown under the sheet's foot, for the mode.
  foot?: ReactNode
  // The start model's name, for one the kind's list doesn't have.
  startLabel?: string | null
}

function Chip({ label, on, off, missing = false, onClick }: { label: string; on: boolean; off?: string | null; missing?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`mp-chip${on ? " on" : ""}${off ? " off" : ""}${missing ? " missing" : ""}`} aria-pressed={on} onClick={onClick}>
      <span>{label}</span>
      {off && <small>{off}</small>}
    </button>
  )
}

const placeOf = (places: readonly PlaceView[], pick: PlacePick): PlaceView | undefined => places.find((place) => samePlace(place, pick))

export function PlacePickerSheet({ mode, title, places, start, initial, modelsFor, effortsFor, busy = false, status, onApply, onFix, onClose, foot, startLabel = null, accounts = null }: PlacePickerProps) {
  const opener = useRef<HTMLElement>(null)
  const [pick, setPick] = useState<PlacePick>(initial ?? start)
  const [blocked, setBlocked] = useState<PlaceView | null>(null)
  const [search, setSearch] = useState("")
  const [account, setAccount] = useState(accounts?.current ?? "")
  const [showAll, setShowAll] = useState(false)
  const [live, setLive] = useState<{ provider: string; models: LiveModel[]; checkedAt: number } | "failed" | null>(null)
  const place = placeOf(places, pick)
  const provider = place?.models === "live" ? place.provider : null

  // The provider's live list, read when its place is picked.
  useEffect(() => {
    if (provider === null) return
    let gone = false
    setLive(null)
    void loadLiveModels(provider).then((list) => {
      if (!gone) setLive(list === null ? "failed" : { provider, ...list })
    })
    return () => {
      gone = true
    }
  }, [provider])

  // The account row belongs to the agent's own kind's login; another account is always a move (a fresh session).
  const onLogin = accounts !== null && place !== undefined && place.provider === null && place.kind === start.kind
  const accountMoved = accounts !== null && onLogin && account !== accounts.current
  const step = accountMoved ? "move" : mode === "agent" || mode === "lead" ? pickStep(start, pick) : "same"
  const liveList = live !== null && live !== "failed" && live.provider === provider ? live.models : null
  const rows = place === undefined ? [] : modelRows(place, modelsFor(pick.kind), liveList, search, showAll, [pick.model, ...(samePlace(start, pick) ? [start.model] : [])], startLabel !== null && start.model !== null ? new Map([[start.model, startLabel]]) : undefined)
  const efforts = effortsFor(pick.kind)

  const choosePlace = (next: PlaceView): void => {
    if (next.state !== "ready") return setBlocked(next)
    setBlocked(null)
    setSearch("")
    setShowAll(false)
    // Back where it is keeps its model and effort; a new place starts on its default.
    setPick(samePlace(next, start) ? start : { kind: next.kind, provider: next.provider, model: next.models === "fixed" ? (next.fixedModels?.[0] ?? null) : null, effort: null })
  }
  const tap = (next: PlacePick): void => {
    setPick(next)
    const nextStep = accountMoved ? "move" : mode === "agent" || mode === "lead" ? pickStep(start, next) : "same"
    if (tapApplies(mode, nextStep, busy)) onApply(next, true)
  }

  const fix = blocked === null ? null : blockedText(blocked)
  const where = accountMoved && accounts !== null ? accountLabel(accounts, account) : (place?.label ?? pick.kind)
  const showButton = mode === "new" || mode === "default" || step === "move" || (busy && step === "same")
  const liveCount = liveList?.length
  const modelHead = provider === null ? null : live === "failed" ? "list not available now" : liveCount === undefined ? "loading the list" : `${liveCount} on ${where}, ${checkedText(Date.now(), (live as { checkedAt: number }).checkedAt)}`

  return (
    <BottomSheet label="Where it runs and model" title={title} opener={opener} onClose={onClose}>
      <div className="mp-sheet">
        <section className="mp-section">
          <h3 className="mp-label">Where it runs</h3>
          <div className="mp-chips">
            {places.map((entry) => (
              <Chip key={entry.key} label={entry.label} on={place?.key === entry.key} off={placeBadge(entry)} missing={entry.state === "not-installed"} onClick={() => choosePlace(entry)} />
            ))}
          </div>
          {place && <p className="mp-detail muted small">{place.detail}</p>}
          {accounts !== null && onLogin && <AccountRow view={accounts} picked={account} onPick={setAccount} />}
        </section>

        {blocked !== null && fix !== null && (
          <div className="mp-blocked" role="status">
            <p>{fix.text}</p>
            <div className="mp-blocked-actions">
              {onFix && (
                <button type="button" className="btn" onClick={() => onFix(blocked)}>
                  {fix.fix}
                </button>
              )}
              <button type="button" className="btn ghost" onClick={() => setBlocked(null)}>
                Not now
              </button>
            </div>
          </div>
        )}

        {/* A project default is a place only; each agent keeps its own model and effort. */}
        {mode !== "default" && <section className="mp-section">
          <h3 className="mp-label">
            Model {modelHead !== null && <span className="muted">· {modelHead}</span>}
          </h3>
          {liveList !== null && (
            <div className="mp-search">
              <input className="field" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${liveList.length} models`} aria-label="Search models" />
              <span className="muted small">in / out, per M tokens</span>
            </div>
          )}
          <ul className="mp-models">
            {place?.models !== "fixed" && (
              <li>
                <button type="button" className={`mp-model${pick.model === null ? " on" : ""}`} aria-pressed={pick.model === null} onClick={() => tap({ ...pick, model: null })}>
                  <span className="mp-radio" aria-hidden="true" />
                  <span className="mp-model-name">Default</span>
                  <span className="mp-model-note muted small">{(mode === "agent" || mode === "lead") && samePlace(start, pick) && start.model === null ? "now" : "its usual model"}</span>
                </button>
              </li>
            )}
            {rows.map((row) => {
              const on = pick.model === row.id
              const now = (mode === "agent" || mode === "lead") && samePlace(start, pick) && start.model === row.id
              return (
                <li key={row.id}>
                  <button type="button" className={`mp-model${on ? " on" : ""}`} aria-pressed={on} disabled={row.disabled} onClick={() => tap({ ...pick, model: row.id })}>
                    <span className="mp-radio" aria-hidden="true" />
                    <span className="mp-model-name">{row.label}</span>
                    <span className="mp-model-note muted small">{now ? "now" : row.note}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          {liveList !== null && !showAll && search.trim() === "" && liveList.length > LIVE_SHOWN && (
            <button type="button" className="mp-more muted small" onClick={() => setShowAll(true)}>
              Show all {liveList.length}
            </button>
          )}
          {place?.untried && <p className="mp-hint muted small">Models not made by Anthropic, run through Claude Code, haven't been tried on a real install yet.</p>}
        </section>}

        {mode !== "default" && efforts.length > 0 && (
          <section className="mp-section">
            <h3 className="mp-label">Effort</h3>
            <div className="mp-chips mp-seg">
              <Chip label="default" on={pick.effort === null} onClick={() => tap({ ...pick, effort: null })} />
              {efforts.map((effort) => (
                <Chip key={effort.id} label={effort.label} on={pick.effort === effort.id} onClick={() => tap({ ...pick, effort: effort.id })} />
              ))}
            </div>
          </section>
        )}

        {status !== undefined && status !== null && <div className="mp-foot small" role="status">{status}</div>}
        {!accountMoved && foot}

        {showButton && (
          <div className="mp-actions">
            <button type="button" className="btn primary" disabled={(mode === "agent" || mode === "lead") && step === "none"} onClick={() => onApply(pick, false, accountMoved ? account : undefined)}>
              {applyText(mode, step, busy, where)}
            </button>
          </div>
        )}
      </div>
    </BottomSheet>
  )
}

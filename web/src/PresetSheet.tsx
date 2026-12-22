import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { PlacePick } from "../../src/shared/place.js"
import { ROLES, ROLE_LABELS, ROLE_WHAT, type Preset, type PresetPick } from "../../src/shared/presets.js"
import type { Role } from "../../src/shared/roleModels.js"
import type { ModelOption, Space } from "../../src/shared/types.js"
import { BottomSheet } from "./BottomSheet.js"
import { Dialog } from "./Dialog.js"
import { LeadModeRow, useLeadMode } from "./LeadModeSwitch.js"
import { leadModeLabel } from "./leadModeChoice.js"
import { loadPlaces, type PlaceView } from "./placeApi.js"
import { PlacePickerSheet } from "./PlacePickerSheet.js"
import { createPreset, loadPresets, removePreset, savePreset, switchPreset, type PresetResult, type PresetsView } from "./presetApi.js"
import { presetCostText } from "./presetCost.js"
import { loadResearch, type ResearchPage } from "./researchApi.js"
import { modelName, usdChip } from "./researchView.js"
import { MINUTE_CHOICES, USD_CHOICES, presetResearch, researchModes, settingText, type ResearchMode, type ResearchSetting } from "../../src/shared/research.js"
import { changedRoles, footText, movedText, pickLine, pickerStart, someNames, type Labels } from "./presetText.js"
import "./presets.css"

// The preset chip in the top bar and its sheet: Ask / Auto, the built-in presets and the owner's own, each role's line
// (a tap opens the picker sheet, which saves into the preset and starts nothing), a switch with a confirm, a new preset.

interface PresetSheetProps {
  modelsFor: (kind: string) => readonly ModelOption[]
  effortsFor: (kind: string) => readonly ModelOption[]
  spaces: readonly Pick<Space, "id" | "label">[]
}

function Caret() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 3.5 5 6.5 8 3.5" />
    </svg>
  )
}

function Gauge() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M2.5 11a5.5 5.5 0 1 1 11 0" />
      <path d="M8 11 11 6.5" />
    </svg>
  )
}

const errorText = (error: string): string =>
  error === "in_use" ? "A project uses it; pick another preset there first." : error === "full" ? "That's as many presets as Got6 keeps. Remove one first." : error === "network" ? "Got6 isn't reachable. Try again." : "Not saved. Try again."

// The one switch, in the top bar on every width (Shell C: desktop is the phone design).
export function PresetChip({ slot, ...props }: PresetSheetProps & { slot: HTMLElement | null }) {
  const [view, setView] = useState<PresetsView | null>(null)
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const mode = useLeadMode().now
  const reload = (): void => void loadPresets().then((next) => next !== null && setView(next))
  useEffect(reload, [])
  if (slot === null || view === null) return null
  const now = view.presets.find((one) => one.id === view.active)
  return createPortal(
    <>
      <button ref={opener} type="button" className="ps-chip" aria-haspopup="dialog" aria-label={`Preset: ${now?.name ?? "none"}${mode === null ? "" : `, lead on ${leadModeLabel(mode.mode)}`}. Change`} onClick={() => setOpen(true)}>
        <Gauge />
        <span className="ps-chip-name">{now?.name ?? "Preset"}</span>
        {mode !== null && <span className="ps-chip-mode">· {leadModeLabel(mode.mode)}</span>}
        <Caret />
      </button>
      {open && <PresetSheet {...props} view={view} opener={opener} onChanged={reload} onClose={() => setOpen(false)} />}
    </>,
    slot,
  )
}

type Step = { at: "list" } | { at: "role"; preset: Preset; role: Role } | { at: "research"; preset: Preset } | { at: "confirm"; to: Preset } | { at: "new" } | { at: "rename"; preset: Preset }

// What the preset does about Research first: its own setting, else its default (shared/research.ts presetResearch).
const researchOf = (preset: Preset, research: ResearchPage): ResearchSetting => presetResearch(preset.id, preset.research, research.budget)

// onEdit: a tap changes it; without it the line only reads (the switch's confirm).
function ResearchLine({ preset, from, research, onEdit }: { preset: Preset; from: Preset | undefined; research: ResearchPage; onEdit?: () => void }) {
  const textOf = (one: Preset): string => {
    const setting = researchOf(one, research)
    return settingText(setting, modelName(research.models, setting.budget.model ?? research.budget.model), research.login)
  }
  const text = textOf(preset)
  const was = from === undefined ? null : textOf(from)
  const changed = was !== null && was !== text
  return (
    <div className="ps-role">
      <dt>Research first</dt>
      <dd>
        {changed && <span className="ps-was">{was} → </span>}
        {onEdit === undefined ? (
          <span className={changed ? "ps-new" : undefined}>{text}</span>
        ) : (
          <button type="button" className="mp-head-chip ps-role-chip ps-research-chip" aria-label={`Research first in ${preset.name}: ${text}. Change`} onClick={onEdit}>
            <span>{text}</span>
            <Caret />
          </button>
        )}
        <span className="muted small ps-research-note"> Small fixes never.</span>
      </dd>
    </div>
  )
}

const MODE_LABELS: Record<ResearchMode, string> = { off: "Off", suggest: "Lead suggests", on: "On" }

function ResearchChips<T extends string | number | null>({ label, items, on, text, pick }: { label: string; items: readonly T[]; on: T; text: (item: T) => string; pick: (item: T) => void }) {
  return (
    <section className="mp-section">
      <h3 className="mp-label">{label}</h3>
      <div className="mp-chips mp-seg">
        {items.map((item) => (
          <button key={String(item)} type="button" className={`mp-chip${item === on ? " on" : ""}`} aria-pressed={item === on} onClick={() => pick(item)}>
            <span>{text(item)}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

function ResearchSettingSheet({ preset, research, opener, sending, status, onSave, onClose }: { preset: Preset; research: ResearchPage; opener: React.RefObject<HTMLElement | null>; sending: boolean; status: string | null; onSave: (setting: ResearchSetting) => void; onClose: () => void }) {
  const [setting, setSetting] = useState(() => {
    const now = researchOf(preset, research)
    return { ...now, budget: { ...now.budget, model: now.budget.model ?? research.budget.model } }
  })
  const budget = setting.budget
  const set = (change: Partial<ResearchSetting["budget"]>): void => setSetting({ ...setting, budget: { ...budget, ...change } })
  return (
    <BottomSheet label={`Research first in ${preset.name}`} title={<><b>Research first</b> <span className="muted">in {preset.name}</span></>} opener={opener} onClose={onClose}>
      <div className="mp-sheet">
        <ResearchChips label="For new features" items={researchModes(preset.id)} on={setting.mode} text={(mode) => MODE_LABELS[mode]} pick={(mode) => setSetting({ ...setting, mode })} />
        {setting.mode !== "off" && (
          <>
            <ResearchChips label="Spend cap" items={USD_CHOICES} on={budget.usd as (typeof USD_CHOICES)[number]} text={usdChip} pick={(usd) => set({ usd })} />
            <ResearchChips label="Time limit" items={MINUTE_CHOICES} on={budget.minutes as (typeof MINUTE_CHOICES)[number]} text={(n) => `${n} min`} pick={(minutes) => set({ minutes })} />
            {research.models.length > 0 && <ResearchChips label="Model" items={research.models.map((one) => one.id)} on={budget.model} text={(id) => modelName(research.models, id)} pick={(model) => set({ model })} />}
          </>
        )}
        <p className="muted small mp-foot">Small fixes never. You can still turn it on per task.</p>
        {status !== null && (
          <p className="mp-foot small" role="status">
            {status}
          </p>
        )}
        <div className="mp-actions">
          <button type="button" className="btn primary" disabled={sending} onClick={() => onSave(setting)}>
            Save
          </button>
        </div>
      </div>
    </BottomSheet>
  )
}

function RoleLines({ preset, from, labels, onRole, onResearch }: { preset: Preset; from?: Preset; labels: Labels; onRole?: (role: Role) => void; onResearch?: () => void }) {
  const changed = from === undefined ? [] : changedRoles(from, preset)
  return (
    <dl className="ps-roles">
      {ROLES.map((role) => (
        <div key={role} className="ps-role">
          <dt>{ROLE_LABELS[role]}</dt>
          <dd>
            {from !== undefined && changed.includes(role) && <span className="ps-was">{pickLine(from.roles[role], labels)} → </span>}
            {onRole === undefined ? (
              <span className={changed.includes(role) ? "ps-new" : undefined}>{pickLine(preset.roles[role], labels)}</span>
            ) : (
              <button type="button" className="mp-head-chip ps-role-chip" aria-label={`${ROLE_LABELS[role]} in ${preset.name}: ${pickLine(preset.roles[role], labels)}. Change`} onClick={() => onRole(role)}>
                <span>{pickLine(preset.roles[role], labels)}</span>
                <Caret />
              </button>
            )}
            {from !== undefined && !changed.includes(role) && <span className="muted"> · same</span>}
          </dd>
        </div>
      ))}
      {labels.research != null && <ResearchLine preset={preset} from={from} research={labels.research} onEdit={onResearch} />}
    </dl>
  )
}

function PresetSheet({ view, modelsFor, effortsFor, spaces, opener, onChanged, onClose }: PresetSheetProps & { view: PresetsView; opener: React.RefObject<HTMLElement | null>; onChanged: () => void; onClose: () => void }) {
  const [places, setPlaces] = useState<PlaceView[] | null>(null)
  const [research, setResearch] = useState<ResearchPage | null>(null)
  const [picked, setPicked] = useState(view.active)
  const [step, setStep] = useState<Step>({ at: "list" })
  const [status, setStatus] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  useEffect(() => {
    let gone = false
    void loadPlaces().then((list) => !gone && setPlaces(list ?? []))
    void loadResearch().then((page) => !gone && setResearch(page !== null && page.on ? page : null))
    return () => {
      gone = true
    }
  }, [])
  if (places === null) return null
  const labels: Labels = { places, modelsFor, effortsFor, research }
  const now = view.presets.find((one) => one.id === view.active)
  const target = view.presets.find((one) => one.id === picked) ?? now
  const run = async (action: () => Promise<PresetResult>, done: (result: Extract<PresetResult, { ok: true }>) => void): Promise<void> => {
    if (sending) return
    setSending(true)
    const result = await action()
    setSending(false)
    if (!result.ok) return setStatus(errorText(result.error))
    onChanged()
    done(result)
  }

  if (step.at === "role") {
    const { preset, role } = step
    return (
      <PlacePickerSheet
        mode="new"
        title={
          <>
            <b>{ROLE_LABELS[role]}</b> <span className="muted">in {preset.name}</span>
          </>
        }
        places={places}
        start={pickerStart(preset.roles[role], places)}
        modelsFor={modelsFor}
        effortsFor={effortsFor}
        status={status}
        onApply={(pick: PlacePick) =>
          void run(
            () => savePreset(preset.id, { roles: { ...preset.roles, [role]: pick } }),
            (result) => {
              setStatus(preset.id === view.active || Object.values(view.projects).includes(preset.id) ? movedText(preset.name, result.moved) : `Saved into ${preset.name}.`)
              setStep({ at: "list" })
            },
          )
        }
        onClose={() => setStep({ at: "list" })}
        foot={<p className="muted small mp-foot">Saved into {preset.name}. In use, its agents move once idle; nothing is cut off mid-turn.</p>}
      />
    )
  }

  if (step.at === "research" && research !== null) {
    const { preset } = step
    return <ResearchSettingSheet preset={preset} research={research} opener={opener} sending={sending} status={status} onSave={(setting) => void run(() => savePreset(preset.id, { research: setting }), () => (setStatus(`Saved into ${preset.name}.`), setStep({ at: "list" })))} onClose={() => setStep({ at: "list" })} />
  }

  if (step.at === "confirm" && now !== undefined) {
    const to = step.to
    const own = view.ownPicks.filter((agent) => view.projects[agent.workspaceId] === undefined)
    return (
      <Dialog label={`Switch to ${to.name}?`} size="narrow" onClose={() => setStep({ at: "list" })}>
        <h2 className="dialog-title">Switch everything to {to.name}?</h2>
        <RoleLines preset={to} from={now} labels={labels} />
        <p className="small">Idle agents switch now; busy ones when their turn ends, never mid-turn. Only the model or effort changes: same session. Another place: a fresh session with a handover note.</p>
        {own.length > 0 && <p className="muted small">On their own pick, back to {to.name}: {someNames(own)}.</p>}
        {Object.keys(view.projects).length > 0 && <p className="muted small">Projects with their own preset keep it.</p>}
        {status !== null && <p role="status">{status}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={() => setStep({ at: "list" })} disabled={sending}>
            Cancel
          </button>
          <button type="button" className="btn primary" autoFocus disabled={sending} onClick={() => void run(() => switchPreset(to.id), (result) => (setStatus(movedText(to.name, result.moved)), setStep({ at: "list" })))}>
            Switch
          </button>
        </div>
      </Dialog>
    )
  }

  if (step.at === "new" || step.at === "rename") return <NameSheet view={view} labels={labels} renaming={step.at === "rename" ? step.preset : null} opener={opener} sending={sending} status={status} onDone={(text, id) => (setStatus(text), id !== undefined && setPicked(id), setStep({ at: "list" }))} run={run} onClose={() => setStep({ at: "list" })} />

  const builtIn = view.presets.filter((one) => one.builtIn)
  const yours = view.presets.filter((one) => !one.builtIn)
  const projects = Object.entries(view.projects).flatMap(([id, presetId]) => {
    const label = spaces.find((space) => space.id === id)?.label
    const preset = view.presets.find((one) => one.id === presetId)?.name
    return label === undefined || preset === undefined ? [] : [{ label, preset }]
  })
  const foot = footText(view.ownPicks, projects)
  const row = (preset: Preset) => {
    const on = preset.id === target?.id
    const cost = presetCostText(preset, labels)
    return (
      <li key={preset.id}>
        <button type="button" className={`ps-preset${on ? " on" : ""}`} aria-pressed={on} onClick={() => setPicked(preset.id)}>
          <span className="mp-radio" aria-hidden="true" />
          <span className="ps-preset-text">
            <span className="ps-preset-name">
              {preset.name}
              {preset.id === view.active && <span className="ps-now small">now</span>}
            </span>
            {preset.what !== "" && <span className="muted small">{preset.what}</span>}
            {cost !== null && <span className="muted small">{cost}</span>}
          </span>
        </button>
        {on && (
          <>
            <RoleLines preset={preset} labels={labels} onRole={(role) => (setStatus(null), setStep({ at: "role", preset, role }))} onResearch={() => (setStatus(null), setStep({ at: "research", preset }))} />
            <div className="ps-row-actions small">
              {!preset.builtIn && (
                <button type="button" className="mp-more" onClick={() => (setStatus(null), setStep({ at: "rename", preset }))}>
                  Rename
                </button>
              )}
              {preset.builtIn ? (
                preset.edited && <button type="button" className="mp-more" disabled={sending} onClick={() => void run(() => removePreset(preset.id), (result) => setStatus(preset.id === view.active ? movedText(preset.name, result.moved) : `${preset.name} is back to how it came.`))}>
                  Reset
                </button>
              ) : (
                <button type="button" className="mp-more" disabled={sending} onClick={() => void run(() => removePreset(preset.id), () => (setStatus(`${preset.name} removed.`), setPicked(view.active)))}>
                  Remove
                </button>
              )}
            </div>
          </>
        )}
      </li>
    )
  }
  return (
    <BottomSheet label="Preset" title={<><b>Preset</b> <span className="muted">· the lead and every agent</span></>} opener={opener} onClose={onClose}>
      <div className="mp-sheet">
        <section className="mp-section">
          <h3 className="mp-label">Lead</h3>
          <LeadModeRow />
        </section>
        <p className="muted small ps-intro">For each role: where it runs, the model and the effort. Tap a line to change it.</p>
        <section className="mp-section">
          <h3 className="mp-label">Built in</h3>
          <ul className="ps-presets">{builtIn.map(row)}</ul>
        </section>
        <section className="mp-section">
          <h3 className="mp-label">Yours</h3>
          {yours.length > 0 && <ul className="ps-presets">{yours.map(row)}</ul>}
          <button type="button" className="ps-add" onClick={() => (setStatus(null), setStep({ at: "new" }))}>
            + New preset…
          </button>
        </section>
        {status !== null && (
          <p className="mp-foot small" role="status">
            {status}
          </p>
        )}
        {foot !== null && <p className="muted small mp-foot">{foot}</p>}
        {target !== undefined && target.id !== view.active && (
          <div className="mp-actions">
            <button type="button" className="btn primary" onClick={() => (setStatus(null), setStep({ at: "confirm", to: target }))}>
              Switch to {target.name}…
            </button>
          </div>
        )}
      </div>
    </BottomSheet>
  )
}

// A new preset (a name and one to start from) or a new name for one of the owner's.
function NameSheet({ view, labels, renaming, opener, sending, status, run, onDone, onClose }: { view: PresetsView; labels: Labels; renaming: Preset | null; opener: React.RefObject<HTMLElement | null>; sending: boolean; status: string | null; run: (action: () => Promise<PresetResult>, done: (result: Extract<PresetResult, { ok: true }>) => void) => Promise<void>; onDone: (text: string, id?: string) => void; onClose: () => void }) {
  const [name, setName] = useState(renaming?.name ?? "")
  const [from, setFrom] = useState(view.active)
  const base = view.presets.find((one) => one.id === from) ?? view.presets[0]
  const save = (): void => {
    const clean = name.trim()
    if (clean === "" || base === undefined) return
    if (renaming !== null) return void run(() => savePreset(renaming.id, { name: clean }), () => onDone(`Renamed to ${clean}.`))
    const roles = Object.fromEntries(ROLES.map((role) => [role, base.roles[role]])) as Record<Role, PresetPick>
    void run(() => createPreset(clean, roles), (result) => onDone(`${clean} saved. Tap a line to change it.`, result.id))
  }
  return (
    <BottomSheet label={renaming === null ? "New preset" : `Rename ${renaming.name}`} title={<b>{renaming === null ? "New preset" : `Rename ${renaming.name}`}</b>} opener={opener} onClose={onClose}>
      <div className="mp-sheet">
        <label className="ps-field">
          <span className="mp-label">Name</span>
          <input className="field" value={name} maxLength={40} autoFocus onChange={(event) => setName(event.target.value)} onKeyDown={(event) => event.key === "Enter" && save()} />
        </label>
        {renaming === null && base !== undefined && (
          <>
            <section className="mp-section">
              <h3 className="mp-label">Start from</h3>
              <div className="mp-chips">
                {view.presets.map((one) => (
                  <button key={one.id} type="button" className={`mp-chip${one.id === from ? " on" : ""}`} aria-pressed={one.id === from} onClick={() => setFrom(one.id)}>
                    <span>{one.name}</span>
                  </button>
                ))}
              </div>
            </section>
            <section className="mp-section">
              <h3 className="mp-label">Per role</h3>
              <ul className="ps-edit">
                {ROLES.map((role) => (
                  <li key={role}>
                    <span className="ps-edit-role">
                      <b>{ROLE_LABELS[role]}</b>
                      <span className="muted small">{ROLE_WHAT[role]}</span>
                    </span>
                    <span className="small">{pickLine(base.roles[role], labels)}</span>
                  </li>
                ))}
              </ul>
              <p className="muted small">Change any line once it's saved.</p>
            </section>
          </>
        )}
        {status !== null && (
          <p className="mp-foot small" role="status">
            {status}
          </p>
        )}
        <div className="mp-actions">
          <button type="button" className="btn primary" disabled={sending || name.trim() === ""} onClick={save}>
            {renaming === null ? "Save preset" : "Rename"}
          </button>
        </div>
      </div>
    </BottomSheet>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { checkSettingValue, SETTING_DEFAULTS, type SettingId, type SettingValue } from "../../src/shared/got6Settings.js"
import type { AccountUsage, KindFacts } from "../../src/shared/types.js"
import { AccountsSection } from "./AccountsSection.js"
import { useStripEdges } from "./scrollEdges.js"
import { BackToChat } from "./BackToChat.js"
import { buildKindSections, sectionId, type KindSection } from "./settingsAgents.js"
import { anyLocked, buildGroups, choiceLabel, formatTokens, parseNumberInput, shownNumber, sourceLabel, type LinkRow, type Row, type SettingRow } from "./settingsRows.js"
import { CheckForUpdates } from "./CheckForUpdates.js"
import { useSettings, type SettingsState } from "./useSettings.js"
import { AboutSection, ModesPicker, ThemePicker } from "./SettingsExtras.js"
import { ConnectionsSection } from "./ConnectionsSection.js"
import { GateSettings } from "./GateSettings.js"
import { ThemeMaker } from "./ThemeMaker.js"
import { PhoneSettings } from "./PhoneSettings.js"
import { VoiceSettings } from "./VoiceSettings.js"
import { SpeakSettings } from "./SpeakSettings.js"
import { TalkSettings } from "./TalkSettings.js"
import { TalkSetup } from "./TalkSetup.js"
import { OwnerProfileSection } from "./OwnerProfileSection.js"
import { StyleNotesPanel } from "./StyleNotesPanel.js"
import { LowResourcesNote } from "./LowResourcesNote.js"
import { LeadEngineChoice } from "./LeadEngineChoice.js"
import { LeadPauseRow } from "./LeadPauseSection.js"
import { fetchLeadEngine } from "./leadEngineApi.js"
import { connectorsRowNote, type LeadEngineView } from "./leadEngineRow.js"
import { ProvidersSettings } from "./ProvidersSettings.js"
import { JiraSettings } from "./JiraSettings.js"
import { SettingsIcon } from "./SettingsIcons.js"
import { AdvancedSettings } from "./AdvancedSettings.js"
import { revealSetting } from "./settingsReveal.js"
import { SettingsSearch } from "./SettingsSearch.js"
import { SettingsBar, useStrip } from "./settingsBar.js"
import { buildSections, resolveSection, rowsNote, searchItems, SECTION_DEFS, type SearchItem } from "./settingsSections.js"
import { readSettingsSection, writeSettingsSection } from "./settingsSection.js"
import { ExtensionsSection, NotificationsRow, ProfileSection, type ProfileSettingsProps } from "./ProfileSettings.js"
import { TrustedOrgsSettings } from "./TrustedOrgsSettings.js"
import "./settings.css"
import "./settingsV2.css"

type Save = (id: SettingId, value: SettingValue) => Promise<void>

function NumberControl({ row, disabled, save }: { row: SettingRow; disabled: boolean; save: Save }) {
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? String(shownNumber(row))
  const parsed = parseNumberInput(row, shown)
  const commit = (): void => {
    if (text === null) return
    if (parsed !== null && parsed !== row.value) void save(row.id, parsed)
    if (parsed !== null) setText(null)
  }
  return (
    <>
      <input
        type="text"
        inputMode="numeric"
        className="num"
        aria-label={row.name}
        aria-invalid={text !== null && parsed === null}
        value={shown}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit()
          if (event.key === "Escape") setText(null)
        }}
      />
      {row.suffix}
      {text !== null && parsed === null && row.range !== null && (
        <span className="inline-error small" role="alert">
          {row.range.min} to {row.range.max}
        </span>
      )}
    </>
  )
}

function TextControl({ row, disabled, save }: { row: SettingRow; disabled: boolean; save: Save }) {
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? String(row.value)
  const valid = checkSettingValue(row.id, shown) !== null
  const commit = (): void => {
    if (text === null) return
    const checked = checkSettingValue(row.id, text)
    if (checked === null) return
    setText(null)
    if (checked !== row.value) void save(row.id, checked)
  }
  return (
    <>
      <input
        type="text"
        aria-label={row.name}
        aria-invalid={text !== null && !valid}
        value={shown}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit()
          if (event.key === "Escape") setText(null)
        }}
      />
      {text !== null && !valid && (
        <span className="inline-error small" role="alert">
          Use org/repo.
        </span>
      )}
    </>
  )
}

function Control({ row, disabled, save }: { row: SettingRow; disabled: boolean; save: Save }) {
  if (row.kind === "switch") {
    return <button type="button" className="sw" role="switch" aria-checked={row.value === true} aria-label={row.name} disabled={disabled} onClick={() => void save(row.id, row.value !== true)} />
  }
  if (row.kind === "text") return <TextControl key={String(row.value)} row={row} disabled={disabled} save={save} />
  if (row.kind === "number") return <NumberControl key={String(row.value)} row={row} disabled={disabled} save={save} />
  if (row.kind === "segment") {
    return (
      <span className="seg" role="group" aria-label={row.name}>
        {row.choices.map((choice) => (
          <button key={choice} type="button" aria-pressed={row.value === choice} disabled={disabled} onClick={() => void save(row.id, choice)}>
            {choiceLabel(choice)}
          </button>
        ))}
      </span>
    )
  }
  return (
    <select aria-label={row.name} value={String(row.value)} disabled={disabled} onChange={(event) => void save(row.id, event.target.value)}>
      {row.choices.map((choice) => (
        <option key={choice} value={choice}>
          {choiceLabel(choice)}
        </option>
      ))}
    </select>
  )
}

function SettingRowView({ row, state, pausedNote }: { row: SettingRow; state: SettingsState; pausedNote?: string | null }) {
  const busy = state.saving === row.id
  const failed = state.failed?.id === row.id ? state.failed : null
  const disabled = row.locked || state.saving !== null
  return (
    <div className={`row${row.locked ? " locked" : ""}`} id={`settings-row-${row.id}`}>
      <div>
        <span className="name">{row.name}</span>
        {row.beta && <span className="tag">Beta</span>}
      </div>
      <div className="ctl">
        <Control row={row} disabled={disabled} save={state.save} />
      </div>
      <div className="desc">
        {pausedNote ?? row.note}
        {row.id === "leadMaxAgents" && <LowResourcesNote />}
      </div>
      <div className="meta">
        {row.source !== "got6" && (
          <span className={`src ${row.source}`}>
            {row.locked && <LockIcon />}
            {sourceLabel(row.source)}
          </span>
        )}
        {row.lockedWhy !== null && <span className="why">{row.lockedWhy}</span>}
        {row.changed && !disabled && (
          <button type="button" className="reset" onClick={() => void state.save(row.id, SETTING_DEFAULTS[row.id])}>
            Reset to default
          </button>
        )}
        <span className="status" role="status">
          {busy ? "Saving…" : ""}
        </span>
        {failed !== null && (
          <span className="inline-error small" role="alert">
            {failed.text}{" "}
            {failed.text !== "Locked by company policy." && (
              <button type="button" className="reset" onClick={() => void state.save(failed.id, failed.value)}>
                Try again
              </button>
            )}
          </span>
        )}
      </div>
    </div>
  )
}

function LinkRowView({ row, onOpenSpaces }: { row: LinkRow; onOpenSpaces: () => void }) {
  return (
    <div className="row" id={`settings-row-${row.link}`}>
      <div>
        <span className="name">{row.name}</span>
      </div>
      <div className="ctl">
        <button type="button" className="reset" onClick={onOpenSpaces}>
          Open projects
        </button>
      </div>
      <div className="desc">{row.note}</div>
    </div>
  )
}

function LockIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5 7V5a3 3 0 016 0v2" />
    </svg>
  )
}

function KindSectionView({ section, state }: { section: KindSection; state: SettingsState }) {
  const id = sectionId(section.kind)
  return (
    <section className="grp" id={id} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>
        {section.label}
        {section.beta && <span className="tag beta">Beta</span>}
      </h2>
      <div className="card">
        {section.rows.map((row) => (
          <SettingRowView key={row.id} row={row} state={state} />
        ))}
      </div>
    </section>
  )
}

// Got6's settings: a section nav, one section at a time, and a search (Ctrl K).
export function SettingsPage({ target, profile, onOpenSpaces, onUpdateChecked, onBack, kindFacts, usage, version, onLeadPicker = null }: { target: { section: string; n: number } | null; profile: ProfileSettingsProps; onOpenSpaces: () => void; onUpdateChecked: () => void; onBack: () => void; kindFacts: Readonly<Record<string, KindFacts>>; usage: readonly AccountUsage[]; version: string | null; onLeadPicker?: (() => void) | null }) {
  const state = useSettings()
  // What runs the lead decides what the connectors row does; a failed read keeps the row's own note.
  const [engine, setEngine] = useState<LeadEngineView | null>(null)
  const loadEngine = useCallback(async () => {
    const next = await fetchLeadEngine()
    setEngine((was) => next ?? was)
  }, [])
  useEffect(() => {
    void loadEngine()
  }, [loadEngine])
  const sections = useMemo(() => buildSections(buildGroups(state.view)), [state.view])
  const kinds = useMemo(() => buildKindSections(state.view, kindFacts), [state.view, kindFacts])
  const kindRows = useMemo(() => kinds.flatMap((kind) => kind.rows), [kinds])
  const [orgs, setOrgs] = useState(0)
  const [current, setCurrent] = useState(() => readSettingsSection(SECTION_DEFS.map((def) => def.id)))
  useEffect(() => writeSettingsSection(current), [current])
  // Narrow, the section list is a strip: the open section stays in view.
  const nav = useRef<HTMLElement>(null)
  const strip = useStrip()
  useStripEdges(nav, { selector: '[aria-current="true"]', key: `${current}-${strip}`, fit: "nearest" })
  const [searching, setSearching] = useState(false)
  useEffect(() => {
    if (target === null) return
    const { section, anchor } = resolveSection(target.section)
    setCurrent(section)
    if (anchor !== null) return revealSetting(anchor, "start", false)
  }, [target])
  const items = useMemo(() => searchItems(sections, kindRows), [sections, kindRows])
  const titles = Object.fromEntries(sections.map((section) => [section.def.id, section.def.title]))
  const active = sections.find((section) => section.def.id === current) ?? sections[0]
  const theme = state.view?.settings.find((setting) => setting.id === "theme")
  const leadMode = state.view?.settings.find((setting) => setting.id === "leadMode")

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setSearching(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const pick = (item: SearchItem): void => {
    setSearching(false)
    setCurrent(item.section)
    revealSetting(`settings-row-${item.key}`, "center", true)
  }

  const sectionNav = (
    <nav ref={nav} className="side-nav" aria-label="Settings sections">
      {sections.map((section) => (
        <button key={section.def.id} type="button" aria-current={section.def.id === active?.def.id} onClick={() => setCurrent(section.def.id)}>
          <SettingsIcon name={section.def.icon} /> {section.def.title}
        </button>
      ))}
    </nav>
  )
  const rowView = (row: Row) => (row.kind === "link" ? <LinkRowView key={row.link} row={row} onOpenSpaces={onOpenSpaces} /> : <SettingRowView key={row.id} row={row} state={state} pausedNote={row.id === "leadConnectors" ? connectorsRowNote(row.note, engine) : null} />)
  return (
    <main className="channel settings-page" aria-label="Settings">
      <SettingsBar
        header={
          <header className="channel-head">
            <BackToChat onBack={onBack} />
            <h1>Settings</h1>
            <button type="button" className="reset search-open" onClick={() => setSearching(true)}>
              Search <kbd>Ctrl K</kbd>
            </button>
          </header>
        }
        tabs={strip ? sectionNav : null}
      />
      {searching && <SettingsSearch items={items} titles={titles} onPick={pick} onClose={() => setSearching(false)} />}
      <div className="settings-v2">
        {!strip && sectionNav}
        <div className="settings-body">
          {state.loadFailed && (
            <div className="banner err" role="alert">
              Could not load settings. <button type="button" className="reset" onClick={() => void state.reload()}>Try again</button>
            </div>
          )}
          {anyLocked(state.view) && <div className="banner pol">Your company policy locks some settings. Only your admin can change them.</div>}
          {state.view === null && !state.loadFailed && <p className="muted">Loading…</p>}
          {state.view !== null && active !== undefined && (
            <section className="grp" id={`settings-${active.def.id}`} aria-labelledby="settings-h">
              <h2 id="settings-h">{active.def.title}</h2>
              <p className="lede">{active.def.lede}</p>
              {active.def.id === "general" && (
                <div className="usage">
                  <b>{formatTokens(state.view.tokensToday)}</b>
                  <small>tokens used today</small>
                </div>
              )}
              {active.def.id === "look" && theme !== undefined && <ThemePicker value={theme.value} disabled={theme.locked || state.saving !== null} save={state.save} />}
              {active.def.id === "look" && theme !== undefined && <ThemeMaker current={theme.value} disabled={theme.locked || state.saving !== null} save={state.save} />}
              {active.def.id === "agents" && <h3 className="grp-sub" id="settings-row-agentsSection">Agents</h3>}
              {active.rows.some((row) => row.kind === "link" || row.id !== "leadMode") && (
                <div className="card">
                  {active.def.id === "notify" && <NotificationsRow on={profile.notifications} note={profile.notificationsNote} onToggle={profile.onToggleNotifications} />}
                  {active.def.id === "lead" && <LeadEngineChoice onChanged={() => void loadEngine()} onPicker={onLeadPicker} />}
                  {active.def.id === "lead" && <LeadPauseRow />}
                  {active.rows.filter((row) => row.kind === "link" || row.id !== "leadMode").map(rowView)}
                  {active.def.id === "accounts" && <AccountsSection usage={usage} />}
                  {active.def.id === "general" && (
                    <div className="row">
                      <div>
                        <span className="name">Check now</span>
                      </div>
                      <div className="ctl">
                        <CheckForUpdates onChecked={onUpdateChecked} />
                      </div>
                    </div>
                  )}
                </div>
              )}
              {active.def.id === "profile" && <ProfileSection name={profile.name} avatar={profile.avatar} onSaveName={profile.onSaveName} onChangeAvatar={profile.onChangeAvatar} />}
              {active.def.id === "profile" && <OwnerProfileSection />}
              {active.def.id === "extensions" && <ExtensionsSection onOpen={profile.onOpenExtensions} />}
              {active.def.id === "gate" && <GateSettings />}
              {active.def.id === "voice" && <TalkSetup />}
              {active.def.id === "voice" && (
                <AdvancedSettings key="voice" what="speech model, language, voices, timings">
                  <VoiceSettings />
                  <SpeakSettings />
                  <TalkSettings />
                </AdvancedSettings>
              )}
              {active.def.id === "phone" && <PhoneSettings />}
              {active.def.id === "lead" && leadMode !== undefined && <ModesPicker value={leadMode.value} disabled={leadMode.locked || state.saving !== null} save={state.save} />}
              {active.def.id === "lead" && <StyleNotesPanel />}
              {active.def.id === "lead" && (
                <AdvancedSettings key="lead" what="notes, messages, what it starts with" note={rowsNote(active.advanced)}>
                  <div className="card">{active.advanced.map(rowView)}</div>
                </AdvancedSettings>
              )}
              {active.def.id === "agents" && (
                <>
                  <h3 className="grp-sub" id="settings-row-providersGroup">
                    Providers <span className="tag beta">Beta</span>
                  </h3>
                  <ProvidersSettings />
                  <JiraSettings />
                  <AdvancedSettings key="agents" what="handover, sleep, queue, trust, per agent, connections" note={rowsNote([...active.advanced, ...kindRows], orgs)}>
                    <div className="card">{active.advanced.map(rowView)}</div>
                    <TrustedOrgsSettings onCount={setOrgs} />
                    {kinds.map((kind) => (
                      <KindSectionView key={kind.kind} section={kind} state={state} />
                    ))}
                    <ConnectionsSection />
                  </AdvancedSettings>
                </>
              )}
              {active.def.id === "about" && <AboutSection version={version} />}
            </section>
          )}
        </div>
      </div>
    </main>
  )
}

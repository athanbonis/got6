import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ItemAction, PanelEntry, PanelGroup, PanelItem, PanelsView } from "../../src/shared/extensions.js"
import type { PanelChip, PanelCount, PanelStrip } from "../../src/shared/panelFields.js"
import type { ExtensionActionResult } from "./extensionActions.js"
import { ExtensionSetup } from "./ExtensionSetup.js"
import { offersSetup, panelLink, panelSections } from "./extensions.js"
import { fetchPanels, refreshPanel } from "./extensionsApi.js"
import { groupHeadId, groupLayout, panelCounts, startHere } from "./panelLayout.js"
import { panelKey, panelsTip, panelTabs, pickTab, readPanelsTab, writePanelsTab, type PanelAttention } from "./panelsDrawer.js"
import "./extensionPanels.css"

// The server runs each panel at most once a minute; asking more often only returns its cached answer.
const POLL_MS = 60_000

// Runs an item's action: progress while it runs, then what came of it.
export type RunExtensionAction = (extension: string, action: ItemAction, progress: (text: string) => void) => Promise<ExtensionActionResult>

// Extensions (beta): the panels, read again every minute and after a setup or refresh. App-wide, so the top bar can count them.
export function usePanels(version: number): { view: PanelsView | null; reload: () => void } {
  const [view, setView] = useState<PanelsView | null>(null)
  // Bumped after a setup or a refresh from a panel, so the panels ask again.
  const [setups, setSetups] = useState(0)
  useEffect(() => {
    let live = true
    const load = async (): Promise<void> => {
      const next = await fetchPanels()
      if (live && next !== null) setView(next)
    }
    void load()
    const timer = window.setInterval(() => void load(), POLL_MS)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [version, setups])
  const reload = useCallback(() => setSetups((count) => count + 1), [])
  return { view, reload }
}

// Shown only while Extensions are on and some panel exists.
export const panelsShown = (view: PanelsView | null): view is PanelsView => view !== null && view.enabled && view.panels.length > 0

type ActionState = { busy: true; text: string } | { busy: false; result: ExtensionActionResult }

interface ActionProps {
  extension: string
  action: ItemAction
  title: string
  run: RunExtensionAction
  engineUp: boolean
  onOpenSpace: (spaceId: string) => void
}

function ActionButton({ extension, action, title, run, engineUp, onOpenSpace }: ActionProps) {
  const [state, setState] = useState<ActionState | null>(null)
  const busy = state?.busy === true
  const start = async (): Promise<void> => {
    setState({ busy: true, text: "Preparing…" })
    const result = await run(extension, action, (text) => setState({ busy: true, text }))
    setState({ busy: false, result })
  }
  return (
    <>
      <button type="button" className={action.primary === true ? "btn small ext-primary" : "btn small"} disabled={!engineUp} aria-disabled={busy || undefined} title={`${action.label}: ${title}, in its own project`} onClick={() => !busy && void start()}>
        {busy ? state.text : action.label}
      </button>
      {state !== null && !state.busy && (
        <span className="small panel-notes" role="status">
          {state.result.ok ? (
            <>
              <button type="button" className="link-button" onClick={() => state.result.ok && onOpenSpace(state.result.spaceId)}>
                Started {state.result.name}.
              </button>
              {state.result.notes.length > 0 && <span className="muted"> {state.result.notes.join(" ")}</span>}
            </>
          ) : (
            <span className="inline-error">{state.result.text}</span>
          )}
        </span>
      )}
    </>
  )
}

type Shared = { extension: string } & Partial<Pick<ActionProps, "run">> & Pick<ActionProps, "engineUp" | "onOpenSpace">

function Actions({ actions, title, ...shared }: Shared & { actions: readonly ItemAction[]; title: string }) {
  const { run } = shared
  if (run === undefined) return null
  return actions.map((action, index) => <ActionButton key={`${index}-${action.action}`} action={action} title={title} {...shared} run={run} />)
}

// The item's "open" button: a filled link to the item's own link, when it has both.
function OpenLink({ item }: { item: PanelItem }) {
  const link = panelLink(item.link)
  if (item.open === undefined || link === null) return null
  return (
    <a className="btn small ext-primary" href={link} target="_blank" rel="noopener noreferrer">
      {item.open}
    </a>
  )
}

const hasOpen = (item: PanelItem): boolean => item.open !== undefined && panelLink(item.link) !== null

function Chip({ chip }: { chip: PanelChip }) {
  return (
    <span className={`ext-chip ${chip.tone}`} data-dot={chip.label !== undefined || undefined}>
      {chip.label !== undefined && <b>{chip.label} </b>}
      {chip.text}
    </span>
  )
}

export function Chips({ chips }: { chips: readonly PanelChip[] }) {
  if (chips.length === 0) return null
  return (
    <span className="ext-chips">
      {chips.map((chip, index) => (
        <Chip key={index} chip={chip} />
      ))}
    </span>
  )
}

function Title({ item, className }: { item: PanelItem; className?: string }) {
  const link = panelLink(item.link)
  return link !== null ? (
    <a className={className} href={link} target="_blank" rel="noopener noreferrer">
      {item.title}
    </a>
  ) : (
    <span className={className}>{item.title}</span>
  )
}

// The item's short label (linked like its title) and its other links, as small mono pills.
function Refs({ item }: { item: PanelItem }) {
  const link = panelLink(item.link)
  return (
    <>
      {item.ref !== undefined &&
        (link !== null ? (
          <a className="ext-ref" href={link} target="_blank" rel="noopener noreferrer">
            {item.ref}
          </a>
        ) : (
          <span className="ext-ref">{item.ref}</span>
        ))}
      {(item.links ?? []).map((entry, index) => {
        const url = panelLink(entry.url)
        return url === null ? null : (
          <a key={index} className="ext-ref" href={url} target="_blank" rel="noopener noreferrer">
            {entry.text}
          </a>
        )
      })}
    </>
  )
}

function Lines({ item }: { item: PanelItem }) {
  return item.lines.map((line, index) => (
    <span key={index} className="muted small panel-notes">
      {line}
    </span>
  ))
}

function Quotes({ item }: { item: PanelItem }) {
  if (item.quotes === undefined) return null
  return (
    <div className="ext-quotes">
      {item.quotes.map((quote, index) => (
        <p key={index} className="ext-quote">
          <b>{quote.who}</b>
          {quote.where !== "" && <span className="muted"> {quote.where}</span>}: “{quote.text}”
        </p>
      ))}
    </div>
  )
}

// As before: one row, chips and actions after the title, lines under it.
function ListItem({ item, ...shared }: Shared & { item: PanelItem }) {
  return (
    <li className="panel-item">
      <Title item={item} className="truncate" />
      <Chips chips={item.chips} />
      <Actions actions={item.actions} title={item.title} {...shared} />
      <Lines item={item} />
    </li>
  )
}

// High emphasis: a card; the first one is where to start.
function Card({ item, first, ...shared }: Shared & { item: PanelItem; first: boolean }) {
  const urgent = item.tone === "bad"
  return (
    <li className={`ext-card${urgent ? " urgent" : ""}${first ? " first" : ""}`}>
      <div className="ext-card-top">
        {first && <span className="ext-start">Start here</span>}
        {item.kind !== undefined && <span className={urgent ? "ext-urgent" : "ext-kind"}>{item.kind}</span>}
        <Refs item={item} />
        {item.age !== undefined && <span className="ext-age">{item.age}</span>}
      </div>
      <p className="ext-card-title">
        <Title item={item} />
      </p>
      {item.chips.length > 0 && (
        <div className="ext-card-chips">
          <Chips chips={item.chips} />
        </div>
      )}
      <Quotes item={item} />
      <Lines item={item} />
      {((shared.run !== undefined && item.actions.length > 0) || hasOpen(item)) && (
        <div className="ext-card-actions">
          <OpenLink item={item} />
          <Actions actions={item.actions} title={item.title} {...shared} />
        </div>
      )}
    </li>
  )
}

// Normal emphasis: a row with a tone rail.
function Row({ item, ...shared }: Shared & { item: PanelItem }) {
  return (
    <li className="ext-row">
      <span className={`ext-rail ${item.tone ?? ""}`} aria-hidden="true" />
      <span className="ext-row-ref">
        <Refs item={item} />
      </span>
      <div className="ext-row-main">
        <Title item={item} className="ext-row-title truncate" />
        {item.kind !== undefined && <span className="ext-kind">{item.kind}</span>}
        <Chips chips={item.chips} />
        <Quotes item={item} />
        <Lines item={item} />
      </div>
      <div className="ext-row-side">
        {item.age !== undefined && <span className="ext-age">{item.age}</span>}
        <OpenLink item={item} />
        <Actions actions={item.actions} title={item.title} {...shared} />
      </div>
    </li>
  )
}

type SectionProps = Shared & { panelId: string; group: PanelGroup | null; items: PanelItem[]; start: PanelItem | null }

function Section({ panelId, group, items, start, ...shared }: SectionProps) {
  const layout = groupLayout(group, items)
  const more = group?.more ?? 0
  const body =
    items.length === 0 && more === 0 ? (
      <p className="muted small">{group?.empty || "Nothing here."}</p>
    ) : layout.look === "cards" ? (
      <ul className="ext-cards">
        {items.map((item, index) => (
          <Card key={`${index}-${item.title}`} item={item} first={item === start} {...shared} />
        ))}
      </ul>
    ) : (
      <ul className={layout.look === "rows" ? "ext-rows" : "panel-list"}>
        {items.map((item, index) =>
          layout.look === "rows" ? <Row key={`${index}-${item.title}`} item={item} {...shared} /> : <ListItem key={`${index}-${item.title}`} item={item} {...shared} />,
        )}
        {more > 0 && (
          <li>
            <span className="ext-chip muted">+{more} more</span>
          </li>
        )}
      </ul>
    )
  if (group === null) return <div>{body}</div>
  const headId = groupHeadId(shared.extension, panelId, group.id)
  const count = items.length + more
  if (layout.folded) {
    return (
      <details className="ext-fold">
        <summary id={headId} tabIndex={-1}>
          {group.title} <span className="muted">· {count}</span>
        </summary>
        {body}
      </details>
    )
  }
  return (
    <div>
      <h3 id={headId} tabIndex={-1} className={`panel-head${group.emphasis === "high" ? " high" : ""}`}>
        {group.title} {group.emphasis !== undefined && <span className="muted small">{count}</span>}
      </h3>
      {body}
    </div>
  )
}

// A count jumps to its group, opening it when folded.
function jumpToGroup(id: string): void {
  const head = document.getElementById(id)
  if (head === null) return
  const fold = head.closest("details")
  if (fold !== null) fold.open = true
  head.scrollIntoView({ block: "nearest" })
  head.focus({ preventScroll: true })
}

function Counts({ counts, extension, panelId }: { counts: readonly PanelCount[]; extension: string; panelId: string }) {
  if (counts.length === 0) return null
  return (
    <ul className="ext-counts" aria-label="Counts">
      {counts.map((entry, index) => {
        const label = (
          <>
            <b>{entry.n}</b> {entry.text}
          </>
        )
        const group = entry.group
        return (
          <li key={index} className={entry.high ? "high" : undefined}>
            {group === null ? (
              <span>{label}</span>
            ) : (
              <button type="button" title="Go to group" onClick={() => jumpToGroup(groupHeadId(extension, panelId, group))}>
                {label}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Strip({ strip }: { strip: PanelStrip }) {
  return (
    <div className="ext-strip" aria-label={strip.label || undefined}>
      {strip.label !== "" && <span className="ext-kind">{strip.label}</span>}
      {strip.entries.map((entry, index) => (
        <span key={index}>
          {entry.lead !== "" && <b>{entry.lead} </b>}
          {entry.text}
          {entry.flag !== "" && <span className="ext-flag"> ({entry.flag})</span>}
        </span>
      ))}
    </div>
  )
}

// Runs the panel again now; the panels are read again once Got6 took it.
function RefreshButton({ panel, label, onDone }: { panel: PanelEntry; label: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const click = async (): Promise<void> => {
    setBusy(true)
    await refreshPanel(panel.extension, panel.id)
    setBusy(false)
    onDone()
  }
  return (
    <button type="button" className="link-button" disabled={busy} onClick={() => void click()}>
      {busy ? "Running…" : label}
    </button>
  )
}

type PanelProps ={ panel: PanelEntry; onSetUp: () => void; onOpen?: (paneId: string) => void } & Omit<Shared, "extension">

// Got6 draws the fixed item shape itself: plain text, https links, chips in fixed tones, declared actions. Never extension HTML.
function Panel({ panel, onSetUp, onOpen, ...rest }: PanelProps) {
  const headingId = `today-ext-${panel.extension}-${panel.id}`
  const { view } = panel
  const shared = { extension: panel.extension, ...rest }
  const chat = panel.chat
  return (
    <section className="today-section ext-panel" aria-labelledby={headingId}>
      <div className="ext-head">
        <h2 id={headingId} tabIndex={-1}>
          {panel.title} <span className="muted small">{panel.extension}</span>
        </h2>
        <div className="ext-tools">
          {chat !== undefined && onOpen !== undefined && (
            <button type="button" className="link-button" onClick={() => onOpen(chat)}>
              Open chat
            </button>
          )}
          {view.ok && view.actions !== undefined && <Actions actions={view.actions} title={panel.title} {...shared} />}
          {panel.refresh !== undefined && <RefreshButton panel={panel} label={panel.refresh} onDone={onSetUp} />}
        </div>
      </div>
      {!view.ok ? (
        <>
          <p className="muted">{view.message}</p>
          {offersSetup(view, panel.setup) && <ExtensionSetup name={panel.extension} label={panel.setup ?? ""} onDone={onSetUp} />}
        </>
      ) : (
        <>
          {view.subtitle !== undefined ? (
            <p className="ext-subline">
              <span>{view.subtitle}</span>
              {view.note !== null && <span className="ext-chip muted">{view.note}</span>}
            </p>
          ) : (
            view.note !== null && <p className="muted small">{view.note}</p>
          )}
          <Counts counts={panelCounts(view)} extension={panel.extension} panelId={panel.id} />
          {view.strip !== undefined && <Strip strip={view.strip} />}
          {panelSections(view.groups, view.items).map(({ group, items }) => (
            <Section key={group?.id ?? ""} panelId={panel.id} group={group} items={items} start={startHere(view)} {...shared} />
          ))}
        </>
      )}
    </section>
  )
}

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function Badge({ attention }: { attention: PanelAttention }) {
  if (attention.level === "quiet") return null
  return <span className={`panels-n ${attention.level}`}>{attention.n}</span>
}

// Top bar: one dot per panel that has something (red: needs you; amber: to look at); the tooltip names each.
export function PanelsButton({ view, open, onToggle }: { view: PanelsView; open: boolean; onToggle: () => void }) {
  const tabs = useMemo(() => panelTabs(view.panels), [view])
  const tip = panelsTip(tabs)
  return (
    <button type="button" className={`btn small panels-btn${open ? " on" : ""}`} aria-pressed={open} aria-label={`Panels: ${tip}`} title={tip} onClick={onToggle}>
      Panels
      {tabs.some((tab) => tab.attention.level !== "quiet") && (
        <span className="panels-dots" aria-hidden="true">
          {tabs.map((tab) => tab.attention.level !== "quiet" && <span key={tab.key} className={`panels-dot ${tab.attention.level}`} />)}
        </span>
      )}
    </button>
  )
}

type DrawerProps = { view: PanelsView; onClose: () => void; onReload: () => void } & Omit<PanelProps, "panel" | "onSetUp">

// A drawer beside the current view: one tab per panel, the open tab remembered here.
export function PanelsDrawer({ view, onClose, onReload, ...rest }: DrawerProps) {
  const tabs = useMemo(() => panelTabs(view.panels), [view])
  const [saved, setSaved] = useState(() => readPanelsTab(storage()))
  const current = pickTab(tabs, saved)
  const panel = view.panels.find((entry) => panelKey(entry) === current)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  }, [])
  const choose = (key: string): void => {
    setSaved(key)
    writePanelsTab(storage(), key)
  }
  return (
    <aside className="panels-drawer" aria-label="Panels">
      <div className="panels-tabs-row">
        <div className="panels-tabs" role="tablist" aria-label="Panels" ref={list}>
          {tabs.map((tab) => (
            <button key={tab.key} type="button" role="tab" id={`panels-tab-${tab.key}`} aria-selected={tab.key === current} aria-controls="panels-body" className={`panels-tab${tab.key === current ? " on" : ""}`} onClick={() => choose(tab.key)}>
              {tab.title} <Badge attention={tab.attention} />
            </button>
          ))}
        </div>
        <button type="button" className="icon-btn panels-close" aria-label="Close panels" title="Close (Esc)" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="panels-body" id="panels-body" role="tabpanel" aria-labelledby={current === null ? undefined : `panels-tab-${current}`}>
        {panel !== undefined && <Panel key={current} panel={panel} onSetUp={onReload} {...rest} />}
      </div>
    </aside>
  )
}

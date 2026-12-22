import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from "react"
import { MINUTE_CHOICES, USD_CHOICES, budgetText, capText, type ResearchBudget, type ResearchView } from "../../src/shared/research.js"
import { BottomSheet } from "./BottomSheet.js"
import type { ExtraLine } from "./Channel.js"
import { MdPreviewChip } from "./MdPreviewChip.js"
import { SystemLineRow } from "./SystemLineRow.js"
import { armResearch, chooseResearch, loadResearch, moreResearch, setResearchDefault, stopResearch, type ResearchPage, type ResearchResult } from "./researchApi.js"
import { capShare, endedLine, lineAt, liveRun, modelName, runningText, usdChip } from "./researchView.js"
import "./placePicker.css"
import "./research.css"

// Research first in the lead chat: the switch, the cap over the box, its sheet, and the cards for each run.

export interface Research {
  page: ResearchPage | null
  reload: () => void
  // A tap's error, shown on its card.
  act: (id: string, run: () => Promise<ResearchResult>) => Promise<void>
  errors: Record<string, string>
  busy: ReadonlySet<string>
}

export function useResearch(): Research {
  const [page, setPage] = useState<ResearchPage | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const reload = useCallback(() => {
    void loadResearch().then((next) => {
      if (next !== null) setPage(next)
    })
  }, [])
  const live = page?.runs.some(liveRun) === true
  useEffect(() => {
    reload()
    const timer = window.setInterval(reload, live ? 3000 : 15000)
    return () => window.clearInterval(timer)
  }, [reload, live])
  const act = useCallback(
    async (id: string, run: () => Promise<ResearchResult>) => {
      setBusy((now) => new Set([...now, id]))
      const result = await run()
      setBusy((now) => new Set([...now].filter((one) => one !== id)))
      setErrors((now) => ({ ...now, [id]: result.ok ? "" : result.error }))
      reload()
    },
    [reload],
  )
  return useMemo(() => ({ page, reload, act, errors, busy }), [page, reload, act, errors, busy])
}

function Lens({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3.5 3.5" />
    </svg>
  )
}

// The switch for the next task: in the "+" tray on a phone, beside the box's other tools on a wide window.
export function ResearchSwitch({ research }: { research: Research }) {
  const page = research.page
  if (page === null || !page.on) return null
  const on = page.armed !== null
  return (
    <button type="button" className={`rf-toggle${on ? " on" : ""}`} aria-pressed={on} title="Look at how others solved this first" disabled={research.busy.has("arm")} onClick={() => void research.act("arm", () => armResearch(on ? null : page.budget))}>
      <Lens />
      <span>Research first</span>
      <span className="rf-dot" aria-hidden="true" />
    </button>
  )
}

// Over the box while the switch is on: the cap for this task; Change opens the sheet.
export function ResearchPill({ research }: { research: Research }) {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const page = research.page
  if (page === null || page.armed === null) return null
  const armed = page.armed
  return (
    <div className="rf-pill">
      <Lens size={13} />
      <span className="rf-pill-text">
        <b>Research first</b> <span className="muted">{budgetText(armed, modelName(page.models, armed.model), page.login)}</span>
      </span>
      <button ref={opener} type="button" className="link small" onClick={() => setOpen(true)}>
        Change
      </button>
      <button type="button" className="icon-btn rf-x" aria-label="Turn research off" onClick={() => void research.act("arm", () => armResearch(null))}>
        <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <path d="m4 4 8 8M12 4l-8 8" />
        </svg>
      </button>
      {open && <BudgetSheet research={research} page={page} start={armed} opener={opener} onClose={() => setOpen(false)} />}
    </div>
  )
}

function Chips<T extends string | number | null>({ items, on, text, pick }: { items: readonly T[]; on: T; text: (item: T) => string; pick: (item: T) => void }) {
  return (
    <div className="mp-chips mp-seg">
      {items.map((item) => (
        <button key={String(item)} type="button" className={`mp-chip${item === on ? " on" : ""}`} aria-pressed={item === on} onClick={() => pick(item)}>
          <span>{text(item)}</span>
        </button>
      ))}
    </div>
  )
}

function BudgetSheet({ research, page, start, opener, onClose }: { research: Research; page: ResearchPage; start: ResearchBudget; opener: RefObject<HTMLElement | null>; onClose: () => void }) {
  const [budget, setBudget] = useState(start)
  const [on, setOn] = useState(true)
  const done = (): void => {
    void research.act("arm", () => armResearch(on ? budget : null))
    onClose()
  }
  const keep = (): void => {
    void research.act("arm", async () => {
      const saved = await setResearchDefault(budget)
      return saved.ok && on ? armResearch(budget) : saved
    })
    onClose()
  }
  return (
    <BottomSheet label="Research first" title={<><b>Research first</b> <span className="muted">· this task</span></>} opener={opener} onClose={onClose}>
      <div className="mp-sheet">
        <div className="rf-row">
          <span>
            <b>Look before building</b>
            <span className="muted small rf-block">An agent checks how others solved this, then writes short notes. The builder reads them first.</span>
          </span>
          <button type="button" className="sw" role="switch" aria-checked={on} aria-label="Research first" onClick={() => setOn(!on)} />
        </div>
        <section className="mp-section">
          <h3 className="mp-label">Spend cap</h3>
          <Chips items={USD_CHOICES} on={budget.usd as (typeof USD_CHOICES)[number]} text={usdChip} pick={(usd) => setBudget({ ...budget, usd })} />
          {page.login && <p className="muted small rf-note">On your login: about {capText(budget.usd, budget.model, true)} of your plan.</p>}
        </section>
        <section className="mp-section">
          <h3 className="mp-label">Time limit</h3>
          <Chips items={MINUTE_CHOICES} on={budget.minutes as (typeof MINUTE_CHOICES)[number]} text={(n) => `${n} min`} pick={(minutes) => setBudget({ ...budget, minutes })} />
        </section>
        {page.models.length > 0 && (
          <section className="mp-section">
            <h3 className="mp-label">Model</h3>
            <Chips items={page.models.map((one) => one.id)} on={budget.model} text={(id) => modelName(page.models, id)} pick={(model) => setBudget({ ...budget, model })} />
          </section>
        )}
        <p className="muted small mp-foot">At the cap it stops, and the builder starts from what it found.</p>
        <div className="mp-actions rf-actions">
          {page.limited !== true && (
            <button type="button" className="link small" onClick={keep}>
              Make this the default
            </button>
          )}
          <button type="button" className="btn primary" onClick={done}>
            Done
          </button>
        </div>
      </div>
    </BottomSheet>
  )
}

function Meter({ view, full = false }: { view: ResearchView; full?: boolean }) {
  const share = capShare(view)
  return (
    <span className={`rf-meter${full ? " full" : ""}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-label="Spent of the cap">
      <span style={{ width: `${Math.round(share * 100)}%` }} />
    </span>
  )
}

function ErrorLine({ text }: { text: string | undefined }) {
  return text ? (
    <p className="inline-error small" role="alert">
      {text}
    </p>
  ) : null
}

function Suggest({ view, research }: { view: ResearchView; research: Research }) {
  const busy = research.busy.has(view.id)
  return (
    <div className="rf-card">
      <p className="rf-card-head">
        <Lens /> <b>Research first?</b>
      </p>
      <p className="small">
        A new feature: {view.topic}. An agent looks at how others built it first, then {view.builder} starts from the notes.
      </p>
      <div className="rf-card-actions">
        <button type="button" className="btn primary" disabled={busy} onClick={() => void research.act(view.id, () => chooseResearch(view.id, "research"))}>
          Research first
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void research.act(view.id, () => chooseResearch(view.id, "build"))}>
          Build now
        </button>
      </div>
      <p className="muted small rf-card-foot">{budgetText(view.budget, view.modelLabel, view.login)}</p>
      <ErrorLine text={research.errors[view.id]} />
    </div>
  )
}

function Running({ view, research, now }: { view: ResearchView; research: Research; now: number }) {
  const text = runningText(view, now)
  return (
    <div className="rf-card">
      <p className="rf-card-head">
        <span className="rf-spin" aria-hidden="true" /> <b>{view.more ? `Researching ${view.topic} a bit more` : `Researching ${view.topic}`}</b>
      </p>
      <div className="rf-spend">
        <span>{text.spend}</span>
        <span className="muted small">{text.time}</span>
      </div>
      <Meter view={view} />
      {view.notes !== null && <MdPreviewChip path={view.notes} />}
      <div className="rf-card-actions">
        <button type="button" className="btn ghost small" disabled={research.busy.has(view.id)} onClick={() => void research.act(view.id, () => stopResearch(view.id))}>
          Stop and write notes
        </button>
      </div>
      <ErrorLine text={research.errors[view.id]} />
    </div>
  )
}

function Capped({ view, research }: { view: ResearchView; research: Research }) {
  const text = runningText(view, view.endedAt ?? view.at)
  return (
    <div className="rf-card warn">
      <p className="rf-card-head">
        <Lens /> <b>{view.end === "time" ? "Research hit its time limit" : "Research hit its cap"}</b>
      </p>
      <div className="rf-spend">
        <span>{text.spend}</span>
        <span className="muted small">{view.budget.minutes} min limit</span>
      </div>
      <Meter view={view} full />
      <p className="small">Notes are from what it found so far. {view.builder} started with them.</p>
      {view.notes !== null && <MdPreviewChip path={view.notes} />}
      <div className="rf-card-actions">
        <button type="button" className="btn ghost small" disabled={research.busy.has(view.id)} onClick={() => void research.act(view.id, () => moreResearch(view.id))}>
          $1 more, then update the notes
        </button>
      </div>
      <ErrorLine text={research.errors[view.id]} />
    </div>
  )
}

function Ended({ view }: { view: ResearchView }) {
  const text = endedLine(view)
  return (
    <div className="rf-ended">
      <ol className="rf-quiet">
        <SystemLineRow line={text.line} full={text.full} at={new Date(lineAt(view)).toISOString()} />
      </ol>
      {view.notes !== null && view.phase === "building" && <MdPreviewChip path={view.notes} />}
    </div>
  )
}

function nodeOf(view: ResearchView, research: Research, now: number): ReactElement {
  if (view.phase === "asked") return <Suggest view={view} research={research} />
  if (view.phase === "researching" || view.more) return <Running view={view} research={research} now={now} />
  if (view.phase === "building" && (view.end === "cap" || view.end === "time")) return <Capped view={view} research={research} />
  return <Ended view={view} />
}

// The runs as lines in the lead chat, by when they last moved.
export function researchLines(research: Research, now: number): readonly ExtraLine[] {
  return (research.page?.runs ?? []).map((view) => ({ key: `research-${view.id}`, at: lineAt(view), node: nodeOf(view, research, now) }))
}

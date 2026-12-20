import { useCallback, useEffect, useState } from "react"
import type { ScheduleView } from "../../src/shared/schedule.js"
import { useContextMenu } from "./ContextMenu.js"
import { JobForm } from "./JobForm.js"
import type { MenuItem } from "./menuTypes.js"
import { RunningList } from "./RunningList.js"
import { addJob, answerMissed, deleteJob, fetchSchedule, pauseJob, runJob, type SchedulerResult } from "./schedulerApi.js"
import { sideJobRows, sideJobsNeedYou, type SideJobAction, type SideJobRow } from "./sideJobs.js"
import { useVisible } from "./useVisible.js"

const REFRESH_MS = 5000

function ClockGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="10" cy="10" r="7" />
      <path d="M10 6v4l2.5 2" />
    </svg>
  )
}

// What each row action says and does.
function menuItem(action: SideJobAction, row: SideJobRow, act: (work: () => Promise<SchedulerResult>) => void): MenuItem {
  switch (action) {
    case "run":
      return { label: "Run now", icon: "command", onSelect: () => act(() => (row.needs ? answerMissed(row.id, "run") : runJob(row.id))) }
    case "skip":
      return { label: "Skip", icon: "close", onSelect: () => act(() => answerMissed(row.id, "skip")) }
    case "pause":
      return { label: "Pause", icon: "pause", onSelect: () => act(() => pauseJob(row.id, true)) }
    case "resume":
      return { label: "Resume", icon: "resume", onSelect: () => act(() => pauseJob(row.id, false)) }
    case "cancel":
      return { label: "Cancel", icon: "close", danger: true, onSelect: () => act(() => deleteJob(row.id)) }
    case "delete":
      return { label: "Delete", icon: "trash", danger: true, onSelect: () => window.confirm("Delete this job?") && act(() => deleteJob(row.id)) }
  }
}

function JobRow({ row, act }: { row: SideJobRow; act: (work: () => Promise<SchedulerResult>) => void }) {
  const menu = useContextMenu(() => ({ label: row.name, items: row.actions.map((action) => menuItem(action, row, act)) }))
  return (
    <li>
      <button type="button" className={`nav-item${row.quiet ? " quiet" : ""}`} title={row.title} aria-label={row.title} aria-haspopup="menu" onClick={menu.onOpenClick} onContextMenu={menu.onContextMenu} onKeyDown={menu.onKeyDown}>
        <span className="truncate">
          <span className="item-emoji nav-icon" aria-hidden="true">
            <ClockGlyph />
          </span>
          {row.name}
        </span>
        {row.needs ? <span className="badge side-job-missed">{row.note}</span> : <span className="muted small">{row.note}</span>}
      </button>
    </li>
  )
}

// The schedule, refreshed while the page is on screen, and the row actions.
function useSideJobs() {
  const visible = useVisible()
  const [view, setView] = useState<ScheduleView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [adding, setAdding] = useState(false)
  const load = useCallback(async (): Promise<void> => {
    const next = await fetchSchedule()
    if (next !== null) setView(next)
  }, [])
  useEffect(() => {
    if (!visible) return
    void load()
    const timer = window.setInterval(() => void load(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [load, visible])
  const act = async (work: () => Promise<SchedulerResult>): Promise<boolean> => {
    setBusy(true)
    const result = await work()
    setBusy(false)
    setError(result.ok ? "" : result.message)
    await load()
    return result.ok
  }
  const rows = view === null ? null : sideJobRows(view, new Date())
  const form = adding ? <JobForm busy={busy} onCancel={() => setAdding(false)} onSave={(input) => void act(() => addJob(input)).then((ok) => ok && setAdding(false))} /> : null
  return { rows, act, error, adding, setAdding, form }
}

function JobError({ error }: { error: string }) {
  if (error === "") return null
  return (
    <p className="inline-error side-hint" role="alert">
      {error}
    </p>
  )
}

// Scheduled jobs in the sidebar: a row for each one that still matters (see sideJobs), its actions in the row's menu.
// With none, only the heading and its + stay. What agents left running follows.
export function SidebarJobs() {
  const { rows, act, error, adding, setAdding, form } = useSideJobs()
  if (rows === null) return null
  return (
    <section aria-label="Scheduled jobs">
      <div className="group-head side-top">
        <h2 className="side-heading">Scheduled</h2>
        <button type="button" className="icon-btn group-menu-btn" aria-expanded={adding} aria-label="Add a scheduled job" title="Add a scheduled job" onClick={() => setAdding(!adding)}>
          +
        </button>
      </div>
      {rows.length > 0 && (
        <ul className="side-list">
          {rows.map((row) => (
            <JobRow key={row.key} row={row} act={(work) => void act(work)} />
          ))}
        </ul>
      )}
      <JobError error={error} />
      {form !== null && <div className="side-job-form">{form}</div>}
      <RunningList />
    </section>
  )
}

function RailJobRow({ row, act }: { row: SideJobRow; act: (work: () => Promise<SchedulerResult>) => void }) {
  const menu = useContextMenu(() => ({ label: row.name, items: row.actions.map((action) => menuItem(action, row, act)) }))
  return (
    <li>
      <button type="button" className={`lead-pj lead-job${row.quiet ? " quiet" : ""}`} title={row.title} aria-label={row.title} aria-haspopup="menu" onClick={menu.onOpenClick} onContextMenu={menu.onContextMenu} onKeyDown={menu.onKeyDown}>
        <span className="lead-em lead-job-ic" aria-hidden="true">
          <ClockGlyph />
        </span>
        <span className="lead-job-nm">{row.name}</span>
        <span className={`lead-pj-n${row.needs ? " needs" : ""}`}>{row.note}</span>
        <span aria-hidden="true" />
      </button>
    </li>
  )
}

// Desktop: Scheduled in the projects rail, under the projects. Folded, a clock with a dot when a missed or failed one waits; it opens the rail.
export function RailJobs({ folded, onUnfold }: { folded: boolean; onUnfold: () => void }) {
  const { rows, act, error, adding, setAdding, form } = useSideJobs()
  if (rows === null) return null
  if (folded) {
    const dot = sideJobsNeedYou(rows)
    const label = dot ? "Scheduled: one needs you" : "Scheduled"
    return (
      <button type="button" className="lead-pj-add lead-rail-jobs" aria-label={label} title={label} onClick={onUnfold}>
        <span className="lead-em" aria-hidden="true">
          <ClockGlyph />
          {dot && <span className="lead-st lead-badge needs" />}
        </span>
      </button>
    )
  }
  return (
    <section className="lead-rail-sec" aria-label="Scheduled jobs">
      <div className="lead-rail-h">
        <span>Scheduled</span>
        <button type="button" className="icon-btn lead-rail-plus" aria-expanded={adding} aria-label="Add a scheduled job" title="Add a scheduled job" onClick={() => setAdding(!adding)}>
          +
        </button>
      </div>
      {rows.length > 0 && (
        <ul className="lead-rail-list">
          {rows.map((row) => (
            <RailJobRow key={row.key} row={row} act={(work) => void act(work)} />
          ))}
        </ul>
      )}
      <JobError error={error} />
      {form !== null && <div className="side-job-form">{form}</div>}
      <RunningList />
    </section>
  )
}

import { useCallback, useEffect, useState } from "react"
import type { ScheduleView } from "../../src/shared/schedule.js"
import { useContextMenu } from "./ContextMenu.js"
import { JobForm } from "./JobForm.js"
import type { MenuItem } from "./menuTypes.js"
import { RunningList } from "./RunningList.js"
import { addJob, answerMissed, deleteJob, fetchSchedule, pauseJob, runJob, type SchedulerResult } from "./schedulerApi.js"
import { sideJobRows, type SideJobAction, type SideJobRow } from "./sideJobs.js"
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

// Scheduled jobs in the sidebar: a row each, its actions in the row's menu; + adds one. What agents left running follows.
export function SidebarJobs() {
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
  if (view === null) return null
  const rows = sideJobRows(view, new Date())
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
      {rows.length === 0 && !adding && <p className="side-hint muted small">No scheduled jobs.</p>}
      {error !== "" && (
        <p className="inline-error side-hint" role="alert">
          {error}
        </p>
      )}
      {adding && (
        <div className="side-job-form">
          <JobForm busy={busy} onCancel={() => setAdding(false)} onSave={(input) => void act(() => addJob(input)).then((ok) => ok && setAdding(false))} />
        </div>
      )}
      <RunningList />
    </section>
  )
}

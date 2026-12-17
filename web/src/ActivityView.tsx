import { useEffect, useState, type ReactNode } from "react"
import { layoutMode } from "./layout.js"
import { ACTIVITY_TABS, tabName } from "./activityTabs.js"
import { fetchSchedule } from "./schedulerApi.js"
import { useVisible } from "./useVisible.js"
import { doneBursts } from "./leadChat.js"
import { EventRow, useDone } from "./LeadEvents.js"
import { RunningList } from "./RunningList.js"
import { BackButton } from "./PhoneSpace.js"
import { SchedulerPanel } from "./SchedulerPanel.js"
import "./activityTabs.css"
import { readActivityMode, writeActivityMode, type ActivityMode } from "./liveGraphPref.js"

const MISSED_REFRESH_MS = 15_000

// Missed scheduled runs, for the dot on the Jobs tab; checked while the page shows.
function useMissedRuns(): number {
  const visible = useVisible()
  const [missed, setMissed] = useState(0)
  useEffect(() => {
    if (!visible) return
    let alive = true
    const load = (): void => {
      void fetchSchedule().then((view) => alive && view !== null && setMissed(view.missed.length))
    }
    load()
    const timer = window.setInterval(load, MISSED_REFRESH_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [visible])
  return missed
}

// Tabs: Live (the graph, the default; on a phone List is, the graph is too small to read there), List (what agents said, and beside it what the lead did), Usage (a link to the Usage page) and Jobs (scheduled jobs and what agents left running).
export function ActivityView({ list, live, leadName, onOpenAgent, onOpenSpace, onOpenUsage, onBack }: { list: ReactNode; live?: ReactNode; leadName: string; onOpenAgent: (paneId: string) => void; onOpenSpace: (workspaceId: string) => void; onOpenUsage: () => void; onBack?: () => void }) {
  const [mode, setMode] = useState<ActivityMode>(() => readActivityMode(undefined, layoutMode(window.innerWidth) === "compact" ? "list" : "live"))
  const show = live === undefined && mode === "live" ? "list" : mode
  const choose = (next: ActivityMode): void => {
    writeActivityMode(next)
    setMode(next)
  }
  const missed = useMissedRuns()
  const entries = useDone()
  const bursts = doneBursts(entries)
  return (
    <main className="channel activity-page" aria-label="Activity">
      <header className="channel-head">
        {onBack && <BackButton label="Back to all spaces" onClick={onBack} />}
        <h1>Activity</h1>
        <div className="segmented activity-mode" role="radiogroup" aria-label="View">
          {ACTIVITY_TABS.filter(([option]) => option !== "live" || live !== undefined).map(([option, label]) => (
            <button key={option} type="button" role="radio" aria-checked={show === option} aria-label={tabName(option, label, missed)} onClick={() => choose(option)}>
              {label}
              {option === "jobs" && missed > 0 && <i className="activity-tab-dot" aria-hidden="true" />}
            </button>
          ))}
        </div>
      </header>
      {show === "usage" && (
        <div className="activity-tab activity-usage">
          <p className="muted">
            Tokens, limits and resources now have a page of their own.{" "}
            <button type="button" className="link-button" onClick={onOpenUsage}>
              Open Usage
            </button>
          </p>
        </div>
      )}
      {show === "jobs" && (
        <div className="activity-tab activity-jobs">
          <SchedulerPanel />
          <RunningList />
        </div>
      )}
      {show === "live" && <div className="activity-live">{live}</div>}
      {show === "list" && (
      <div className="activity-page-body">
        {list}
        <section className="activity-lead" aria-label={`What ${leadName} did`}>
          <h2 className="side-heading">What {leadName} did</h2>
          {bursts.length === 0 ? (
            <p className="muted small pad">Nothing yet.</p>
          ) : (
            <ul className="activity-lead-list">
              {bursts.map((burst, index) => (
                <li key={`${burst[0].at}-${index}`}>
                  {burst.length === 1 ? (
                    <EventRow entry={burst[0]} onOpenAgent={onOpenAgent} onOpenSpace={onOpenSpace} />
                  ) : (
                    // Rows that landed together: one group, one time.
                    <div className="lead-ev-burst" role="group" aria-label={`${burst.length} updates`}>
                      {burst.map((entry, row) => (
                        <EventRow key={`${entry.at}-${row}`} entry={entry} onOpenAgent={onOpenAgent} onOpenSpace={onOpenSpace} time={row === 0} />
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      )}
    </main>
  )
}

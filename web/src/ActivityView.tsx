import { useState, type ReactNode } from "react"
import { doneBursts } from "./leadChat.js"
import { EventRow, useDone } from "./LeadEvents.js"
import { ResourcesReadout } from "./ResourcesReadout.js"
import { TokenReadout } from "./TokenReadout.js"
import { RunningList } from "./RunningList.js"
import { SchedulerPanel } from "./SchedulerPanel.js"
import { readActivityMode, writeActivityMode, type ActivityMode } from "./liveGraphPref.js"

// Live (the graph, the default) or List (what agents said, and beside it what the lead did, newest first).
export function ActivityView({ list, live, leadName, onOpenAgent, onOpenSpace }: { list: ReactNode; live?: ReactNode; leadName: string; onOpenAgent: (paneId: string) => void; onOpenSpace: (workspaceId: string) => void }) {
  const [mode, setMode] = useState<ActivityMode>(readActivityMode)
  const show = live === undefined ? "list" : mode
  const choose = (next: ActivityMode): void => {
    writeActivityMode(next)
    setMode(next)
  }
  const entries = useDone()
  const bursts = doneBursts(entries)
  return (
    <main className="channel activity-page" aria-label="Activity">
      <header className="channel-head">
        <h1>Activity</h1>
        {live !== undefined && (
          <div className="segmented activity-mode" role="radiogroup" aria-label="View">
            {(["live", "list"] as const).map((option) => (
              <button key={option} type="button" role="radio" aria-checked={show === option} onClick={() => choose(option)}>
                {option === "live" ? "Live" : "List"}
              </button>
            ))}
          </div>
        )}
      </header>
      <TokenReadout />
      <ResourcesReadout />
      <RunningList />
      <SchedulerPanel />
      {show === "live" ? (
        <div className="activity-live">{live}</div>
      ) : (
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

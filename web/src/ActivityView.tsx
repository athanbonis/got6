import type { ReactNode } from "react"
import { doneBursts } from "./leadChat.js"
import { EventRow, useDone } from "./LeadEvents.js"
import { BackButton } from "./PhoneSpace.js"

// What agents said, and beside it what the lead did. Scheduled jobs are in the sidebar; usage has its own page.
export function ActivityView({ list, leadName, onOpenAgent, onOpenSpace, onBack }: { list: ReactNode; leadName: string; onOpenAgent: (paneId: string) => void; onOpenSpace: (workspaceId: string) => void; onBack?: () => void }) {
  const entries = useDone()
  const bursts = doneBursts(entries)
  return (
    <main className="channel activity-page" aria-label="Activity">
      <header className="channel-head">
        {onBack && <BackButton label="Back to Lead" onClick={onBack} />}
        <h1>Activity</h1>
      </header>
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
    </main>
  )
}

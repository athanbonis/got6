import { useEffect, useMemo, useState } from "react"
import type { Agent, Message } from "../../src/shared/types.js"
import { grewNote, jobGroups, runningFor, stepLabel, stepPercent, tookText, type ProgressJob } from "./progress.js"
import { useVisible } from "./useVisible.js"
import "./progress.css"

function useMinute(): number {
  const visible = useVisible()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!visible) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [visible])
  return now
}

function Bar({ percent, small }: { percent: number; small?: boolean }) {
  return (
    <div className={`pg-bar${small ? " sm" : ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <i style={{ width: `${percent}%` }} />
    </div>
  )
}

function RunningJob({ job, now }: { job: ProgressJob; now: number }) {
  const running = runningFor(job, now)
  const percent = stepPercent(job.steps)
  const grew = job.steps ? grewNote(job.steps) : null
  return (
    <li className="pg-job">
      <div className="pg-row">
        <span className="pg-name">
          <span className="pg-dot" aria-hidden="true" />
          {job.name}
        </span>
        <span className="pg-agent">
          {job.kind}
          {running !== null && ` · running ${running}`}
        </span>
      </div>
      {job.steps && percent !== null ? (
        <>
          <Bar percent={percent} />
          <div className="pg-now">
            {stepLabel(job.steps)}
            {job.steps.now && (
              <>
                {" "}
                <em>· now:</em> {job.steps.now}
              </>
            )}
          </div>
          {grew !== null && <div className="pg-fine">{grew}</div>}
        </>
      ) : (
        <div className="pg-nolist">No step list yet</div>
      )}
      {job.helpers.length > 0 && (
        <div className="pg-help">
          <div className="pg-row">
            <span className="pg-muted">
              {job.helpers.length} helper{job.helpers.length === 1 ? "" : "s"} running
            </span>
            <span className="pg-agent">no step list</span>
          </div>
        </div>
      )}
    </li>
  )
}

function DoneJob({ job }: { job: ProgressJob }) {
  const took = tookText(job)
  return (
    <li className="pg-donejob">
      <span className="pg-tick" aria-hidden="true">
        &#10003;
      </span>
      <span>{job.name}</span>
      <span className="pg-fine">{[job.kind, job.steps ? stepLabel(job.steps) : null, took === null ? null : `took ${took}`].filter((part) => part !== null).join(" · ")}</span>
    </li>
  )
}

interface ProgressPanelProps {
  agents: readonly Agent[]
  messages: readonly Message[]
  kinds: Readonly<Record<string, string>>
}

// A space's Progress tab: running jobs with their steps, then finished ones for an hour, then one "Done today" line.
export function ProgressPanel({ agents, messages, kinds }: ProgressPanelProps) {
  const now = useMinute()
  const groups = useMemo(() => jobGroups(agents, messages, kinds, now), [agents, messages, kinds, now])
  const [open, setOpen] = useState(false)
  const nothing = groups.running.length === 0 && groups.recent.length === 0 && groups.today.length === 0
  return (
    <div className="pg">
      {nothing && <p className="pg-muted">Nothing running here. Jobs show up when an agent starts working.</p>}
      {groups.running.length > 0 && (
        <ul className="pg-list" aria-label="Running">
          {groups.running.map((job) => (
            <RunningJob key={job.paneId} job={job} now={now} />
          ))}
        </ul>
      )}
      {groups.recent.length > 0 && (
        <>
          <p className="pg-fine pg-gap">Finished jobs stay listed for 1 hour.</p>
          <ul className="pg-list" aria-label="Finished">
            {groups.recent.map((job) => (
              <DoneJob key={job.paneId} job={job} />
            ))}
          </ul>
        </>
      )}
      {groups.today.length > 0 && (
        <>
          <button type="button" className="pg-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
            Done today · {groups.today.length} job{groups.today.length === 1 ? "" : "s"} {open ? "▾" : "▸"}
          </button>
          {open && (
            <ul className="pg-list" aria-label="Done today">
              {groups.today.map((job) => (
                <DoneJob key={job.paneId} job={job} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

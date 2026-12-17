import { Fragment, useEffect, useMemo, useState } from "react"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Agent, Message, PendingPermission, Space } from "../../src/shared/types.js"
import { checklistOf, grewNote, jobGroups, runningFor, stepLabel, stepPercent, type ProgressJob } from "./progress.js"
import { chainOf, doneRows, followUpRows, jobMeta, linkParts, queuedRows, spaceRepo, waitingRows, type WaitingRow } from "./progressView.js"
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

function Checklist({ job }: { job: ProgressJob }) {
  const [open, setOpen] = useState(false)
  const list = checklistOf(job.steps, open)
  if (list === null) return null
  return (
    <>
      <ul className="pg-steps" aria-label={`${job.name}'s steps`}>
        {list.rows.map((item, index) => (
          <li key={`${index}:${item.text}`} className={`pg-step ${item.state}`} aria-current={item.state === "now" ? "step" : undefined}>
            <span className="pg-step-ic" aria-hidden="true" />
            <span className="pg-step-text">
              {item.state === "done" && <span className="visually-hidden">Done: </span>}
              {item.text}
            </span>
          </li>
        ))}
      </ul>
      {(list.hidden > 0 || open) && (
        <button type="button" className="pg-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : `Show ${list.hidden} more`}
        </button>
      )}
    </>
  )
}

function Linked({ text, repo }: { text: string; repo: string | null }) {
  return (
    <>
      {linkParts(text, repo).map((part, index) =>
        part.href === undefined ? (
          <span key={index}>{part.text}</span>
        ) : (
          <a key={index} href={part.href} target="_blank" rel="noreferrer">
            {part.text}
          </a>
        ),
      )}
    </>
  )
}

function RunningJob({ job, now }: { job: ProgressJob; now: number }) {
  const [open, setOpen] = useState(false)
  const running = runningFor(job, now)
  const percent = stepPercent(job.steps)
  const grew = job.steps ? grewNote(job.steps) : null
  const listed = job.steps?.items !== undefined && job.steps.items.length > 0
  return (
    <li className={`pg-job${open ? " open" : ""}`}>
      <button type="button" className="pg-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg className="pg-chev" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M4 2l4 4-4 4" />
        </svg>
        <span className="pg-main">
          <span className="pg-name">{job.name}</span>
          <span className="pg-sub">{jobMeta(job)}</span>
        </span>
        {running !== null && <span className="pg-meta">{running}</span>}
      </button>
      {open && (
        <div className="pg-detail">
          {listed && percent !== null ? (
            <>
              <Bar percent={percent} small />
              <Checklist job={job} />
              {grew !== null && <div className="pg-fine">{grew}</div>}
            </>
          ) : job.steps && percent !== null ? (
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
        </div>
      )}
    </li>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (count === 0) return null
  return (
    <section className="pg-group" aria-label={title}>
      <h3>
        {title}
        <i>{count}</i>
      </h3>
      {children}
    </section>
  )
}

interface ProgressPanelProps {
  space: Space
  agents: readonly Agent[]
  messages: readonly Message[]
  kinds: Readonly<Record<string, string>>
  decisions: readonly Decision[]
  asks: readonly PendingPermission[]
  // Opens the card or ask in Messages.
  onOpenWaiting: (row: WaitingRow) => void
}

// A space's Progress tab: what runs now, what is next (the lead's plan, queued messages, follow-ups), what waits on
// the owner, and what finished today. A group with nothing in it is not drawn.
export function ProgressPanel({ space, agents, messages, kinds, decisions, asks, onOpenWaiting }: ProgressPanelProps) {
  const now = useMinute()
  const groups = useMemo(() => jobGroups(agents, messages, kinds, now), [agents, messages, kinds, now])
  const repo = spaceRepo(space)
  const chain = chainOf(space.plan)
  const queued = queuedRows(agents)
  const followUps = followUpRows(space.followUps)
  const waiting = waitingRows({ spaceId: space.id, agents, asks, decisions })
  const done = doneRows(groups)
  const nextCount = (chain.length > 0 ? 1 : 0) + queued.length + followUps.length
  const nothing = groups.running.length === 0 && nextCount === 0 && waiting.length === 0 && done.length === 0
  return (
    <div className="pg">
      {nothing && <p className="pg-muted">Nothing running here. Jobs show up when an agent starts working.</p>}
      <Group title="Now" count={groups.running.length}>
        <ul className="pg-list">
          {groups.running.map((job) => (
            <RunningJob key={job.paneId} job={job} now={now} />
          ))}
        </ul>
      </Group>
      <Group title="Next" count={nextCount}>
        <ul className="pg-list">
          {queued.map((row) => (
            <li key={row.key} className="pg-line">
              <span className="pg-main">
                <span className="pg-sub">to</span> <b>{row.to}</b>: <Linked text={row.text} repo={repo} />
              </span>
              <span className="pg-meta">queued</span>
            </li>
          ))}
          {followUps.map((row) => (
            <li key={row.key} className="pg-line">
              <span className="pg-main">
                <Linked text={row.line} repo={repo} />
              </span>
              <span className="pg-meta">{row.held ? "held" : "waiting"}</span>
            </li>
          ))}
          {chain.length > 0 && (
            <li className="pg-chain" aria-label="Lead plan">
              <span className="pg-lbl">Lead plan</span>
              {chain.map((step, index) => (
                <Fragment key={index}>
                  {index > 0 && (
                    <span className="pg-arrow" aria-hidden="true">
                      →
                    </span>
                  )}
                  <span className={`pg-step-chain ${step.state}${step.current ? " cur" : ""}`} aria-current={step.current ? "step" : undefined}>
                    {step.state === "done" && <span className="visually-hidden">Done: </span>}
                    {step.state === "failed" && <span className="visually-hidden">Failed: </span>}
                    {step.href === null ? (
                      step.text
                    ) : (
                      <a href={step.href} target="_blank" rel="noreferrer">
                        {step.text}
                      </a>
                    )}
                  </span>
                </Fragment>
              ))}
            </li>
          )}
        </ul>
      </Group>
      <Group title="Waiting on you" count={waiting.length}>
        <ul className="pg-list">
          {waiting.map((row) => (
            <li key={row.key} className="pg-line pg-ask">
              <span className="pg-q" aria-hidden="true" />
              <span className="pg-main">
                <b>{row.who}</b>: <Linked text={row.title} repo={repo} />
              </span>
              <button type="button" className="pg-go" aria-label={`${row.action}: ${row.who}, ${row.title}`} onClick={() => onOpenWaiting(row)}>
                {row.action}
              </button>
            </li>
          ))}
        </ul>
      </Group>
      <Group title="Done today" count={done.length}>
        <ul className="pg-list">
          {done.map((row) => (
            <li key={row.key} className="pg-line pg-done">
              <span className="pg-time">{row.time}</span>
              <span className="pg-main">
                <span className="visually-hidden">Done: </span>
                <Linked text={row.text} repo={repo} />
              </span>
            </li>
          ))}
        </ul>
      </Group>
    </div>
  )
}

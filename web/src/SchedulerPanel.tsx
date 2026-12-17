import { withDeviceClock } from "./format.js"
import { useCallback, useEffect, useState } from "react"
import { followUpLine, followUpState, type FollowUp } from "../../src/shared/followUp.js"
import { describeSchedule, MAX_MESSAGE, MAX_NAME, type Job, type MissedRun } from "../../src/shared/schedule.js"
import { addJob, answerMissed, deleteJob, fetchSchedule, pauseJob, runJob, type SchedulerResult } from "./schedulerApi.js"
import { emptyForm, EVERY_CHOICES, formInput, whenText, type JobForm, type Repeat } from "./schedulerForm.js"
import "./scheduler.css"

const REFRESH_MS = 5000
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const REPEATS: ReadonlyArray<readonly [Repeat, string]> = [
  ["once", "Once"],
  ["daily", "Every day"],
  ["weekdays", "Weekdays"],
  ["weekly", "Every week"],
  ["every", "Every few minutes"],
]

// Scheduled jobs: missed runs, the list and an add form. Jobs only wake the lead with a message.
export function SchedulerPanel() {
  const [view, setView] = useState<{ jobs: Job[]; missed: MissedRun[]; followUps: FollowUp[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [form, setForm] = useState<JobForm | null>(null)
  const load = useCallback(async (): Promise<void> => {
    const next = await fetchSchedule()
    if (next !== null) setView(next)
  }, [])
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [load])
  const act = async (work: () => Promise<SchedulerResult>): Promise<boolean> => {
    setBusy(true)
    const result = await work()
    setBusy(false)
    setError(result.ok ? "" : result.message)
    await load()
    return result.ok
  }
  if (view === null) return null
  const names = new Map(view.jobs.map((job) => [job.id, job.name]))
  const input = form === null ? null : formInput(form)
  return (
    <section className="scheduler" aria-label="Scheduled jobs">
      <h2 className="side-heading">Scheduled jobs</h2>
      {view.missed.length > 0 && (
        <div className="scheduler-missed" role="group" aria-label="Missed runs">
          <p className="small">These runs were missed while Got6 was off. Nothing is sent until you choose.</p>
          <ul className="scheduler-list small">
            {view.missed.map((missed) => (
              <li key={`${missed.jobId}:${missed.dueAt}`}>
                <span className="scheduler-name">{names.get(missed.jobId) ?? "Job"}</span>
                <span className="muted">due {whenText(missed.dueAt)}</span>
                <span className="scheduler-row-acts">
                <button type="button" className="act primary" disabled={busy} onClick={() => void act(() => answerMissed(missed.jobId, "run"))}>
                  Run now
                </button>
                <button type="button" className="act" disabled={busy} onClick={() => void act(() => answerMissed(missed.jobId, "skip"))}>
                  Skip
                </button>
                </span>
              </li>
            ))}
          </ul>
          {view.missed.length > 1 && (
            <div className="scheduler-actions">
              <button type="button" className="act primary" disabled={busy} onClick={() => void act(() => answerMissed("all", "run"))}>
                Run all
              </button>
              <button type="button" className="act" disabled={busy} onClick={() => void act(() => answerMissed("all", "skip"))}>
                Skip all
              </button>
            </div>
          )}
        </div>
      )}
      {view.jobs.length === 0 ? (
        <p className="muted small">No scheduled jobs.</p>
      ) : (
        <ul className="scheduler-list small">
          {view.jobs.map((job) => (
            <JobRow key={job.id} job={job} busy={busy} onAct={act} />
          ))}
        </ul>
      )}
      {view.followUps.length > 0 && (
        <ul className="scheduler-list small" aria-label="Follow-ups">
          {view.followUps.map((followUp) => (
            <FollowUpRow key={followUp.id} followUp={followUp} busy={busy} onAct={act} />
          ))}
        </ul>
      )}
      {error !== "" && (
        <p className="small scheduler-error" role="alert">
          {error}
        </p>
      )}
      {form === null ? (
        <button type="button" className="act add" onClick={() => setForm(emptyForm(new Date()))}>
          + Add job
        </button>
      ) : (
        <form
          className="scheduler-form small"
          onSubmit={(event) => {
            event.preventDefault()
            if (input === null) return
            void act(() => addJob(input)).then((ok) => ok && setForm(null))
          }}
        >
          <label>
            Name
            <input value={form.name} maxLength={MAX_NAME} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </label>
          <label>
            Message to the lead
            <textarea value={form.message} maxLength={MAX_MESSAGE} rows={3} onChange={(event) => setForm({ ...form, message: event.target.value })} />
          </label>
          <label>
            Repeat
            <select value={form.repeat} onChange={(event) => setForm({ ...form, repeat: REPEATS.find(([value]) => value === event.target.value)?.[0] ?? form.repeat })}>
              {REPEATS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {form.repeat === "once" && (
            <label>
              Date
              <input type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
            </label>
          )}
          {form.repeat === "weekly" && (
            <label>
              Day
              <select value={form.weekday} onChange={(event) => setForm({ ...form, weekday: Number(event.target.value) })}>
                {DAYS.map((day, index) => (
                  <option key={day} value={index}>
                    {day}
                  </option>
                ))}
              </select>
            </label>
          )}
          {form.repeat === "every" ? (
            <label>
              Every
              <select value={form.every} onChange={(event) => setForm({ ...form, every: Number(event.target.value) })}>
                {EVERY_CHOICES.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} minutes
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              Time (this computer's time)
              <input type="time" value={form.time} onChange={(event) => setForm({ ...form, time: event.target.value })} />
            </label>
          )}
          <div className="scheduler-actions">
            <button type="submit" className="act primary" disabled={busy || input === null}>
              Save
            </button>
            <button type="button" className="act" onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

function FollowUpRow({ followUp, busy, onAct }: { followUp: FollowUp; busy: boolean; onAct: (work: () => Promise<SchedulerResult>) => Promise<boolean> }) {
  const waiting = followUp.finishedAt === undefined
  return (
    <li className={waiting ? undefined : "quiet"}>
      <span className="scheduler-name">
        <strong>{followUpLine(followUp)}</strong>
        <span className="scheduler-badge muted">By lead</span>
      </span>
      <span className="muted">{followUpState(followUp)}</span>
      <span className="scheduler-row-acts">
        <button type="button" className="act danger" disabled={busy} onClick={() => void onAct(() => deleteJob(followUp.id))}>
          {waiting ? "Cancel" : "Delete"}
        </button>
      </span>
    </li>
  )
}

function JobRow({ job, busy, onAct }: { job: Job; busy: boolean; onAct: (work: () => Promise<SchedulerResult>) => Promise<boolean> }) {
  const finished = job.finishedAt !== undefined
  const once = job.schedule.type === "once"
  const state = finished ? "done" : job.paused ? "paused" : job.nextRun === null ? "no next run" : `next ${whenText(job.nextRun)}`
  return (
    <li className={finished || job.paused ? "quiet" : undefined}>
      <span className="scheduler-name">
        <strong>{job.name}</strong>
        {job.by === "lead" && <span className="scheduler-badge muted">By lead</span>}
      </span>
      <span className="muted">
        {withDeviceClock(describeSchedule(job.schedule))} · {state}
      </span>
      <span className="scheduler-row-acts">
      {!finished && (
        <button type="button" className="act" disabled={busy} onClick={() => void onAct(() => runJob(job.id))}>
          Run now
        </button>
      )}
      {!finished && !(once && job.nextRun === null) && (
        <button type="button" className="act" disabled={busy} onClick={() => void onAct(() => pauseJob(job.id, !job.paused))}>
          {job.paused ? "Resume" : "Pause"}
        </button>
      )}
      <button type="button" className="act danger" disabled={busy} onClick={() => window.confirm("Delete this job?") && void onAct(() => deleteJob(job.id))}>
        Delete
      </button>
      </span>
    </li>
  )
}

import { followUpLine } from "../../shared/followUp.js"
import { describeSchedule, MAX_LEAD_JOBS, type ScheduleView } from "../../shared/schedule.js"

// scheduled_jobs: the lead lists, pauses, resumes or deletes its own jobs and follow-ups. Owner-made jobs are never
// shown or touched. Pure apart from the scheduler calls it is given.

export const JOB_ACTIONS = ["list", "pause", "resume", "delete"] as const
export type JobAction = (typeof JOB_ACTIONS)[number]

export interface ScheduledJobsApi {
  view: () => ScheduleView
  setPaused: (id: string, paused: boolean) => { ok: true } | { ok: false; error: string }
  remove: (id: string) => { ok: true } | { ok: false; error: string }
}

// changed: the Done line, only when something changed.
export type ScheduledJobsResult = { ok: true; text: string; changed?: string } | { ok: false; error: string }

const isAction = (value: unknown): value is JobAction => typeof value === "string" && (JOB_ACTIONS as readonly string[]).includes(value)

// The lead's live jobs and waiting follow-ups, one line each.
export function scheduledJobLines(view: ScheduleView): string[] {
  const jobs = view.jobs
    .filter((job) => job.by === "lead" && job.finishedAt === undefined)
    .map((job) => `${job.id} job "${job.name}": ${describeSchedule(job.schedule).toLowerCase()}${job.paused ? " (paused)" : ""}`)
  const follows = view.followUps.filter((one) => one.finishedAt === undefined).map((one) => `${one.id} follow-up: ${followUpLine(one)}`)
  return [...jobs, ...follows]
}

export function scheduledJobs(api: ScheduledJobsApi, action: unknown, id: unknown): ScheduledJobsResult {
  if (!isAction(action)) return { ok: false, error: `action: one of ${JOB_ACTIONS.join(", ")}.` }
  const view = api.view()
  if (action === "list") {
    const lines = scheduledJobLines(view)
    return { ok: true, text: lines.length === 0 ? "No jobs or follow-ups of yours." : lines.join("\n") }
  }
  if (typeof id !== "string" || id === "") return { ok: false, error: "id: from list." }
  const missing = { ok: false as const, error: `No job or follow-up of yours with id ${id}.` }
  const job = view.jobs.find((one) => one.id === id && one.by === "lead" && one.finishedAt === undefined)
  const follow = view.followUps.find((one) => one.id === id && one.finishedAt === undefined)
  if (!job && !follow) return missing
  const label = job ? `job "${job.name}"` : `follow-up: ${follow ? followUpLine(follow) : id}`
  if (action === "delete") {
    if (!api.remove(id).ok) return missing
    return { ok: true, text: `Deleted ${label}.`, changed: `Deleted ${label}` }
  }
  if (!job) return { ok: false, error: "A follow-up can't be paused; delete it instead." }
  const pause = action === "pause"
  if (job.paused === pause) return { ok: true, text: `Job "${job.name}" is already ${pause ? "paused" : "running"}.` }
  const active = view.jobs.filter((one) => one.by === "lead" && one.finishedAt === undefined && !one.paused).length
  if (!pause && active >= MAX_LEAD_JOBS) return { ok: false, error: `At most ${MAX_LEAD_JOBS} active jobs of yours. Pause or delete one first.` }
  if (!api.setPaused(id, pause).ok) return missing
  const done = `${pause ? "Paused" : "Resumed"} ${label}`
  return { ok: true, text: `${done}.`, changed: done }
}

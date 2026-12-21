import { MAX_FOLLOW_UPS, leadNotice, type FollowUp, type FollowUpInput, type LeadNotice } from "../../shared/followUp.js"
import { checkFollowUps, type FollowUpDeps, type FollowUpHost } from "./followUps.js"
import { firstRun, checkJobInput, GRACE_MS, KEEP_FINISHED_MS, MAX_HISTORY, MAX_JOBS, MAX_LEAD_JOBS, MISSED_LIMIT_MS, nextRunAfter, type Job, type JobBy, type MissedRun, type RunRecord, type RunResult, type ScheduleView } from "../../shared/schedule.js"

// Scheduler: when a job is due it hands the lead one message through `fire` (the owner's job path: held first, then sent
// once when the lead is idle; the lead is started when it isn't running). A job never runs commands. Agent-neutral.
// A due run is taken off (next run set, history written, saved) before it is handed over, so it is never sent twice.

export interface ScheduleData {
  version: 1
  jobs: Job[]
  missed: MissedRun[]
  followUps: FollowUp[]
}

export const EMPTY_SCHEDULE: ScheduleData = { version: 1, jobs: [], missed: [], followUps: [] }

export type FireResult = { ok: true } | { ok: false; reason: string }

export interface SchedulerDeps {
  initial: ScheduleData | null
  // Saved after each change; never throws.
  save: (data: ScheduleData) => void
  now: () => number
  // Hands the lead the notice; says whether it was kept for sending.
  fire: (notice: LeadNotice) => Promise<FireResult>
  newId?: () => string
  followUps?: FollowUpDeps
}

export type CreateResult = { ok: true; job: Job } | { ok: false; error: string }
export type JobChange = { ok: true } | { ok: false; error: "not_found" }
export type CreateFollowUp = { ok: true; followUp: FollowUp } | { ok: false; error: string }
export type RunNow = { ok: true; result: FireResult } | { ok: false; error: "not_found" }

export interface Scheduler {
  view(): ScheduleView
  create(raw: unknown, by: JobBy): CreateResult
  createFollowUp(input: FollowUpInput): CreateFollowUp
  setPaused(id: string, paused: boolean): JobChange
  remove(id: string): JobChange
  runNow(id: string): Promise<RunNow>
  // Runs or skips a missed run; "all" answers every one. The notice goes once answered.
  answerMissed(id: string | "all", answer: "run" | "skip"): Promise<JobChange>
  // Once a minute: sends what is due, checks the follow-ups, sets aside what was missed, drops finished one-time jobs.
  tick(): Promise<void>
  activeByLead(): number
}

export function jobNotice(job: Pick<Job, "name" | "message">): LeadNotice {
  return leadNotice(`Scheduled: ${job.name}`, job.message)
}

const live = (job: Job): boolean => job.finishedAt === undefined

export function createScheduler(deps: SchedulerDeps): Scheduler {
  const data: ScheduleData = { version: 1, jobs: [...(deps.initial?.jobs ?? [])], missed: [...(deps.initial?.missed ?? [])], followUps: [...(deps.initial?.followUps ?? [])] }
  let counter = 0
  const newId = deps.newId ?? ((): string => `j_${deps.now().toString(36)}${(counter++).toString(36)}`)
  let ticking = false
  const iso = (ms: number): string => new Date(ms).toISOString()
  const save = (): void => deps.save({ version: 1, jobs: data.jobs.map((job) => ({ ...job })), missed: data.missed.map((one) => ({ ...one })), followUps: data.followUps.map((one) => ({ ...one })) })
  const find = (id: string): Job | undefined => data.jobs.find((job) => job.id === id)

  const record = (job: Job, result: RunResult, note?: string): void => {
    const entry: RunRecord = { at: iso(deps.now()), result, ...(note === undefined ? {} : { note }) }
    job.history = [...job.history, entry].slice(-MAX_HISTORY)
    if (result === "sent") job.lastRun = entry.at
  }

  // Changes the history entry just written once the hand-over failed.
  const failed = (id: string, reason: string): void => {
    const job = find(id)
    const last = job?.history.at(-1)
    if (!job || !last) return
    job.history = [...job.history.slice(0, -1), { at: last.at, result: "failed", note: reason }]
    save()
  }

  const finish = (job: Job): void => {
    job.finishedAt = iso(deps.now())
    job.nextRun = null
  }

  // Marked and saved first, then handed over.
  // A one-time job is done once it ran; a recurring one moves to its next time only when the run was due.
  const send = async (id: string, due: boolean): Promise<FireResult> => {
    const job = find(id)
    if (!job) return { ok: false, reason: "gone" }
    record(job, "sent")
    if (job.schedule.type === "once") finish(job)
    else if (due) setNext(job)
    save()
    const result = await deps.fire(jobNotice(job)).catch((): FireResult => ({ ok: false, reason: "failed" }))
    if (!result.ok) failed(id, result.reason)
    return result
  }

  const followHost = (): FollowUpHost | null => (deps.followUps ? { list: () => data.followUps, save, now: deps.now, fire: deps.fire, deps: deps.followUps } : null)

  const dropMissed = (id: string): void => {
    data.missed = data.missed.filter((one) => one.jobId !== id)
  }

  const setNext = (job: Job): void => {
    const next = nextRunAfter(job.schedule, deps.now())
    job.nextRun = next === null ? null : iso(next)
  }

  const tick = async (): Promise<void> => {
    if (ticking) return
    ticking = true
    try {
      const now = deps.now()
      let changed = false
      const before = data.jobs.length
      data.jobs = data.jobs.filter((job) => job.finishedAt === undefined || now - Date.parse(job.finishedAt) < KEEP_FINISHED_MS)
      if (data.jobs.length !== before) changed = true
      const known = new Set(data.jobs.map((job) => job.id))
      const kept = data.missed.filter((one) => known.has(one.jobId))
      if (kept.length !== data.missed.length) {
        data.missed = kept
        changed = true
      }
      const due: string[] = []
      for (const job of data.jobs) {
        if (job.paused || !live(job) || job.nextRun === null) continue
        const at = Date.parse(job.nextRun)
        if (at > now) continue
        changed = true
        const late = now - at
        if (late <= GRACE_MS) {
          due.push(job.id)
        } else if (late > MISSED_LIMIT_MS) {
          record(job, "skipped", "missed more than 7 days ago")
          if (job.schedule.type === "once") finish(job)
          else setNext(job)
        } else {
          // One notice per job, however many runs it missed.
          if (!data.missed.some((one) => one.jobId === job.id)) data.missed.push({ jobId: job.id, dueAt: job.nextRun })
          if (job.schedule.type === "once") job.nextRun = null
          else setNext(job)
        }
      }
      if (changed) save()
      for (const id of due) await send(id, true)
      const host = followHost()
      if (host) await checkFollowUps(host)
    } finally {
      ticking = false
    }
  }

  return {
    view: () => ({ jobs: data.jobs.map((job) => ({ ...job })), missed: data.missed.map((one) => ({ ...one })), followUps: data.followUps.map((one) => ({ ...one })) }),
    activeByLead: () => data.jobs.filter((job) => job.by === "lead" && live(job) && !job.paused).length,
    create: (raw, by) => {
      const now = deps.now()
      const checked = checkJobInput(raw, now)
      if (!checked.ok) return checked
      if (data.jobs.filter(live).length >= MAX_JOBS) return { ok: false, error: `At most ${MAX_JOBS} jobs. Delete one first.` }
      if (by === "lead" && data.jobs.filter((job) => job.by === "lead" && live(job) && !job.paused).length >= MAX_LEAD_JOBS) return { ok: false, error: `At most ${MAX_LEAD_JOBS} active jobs of yours. Pause or delete one first.` }
      const next = firstRun(checked.input.schedule, now)
      if (next === null) return { ok: false, error: "That schedule never runs." }
      const job: Job = { id: newId(), ...checked.input, by, paused: false, createdAt: iso(now), nextRun: iso(next), history: [] }
      data.jobs.push(job)
      save()
      return { ok: true, job: { ...job } }
    },
    createFollowUp: (input) => {
      const follow = deps.followUps
      if (!follow) return { ok: false, error: "Follow-ups are not available here." }
      if (input.after.kind === "pr" && !follow.prFacts) return { ok: false, error: "Pull requests can't be checked here (gh is not set up)." }
      if (input.after.kind === "run" && !follow.runView) return { ok: false, error: "GitHub runs can't be checked here (gh is not set up)." }
      if (data.followUps.filter((one) => one.finishedAt === undefined).length >= MAX_FOLLOW_UPS) return { ok: false, error: `At most ${MAX_FOLLOW_UPS} follow-ups waiting. Delete one first.` }
      const followUp: FollowUp = { id: newId(), ...input, createdAt: iso(deps.now()) }
      data.followUps.push(followUp)
      save()
      return { ok: true, followUp: { ...followUp } }
    },
    setPaused: (id, paused) => {
      const job = find(id)
      if (!job || !live(job)) return { ok: false, error: "not_found" }
      job.paused = paused
      // A resumed recurring job waits for its next time; runs missed while paused are not made up.
      if (!paused && job.schedule.type === "recurring") setNext(job)
      save()
      return { ok: true }
    },
    remove: (id) => {
      // A follow-up is cancelled or deleted the same way.
      const at = data.followUps.findIndex((one) => one.id === id)
      if (at >= 0) {
        data.followUps.splice(at, 1)
        save()
        return { ok: true }
      }
      if (!find(id)) return { ok: false, error: "not_found" }
      data.jobs = data.jobs.filter((job) => job.id !== id)
      dropMissed(id)
      save()
      return { ok: true }
    },
    runNow: async (id) => {
      const job = find(id)
      if (!job || !live(job)) return { ok: false, error: "not_found" }
      dropMissed(id)
      return { ok: true, result: await send(id, false) }
    },
    answerMissed: async (id, answer) => {
      const wanted = id === "all" ? data.missed.map((one) => one.jobId) : data.missed.filter((one) => one.jobId === id).map((one) => one.jobId)
      if (wanted.length === 0) return { ok: false, error: "not_found" }
      // Taken off before anything is sent, so an answer is never used twice.
      data.missed = data.missed.filter((one) => !wanted.includes(one.jobId))
      for (const jobId of wanted) {
        const job = find(jobId)
        if (!job) continue
        if (answer === "skip") {
          record(job, "skipped", "skipped by the owner")
          if (job.schedule.type === "once") finish(job)
        }
      }
      save()
      if (answer === "run") for (const jobId of wanted) await send(jobId, false)
      return { ok: true }
    },
    tick,
  }
}

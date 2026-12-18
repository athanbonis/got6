import { expect, test } from "vitest"
import type { FollowUp } from "../../src/shared/followUp.js"
import type { Job, ScheduleView } from "../../src/shared/schedule.js"
import { scheduledJobs, type ScheduledJobsApi } from "../../src/server/lead/leadScheduledJobs.js"

const job = (id: string, by: Job["by"], extra: Partial<Job> = {}): Job => ({ id, name: `Job ${id}`, message: "m", schedule: { type: "recurring", cron: "0 9 * * *" }, by, paused: false, createdAt: "2026-12-18T09:00:00.000Z", nextRun: "2026-12-19T09:00:00.000Z", history: [], ...extra })
const follow = (id: string, extra: Partial<FollowUp> = {}): FollowUp => ({ id, after: { kind: "run", repo: "o/r", runId: "7" }, when: "any", to: { kind: "lead" }, message: "m", createdAt: "2026-12-18T09:00:00.000Z", ...extra })

function fake(view: ScheduleView): ScheduledJobsApi & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    view: () => view,
    setPaused: (id, paused) => {
      calls.push(`${paused ? "pause" : "resume"} ${id}`)
      const one = view.jobs.find((candidate) => candidate.id === id)
      if (one) one.paused = paused
      return { ok: true }
    },
    remove: (id) => {
      calls.push(`delete ${id}`)
      return { ok: true }
    },
  }
}

test("list shows only the lead's live jobs and waiting follow-ups", () => {
  const api = fake({ jobs: [job("a", "lead"), job("b", "owner"), job("c", "lead", { finishedAt: "2026-12-18T10:00:00.000Z" }), job("d", "lead", { paused: true })], missed: [], followUps: [follow("f"), follow("g", { finishedAt: "2026-12-18T10:00:00.000Z", result: "sent" })] })
  const out = scheduledJobs(api, "list", undefined)
  expect(out).toEqual({ ok: true, text: 'a job "Job a": every day, 09:00\nd job "Job d": every day, 09:00 (paused)\nf follow-up: After run 7 in o/r finishes → message lead' })
  expect(scheduledJobs(fake({ jobs: [], missed: [], followUps: [] }), "list", undefined)).toEqual({ ok: true, text: "No jobs or follow-ups of yours." })
})

test("pause, resume and delete touch only the lead's own; owner jobs are refused", () => {
  const api = fake({ jobs: [job("a", "lead"), job("b", "owner")], missed: [], followUps: [follow("f")] })
  expect(scheduledJobs(api, "pause", "a")).toMatchObject({ ok: true, changed: 'Paused job "Job a"' })
  expect(scheduledJobs(api, "pause", "a")).toEqual({ ok: true, text: 'Job "Job a" is already paused.' })
  expect(scheduledJobs(api, "resume", "a")).toMatchObject({ ok: true, changed: 'Resumed job "Job a"' })
  expect(scheduledJobs(api, "pause", "b").ok).toBe(false)
  expect(scheduledJobs(api, "delete", "b").ok).toBe(false)
  expect(scheduledJobs(api, "pause", "f")).toEqual({ ok: false, error: "A follow-up can't be paused; delete it instead." })
  expect(scheduledJobs(api, "delete", "f")).toMatchObject({ ok: true, changed: "Deleted follow-up: After run 7 in o/r finishes → message lead" })
  expect(scheduledJobs(api, "delete", "a")).toMatchObject({ ok: true, changed: 'Deleted job "Job a"' })
  expect(api.calls).toEqual(["pause a", "resume a", "delete f", "delete a"])
})

test("bad input and the active cap on resume", () => {
  const api = fake({ jobs: [...["1", "2", "3", "4", "5"].map((id) => job(id, "lead")), job("p", "lead", { paused: true })], missed: [], followUps: [] })
  expect(scheduledJobs(api, "stop", "1").ok).toBe(false)
  expect(scheduledJobs(api, "pause", undefined)).toEqual({ ok: false, error: "id: from list." })
  expect(scheduledJobs(api, "delete", "nope").ok).toBe(false)
  expect(scheduledJobs(api, "resume", "p")).toEqual({ ok: false, error: "At most 5 active jobs of yours. Pause or delete one first." })
  expect(api.calls).toEqual([])
})
